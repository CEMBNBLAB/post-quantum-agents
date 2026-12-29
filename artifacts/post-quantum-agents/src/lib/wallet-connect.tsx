// One wallet connection for the whole site.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { ConnectModal } from '@/components/connect-modal';
import { keystore, useKeys } from '@/lib/keys';
import { testnetProvider } from '@/lib/onchain/account';
import { parseSafe } from '@/lib/onchain/safe';
import { chooseProvider, ensureTestnet, selectedSigner } from '@/lib/onchain/signer';
import { addAnnounced, fallbackWallets, firstAccount, ordered, validAddress, withFallbacks, type Eip1193, type FoundWallet } from '@/lib/wallet-discovery';

/** `pq-web` is an identity only: the built-in wallet cannot sign EVM transactions. */
export type WalletKind = 'pq-extension' | 'pq-web' | 'evm';
export type ConnectError = 'rejected' | 'failed' | null;
interface Session { id: string; kind: WalletKind; address: string; chainId: number; name: string; provider: Eip1193 | null }

const CHOICE = 'pqa-wallet-choice';
const reader = testnetProvider();
const remember = (value: { id: string; address?: string } | null) => {
  try {
    if (value) localStorage.setItem(CHOICE, JSON.stringify(value));
    else localStorage.removeItem(CHOICE);
  } catch {
    // Storage blocked: the connection lasts for this visit only.
  }
};
const remembered = (): { id: string; address?: string } | null => {
  try {
    const value = JSON.parse(localStorage.getItem(CHOICE) ?? 'null');
    return typeof value?.id === 'string' ? value : null;
  } catch {
    return null;
  }
};

export interface WalletConnection {
  address: string | null; chainId: number | null; balance: bigint | null; provider: Eip1193 | null;
  walletName: string | null; walletKind: WalletKind | null; isPqSafe: boolean; isConnected: boolean;
  connecting: boolean; error: ConnectError; wallets: FoundWallet[];
  connect: (walletId: string) => Promise<void>;
  disconnect: () => void;
  switchToBscTestnet: () => Promise<void>;
  openConnectModal: () => void;
  closeConnectModal: () => void;
  /** A signer on chain 97 for the connected EVM account. Throws for PQ Safe or no connection. */
  getSigner: typeof selectedSigner;
}

const Context = createContext<WalletConnection | null>(null);
export const useWalletConnect = () => useContext(Context)!;

export function WalletProvider({ children }: { children: ReactNode }) {
  const { unlock } = useKeys();
  const [, navigate] = useLocation();
  const [announced, setAnnounced] = useState<FoundWallet[]>([]);
  const [fallbacks, setFallbacks] = useState<FoundWallet[]>([]);
  const wallets = useMemo(() => ordered(withFallbacks(announced, fallbacks)), [announced, fallbacks]);
  const [session, setSession] = useState<Session | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<ConnectError>(null);
  const [open, setOpen] = useState(false);
  const restore = useRef(remembered());
  /** Bumped by every explicit choice, so a slow earlier answer cannot undo it. */
  const turn = useRef(0);

  // Set together with the state, so a transaction started right away already uses this wallet.
  const select = (s: Session | null) => chooseProvider(s?.kind === 'evm' ? (s.provider as never) : null, s?.address);
  const use = useCallback((next: Session | null) => {
    select(next);
    setSession(next);
  }, []);
  // Follows an account switched inside the wallet.
  useEffect(() => select(session), [session]);

  useEffect(() => {
    const announce = (event: Event) => setAnnounced((list) => addAnnounced(list, (event as CustomEvent).detail));
    window.addEventListener('eip6963:announceProvider', announce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    const timer = setTimeout(() => setFallbacks(fallbackWallets(window as never)), 500);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('eip6963:announceProvider', announce);
    };
  }, []);

  const disconnect = useCallback(() => {
    turn.current++;
    restore.current = null;
    remember(null);
    use(null);
  }, [use]);

  const fromProvider = useCallback(async (w: FoundWallet, address: string): Promise<Session> => ({
    id: w.id, kind: w.pq ? 'pq-extension' : 'evm', address, name: w.name, provider: w.provider,
    chainId: Number(await w.provider.request({ method: 'eth_chainId' })),
  }), []);

  // Opt-in reconnect after a reload: only what was connected before, and never with a prompt.
  useEffect(() => {
    const choice = restore.current;
    if (!choice) return;
    const mine = turn.current;
    if (choice.id === 'pq-web') {
      const address = validAddress(choice.address);
      restore.current = null;
      if (address && keystore.status() !== 'none') use({ id: 'pq-web', kind: 'pq-web', address, chainId: 97, name: 'PQ Safe Wallet', provider: null });
      else remember(null);
      return;
    }
    const w = wallets.find((x) => x.id === choice.id);
    if (!w) return;
    restore.current = null;
    void (async () => {
      const address = firstAccount(await w.provider.request({ method: 'eth_accounts' }));
      if (!address) return;
      const next = await fromProvider(w, address);
      if (turn.current === mine) use(next);
    })().catch(() => {});
  }, [wallets, use, fromProvider]);

  const connect = useCallback(async (walletId: string) => {
    setError(null);
    const mine = ++turn.current;
    restore.current = null;
    try {
      if (walletId === 'pq-web') {
        setOpen(false);
        if (keystore.status() === 'none') return navigate('/wallet');
        if (!(await unlock())) return;
        const json = keystore.get('safe');
        const address = json ? validAddress(parseSafe(json).address) : null;
        // No deployed wallet yet: the wallet page creates one.
        if (!address) return navigate('/wallet');
        if (turn.current !== mine) return;
        use({ id: 'pq-web', kind: 'pq-web', address, chainId: 97, name: 'PQ Safe Wallet', provider: null });
        remember({ id: 'pq-web', address });
        setOpen(true);
        return;
      }
      const w = wallets.find((x) => x.id === walletId);
      if (!w) return;
      setConnecting(true);
      const address = firstAccount(await w.provider.request({ method: 'eth_requestAccounts' }));
      if (!address) return setError('failed');
      const next = await fromProvider(w, address);
      if (turn.current !== mine) return;
      use(next);
      remember({ id: w.id });
    } catch (e) {
      setError((e as { code?: number }).code === 4001 ? 'rejected' : 'failed');
      setOpen(true);
    } finally {
      setConnecting(false);
    }
  }, [wallets, unlock, navigate, use, fromProvider]);

  const provider = session?.provider ?? null;
  useEffect(() => {
    if (!provider?.on) return;
    const accounts = (list: unknown) => {
      const address = firstAccount(list);
      if (!address) return disconnect();
      setSession((s) => (s && s.provider === provider ? { ...s, address } : s));
    };
    const chain = (id: unknown) => setSession((s) => (s && s.provider === provider && Number.isFinite(Number(id)) ? { ...s, chainId: Number(id) } : s));
    const gone = () => disconnect();
    provider.on('accountsChanged', accounts);
    provider.on('chainChanged', chain);
    provider.on('disconnect', gone);
    return () => {
      provider.removeListener?.('accountsChanged', accounts);
      provider.removeListener?.('chainChanged', chain);
      provider.removeListener?.('disconnect', gone);
    };
  }, [provider, disconnect]);

  // The balance is read from BSC testnet whatever network the wallet is on.
  const address = session?.address ?? null;
  useEffect(() => {
    setBalance(null);
    if (!address) return;
    let live = true;
    const read = () => void reader.getBalance(address).then((v) => { if (live) setBalance(v); }, () => {});
    read();
    const timer = setInterval(read, 15_000);
    return () => { live = false; clearInterval(timer); };
  }, [address]);

  const switchToBscTestnet = useCallback(async () => {
    if (!session?.provider) return;
    try {
      await ensureTestnet(session.provider as never);
      setSession((s) => s && { ...s, chainId: 97 });
    } catch (e) {
      setError((e as { code?: number }).code === 4001 ? 'rejected' : 'failed');
    }
  }, [session]);

  const value: WalletConnection = {
    address, chainId: session?.chainId ?? null, balance, provider,
    walletName: session?.name ?? null, walletKind: session?.kind ?? null,
    isPqSafe: !!session && session.kind !== 'evm', isConnected: !!session,
    connecting, error, wallets,
    connect, disconnect, switchToBscTestnet,
    openConnectModal: useCallback(() => { setError(null); setOpen(true); }, []),
    closeConnectModal: useCallback(() => setOpen(false), []),
    getSigner: selectedSigner,
  };

  return (
    <Context.Provider value={value}>
      {children}
      <ConnectModal open={open} />
    </Context.Provider>
  );
}

import { BrowserProvider, type Eip1193Provider } from 'ethers';
import { TESTNET } from './account.ts';

const HEX_CHAIN = '0x61';

type Injected = Eip1193Provider & { on?: (event: string, fn: () => void) => void; removeListener?: (event: string, fn: () => void) => void };
let chosen: { provider: Injected; address: string } | null = null;
/** The EVM wallet and account shown as connected; null for PQ Safe or no connection. */
export const chooseProvider = (provider: Injected | null, address?: string) => { chosen = provider && address ? { provider, address } : null; };
export const injected = (): Injected | undefined => {
  if (chosen) return chosen.provider;
  const w = window as unknown as { ethereum?: Injected; binancew3w?: { ethereum?: Injected } };
  return w.ethereum ?? w.binancew3w?.ethereum;
};

/**
 * For the launchpad, pre-sale and profile: signs only with the connected wallet and account, never with another one
 * the browser happens to have. NO_WALLET without an EVM connection; OTHER_ACCOUNT if the wallet moved elsewhere.
 */
export async function selectedSigner() {
  const pick = chosen;
  if (!pick) throw new Error('NO_WALLET');
  const accounts = (await pick.provider.request({ method: 'eth_requestAccounts' })) as string[];
  await ensureTestnet(pick.provider);
  // Disconnected or switched while the wallet was asking.
  if (chosen?.provider !== pick.provider) throw new Error('NO_WALLET');
  if (chosen.address !== pick.address || accounts[0]?.toLowerCase() !== pick.address.toLowerCase()) throw new Error('OTHER_ACCOUNT');
  return new BrowserProvider(pick.provider, TESTNET.chainId).getSigner(pick.address);
}

/**
 * For the other tools (agents, Mua, the PQ Safe wallet page), which have their own wallet step: the connected EVM
 * wallet, else the browser's default. A PQ Safe wallet needs such an account to pay its gas.
 */
export async function testnetSigner() {
  const wallet = injected();
  if (!wallet) throw new Error('NO_WALLET');
  await wallet.request({ method: 'eth_requestAccounts' });
  await ensureTestnet(wallet);
  return new BrowserProvider(wallet, TESTNET.chainId).getSigner();
}

/** Switches the wallet to chain 97, adding the network first if it does not know it. */
export async function ensureTestnet(wallet: Eip1193Provider) {
  if ((await wallet.request({ method: 'eth_chainId' })) !== HEX_CHAIN) {
    try {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: HEX_CHAIN }] });
    } catch (error) {
      if ((error as { code?: number }).code === 4001) throw error;
      await wallet.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: HEX_CHAIN, chainName: 'BNB Smart Chain Testnet',
          nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
          rpcUrls: [TESTNET.rpc], blockExplorerUrls: [TESTNET.explorer],
        }],
      });
    }
    if ((await wallet.request({ method: 'eth_chainId' })) !== HEX_CHAIN) throw new Error('WRONG_NETWORK');
  }
}

// The connect dialog: PQ Safe first, then every other wallet the browser has.
import { useState } from 'react';
import { formatEther } from 'ethers';
import { Check, Copy, ShieldCheck, Wallet } from 'lucide-react';
import { Link } from 'wouter';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useLang } from '@/lib/i18n';
import { keystore } from '@/lib/keys';
import { useWalletConnect } from '@/lib/wallet-connect';
import { shortAddress, type FoundWallet } from '@/lib/wallet-discovery';

export function useBalanceText() {
  const { lang } = useLang();
  return (wei: bigint | null) => (wei === null ? '… tBNB' : `${Number(formatEther(wei)).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumSignificantDigits: 4 })} tBNB`);
}

export function CopyAddress({ address, className = 'btn btn-line' }: { address: string; className?: string }) {
  const { t } = useLang();
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={className} data-testid="button-copy-address"
      onClick={() => void navigator.clipboard.writeText(address).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {})}>
      {done ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      <span aria-live="polite">{done ? t('Copied', 'Kopyalandı') : t('Copy address', 'Adresi kopyala')}</span>
    </button>
  );
}

function Row({ wallet, onPick, busy }: { wallet: FoundWallet; onPick: () => void; busy: boolean }) {
  return (
    <button type="button" className="flex min-h-12 w-full items-center gap-3 border-2 border-ink px-3 text-left font-bold hover:bg-rose disabled:opacity-60" disabled={busy} onClick={onPick} data-testid={`button-wallet-${wallet.rdns}`}>
      {wallet.icon ? <img src={wallet.icon} alt="" className="size-7" /> : <Wallet className="size-7" aria-hidden="true" />}
      <span className="min-w-0 flex-1 truncate">{wallet.name}</span>
    </button>
  );
}

export function ConnectModal({ open }: { open: boolean }) {
  const { t } = useLang();
  const balanceText = useBalanceText();
  const { wallets, address, balance, chainId, walletKind, walletName, connecting, error, connect, disconnect, closeConnectModal, switchToBscTestnet } = useWalletConnect();
  const extension = wallets.find((w) => w.pq);
  const others = wallets.filter((w) => !w.pq);
  const stored = open ? keystore.status() : 'none';

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) closeConnectModal(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-ink bg-paper text-ink" data-testid="dialog-connect">
        <DialogTitle className="display text-2xl">{address ? t('Your wallet', 'Cüzdanın') : t('Connect Wallet', 'Cüzdan Bağla')}</DialogTitle>
        <DialogDescription className="text-ink">{address ? walletName : t('BSC Testnet only. Test money, no real funds.', 'Yalnızca BSC Testnet. Test parası, gerçek para yok.')}</DialogDescription>
        {error && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper">{error === 'rejected' ? t('Cancelled in the wallet.', 'Cüzdanda iptal edildi.') : t('The wallet did not answer. Unlock it and try again.', 'Cüzdan yanıt vermedi. Kilidini açıp yeniden dene.')}</p>}

        {address ? (
          <div className="space-y-4">
            <p className="mono text-lg font-bold" data-testid="text-modal-address">{shortAddress(address)}</p>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between gap-3"><dt>{t('Balance', 'Bakiye')}</dt><dd className="mono font-bold">{balanceText(balance)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('Network', 'Ağ')}</dt><dd className="mono font-bold">{chainId === 97 ? 'BSC Testnet 97' : `${t('Wrong network', 'Yanlış ağ')} (${chainId})`}</dd></div>
            </dl>
            {walletKind !== 'evm' && <p className="bg-rose p-3 text-sm font-semibold">{t('PQ Safe is an identity connection here. It cannot call contracts: to launch, trade or claim, connect a standard wallet.', 'PQ Safe burada kimlik bağlantısıdır. Sözleşme çağıramaz: token açmak, al-sat yapmak ya da claim için standart bir cüzdan bağla.')}</p>}
            {chainId !== 97 && <button type="button" className="btn btn-ink w-full" onClick={() => void switchToBscTestnet()} data-testid="button-switch-network">{t('Switch to BSC Testnet', 'BSC Testnet’e geç')}</button>}
            <div className="flex flex-wrap gap-2">
              <CopyAddress address={address} />
              <Link href="/profile" className="btn btn-ink" onClick={closeConnectModal} data-testid="link-modal-profile">{t('Profile', 'Profil')}</Link>
              <button type="button" className="btn btn-line" onClick={disconnect} data-testid="button-disconnect">{t('Disconnect', 'Bağlantıyı kes')}</button>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <section className="space-y-2 border-2 border-teal p-3" data-testid="section-pq-safe">
              <h3 className="flex flex-wrap items-center gap-2 font-bold"><ShieldCheck className="size-5 text-teal" aria-hidden="true" />PQ Safe<span className="border-2 border-teal px-1.5 py-0.5 text-xs text-teal">{t('Recommended / Post-Quantum', 'Önerilen / Post-Quantum')}</span></h3>
              <p className="text-sm font-bold">{t('PQ Safe Extension', 'PQ Safe Eklentisi')}</p>
              {extension ? <Row wallet={extension} busy={connecting} onPick={() => void connect(extension.id)} />
                : <Link href="/wallet" className="btn btn-line w-full" onClick={closeConnectModal} data-testid="link-install-extension">{t('Install PQ Safe Extension', 'PQ Safe Eklentisini Kur')}</Link>}
              <p className="pt-1 text-sm font-bold">{t('PQ Safe built-in web wallet', 'PQ Safe yerleşik web cüzdanı')}</p>
              <button type="button" className="btn btn-ink w-full" disabled={connecting} onClick={() => void connect('pq-web')} data-testid="button-wallet-pq-web">
                {stored === 'none' ? t('Create a PQ Safe wallet', 'PQ Safe cüzdanı oluştur') : stored === 'locked' ? t('Unlock and connect', 'Kilidi aç ve bağlan') : t('Connect', 'Bağlan')}
              </button>
              <p className="text-xs">{t('Identity only: transactions still use a standard wallet.', 'Yalnızca kimlik: işlemler için yine standart cüzdan kullanılır.')}</p>
            </section>
            <section className="space-y-2" data-testid="section-evm">
              <h3 className="font-bold">{t('Standard EVM Wallets', 'Standart EVM Cüzdanları')}</h3>
              {others.length ? others.map((w) => <Row key={w.id} wallet={w} busy={connecting} onPick={() => void connect(w.id)} />)
                : <p className="border-2 border-dashed border-ink p-3 text-sm">{t('No wallet found in this browser. Install MetaMask, Rabby or Binance Wallet, then reload.', 'Bu tarayıcıda cüzdan bulunamadı. MetaMask, Rabby ya da Binance Wallet kurup sayfayı yenile.')}</p>}
            </section>
            {connecting && <p role="status" className="text-sm">{t('Waiting for the wallet…', 'Cüzdan bekleniyor…')}</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

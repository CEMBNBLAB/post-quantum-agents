// The header's connect button, or the connected wallet with its menu.
import { ChevronDown, Wallet } from 'lucide-react';
import { Link } from 'wouter';
import { useBalanceText } from '@/components/connect-modal';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useLang } from '@/lib/i18n';
import { useWalletConnect } from '@/lib/wallet-connect';
import { shortAddress } from '@/lib/wallet-discovery';

const item = 'min-h-11 cursor-pointer font-bold';

export function WalletButton() {
  const { t } = useLang();
  const balanceText = useBalanceText();
  const { address, balance, chainId, openConnectModal, disconnect, switchToBscTestnet } = useWalletConnect();
  if (!address) {
    return (
      <button type="button" className="inline-flex h-11 items-center gap-2 whitespace-nowrap border-2 border-ink bg-ink px-3 text-sm font-bold text-paper" onClick={openConnectModal} data-testid="button-header-connect">
        <Wallet className="size-4" aria-hidden="true" /><span className="sm:hidden">{t('Connect', 'Bağlan')}</span><span className="hidden sm:inline">{t('Connect Wallet', 'Cüzdan Bağla')}</span>
      </button>
    );
  }
  const right = chainId === 97;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex h-11 items-center gap-2 whitespace-nowrap border-2 border-ink bg-paper px-2 text-sm font-bold sm:px-3" data-testid="pill-wallet">
        <span className={`size-2.5 rounded-full ${right ? 'bg-teal' : 'bg-madder'}`} role="img" aria-label={right ? 'BSC Testnet' : t('Wrong network', 'Yanlış ağ')} />
        <span className="mono sm:hidden">…{address.slice(-4)}</span>
        <span className="mono hidden sm:inline">{shortAddress(address)}</span>
        <span className="mono hidden border-l-2 border-ink pl-2 md:inline" data-testid="text-pill-balance">{balanceText(balance)}</span>
        <ChevronDown className="hidden size-4 sm:block" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56 border-2 border-ink bg-paper text-ink">
        <p className="mono px-2 py-2 text-sm md:hidden">{balanceText(balance)}</p>
        <DropdownMenuItem asChild className={item}><Link href="/profile" data-testid="menu-profile">{t('Profile', 'Profil')}</Link></DropdownMenuItem>
        <DropdownMenuItem className={item} onSelect={() => void navigator.clipboard.writeText(address).catch(() => {})}>{t('Copy address', 'Adresi kopyala')}</DropdownMenuItem>
        {!right && <DropdownMenuItem className={item} onSelect={() => void switchToBscTestnet()}>{t('Switch to BSC Testnet', 'BSC Testnet’e geç')}</DropdownMenuItem>}
        <DropdownMenuItem className={item} onSelect={openConnectModal}>{t('Wallet details', 'Cüzdan ayrıntıları')}</DropdownMenuItem>
        <DropdownMenuItem className={item} onSelect={disconnect} data-testid="menu-disconnect">{t('Disconnect', 'Bağlantıyı kes')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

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
  const connectLabel = t('Connect existing wallet', 'Mevcut cüzdanı bağla', '连接现有钱包');
  if (!address) {
    return (
      <button type="button" className="inline-flex h-11 min-w-9 items-center justify-center gap-2 whitespace-nowrap border-2 border-ink bg-ink px-0 min-[400px]:min-w-11 min-[400px]:px-3 text-sm font-bold text-paper" onClick={openConnectModal} title={connectLabel} data-testid="button-header-connect">
        <Wallet className="size-4" aria-hidden="true" />
        {/* The full label needs room: phones get the icon, narrow desktops the short word. */}
        <span className="sr-only md:not-sr-only lg:sr-only xl:not-sr-only">{connectLabel}</span>
        <span className="hidden lg:inline xl:hidden" aria-hidden="true">{t('Connect', 'Bağla', '连接')}</span>
      </button>
    );
  }
  const right = chainId === 97;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex h-11 items-center gap-1 whitespace-nowrap border-2 border-ink bg-paper px-1.5 text-sm font-bold min-[400px]:gap-2 min-[400px]:px-2 sm:px-3" data-testid="pill-wallet">
        <span className={`size-2.5 rounded-full ${right ? 'bg-teal' : 'bg-madder'}`} role="img" aria-label={right ? 'BSC Testnet' : t('Wrong network', 'Yanlış ağ', '网络错误')} />
        {/* Very narrow phones have no room for the address digits. */}
        <Wallet className="size-4 min-[400px]:hidden" aria-hidden="true" />
        <span className="mono text-xs max-[399px]:sr-only sm:hidden lg:inline xl:hidden">{address.slice(-4)}</span>
        <span className="mono hidden sm:inline lg:hidden xl:inline">{shortAddress(address)}</span>
        <span className="mono hidden border-l-2 border-ink pl-2 md:inline lg:hidden xl:inline" data-testid="text-pill-balance">{balanceText(balance)}</span>
        <ChevronDown className="hidden size-4 sm:block" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56 border-2 border-ink bg-paper text-ink">
        <p className="mono px-2 py-2 text-sm md:hidden lg:block xl:hidden">{balanceText(balance)}</p>
        <DropdownMenuItem asChild className={item}><Link href="/profile" data-testid="menu-profile">{t('My account', 'Hesabım', '我的账户')}</Link></DropdownMenuItem>
        <DropdownMenuItem className={item} onSelect={() => void navigator.clipboard.writeText(address).catch(() => {})}>{t('Copy address', 'Adresi kopyala', '复制地址')}</DropdownMenuItem>
        {!right && <DropdownMenuItem className={item} onSelect={() => void switchToBscTestnet()}>{t('Switch to BSC Testnet', 'BSC Testnet’e geç', '切换至 BSC 测试网')}</DropdownMenuItem>}
        <DropdownMenuItem className={item} onSelect={openConnectModal}>{t('Wallet details', 'Cüzdan ayrıntıları', '钱包详情')}</DropdownMenuItem>
        <DropdownMenuItem className={item} onSelect={disconnect} data-testid="menu-disconnect">{t('Disconnect', 'Bağlantıyı kes', '断开连接')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

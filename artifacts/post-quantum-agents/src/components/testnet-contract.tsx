// One deployed BSC testnet contract: name, address, copy button and explorer links.
import { useState } from 'react';
import { ArrowUpRight, Check, Copy } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { shortContract, sourcifyUrl, testnetScanUrl, type TestnetContract } from '@/lib/testnet-contracts';
import { cn } from '@/lib/utils';

export function TestnetContractCard({ contract, className }: { contract: TestnetContract; className?: string }) {
  const { t } = useLang();
  const [copied, setCopied] = useState(false);
  const { id, name, address } = contract;
  const link = 'link inline-flex min-h-11 items-center gap-1 text-sm';

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be blocked; the full address stays in the title and on the explorer.
      setCopied(false);
    }
  }

  return (
    <div className={cn('min-w-0 border-2 border-ink bg-paper p-3 text-ink', className)} data-testid={`contract-${id}`}>
      <p className="text-xs font-bold text-teal">{t('Deployed on BSC testnet', 'BSC testnet’te dağıtıldı', '已部署到 BSC 测试网')}</p>
      <p className="mt-1 break-words font-bold">{name}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="mono text-sm" title={address} data-testid={`text-contract-${id}`}>{shortContract(address)}</span>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex min-h-11 items-center gap-1.5 border-2 border-ink px-3 text-sm font-bold hover:bg-ink hover:text-paper"
          aria-label={copied
            ? t(`${name} address copied`, `${name} adresi kopyalandı`, `${name} 地址已复制`)
            : t(`Copy ${name} address`, `${name} adresini kopyala`, `复制 ${name} 地址`)}
          data-testid={`button-copy-contract-${id}`}
        >
          {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          <span aria-live="polite">{copied ? t('Copied', 'Kopyalandı', '已复制') : t('Copy', 'Kopyala', '复制')}</span>
        </button>
      </div>
      <div className="flex flex-wrap gap-x-4">
        <a className={link} href={testnetScanUrl(address)} target="_blank" rel="noopener noreferrer" data-testid={`link-scan-${id}`}>
          {t('View on BscScan (testnet)', 'BscScan’de gör (testnet)', '在 BscScan（测试网）查看')}<ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
        </a>
        <a className={link} href={sourcifyUrl(address)} target="_blank" rel="noopener noreferrer" aria-label={t(`${name} source on Sourcify`, `Sourcify’da ${name} kaynak kodu`, `在 Sourcify 查看 ${name} 源代码`)} data-testid={`link-sourcify-${id}`}>
          Sourcify<ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

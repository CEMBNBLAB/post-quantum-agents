// Three Genesis 30 editions, drawn by the same code as the /nft gallery. Loaded lazily: it pulls in ethers.
import { genesisTier, renderVaultNftSvg, base64Utf8 } from '@/lib/vault-nft-svg';
import { useLang } from '@/lib/i18n';

export default function GenesisPreviews() {
  const { t } = useLang();
  return (
    <ul className="grid grid-cols-3 gap-2 sm:gap-3">
      {[1, 4, 11].map((id) => {
        const tier = genesisTier(id);
        const name = `#${id} ${tier.charAt(0)}${tier.slice(1).toLowerCase()}`;
        return (
          <li key={id} data-testid={`card-genesis-${id}`}>
            <img
              src={`data:image/svg+xml;base64,${base64Utf8(renderVaultNftSvg({ tokenId: id, locked: false, frozen: false }))}`}
              alt={t(`Genesis 30 preview ${name}`, `Genesis 30 önizlemesi ${name}`, `Genesis 30 预览：${name}`)}
              width="480"
              height="600"
              className="aspect-[4/5] w-full border-2 border-ink"
            />
            <p className="mono mt-1 text-xs font-bold">{name}</p>
          </li>
        );
      })}
    </ul>
  );
}

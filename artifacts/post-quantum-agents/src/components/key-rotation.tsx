// Replacing a member's post-quantum key: anyone may ask, `threshold` members sign, the vault changes it.
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Contract } from 'ethers';
import { Download } from 'lucide-react';
import { exportBackup, useKeys } from '@/lib/keys';
import {
  useApplyMuaRotation, useApproveMuaRotation, useProposeMuaRotation, type MuaCircle, type MuaMember, type MuaRotation,
} from '@workspace/api-client-react';
import { fromBase64, toBase64 } from '@workspace/hub-protocol';
import { keyHash, signRotation } from '@workspace/hub-protocol/circle';
import { Block, TimeLeft } from '@/components/mua-shared';
import { fingerprint } from '@/components/pq-check';
import { useLang } from '@/lib/i18n';
import { createNextSeed, nextSeed } from '@/lib/mua';
import { kemFields } from '@/lib/notes';
import { confirm, testnetProvider } from '@/lib/onchain/account';
import { memberKeys, rotateKey, supportsRotation } from '@/lib/onchain/circle';
import { testnetSigner } from '@/lib/onchain/signer';

const reader = testnetProvider();
const DAY = 24 * 60 * 60;

export function KeyRotation({ circle, me, secretKey, busy, run, update, celebrate }: {
  circle: MuaCircle;
  me: MuaMember | undefined;
  secretKey: Uint8Array | null;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  update: (circle: MuaCircle) => void;
  celebrate: () => void;
}) {
  const { t } = useLang();
  const propose = useProposeMuaRotation();
  const approve = useApproveMuaRotation();
  const apply = useApplyMuaRotation();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(me?.position ?? 0);
  const { unlock } = useKeys();
  const next = nextSeed(circle.id);
  const vault = circle.vault!;

  const chain = useQuery({
    queryKey: ['mua-rotation-chain', vault],
    queryFn: async () => {
      if (!(await supportsRotation(reader, vault))) return { supported: false as const };
      const contract = new Contract(vault, ['function members() view returns (bytes32[])', 'function nonce() view returns (uint256)'], reader);
      const [hashes, nonce, block] = await Promise.all([
        contract.getFunction('members')() as Promise<string[]>, contract.getFunction('nonce')() as Promise<bigint>, reader.getBlock('latest'),
      ]);
      return { supported: true as const, hashes, nonce: Number(nonce), now: block!.timestamp };
    },
    refetchInterval: 8000,
  });
  const state = chain.data?.supported ? chain.data : null;
  const onChain = (r: MuaRotation) => !!state && state.hashes[r.position] === keyHash(fromBase64(r.publicKey));

  // If the chain already holds a new key but the member list does not, catch up.
  const tried = useRef(new Set<number>());
  useEffect(() => {
    for (const r of circle.rotations) {
      if (r.applied || !onChain(r) || tried.current.has(r.id)) continue;
      tried.current.add(r.id);
      apply.mutateAsync({ circleId: circle.id, rotationId: r.id }).then(update, () => tried.current.delete(r.id));
    }
  }, [circle.rotations, state?.hashes.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!chain.data) return null;

  const request = () => run(async () => {
    if (!(await unlock())) return;
    const seed = await createNextSeed(circle.id);
    const viewer = circle.private ? (await import('@/lib/onchain/private')).viewAddress(seed) : undefined;
    update(await propose.mutateAsync({
      circleId: circle.id,
      data: { position, nonce: state!.nonce, deadline: state!.now + DAY, publicKey: toBase64(memberKeys(seed).publicKey), viewer, ...kemFields(seed) },
    }));
  });

  const sign = (r: MuaRotation) => run(async () => {
    const signature = toBase64(signRotation(secretKey!, {
      vault, nonce: r.nonce, member: r.position, newPublicKey: fromBase64(r.publicKey), newViewer: r.viewer, deadline: r.deadline,
    }));
    update(await approve.mutateAsync({ circleId: circle.id, rotationId: r.id, data: { position: me!.position, signature } }));
    celebrate();
  });

  const execute = (r: MuaRotation) => run(async () => {
    const signer = await testnetSigner();
    const approvals = r.approvals.slice(0, circle.threshold).map((a) => ({ member: a.position, publicKey: circle.members[a.position]!.publicKey, signature: a.signature }));
    await confirm(reader, await rotateKey(signer, vault, { approvals, member: r.position, publicKey: r.publicKey, viewer: r.viewer, deadline: r.deadline }));
    update(await apply.mutateAsync({ circleId: circle.id, rotationId: r.id }));
    await chain.refetch();
    celebrate();
  });

  return (
    <Block title={t('Replace a key', 'Anahtar yenile', '更换密钥')}>
      {!state ? (
        <p className="text-muted-foreground">{t('This vault was created before keys could be replaced. New vaults support it.', 'Bu kasa anahtar yenileme eklenmeden önce kuruldu. Yeni kasalar destekliyor.', '此金库创建时还不支持更换密钥。新金库支持此功能。')}</p>
      ) : (
        <>
          <p className="max-w-[60ch]">{t(
            `Lost a key, or think it was copied? Make a new one on your device. It takes over only after ${circle.threshold} members sign, and payments not yet sent are cancelled.`,
            `Anahtarını kaybettin ya da kopyalandığını mı düşünüyorsun? Cihazında yenisini üret. Ancak ${circle.threshold} üye imzalayınca geçerli olur; henüz gönderilmemiş ödemeler iptal olur.`,
            `密钥丢失了，或怀疑被复制？在你的设备上生成一个新密钥。只有 ${circle.threshold} 位成员签名后，新密钥才会接管；尚未发送的付款会被取消。`,
          )}{circle.private && ' ' + t('The new key cannot read older amounts.', 'Yeni anahtar eski tutarları okuyamaz.', '新密钥无法读取旧金额。')}</p>
          <button type="button" className="link mt-3 min-h-11" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="button-mua-rotate-open">{t('Request a new key', 'Yeni anahtar iste', '申请新密钥')}</button>
          {open && (
            <div className="mt-2 flex flex-wrap items-end gap-4">
              <label className="block text-sm font-bold">{t('Which member are you?', 'Hangi üyesin?', '你是哪位成员？')}
                <select className="field mt-1 block" value={position} onChange={(e) => setPosition(Number(e.target.value))} data-testid="select-mua-rotate">
                  {circle.members.map((m) => <option key={m.position} value={m.position}>{m.name}</option>)}
                </select>
              </label>
              <button type="button" className="btn btn-ink" disabled={busy} onClick={request} data-testid="button-mua-rotate">{t('Make my new key', 'Yeni anahtarımı üret', '生成我的新密钥')}</button>
            </div>
          )}
          {next && circle.rotations.some((r) => !r.applied && r.publicKey === toBase64(memberKeys(next).publicKey)) && (
            <div className="mt-4 bg-rose p-4 text-sm">
              <p>{t('Your new key is waiting in this browser. Back it up now.', 'Yeni anahtarın bu tarayıcıda bekliyor. Şimdi yedekle.', '你的新密钥已保存在此浏览器中。现在备份。')}</p>
              <button type="button" className="btn btn-line mt-2" onClick={exportBackup}><Download className="size-5" />{t('Back up the new key', 'Yeni anahtarı yedekle', '备份新密钥')}</button>
            </div>
          )}
          <ul className="mt-4 space-y-4" data-testid="list-mua-rotations">
            {circle.rotations.map((r) => {
              const status = r.applied || onChain(r) ? 'done' : r.nonce !== state.nonce ? 'closed' : r.deadline < state.now ? 'expired'
                : r.approvals.length >= circle.threshold ? 'ready' : 'open';
              if (status === 'closed' || status === 'expired') return null;
              const signed = r.approvals.some((a) => a.position === me?.position);
              return (
                <li key={r.id} className="border-2 border-ink p-4" data-testid={`card-rotation-${status}`}>
                  <p className="font-bold">{t(`New key for ${circle.members[r.position]?.name}`, `${circle.members[r.position]?.name} için yeni anahtar`, `${circle.members[r.position]?.name} 的新密钥`)}</p>
                  <p className="mono mt-1 text-sm">{t('Key', 'Anahtar', '密钥')} {fingerprint(r.publicKey)}</p>
                  {status !== 'done' && <p className="mt-2 text-sm">{t('Anyone with the link can ask. Sign only after that person reads you this code.', 'Linki olan herkes isteyebilir. Yalnızca o kişi bu kodu sana bizzat okuduktan sonra imzala.', '任何拥有链接的人都可以发起申请。只有那个人亲自读出此代码后，才签名。')}</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {status === 'done' && <span className="bg-teal px-3 py-2 font-bold text-paper">{t('Replaced', 'Değiştirildi', '已更换')}</span>}
                    {status !== 'done' && <span className="text-sm font-semibold">{t('Signed', 'İmzalayan', '已签名')} {r.approvals.length}/{circle.threshold}</span>}
                    {status === 'open' && me && !signed && <button type="button" className="btn btn-ink" disabled={busy} onClick={() => sign(r)} data-testid="button-mua-rotate-sign">{t('Sign the change', 'Değişikliği imzala', '签署变更')}</button>}
                    {status === 'ready' && <button type="button" className="btn btn-ink" disabled={busy} onClick={() => execute(r)} data-testid="button-mua-rotate-send">{t('Replace on chain (needs a wallet)', 'Zincirde değiştir (cüzdan gerekir)', '在链上更换（需要钱包）')}</button>}
                    {status !== 'done' && <TimeLeft seconds={r.deadline - state.now} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Block>
  );
}

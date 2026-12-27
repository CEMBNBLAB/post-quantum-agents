// Sign, then send: used by the Send tab and by the approval window.
import { secrets, touch } from './session.ts';
import { button, copyButton, h, link, note, t } from './dom.ts';
import { EXPLORER, confirmTx, provider, readSafe, refusal, relay, selfRelay, sign, walletRecord, type Bundle, type Payment } from './wallet.ts';
import type { Key } from './i18n.ts';

const REFUSALS: Record<string, Key> = {
  wrongKey: 'wrongKey', amount: 'badAddress', overLimit: 'overLimit', overDaily: 'overDaily', balance: 'insufficient', noTokens: 'noTokens', noTokenLimit: 'noTokenLimit',
};

/** Shows each step in `out`. Calls `sent` with the transaction hash once a node has accepted it. */
export async function pay(payment: Payment, out: HTMLElement, sent: (hash: string, bundle: Bundle) => void | Promise<void>) {
  out.replaceChildren(note(t('working'), 'busy'));
  try {
    const stored = await secrets();
    const record = stored && walletRecord(stored);
    if (!record?.address) throw new Error('LOCKED');
    await touch();
    const state = await readSafe(provider, record.address);
    if (!state.genuine) return out.replaceChildren(note(t('notGenuine'), 'bad'));
    const why = await refusal(record, state, payment);
    if (why) return out.replaceChildren(h('p', { class: 'note bad', 'data-testid': 'ext-refused' }, t(REFUSALS[why]!)));
    const bundle = sign(record, state, payment);
    const status = h('div', {});
    out.replaceChildren(
      h('p', { class: 'note ok', 'data-testid': 'ext-signed' }, t('signed')),
      h('div', { class: 'row' }, copyButton(t('copyBundle'), () => JSON.stringify(bundle), 'ext-copy-bundle')),
      status,
    );
    const done = async (hash: string, how: string) => {
      status.replaceChildren(note(`${how} ${t('working')}`, 'busy'));
      // Reported as soon as it is on its way: closing the window must not look like a refusal.
      await sent(hash, bundle);
      await confirmTx(hash);
      status.replaceChildren(h('p', { class: 'note ok', 'data-testid': 'ext-confirmed' }, `${how} ${t('confirmed')}. `, link(t('explorer'), `${EXPLORER}/tx/${hash}`)));
    };
    try {
      await done(await relay(bundle), t('gasless'));
    } catch (error) {
      status.replaceChildren(
        note(`${t('relayFailed')} ${(error as Error).message}`, 'bad'),
        button(t('selfRelay'), () => void (async () => {
          try {
            await done(await selfRelay(bundle, stored!['ext-gas']!), '');
          } catch {
            status.append(note(t('failed'), 'bad'));
          }
        })(), 'line', 'ext-self-relay'),
      );
    }
  } catch {
    out.replaceChildren(note(t('failed'), 'bad'));
  }
}

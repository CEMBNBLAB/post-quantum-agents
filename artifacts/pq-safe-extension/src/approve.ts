// The approval window: a site asks to connect, or to pay.
import type { Pending } from './background.ts';
import { brand, button, field, h, input, loadLang, note, short, t } from './dom.ts';
import { pay } from './pay.ts';
import { secrets, sealedVault, unlock } from './session.ts';
import { provider, readToken, show, walletRecord } from './wallet.ts';

const root = document.getElementById('app')!;
const id = new URLSearchParams(location.search).get('id')!;
const send = (message: object) => chrome.runtime.sendMessage({ ...message, id });

async function render(): Promise<void> {
  const request = (await send({ type: 'request' })) as Pending | null;
  if (!request) return window.close();
  const reject = () => void send({ type: 'reject' }).then(() => window.close());
  const frame = (...children: (Node | null)[]) => root.replaceChildren(brand(), h('p', { class: 'testnet' }, t('testnet')), h('p', { class: 'mono origin', 'data-testid': 'approve-origin' }, request.origin), ...children.filter((c): c is Node => !!c));

  if (!(await sealedVault())) return frame(note(t('noWallet'), 'bad'), button(t('close'), reject, 'line'));
  const stored = await secrets();
  if (!stored) {
    const pass = input({ type: 'password', 'data-testid': 'ext-pass' });
    const error = h('div', {});
    const submit = async () => {
      try {
        await unlock(pass.value);
        await render();
      } catch {
        error.replaceChildren(note(t('wrongPass'), 'bad'));
      }
    };
    return frame(h('form', { onsubmit: (e: Event) => { e.preventDefault(); void submit(); } }, field(t('passphrase'), pass), error, h('div', { class: 'row' }, h('button', { class: 'btn ink', 'data-testid': 'ext-unlock' }, t('unlock')), button(t('reject'), reject, 'line'))));
  }
  const record = walletRecord(stored);
  if (!record?.address) return frame(note(t('noWallet'), 'bad'), button(t('close'), reject, 'line'));

  if (request.kind === 'connect') {
    const approve = async () => {
      const { sites = [] } = (await chrome.storage.local.get('sites')) as { sites?: string[] };
      await chrome.storage.local.set({ sites: [...new Set([...sites, request.origin])], account: record.address });
      await send({ type: 'approve', result: record.address });
      window.close();
    };
    return frame(h('h1', { class: 'display' }, t('connectTitle')), h('p', {}, t('connectBody')), h('p', { class: 'mono' }, record.address), h('div', { class: 'row' }, button(t('approve'), () => void approve(), 'ink', 'approve'), button(t('reject'), reject, 'line', 'reject')));
  }

  const p = request.payment!;
  const amount = BigInt(p.amount);
  let shown = `${show(amount)} tBNB`;
  if (p.token) {
    try {
      const token = await readToken(provider, record.address, p.token, 4);
      shown = `${show(amount, token.decimals)} ${token.symbol}`;
    } catch {
      return frame(note(t('notToken'), 'bad'), button(t('close'), reject, 'line'));
    }
  }
  const out = h('div', { 'aria-live': 'polite' });
  const close = button(t('reject'), reject, 'line', 'reject');
  const approve = button(t('approve'), () => {
    approve.disabled = true;
    close.disabled = true;
    // The page gets the hash once the transaction is submitted; the window stays to show the result.
    void pay({ to: p.recipient, amount, token: p.token }, out, async (hash) => {
      await send({ type: 'approve', result: hash });
      close.textContent = t('close');
      close.onclick = () => window.close();
    }).finally(() => { close.disabled = false; });
  }, 'ink', 'approve');
  frame(
    h('h1', { class: 'display' }, t('sendTitle')),
    h('dl', {}, h('dt', {}, t('amount')), h('dd', { class: 'display big' }, shown), h('dt', {}, t('to')), h('dd', { class: 'mono' }, p.recipient), p.token ? h('dt', {}, t('asset')) : null, p.token ? h('dd', { class: 'mono' }, short(p.token)) : null),
    h('div', { class: 'row' }, approve, close),
    out,
  );
}

// Keeps the background worker, and so the waiting request, alive while this window is open.
setInterval(() => void send({ type: 'ping' }), 20_000);
void loadLang().then(render);

import { parseEther, parseUnits, getAddress, isAddress } from 'ethers';
import { openNote, sealNote, kemFields } from '../../post-quantum-agents/src/lib/notes.ts';
import { brand, button, copyButton, field, h, input, lang, link, loadLang, note, setLang, short, t } from './dom.ts';
import { LANGS, type Lang } from './i18n.ts';
import { pay } from './pay.ts';
import { create, importBackup, lock, secrets, sealedVault, setSecret, touch, unlock } from './session.ts';
import {
  API, EXPLORER, FAUCET, PRESET_TOKENS, deploy, draftRecord, gasWallet, hashOfKey, newGasKey, provider, readSafe, readToken,
  safeKeys, show, verifySignature, walletRecord, type SafeRecord,
} from './wallet.ts';

const root = document.getElementById('app')!;
type Tab = 'wallet' | 'send' | 'verify' | 'settings';
let tab: Tab = 'wallet';
const inTab = new URLSearchParams(location.search).has('tab');
const version = chrome.runtime.getManifest().version;

interface Sent { hash: string; to: string; label: string; memo?: string }
const history = async () => ((await chrome.storage.local.get('activity'))['activity'] ?? []) as Sent[];

const header = (unlocked: boolean) => h('header', {}, brand(),
  h('div', { class: 'langs', role: 'group', 'aria-label': t('language') }, ...LANGS.map((l: Lang) =>
    h('button', { type: 'button', class: l === lang ? 'on' : '', 'aria-pressed': String(l === lang), 'data-testid': `lang-${l}`, onclick: () => void setLang(l).then(render) }, l === 'zh' ? '中文' : l.toUpperCase()))),
  unlocked ? button(t('lock'), () => void lock().then(render), 'line small', 'ext-lock') : null);

const frame = (unlocked: boolean, ...children: (Node | null)[]) =>
  root.replaceChildren(header(unlocked), h('p', { class: 'testnet' }, t('testnet')), ...children.filter((c): c is Node => !!c));

function onboarding() {
  const pass = input({ type: 'password', autocomplete: 'new-password', 'data-testid': 'ext-pass' });
  const again = input({ type: 'password', autocomplete: 'new-password', 'data-testid': 'ext-pass-again' });
  const file = input({ type: 'file', accept: '.json,application/json', 'data-testid': 'ext-file' });
  const filePass = input({ type: 'password', 'data-testid': 'ext-file-pass' });
  const error = h('div', {});
  const fail = (key: 'mismatch' | 'short' | 'wrongPass') => error.replaceChildren(note(t(key), 'bad'));
  const make = async () => {
    if (pass.value.length < 10) return fail('short');
    if (pass.value !== again.value) return fail('mismatch');
    await create(pass.value, { 'ext-gas': newGasKey() });
    await render();
  };
  const restore = async () => {
    try {
      await importBackup(await file.files![0]!.text(), filePass.value);
      const stored = (await secrets())!;
      if (!stored['ext-gas']) await setSecret('ext-gas', newGasKey());
      const record = walletRecord(stored);
      if (record?.address) await chrome.storage.local.set({ account: record.address });
      await render();
    } catch {
      fail('wrongPass');
    }
  };
  // Closing a file picker can close the popup, so importing happens in a full tab.
  const restoreSection = inTab
    ? h('div', {}, file, field(t('passphrase'), filePass), button(t('import'), () => void restore(), 'line', 'ext-import'))
    : button(t('importBackup'), () => { void chrome.tabs.create({ url: 'popup.html?tab=1' }); }, 'line');
  frame(false,
    h('h1', { class: 'display' }, t('createTitle')), h('p', {}, t('createHint')),
    h('form', { onsubmit: (e: Event) => { e.preventDefault(); void make(); } }, field(t('passphrase'), pass), field(t('repeat'), again), h('button', { class: 'btn ink', 'data-testid': 'ext-create-vault' }, t('createVault'))),
    h('h2', { class: 'display' }, t('importBackup')), restoreSection, error);
}

function locked() {
  const pass = input({ type: 'password', autofocus: true, 'data-testid': 'ext-pass' });
  const error = h('div', {});
  const submit = async () => {
    try {
      await unlock(pass.value);
      await render();
    } catch {
      error.replaceChildren(note(t('wrongPass'), 'bad'));
    }
  };
  frame(false, h('form', { onsubmit: (e: Event) => { e.preventDefault(); void submit(); } }, field(t('passphrase'), pass), error, h('button', { class: 'btn ink', 'data-testid': 'ext-unlock' }, t('unlock'))), h('p', { class: 'muted' }, t('autoLock')));
}

const saveRecord = async (record: SafeRecord) => {
  await setSecret('safe', JSON.stringify(record));
  if (record.address) await chrome.storage.local.set({ account: record.address });
};

function gasCard(key: string) {
  const address = gasWallet(key).address;
  const balance = h('b', { 'data-testid': 'ext-gas-balance' }, '…');
  void provider.getBalance(address).then((b) => { balance.textContent = `${show(b)} tBNB`; }, () => {});
  return h('section', { class: 'card' }, h('h2', { class: 'display' }, t('gasAccount')), h('p', { class: 'mono', 'data-testid': 'ext-gas-address' }, address), h('p', {}, balance), h('p', { class: 'muted' }, t('gasHint')),
    h('div', { class: 'row' }, copyButton(t('copy'), () => address), link(t('faucet'), FAUCET)));
}

function newWallet(stored: Record<string, string>, record: SafeRecord | null) {
  const funding = input({ inputmode: 'decimal', value: '0.002', 'data-testid': 'ext-funding' });
  const limit = input({ inputmode: 'decimal', value: '0.001', 'data-testid': 'ext-limit' });
  const daily = input({ inputmode: 'decimal', value: '0.002', 'data-testid': 'ext-daily' });
  const out = h('div', { 'aria-live': 'polite' });
  const run = async () => {
    let draft: SafeRecord;
    try {
      draft = record ?? draftRecord(funding.value, limit.value, daily.value);
    } catch {
      return out.replaceChildren(note(t('amounts'), 'bad'));
    }
    out.replaceChildren(note(t('working'), 'busy'));
    try {
      if (!draft.deployTx && (await provider.getBalance(gasWallet(stored['ext-gas']!).address)) <= BigInt(draft.funding)) return out.replaceChildren(note(t('needGas'), 'bad'));
      await touch();
      // The key is saved before anything is funded.
      await saveRecord(draft);
      await deploy(draft, stored['ext-gas']!, saveRecord);
      await render();
    } catch {
      out.replaceChildren(note(t('failed'), 'bad'));
    }
  };
  return h('section', {}, h('h2', { class: 'display' }, t('newWallet')),
    record ? null : h('div', {}, field(t('moveIn'), funding), field(t('perTx'), limit), field(t('daily'), daily)),
    button(record ? t('finishDeploy') : t('deploy'), () => void run(), 'ink', 'ext-deploy'), out);
}

async function walletTab(record: SafeRecord) {
  const address = record.address!;
  const balance = h('p', { class: 'display big', 'data-testid': 'ext-balance' }, '…');
  const limits = h('p', { class: 'mono' }, '…');
  const list = h('ul', { 'data-testid': 'ext-tokens' });
  const error = h('div', {});
  const add = input({ placeholder: '0x…', class: 'mono' });
  const custom = ((await chrome.storage.local.get('tokens'))['tokens'] ?? []) as string[];
  void (async () => {
    try {
      const state = await readSafe(provider, address);
      if (!state.genuine) return error.replaceChildren(note(t('notGenuine'), 'bad'));
      balance.textContent = `${show(state.balance)} tBNB`;
      limits.textContent = `${show(state.limit)} · ${show(state.periodSpent)} / ${show(state.periodLimit)} tBNB`;
      if (state.keyHash !== hashOfKey(safeKeys(record.seed).publicKey)) error.replaceChildren(note(t('wrongKey'), 'bad'));
      for (const token of [...PRESET_TOKENS, ...custom]) {
        const info = await readToken(provider, address, token, state.version).catch(() => null);
        if (info) list.append(h('li', {}, h('span', {}, h('b', {}, info.symbol), ' ', h('span', { class: 'mono' }, short(info.token))), h('b', { class: 'mono' }, show(info.balance, info.decimals))));
      }
    } catch {
      error.replaceChildren(note(t('failed'), 'bad'));
    }
  })();
  const addToken = async () => {
    try {
      if (!isAddress(add.value.trim())) throw new Error();
      await readToken(provider, address, getAddress(add.value.trim()), 4);
      await chrome.storage.local.set({ tokens: [...new Set([...custom, getAddress(add.value.trim())])].slice(0, 20) });
      await render();
    } catch {
      error.replaceChildren(note(t('notToken'), 'bad'));
    }
  };
  return [
    h('section', { class: 'card' }, h('p', { class: 'muted' }, t('balance')), balance, h('p', { class: 'mono', 'data-testid': 'ext-address' }, address),
      h('div', { class: 'row' }, copyButton(t('copy'), () => address), link(t('explorer'), `${EXPLORER}/address/${address}`)),
      h('p', { class: 'muted' }, t('limits')), limits),
    h('section', {}, h('h2', { class: 'display' }, t('tokens')), list, h('div', { class: 'row' }, add, button(t('addToken'), () => void addToken(), 'line')), h('p', { class: 'muted' }, t('tokenLimits'), ' ', link(`${API}/wallet`, `${API}/wallet`))),
    error,
  ];
}

async function sendTab(record: SafeRecord) {
  const asset = h('select', { 'data-testid': 'ext-asset' }, h('option', { value: '' }, 'tBNB'));
  const decimals = new Map<string, number>();
  const symbols = new Map<string, string>();
  const custom = ((await chrome.storage.local.get('tokens'))['tokens'] ?? []) as string[];
  void (async () => {
    for (const token of [...PRESET_TOKENS, ...custom]) {
      const info = await readToken(provider, record.address!, token, 4).catch(() => null);
      if (!info || !info.balance) continue;
      decimals.set(token, info.decimals);
      symbols.set(token, info.symbol);
      asset.append(h('option', { value: token }, info.symbol));
    }
  })();
  const to = input({ placeholder: '0x…', class: 'mono', 'data-testid': 'ext-to' });
  const amount = input({ inputmode: 'decimal', value: '0.0001', 'data-testid': 'ext-amount' });
  const memo = input({ maxlength: '120', 'data-testid': 'ext-memo' });
  const out = h('div', { 'aria-live': 'polite' });
  const activity = h('ul', { 'data-testid': 'ext-activity' });
  // A memo is sealed to this wallet's own ML-KEM-768 key.
  const context = record.address!;
  const showActivity = async () => {
    activity.replaceChildren(...await Promise.all((await history()).map(async (a) => h('li', { class: 'stack' },
      h('span', {}, h('b', {}, a.label), ' → ', h('span', { class: 'mono' }, short(a.to)), ' ', link(short(a.hash), `${EXPLORER}/tx/${a.hash}`)),
      a.memo ? h('span', { class: 'muted' }, await openNote(a.memo, record.seed, 0, context).catch(() => '…')) : null))));
  };
  void showActivity();
  const submit = h('button', { class: 'btn ink', 'data-testid': 'ext-send' }, t('signSend'));
  const go = async () => {
    let value: bigint;
    try {
      const text = amount.value.trim().replace(',', '.');
      value = asset.value ? parseUnits(text, decimals.get(asset.value)) : parseEther(text);
      if (!isAddress(to.value.trim()) || value <= 0n) throw new Error();
    } catch {
      return out.replaceChildren(note(t('badAddress'), 'bad'));
    }
    const recipient = getAddress(to.value.trim());
    const token = asset.value || null;
    const label = `${amount.value.trim()} ${token ? symbols.get(token) : 'tBNB'}`;
    const text = memo.value.trim();
    submit.disabled = true;
    await pay({ to: recipient, amount: value, token }, out, async (hash) => {
      const self = { position: 0, publicKey: btoa(Array.from(safeKeys(record.seed).publicKey, (b) => String.fromCharCode(b)).join('')), ...kemFields(record.seed) };
      const sealed = text ? await sealNote(text, [self], context) : undefined;
      await chrome.storage.local.set({ activity: [{ hash, to: recipient, label, memo: sealed }, ...(await history())].slice(0, 20) });
      await showActivity();
    });
    submit.disabled = false;
  };
  return [
    h('form', { onsubmit: (e: Event) => { e.preventDefault(); void go(); } }, field(t('asset'), asset), field(t('to'), to), field(t('amount'), amount), field(t('memo'), memo), submit),
    out,
    h('section', {}, h('h2', { class: 'display' }, t('activity')), activity),
  ];
}

function verifyTab() {
  const area = (testid: string) => h('textarea', { rows: '2', class: 'mono', spellcheck: 'false', 'data-testid': testid });
  const bundle = area('ext-bundle');
  const key = area('ext-key');
  const message = area('ext-message');
  const signature = area('ext-signature');
  const out = h('div', { 'aria-live': 'polite' });
  bundle.addEventListener('input', () => {
    try {
      const b = JSON.parse(bundle.value) as { publicKey: string; digest: string; signature: string };
      key.value = b.publicKey;
      message.value = b.digest;
      signature.value = b.signature;
    } catch {
      // Still being typed.
    }
  });
  const check = () => {
    let ok = false;
    try {
      ok = verifySignature(key.value, message.value, signature.value);
    } catch {
      // Unreadable input is not a valid signature.
    }
    out.replaceChildren(h('p', { class: `note ${ok ? 'ok' : 'bad'}`, 'data-testid': 'ext-verdict' }, t(ok ? 'valid' : 'invalid')));
  };
  return [h('p', {}, t('verifyHint')), field(t('bundle'), bundle), field(t('publicKey'), key), field(t('message'), message), field(t('signature'), signature), button(t('verify'), check, 'ink', 'ext-verify'), out, h('p', { class: 'muted' }, t('bundleNote'), ' ', link(`${API}/verify`, `${API}/verify`))];
}

async function settingsTab(stored: Record<string, string>) {
  const { sites = [] } = (await chrome.storage.local.get('sites')) as { sites?: string[] };
  const download = async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await sealedVault())], { type: 'application/json' }));
    h('a', { href: url, download: 'my-keys.pqa-wallet.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const remove = async () => {
    if (!window.confirm(t('removeConfirm'))) return;
    await lock();
    await chrome.storage.local.remove(['vault', 'account', 'sites', 'activity', 'tokens']);
    await render();
  };
  return [
    button(t('exportBackup'), () => void download(), 'ink', 'ext-export'),
    gasCard(stored['ext-gas']!),
    h('section', {}, h('h2', { class: 'display' }, t('sites')), sites.length
      ? h('ul', {}, ...sites.map((site) => h('li', {}, h('span', { class: 'mono' }, site), button(t('disconnect'), () => void chrome.storage.local.set({ sites: sites.filter((s) => s !== site) }).then(render), 'line small'))))
      : h('p', {}, t('none'))),
    h('p', { class: 'muted' }, `${t('autoLock')} v${version}`),
    button(t('remove'), () => void remove(), 'line'),
  ];
}

async function render(): Promise<void> {
  if (!(await sealedVault())) return onboarding();
  const stored = await secrets();
  if (!stored) return locked();
  await touch();
  const record = walletRecord(stored);
  const tabs = h('nav', {}, ...(['wallet', 'send', 'verify', 'settings'] as const).map((name) =>
    h('button', { type: 'button', class: name === tab ? 'on' : '', 'data-testid': `ext-tab-${name}`, onclick: () => { tab = name; void render(); } }, t(name))));
  const content = tab === 'verify' ? verifyTab()
    : tab === 'settings' ? await settingsTab(stored)
      : record?.address ? (tab === 'send' ? await sendTab(record) : await walletTab(record))
        : [gasCard(stored['ext-gas']!), newWallet(stored, record)];
  frame(true, tabs, ...content);
}

void loadLang().then(render);

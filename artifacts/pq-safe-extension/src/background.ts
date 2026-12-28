// Routes requests from web pages, opens the approval window and locks the vault. It never signs.
import { LOCK_ALARM, secrets } from './session.ts';
import { CHAIN_HEX, ProviderError, READ_METHODS, notSupported, parseTransaction, rejected, unauthorized } from './provider.ts';
import { RPC } from './wallet.ts';

export interface Pending {
  id: string;
  kind: 'connect' | 'send';
  origin: string;
  payment?: { recipient: string; amount: string; token: string | null };
}
interface Waiting { request: Pending; window?: number; done: (error: ProviderError | null, result?: string) => void }

const waiting = new Map<string, Waiting>();

// Content scripts may not read the vault.
void chrome.storage.local.setAccessLevel?.({ accessLevel: chrome.storage.AccessLevel.TRUSTED_CONTEXTS });
// The unlocked session key lives here.
void chrome.storage.session.setAccessLevel?.({ accessLevel: chrome.storage.AccessLevel.TRUSTED_CONTEXTS });

chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === LOCK_ALARM) void secrets(); });

const account = async () => (await chrome.storage.local.get('account'))['account'] as string | undefined;
const connected = async () => ((await chrome.storage.local.get('sites'))['sites'] ?? []) as string[];

function ask(request: Omit<Pending, 'id'>): Promise<string> {
  if (waiting.size >= 5 || [...waiting.values()].some((w) => w.request.origin === request.origin)) {
    return Promise.reject(new ProviderError(-32002, 'A request from this site is already waiting.'));
  }
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const entry: Waiting = {
      request: { ...request, id },
      done: (error, result) => {
        waiting.delete(id);
        if (error) reject(error);
        else resolve(result!);
      },
    };
    waiting.set(id, entry);
    chrome.windows.create({ url: `approve.html?id=${id}`, type: 'popup', width: 400, height: 660 })
      .then((w) => { entry.window = w?.id; }, () => entry.done(rejected()));
  });
}

chrome.windows.onRemoved.addListener((closed) => {
  for (const w of waiting.values()) if (w.window === closed) w.done(rejected());
});

async function handle(origin: string, method: string, params: unknown): Promise<unknown> {
  if (method === 'eth_chainId') return CHAIN_HEX;
  if (method === 'net_version') return '97';
  const address = await account();
  const allowed = !!address && (await connected()).includes(origin);
  if (method === 'eth_accounts') return allowed ? [address] : [];
  if (method === 'eth_requestAccounts') {
    if (allowed) return [address];
    return [await ask({ kind: 'connect', origin })];
  }
  if (method === 'wallet_switchEthereumChain') {
    if ((params as [{ chainId?: string }])?.[0]?.chainId === CHAIN_HEX) return null;
    throw new ProviderError(4902, 'This wallet works on BSC Testnet (0x61) only.');
  }
  if (method === 'eth_sendTransaction') {
    if (!allowed) throw unauthorized();
    const tx = parseTransaction(params, address!);
    return ask({ kind: 'send', origin, payment: { recipient: tx.recipient, amount: tx.amount.toString(), token: tx.token ? tx.to : null } });
  }
  if (READ_METHODS.includes(method)) {
    const response = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params ?? [] }) });
    const body = (await response.json()) as { result?: unknown; error?: { code: number; message: string } };
    if (body.error) throw new ProviderError(body.error.code, body.error.message);
    return body.result;
  }
  throw notSupported(method);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  // Our own pages (popup, approval window) as opposed to a content script on a website.
  const internal = sender.url?.startsWith(chrome.runtime.getURL('')) ?? false;
  if (internal) {
    const w = waiting.get(message.id);
    if (message.type === 'request') reply(w?.request ?? null);
    else if (message.type === 'approve' && w) { w.done(null, message.result); reply(true); }
    else if (message.type === 'reject' && w) { w.done(rejected()); reply(true); }
    else reply(true); // keep-alive
    return false;
  }
  if (message.type !== 'rpc' || typeof message.method !== 'string' || !sender.url || sender.frameId !== 0) return false;
  // The origin comes from the browser, never from the page.
  const origin = new URL(sender.url).origin;
  handle(origin, message.method, message.params).then(
    (result) => reply({ result }),
    (error: ProviderError) => reply({ error: { code: error.code ?? -32603, message: error.message } }),
  );
  return true;
});

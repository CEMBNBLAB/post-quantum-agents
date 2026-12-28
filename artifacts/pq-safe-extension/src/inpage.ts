// The EIP-1193 provider the page sees, announced through EIP-6963 and as window.pqSafe.
// It does not take over window.ethereum.
declare const __ICON__: string;

(() => {
  if (window !== window.top) return;
  let next = 0;
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const emit = (event: string, value: unknown) => listeners.get(event)?.forEach((l) => l(value));

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.target !== 'pqa-inpage') return;
    const { id, result, error } = event.data;
    const call = waiting.get(id);
    if (!call) return;
    waiting.delete(id);
    if (error) call.reject(Object.assign(new Error(error.message), { code: error.code }));
    else call.resolve(result);
  });

  const provider = Object.freeze({
    isPqSafe: true,
    async request({ method, params }: { method: string; params?: unknown }) {
      const id = ++next;
      const result = await new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        window.postMessage({ target: 'pqa-content', id, method, params }, window.location.origin);
      });
      if (method === 'eth_requestAccounts') emit('accountsChanged', result);
      return result;
    },
    on(event: string, listener: (value: unknown) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
      return provider;
    },
    removeListener(event: string, listener: (value: unknown) => void) {
      listeners.get(event)?.delete(listener);
      return provider;
    },
  });

  Object.defineProperty(window, 'pqSafe', { value: provider, configurable: false, writable: false });

  const detail = Object.freeze({
    info: Object.freeze({ uuid: crypto.randomUUID?.() ?? 'f0c9c1b2-6a8e-4a57-9d1a-7e2f5b0c9a11', name: 'PQ Safe Wallet', icon: __ICON__, rdns: 'fun.pqagents.wallet' }),
    provider,
  });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
})();

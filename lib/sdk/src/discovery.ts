// EIP-6963 discovery of PQ Safe Wallet. Any script in the page can announce any name, so finding a provider
// is not proof of which wallet it is.
export const PQ_SAFE_RDNS = 'fun.pqagents.wallet';

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on?(event: string, listener: (value: any) => void): unknown;
  removeListener?(event: string, listener: (value: any) => void): unknown;
}

export interface ProviderInfo { uuid: string; name: string; icon: string; rdns: string }
export interface ProviderDetail { info: ProviderInfo; provider: Eip1193Provider }

export interface DiscoveryOptions {
  /** Where the events are dispatched. Defaults to `window`; without one nothing is found. */
  target?: EventTarget;
}

const page = (target?: EventTarget) => target ?? (typeof window === 'undefined' ? undefined : window);

/** Calls `callback` for each announcement with PQ Safe Wallet's rdns, now and later. Returns a function that stops listening. */
export function onAnnounce(callback: (detail: ProviderDetail) => void, options: DiscoveryOptions = {}): () => void {
  const target = page(options.target);
  if (!target) return () => {};
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<ProviderDetail | undefined>).detail;
    if (detail?.info?.rdns === PQ_SAFE_RDNS && typeof detail.provider?.request === 'function') callback(detail);
  };
  target.addEventListener('eip6963:announceProvider', listener);
  target.dispatchEvent(new Event('eip6963:requestProvider'));
  return () => target.removeEventListener('eip6963:announceProvider', listener);
}

/** The provider if the wallet answers straight away (an installed extension does), otherwise null. */
export function findProvider(options: DiscoveryOptions = {}): Eip1193Provider | null {
  let found: Eip1193Provider | null = null;
  onAnnounce((detail) => { found ??= detail.provider; }, options)();
  return found;
}

/** Waits up to `timeoutMs` for the wallet to announce itself. Resolves to null if it does not. */
export function requestProvider(options: DiscoveryOptions & { timeoutMs?: number } = {}): Promise<Eip1193Provider | null> {
  if (!page(options.target)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    let stop: (() => void) | undefined;
    const finish = (provider: Eip1193Provider | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stop?.();
      resolve(provider);
    };
    const timer = setTimeout(() => finish(null), options.timeoutMs ?? 500);
    stop = onAnnounce((detail) => finish(detail.provider), options);
    // The answer usually arrives during onAnnounce, before `stop` exists.
    if (done) stop();
  });
}

/** The `target` option of wagmi's `injected()` connector. */
export const pqSafeTarget = () => ({
  id: PQ_SAFE_RDNS,
  name: 'PQ Safe Wallet',
  provider: (win?: unknown) => (findProvider(win ? { target: win as EventTarget } : {}) ?? undefined) as any,
});

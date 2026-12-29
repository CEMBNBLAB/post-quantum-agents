// The rules the /developers demo applies, mirroring PQAgentAccount v6's session agent checks and circuit breaker.
// Display only: nothing here talks to a chain.
export const ETH = 10n ** 18n;
export const DEMO_POLICY = { perPayment: ETH / 10n, daily: ETH / 4n, maxStrikes: 2, shop: '0x2222222222222222222222222222222222222222' } as const;
export const DEMO_UNKNOWN = '0x9999999999999999999999999999999999999999';

export interface DemoState { balance: bigint; spent: bigint; nonce: number; strikes: number; frozen: boolean; recoveryNonce: number }
export const DEMO_START: DemoState = { balance: ETH, spent: 0n, nonce: 0, strikes: 0, frozen: false, recoveryNonce: 0 };

export type DemoReason = 'TARGET_NOT_ALLOWED' | 'OVER_LIMIT' | 'OVER_PERIOD_LIMIT';
export type DemoOutcome =
  | { kind: 'paid' }
  | { kind: 'strike'; reason: DemoReason; frozeNow: boolean }
  | { kind: 'refused' };

export function demoPay(state: DemoState, target: string, value: bigint): { state: DemoState; outcome: DemoOutcome } {
  if (state.frozen) return { state, outcome: { kind: 'refused' } };
  const reason: DemoReason | null = target.toLowerCase() !== DEMO_POLICY.shop ? 'TARGET_NOT_ALLOWED'
    : value <= 0n || value > DEMO_POLICY.perPayment ? 'OVER_LIMIT'
      : state.spent + value > DEMO_POLICY.daily ? 'OVER_PERIOD_LIMIT' : null;
  if (reason) {
    const strikes = state.strikes + 1;
    const frozen = strikes >= DEMO_POLICY.maxStrikes;
    return { state: { ...state, nonce: state.nonce + 1, strikes, frozen }, outcome: { kind: 'strike', reason, frozeNow: frozen } };
  }
  return { state: { ...state, nonce: state.nonce + 1, spent: state.spent + value, balance: state.balance - value }, outcome: { kind: 'paid' } };
}

export const demoUnfreeze = (state: DemoState): DemoState => ({ ...state, frozen: false, strikes: 0, recoveryNonce: state.recoveryNonce + 1 });

/** A plain decimal amount in tBNB as wei, or null. */
export function parseTbnb(text: string): bigint | null {
  const m = /^(\d{1,9})(?:[.,](\d{1,18}))?$/.exec(text.trim());
  return m ? BigInt(m[1]!) * ETH + BigInt((m[2] ?? '').padEnd(18, '0') || '0') : null;
}
export function formatTbnb(wei: bigint): string {
  const fraction = (wei % ETH).toString().padStart(18, '0').replace(/0+$/, '');
  return `${wei / ETH}${fraction ? `.${fraction}` : ''}`;
}

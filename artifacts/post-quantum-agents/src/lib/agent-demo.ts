// The rules the /developers demo applies, mirroring PQAgentAccount v7's session agent checks and circuit breaker.
// Display only: nothing here talks to a chain.
export const ETH = 10n ** 18n;
export const DEMO_POLICY = { perPayment: ETH / 10n, daily: ETH / 4n, maxStrikes: 2, shop: '0x2222222222222222222222222222222222222222' } as const;
export const DEMO_UNKNOWN = '0x9999999999999999999999999999999999999999';
/** A test token and a contract whose `deposit(uint256)` the agent may call. Placeholders, not real contracts. */
export const DEMO_USDT = '0x5555555555555555555555555555555555555555';
export const DEMO_VAULT = '0x3333333333333333333333333333333333333333';
export const DEMO_WALLET = '0x1111111111111111111111111111111111111111';
export const DEMO_TOKEN_POLICY = { perPayment: 10n * ETH, daily: 25n * ETH, maxApproval: 10n * ETH } as const;
/** `deposit(uint256)` calldata. */
export const demoDepositData = (amount: bigint): `0x${string}` => `0xb6b55f25${amount.toString(16).padStart(64, '0')}`;

export interface DemoState {
  balance: bigint; spent: bigint; nonce: number; strikes: number; frozen: boolean; recoveryNonce: number;
  usdt: bigint; usdtSpent: bigint; deposited: bigint;
  /** What the vault contract may still pull: zero between calls. */
  allowance: bigint;
}
export const DEMO_START: DemoState = { balance: ETH, spent: 0n, nonce: 0, strikes: 0, frozen: false, recoveryNonce: 0, usdt: 100n * ETH, usdtSpent: 0n, deposited: 0n, allowance: 0n };

export type DemoReason = 'TARGET_NOT_ALLOWED' | 'OVER_LIMIT' | 'OVER_PERIOD_LIMIT' | 'CALL_NOT_ALLOWED';
export type DemoOutcome =
  | { kind: 'paid' }
  | { kind: 'deposited' }
  | { kind: 'strike'; reason: DemoReason; frozeNow: boolean }
  | { kind: 'refused' };

export function demoPay(state: DemoState, target: string, value: bigint): { state: DemoState; outcome: DemoOutcome } {
  if (state.frozen) return { state, outcome: { kind: 'refused' } };
  const reason: DemoReason | null = target.toLowerCase() !== DEMO_POLICY.shop ? 'TARGET_NOT_ALLOWED'
    : value <= 0n || value > DEMO_POLICY.perPayment ? 'OVER_LIMIT'
      : state.spent + value > DEMO_POLICY.daily ? 'OVER_PERIOD_LIMIT' : null;
  if (reason) return strike(state, reason);
  return { state: { ...state, nonce: state.nonce + 1, spent: state.spent + value, balance: state.balance - value }, outcome: { kind: 'paid' } };
}

type Result = { state: DemoState; outcome: DemoOutcome };
function strike(state: DemoState, reason: DemoReason): Result {
  const strikes = state.strikes + 1;
  const frozen = strikes >= DEMO_POLICY.maxStrikes;
  return { state: { ...state, nonce: state.nonce + 1, strikes, frozen }, outcome: { kind: 'strike', reason, frozeNow: frozen } };
}

const tokenBreach = (state: DemoState, amount: bigint, most: bigint): DemoReason | null =>
  amount <= 0n || amount > most ? 'OVER_LIMIT' : state.usdtSpent + amount > DEMO_TOKEN_POLICY.daily ? 'OVER_PERIOD_LIMIT' : null;

/** A BEP-20 payment: the same allowed recipients, with the token's own caps. */
export function demoPayToken(state: DemoState, to: string, amount: bigint): Result {
  if (state.frozen) return { state, outcome: { kind: 'refused' } };
  const reason = to.toLowerCase() !== DEMO_POLICY.shop ? 'TARGET_NOT_ALLOWED' : tokenBreach(state, amount, DEMO_TOKEN_POLICY.perPayment);
  if (reason) return strike(state, reason);
  return { state: { ...state, nonce: state.nonce + 1, usdt: state.usdt - amount, usdtSpent: state.usdtSpent + amount }, outcome: { kind: 'paid' } };
}

/** The allowed `deposit()` call: approve exactly `amount`, let the vault pull it, set the approval back to zero. */
export function demoDeposit(state: DemoState, amount: bigint): Result {
  if (state.frozen) return { state, outcome: { kind: 'refused' } };
  const reason = tokenBreach(state, amount, DEMO_TOKEN_POLICY.maxApproval);
  if (reason) return strike(state, reason);
  return {
    state: { ...state, nonce: state.nonce + 1, usdt: state.usdt - amount, usdtSpent: state.usdtSpent + amount, deposited: state.deposited + amount, allowance: 0n },
    outcome: { kind: 'deposited' },
  };
}

/** An agent asking the wallet to call itself (to change its own rules) is never allowed. */
export function demoSelfCall(state: DemoState): Result {
  return state.frozen ? { state, outcome: { kind: 'refused' } } : strike(state, 'CALL_NOT_ALLOWED');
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

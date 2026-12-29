// A small client for the Post-Quantum Agents developer API (/api/v1). It never sends secret keys.
import type { Hex } from './verify.ts';
import type { RelayPayload, SignedWalletAction, WalletCreation } from './wallet.ts';

export class AgentApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly reason: string | undefined;
  readonly retryAfter: number | undefined;
  constructor(status: number, code: string, reason?: string, retryAfter?: number) {
    super(reason ? `${code}: ${reason}` : code);
    this.name = 'AgentApiError';
    this.status = status;
    this.code = code;
    this.reason = reason;
    this.retryAfter = retryAfter;
  }
}

export type AgentEventType = 'relay_success' | 'policy_violation' | 'vault_frozen';
export interface AgentEvent { id: string; type: AgentEventType; at: string; account: string; action?: string; txHash?: string; reason?: string }
export interface AgentWebhook { id: string; url: string; events: AgentEventType[]; createdAt: string }
export interface ApiStatus { enabled: boolean; chainId: number; relayerConfigured: boolean; audited: false }
export interface ApiUsage {
  plan: 'free' | 'paid';
  limits: { requestsPerMinute: number; relaysPerDay: number; webhooks: number };
  relaysToday: number;
  resetsAt: string;
  totals: { requests: number; relays: number; violations: number };
}
export interface RelayResult { txHash: string; explorerUrl: string; violation?: string }
export interface RemoteWalletStatus {
  account: string;
  chainId: number;
  genuine: boolean;
  version?: string;
  balanceWei?: string;
  limitWei?: string;
  periodLimitWei?: string;
  periodSpentWei?: string;
  nonce?: string;
  vaultFrozen?: boolean;
  strikeCount?: number;
  maxStrikes?: number;
  agent?: { active: boolean; perTxLimitWei: string; dailyLimitWei: string; spentWei: string; expiresAt: number; nonce: string };
}

export interface AgentWalletClientOptions {
  /** The API root including `/api`, for example `https://pqagents.fun/api`. */
  baseUrl: string;
  /** Not needed for `getStatus`. */
  apiKey?: string;
  fetch?: typeof fetch;
}

/** Throws if any field, at any depth, looks like secret key material. */
function refuseSecrets(value: unknown, depth = 0): void {
  if (!value || typeof value !== 'object') return;
  if (depth > 6) throw new TypeError('payload is nested too deeply');
  for (const [key, child] of Object.entries(value)) {
    if (/secret|seed|private|mnemonic/i.test(key)) throw new TypeError(`refusing to send "${key}": secret keys never leave your machine`);
    refuseSecrets(child, depth + 1);
  }
}

export class AgentWalletClient {
  readonly baseUrl: string;
  readonly #apiKey: string | undefined;
  readonly #fetch: typeof fetch;

  constructor(options: AgentWalletClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  async #request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.#fetch(`${this.baseUrl}/v1${path}`, {
      method,
      headers: {
        ...(this.#apiKey ? { authorization: `Bearer ${this.#apiKey}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      // A redirect could carry the API key elsewhere.
      redirect: 'error',
    });
    const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || json === null) {
      throw new AgentApiError(response.status, typeof json?.['error'] === 'string' ? json['error'] : 'request_failed',
        typeof json?.['reason'] === 'string' ? json['reason'] : undefined, Number(response.headers.get('retry-after')) || undefined);
    }
    return json as T;
  }

  getStatus(): Promise<ApiStatus> { return this.#request('GET', '/status'); }
  getUsage(): Promise<ApiUsage> { return this.#request('GET', '/usage'); }

  /** Sends a signed action to the sponsored relayer. Takes a signed action or its `relayPayload`. */
  async relay(action: SignedWalletAction | RelayPayload): Promise<RelayResult> {
    refuseSecrets(action);
    const payload = 'relayPayload' in action ? action.relayPayload : action;
    return this.#request('POST', '/relay', payload);
  }

  getWalletStatus(account: string, options: { agentKeyHash?: string } = {}): Promise<RemoteWalletStatus> {
    const query = options.agentKeyHash ? `?agentKeyHash=${encodeURIComponent(options.agentKeyHash)}` : '';
    return this.#request('GET', `/wallets/${encodeURIComponent(account)}/status${query}`);
  }

  async listEvents(options: { limit?: number } = {}): Promise<AgentEvent[]> {
    return (await this.#request<{ events: AgentEvent[] }>('GET', `/events${options.limit ? `?limit=${options.limit}` : ''}`)).events;
  }

  /** `secret` signs deliveries (X-PQA-Signature-256) and is returned only here. */
  registerWebhook(webhook: { url: string; events?: AgentEventType[] }): Promise<AgentWebhook & { secret: string }> {
    return this.#request('POST', '/webhooks', webhook);
  }
  async listWebhooks(): Promise<AgentWebhook[]> {
    return (await this.#request<{ webhooks: AgentWebhook[] }>('GET', '/webhooks')).webhooks;
  }
  async deleteWebhook(id: string): Promise<void> {
    await this.#request('DELETE', `/webhooks/${encodeURIComponent(id)}`);
  }
}

export const createAgentWalletClient = (options: AgentWalletClientOptions) => new AgentWalletClient(options);

/** An ethers Signer, a viem WalletClient, or anything with the same `sendTransaction`. */
export interface GasPayer {
  sendTransaction(tx: { to?: any; data: Hex; value: bigint }): Promise<unknown>;
}

/**
 * Self-relay: your own funded account pays the gas. The post-quantum signature is still the only authority.
 * Returns whatever the gas payer returns (a transaction response or a hash).
 */
export function sendWithGasPayer<P extends GasPayer>(gasPayer: P, action: SignedWalletAction | WalletCreation): ReturnType<P['sendTransaction']> {
  return gasPayer.sendTransaction({ ...('to' in action ? { to: action.to } : {}), data: action.data, value: action.value }) as ReturnType<P['sendTransaction']>;
}

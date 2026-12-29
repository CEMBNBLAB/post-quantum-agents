// Decides whether a registration may be listed: the owner signed it, and the chain agrees.
import { keccak256 } from "ethers";
import type { AccountCodes } from "./relay.ts";
import { NO_AGENT, REGISTRY_KINDS, verifyRegistration, type Registration } from "@workspace/hub-protocol/registry";

/** The runtimes that have session agents, by name. */
const WITH_AGENTS = ["v7", "v6", "v6Initial", "v5", "v4"];

export interface RegistryChain {
  codeHash(account: string): Promise<string>;
  read(account: string, name: string, args?: unknown[]): Promise<unknown>;
}

/** Returns why the registration is refused, or null to accept it. */
export async function checkRegistration(
  chain: RegistryChain,
  accounts: AccountCodes,
  r: Registration,
  publicKey: Uint8Array,
  signature: Uint8Array,
  now = Math.floor(Date.now() / 1000),
): Promise<string | null> {
  if (!/^0x[0-9a-f]{40}$/.test(r.account) || !/^0x[0-9a-f]{64}$/.test(r.agentKeyHash)) return "invalid_input";
  if (!REGISTRY_KINDS.includes(r.kind) || (r.kind === "wallet") !== (r.agentKeyHash === NO_AGENT)) return "invalid_input";
  // Printable text only: no control or direction-changing characters in a public list.
  if (r.name !== r.name.trim() || r.name.length < 1 || r.name.length > 40 || /\p{C}/u.test(r.name)) return "invalid_name";
  if (Math.abs(now - r.issuedAt) > 600) return "stale_signature";
  if (publicKey.length !== 1952 || signature.length !== 3309 || !verifyRegistration(publicKey, signature, r)) return "bad_signature";
  const code = await chain.codeHash(r.account);
  const version = Object.entries(accounts).find(([, hash]) => hash === code)?.[0];
  if (!version) return "not_a_pq_account";
  if (keccak256(publicKey) !== (await chain.read(r.account, "publicKeyHash"))) return "not_the_owner";
  if (r.agentKeyHash !== NO_AGENT) {
    if (!WITH_AGENTS.includes(version)) return "no_such_agent";
    const session = (await chain.read(r.account, "agentSession", [r.agentKeyHash])) as readonly unknown[];
    if (!session[0]) return "no_such_agent";
  }
  return null;
}

// Mounts the developer API (lib/developerApi.ts) on the existing relayer and the chain.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RelayActionBody } from "@workspace/api-zod";
import { Contract, JsonRpcProvider, keccak256 } from "ethers";
import { ACCOUNT_CODE } from "../lib/account-code";
import {
  DEFAULT_FREE_RELAYS_PER_DAY, DEFAULT_GLOBAL_RELAYS_PER_DAY, createDeveloperApiStore, createDeveloperV1Router, positiveInt,
  type DeveloperApiStore,
} from "../lib/developerApi";
import { accountVersion, isV6 } from "../lib/relay";
import { relayNetwork } from "../lib/relayChain";
import { getRelayerState } from "./relay";

const ABI = [
  "function nonce() view returns (uint256)",
  "function limit() view returns (uint256)",
  "function periodLimit() view returns (uint256)",
  "function periodSpent() view returns (uint256)",
  "function vaultFrozen() view returns (bool)",
  "function strikeCount() view returns (uint256)",
  "function maxStrikes() view returns (uint256)",
  "function agentSession(bytes32) view returns (bool,uint256,uint256,uint64,uint256,uint256)",
];

const network = relayNetwork();
const provider = new JsonRpcProvider(network.rpc, network.chainId, { staticNetwork: true });
const wallet = (account: string) => new Contract(account, ABI, provider);

async function readWallet(account: string, agentKeyHash?: string) {
  const version = accountVersion(ACCOUNT_CODE, keccak256(await provider.getCode(account)));
  const base = { account, chainId: network.chainId, genuine: version !== undefined, ...(version ? { version } : {}) };
  // Only the v6 builds have the breaker fields.
  if (!isV6(version)) return base;
  const c = wallet(account);
  const read = (name: string, ...args: unknown[]) => c.getFunction(name)(...args);
  const [balance, nonce, limit, periodLimit, periodSpent, vaultFrozen, strikeCount, maxStrikes, session] = await Promise.all([
    provider.getBalance(account), read("nonce"), read("limit"), read("periodLimit"), read("periodSpent"),
    read("vaultFrozen"), read("strikeCount"), read("maxStrikes"), agentKeyHash ? read("agentSession", agentKeyHash) : null,
  ]);
  return {
    ...base,
    balanceWei: String(balance), limitWei: String(limit), periodLimitWei: String(periodLimit), periodSpentWei: String(periodSpent), nonce: String(nonce),
    vaultFrozen, strikeCount: Number(strikeCount), maxStrikes: Number(maxStrikes),
    ...(session ? { agent: { active: session[0], perTxLimitWei: String(session[1]), dailyLimitWei: String(session[2]), expiresAt: Number(session[3]), spentWei: String(session[4]), nonce: String(session[5]) } } : {}),
  };
}

const caps = {
  globalRelaysPerDay: positiveInt(process.env["DEVELOPER_API_DAILY_RELAY_CAP"], DEFAULT_GLOBAL_RELAYS_PER_DAY),
  freeRelaysPerDay: positiveInt(process.env["DEVELOPER_API_FREE_DAILY_RELAY_CAP"], DEFAULT_FREE_RELAYS_PER_DAY),
};

/** Postgres when there is a database; loaded only then, since @workspace/db insists on DATABASE_URL. */
async function openStore(): Promise<DeveloperApiStore> {
  if (!process.env["DATABASE_URL"]) {
    return createDeveloperApiStore({ ...caps, file: process.env["DEVELOPER_API_STORE_FILE"] || join(tmpdir(), `pqa-developer-api-${network.chainId}.json`) });
  }
  const [{ db }, { createPostgresDeveloperApiStore }] = await Promise.all([import("@workspace/db"), import("../lib/developerApiPg")]);
  return createPostgresDeveloperApiStore(db, caps);
}

export default createDeveloperV1Router({
  store: await openStore(),
  chainId: network.chainId,
  explorer: network.explorer,
  relay: getRelayerState().relay ?? null,
  parseRelayBody: (body) => RelayActionBody.safeParse(body).data ?? null,
  readWallet,
  isFrozen: async (account) => Boolean(await wallet(account).getFunction("vaultFrozen")()),
});

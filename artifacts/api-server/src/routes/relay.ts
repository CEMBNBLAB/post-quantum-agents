// Gasless relaying: the server pays the gas for a signed wallet action, if RELAYER_PRIVATE_KEY is set.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Router, type IRouter } from "express";
import { RelayActionBody } from "@workspace/api-zod";
import { ACCOUNT_CODE } from "../lib/account-code";
import { requireSameOrigin } from "../lib/hubSession";
import { logger } from "../lib/logger";
import { RelayError, createRelayer } from "../lib/relay";
import { relayNetwork, relayerChain } from "../lib/relayChain";
import { EXTENSION_ORIGIN, LOW_RELAYER_WEI, cached, createLimiter, isBotAgentRequest } from "../lib/security";

const router: IRouter = Router();

function setup() {
  const key = process.env["RELAYER_PRIVATE_KEY"]?.trim();
  if (!key) return { relay: null, reason: "Relayer key not configured" };
  try {
    const network = relayNetwork();
    const chain = relayerChain(key);
    const quotaFile = process.env["RELAY_QUOTA_FILE"] || join(tmpdir(), `pqa-relay-quota-${network.chainId}.json`);
    return { relay: createRelayer({ chain, accounts: ACCOUNT_CODE, quotaFile }), explorer: network.explorer, address: chain.address, balance: cached(() => chain.balance(), 30_000) };
  } catch {
    // Never include the error: it may quote the key.
    logger.error("RELAYER_PRIVATE_KEY is not a valid private key");
    return { relay: null, reason: "Relayer key is not valid" };
  }
}

const state = setup();
/** The one relayer of this server, shared with the developer API so both count against the same quotas. */
export const getRelayerState = () => state;
const perVisitor = createLimiter(10, 60_000);
const perVisitorDay = createLimiter(100, 24 * 60 * 60_000);
// A missing Origin proves nothing (anyone can omit it), so such requests get the smaller allowance.
const perBot = createLimiter(6, 60_000);
const perBotDay = createLimiter(50, 24 * 60 * 60_000);

router.get("/relay", async (_req, res): Promise<void> => {
  if (!state.relay) {
    res.json({ configured: false, reason: state.reason });
    return;
  }
  // No balance is reported if the chain did not answer: unknown is not "low".
  const balance = await state.balance();
  res.json({ configured: true, address: state.address, ...(balance === null ? {} : { balanceWei: balance.toString(), low: balance < LOW_RELAYER_WEI }) });
});

// The wallet extension may use the relayer; every action it sends is signed, and no cookie is involved.
// Bots send no Origin header. An agent payment may come from one: its ML-DSA signature is the authority,
// and no cookie is involved. The Origin header is not a security boundary here; limits and checks are.
const sameOriginOrBot: typeof requireSameOrigin = (req, res, next) =>
  req.get("origin") === EXTENSION_ORIGIN || (!req.get("origin") && ["agent", "agentToken", "agentCall"].includes(String((req.body as { action?: unknown } | undefined)?.action)))
    ? next() : requireSameOrigin(req, res, next);

router.post("/relay", sameOriginOrBot, async (req, res): Promise<void> => {
  if (!state.relay) {
    res.json({ configured: false, reason: state.reason });
    return;
  }
  const ip = req.ip ?? "unknown";
  const bot = !req.get("origin");
  if (bot && !isBotAgentRequest(req.body)) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  const wait = (bot ? perBot(ip) || perBotDay(ip) : 0) || perVisitor(ip) || perVisitorDay(ip);
  if (wait) {
    res.set("Retry-After", String(wait)).status(429).json({ error: "rate_limited" });
    return;
  }
  const body = RelayActionBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  try {
    const { txHash, violation } = await state.relay(body.data);
    res.json({ configured: true, txHash, explorerUrl: `${state.explorer}/tx/${txHash}`, ...(violation ? { violation } : {}) });
  } catch (error) {
    if (error instanceof RelayError) {
      res.status(error.status).json({ error: error.code, reason: error.reason });
      return;
    }
    logger.warn({ code: (error as { code?: string }).code }, "relay could not reach the chain");
    res.status(502).json({ error: "chain_unavailable" });
  }
});

export default router;

// Gasless relaying: the server pays the gas for a signed wallet action, if RELAYER_PRIVATE_KEY is set.
import { Router, type IRouter } from "express";
import { RelayActionBody } from "@workspace/api-zod";
import { ACCOUNT_CODE_HASHES } from "../lib/account-code";
import { requireSameOrigin } from "../lib/hubSession";
import { logger } from "../lib/logger";
import { RelayError, createRelayer } from "../lib/relay";
import { TESTNET_EXPLORER, relayerChain } from "../lib/relayChain";
import { EXTENSION_ORIGIN, createLimiter } from "../lib/security";

const router: IRouter = Router();

function setup() {
  const key = process.env["RELAYER_PRIVATE_KEY"]?.trim();
  if (!key) return { relay: null, reason: "Relayer key not configured" };
  try {
    const chain = relayerChain(key);
    return { relay: createRelayer({ chain, codeHashes: ACCOUNT_CODE_HASHES }), address: chain.address };
  } catch {
    // Never include the error: it may quote the key.
    logger.error("RELAYER_PRIVATE_KEY is not a valid private key");
    return { relay: null, reason: "Relayer key is not valid" };
  }
}

const state = setup();
const perVisitor = createLimiter(10, 60_000);

router.get("/relay", (_req, res) => {
  res.json(state.relay ? { configured: true, address: state.address } : { configured: false, reason: state.reason });
});

// The wallet extension may use the relayer; every action it sends is signed, and no cookie is involved.
// Bots send no Origin header. An agent payment may come from one: its ML-DSA signature is the authority,
// and no cookie is involved. A browser on another site always sends its Origin, so it is still refused.
const sameOriginOrBot: typeof requireSameOrigin = (req, res, next) =>
  req.get("origin") === EXTENSION_ORIGIN || (!req.get("origin") && (req.body as { action?: unknown } | undefined)?.action === "agent")
    ? next() : requireSameOrigin(req, res, next);

router.post("/relay", sameOriginOrBot, async (req, res): Promise<void> => {
  if (!state.relay) {
    res.json({ configured: false, reason: state.reason });
    return;
  }
  const wait = perVisitor(req.ip ?? "unknown");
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
    const txHash = await state.relay(body.data);
    res.json({ configured: true, txHash, explorerUrl: `${TESTNET_EXPLORER}/tx/${txHash}` });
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

import { Router, type IRouter, type RequestHandler } from "express";
import { createLimiter } from "../lib/security";
import {
  fastLaneService,
  FlapDemoError,
  parseFeeQuery,
  type FastLaneSubmitRequest,
  type HybridEncryptedPacket,
} from "../lib/fastlane";

const router: IRouter = Router();

function rateLimit(max: number, windowMs: number): RequestHandler {
  const check = createLimiter(max, windowMs);
  return (req, res, next) => {
    const retryAfter = check(req.ip || "unknown");
    if (retryAfter > 0) {
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({ error: "Too many Fast Lane requests. Try again shortly." });
      return;
    }
    next();
  };
}

const quoteLimiter = rateLimit(120, 60_000);
const submitLimiter = rateLimit(30, 60_000);
const rpcLimiter = rateLimit(180, 60_000);

router.get("/fastlane/health", (_req, res) => {
  res.json(fastLaneService.getHealth());
});

router.get("/fastlane/kem-public-key", (_req, res) => {
  res.json(fastLaneService.getKemPublicKey());
});

const FEE_ERRORS = new Set([
  "INVALID_FEE_CHANNEL",
  "INVALID_FEE_QUERY",
  "INVALID_MONTHLY_TX_COUNT",
  "UNKNOWN_FEE_PARTNER",
]);

// Public price estimates only. Monthly volume here is supplied by the caller for estimation.
router.get("/fastlane/pricing", quoteLimiter, (req, res) => {
  try {
    res.json(fastLaneService.quoteFee(parseFeeQuery(req.query as Record<string, unknown>)));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Pricing failed";
    res.status(FEE_ERRORS.has(msg) ? 400 : 500).json({ error: msg });
  }
});

router.get("/fastlane/flap-quote", quoteLimiter, async (req, res) => {
  try {
    const token = String(req.query.token ?? "");
    const amountIn = String(req.query.amountIn ?? "0.001");
    const slippageBps = req.query.slippageBps ? Number(req.query.slippageBps) : 100;
    const quote = await fastLaneService.quoteFlapLaunchBuy({ token, amountIn, slippageBps });
    res.json(quote);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Flap quote failed";
    const status = msg === "INVALID_FLAP_TOKEN" || msg === "INVALID_AMOUNT" || msg === "FLAP_TOKEN_NOT_TRADABLE" ? 400 : 502;
    res.status(status).json({ error: msg });
  }
});

router.get("/fastlane/quote", quoteLimiter, async (req, res) => {
  try {
    const tokenIn = String(req.query.tokenIn ?? "tBNB");
    const tokenOut = String(req.query.tokenOut ?? "BUSD");
    const amountIn = String(req.query.amountIn ?? "0.001");
    const slippageBps = req.query.slippageBps ? Number(req.query.slippageBps) : 100;
    const feeOptions = parseFeeQuery(req.query as Record<string, unknown>);
    const quote = await fastLaneService.getQuote({ tokenIn, tokenOut, amountIn, slippageBps, ...feeOptions });
    res.json(quote);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Quote failed";
    const status = msg === "UNSUPPORTED_TOKEN" || msg === "IDENTICAL_TOKENS" || msg === "INVALID_AMOUNT" || FEE_ERRORS.has(msg) ? 400 : 502;
    res.status(status).json({ error: msg });
  }
});

router.post("/fastlane/submit", submitLimiter, async (req, res) => {
  try {
    const body = req.body as FastLaneSubmitRequest;
    if (!body || typeof body !== "object" || !body.mode) {
      res.status(400).json({ error: "Missing mode in request body" });
      return;
    }
    const result = await fastLaneService.submit(body);
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Fast Lane submit failed" });
  }
});

router.post("/fastlane/submit-encrypted", submitLimiter, async (req, res) => {
  try {
    const packet = req.body as HybridEncryptedPacket;
    if (
      !packet ||
      packet.suite !== "X25519+ML-KEM-768+AES-256-GCM" ||
      !packet.ephemeralX25519PublicKeyHex ||
      !packet.mlKem768CiphertextHex ||
      !packet.ivHex ||
      !packet.authTagHex ||
      !packet.ciphertextHex
    ) {
      res.status(400).json({ error: "Invalid hybrid encrypted packet" });
      return;
    }
    const result = await fastLaneService.submitEncrypted(packet);
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Decryption or submit failed";
    res.status(400).json({ error: msg });
  }
});

router.get("/fastlane/receipt/:id", (req, res) => {
  const receipt = fastLaneService.getReceipt(req.params.id);
  if (!receipt) {
    res.status(404).json({ error: "Receipt not found" });
    return;
  }
  res.json(receipt);
});

router.post("/fastlane/rpc", rpcLimiter, async (req, res) => {
  try {
    if (Array.isArray(req.body)) {
      if (req.body.length > 20) {
        res.status(400).json({ error: "Batch too large" });
        return;
      }
      const results = await Promise.all(
        req.body.map((item) => fastLaneService.handleRpcProxy(item ?? {})),
      );
      res.json(results);
      return;
    }
    const result = await fastLaneService.handleRpcProxy(req.body ?? {});
    res.json(result);
  } catch (err) {
    res.status(500).json({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32603, message: err instanceof Error ? err.message : "Internal RPC proxy error" },
    });
  }
});

router.get("/fastlane/flap-demo", quoteLimiter, async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(await fastLaneService.judgeDemoStatus());
});

router.post("/fastlane/flap-demo/sign", submitLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const result = await fastLaneService.prepareJudgeDemoBuy(req.body, req.ip || "unknown");
    res.json(result);
  } catch (err) {
    if (err instanceof FlapDemoError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(503).json({ error: "Judge demo is temporarily unavailable. Nothing was sent." });
  }
});

router.post("/fastlane/flap-vault-check", quoteLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    res.json(await fastLaneService.inspectFlapVault({
      publicKeys: body.publicKeys,
      vaultAddresses: body.vaultAddresses,
    }));
  } catch (err) {
    if (err instanceof FlapDemoError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(502).json({ error: "Could not check your vault. Try again shortly." });
  }
});

router.get("/fastlane/swap-demo", quoteLimiter, async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(await fastLaneService.swapDemoStatus());
});

router.post("/fastlane/swap-demo/sign", submitLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json(await fastLaneService.prepareSwapDemo(req.body, req.ip || "unknown"));
  } catch (err) {
    if (err instanceof FlapDemoError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(503).json({ error: "Demo swap is temporarily unavailable. Nothing was sent." });
  }
});

router.post("/fastlane/vault-check", quoteLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    res.json(await fastLaneService.inspectSwapVault({ publicKeys: body.publicKeys, vaultAddresses: body.vaultAddresses }));
  } catch (err) {
    if (err instanceof FlapDemoError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(502).json({ error: "Could not check your vault. Try again shortly." });
  }
});

export default router;

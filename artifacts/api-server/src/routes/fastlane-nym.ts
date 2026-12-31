import { Router, type IRouter } from "express";
import { createLimiter } from "../lib/security";
import { getNymStatus, readNymDataFile, runPrivateRpcCheck } from "../lib/fastlane-nym";

const router: IRouter = Router();

// Each check makes several mixnet round trips, so it is limited per visitor and globally.
const perVisitor = createLimiter(4, 10 * 60_000);
const globalChecks = createLimiter(20, 10 * 60_000);

router.get("/fastlane/nym/status", (_req, res) => {
  res.json(getNymStatus());
});

router.get("/fastlane/nym/flows", (_req, res) => {
  res.json({ flows: getNymStatus().flows });
});

router.get("/fastlane/nym/routing-report", (_req, res) => {
  const report = readNymDataFile("ROUTING-REPORT.md");
  if (!report) {
    res.status(404).json({ error: "Routing report not found" });
    return;
  }
  res.type("text/markdown; charset=utf-8").send(report);
});

router.post("/fastlane/nym/check", async (req, res) => {
  const waitVisitor = perVisitor(req.ip || "unknown");
  const waitGlobal = waitVisitor > 0 ? 0 : globalChecks("all");
  const wait = Math.max(waitVisitor, waitGlobal);
  if (wait > 0) {
    res.setHeader("Retry-After", String(wait));
    res.status(429).json({ error: "Too many private RPC checks. Try again in a few minutes." });
    return;
  }
  try {
    const result = await runPrivateRpcCheck();
    res.json(result);
  } catch (err) {
    const code = (err as { code?: string })?.code ?? "NYM_CHECK_FAILED";
    res.status(503).json({
      ok: false,
      code,
      error: "The Nym mixnet is busy right now. Nothing was sent over the normal internet. Please try again in a few seconds.",
      detail: err instanceof Error ? err.message : "Private RPC check failed",
      note: "Fail-closed: the check does not fall back to a direct (clearnet) RPC call.",
    });
  }
});

export default router;

// Launch proposals and the waitlist. A listing is signed by the founder's ML-DSA-65 key, which proves who
// holds that key and nothing about the project behind it. No money moves here.
import { Router, type IRouter } from "express";
import { count, desc } from "drizzle-orm";
import { db, launchProposalsTable } from "@workspace/db";
import { ProposeLaunchBody } from "@workspace/api-zod";
import { fromBase64 } from "@workspace/hub-protocol";
import { manifestId, type LaunchManifest } from "@workspace/hub-protocol/launchpad";
import { requireSameOrigin } from "../lib/hubSession";
import { checkProposal } from "../lib/launchpad";
import { createLimiter } from "../lib/security";

const router: IRouter = Router();
const MAX_ENTRIES = 1000;
const perVisitor = createLimiter(5, 60_000);
const perDay = createLimiter(200, 24 * 60 * 60_000);

router.get("/launchpad", async (_req, res): Promise<void> => {
  const rows = await db.select().from(launchProposalsTable).orderBy(desc(launchProposalsTable.id)).limit(30);
  res.json(rows.map(({ createdAt, ...row }) => ({ ...row, createdAt: createdAt.toISOString() })));
});

router.post("/launchpad", requireSameOrigin, async (req, res): Promise<void> => {
  const wait = perVisitor(req.ip ?? "unknown");
  if (wait) {
    res.set("Retry-After", String(wait)).status(429).json({ error: "rate_limited" });
    return;
  }
  const body = ProposeLaunchBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  const manifest = body.data.manifest as LaunchManifest;
  const { publicKey, signature } = body.data;
  let refused: string | null;
  try {
    refused = checkProposal(manifest, fromBase64(publicKey), fromBase64(signature));
  } catch {
    refused = "bad_signature";
  }
  if (refused) {
    res.status(422).json({ error: refused });
    return;
  }
  const [total] = await db.select({ n: count() }).from(launchProposalsTable);
  if (total!.n >= MAX_ENTRIES || perDay("all")) {
    res.status(409).json({ error: "registry_full" });
    return;
  }
  const launchId = manifestId(manifest);
  const saved = await db.insert(launchProposalsTable).values({ launchId, manifest, publicKey, signature })
    .onConflictDoNothing().returning({ id: launchProposalsTable.id });
  if (!saved.length) {
    res.status(409).json({ error: "already_listed" });
    return;
  }
  res.json({ id: saved[0]!.id, launchId });
});

export default router;

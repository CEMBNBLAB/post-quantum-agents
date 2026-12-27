// The public registry of post-quantum wallets and agents. Listing is opt-in and signed by the wallet's owner.
import { Router, type IRouter } from "express";
import { count, desc, lt, and, eq } from "drizzle-orm";
import { Contract, JsonRpcProvider, keccak256 } from "ethers";
import { agentRegistryTable, db } from "@workspace/db";
import { RegisterAgentBody } from "@workspace/api-zod";
import { fromBase64 } from "@workspace/hub-protocol";
import { ACCOUNT_CODE_HASHES } from "../lib/account-code";
import { requireSameOrigin } from "../lib/hubSession";
import { logger } from "../lib/logger";
import { checkRegistration, type RegistryChain } from "../lib/registry";
import { createLimiter } from "../lib/security";

const router: IRouter = Router();
const MAX_ENTRIES = 5000;
const provider = new JsonRpcProvider(process.env["BSC_TESTNET_RPC"] ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545", 97, { staticNetwork: true });
const chain: RegistryChain = {
  codeHash: async (account) => keccak256(await provider.getCode(account)),
  read: (account, name, args = []) => new Contract(account, [
    "function publicKeyHash() view returns (bytes32)",
    "function agentSession(bytes32) view returns (bool,uint256,uint256,uint64,uint256,uint256)",
  ], provider).getFunction(name)(...args),
};
const perVisitor = createLimiter(10, 60_000);

router.get("/registry", async (_req, res): Promise<void> => {
  const rows = await db.select().from(agentRegistryTable).orderBy(desc(agentRegistryTable.id)).limit(50);
  res.json(rows.map(({ createdAt, ...row }) => ({ ...row, createdAt: createdAt.toISOString() })));
});

router.post("/registry", requireSameOrigin, async (req, res): Promise<void> => {
  const wait = perVisitor(req.ip ?? "unknown");
  if (wait) {
    res.set("Retry-After", String(wait)).status(429).json({ error: "rate_limited" });
    return;
  }
  const body = RegisterAgentBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  const { publicKey, signature, ...rest } = body.data;
  const entry = { ...rest, account: rest.account.toLowerCase(), agentKeyHash: rest.agentKeyHash.toLowerCase() };
  let refused: string | null;
  try {
    refused = await checkRegistration(chain, ACCOUNT_CODE_HASHES, entry, fromBase64(publicKey), fromBase64(signature));
  } catch (error) {
    logger.warn({ code: (error as { code?: string }).code }, "registry could not check the chain");
    res.status(502).json({ error: "chain_unavailable" });
    return;
  }
  if (refused) {
    res.status(422).json({ error: refused });
    return;
  }
  const [total] = await db.select({ n: count() }).from(agentRegistryTable);
  const [existing] = await db.select({ id: agentRegistryTable.id }).from(agentRegistryTable)
    .where(and(eq(agentRegistryTable.account, entry.account), eq(agentRegistryTable.agentKeyHash, entry.agentKeyHash)));
  if (!existing && total!.n >= MAX_ENTRIES) {
    res.status(409).json({ error: "registry_full" });
    return;
  }
  // A newer signature replaces the entry; an old one cannot be replayed over it.
  const saved = await db.insert(agentRegistryTable).values({ ...entry, publicKey, signature })
    .onConflictDoUpdate({
      target: [agentRegistryTable.account, agentRegistryTable.agentKeyHash],
      set: { kind: entry.kind, name: entry.name, publicKey, signature, issuedAt: entry.issuedAt },
      setWhere: lt(agentRegistryTable.issuedAt, entry.issuedAt),
    })
    .returning({ id: agentRegistryTable.id });
  if (!saved.length) {
    res.status(409).json({ error: "stale_signature" });
    return;
  }
  res.json({ id: saved[0]!.id });
});

export default router;

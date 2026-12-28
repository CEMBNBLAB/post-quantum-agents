// Wires the rewards registry to Postgres and BSC testnet.
import { asc, eq, sql } from "drizzle-orm";
import { Contract, JsonRpcProvider, keccak256 } from "ethers";
import { db, pqWalletAdoptersTable as table } from "@workspace/db";
import { ACCOUNT_CODE_HASHES } from "../lib/account-code";
import { requireSameOrigin } from "../lib/hubSession";
import { logger } from "../lib/logger";
import { createLimiter } from "../lib/security";
import { createWalletRegistry, type AdopterStore } from "../lib/walletRegistry";

const provider = new JsonRpcProvider(process.env["BSC_TESTNET_RPC"] ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545", 97, { staticNetwork: true });

const store: AdopterStore = {
  async upsert({ address, pqPubkeyHash, walletType, now }) {
    const again = {
      walletType, verified: true, lastSeenAt: now, lastSignatureAt: now,
      connectCount: sql`${table.connectCount} + 1`,
      pqPubkeyHash,
    };
    // Update first: an insert that conflicts would still use up an adopter number.
    const [updated] = await db.update(table).set(again).where(eq(table.address, address)).returning();
    if (updated) return updated;
    const [inserted] = await db.insert(table)
      .values({ address, pqPubkeyHash, walletType, verified: true, firstSeenAt: now, lastSeenAt: now, lastSignatureAt: now })
      .onConflictDoUpdate({ target: table.address, set: again })
      .returning();
    return inserted!;
  },
  async get(address) {
    const [row] = await db.select().from(table).where(eq(table.address, address));
    return row ?? null;
  },
  list: () => db.select().from(table).orderBy(asc(table.adopterNumber)),
};

export default createWalletRegistry({
  store,
  chain: {
    codeHash: async (account) => keccak256(await provider.getCode(account)),
    publicKeyHash: (account) => new Contract(account, ["function publicKeyHash() view returns (bytes32)"], provider).getFunction("publicKeyHash")(),
  },
  codeHashes: ACCOUNT_CODE_HASHES,
  sameOrigin: requireSameOrigin,
  createLimiter,
  onError: (error) => logger.warn({ code: (error as { cause?: { code?: string } }).cause?.code }, "wallet registry storage failed"),
});

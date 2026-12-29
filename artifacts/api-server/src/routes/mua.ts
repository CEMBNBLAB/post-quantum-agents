// Mua circles: the meeting point for people who share a vault. It stores only public data.
// Holding the invite link is what gives access; money moves only when the contract accepts enough signatures.
import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Response } from "express";
import { and, asc, count, desc, eq, gte, inArray } from "drizzle-orm";
import {
  db, muaApprovalsTable, muaCirclesTable, muaMembersTable, muaPaymentsTable, muaRotationApprovalsTable, muaRotationsTable,
} from "@workspace/db";
import {
  ApproveMuaPaymentBody, ApproveMuaRotationBody, CreateMuaCircleBody, JoinMuaCircleBody, ProposeMuaPaymentBody, ProposeMuaRotationBody,
  SetMuaTransactionBody, SetMuaVaultBody,
} from "@workspace/api-zod";
import { fromBase64 } from "@workspace/hub-protocol";
import {
  keyHash, transactionRecordDigest, vaultRecordDigest, verifyDigest, verifyKemKey, verifyRotation,
} from "@workspace/hub-protocol/circle";
import { hasValidV6ApprovalFields, hasValidV6ProposalFields, signedByMember } from "../lib/muaVerify";
import { requireSameOrigin } from "../lib/hubSession";
import { isAcceptableNote } from "../lib/security";

const router: IRouter = Router();

const MAX_MEMBERS = 5;
const MAX_CIRCLES = 5000;
const MAX_PAYMENTS = 50;
const MAX_ROTATIONS = 20;
const RPC = process.env["BSC_TESTNET_RPC"] ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const WEEK = 7 * 24 * 60 * 60;

const fail = (res: Response, status: number, error: string) => void res.status(status).json({ error });
const param = (value: unknown) => (typeof value === "string" ? value : "");

async function findCircle(id: string) {
  const [circle] = await db.select().from(muaCirclesTable).where(eq(muaCirclesTable.id, id));
  return circle;
}

const membersOf = (id: string) =>
  db.select().from(muaMembersTable).where(eq(muaMembersTable.circleId, id)).orderBy(asc(muaMembersTable.position));

async function view(id: string) {
  const circle = await findCircle(id);
  if (!circle) return null;
  const members = await membersOf(id);
  const payments = await db.select().from(muaPaymentsTable)
    .where(eq(muaPaymentsTable.circleId, id)).orderBy(desc(muaPaymentsTable.id));
  const approvals = payments.length
    ? await db.select().from(muaApprovalsTable).where(inArray(muaApprovalsTable.paymentId, payments.map((p) => p.id)))
    : [];
  const rotations = await db.select().from(muaRotationsTable)
    .where(eq(muaRotationsTable.circleId, id)).orderBy(desc(muaRotationsTable.id));
  const rotationApprovals = rotations.length
    ? await db.select().from(muaRotationApprovalsTable).where(inArray(muaRotationApprovalsTable.rotationId, rotations.map((r) => r.id)))
    : [];
  return {
    id: circle.id,
    name: circle.name,
    threshold: circle.threshold,
    vault: circle.vault,
    private: circle.private,
    inviteExpiresAt: circle.inviteExpiresAt?.toISOString() ?? null,
    members: members.map(({ position, name, publicKey, viewer, kemKey, kemSignature }) => ({ position, name, publicKey, viewer, kemKey, kemSignature })),
    rotations: rotations.map((r) => ({
      id: r.id, position: r.position, nonce: r.nonce, deadline: r.deadline, publicKey: r.publicKey, viewer: r.viewer, applied: r.applied,
      approvals: rotationApprovals.filter((a) => a.rotationId === r.id).map(({ position, signature }) => ({ position, signature })),
    })),
    payments: payments.map((p) => ({
      id: p.id, nonce: p.nonce, to: p.recipient, value: p.value, deadline: p.deadline, note: p.note, txHash: p.txHash, ref: p.ref, handle: p.handle,
      executor: p.executor ?? null,
      approvals: approvals.filter((a) => a.paymentId === p.id).map(({ position, signature, publicKey, duressHandle, duressProof }) => ({
        position, signature, publicKey, duressHandle: duressHandle ?? null, duressProof: duressProof ?? null,
      })),
    })),
  };
}

const send = async (res: Response, id: string) => {
  const circle = await view(id);
  if (!circle) return fail(res, 404, "not_found");
  res.json(circle);
};

function validKey(publicKey: string) {
  try {
    return fromBase64(publicKey).length === 1952;
  } catch {
    return false;
  }
}

/** A member may come without a note key (older page), but never with an unsigned one. */
function validKemKey(m: { publicKey: string; kemKey?: string | null; kemSignature?: string | null }) {
  if (!m.kemKey && !m.kemSignature) return true;
  try {
    return !!m.kemKey && !!m.kemSignature && verifyKemKey(fromBase64(m.publicKey), fromBase64(m.kemSignature), fromBase64(m.kemKey));
  } catch {
    return false;
  }
}

/** Calls a no-argument view that returns an array of 32-byte words. */
async function readWords(vault: string, signature: string): Promise<string[]> {
  const data = keyHash(new TextEncoder().encode(signature)).slice(0, 10);
  const response = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: vault, data }, "latest"] }),
    signal: AbortSignal.timeout(10_000),
  });
  const { result } = (await response.json()) as { result?: string };
  if (!result) throw new Error("rpc_failed");
  const words = result.slice(2).match(/.{64}/g) ?? [];
  return words.slice(2).map((w) => "0x" + w.toLowerCase());
}

router.use("/mua", requireSameOrigin);

router.post("/mua/circles", async (req, res): Promise<void> => {
  const body = CreateMuaCircleBody.safeParse(req.body);
  if (!body.success || !validKey(body.data.member.publicKey) || !validKemKey(body.data.member)) return fail(res, 400, "invalid_input");
  const [{ n }] = await db.select({ n: count() }).from(muaCirclesTable);
  if (n >= MAX_CIRCLES) return fail(res, 403, "quota_exceeded");
  const isPrivate = body.data.private ?? false;
  if (isPrivate && !body.data.member.viewer) return fail(res, 400, "invalid_input");
  const id = randomBytes(16).toString("base64url");
  await db.transaction(async (tx) => {
    const inviteExpiresAt = body.data.inviteHours ? new Date(Date.now() + body.data.inviteHours * 3600_000) : null;
    await tx.insert(muaCirclesTable).values({ id, name: body.data.name, threshold: body.data.threshold, private: isPrivate, inviteExpiresAt });
    await tx.insert(muaMembersTable).values({ circleId: id, position: 0, ...body.data.member });
  });
  await send(res, id);
});

router.get("/mua/circles/:circleId", async (req, res): Promise<void> => {
  await send(res, param(req.params.circleId));
});

router.post("/mua/circles/:circleId/members", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = JoinMuaCircleBody.safeParse(req.body);
  if (!body.success || !validKey(body.data.publicKey) || !validKemKey(body.data)) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  if (!circle) return fail(res, 404, "not_found");
  if (circle.vault) return fail(res, 409, "vault_exists");
  if (circle.private && !body.data.viewer) return fail(res, 400, "invalid_input");
  const members = await membersOf(id);
  if (!members.some((m) => m.publicKey === body.data.publicKey)) {
    if (circle.inviteExpiresAt && circle.inviteExpiresAt < new Date()) return fail(res, 409, "invite_expired");
    if (members.length >= MAX_MEMBERS) return fail(res, 409, "circle_full");
    // Two people joining at once collide on the primary key; the loser just tries again.
    const added = await db.insert(muaMembersTable)
      .values({ circleId: id, position: members.length, ...body.data }).onConflictDoNothing().returning();
    if (!added.length) return fail(res, 409, "try_again");
  }
  await send(res, id);
});

/** True if the circle member at `position` signed this digest. */
async function signedRecord(circleId: string, position: number, signature: string, digest: Uint8Array) {
  const member = (await membersOf(circleId))[position];
  try {
    return !!member && verifyDigest(fromBase64(member.publicKey), fromBase64(signature), digest);
  } catch {
    return false;
  }
}

// Recording the vault closes the circle: it needs a member's signature, and the chain must show their keys.
router.put("/mua/circles/:circleId/vault", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = SetMuaVaultBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  if (!circle) return fail(res, 404, "not_found");
  if (circle.vault) return fail(res, 409, "vault_exists");
  const { vault, position, signature } = body.data;
  if (!(await signedRecord(id, position, signature, vaultRecordDigest(id, vault)))) return fail(res, 401, "bad_signature");
  const members = await membersOf(id);
  let onChain: string[];
  try {
    onChain = await readWords(vault, "members()");
  } catch {
    return fail(res, 502, "chain_unreachable");
  }
  const matches = onChain.length >= circle.threshold && onChain.length <= members.length
    && onChain.every((hash, i) => hash === keyHash(fromBase64(members[i]!.publicKey)));
  if (!matches || position >= onChain.length) return fail(res, 409, "vault_mismatch");
  await db.transaction(async (tx) => {
    // Anyone who joined after the deployment is not in the vault and leaves the list.
    await tx.delete(muaMembersTable).where(and(eq(muaMembersTable.circleId, id), gte(muaMembersTable.position, onChain.length)));
    await tx.update(muaCirclesTable).set({ vault }).where(eq(muaCirclesTable.id, id));
  });
  await send(res, id);
});

router.post("/mua/circles/:circleId/payments", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = ProposeMuaPaymentBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  if (!circle) return fail(res, 404, "not_found");
  if (!circle.vault) return fail(res, 409, "no_vault");
  const { position, signature, nonce, to, deadline, note, ref, handle, executor, duressHandle, duressProof } = body.data;
  // v6 private payments bind every approval's encrypted duress proof to a designated executor address.
  if (!hasValidV6ProposalFields(circle.private, { executor, duressHandle, duressProof })) {
    return fail(res, 400, "invalid_input");
  }
  // A private circle never tells the server an amount.
  const value = circle.private ? "0" : body.data.value;
  const now = Math.floor(Date.now() / 1000);
  if (deadline < now || deadline > now + WEEK) return fail(res, 400, "bad_deadline");
  if (!isAcceptableNote(note)) return fail(res, 400, "note_not_encrypted");
  const member = (await membersOf(id))[position];
  if (!member || !signedByMember(member.publicKey, signature, circle.private, {
    vault: circle.vault, nonce, to, value, deadline, ref, handle, position, duressHandle, duressProof,
  })) {
    return fail(res, 401, "bad_signature");
  }
  const [{ n }] = await db.select({ n: count() }).from(muaPaymentsTable).where(eq(muaPaymentsTable.circleId, id));
  if (n >= MAX_PAYMENTS) return fail(res, 403, "quota_exceeded");
  await db.transaction(async (tx) => {
    const [payment] = await tx.insert(muaPaymentsTable)
      .values({ circleId: id, nonce, recipient: to, value, deadline, note, ref, handle, executor: executor ?? null }).returning();
    await tx.insert(muaApprovalsTable).values({
      paymentId: payment!.id, position, signature, publicKey: member.publicKey,
      duressHandle: duressHandle ?? null, duressProof: duressProof ?? null,
    });
  });
  await send(res, id);
});

async function findPayment(circleId: string, raw: unknown) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return undefined;
  const [payment] = await db.select().from(muaPaymentsTable)
    .where(and(eq(muaPaymentsTable.id, id), eq(muaPaymentsTable.circleId, circleId)));
  return payment;
}

router.post("/mua/circles/:circleId/payments/:paymentId/approvals", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = ApproveMuaPaymentBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  const payment = circle && (await findPayment(id, req.params.paymentId));
  if (!circle?.vault || !payment) return fail(res, 404, "not_found");
  const { position, signature, duressHandle, duressProof } = body.data;
  if (!hasValidV6ApprovalFields(Boolean(payment.executor), { duressHandle, duressProof })) {
    return fail(res, 400, "invalid_input");
  }
  const member = (await membersOf(id))[position];
  const signed = {
    vault: circle.vault, nonce: payment.nonce, to: payment.recipient, value: payment.value,
    deadline: payment.deadline, ref: payment.ref, handle: payment.handle,
    position, duressHandle: duressHandle ?? null, duressProof: duressProof ?? null,
  };
  if (!member || !signedByMember(member.publicKey, signature, circle.private, signed)) return fail(res, 401, "bad_signature");
  await db.insert(muaApprovalsTable).values({
    paymentId: payment.id, position, signature, publicKey: member.publicKey,
    duressHandle: duressHandle ?? null, duressProof: duressProof ?? null,
  }).onConflictDoNothing();
  await send(res, id);
});

router.put("/mua/circles/:circleId/payments/:paymentId/transaction", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = SetMuaTransactionBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const payment = await findPayment(id, req.params.paymentId);
  if (!payment) return fail(res, 404, "not_found");
  const { txHash, position, signature } = body.data;
  if (!(await signedRecord(id, position, signature, transactionRecordDigest(id, payment.id, txHash)))) return fail(res, 401, "bad_signature");
  await db.update(muaPaymentsTable).set({ txHash }).where(eq(muaPaymentsTable.id, payment.id));
  await send(res, id);
});

async function findRotation(circleId: string, raw: unknown) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return undefined;
  const [rotation] = await db.select().from(muaRotationsTable)
    .where(and(eq(muaRotationsTable.id, id), eq(muaRotationsTable.circleId, circleId)));
  return rotation;
}

// Anyone with the link may ask: a member who lost their key cannot sign. It takes member signatures to matter.
router.post("/mua/circles/:circleId/rotations", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = ProposeMuaRotationBody.safeParse(req.body);
  if (!body.success || !validKey(body.data.publicKey) || !validKemKey(body.data)) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  if (!circle) return fail(res, 404, "not_found");
  if (!circle.vault) return fail(res, 409, "no_vault");
  if (circle.private && !body.data.viewer) return fail(res, 400, "invalid_input");
  const { position, nonce, deadline, publicKey, kemKey, kemSignature } = body.data;
  const now = Math.floor(Date.now() / 1000);
  if (deadline < now || deadline > now + WEEK) return fail(res, 400, "bad_deadline");
  const members = await membersOf(id);
  if (!members[position] || members.some((m) => m.publicKey === publicKey)) return fail(res, 400, "invalid_input");
  const [{ n }] = await db.select({ n: count() }).from(muaRotationsTable).where(eq(muaRotationsTable.circleId, id));
  if (n >= MAX_ROTATIONS) return fail(res, 403, "quota_exceeded");
  const viewer = circle.private ? body.data.viewer : null;
  await db.insert(muaRotationsTable).values({ circleId: id, position, nonce, deadline, publicKey, viewer, kemKey, kemSignature });
  await send(res, id);
});

router.post("/mua/circles/:circleId/rotations/:rotationId/approvals", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = ApproveMuaRotationBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  const rotation = circle && (await findRotation(id, req.params.rotationId));
  if (!circle?.vault || !rotation) return fail(res, 404, "not_found");
  const { position, signature } = body.data;
  const member = (await membersOf(id))[position];
  const signed = {
    vault: circle.vault, nonce: rotation.nonce, member: rotation.position, newPublicKey: fromBase64(rotation.publicKey),
    newViewer: rotation.viewer, deadline: rotation.deadline,
  };
  if (!member || !verifyRotation(fromBase64(member.publicKey), fromBase64(signature), signed)) return fail(res, 401, "bad_signature");
  await db.insert(muaRotationApprovalsTable).values({ rotationId: rotation.id, position, signature }).onConflictDoNothing();
  await send(res, id);
});

// The member list changes only after the vault itself holds the new key.
router.post("/mua/circles/:circleId/rotations/:rotationId/apply", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const circle = await findCircle(id);
  const rotation = circle && (await findRotation(id, req.params.rotationId));
  if (!circle?.vault || !rotation) return fail(res, 404, "not_found");
  if (!rotation.applied) {
    const keys = await readWords(circle.vault, "members()");
    if (keys[rotation.position] !== keyHash(fromBase64(rotation.publicKey))) return fail(res, 409, "not_on_chain");
    let viewer = rotation.viewer;
    if (circle.private) {
      // The chain's view address wins over whatever the request said.
      const word = (await readWords(circle.vault, "viewKeyList()"))[rotation.position];
      if (!word || !viewer || word.slice(-40) !== viewer.slice(2).toLowerCase()) return fail(res, 409, "not_on_chain");
    }
    await db.transaction(async (tx) => {
      await tx.update(muaMembersTable)
        .set({ publicKey: rotation.publicKey, viewer, kemKey: rotation.kemKey, kemSignature: rotation.kemSignature })
        .where(and(eq(muaMembersTable.circleId, id), eq(muaMembersTable.position, rotation.position)));
      await tx.update(muaRotationsTable).set({ applied: true }).where(eq(muaRotationsTable.id, rotation.id));
    });
  }
  await send(res, id);
});

export default router;

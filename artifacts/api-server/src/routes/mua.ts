// Mua circles: the meeting point for people who share a vault. It stores only public data.
// Holding the invite link is what gives access; money moves only when the contract accepts enough signatures.
import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Response } from "express";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { db, muaApprovalsTable, muaCirclesTable, muaMembersTable, muaPaymentsTable } from "@workspace/db";
import {
  ApproveMuaPaymentBody, CreateMuaCircleBody, JoinMuaCircleBody, ProposeMuaPaymentBody, SetMuaTransactionBody, SetMuaVaultBody,
} from "@workspace/api-zod";
import { fromBase64 } from "@workspace/hub-protocol";
import { verifyPayment, verifyPrivatePayment } from "@workspace/hub-protocol/circle";
import { requireSameOrigin } from "../lib/hubSession";

const router: IRouter = Router();

const MAX_MEMBERS = 5;
const MAX_CIRCLES = 5000;
const MAX_PAYMENTS = 50;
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
  return {
    id: circle.id,
    name: circle.name,
    threshold: circle.threshold,
    vault: circle.vault,
    private: circle.private,
    members: members.map(({ position, name, publicKey, viewer }) => ({ position, name, publicKey, viewer })),
    payments: payments.map((p) => ({
      id: p.id, nonce: p.nonce, to: p.recipient, value: p.value, deadline: p.deadline, note: p.note, txHash: p.txHash, ref: p.ref, handle: p.handle,
      approvals: approvals.filter((a) => a.paymentId === p.id).map(({ position, signature }) => ({ position, signature })),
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

/** Open circles sign the amount; private circles sign the handle of the encrypted amount. */
function signedByMember(
  publicKey: string,
  signature: string,
  isPrivate: boolean,
  p: { vault: string; nonce: number; to: string; value: string; deadline: number; ref?: number | null; handle?: string | null },
) {
  try {
    const key = fromBase64(publicKey);
    const sig = fromBase64(signature);
    if (!isPrivate) return verifyPayment(key, sig, p);
    return p.ref != null && !!p.handle && verifyPrivatePayment(key, sig, { ...p, ref: p.ref, handle: p.handle });
  } catch {
    return false;
  }
}

router.use("/mua", requireSameOrigin);

router.post("/mua/circles", async (req, res): Promise<void> => {
  const body = CreateMuaCircleBody.safeParse(req.body);
  if (!body.success || !validKey(body.data.member.publicKey)) return fail(res, 400, "invalid_input");
  const [{ n }] = await db.select({ n: count() }).from(muaCirclesTable);
  if (n >= MAX_CIRCLES) return fail(res, 403, "quota_exceeded");
  const isPrivate = body.data.private ?? false;
  if (isPrivate && !body.data.member.viewer) return fail(res, 400, "invalid_input");
  const id = randomBytes(16).toString("base64url");
  await db.transaction(async (tx) => {
    await tx.insert(muaCirclesTable).values({ id, name: body.data.name, threshold: body.data.threshold, private: isPrivate });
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
  if (!body.success || !validKey(body.data.publicKey)) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  if (!circle) return fail(res, 404, "not_found");
  if (circle.vault) return fail(res, 409, "vault_exists");
  if (circle.private && !body.data.viewer) return fail(res, 400, "invalid_input");
  const members = await membersOf(id);
  if (!members.some((m) => m.publicKey === body.data.publicKey)) {
    if (members.length >= MAX_MEMBERS) return fail(res, 409, "circle_full");
    // Two people joining at once collide on the primary key; the loser just tries again.
    const added = await db.insert(muaMembersTable)
      .values({ circleId: id, position: members.length, ...body.data }).onConflictDoNothing().returning();
    if (!added.length) return fail(res, 409, "try_again");
  }
  await send(res, id);
});

router.put("/mua/circles/:circleId/vault", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = SetMuaVaultBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  if (!circle) return fail(res, 404, "not_found");
  if (circle.vault) return fail(res, 409, "vault_exists");
  // Browsers check the contract's code, members and threshold on chain before trusting this address.
  await db.update(muaCirclesTable).set({ vault: body.data.vault }).where(eq(muaCirclesTable.id, id));
  await send(res, id);
});

router.post("/mua/circles/:circleId/payments", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = ProposeMuaPaymentBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const circle = await findCircle(id);
  if (!circle) return fail(res, 404, "not_found");
  if (!circle.vault) return fail(res, 409, "no_vault");
  const { position, signature, nonce, to, deadline, note, ref, handle } = body.data;
  // A private circle never tells the server an amount.
  const value = circle.private ? "0" : body.data.value;
  const now = Math.floor(Date.now() / 1000);
  if (deadline < now || deadline > now + WEEK) return fail(res, 400, "bad_deadline");
  const member = (await membersOf(id))[position];
  if (!member || !signedByMember(member.publicKey, signature, circle.private, { vault: circle.vault, nonce, to, value, deadline, ref, handle })) {
    return fail(res, 401, "bad_signature");
  }
  const [{ n }] = await db.select({ n: count() }).from(muaPaymentsTable).where(eq(muaPaymentsTable.circleId, id));
  if (n >= MAX_PAYMENTS) return fail(res, 403, "quota_exceeded");
  await db.transaction(async (tx) => {
    const [payment] = await tx.insert(muaPaymentsTable)
      .values({ circleId: id, nonce, recipient: to, value, deadline, note, ref, handle }).returning();
    await tx.insert(muaApprovalsTable).values({ paymentId: payment!.id, position, signature });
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
  const { position, signature } = body.data;
  const member = (await membersOf(id))[position];
  const signed = {
    vault: circle.vault, nonce: payment.nonce, to: payment.recipient, value: payment.value,
    deadline: payment.deadline, ref: payment.ref, handle: payment.handle,
  };
  if (!member || !signedByMember(member.publicKey, signature, circle.private, signed)) return fail(res, 401, "bad_signature");
  await db.insert(muaApprovalsTable).values({ paymentId: payment.id, position, signature }).onConflictDoNothing();
  await send(res, id);
});

router.put("/mua/circles/:circleId/payments/:paymentId/transaction", async (req, res): Promise<void> => {
  const id = param(req.params.circleId);
  const body = SetMuaTransactionBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const payment = await findPayment(id, req.params.paymentId);
  if (!payment) return fail(res, 404, "not_found");
  await db.update(muaPaymentsTable).set({ txHash: body.data.txHash }).where(eq(muaPaymentsTable.id, payment.id));
  await send(res, id);
});

export default router;

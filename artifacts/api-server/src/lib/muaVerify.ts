import { fromBase64 } from "@workspace/hub-protocol";
import { paymentApprovalDigest, verifyDigest, verifyPayment, verifyPrivatePayment } from "@workspace/hub-protocol/circle";

export interface MuaPaymentSignInput {
  vault: string;
  nonce: number;
  to: string;
  value: string;
  deadline: number;
  ref?: number | null;
  handle?: string | null;
  position?: number;
  duressHandle?: string | null;
  duressProof?: string | null;
}

/** Validates consistency of v6 payment proposal fields (no plaintext duress flag ever accepted). */
export function hasValidV6ProposalFields(
  isPrivate: boolean,
  fields: { executor?: string | null; duressHandle?: string | null; duressProof?: string | null },
): boolean {
  const hasAny = Boolean(fields.executor || fields.duressHandle || fields.duressProof);
  if (!hasAny) return true;
  return isPrivate && Boolean(fields.executor && fields.duressHandle && fields.duressProof);
}

/** Validates consistency of v6 approval fields against whether the payment has a designated executor. */
export function hasValidV6ApprovalFields(
  paymentHasExecutor: boolean,
  fields: { duressHandle?: string | null; duressProof?: string | null },
): boolean {
  if (paymentHasExecutor) return Boolean(fields.duressHandle && fields.duressProof);
  return !fields.duressHandle && !fields.duressProof;
}

/** Open circles sign the amount; private v1-v5 circles sign the encrypted handle; private v6 circles bind (member, duressHandle). */
export function signedByMember(
  publicKey: string,
  signature: string,
  isPrivate: boolean,
  p: MuaPaymentSignInput,
): boolean {
  try {
    const key = fromBase64(publicKey);
    const sig = fromBase64(signature);
    if (!isPrivate) return !p.duressHandle && !p.duressProof && verifyPayment(key, sig, p);
    if (p.ref == null || !p.handle) return false;
    if (p.duressHandle || p.duressProof) {
      if (!p.duressHandle || !p.duressProof || p.position == null) return false;
      return verifyDigest(key, sig, paymentApprovalDigest({
        vault: p.vault, nonce: p.nonce, ref: p.ref, to: p.to, handle: p.handle, deadline: p.deadline,
        member: p.position, duressHandle: p.duressHandle,
      }));
    }
    return verifyPrivatePayment(key, sig, { ...p, ref: p.ref, handle: p.handle });
  } catch {
    return false;
  }
}

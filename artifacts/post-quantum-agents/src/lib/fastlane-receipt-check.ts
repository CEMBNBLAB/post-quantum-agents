import { verifyReceiptSignatureMlDsa65, type FastLaneSubmitResponse } from './fastlane.ts';

export type ReceiptCheckState =
  | 'idle'
  | 'verifying'
  | 'verified'
  | 'invalid'
  | 'unavailable';

export interface ReceiptCheck {
  verify: () => Promise<ReceiptCheckState>;
  cancel: () => void;
}

export function createFlapReceiptCheck(
  submitted: FastLaneSubmitResponse,
  intentDigest: string,
  onChange: (state: ReceiptCheckState) => void,
  fetchHealth: () => Promise<{ relayerPublicKeyHex?: string }> = async () => {
    const res = await fetch('/api/fastlane/health');
    if (!res.ok) throw new Error('Could not fetch the relayer receipt key.');
    return (await res.json()) as { relayerPublicKeyHex?: string };
  },
): ReceiptCheck {
  let active = true;
  let pending: Promise<ReceiptCheckState> | null = null;

  const check = async (): Promise<ReceiptCheckState> => {
    let key: string;
    try {
      const health = await fetchHealth();
      if (!health || typeof health.relayerPublicKeyHex !== 'string' || !health.relayerPublicKeyHex) {
        return 'unavailable';
      }
      key = health.relayerPublicKeyHex.toLowerCase();
    } catch {
      return 'unavailable';
    }
    try {
      const receipt = submitted.receipt;
      const rp = receipt?.payload;
      const ok = Boolean(
        rp &&
        submitted.txHash &&
        verifyReceiptSignatureMlDsa65(receipt) &&
        receipt.relayerPublicKeyHex.toLowerCase() === key &&
        rp.txHash?.toLowerCase() === submitted.txHash.toLowerCase() &&
        rp.intentDigest.toLowerCase() === intentDigest.toLowerCase() &&
        rp.chainId === 97 &&
        rp.status === 'submitted' &&
        rp.decryptedViaHybridPq,
      );
      return ok ? 'verified' : 'invalid';
    } catch {
      return 'invalid';
    }
  };

  return {
    verify() {
      if (!active) return Promise.resolve('idle');
      if (pending) return pending;
      onChange('verifying');
      pending = check().then((state) => {
        pending = null;
        if (active) onChange(state);
        return state;
      });
      return pending;
    },
    cancel() {
      active = false;
    },
  };
}

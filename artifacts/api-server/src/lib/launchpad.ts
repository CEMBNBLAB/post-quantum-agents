// Decides whether a launch proposal may be listed.
import { manifestError, verifyManifest, type LaunchManifest } from "@workspace/hub-protocol/launchpad";

/** Returns why the proposal is refused, or null to accept it. */
export function checkProposal(m: LaunchManifest, publicKey: Uint8Array, signature: Uint8Array, now = Math.floor(Date.now() / 1000)): string | null {
  const bad = manifestError(m);
  if (bad) return `invalid_${bad}`;
  if (Math.abs(now - m.issuedAt) > 600) return "stale_signature";
  if (m.endTime <= now) return "invalid_window";
  return verifyManifest(publicKey, signature, m) ? null : "bad_signature";
}

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

const KEY_PREFIX = 'pqa_mua_pin_v6_';

interface PinConfig {
  normalHash: string;
  duressHash: string;
}

const hashPin = (circleId: string, pin: string) =>
  bytesToHex(sha256(utf8ToBytes(`PQA_MUA_PIN_V6|${circleId}|${pin}`)));

export function loadPinConfig(circleId: string): PinConfig | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + circleId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PinConfig>;
    if (typeof parsed.normalHash === 'string' && typeof parsed.duressHash === 'string') {
      return { normalHash: parsed.normalHash, duressHash: parsed.duressHash };
    }
    return null;
  } catch {
    return null;
  }
}

export function savePinConfig(circleId: string, normalPin: string, duressPin: string): PinConfig {
  if (!normalPin.trim() || !duressPin.trim() || normalPin.trim() === duressPin.trim()) {
    throw new Error('Normal and duress passphrases must be non-empty and distinct');
  }
  const cfg: PinConfig = {
    normalHash: hashPin(circleId, normalPin.trim()),
    duressHash: hashPin(circleId, duressPin.trim()),
  };
  try {
    localStorage.setItem(KEY_PREFIX + circleId, JSON.stringify(cfg));
  } catch {
    // Storage unavailable; caller still gets returned config
  }
  return cfg;
}

/**
 * Resolves a single ordinary signing passphrase into either normal (false) or silent duress (true).
 * Returns null if the passphrase matches neither configured hash.
 */
export function resolveSigningPin(circleId: string, pin: string, cfg = loadPinConfig(circleId)): boolean | null {
  if (!cfg) return false;
  const h = hashPin(circleId, pin.trim());
  if (h === cfg.normalHash) return false;
  if (h === cfg.duressHash) return true;
  return null;
}

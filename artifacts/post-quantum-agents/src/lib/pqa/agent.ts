import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { CHAINS, type ChainId, type Text } from './chains.ts';

const SOLANA_CONTEXT = utf8ToBytes('PQA_SOLANA_V1');
/** Must match PQAgentAccount.DOMAIN. */
const EVM_DOMAIN = keccak_256(utf8ToBytes('PQA_AGENT_ACTION_V1'));
const EVM_CHAIN_IDS = { bnb: 97n, robinhood: 46630n } as const;

export interface Agent {
  id: string;
  name: string;
  chain: ChainId;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  /** Account the agent controls (placeholder address, nothing is deployed). */
  account: string;
  /** Per-action spending limit in the chain's smallest unit. */
  limit: bigint;
  allowedRecipient: string;
  /** Next nonce the verifier will accept. */
  nonce: number;
}

export interface Action {
  chain: ChainId;
  account: string;
  recipient: string;
  amount: bigint;
  nonce: number;
  /** Unix seconds. */
  deadline: number;
}

export interface SignedAction {
  action: Action;
  message: Uint8Array;
  signature: Uint8Array;
}

export type CheckId = 'signature' | 'chain' | 'nonce' | 'deadline' | 'limit' | 'recipient';
export interface Check { id: CheckId; ok: boolean; label: Text; detail: Text }
export interface Verdict { accepted: boolean; checks: Check[] }

const dsa = (chain: ChainId) => (CHAINS[chain].algorithm === 'ML-DSA-44' ? ml_dsa44 : ml_dsa65);

export const toHex = (b: Uint8Array) => bytesToHex(b);

/** A random, well-formed placeholder address for the chain (hex; Solana addresses are shown as 32-byte hex). */
export const randomAddress = (chain: ChainId) => '0x' + bytesToHex(randomBytes(chain === 'solana' ? 32 : 20));

/** Parses a decimal string such as "1.5" into base units. Throws on invalid input. */
export function parseAmount(value: string, chain: ChainId): bigint {
  const { decimals } = CHAINS[chain];
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(value.trim());
  if (!match || (match[2]?.length ?? 0) > decimals) throw new Error('Invalid amount');
  const units = BigInt(match[1]! + (match[2] ?? '').padEnd(decimals, '0'));
  // Solana amounts are u64.
  if (units >= 1n << (chain === 'solana' ? 64n : 256n)) throw new Error('Amount too large');
  return units;
}

export function formatAmount(units: bigint, chain: ChainId): string {
  const { decimals } = CHAINS[chain];
  const s = units.toString().padStart(decimals + 1, '0');
  const fraction = s.slice(-decimals).replace(/0+$/, '');
  return s.slice(0, -decimals) + (fraction ? '.' + fraction : '');
}

export function createAgent(input: { name: string; chain: ChainId; limit: bigint; allowedRecipient: string }): Agent {
  const { publicKey, secretKey } = dsa(input.chain).keygen();
  return { ...input, id: bytesToHex(randomBytes(8)), publicKey, secretKey, account: randomAddress(input.chain), nonce: 0 };
}

function word(value: bigint | string, size = 32): Uint8Array {
  const hex = typeof value === 'bigint' ? value.toString(16) : value.replace(/^0x/, '');
  if (hex.length > size * 2) throw new Error('Value does not fit');
  return hexToBytes(hex.padStart(size * 2, '0'));
}

/**
 * The exact bytes that get signed.
 * EVM: keccak256(abi.encode(DOMAIN, chainid, account, nonce, target, value, keccak256(data), deadline)),
 * identical to PQAgentAccount.actionDigest.
 * Solana: account(32) || recipient(32) || lamports(u64) || nonce(u64) || deadline(u64), big-endian.
 */
export function encodeAction(a: Action): Uint8Array {
  if (a.chain === 'solana') {
    return concatBytes(word(a.account), word(a.recipient), word(a.amount, 8), word(BigInt(a.nonce), 8), word(BigInt(a.deadline), 8));
  }
  return keccak_256(concatBytes(
    EVM_DOMAIN, word(EVM_CHAIN_IDS[a.chain]), word(a.account), word(BigInt(a.nonce)),
    word(a.recipient), word(a.amount), keccak_256(new Uint8Array()), word(BigInt(a.deadline)),
  ));
}

export function signAction(agent: Agent, params: { recipient: string; amount: bigint; now?: number; ttlSeconds?: number }): SignedAction {
  const now = params.now ?? Math.floor(Date.now() / 1000);
  const action: Action = {
    chain: agent.chain, account: agent.account, recipient: params.recipient,
    amount: params.amount, nonce: agent.nonce, deadline: now + (params.ttlSeconds ?? 300),
  };
  const message = encodeAction(action);
  // EVM uses an empty context, as required by the BSC precompile.
  const opts = agent.chain === 'solana' ? { context: SOLANA_CONTEXT } : {};
  return { action, message, signature: dsa(agent.chain).sign(message, agent.secretKey, opts) };
}

/**
 * Re-derives the message from the action fields (never trusts `signed.message`)
 * and applies the agent's policy. On success the caller must advance agent.nonce.
 */
export function verifyAction(agent: Agent, signed: SignedAction, now = Math.floor(Date.now() / 1000)): Verdict {
  const a = signed.action;
  let signatureOk = false;
  try {
    const opts = agent.chain === 'solana' ? { context: SOLANA_CONTEXT } : {};
    signatureOk = dsa(agent.chain).verify(signed.signature, encodeAction(a), agent.publicKey, opts);
  } catch {
    signatureOk = false;
  }
  const check = (id: CheckId, ok: boolean, label: Text, pass: Text, fail: Text): Check =>
    ({ id, ok, label, detail: ok ? pass : fail });

  const checks: Check[] = [
    check('signature', signatureOk,
      { tr: 'Post-quantum imza', en: 'Post-quantum signature', zh: '后量子签名' },
      { tr: 'İmza, ajanın anahtarıyla eşleşiyor.', en: 'Signature matches the agent key.', zh: '签名与代理密钥匹配。' },
      { tr: 'İmza geçersiz: veri değiştirilmiş veya başka bir anahtar kullanılmış.', en: 'Invalid signature: data was altered or another key was used.', zh: '签名无效：数据被篡改，或使用了其他密钥。' }),
    check('chain', a.chain === agent.chain && a.account === agent.account,
      { tr: 'Doğru zincir ve hesap', en: 'Right chain and account', zh: '链和账户正确' },
      { tr: 'İşlem bu ajanın hesabı için.', en: 'Action targets this agent account.', zh: '该操作针对此代理账户。' },
      { tr: 'İşlem başka bir zincir veya hesap için imzalanmış.', en: 'Action was signed for another chain or account.', zh: '该操作是为其他链或账户签名的。' }),
    check('nonce', a.nonce === agent.nonce,
      { tr: 'Tekrar koruması', en: 'Replay protection', zh: '重放保护' },
      { tr: 'Sıra numarası daha önce kullanılmadı.', en: 'Nonce has not been used.', zh: '该 nonce 尚未使用。' },
      { tr: 'Sıra numarası beklenenle aynı değil (tekrar saldırısı).', en: 'Unexpected nonce (replay).', zh: 'nonce 与预期不符（重放）。' }),
    check('deadline', now <= a.deadline,
      { tr: 'Süre', en: 'Deadline', zh: '有效期' },
      { tr: 'İmza hâlâ geçerli sürede.', en: 'Signature is still within its time window.', zh: '签名仍在有效时间内。' },
      { tr: 'İmzanın süresi dolmuş.', en: 'Signature has expired.', zh: '签名已过期。' }),
    check('limit', a.amount <= agent.limit,
      { tr: 'Harcama limiti', en: 'Spending limit', zh: '支出限额' },
      { tr: 'Tutar limitin içinde.', en: 'Amount is within the limit.', zh: '金额在限额内。' },
      { tr: 'Tutar işlem başı limiti aşıyor.', en: 'Amount exceeds the per-action limit.', zh: '金额超过单笔限额。' }),
    check('recipient', a.recipient.toLowerCase() === agent.allowedRecipient.toLowerCase(),
      { tr: 'İzinli alıcı', en: 'Allowed recipient', zh: '允许的收款地址' },
      { tr: 'Alıcı izin listesinde.', en: 'Recipient is allowed.', zh: '收款地址在允许范围内。' },
      { tr: 'Alıcı izin listesinde değil.', en: 'Recipient is not on the allowlist.', zh: '收款地址不在白名单中。' }),
  ];
  return { accepted: checks.every((c) => c.ok), checks };
}

export type Attack = 'tamperAmount' | 'swapRecipient' | 'forgedKey' | 'replay' | 'expired' | 'overLimit';

/**
 * Builds a hostile variant of a request so the demo can show why it is rejected.
 * For 'replay', pass an already accepted action and the agent with its advanced nonce.
 */
export function simulateAttack(agent: Agent, attack: Attack, signed: SignedAction, now = Math.floor(Date.now() / 1000)): SignedAction {
  switch (attack) {
    case 'tamperAmount':
      return { ...signed, action: { ...signed.action, amount: signed.action.amount + 1n } };
    case 'swapRecipient':
      return { ...signed, action: { ...signed.action, recipient: randomAddress(agent.chain) } };
    case 'forgedKey': {
      const impostor = { ...agent, secretKey: dsa(agent.chain).keygen().secretKey };
      return signAction(impostor, { recipient: signed.action.recipient, amount: signed.action.amount, now });
    }
    case 'replay':
      return signed;
    case 'expired':
      return signAction(agent, { recipient: signed.action.recipient, amount: signed.action.amount, now: now - 3600 });
    case 'overLimit':
      return signAction(agent, { recipient: agent.allowedRecipient, amount: agent.limit + 1n, now });
  }
}

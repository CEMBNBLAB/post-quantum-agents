import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { existsSync, readFileSync, writeFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { ethers } from "ethers";

export type Hex = `0x${string}`;

export const BSC_TESTNET_CHAIN_ID = 97;
export const BSC_TESTNET_RPC =
  process.env.BSC_TESTNET_RPC || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";

export const PANCAKE_V2_ROUTER = "0xD99D1c33F9fC3444f8101754aBC46c52416550D1";
export const PANCAKE_V2_FACTORY = "0x6725F303b657a9451d8BA641348b6761A6CC7a17";
export const WBNB_TESTNET = "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd";
export const DEMO_SWAP_VAULT = "0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F";
export const BEP736_PRECOMPILE_0X71: Hex = "0x0000000000000000000000000000000000000071";

export interface PartnerFeeConfig {
  readonly partnerId: string;
  /** Percentage (0..100) of the treasury/rewards/partner allocation paid to this partner. */
  readonly revenueSharePct: number;
}

export const DEFAULT_FLAT_FEE_USD = 0.02;

export const API_FEE_TIERS = [
  { afterMonthlyTx: 0, feePerTxMicroUsd: 20_000, feePerTxUsd: "$0.02", pqaFeePerTxUsd: "$0.018" },
  { afterMonthlyTx: 100_000, feePerTxMicroUsd: 10_000, feePerTxUsd: "$0.01", pqaFeePerTxUsd: "$0.009" },
  { afterMonthlyTx: 1_000_000, feePerTxMicroUsd: 5_000, feePerTxUsd: "$0.005", pqaFeePerTxUsd: "$0.0045" },
] as const;

export interface FeeOptions {
  channel?: "retail" | "api";
  /** Transactions already processed by this API key/partner during the current month. */
  monthlyTxCount?: number;
  payFeeInPqa?: boolean;
}

function formatFeeUsd(micro: number): string {
  const [whole, fraction = ""] = (micro / 1_000_000).toFixed(6).replace(/0+$/, "").split(".");
  return "$" + whole + "." + fraction.padEnd(2, "0");
}

function validatePartnerShare(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error("INVALID_PARTNER_SHARE");
  return value;
}

export function resolvePartnerFee(
  partnerId?: string,
  partnerConfigs: ReadonlyMap<string, PartnerFeeConfig> = new Map(),
  options: FeeOptions = {},
) {
  const cleanId = partnerId?.trim().toLowerCase() || null;
  const cfg = cleanId ? partnerConfigs.get(cleanId) : undefined;
  const channel = options.channel ?? "retail";
  if (channel !== "retail" && channel !== "api") throw new Error("INVALID_FEE_CHANNEL");
  const monthlyTxCount = options.monthlyTxCount ?? 0;
  if (!Number.isSafeInteger(monthlyTxCount) || monthlyTxCount < 0) throw new Error("INVALID_MONTHLY_TX_COUNT");

  let base = 20_000;
  if (channel === "api") {
    for (const tier of API_FEE_TIERS) {
      if (monthlyTxCount >= tier.afterMonthlyTx) base = tier.feePerTxMicroUsd;
    }
  }
  const partnerSharePct = cfg ? validatePartnerShare(cfg.revenueSharePct) : 0;
  const allocation = (payFeeInPqa: boolean) => {
    const buyback = base * 0.5;
    const infrastructure = base * 0.3;
    const pool = base * (payFeeInPqa ? 0.1 : 0.2);
    const partner = Math.round(pool * partnerSharePct / 100);
    return {
      totalUsd: formatFeeUsd(payFeeInPqa ? base - base * 0.1 : base),
      discountUsd: formatFeeUsd(payFeeInPqa ? base * 0.1 : 0),
      buybackBurnUsd: formatFeeUsd(buyback),
      infrastructureUsd: formatFeeUsd(infrastructure),
      treasuryRewardsPartnerUsd: formatFeeUsd(pool),
      partnerUsd: formatFeeUsd(partner),
      treasuryRewardsUsd: formatFeeUsd(pool - partner),
    };
  };
  const standard = allocation(false);
  const pqa = allocation(true);
  const payFeeInPqa = Boolean(options.payFeeInPqa);
  const selected = payFeeInPqa ? pqa : standard;

  return {
    feeType: "flat_per_tx" as const,
    channel,
    monthlyTxCount: channel === "api" ? monthlyTxCount : null,
    retailFeeUsd: "$0.02",
    baseFeeUsd: formatFeeUsd(base),
    relayerFeeUsd: selected.totalUsd,
    payFeeInPqa,
    pqaDiscountPct: 10,
    pqaDiscountFundedBy: "treasury_rewards_partner" as const,
    buybackBurnPct: 50,
    infrastructurePct: 30,
    treasuryRewardsPartnerPct: 20,
    standard,
    pqa,
    allocation: selected,
    apiTiers: API_FEE_TIERS.map((t) => ({
      afterMonthlyTx: t.afterMonthlyTx,
      feePerTxUsd: t.feePerTxUsd,
      pqaFeePerTxUsd: t.pqaFeePerTxUsd,
    })),
    apiTierMode: "marginal_per_api_key_or_partner" as const,
    partnerShareConfigurable: true,
    partnerShareBasis: "treasury_rewards_partner" as const,
    partnerId: cfg ? cfg.partnerId : null,
    partnerSharePct,
    collectedOnTestnet: false,
  };
}

export type FastLaneFeeModel = ReturnType<typeof resolvePartnerFee>;

export function parseFeeQuery(query: Record<string, unknown>): FeeOptions & { partnerId?: string } {
  const single = (name: string): string | undefined => {
    const value = query[name];
    if (value === undefined) return undefined;
    if (typeof value !== "string") throw new Error("INVALID_FEE_QUERY");
    return value;
  };
  const channel = single("channel") ?? "retail";
  if (channel !== "retail" && channel !== "api") throw new Error("INVALID_FEE_CHANNEL");
  const pay = single("payFeeInPqa");
  if (pay !== undefined && pay !== "true" && pay !== "false") throw new Error("INVALID_FEE_QUERY");
  const monthly = single("monthlyTxCount");
  let monthlyTxCount: number | undefined;
  if (monthly !== undefined) {
    if (!/^\d+$/.test(monthly)) throw new Error("INVALID_MONTHLY_TX_COUNT");
    monthlyTxCount = Number(monthly);
    if (!Number.isSafeInteger(monthlyTxCount)) throw new Error("INVALID_MONTHLY_TX_COUNT");
  }
  const partnerId = single("partnerId");
  return {
    channel,
    payFeeInPqa: pay === "true",
    ...(monthlyTxCount !== undefined ? { monthlyTxCount } : {}),
    ...(partnerId !== undefined ? { partnerId } : {}),
  };
}

export const FASTLANE_TESTNET_NOTICE =
  "BSC Testnet staging: private builders (48 Club, BlockRazor, bloXroute) activate on mainnet; testnet uses public-mempool fallback with live 0x71 ML-DSA-65 verification.";

export interface FastLaneToken {
  readonly symbol: string;
  readonly name: string;
  readonly address: string;
  readonly decimals: number;
  readonly isNative?: boolean;
}

export const FASTLANE_TOKENS: readonly FastLaneToken[] = [
  { symbol: "tBNB", name: "Testnet BNB", address: WBNB_TESTNET, decimals: 18, isNative: true },
  { symbol: "BUSD", name: "Binance USD (Testnet)", address: "0xeD24FC36d5Ee211Ea25A80239Fb8C4Cfd80f12Ee", decimals: 18 },
  { symbol: "USDT", name: "Tether USD (Testnet)", address: "0x337610d27c682E347C9cD60BD4b3b107C9d34dDd", decimals: 18 },
  { symbol: "CAKE", name: "PancakeSwap Token (Testnet)", address: "0xFa60D973F7642B748046464e165A65B7323b0DEE", decimals: 18 },
  { symbol: "DAI", name: "DAI Token (Testnet)", address: "0xEC5dCb5Dbf4B114C9d0F65BcCAb49EC54F6A0867", decimals: 18 },
  { symbol: "USDC", name: "USD Coin (Testnet)", address: "0x64544969ed7EBf5f083679233325356EbE738930", decimals: 18 },
];

export type BuilderId = "48club" | "blockrazor" | "bloxroute" | "nodereal";

export interface BuilderResult {
  readonly builder: BuilderId;
  readonly label: string;
  readonly mode: "dry_run";
  readonly accepted: boolean;
  readonly bundleHash: Hex;
  readonly note: string;
}

export interface HybridKemPublicKey {
  readonly suite: "X25519+ML-KEM-768+AES-256-GCM";
  readonly x25519PublicKeyHex: Hex;
  readonly mlKem768PublicKeyHex: Hex;
}

export interface HybridKemKeyPair {
  readonly publicKey: HybridKemPublicKey;
  readonly x25519PrivateKey: Uint8Array;
  readonly mlKem768SecretKey: Uint8Array;
}

export interface HybridEncryptedPacket {
  readonly suite: "X25519+ML-KEM-768+AES-256-GCM";
  readonly ephemeralX25519PublicKeyHex: Hex;
  readonly mlKem768CiphertextHex: Hex;
  readonly ivHex: Hex;
  readonly authTagHex: Hex;
  readonly ciphertextHex: Hex;
}

export interface FastLaneReceiptPayload {
  readonly domain: "PQA_DELIVERY_RECEIPT_V1";
  readonly receiptId: string;
  readonly timestampMs: number;
  readonly chainId: number;
  readonly intentDigest: Hex;
  readonly mode: "vault_swap" | "flap_launch_buy" | "raw_tx" | "intent_preview";
  readonly status: "submitted" | "dry_run_verified" | "rejected";
  readonly routeUsed: "public_mempool_fallback" | "dry_run_builders" | "rejected";
  readonly txHash: Hex | null;
  readonly acceptedBuilders: readonly BuilderId[];
  readonly bundleHashes: readonly Hex[];
  readonly publicMempoolExposed: boolean;
  readonly decryptedViaHybridPq: boolean;
}

export interface SignedFastLaneReceipt {
  readonly payload: FastLaneReceiptPayload;
  readonly algorithm: "ML-DSA-65";
  readonly precompileAddress: Hex;
  readonly receiptDigest: Hex;
  readonly relayerPublicKeyHex: Hex;
  readonly signatureHex: Hex;
}

export interface QuoteResponse {
  readonly chainId: number;
  readonly router: string;
  readonly tokenIn: FastLaneToken;
  readonly tokenOut: FastLaneToken;
  readonly amountIn: string;
  readonly amountInWei: string;
  readonly amountOut: string;
  readonly amountOutWei: string;
  readonly amountOutMin: string;
  readonly amountOutMinWei: string;
  readonly slippageBps: number;
  readonly rate: string;
  readonly path: readonly string[];
  readonly pathSymbols: readonly string[];
  readonly estimatedGas: number;
  readonly estimatedVaultPqGas: number;
  readonly estimatedPqCostUsd: string;
  readonly feeModel: FastLaneFeeModel;
  readonly testnetNotice: string;
  readonly quotedAtMs: number;
}

export interface FastLaneSubmitRequest {
  readonly mode: "vault_swap" | "flap_launch_buy" | "raw_tx" | "intent_preview";
  readonly fastLaneEnabled?: boolean;
  readonly rawTxHex?: Hex;
  readonly vaultAddress?: string;
  readonly nonce?: string | number;
  readonly target?: string;
  readonly valueWei?: string;
  readonly data?: Hex;
  readonly deadline?: number;
  readonly intentDigest?: Hex;
  readonly pqPublicKeyHex?: Hex;
  readonly pqSignatureHex?: Hex;
  readonly tokenInSymbol?: string;
  readonly tokenOutSymbol?: string;
  readonly amountIn?: string;
  readonly amountOutMin?: string;
  readonly recipient?: string;
  readonly useDemoVaultRelayer?: boolean;
}

export interface FastLaneSubmitResponse {
  readonly ok: boolean;
  readonly receiptId: string;
  readonly status: "submitted" | "dry_run_verified" | "rejected";
  readonly routeUsed: "public_mempool_fallback" | "dry_run_builders" | "rejected";
  readonly txHash: Hex | null;
  readonly bscscanUrl: string | null;
  readonly pqVerifiedOffChain: boolean;
  readonly decryptedViaHybridPq: boolean;
  readonly transportDecryptMs: number | null;
  readonly builders: readonly BuilderResult[];
  readonly testnetNotice: string;
  readonly receipt: SignedFastLaneReceipt;
  readonly error?: string;
  readonly flapToken?: string;
}

const X25519_SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");
const X25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");
const INTENT_DOMAIN = ethers.keccak256(ethers.toUtf8Bytes("PQA_FAST_LANE_VAULT_V1"));

const ROUTER_ABI = [
  "function getAmountsOut(uint amountIn, address[] path) view returns (uint[] amounts)",
  "function swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline) payable returns (uint[] amounts)",
];

const VAULT_ABI = [
  "function executeWithPQ(uint256 nonce, address target, uint256 value, bytes data, uint256 deadline, bytes pqSignature) returns (bool isDuress, uint256 transferred)",
  "function computeIntentDigest(uint256 nonce, address target, uint256 value, bytes data, uint256 deadline) view returns (bytes32)",
  "function frozen() view returns (bool)",
  "function usedNonces(uint256) view returns (bool)",
];

export function bytesToHex(bytes: Uint8Array): Hex {
  return `0x${Buffer.from(bytes).toString("hex")}`;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("INVALID_HEX");
  }
  return new Uint8Array(Buffer.from(clean, "hex"));
}

export function sha256Hex(data: string | Uint8Array): Hex {
  const hash = createHash("sha256").update(data).digest("hex");
  return `0x${hash}`;
}

function generateRawX25519(): { pub: Uint8Array; priv: Uint8Array } {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
  return {
    pub: new Uint8Array(spki.subarray(spki.length - 32)),
    priv: new Uint8Array(pkcs8.subarray(pkcs8.length - 32)),
  };
}

function x25519SharedSecret(privRaw: Uint8Array, peerPubRaw: Uint8Array): Uint8Array {
  const privKey = createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(privRaw)]),
    format: "der",
    type: "pkcs8",
  });
  const pubKey = createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, Buffer.from(peerPubRaw)]),
    format: "der",
    type: "spki",
  });
  return new Uint8Array(diffieHellman({ privateKey: privKey, publicKey: pubKey }));
}

function deriveHybridAesKey(pqSharedSecret: Uint8Array, classicSharedSecret: Uint8Array): Buffer {
  const ikm = Buffer.concat([Buffer.from(pqSharedSecret), Buffer.from(classicSharedSecret)]);
  const derived = hkdfSync(
    "sha256",
    ikm,
    Buffer.from("PQA_HYBRID_TRANSPORT_V1", "utf8"),
    Buffer.from("X25519+ML-KEM-768+AES-256-GCM", "utf8"),
    32,
  );
  return Buffer.from(derived);
}

export function generateHybridTransportKeyPair(): HybridKemKeyPair {
  const x = generateRawX25519();
  const kem = ml_kem768.keygen(randomBytes(64));
  return {
    publicKey: {
      suite: "X25519+ML-KEM-768+AES-256-GCM",
      x25519PublicKeyHex: bytesToHex(x.pub),
      mlKem768PublicKeyHex: bytesToHex(kem.publicKey),
    },
    x25519PrivateKey: x.priv,
    mlKem768SecretKey: kem.secretKey,
  };
}

export function encryptForRelayerHybrid(
  plaintextJson: unknown,
  relayerPublicKey: HybridKemPublicKey,
): HybridEncryptedPacket {
  const ephX = generateRawX25519();
  const peerXPub = hexToBytes(relayerPublicKey.x25519PublicKeyHex);
  const peerKemPub = hexToBytes(relayerPublicKey.mlKem768PublicKeyHex);

  const classicSs = x25519SharedSecret(ephX.priv, peerXPub);
  const { cipherText: mlKemCt, sharedSecret: pqSs } = ml_kem768.encapsulate(peerKemPub);
  const aesKey = deriveHybridAesKey(pqSs, classicSs);

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aesKey, iv);
  cipher.setAAD(Buffer.from(relayerPublicKey.suite, "utf8"));
  const plaintext = Buffer.from(JSON.stringify(plaintextJson), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    suite: "X25519+ML-KEM-768+AES-256-GCM",
    ephemeralX25519PublicKeyHex: bytesToHex(ephX.pub),
    mlKem768CiphertextHex: bytesToHex(mlKemCt),
    ivHex: bytesToHex(iv),
    authTagHex: bytesToHex(authTag),
    ciphertextHex: bytesToHex(ciphertext),
  };
}

export function decryptFromClientHybrid<T>(
  packet: HybridEncryptedPacket,
  relayerKeyPair: HybridKemKeyPair,
): T {
  if (packet.suite !== "X25519+ML-KEM-768+AES-256-GCM") {
    throw new Error("UNSUPPORTED_SUITE");
  }
  const ephXPub = hexToBytes(packet.ephemeralX25519PublicKeyHex);
  const mlKemCt = hexToBytes(packet.mlKem768CiphertextHex);
  const classicSs = x25519SharedSecret(relayerKeyPair.x25519PrivateKey, ephXPub);
  const pqSs = ml_kem768.decapsulate(mlKemCt, relayerKeyPair.mlKem768SecretKey);
  const aesKey = deriveHybridAesKey(pqSs, classicSs);

  const decipher = createDecipheriv("aes-256-gcm", aesKey, hexToBytes(packet.ivHex));
  decipher.setAAD(Buffer.from(packet.suite, "utf8"));
  decipher.setAuthTag(hexToBytes(packet.authTagHex));
  const decrypted = Buffer.concat([
    decipher.update(hexToBytes(packet.ciphertextHex)),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString("utf8")) as T;
}

export function computeVaultIntentDigest(params: {
  chainId: number;
  vaultAddress: string;
  nonce: bigint;
  target: string;
  valueWei: bigint;
  data: Hex;
  deadline: bigint;
}): Hex {
  const abiCoder = ethers.AbiCoder.defaultAbiCoder();
  const encoded = abiCoder.encode(
    ["bytes32", "uint256", "address", "uint256", "address", "uint256", "bytes32", "uint256"],
    [
      INTENT_DOMAIN,
      params.chainId,
      ethers.getAddress(params.vaultAddress),
      params.nonce,
      ethers.getAddress(params.target),
      params.valueWei,
      ethers.keccak256(params.data),
      params.deadline,
    ],
  );
  return sha256Hex(hexToBytes(encoded));
}

export function verifyMlDsa65Digest(digestHex: Hex, publicKeyHex: Hex, signatureHex: Hex): boolean {
  try {
    const msg = hexToBytes(digestHex);
    const pk = hexToBytes(publicKeyHex);
    const sig = hexToBytes(signatureHex);
    if (pk.length !== 1952 || sig.length !== 3309) return false;
    return ml_dsa65.verify(sig, msg, pk);
  } catch {
    return false;
  }
}

export function computeReceiptDigest(payload: FastLaneReceiptPayload): Hex {
  const canonical = JSON.stringify({
    domain: payload.domain,
    receiptId: payload.receiptId,
    timestampMs: payload.timestampMs,
    chainId: payload.chainId,
    intentDigest: payload.intentDigest.toLowerCase(),
    mode: payload.mode,
    status: payload.status,
    routeUsed: payload.routeUsed,
    txHash: payload.txHash ? payload.txHash.toLowerCase() : null,
    acceptedBuilders: [...payload.acceptedBuilders].sort(),
    bundleHashes: [...payload.bundleHashes].map((h) => h.toLowerCase()),
    publicMempoolExposed: payload.publicMempoolExposed,
    decryptedViaHybridPq: payload.decryptedViaHybridPq,
  });
  return sha256Hex(canonical);
}

export function verifySignedReceipt(receipt: SignedFastLaneReceipt): boolean {
  try {
    const expected = computeReceiptDigest(receipt.payload);
    if (expected.toLowerCase() !== receipt.receiptDigest.toLowerCase()) return false;
    return verifyMlDsa65Digest(receipt.receiptDigest, receipt.relayerPublicKeyHex, receipt.signatureHex);
  } catch {
    return false;
  }
}

export function findToken(symbolOrAddress: string): FastLaneToken | undefined {
  const q = symbolOrAddress.trim().toLowerCase();
  return FASTLANE_TOKENS.find(
    (t) => t.symbol.toLowerCase() === q || t.address.toLowerCase() === q,
  );
}

export function buildSwapPath(tokenIn: FastLaneToken, tokenOut: FastLaneToken): { path: string[]; symbols: string[] } {
  if (tokenIn.symbol === tokenOut.symbol) {
    throw new Error("IDENTICAL_TOKENS");
  }
  const inAddr = ethers.getAddress(tokenIn.address);
  const outAddr = ethers.getAddress(tokenOut.address);
  if (inAddr === WBNB_TESTNET || outAddr === WBNB_TESTNET) {
    return { path: [inAddr, outAddr], symbols: [tokenIn.symbol, tokenOut.symbol] };
  }
  return {
    path: [inAddr, WBNB_TESTNET, outAddr],
    symbols: [tokenIn.symbol, "WBNB", tokenOut.symbol],
  };
}

export function computeMinOut(amountOutWei: bigint, slippageBps: number): bigint {
  const clamped = Math.max(10, Math.min(5000, Math.floor(slippageBps)));
  return (amountOutWei * BigInt(10_000 - clamped)) / 10_000n;
}

export function simulateBuilderFanoutDryRun(intentDigest: Hex): BuilderResult[] {
  const defs: { id: BuilderId; label: string }[] = [
    { id: "48club", label: "48 Club Puissant" },
    { id: "blockrazor", label: "BlockRazor" },
    { id: "bloxroute", label: "bloXroute BDN" },
    { id: "nodereal", label: "NodeReal MEV" },
  ];
  return defs.map((b) => ({
    builder: b.id,
    label: b.label,
    mode: "dry_run",
    accepted: true,
    bundleHash: sha256Hex(`${b.id}:${intentDigest}`),
    note: "dry-run on BSC testnet (private builders activate on mainnet)",
  }));
}

const ALLOWED_RPC_READ_METHODS = new Set([
  "eth_chainId",
  "net_version",
  "web3_clientVersion",
  "eth_blockNumber",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_getBalance",
  "eth_getTransactionCount",
  "eth_getCode",
  "eth_call",
  "eth_estimateGas",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_getLogs",
]);

function normalizeRelayerKey(value: string | undefined | null): string | null {
  if (!value) return null;
  const v = value.trim();
  const hex = v.startsWith("0x") ? v : "0x" + v;
  return /^0x[0-9a-fA-F]{64}$/.test(hex) ? hex : null;
}

function loadStagingTestnetRelayerKey(): string | null {
  if (process.env.FASTLANE_RELAYER_PRIVATE_KEY) {
    return normalizeRelayerKey(process.env.FASTLANE_RELAYER_PRIVATE_KEY);
  }
  const keyPath = process.env.FASTLANE_TESTNET_KEY_FILE;
  if (keyPath && existsSync(keyPath)) {
    try {
      const parsed = JSON.parse(readFileSync(keyPath, "utf8")) as { privateKey?: string };
      return normalizeRelayerKey(parsed.privateKey);
    } catch {
      return null;
    }
  }
  return null;
}

// ---- Relayer safety: allowlisted vaults, owner binding, pre-broadcast simulation ----
export const DEFAULT_ALLOWED_VAULTS = [
  "0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F",
  "0x4273bE6a3a7D81355fd68588E8D2C6d17393FDb3",
] as const;

/** Vaults the relayer may pay gas for. FASTLANE_ALLOWED_VAULTS is a comma-separated list that replaces the defaults. */
export function allowedRelayerVaults(): Set<string> {
  const raw = process.env.FASTLANE_ALLOWED_VAULTS;
  const list = raw && raw.trim() ? raw.split(",") : [...DEFAULT_ALLOWED_VAULTS];
  const out = new Set<string>();
  for (const item of list) {
    const a = item.trim();
    if (ethers.isAddress(a)) out.add(ethers.getAddress(a).toLowerCase());
  }
  return out;
}

export function isRelayerVaultAllowed(address: string): boolean {
  try {
    return allowedRelayerVaults().has(ethers.getAddress(address).toLowerCase());
  } catch {
    return false;
  }
}

export function relayerConfigured(): boolean {
  return loadStagingTestnetRelayerKey() !== null;
}

const VAULT_GUARD_ABI = [
  "function ownerPublicKey() view returns (bytes)",
  "function allowedTargets(address) view returns (bool)",
  "function frozen() view returns (bool)",
  "function executeWithPQ(uint256 nonce, address target, uint256 value, bytes data, uint256 deadline, bytes pqSignature) returns (bool isDuress, uint256 transferred)",
];

export interface VaultGuardResult {
  ok: boolean;
  error?: string;
  gasEstimate?: bigint;
}

/**
 * Checks a vault intent before the relayer spends gas:
 * vault allowlist, vault owner key binding, target allowlist on the vault, frozen flag,
 * then eth_call simulation and estimateGas of executeWithPQ.
 */
export async function guardVaultExecution(
  provider: ethers.JsonRpcProvider,
  intent: { vaultAddress: string; target: string; valueWei: bigint; data: string; nonce: bigint; deadline: bigint; pqPublicKeyHex: string; pqSignatureHex: string },
  relayerAddress?: string | null,
): Promise<VaultGuardResult> {
  let vaultAddress: string;
  let target: string;
  try {
    vaultAddress = ethers.getAddress(intent.vaultAddress);
    target = ethers.getAddress(intent.target);
  } catch {
    return { ok: false, error: "Invalid vault or target address." };
  }
  if (!isRelayerVaultAllowed(vaultAddress)) {
    return { ok: false, error: "This vault is not on the relayer allowlist. Nothing was sent." };
  }
  const vault = new ethers.Contract(vaultAddress, VAULT_GUARD_ABI, provider);
  try {
    const code = await provider.getCode(vaultAddress);
    if (code === "0x") return { ok: false, error: "No vault contract exists at this address. Nothing was sent." };
    const owner = String(await vault.ownerPublicKey()).toLowerCase();
    if (owner !== intent.pqPublicKeyHex.toLowerCase()) {
      return { ok: false, error: "ML-DSA-65 public key is not the vault owner. Nothing was sent." };
    }
    if (Boolean(await vault.frozen())) return { ok: false, error: "This vault is frozen. Nothing was sent." };
    if (!Boolean(await vault.allowedTargets(target))) {
      return { ok: false, error: "The vault does not allow this target. Nothing was sent." };
    }
  } catch {
    return { ok: false, error: "Could not read the vault on BSC testnet. Nothing was sent." };
  }
  const args = [intent.nonce, target, intent.valueWei, intent.data, intent.deadline, intent.pqSignatureHex];
  const from = relayerAddress ?? undefined;
  try {
    await vault.executeWithPQ.staticCall(...args, from ? { from } : {});
  } catch (err) {
    const e = err as { shortMessage?: string; reason?: string };
    const reason = e?.reason || e?.shortMessage || "reverted";
    return { ok: false, error: "Simulation failed (" + String(reason).slice(0, 160) + "). Nothing was sent." };
  }
  try {
    const gasEstimate = await vault.executeWithPQ.estimateGas(...args, from ? { from } : {});
    return { ok: true, gasEstimate };
  } catch {
    return { ok: false, error: "Gas estimation failed. Nothing was sent." };
  }
}

function relayerAddressOf(key: string | null): string | null {
  if (!key) return null;
  try { return new ethers.Wallet(key).address; } catch { return null; }
}

const RAW_TX_ALLOWED_SELECTORS = new Set([
  "0x7ff36ab5", // swapExactETHForTokens
  "0xb6f9de95", // swapExactETHForTokensSupportingFeeOnTransferTokens
  "0x18cbafe5", // swapExactTokensForETH
  "0x791ac947", // swapExactTokensForETHSupportingFeeOnTransferTokens
  "0x38ed1739", // swapExactTokensForTokens
  "0x5c11d795", // swapExactTokensForTokensSupportingFeeOnTransferTokens
  "0xfb3bdb41", // swapETHForExactTokens
  "0x4a25d94a", // swapTokensForExactETH
  "0x8803dbee", // swapTokensForExactTokens
  "0x095ea7b3", // approve
  "0xef7ec2e7", // Flap Portal swapExactInput
]);

export interface RawTxCheck {
  ok: boolean;
  error?: string;
}

/** The RPC proxy only relays user-signed BSC testnet swaps to the PancakeSwap router, the Flap Portal, or allowlisted vaults. */
export async function checkRawSwapTransaction(provider: ethers.JsonRpcProvider, rawTxHex: string): Promise<RawTxCheck> {
  let tx: ethers.Transaction;
  try {
    tx = ethers.Transaction.from(rawTxHex);
  } catch {
    return { ok: false, error: "Could not decode the signed transaction." };
  }
  if (tx.chainId !== 97n) return { ok: false, error: "Only BSC testnet (chain 97) transactions are relayed." };
  if (!tx.to) return { ok: false, error: "Contract creation is not relayed." };
  const to = ethers.getAddress(tx.to).toLowerCase();
  const allowedTo = new Set([
    PANCAKE_V2_ROUTER.toLowerCase(),
    FLAP_PORTAL.toLowerCase(),
    ...allowedRelayerVaults(),
  ]);
  if (!allowedTo.has(to)) return { ok: false, error: "Only swaps through PancakeSwap V2, the Flap Portal, or allowlisted vaults are relayed." };
  const selector = tx.data.slice(0, 10).toLowerCase();
  if (!RAW_TX_ALLOWED_SELECTORS.has(selector)) return { ok: false, error: "Only swap or token approval calls are relayed." };
  if (tx.value > ethers.parseEther("1")) return { ok: false, error: "Transaction value is above the 1 tBNB relay limit." };
  try {
    await provider.call({ from: tx.from ?? undefined, to: tx.to, data: tx.data, value: tx.value });
  } catch (err) {
    const e = err as { shortMessage?: string; reason?: string };
    const reason = e?.reason || e?.shortMessage || "reverted";
    return { ok: false, error: "Simulation failed (" + String(reason).slice(0, 160) + "). Nothing was sent." };
  }
  return { ok: true };
}

export class FastLaneService {
  readonly kemKeys: HybridKemKeyPair;
  readonly relayerDsaKeys: { publicKey: Uint8Array; secretKey: Uint8Array; publicKeyHex: Hex };
  readonly receipts = new Map<string, SignedFastLaneReceipt>();
  readonly partnerConfigs = new Map<string, PartnerFeeConfig>();
  readonly rpcUrl: string;
  private readonly provider: ethers.JsonRpcProvider;
  private readonly maxReceipts = 500;

  constructor(rpcUrl: string = BSC_TESTNET_RPC) {
    this.rpcUrl = rpcUrl;
    this.kemKeys = generateHybridTransportKeyPair();
    const dsa = ml_dsa65.keygen(randomBytes(32));
    this.relayerDsaKeys = {
      publicKey: dsa.publicKey,
      secretKey: dsa.secretKey,
      publicKeyHex: bytesToHex(dsa.publicKey),
    };
    this.provider = new ethers.JsonRpcProvider(rpcUrl, BSC_TESTNET_CHAIN_ID, { staticNetwork: true });
  }

  getHealth() {
    return {
      status: "ok",
      service: "pq-fast-lane-relayer",
      network: "bsc-testnet",
      chainId: BSC_TESTNET_CHAIN_ID,
      router: PANCAKE_V2_ROUTER,
      demoVault: DEMO_SWAP_VAULT,
      precompile: BEP736_PRECOMPILE_0X71,
      hybridTransportSuite: this.kemKeys.publicKey.suite,
      receiptAlgorithm: "ML-DSA-65",
      relayerPublicKeyHex: this.relayerDsaKeys.publicKeyHex,
      buildersMode: "dry_run_testnet",
      testnetNotice: FASTLANE_TESTNET_NOTICE,
      receiptsIssued: this.receipts.size,
      tokens: FASTLANE_TOKENS,
      relayerConfigured: relayerConfigured(),
      demoOwnerConfigured: loadJudgeDemoOwnerKey() !== null,
      executionMode: relayerConfigured() ? "relayer" : "dry_run",
      allowedVaults: [...allowedRelayerVaults()],
      receiptStorage: "memory",
    };
  }

  getKemPublicKey(): HybridKemPublicKey {
    return this.kemKeys.publicKey;
  }

  setPartnerConfig(config: PartnerFeeConfig) {
    const id = config.partnerId.trim().toLowerCase();
    this.partnerConfigs.set(id, {
      partnerId: id,
      revenueSharePct: validatePartnerShare(config.revenueSharePct),
    });
  }

  getReceipt(id: string): SignedFastLaneReceipt | undefined {
    return this.receipts.get(id);
  }

  private storeReceipt(receipt: SignedFastLaneReceipt) {
    if (this.receipts.size >= this.maxReceipts) {
      const oldest = this.receipts.keys().next().value;
      if (oldest) this.receipts.delete(oldest);
    }
    this.receipts.set(receipt.payload.receiptId, receipt);
  }

  private signReceipt(payload: FastLaneReceiptPayload): SignedFastLaneReceipt {
    const receiptDigest = computeReceiptDigest(payload);
    const sig = ml_dsa65.sign(hexToBytes(receiptDigest), this.relayerDsaKeys.secretKey);
    const signed: SignedFastLaneReceipt = {
      payload,
      algorithm: "ML-DSA-65",
      precompileAddress: BEP736_PRECOMPILE_0X71,
      receiptDigest,
      relayerPublicKeyHex: this.relayerDsaKeys.publicKeyHex,
      signatureHex: bytesToHex(sig),
    };
    this.storeReceipt(signed);
    return signed;
  }

  quoteFee(options: FeeOptions & { partnerId?: string } = {}): FastLaneFeeModel {
    const { partnerId, ...feeOptions } = options;
    if (partnerId !== undefined && !this.partnerConfigs.has(partnerId.trim().toLowerCase())) {
      throw new Error("UNKNOWN_FEE_PARTNER");
    }
    return resolvePartnerFee(partnerId, this.partnerConfigs, feeOptions);
  }

  async getQuote(params: {
    tokenIn: string;
    tokenOut: string;
    amountIn: string;
    slippageBps?: number;
    partnerId?: string;
  } & FeeOptions): Promise<QuoteResponse> {
    const feeModel = this.quoteFee({
      channel: params.channel,
      monthlyTxCount: params.monthlyTxCount,
      payFeeInPqa: params.payFeeInPqa,
      ...(params.partnerId !== undefined ? { partnerId: params.partnerId } : {}),
    });
    const inTok = findToken(params.tokenIn);
    const outTok = findToken(params.tokenOut);
    if (!inTok || !outTok) throw new Error("UNSUPPORTED_TOKEN");
    if (inTok.symbol === outTok.symbol) throw new Error("IDENTICAL_TOKENS");

    const parsedAmount = Number(params.amountIn);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1000) {
      throw new Error("INVALID_AMOUNT");
    }
    const amountInWei = ethers.parseUnits(params.amountIn, inTok.decimals);
    const slippageBps = Number.isFinite(params.slippageBps)
      ? Math.max(10, Math.min(5000, Math.floor(params.slippageBps!)))
      : 100;

    const { path, symbols } = buildSwapPath(inTok, outTok);
    const router = new ethers.Contract(PANCAKE_V2_ROUTER, ROUTER_ABI, this.provider);
    const amounts = (await router.getAmountsOut(amountInWei, path)) as bigint[];
    const amountOutWei = amounts[amounts.length - 1];
    const amountOutMinWei = computeMinOut(amountOutWei, slippageBps);

    const amountOut = ethers.formatUnits(amountOutWei, outTok.decimals);
    const amountOutMin = ethers.formatUnits(amountOutMinWei, outTok.decimals);
    const rateNum = Number(amountOut) / parsedAmount;

    return {
      chainId: BSC_TESTNET_CHAIN_ID,
      router: PANCAKE_V2_ROUTER,
      tokenIn: inTok,
      tokenOut: outTok,
      amountIn: params.amountIn,
      amountInWei: amountInWei.toString(),
      amountOut,
      amountOutWei: amountOutWei.toString(),
      amountOutMin,
      amountOutMinWei: amountOutMinWei.toString(),
      slippageBps,
      rate: Number.isFinite(rateNum) ? rateNum.toPrecision(6) : "0",
      path,
      pathSymbols: symbols,
      estimatedGas: 165_000,
      estimatedVaultPqGas: 540_000,
      estimatedPqCostUsd: "~$0.01",
      feeModel,
      testnetNotice: FASTLANE_TESTNET_NOTICE,
      quotedAtMs: Date.now(),
    };
  }

  async quoteFlapLaunchBuy(params: {
    token: string;
    amountIn: string;
    slippageBps?: number;
  }) {
    if (!ethers.isAddress(params.token) || params.token === ethers.ZeroAddress) {
      throw new Error("INVALID_FLAP_TOKEN");
    }
    const token = ethers.getAddress(params.token);
    const parsedAmount = Number(params.amountIn);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1) {
      throw new Error("INVALID_AMOUNT");
    }
    const amountInWei = ethers.parseEther(params.amountIn);
    const slippageBps = Number.isFinite(params.slippageBps)
      ? Math.max(10, Math.min(5000, Math.floor(params.slippageBps!)))
      : 100;
    const portal = new ethers.Contract(FLAP_PORTAL, FLAP_PORTAL_ABI, this.provider);
    let quoted: bigint;
    try {
      quoted = BigInt(
        await portal.quoteExactInput.staticCall({
          inputToken: ethers.ZeroAddress,
          outputToken: token,
          inputAmount: amountInWei,
        }),
      );
    } catch {
      throw new Error("FLAP_TOKEN_NOT_TRADABLE");
    }
    if (quoted <= 0n) throw new Error("FLAP_TOKEN_NOT_TRADABLE");
    const minOut = computeFlapMinOut(quoted, slippageBps);
    const erc20 = new ethers.Contract(token, ["function symbol() view returns (string)", "function decimals() view returns (uint8)"], this.provider);
    let symbol = "FLAP";
    let decimals = 18;
    try { symbol = String(await erc20.symbol()); } catch { /* symbol is optional */ }
    try { decimals = Number(await erc20.decimals()); } catch { /* default 18 */ }
    const data = encodeFlapBuy({ token, inputAmountWei: amountInWei, minOutputAmountWei: minOut });
    return {
      chainId: BSC_TESTNET_CHAIN_ID,
      portal: FLAP_PORTAL,
      demoVault: FLAP_DEMO_VAULT,
      token,
      symbol,
      decimals,
      amountIn: params.amountIn,
      amountInWei: amountInWei.toString(),
      amountOutWei: quoted.toString(),
      amountOutMinWei: minOut.toString(),
      amountOut: ethers.formatUnits(quoted, decimals),
      amountOutMin: ethers.formatUnits(minOut, decimals),
      slippageBps,
      calldata: data,
      selector: "0xef7ec2e7",
      testnetNotice: FASTLANE_TESTNET_NOTICE,
      quotedAtMs: Date.now(),
    };
  }


  async inspectFlapVault(params: { publicKeys: unknown; vaultAddresses: unknown }) {
    const publicKeys = Array.isArray(params.publicKeys) ? params.publicKeys : [];
    const addresses = Array.isArray(params.vaultAddresses) ? params.vaultAddresses : [];
    if (publicKeys.length > 4 || addresses.length > 4 ||
        publicKeys.some((k) => typeof k !== "string" || !/^0x[0-9a-fA-F]{3904}$/.test(k)) ||
        addresses.some((a) => typeof a !== "string" || !ethers.isAddress(a))) {
      throw new FlapDemoError(400, "Invalid wallet key or vault address.");
    }
    const none = {
      matched: false as const,
      message: "No matching Fast Lane vault was found for your /wallet key. Your PQ Safe Wallet is not automatically a Fast Lane vault. Enter the address of a Fast Lane vault owned by your wallet key that allows the Flap Portal, or use Judge demo.",
    };
    if (publicKeys.length === 0) return none;
    const keys = new Set((publicKeys as string[]).map((k) => k.toLowerCase()));
    const unique = [...new Set((addresses as string[]).map((a) => ethers.getAddress(a)))];
    let rpcFailed = false;
    for (const address of unique) {
      try {
        const vault = new ethers.Contract(address, [
          "function allowedTargets(address) view returns (bool)",
          "function ownerPublicKey() view returns (bytes)",
          "function frozen() view returns (bool)",
        ], this.provider);
        const owner = String(await vault.ownerPublicKey()).toLowerCase();
        if (!keys.has(owner)) continue;
        const allowed = Boolean(await vault.allowedTargets(FLAP_PORTAL));
        if (!allowed) {
          return { matched: false as const, message: "This vault belongs to your wallet key, but it does not allow the Flap Portal. Nothing was sent." };
        }
        if (Boolean(await vault.frozen())) {
          return { matched: false as const, message: "This vault is frozen. Nothing was sent." };
        }
        const balance = await this.provider.getBalance(address);
        return { matched: true as const, vaultAddress: address, ownerPublicKeyHex: owner as Hex, balanceWei: balance.toString(), message: "Your wallet owns this Fast Lane vault." };
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === "NETWORK_ERROR" || code === "SERVER_ERROR" || code === "TIMEOUT") rpcFailed = true;
        // An address without the Fast Lane vault interface is simply not a matching vault.
      }
    }
    if (rpcFailed) throw new FlapDemoError(502, "Could not check your vault on BSC testnet. Try again shortly.");
    return none;
  }

  async judgeDemoStatus() {
    const available = Boolean(loadJudgeDemoOwnerKey() && loadStagingTestnetRelayerKey());
    let remaining = 0;
    let amount = "0.0005";
    try {
      amount = ethers.formatEther(judgeDemoAmountWei());
      remaining = getJudgeDemoLimiter().remaining();
    } catch {
      return { available: false, chainId: 97, amountIn: amount, token: JUDGE_DEMO_TOKEN, vault: JUDGE_DEMO_VAULT, remainingToday: 0, dailyCap: JUDGE_DEMO_LIMITS.dailyCap };
    }
    return { available: available && remaining > 0, chainId: 97, amountIn: amount, token: JUDGE_DEMO_TOKEN, vault: JUDGE_DEMO_VAULT, remainingToday: remaining, dailyCap: JUDGE_DEMO_LIMITS.dailyCap };
  }

  async prepareJudgeDemoBuy(body: unknown, ip: string, limiter: JudgeDemoLimiter = getJudgeDemoLimiter()) {
    assertJudgeDemoRequest(body);
    const amount = judgeDemoAmountWei();
    const chainHex = await this.provider.send("eth_chainId", []);
    if (Number(BigInt(chainHex)) !== 97) {
      throw new FlapDemoError(403, "Judge demo is available only on BSC testnet (chain 97).");
    }
    const key = loadJudgeDemoOwnerKey();
    const relayerKey = loadStagingTestnetRelayerKey();
    if (!key || !relayerKey) {
      throw new FlapDemoError(503, "Judge demo is not enabled on this server. Use your own vault, or try again later.");
    }
    limiter.reserve(ip);

    const vault = new ethers.Contract(JUDGE_DEMO_VAULT, [
      "function allowedTargets(address) view returns (bool)",
      "function ownerPublicKey() view returns (bytes)",
      "function frozen() view returns (bool)",
      "function usedNonces(uint256) view returns (bool)",
      "function perTxLimitWei() view returns (uint256)",
      "function dailyLimitWei() view returns (uint256)",
      "function dailySpentWei() view returns (uint256)",
      "function currentDay() view returns (uint256)",
    ], this.provider);
    const [allowed, owner, frozen, balance, perTx, dailyLimit, dailySpent, currentDay, block] = await Promise.all([
      vault.allowedTargets(FLAP_PORTAL),
      vault.ownerPublicKey(),
      vault.frozen(),
      this.provider.getBalance(JUDGE_DEMO_VAULT),
      vault.perTxLimitWei(),
      vault.dailyLimitWei(),
      vault.dailySpentWei(),
      vault.currentDay(),
      this.provider.getBlock("latest"),
    ]);
    if (!allowed || frozen || String(owner).toLowerCase() !== key.publicKeyHex.toLowerCase()) {
      throw new FlapDemoError(503, "The judge demo vault is not available. Nothing was sent.");
    }
    const day = BigInt(block?.timestamp ?? Math.floor(Date.now() / 1000)) / 86400n;
    const spent = BigInt(currentDay) === day ? BigInt(dailySpent) : 0n;
    if (balance < amount || amount > BigInt(perTx) || spent + amount > BigInt(dailyLimit)) {
      throw new FlapDemoError(503, "The judge demo vault has insufficient funds or has reached its spending limit. Nothing was sent.");
    }

    const quote = await this.quoteFlapLaunchBuy({
      token: JUDGE_DEMO_TOKEN,
      amountIn: ethers.formatEther(amount),
      slippageBps: 300,
    });
    let nonce = BigInt("0x" + randomBytes(8).toString("hex"));
    while (await vault.usedNonces(nonce)) nonce = BigInt("0x" + randomBytes(8).toString("hex"));
    const deadline = Math.floor(Date.now() / 1000) + 300;
    const intent = {
      mode: "flap_launch_buy" as const,
      fastLaneEnabled: true,
      vaultAddress: JUDGE_DEMO_VAULT,
      nonce: nonce.toString(),
      target: FLAP_PORTAL,
      valueWei: amount.toString(),
      data: quote.calldata,
      deadline,
    };
    assertJudgeDemoIntent({ ...intent, chainId: 97 });
    const intentDigest = computeVaultIntentDigest({
      chainId: 97,
      vaultAddress: JUDGE_DEMO_VAULT,
      nonce,
      target: FLAP_PORTAL,
      valueWei: amount,
      data: quote.calldata,
      deadline: BigInt(deadline),
    });
    const signature = bytesToHex(ml_dsa65.sign(hexToBytes(intentDigest), hexToBytes(key.secretKeyHex)));
    if (!verifyMlDsa65Digest(intentDigest, key.publicKeyHex, signature)) {
      throw new FlapDemoError(503, "Judge demo signing failed. Nothing was sent.");
    }
    const relayer = new ethers.Wallet(relayerKey, this.provider);
    const executable = new ethers.Contract(JUDGE_DEMO_VAULT, VAULT_ABI, relayer);
    try {
      await executable.executeWithPQ.staticCall(nonce, FLAP_PORTAL, amount, quote.calldata, deadline, signature);
    } catch {
      throw new FlapDemoError(503, "The demo buy did not pass simulation. Nothing was sent. Please try again later.");
    }
    const now = Math.floor(Date.now() / 1000);
    for (const [d, exp] of judgeDemoIssued) if (exp < now - 3600) judgeDemoIssued.delete(d);
    judgeDemoIssued.set(intentDigest.toLowerCase(), deadline);
    return {
      chainId: 97,
      signedBy: "server-held demo owner key",
      amountIn: ethers.formatEther(amount),
      symbol: quote.symbol,
      expectedOut: quote.amountOut,
      payload: {
        ...intent,
        intentDigest,
        pqPublicKeyHex: key.publicKeyHex,
        pqSignatureHex: signature,
      },
    };
  }

  /** Status for the swap Judge demo. Reports why it is unavailable without exposing secrets. */
  async swapDemoStatus() {
    const relayer = relayerConfigured();
    const owner = loadJudgeDemoOwnerKey() !== null;
    let remaining = 0;
    try { remaining = getJudgeDemoLimiter().remaining(); } catch { remaining = 0; }
    const missing: string[] = [];
    if (!relayer) missing.push("FASTLANE_RELAYER_PRIVATE_KEY");
    if (!owner) missing.push("FASTLANE_FLAP_DEMO_OWNER_KEY");
    return {
      available: relayer && owner && remaining > 0,
      chainId: 97,
      amountIn: SWAP_DEMO_AMOUNT,
      tokenOut: "BUSD",
      vault: DEMO_SWAP_VAULT,
      remainingToday: remaining,
      dailyCap: JUDGE_DEMO_LIMITS.dailyCap,
      relayerConfigured: relayer,
      demoOwnerConfigured: owner,
      missingSecrets: missing,
      note: relayer && owner
        ? "Demo swap is enabled on BSC testnet."
        : "Demo swap is in dry-run mode because the server has no demo signing or relayer key. Nothing will be sent on-chain.",
    };
  }

  /** Signs a fixed 0.001 tBNB -> BUSD demo vault swap with the server-held demo owner key. */
  async prepareSwapDemo(body: unknown, ip: string, limiter: JudgeDemoLimiter = getJudgeDemoLimiter()) {
    assertJudgeDemoRequest(body);
    const chainHex = await this.provider.send("eth_chainId", []);
    if (Number(BigInt(chainHex)) !== 97) throw new FlapDemoError(403, "Demo swap is available only on BSC testnet (chain 97).");
    const key = loadJudgeDemoOwnerKey();
    const relayerKey = loadStagingTestnetRelayerKey();
    if (!key || !relayerKey) {
      throw new FlapDemoError(503, "Demo swap is not enabled on this server (dry-run mode). Nothing was sent.");
    }
    limiter.reserve(ip);
    const amount = ethers.parseEther(SWAP_DEMO_AMOUNT);
    const vaultReader = new ethers.Contract(DEMO_SWAP_VAULT, [
      "function usedNonces(uint256) view returns (bool)",
    ], this.provider);
    const balance = await this.provider.getBalance(DEMO_SWAP_VAULT);
    if (balance < amount) throw new FlapDemoError(503, "The demo vault has insufficient tBNB. Nothing was sent.");
    const quote = await this.getQuote({ tokenIn: "tBNB", tokenOut: "BUSD", amountIn: SWAP_DEMO_AMOUNT, slippageBps: 100 });
    let nonce = BigInt("0x" + randomBytes(8).toString("hex"));
    while (await vaultReader.usedNonces(nonce)) nonce = BigInt("0x" + randomBytes(8).toString("hex"));
    const deadline = Math.floor(Date.now() / 1000) + 300;
    const data = swapRouterIface.encodeFunctionData("swapExactETHForTokens", [
      BigInt(quote.amountOutMinWei),
      quote.path,
      DEMO_SWAP_VAULT,
      BigInt(deadline),
    ]) as Hex;
    const intentDigest = computeVaultIntentDigest({
      chainId: 97,
      vaultAddress: DEMO_SWAP_VAULT,
      nonce,
      target: PANCAKE_V2_ROUTER,
      valueWei: amount,
      data,
      deadline: BigInt(deadline),
    });
    const signature = bytesToHex(ml_dsa65.sign(hexToBytes(intentDigest), hexToBytes(key.secretKeyHex)));
    if (!verifyMlDsa65Digest(intentDigest, key.publicKeyHex, signature)) {
      throw new FlapDemoError(503, "Demo signing failed. Nothing was sent.");
    }
    const guard = await guardVaultExecution(this.provider, {
      vaultAddress: DEMO_SWAP_VAULT,
      target: PANCAKE_V2_ROUTER,
      valueWei: amount,
      data,
      nonce,
      deadline: BigInt(deadline),
      pqPublicKeyHex: key.publicKeyHex,
      pqSignatureHex: signature,
    }, relayerAddressOf(relayerKey));
    if (!guard.ok) throw new FlapDemoError(503, guard.error ?? "The demo swap did not pass simulation. Nothing was sent.");
    const now = Math.floor(Date.now() / 1000);
    for (const [d, exp] of judgeDemoIssued) if (exp < now - 3600) judgeDemoIssued.delete(d);
    swapDemoIssued.set(intentDigest.toLowerCase(), deadline);
    return {
      chainId: 97,
      signedBy: "server-held demo owner key",
      amountIn: SWAP_DEMO_AMOUNT,
      expectedOut: quote.amountOut,
      payload: {
        mode: "vault_swap" as const,
        fastLaneEnabled: true,
        vaultAddress: DEMO_SWAP_VAULT,
        nonce: nonce.toString(),
        target: PANCAKE_V2_ROUTER,
        valueWei: amount.toString(),
        data,
        deadline,
        intentDigest,
        pqPublicKeyHex: key.publicKeyHex,
        pqSignatureHex: signature,
      },
    };
  }

  /** Checks whether a /wallet owner key owns an allowlisted Fast Lane vault that allows PancakeSwap. */
  async inspectSwapVault(params: { publicKeys: unknown; vaultAddresses: unknown }) {
    const publicKeys = Array.isArray(params.publicKeys) ? params.publicKeys : [];
    const addresses = Array.isArray(params.vaultAddresses) ? params.vaultAddresses : [];
    if (publicKeys.length > 4 || addresses.length > 4 ||
        publicKeys.some((k) => typeof k !== "string" || !/^0x[0-9a-fA-F]{3904}$/.test(k)) ||
        addresses.some((a) => typeof a !== "string" || !ethers.isAddress(a))) {
      throw new FlapDemoError(400, "Invalid wallet key or vault address.");
    }
    const none = {
      matched: false as const,
      message: "No matching Fast Lane vault was found for your /wallet key. Enter the address of a Fast Lane vault owned by your /wallet key, or use the demo swap.",
    };
    if (publicKeys.length === 0) return none;
    const keys = new Set((publicKeys as string[]).map((k) => k.toLowerCase()));
    const unique = [...new Set((addresses as string[]).map((a) => ethers.getAddress(a)))];
    for (const address of unique) {
      if (!isRelayerVaultAllowed(address)) {
        return { matched: false as const, message: "This vault is not on the relayer allowlist. Nothing was sent." };
      }
      try {
        const vault = new ethers.Contract(address, VAULT_GUARD_ABI, this.provider);
        const owner = String(await vault.ownerPublicKey()).toLowerCase();
        if (!keys.has(owner)) continue;
        if (!Boolean(await vault.allowedTargets(PANCAKE_V2_ROUTER))) {
          return { matched: false as const, message: "This vault belongs to your wallet key, but it does not allow PancakeSwap. Nothing was sent." };
        }
        if (Boolean(await vault.frozen())) return { matched: false as const, message: "This vault is frozen. Nothing was sent." };
        const balance = await this.provider.getBalance(address);
        return { matched: true as const, vaultAddress: address, ownerPublicKeyHex: owner as Hex, balanceWei: balance.toString(), message: "Your wallet owns this Fast Lane vault." };
      } catch {
        // Not a Fast Lane vault.
      }
    }
    return none;
  }

  async submit(
    req: FastLaneSubmitRequest,
    meta: { decryptedViaHybridPq?: boolean; transportDecryptMs?: number | null } = {},
  ): Promise<FastLaneSubmitResponse> {
    const receiptId = randomUUID();
    const decryptedViaHybridPq = Boolean(meta.decryptedViaHybridPq);
    const transportDecryptMs = meta.transportDecryptMs ?? null;

    let intentDigest: Hex = req.intentDigest ?? sha256Hex(JSON.stringify(req));
    let pqVerifiedOffChain = false;

    if ((req.mode === "flap_launch_buy" || req.mode === "vault_swap") && req.vaultAddress && req.target && req.data && req.valueWei && req.nonce !== undefined && req.deadline) {
      let demoDigest: Hex | null = null;
      try {
        demoDigest = computeVaultIntentDigest({
          chainId: BSC_TESTNET_CHAIN_ID,
          vaultAddress: req.vaultAddress,
          nonce: BigInt(req.nonce),
          target: req.target,
          valueWei: BigInt(req.valueWei),
          data: req.data,
          deadline: BigInt(req.deadline),
        });
      } catch {
        // The selected mode reports malformed requests below.
      }
      if (demoDigest && swapDemoIssued.has(demoDigest.toLowerCase())) {
        if (!decryptedViaHybridPq || req.mode !== "vault_swap") {
          throw new FlapDemoError(400, "Demo swaps must be sent through the encrypted Fast Lane flow.");
        }
        const chainHex = await this.provider.send("eth_chainId", []);
        if (Number(BigInt(chainHex)) !== 97) throw new FlapDemoError(403, "Demo swap is available only on BSC testnet (chain 97).");
      }
      if (demoDigest && judgeDemoIssued.has(demoDigest.toLowerCase())) {
        if (!decryptedViaHybridPq || req.mode !== "flap_launch_buy") {
          throw new FlapDemoError(400, "Judge demo buys must be sent through the encrypted Flap buy flow.");
        }
        assertJudgeDemoIntent({ target: req.target, vaultAddress: req.vaultAddress, valueWei: req.valueWei, data: req.data });
        const chainHex = await this.provider.send("eth_chainId", []);
        if (Number(BigInt(chainHex)) !== 97) throw new FlapDemoError(403, "Judge demo is available only on BSC testnet (chain 97).");
      }
    }

    if (req.mode === "flap_launch_buy") {
      const reject = (error: string, digest: Hex = intentDigest): FastLaneSubmitResponse => {
        const receipt = this.signReceipt({
          domain: "PQA_DELIVERY_RECEIPT_V1",
          receiptId,
          timestampMs: Date.now(),
          chainId: BSC_TESTNET_CHAIN_ID,
          intentDigest: digest,
          mode: "flap_launch_buy",
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          acceptedBuilders: [],
          bundleHashes: [],
          publicMempoolExposed: false,
          decryptedViaHybridPq,
        });
        return {
          ok: false,
          receiptId,
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          bscscanUrl: null,
          pqVerifiedOffChain: false,
          decryptedViaHybridPq,
          transportDecryptMs,
          builders: [],
          testnetNotice: FASTLANE_TESTNET_NOTICE,
          receipt,
          error,
        };
      };

      if (
        !req.vaultAddress ||
        req.nonce === undefined ||
        !req.target ||
        !req.valueWei ||
        !req.data ||
        !req.deadline ||
        !req.pqPublicKeyHex ||
        !req.pqSignatureHex
      ) {
        return reject("Missing required Flap launch buy fields.");
      }

      let flapCall;
      try {
        flapCall = assertFlapLaunchBuyCall({
          target: req.target,
          valueWei: BigInt(req.valueWei),
          data: req.data,
        });
      } catch (err) {
        return reject(err instanceof Error ? err.message : "Invalid Flap launch buy");
      }

      intentDigest = computeVaultIntentDigest({
        chainId: BSC_TESTNET_CHAIN_ID,
        vaultAddress: req.vaultAddress,
        nonce: BigInt(req.nonce),
        target: req.target,
        valueWei: BigInt(req.valueWei),
        data: req.data,
        deadline: BigInt(req.deadline),
      });

      pqVerifiedOffChain = verifyMlDsa65Digest(intentDigest, req.pqPublicKeyHex, req.pqSignatureHex);
      if (!pqVerifiedOffChain) {
        return reject("Invalid ML-DSA-65 signature for vault intent digest.", intentDigest);
      }

      const vaultReader = new ethers.Contract(
        ethers.getAddress(req.vaultAddress),
        ["function allowedTargets(address) view returns (bool)", "function ownerPublicKey() view returns (bytes)"],
        this.provider,
      );
      try {
        const allowed = Boolean(await vaultReader.allowedTargets(FLAP_PORTAL));
        if (!allowed) return reject("Vault does not allow the Flap Portal.", intentDigest);
        const ownerPk = String(await vaultReader.ownerPublicKey()).toLowerCase();
        if (ownerPk !== req.pqPublicKeyHex.toLowerCase()) {
          return reject("ML-DSA-65 public key is not the vault owner.", intentDigest);
        }
      } catch (err) {
        return reject(err instanceof Error ? err.message : "Could not read vault", intentDigest);
      }

      const builders = simulateBuilderFanoutDryRun(intentDigest);
      const relayerKey = loadStagingTestnetRelayerKey();
      let txHash: Hex | null = null;
      let status: "submitted" | "dry_run_verified" = "dry_run_verified";
      let routeUsed: "public_mempool_fallback" | "dry_run_builders" = "dry_run_builders";
      let publicMempoolExposed = false;

      let flapGuard: VaultGuardResult;
      try {
        flapGuard = await guardVaultExecution(
          this.provider,
          {
            vaultAddress: req.vaultAddress,
            target: req.target,
            valueWei: BigInt(req.valueWei),
            data: req.data,
            nonce: BigInt(req.nonce),
            deadline: BigInt(req.deadline),
            pqPublicKeyHex: req.pqPublicKeyHex,
            pqSignatureHex: req.pqSignatureHex,
          },
          relayerAddressOf(relayerKey),
        );
      } catch {
        flapGuard = { ok: false, error: "Invalid nonce, value or deadline." };
      }
      if (!flapGuard.ok) return reject(flapGuard.error ?? "Vault check failed.", intentDigest);
      const flapGasLimit = ((flapGuard.gasEstimate ?? 1_500_000n) * 13n) / 10n;

      if (relayerKey) {
        const send = async () => {
          const signer = new ethers.Wallet(relayerKey, this.provider);
          const vault = new ethers.Contract(ethers.getAddress(req.vaultAddress!), VAULT_ABI, signer);
          const tx = await vault.executeWithPQ(
            BigInt(req.nonce!),
            ethers.getAddress(req.target!),
            BigInt(req.valueWei!),
            req.data,
            BigInt(req.deadline!),
            req.pqSignatureHex,
            { gasLimit: flapGasLimit },
          );
          const mined = await tx.wait();
          return { hash: tx.hash as Hex, success: Boolean(mined && mined.status === 1) };
        };
        const previous = flapRelayQueue;
        let release!: () => void;
        flapRelayQueue = new Promise<void>((resolve) => { release = resolve; });
        let sent: { hash: Hex; success: boolean };
        try {
          await previous;
          sent = await send();
        } catch {
          return reject("The Flap buy could not be completed on BSC testnet. No successful purchase was confirmed.", intentDigest);
        } finally {
          release();
        }
        if (!sent.success) {
          return reject("Flap launch buy reverted on chain.", intentDigest);
        }
        txHash = sent.hash;
        status = "submitted";
        routeUsed = "public_mempool_fallback";
        publicMempoolExposed = true;
      }

      const receipt = this.signReceipt({
        domain: "PQA_DELIVERY_RECEIPT_V1",
        receiptId,
        timestampMs: Date.now(),
        chainId: BSC_TESTNET_CHAIN_ID,
        intentDigest,
        mode: "flap_launch_buy",
        status,
        routeUsed,
        txHash,
        acceptedBuilders: builders.map((b) => b.builder),
        bundleHashes: builders.map((b) => b.bundleHash),
        publicMempoolExposed,
        decryptedViaHybridPq,
      });

      return {
        ok: true,
        receiptId,
        status,
        routeUsed,
        txHash,
        bscscanUrl: txHash ? "https://testnet.bscscan.com/tx/" + txHash : null,
        pqVerifiedOffChain: true,
        decryptedViaHybridPq,
        transportDecryptMs,
        builders,
        testnetNotice: FASTLANE_TESTNET_NOTICE,
        receipt,
        flapToken: flapCall.outputToken,
      };
    }

    const rejectVault = (error: string, digest: Hex = intentDigest): FastLaneSubmitResponse => {
      const receipt = this.signReceipt({
        domain: "PQA_DELIVERY_RECEIPT_V1",
        receiptId,
        timestampMs: Date.now(),
        chainId: BSC_TESTNET_CHAIN_ID,
        intentDigest: digest,
        mode: "vault_swap",
        status: "rejected",
        routeUsed: "rejected",
        txHash: null,
        acceptedBuilders: [],
        bundleHashes: [],
        publicMempoolExposed: false,
        decryptedViaHybridPq,
      });
      return {
        ok: false,
        receiptId,
        status: "rejected",
        routeUsed: "rejected",
        txHash: null,
        bscscanUrl: null,
        pqVerifiedOffChain: false,
        decryptedViaHybridPq,
        transportDecryptMs,
        builders: [],
        testnetNotice: FASTLANE_TESTNET_NOTICE,
        receipt,
        error,
      };
    };

    if (req.mode === "vault_swap") {
      if (
        !req.vaultAddress ||
        req.nonce === undefined ||
        !req.target ||
        !req.valueWei ||
        !req.data ||
        !req.deadline ||
        !req.pqPublicKeyHex ||
        !req.pqSignatureHex
      ) {
        const receipt = this.signReceipt({
          domain: "PQA_DELIVERY_RECEIPT_V1",
          receiptId,
          timestampMs: Date.now(),
          chainId: BSC_TESTNET_CHAIN_ID,
          intentDigest,
          mode: "vault_swap",
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          acceptedBuilders: [],
          bundleHashes: [],
          publicMempoolExposed: false,
          decryptedViaHybridPq,
        });
        return {
          ok: false,
          receiptId,
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          bscscanUrl: null,
          pqVerifiedOffChain: false,
          decryptedViaHybridPq,
          transportDecryptMs,
          builders: [],
          testnetNotice: FASTLANE_TESTNET_NOTICE,
          receipt,
          error: "Missing required PQ vault swap fields.",
        };
      }

      intentDigest = computeVaultIntentDigest({
        chainId: BSC_TESTNET_CHAIN_ID,
        vaultAddress: req.vaultAddress,
        nonce: BigInt(req.nonce),
        target: req.target,
        valueWei: BigInt(req.valueWei),
        data: req.data,
        deadline: BigInt(req.deadline),
      });

      pqVerifiedOffChain = verifyMlDsa65Digest(
        intentDigest,
        req.pqPublicKeyHex,
        req.pqSignatureHex,
      );

      if (!pqVerifiedOffChain) {
        const receipt = this.signReceipt({
          domain: "PQA_DELIVERY_RECEIPT_V1",
          receiptId,
          timestampMs: Date.now(),
          chainId: BSC_TESTNET_CHAIN_ID,
          intentDigest,
          mode: "vault_swap",
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          acceptedBuilders: [],
          bundleHashes: [],
          publicMempoolExposed: false,
          decryptedViaHybridPq,
        });
        return {
          ok: false,
          receiptId,
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          bscscanUrl: null,
          pqVerifiedOffChain: false,
          decryptedViaHybridPq,
          transportDecryptMs,
          builders: [],
          testnetNotice: FASTLANE_TESTNET_NOTICE,
          receipt,
          error: "Invalid ML-DSA-65 signature for vault intent digest.",
        };
      }

      const builders = simulateBuilderFanoutDryRun(intentDigest);
      const relayerKey = loadStagingTestnetRelayerKey();
      let txHash: Hex | null = null;
      let status: "submitted" | "dry_run_verified" = "dry_run_verified";
      let routeUsed: "public_mempool_fallback" | "dry_run_builders" = "dry_run_builders";
      let publicMempoolExposed = false;

      let vaultNonce: bigint;
      let vaultValue: bigint;
      let vaultDeadline: bigint;
      try {
        vaultNonce = BigInt(req.nonce);
        vaultValue = BigInt(req.valueWei);
        vaultDeadline = BigInt(req.deadline);
      } catch {
        return rejectVault("Invalid nonce, value or deadline.", intentDigest);
      }
      const guard = await guardVaultExecution(
        this.provider,
        {
          vaultAddress: req.vaultAddress,
          target: req.target,
          valueWei: vaultValue,
          data: req.data,
          nonce: vaultNonce,
          deadline: vaultDeadline,
          pqPublicKeyHex: req.pqPublicKeyHex,
          pqSignatureHex: req.pqSignatureHex,
        },
        relayerAddressOf(relayerKey),
      );
      if (!guard.ok) return rejectVault(guard.error ?? "Vault check failed.", intentDigest);

      if (relayerKey) {
        try {
          const signer = new ethers.Wallet(relayerKey, this.provider);
          const vault = new ethers.Contract(ethers.getAddress(req.vaultAddress), VAULT_ABI, signer);
          const gasLimit = ((guard.gasEstimate ?? 1_000_000n) * 13n) / 10n;
          const tx = await vault.executeWithPQ(
            vaultNonce,
            ethers.getAddress(req.target),
            vaultValue,
            req.data,
            vaultDeadline,
            req.pqSignatureHex,
            { gasLimit },
          );
          const mined = await tx.wait();
          txHash = tx.hash as Hex;
          if (!mined || mined.status !== 1) {
            const rejected = rejectVault("The vault swap reverted on BSC testnet.", intentDigest);
            return { ...rejected, txHash, bscscanUrl: "https://testnet.bscscan.com/tx/" + txHash };
          }
        } catch {
          return rejectVault("The vault swap could not be submitted on BSC testnet.", intentDigest);
        }
        status = "submitted";
        routeUsed = "public_mempool_fallback";
        publicMempoolExposed = true;
      }

      const receipt = this.signReceipt({
        domain: "PQA_DELIVERY_RECEIPT_V1",
        receiptId,
        timestampMs: Date.now(),
        chainId: BSC_TESTNET_CHAIN_ID,
        intentDigest,
        mode: "vault_swap",
        status,
        routeUsed,
        txHash,
        acceptedBuilders: builders.map((b) => b.builder),
        bundleHashes: builders.map((b) => b.bundleHash),
        publicMempoolExposed,
        decryptedViaHybridPq,
      });

      return {
        ok: true,
        receiptId,
        status,
        routeUsed,
        txHash,
        bscscanUrl: txHash ? `https://testnet.bscscan.com/tx/${txHash}` : null,
        pqVerifiedOffChain: true,
        decryptedViaHybridPq,
        transportDecryptMs,
        builders,
        testnetNotice: FASTLANE_TESTNET_NOTICE,
        receipt,
      };
    }

    if (req.mode === "raw_tx") {
      if (!req.rawTxHex || !/^0x[0-9a-fA-F]{16,}$/.test(req.rawTxHex)) {
        const receipt = this.signReceipt({
          domain: "PQA_DELIVERY_RECEIPT_V1",
          receiptId,
          timestampMs: Date.now(),
          chainId: BSC_TESTNET_CHAIN_ID,
          intentDigest,
          mode: "raw_tx",
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          acceptedBuilders: [],
          bundleHashes: [],
          publicMempoolExposed: false,
          decryptedViaHybridPq,
        });
        return {
          ok: false,
          receiptId,
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          bscscanUrl: null,
          pqVerifiedOffChain: false,
          decryptedViaHybridPq,
          transportDecryptMs,
          builders: [],
          testnetNotice: FASTLANE_TESTNET_NOTICE,
          receipt,
          error: "Invalid rawTxHex.",
        };
      }

      intentDigest = sha256Hex(req.rawTxHex);
      const rawCheck = await checkRawSwapTransaction(this.provider, req.rawTxHex);
      if (!rawCheck.ok) {
        const receipt = this.signReceipt({
          domain: "PQA_DELIVERY_RECEIPT_V1",
          receiptId,
          timestampMs: Date.now(),
          chainId: BSC_TESTNET_CHAIN_ID,
          intentDigest,
          mode: "raw_tx",
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          acceptedBuilders: [],
          bundleHashes: [],
          publicMempoolExposed: false,
          decryptedViaHybridPq,
        });
        return {
          ok: false,
          receiptId,
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          bscscanUrl: null,
          pqVerifiedOffChain: false,
          decryptedViaHybridPq,
          transportDecryptMs,
          builders: [],
          testnetNotice: FASTLANE_TESTNET_NOTICE,
          receipt,
          error: rawCheck.error ?? "Transaction not relayed.",
        };
      }
      if (req.pqPublicKeyHex && req.pqSignatureHex) {
        pqVerifiedOffChain = verifyMlDsa65Digest(intentDigest, req.pqPublicKeyHex, req.pqSignatureHex);
      }
      const builders = simulateBuilderFanoutDryRun(intentDigest);
      const txHash = (await this.provider.send("eth_sendRawTransaction", [req.rawTxHex])) as Hex;
      const receipt = this.signReceipt({
        domain: "PQA_DELIVERY_RECEIPT_V1",
        receiptId,
        timestampMs: Date.now(),
        chainId: BSC_TESTNET_CHAIN_ID,
        intentDigest,
        mode: "raw_tx",
        status: "submitted",
        routeUsed: "public_mempool_fallback",
        txHash,
        acceptedBuilders: builders.map((b) => b.builder),
        bundleHashes: builders.map((b) => b.bundleHash),
        publicMempoolExposed: true,
        decryptedViaHybridPq,
      });

      return {
        ok: true,
        receiptId,
        status: "submitted",
        routeUsed: "public_mempool_fallback",
        txHash,
        bscscanUrl: `https://testnet.bscscan.com/tx/${txHash}`,
        pqVerifiedOffChain,
        decryptedViaHybridPq,
        transportDecryptMs,
        builders,
        testnetNotice: FASTLANE_TESTNET_NOTICE,
        receipt,
      };
    }

    if (req.intentDigest && req.pqPublicKeyHex && req.pqSignatureHex) {
      pqVerifiedOffChain = verifyMlDsa65Digest(
        req.intentDigest,
        req.pqPublicKeyHex,
        req.pqSignatureHex,
      );
      if (!pqVerifiedOffChain) {
        const receipt = this.signReceipt({
          domain: "PQA_DELIVERY_RECEIPT_V1",
          receiptId,
          timestampMs: Date.now(),
          chainId: BSC_TESTNET_CHAIN_ID,
          intentDigest: req.intentDigest,
          mode: "intent_preview",
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          acceptedBuilders: [],
          bundleHashes: [],
          publicMempoolExposed: false,
          decryptedViaHybridPq,
        });
        return {
          ok: false,
          receiptId,
          status: "rejected",
          routeUsed: "rejected",
          txHash: null,
          bscscanUrl: null,
          pqVerifiedOffChain: false,
          decryptedViaHybridPq,
          transportDecryptMs,
          builders: [],
          testnetNotice: FASTLANE_TESTNET_NOTICE,
          receipt,
          error: "Invalid ML-DSA-65 signature.",
        };
      }
    }

    const builders = simulateBuilderFanoutDryRun(intentDigest);
    const receipt = this.signReceipt({
      domain: "PQA_DELIVERY_RECEIPT_V1",
      receiptId,
      timestampMs: Date.now(),
      chainId: BSC_TESTNET_CHAIN_ID,
      intentDigest,
      mode: "intent_preview",
      status: "dry_run_verified",
      routeUsed: "dry_run_builders",
      txHash: null,
      acceptedBuilders: builders.map((b) => b.builder),
      bundleHashes: builders.map((b) => b.bundleHash),
      publicMempoolExposed: false,
      decryptedViaHybridPq,
    });

    return {
      ok: true,
      receiptId,
      status: "dry_run_verified",
      routeUsed: "dry_run_builders",
      txHash: null,
      bscscanUrl: null,
      pqVerifiedOffChain,
      decryptedViaHybridPq,
      transportDecryptMs,
      builders,
      testnetNotice: FASTLANE_TESTNET_NOTICE,
      receipt,
    };
  }

  async submitEncrypted(packet: HybridEncryptedPacket): Promise<FastLaneSubmitResponse> {
    const t0 = performance.now();
    const decrypted = decryptFromClientHybrid<FastLaneSubmitRequest>(packet, this.kemKeys);
    const decryptMs = Number((performance.now() - t0).toFixed(2));
    return this.submit(decrypted, { decryptedViaHybridPq: true, transportDecryptMs: decryptMs });
  }

  async handleRpcProxy(body: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: unknown[];
  }): Promise<{ jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } }> {
    const id = body.id ?? null;
    const method = typeof body.method === "string" ? body.method : "";
    const params = Array.isArray(body.params) ? body.params : [];

    if (method === "eth_sendRawTransaction") {
      const rawTx = params[0];
      if (typeof rawTx !== "string" || !rawTx.startsWith("0x")) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid raw transaction hex" } };
      }
      try {
        const res = await this.submit({ mode: "raw_tx", rawTxHex: rawTx as Hex, fastLaneEnabled: true });
        if (!res.ok || !res.txHash) {
          return { jsonrpc: "2.0", id, error: { code: -32000, message: res.error || "Fast Lane submission failed" } };
        }
        return { jsonrpc: "2.0", id, result: res.txHash };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32000, message: err instanceof Error ? err.message : "RPC broadcast failed" },
        };
      }
    }

    if (!ALLOWED_RPC_READ_METHODS.has(method)) {
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not supported on PQ Protect RPC: ${method}` } };
    }

    const upstream = await fetch(this.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    const json = (await upstream.json()) as {
      jsonrpc: "2.0";
      id: string | number | null;
      result?: unknown;
      error?: { code: number; message: string };
    };
    return { jsonrpc: "2.0", id, ...(json.error ? { error: json.error } : { result: json.result }) };
  }
}

export const fastLaneService = new FastLaneService();


/** Official Flap Pool Launch / Direct Launch Portal, same address on BSC testnet. */
export const FLAP_PORTAL = "0x000042108465206185A077Edc3F3fd2b49060000";

/**
 * Demo PQFastLaneVault deployed for Flap launch buys.
 * The existing swap vault 0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F only allowlists
 * PancakeSwap targets and has no owner function to add the Flap Portal.
 * Filled after deployment.
 */
export const FLAP_DEMO_VAULT = process.env.FASTLANE_FLAP_VAULT || "0x4273bE6a3a7D81355fd68588E8D2C6d17393FDb3";

export const FLAP_SWAP_SELECTOR = "0xef7ec2e7";
export const FLAP_QUOTE_SELECTOR = "0xfc847c2b";

export const FLAP_PORTAL_ABI = [
  "function quoteExactInput((address inputToken, address outputToken, uint256 inputAmount) params) returns (uint256 outputAmount)",
  "function swapExactInput((address inputToken, address outputToken, uint256 inputAmount, uint256 minOutputAmount, bytes permitData) params) payable returns (uint256 outputAmount)",
] as const;

const portalIface = new ethers.Interface(FLAP_PORTAL_ABI);

export interface FlapBuyCall {
  readonly inputToken: string;
  readonly outputToken: string;
  readonly inputAmount: bigint;
  readonly minOutputAmount: bigint;
  readonly permitData: string;
}

export function encodeFlapBuy(params: {
  token: string;
  inputAmountWei: bigint;
  minOutputAmountWei: bigint;
}): Hex {
  return portalIface.encodeFunctionData("swapExactInput", [
    {
      inputToken: ethers.ZeroAddress,
      outputToken: ethers.getAddress(params.token),
      inputAmount: params.inputAmountWei,
      minOutputAmount: params.minOutputAmountWei,
      permitData: "0x",
    },
  ]) as Hex;
}

export function decodeFlapBuy(data: string): FlapBuyCall {
  if (typeof data !== "string" || !data.toLowerCase().startsWith(FLAP_SWAP_SELECTOR)) {
    throw new Error("NOT_FLAP_SWAP_EXACT_INPUT");
  }
  let parsed;
  try {
    parsed = portalIface.decodeFunctionData("swapExactInput", data);
  } catch {
    throw new Error("NOT_FLAP_SWAP_EXACT_INPUT");
  }
  const p = parsed[0];
  return {
    inputToken: ethers.getAddress(p.inputToken),
    outputToken: ethers.getAddress(p.outputToken),
    inputAmount: BigInt(p.inputAmount),
    minOutputAmount: BigInt(p.minOutputAmount),
    permitData: String(p.permitData),
  };
}

/** A Flap launch buy spends native tBNB and names the launched token as output. */
export function assertFlapLaunchBuyCall(params: {
  target: string;
  valueWei: bigint;
  data: string;
}): FlapBuyCall {
  if (ethers.getAddress(params.target) !== ethers.getAddress(FLAP_PORTAL)) {
    throw new Error("TARGET_NOT_FLAP_PORTAL");
  }
  const call = decodeFlapBuy(params.data);
  if (call.inputToken !== ethers.ZeroAddress) throw new Error("FLAP_BUY_MUST_SPEND_NATIVE_TBNB");
  if (call.outputToken === ethers.ZeroAddress) throw new Error("FLAP_BUY_MISSING_TOKEN");
  if (call.inputAmount <= 0n) throw new Error("INVALID_AMOUNT");
  if (call.inputAmount !== params.valueWei) throw new Error("FLAP_BUY_VALUE_MISMATCH");
  if (call.permitData !== "0x") throw new Error("FLAP_BUY_UNEXPECTED_PERMIT");
  return call;
}

export function computeFlapMinOut(quotedOut: bigint, slippageBps: number): bigint {
  const bps = Number.isFinite(slippageBps) ? Math.max(10, Math.min(5000, Math.floor(slippageBps))) : 100;
  return (quotedOut * BigInt(10_000 - bps)) / 10_000n;
}

const judgeDemoIssued = new Map<string, number>();
const swapDemoIssued = new Map<string, number>();
export const SWAP_DEMO_AMOUNT = "0.001";
const swapRouterIface = new ethers.Interface([
  "function swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline) payable returns (uint[] amounts)",
]);
let flapRelayQueue: Promise<void> = Promise.resolve();

// ---- Judge demo for Flap launch buys ----
export const JUDGE_DEMO_VAULT = "0x4273bE6a3a7D81355fd68588E8D2C6d17393FDb3";
export const JUDGE_DEMO_TOKEN = "0xA85Ff926c152383C344e5eD0Cf6b961da4437777";
export const JUDGE_DEMO_LIMITS = {
  perIpCooldownMs: 60_000,
  perIpDaily: 5,
  globalPerMinute: 6,
  dailyCap: 35,
  globalCooldownMs: 2_000,
} as const;

export class FlapDemoError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "FlapDemoError";
  }
}

export function judgeDemoAmountWei(): bigint {
  const raw = process.env.FASTLANE_FLAP_DEMO_AMOUNT || "0.0005";
  let amount: bigint;
  try {
    if (!/^0\.\d{1,18}$/.test(raw)) throw new Error("invalid");
    amount = ethers.parseEther(raw);
  } catch {
    throw new FlapDemoError(503, "Judge demo amount is not configured correctly.");
  }
  if (amount < ethers.parseEther("0.0001") || amount > ethers.parseEther("0.001")) {
    throw new FlapDemoError(503, "Judge demo amount must be between 0.0001 and 0.001 tBNB.");
  }
  return amount;
}

export function assertJudgeDemoRequest(body: unknown): void {
  if (body === undefined) return;
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body as object).length > 0) {
    throw new FlapDemoError(400, "Judge demo uses a fixed amount, token, vault and Flap Portal. Do not send custom transaction fields.");
  }
}

export function assertJudgeDemoIntent(intent: {
  target: string;
  vaultAddress: string;
  valueWei: string;
  data: string;
  chainId?: number;
}): void {
  try {
    if (intent.chainId !== undefined && intent.chainId !== 97) throw new Error("not testnet");
    if (ethers.getAddress(intent.vaultAddress) !== ethers.getAddress(JUDGE_DEMO_VAULT)) throw new Error("vault");
    const amount = judgeDemoAmountWei();
    const call = assertFlapLaunchBuyCall({
      target: intent.target,
      valueWei: BigInt(intent.valueWei),
      data: intent.data,
    });
    if (call.inputAmount !== amount) throw new Error("amount");
    if (call.outputToken !== ethers.getAddress(JUDGE_DEMO_TOKEN)) throw new Error("token");
    if (call.minOutputAmount <= 0n) throw new Error("minimum");
  } catch (err) {
    if (err instanceof FlapDemoError) throw err;
    throw new FlapDemoError(400, "Judge demo intent does not match the fixed testnet Flap Portal buy.");
  }
}

function normalizeJudgeHex(value: unknown): Hex | null {
  if (typeof value !== "string") return null;
  const v = value.startsWith("0x") ? value : "0x" + value;
  return /^0x[0-9a-fA-F]+$/.test(v) ? (v as Hex) : null;
}

export function loadJudgeDemoOwnerKey(): { publicKeyHex: Hex; secretKeyHex: Hex } | null {
  try {
    let raw = process.env.FASTLANE_FLAP_DEMO_OWNER_KEY;
    let parsed: unknown;
    if (!raw) {
      const keyPath = process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE;
      if (!keyPath || !existsSync(keyPath)) return null;
      if ((statSync(keyPath).mode & 0o077) !== 0) return null;
      raw = readFileSync(keyPath, "utf8");
    }
    try { parsed = JSON.parse(raw); } catch { return null; }
    if (!parsed || typeof parsed !== "object") return null;
    const root = parsed as Record<string, any>;
    const key = root.owner && typeof root.owner === "object" ? root.owner : root;
    const publicKeyHex = normalizeJudgeHex(key.publicKeyHex);
    const secretKeyHex = normalizeJudgeHex(key.secretKeyHex);
    if (!publicKeyHex || !secretKeyHex) return null;
    if (hexToBytes(publicKeyHex).length !== 1952 || hexToBytes(secretKeyHex).length !== 4032) return null;
    return { publicKeyHex, secretKeyHex };
  } catch {
    return null;
  }
}

interface JudgeDemoState {
  day: string;
  dailyCount: number;
  ipDaily: Record<string, number>;
  ipLast: Record<string, number>;
  recent: number[];
}

export class JudgeDemoLimiter {
  private memory: JudgeDemoState = { day: "", dailyCount: 0, ipDaily: {}, ipLast: {}, recent: [] };
  private readonly stateFile: () => string | null;
  constructor(stateFile: () => string | null = () => null) {
    this.stateFile = stateFile;
  }

  private read(now: number): JudgeDemoState {
    let state = this.memory;
    const path = this.stateFile();
    if (path && existsSync(path)) {
      try {
        state = JSON.parse(readFileSync(path, "utf8")) as JudgeDemoState;
        if (typeof state.day !== "string" || !Number.isInteger(state.dailyCount) || !state.ipDaily || !state.ipLast || !Array.isArray(state.recent)) {
          throw new Error("invalid");
        }
      } catch {
        throw new FlapDemoError(503, "Judge demo is temporarily unavailable because its usage limits could not be read.");
      }
    }
    const day = new Date(now).toISOString().slice(0, 10);
    const copy: JudgeDemoState = JSON.parse(JSON.stringify(state));
    if (copy.day !== day) {
      copy.day = day;
      copy.dailyCount = 0;
      copy.ipDaily = {};
    }
    copy.recent = copy.recent.filter((t) => now - t < 60_000);
    for (const [ip, t] of Object.entries(copy.ipLast)) {
      if (now - t >= JUDGE_DEMO_LIMITS.perIpCooldownMs) delete copy.ipLast[ip];
    }
    return copy;
  }

  private save(state: JudgeDemoState): void {
    const path = this.stateFile();
    if (path) {
      try {
        const tmp = path + "." + randomUUID() + ".tmp";
        writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
        renameSync(tmp, path);
      } catch {
        throw new FlapDemoError(503, "Judge demo is temporarily unavailable because its usage limits could not be saved.");
      }
    }
    this.memory = state;
  }

  remaining(now = Date.now()): number {
    return Math.max(0, JUDGE_DEMO_LIMITS.dailyCap - this.read(now).dailyCount);
  }

  // Synchronous reservation, made before signing, so concurrent requests cannot exceed the limits.
  reserve(ip: string, now = Date.now()): void {
    const state = this.read(now);
    const id = createHash("sha256").update(state.day + ":" + ip).digest("hex");
    const L = JUDGE_DEMO_LIMITS;
    if (state.dailyCount >= L.dailyCap) {
      throw new FlapDemoError(429, "Today's judge demo limit has been reached. Try again tomorrow (UTC).");
    }
    const last = state.ipLast[id];
    if (last !== undefined && now - last < L.perIpCooldownMs) {
      throw new FlapDemoError(429, "Please wait a minute before starting another judge demo.");
    }
    if ((state.ipDaily[id] ?? 0) >= L.perIpDaily) {
      throw new FlapDemoError(429, "You have reached today's judge demo limit for your connection. Try again tomorrow (UTC).");
    }
    if (state.recent.length >= L.globalPerMinute ||
        (state.recent.length > 0 && now - state.recent[state.recent.length - 1] < L.globalCooldownMs)) {
      throw new FlapDemoError(429, "Judge demo is busy. Please try again in a few seconds.");
    }
    state.dailyCount += 1;
    state.ipDaily[id] = (state.ipDaily[id] ?? 0) + 1;
    state.ipLast[id] = now;
    state.recent.push(now);
    this.save(state);
  }
}

let defaultJudgeLimiter: JudgeDemoLimiter | null = null;
export function getJudgeDemoLimiter(): JudgeDemoLimiter {
  if (!defaultJudgeLimiter) {
    defaultJudgeLimiter = new JudgeDemoLimiter(() => {
      const configured = process.env.FASTLANE_FLAP_DEMO_STATE_FILE;
      if (configured) return configured;
      const keyPath = process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE;
      if (keyPath) return join(dirname(keyPath), "flap-demo-limits.json");
      return join(tmpdir(), "pqa-fastlane-flap-demo-limits.json");
    });
  }
  return defaultJudgeLimiter;
}

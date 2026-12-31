import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { x25519 } from '@noble/curves/ed25519.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import {
  BSC_TESTNET_CHAIN_ID,
  DEMO_SWAP_VAULT,
  PANCAKE_V2_ROUTER,
  WBNB_TESTNET,
  buildMetaMaskProtectRpcParams,
  buildQuoteQuery,
  bytesToHex,
  computeReceiptDigest,
  computeVaultIntentDigest,
  encodeSwapExactEthForTokens,
  encryptForRelayerHybrid,
  formatTokenAmount,
  generateClientMlDsa65KeyPair,
  hexToBytes,
  shortHex,
  signDigestMlDsa65,
  verifyReceiptSignatureMlDsa65,
  type SignedFastLaneReceipt,
} from './fastlane.ts';

describe('PQ Fast Lane client library', () => {
  it('encrypts intents with hybrid X25519 + ML-KEM-768 + AES-256-GCM', async () => {
    const xPriv = x25519.utils.randomSecretKey();
    const xPub = x25519.getPublicKey(xPriv);
    const kemSeed = new Uint8Array(64);
    crypto.getRandomValues(kemSeed);
    const kem = ml_kem768.keygen(kemSeed);

    const packet = await encryptForRelayerHybrid(
      { mode: 'intent_preview', amountIn: '0.001' },
      {
        suite: 'X25519+ML-KEM-768+AES-256-GCM',
        x25519PublicKeyHex: bytesToHex(xPub),
        mlKem768PublicKeyHex: bytesToHex(kem.publicKey),
      },
    );

    assert.equal(packet.suite, 'X25519+ML-KEM-768+AES-256-GCM');
    assert.equal(hexToBytes(packet.ephemeralX25519PublicKeyHex).length, 32);
    assert.equal(hexToBytes(packet.mlKem768CiphertextHex).length, 1088);
    assert.equal(hexToBytes(packet.ivHex).length, 12);
    assert.equal(hexToBytes(packet.authTagHex).length, 16);
    assert.ok(hexToBytes(packet.ciphertextHex).length > 10);
  });

  it('verifies ML-DSA-65 signed delivery receipts and rejects tampered payloads', () => {
    const kp = generateClientMlDsa65KeyPair();
    const payload = {
      domain: 'PQA_DELIVERY_RECEIPT_V1' as const,
      receiptId: 'rcpt-123',
      timestampMs: 1_767_200_000_000,
      chainId: BSC_TESTNET_CHAIN_ID,
      intentDigest: ('0x' + '11'.repeat(32)) as `0x${string}`,
      mode: 'vault_swap' as const,
      status: 'submitted' as const,
      routeUsed: 'public_mempool_fallback' as const,
      txHash: ('0x' + '22'.repeat(32)) as `0x${string}`,
      acceptedBuilders: ['48club', 'blockrazor'],
      bundleHashes: [('0x' + '33'.repeat(32)) as `0x${string}`],
      publicMempoolExposed: true,
      decryptedViaHybridPq: true,
    };
    const receiptDigest = computeReceiptDigest(payload);
    const signatureHex = signDigestMlDsa65(receiptDigest, kp.secretKey);
    const receipt: SignedFastLaneReceipt = {
      payload,
      algorithm: 'ML-DSA-65',
      precompileAddress: '0x0000000000000000000000000000000000000071',
      receiptDigest,
      relayerPublicKeyHex: kp.publicKeyHex,
      signatureHex,
    };

    assert.equal(verifyReceiptSignatureMlDsa65(receipt), true);

    const tampered: SignedFastLaneReceipt = {
      ...receipt,
      payload: { ...payload, receiptId: 'rcpt-tampered' },
    };
    assert.equal(verifyReceiptSignatureMlDsa65(tampered), false);
  });

  it('builds MetaMask wallet_addEthereumChain params and vault swap calldata', () => {
    const params = buildMetaMaskProtectRpcParams('https://staging.pqagents.fun/');
    assert.equal(params.chainId, '0x61');
    assert.deepEqual(params.rpcUrls, ['https://staging.pqagents.fun/api/fastlane/rpc']);

    const data = encodeSwapExactEthForTokens({
      amountOutMinWei: '1000',
      path: [WBNB_TESTNET, '0xeD24FC36d5Ee211Ea25A80239Fb8C4Cfd80f12Ee'],
      recipient: DEMO_SWAP_VAULT,
      deadline: 1_900_000_000,
    });
    assert.ok(data.startsWith('0x7ff36ab5'));

    const digest = computeVaultIntentDigest({
      chainId: BSC_TESTNET_CHAIN_ID,
      vaultAddress: DEMO_SWAP_VAULT,
      nonce: 1n,
      target: PANCAKE_V2_ROUTER,
      valueWei: 1_000_000_000_000_000n,
      data,
      deadline: 1_900_000_000n,
    });
    assert.equal(digest.length, 66);
    assert.equal(formatTokenAmount('9.0754251056', 4), '9.0754');
    assert.equal(shortHex('0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F'), '0x1f45FD…8F407F');
  });
  it('requests retail quotes with the selected fee payment option', () => {
    const base = { tokenIn: 'tBNB', tokenOut: 'BUSD', amountIn: '0.001', slippageBps: 100 };
    const standard = buildQuoteQuery({ ...base, payFeeInPqa: false });
    const pqa = buildQuoteQuery({ ...base, payFeeInPqa: true });
    assert.equal(standard.get('channel'), 'retail');
    assert.equal(standard.get('payFeeInPqa'), 'false');
    assert.equal(pqa.get('payFeeInPqa'), 'true');
    assert.equal(pqa.get('amountIn'), '0.001');
  });
});

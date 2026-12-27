// pqa-agent.mjs: lets a bot or an MCP server pay with a scoped PQ session key from a .pqa-agent.json file.
//   npm i ethers @noble/post-quantum        (Node 20 or newer)
// The key can only do what the wallet contract allows it: listed recipients, limits, expiry, until revoked.
// BSC testnet only; the contract is unaudited.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { AbiCoder, Contract, JsonRpcProvider, getBytes, id, keccak256, parseEther } from 'ethers';

const ABI = ['function agentSession(bytes32) view returns (bool active, uint256 perTx, uint256 daily, uint64 expiresAt, uint256 spent, uint256 nonce)'];
const b64 = (text) => Uint8Array.from(Buffer.from(text, 'base64'));
const hex = (text) => Uint8Array.from(Buffer.from(text, 'hex'));

export async function loadAgent(bundleText, passphrase, { rpc = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545', relayer } = {}) {
  const b = JSON.parse(bundleText);
  if (b?.v !== 1 || b.kind !== 'pqa-agent' || b.chainId !== 97) throw new Error('Not a .pqa-agent.json file');
  if (!passphrase) throw new Error('Set the bundle passphrase');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(b.salt), iterations: b.iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const seed = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(b.iv) }, key, b64(b.data)));
  const { publicKey, secretKey } = ml_dsa65.keygen(hex(seed));
  const keyHash = keccak256(publicKey);
  if (keyHash !== b.keyHash) throw new Error('The key does not match the bundle');
  const provider = new JsonRpcProvider(rpc, 97, { staticNetwork: true });
  const wallet = new Contract(b.account, ABI, provider);
  const url = (relayer ?? b.relayer).replace(/\/$/, '');

  const policy = async () => {
    const s = await wallet.agentSession(keyHash);
    return { active: s.active, perTx: s.perTx, daily: s.daily, expiresAt: Number(s.expiresAt), spent: s.spent, nonce: Number(s.nonce) };
  };

  return {
    account: b.account,
    keyHash,
    targets: b.targets,
    policy,
    /** Signs a payment of `amount` tBNB to `to` and hands it to the gasless relayer. Returns the explorer link. */
    async pay(to, amount) {
      const [s, block] = await Promise.all([policy(), provider.getBlock('latest')]);
      if (!s.active) throw new Error('This agent has been revoked (or was never registered)');
      const value = parseEther(String(amount));
      const deadline = block.timestamp + 900;
      // Built here, never taken from the RPC server.
      const digest = getBytes(keccak256(AbiCoder.defaultAbiCoder().encode(
        ['bytes32', 'uint256', 'address', 'bytes32', 'uint256', 'address', 'uint256', 'uint256'],
        [id('PQA_SESSION_ACTION_V1'), 97, b.account, keyHash, s.nonce, to, value, deadline],
      )));
      const response = await fetch(`${url}/relay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          account: b.account, action: 'agent', target: to, value: value.toString(), deadline,
          publicKey: Buffer.from(publicKey).toString('base64'), signature: Buffer.from(ml_dsa65.sign(digest, secretKey)).toString('base64'),
        }),
      });
      const result = await response.json();
      if (!result.txHash) throw new Error(`Not sent: ${result.reason ?? result.error ?? response.status}`);
      // The next payment needs the next nonce, so wait for this one.
      const receipt = await provider.waitForTransaction(result.txHash, 1, 120_000);
      if (receipt?.status !== 1) throw new Error(`Rejected on chain: ${result.explorerUrl}`);
      return result.explorerUrl;
    },
  };
}

// Agent Wallet quickstart. Runs offline: it makes keys, prepares a wallet and signs, but sends nothing.
//   node lib/sdk/examples/agent-wallet-quickstart.mjs            (after `pnpm --filter @qpagents/sdk build`)
// BSC testnet only. The contract is unaudited: never use real funds.
import {
  createAgentWalletClient, generateMlDsa65KeyPair, prepareWalletCreation, publicKeyHash, signAgentPayment, signGrantAgentSession,
} from '../dist/index.js';

const BNB = 10n ** 18n;
const owner = generateMlDsa65KeyPair(); // store owner.seed somewhere safe; it never leaves your machine
const agent = generateMlDsa65KeyPair();

const creation = prepareWalletCreation({ ownerPublicKey: owner.publicKey, limit: BNB / 10n, periodLimit: BNB, funding: BNB / 10n });
console.log('1. Wallet creation data:', creation.data.length / 2 - 1, 'bytes. Send it with any funded testnet account:');
console.log('   await sendWithGasPayer(myEthersSigner, creation)');

const wallet = '0x1111111111111111111111111111111111111111'; // replace with your deployed wallet
const shop = '0x2222222222222222222222222222222222222222';

const grant = signGrantAgentSession({
  account: wallet, keys: owner, nonce: 0, agentKeyHash: publicKeyHash(agent.publicKey), allowedTargets: [shop],
  perTxLimit: BNB / 10n, dailyLimit: BNB / 4n, expiresAt: Math.floor(Date.now() / 1000) + 7 * 86_400,
});
console.log('2. Owner-signed grant, action:', grant.relayPayload.action);

const payment = signAgentPayment({ account: wallet, keys: agent, agentNonce: 0, target: shop, value: BNB / 20n });
console.log('3. Agent-signed payment of 0.05 tBNB:', Object.keys(payment.relayPayload).join(', '));

// With an API key from POST /api/v1/keys, relay it. Without one this example stops here.
if (process.env.PQA_API_KEY && process.env.PQA_API_URL) {
  const client = createAgentWalletClient({ baseUrl: process.env.PQA_API_URL, apiKey: process.env.PQA_API_KEY });
  console.log('4. API status:', await client.getStatus());
  console.log('   Usage:', await client.getUsage());
} else {
  console.log('4. Set PQA_API_URL and PQA_API_KEY to call the developer API.');
}

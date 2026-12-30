// Ready-to-run BSC Testnet E2E verification script for PQ Sealed Launch.
// DO NOT run without explicit user approval. Run scripts/deploy-testnet.ts first.
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

const PORTAL = '0x000042108465206185A077Edc3F3fd2b49060000';
const TOKEN_IMPL = '0x7777c57ff7dc441c1715b2e36fa581c48B782222';
const TOKEN_DOCK_ROUTER = '0x000048E888aBf09f690a952E1b386b2D031a0000';

const PORTAL_ABI = [
  'function SALT_LOCK_FEE() view returns (uint256)',
  'function newLauncher(address launcherFactory, bytes data) payable returns (address)',
  'function getLauncher(address launcher) view returns (tuple(address launcherFactory))',
  'function getLaunchVault(address token) view returns (address vault, address vaultFactory)',
];

function predictMinimalProxy(impl: string, salt: string, deployer: string): string {
  const implClean = impl.toLowerCase().replace(/^0x/, '');
  const initCode = '0x3d602d80600a3d3981f3363d3d373d3d3d363d73' + implClean + '5af43d82803e903d91602b57fd5bf3';
  return ethers.getCreate2Address(deployer, salt, ethers.keccak256(initCode));
}

function mine7777Salt(prefix = 'PQSL_TESTNET_'): { salt: string; predictedToken: string } {
  for (let i = 0; i < 300_000; i++) {
    const salt = ethers.keccak256(ethers.toUtf8Bytes(`${prefix}${Date.now()}_${i}`));
    const predictedToken = predictMinimalProxy(TOKEN_IMPL, salt, PORTAL);
    if (predictedToken.toLowerCase().endsWith('7777')) {
      return { salt, predictedToken };
    }
  }
  throw new Error('Could not mine a 7777 salt within 300k iterations');
}

async function main() {
  const rpcUrl = process.env.BSC_TESTNET_RPC_URL || 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
  const pk = process.env.DEPLOYER_PRIVATE_KEY;
  if (!pk) throw new Error('Missing DEPLOYER_PRIVATE_KEY in environment');

  const dep = JSON.parse(readFileSync(new URL('../deployments/bsc-testnet.json', import.meta.url), 'utf8'));
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const wallet = new ethers.Wallet(pk, provider);
  const portal = new ethers.Contract(PORTAL, PORTAL_ABI, wallet);

  // 1. Generate 3 real ML-DSA-65 member keypairs for the paired PQSealedVault
  const members = [ml_dsa65.keygen(), ml_dsa65.keygen(), ml_dsa65.keygen()];
  const pqKeyHashes = members.map((m) => ethers.keccak256(m.publicKey));
  const viewKeys = [wallet.address, wallet.address, wallet.address];

  // 2. Mine a ...7777 salt and create PQSealedLauncher via real Flap Portal.newLauncher
  const { salt, predictedToken } = mine7777Salt();
  console.log('Mined salt:', salt, '-> predicted token:', predictedToken);

  const abiCoder = ethers.AbiCoder.defaultAbiCoder();
  const cfgEncoded = abiCoder.encode(
    [
      'tuple(string name,string symbol,string meta,bytes32 salt,address quoteToken,address cUSD,uint64 minRaiseScaled,uint64 hardCapScaled,uint64 walletCapScaled,uint256 saleDuration,address vaultFactory,uint16 contributorBps,bytes32[] pqKeyHashes,address[] viewKeys,uint256 pqThreshold)',
    ],
    [
      {
        name: 'PQ Sealed Launch Demo',
        symbol: 'PQSL',
        meta: 'ipfs://pq-sealed-launch-testnet',
        salt,
        quoteToken: dep.flapTestUSD,
        cUSD: dep.confidentialUSD,
        minRaiseScaled: 100_000_000n, // 100 USD
        hardCapScaled: 500_000_000n,  // 500 USD
        walletCapScaled: 200_000_000n, // 200 USD per wallet
        saleDuration: 300n,           // 5 minutes for testnet e2e
        vaultFactory: dep.vaultFactory,
        contributorBps: 6000,
        pqKeyHashes,
        viewKeys,
        pqThreshold: 2n,
      },
    ]
  );

  const saltFee: bigint = await portal.SALT_LOCK_FEE();
  const tx = await portal.newLauncher(dep.launcherFactory, cfgEncoded, { value: saltFee });
  const receipt = await tx.wait();
  console.log('Portal.newLauncher tx:', receipt.hash);

  // Next steps after newLauncher:
  // 3. Wrap Flap Test USD -> cUSD via ConfidentialUSD.wrap()
  // 4. Encrypt contribution via @zama-fhe/sdk and call cUSD.confidentialTransferAndCall(launcher, ...)
  // 5. After saleDuration, call launcher.closeRaise()
  // 6. Fetch KMS public decryption proofs for (closeMetMin, closeAcceptedTotal) and call launcher.finalizeAndLaunch(...)
  // 7. Verify Portal.getLaunchVault(predictedToken) and TokenDockRouter.balanceOf(predictedToken, vault)
  // 8. Simulate tax -> vault.syncTaxRevenue() -> vault.claimEncryptedReward()
  // 9. Execute normal ML-DSA-65 treasury withdrawal + Silent Duress Freeze + clean M-of-N unfreezeTreasury
  console.log('Launcher creation step complete. TokenDockRouter:', TOKEN_DOCK_ROUTER);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

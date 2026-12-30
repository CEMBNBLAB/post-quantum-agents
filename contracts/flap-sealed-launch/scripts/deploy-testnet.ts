// Ready-to-run BSC Testnet (chain 97) deployment script for PQ Sealed Launch.
// DO NOT run without explicit user approval. Requires DEPLOYER_PRIVATE_KEY and BSC_TESTNET_RPC_URL.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ethers } from 'ethers';

const PORTAL = '0x000042108465206185A077Edc3F3fd2b49060000';
const GUARDIAN = '0x00004d58290854c5E9880F4b5B1993c6Ad8b0000';
const FLAP_TEST_USD = '0x190C989D5665a0e404B444b53CAE9AbCfb600157';
const MLDSA65_PRECOMPILE = '0x0000000000000000000000000000000000000071';

function loadArtifact(sol: string, name: string) {
  const j = JSON.parse(readFileSync(new URL(`../out/${sol}/${name}.json`, import.meta.url), 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode.object as string };
}

async function main() {
  const rpcUrl = process.env.BSC_TESTNET_RPC_URL || 'https://bsc-testnet-rpc.publicnode.com';
  const pk = process.env.DEPLOYER_PRIVATE_KEY;
  if (!pk) throw new Error('Missing DEPLOYER_PRIVATE_KEY in environment');

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const net = await provider.getNetwork();
  if (net.chainId !== 97n) throw new Error(`Expected BSC Testnet (97), got ${net.chainId}`);

  // Verify BEP-736 ML-DSA-65 precompile is live on chain 97
  const probe = await provider.call({ to: MLDSA65_PRECOMPILE, data: '0x' });
  if (ethers.getBytes(probe).length !== 32) {
    throw new Error('BEP-736 0x71 precompile not active on this RPC');
  }

  const wallet = new ethers.Wallet(pk, provider);
  console.log('Deployer:', wallet.address);
  console.log('Start Balance (BNB):', ethers.formatEther(await provider.getBalance(wallet.address)));

  // 1. Deploy ConfidentialUSD wrapper over Flap Test USD
  const cusdArt = loadArtifact('ConfidentialUSD.sol', 'ConfidentialUSD');
  const cusdFactory = new ethers.ContractFactory(cusdArt.abi, cusdArt.bytecode, wallet);
  const cUSD = await cusdFactory.deploy(FLAP_TEST_USD, 'Confidential Flap USD', 'cUSD');
  const cUSDTx = cUSD.deploymentTransaction()?.hash ?? null;
  await cUSD.waitForDeployment();
  const cUSDAddr = await cUSD.getAddress();
  console.log('ConfidentialUSD:', cUSDAddr, 'tx:', cUSDTx);

  // 2. Predict paired factory addresses from deployer nonce
  const baseNonce = await provider.getTransactionCount(wallet.address);
  const predictedLF = ethers.getCreateAddress({ from: wallet.address, nonce: baseNonce });
  const predictedVF = ethers.getCreateAddress({ from: wallet.address, nonce: baseNonce + 1 });

  // 3. Deploy PQSealedLauncherFactory (lf-v1)
  const lfArt = loadArtifact('PQSealedLauncherFactory.sol', 'PQSealedLauncherFactory');
  const lfFactory = new ethers.ContractFactory(lfArt.abi, lfArt.bytecode, wallet);
  const launcherFactory = await lfFactory.deploy(PORTAL, GUARDIAN, predictedVF, FLAP_TEST_USD, { nonce: baseNonce });
  const lfTx = launcherFactory.deploymentTransaction()?.hash ?? null;
  await launcherFactory.waitForDeployment();
  const lfAddr = await launcherFactory.getAddress();
  if (lfAddr !== predictedLF) throw new Error(`LauncherFactory address mismatch: ${lfAddr} != ${predictedLF}`);
  console.log('PQSealedLauncherFactory:', lfAddr, 'tx:', lfTx);

  // 4. Deploy PQSealedVaultFactory (pl-v1) using real LaunchVaultAddresses (ZeroAddress overrides)
  const vfArt = loadArtifact('PQSealedVaultFactory.sol', 'PQSealedVaultFactory');
  const vfFactory = new ethers.ContractFactory(vfArt.abi, vfArt.bytecode, wallet);
  const vaultFactory = await vfFactory.deploy(
    ethers.ZeroAddress,
    ethers.ZeroAddress,
    ethers.ZeroAddress,
    predictedLF,
    FLAP_TEST_USD,
    { nonce: baseNonce + 1 }
  );
  const vfTx = vaultFactory.deploymentTransaction()?.hash ?? null;
  await vaultFactory.waitForDeployment();
  const vfAddr = await vaultFactory.getAddress();
  if (vfAddr !== predictedVF) throw new Error(`VaultFactory address mismatch: ${vfAddr} != ${predictedVF}`);
  console.log('PQSealedVaultFactory:', vfAddr, 'tx:', vfTx);

  const lfContract = launcherFactory as ethers.Contract;
  const vfContract = vaultFactory as ethers.Contract;

  const launcherBeacon = await lfContract.beacon();
  const beaconAbi = ['function implementation() view returns (address)'];
  const launcherImplementation = await new ethers.Contract(launcherBeacon, beaconAbi, provider).implementation();
  const vaultBeacon = await vfContract.beacon();
  const vaultImplementation = await new ethers.Contract(vaultBeacon, beaconAbi, provider).implementation();

  const endBal = ethers.formatEther(await provider.getBalance(wallet.address));
  console.log('End Balance (BNB):', endBal);

  const summary = {
    chainId: 97,
    deployedAt: new Date().toISOString(),
    deployer: wallet.address,
    portal: PORTAL,
    guardian: GUARDIAN,
    flapTestUSD: FLAP_TEST_USD,
    confidentialUSD: cUSDAddr,
    launcherFactory: lfAddr,
    launcherFactorySpec: await lfContract.factorySpecVersion(),
    launcherBeacon,
    launcherImplementation,
    vaultFactory: vfAddr,
    vaultFactorySpec: await vfContract.factorySpecVersion(),
    vaultBeacon,
    vaultImplementation,
    deployTxs: {
      confidentialUSD: cUSDTx,
      launcherFactory: lfTx,
      vaultFactory: vfTx,
    },
    remainingBalanceBNB: endBal,
  };

  mkdirSync(new URL('../deployments', import.meta.url), { recursive: true });
  writeFileSync(
    new URL('../deployments/bsc-testnet.json', import.meta.url),
    JSON.stringify(summary, null, 2) + '\n'
  );
  console.log('Deployment complete:', JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

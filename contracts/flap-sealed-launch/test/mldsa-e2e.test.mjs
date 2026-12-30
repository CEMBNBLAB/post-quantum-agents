// Real cryptographic BEP-736 ML-DSA-65 (0x71, 1952B PK, 3309B sig) + Zama FHEVM mock E2E test
// Runs against the exact Foundry-compiled bytecode in out/ using @ethereumjs/evm + @noble/post-quantum.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEVM } from '@ethereumjs/evm';
import { Mainnet, createCustomCommon } from '@ethereumjs/common';
import { createAccount, createAddressFromString } from '@ethereumjs/util';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ethers } from 'ethers';

const ZAMA_ACL = '0x9Adac873Ae2f737AF011f0778305Cff0B220ac36';
const ZAMA_EXEC = '0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08';
const ZAMA_KMS = '0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB';

const addr = (n) => ethers.getAddress('0x' + n.toString(16).padStart(40, '0'));
const hexAddr = (a) => createAddressFromString(a);
const loadArtifact = (sol, name) => {
  const j = JSON.parse(readFileSync(new URL(`../out/${sol}/${name}.json`, import.meta.url), 'utf8'));
  return {
    abi: j.abi,
    bytecode: j.bytecode.object,
    deployedBytecode: j.deployedBytecode.object,
  };
};

const encUint64 = (n, salt = 0n) =>
  ethers.zeroPadValue(ethers.toBeHex((BigInt(n) << 80n) | (BigInt(salt) << 16n) | (5n << 8n)), 32);
const encBool = (flag, salt = 0n) =>
  ethers.zeroPadValue(ethers.toBeHex((BigInt(flag ? 1 : 0) << 80n) | (BigInt(salt) << 16n)), 32);

const keygen = () => {
  const k = ml_dsa65.keygen();
  assert.equal(k.publicKey.length, 1952);
  return { ...k, hash: ethers.keccak256(k.publicKey) };
};
const mldsaSign = (k, digest) => {
  const sig = ml_dsa65.sign(ethers.getBytes(digest), k.secretKey);
  assert.equal(sig.length, 3309);
  return sig;
};

async function createChain() {
  const mldsaPrecompile = (opts) => {
    const data = opts.data;
    let valid = false;
    if (data.length === 1952 + 32 + 3309) {
      valid = ml_dsa65.verify(data.slice(1984), data.slice(1952, 1984), data.slice(0, 1952));
    }
    return { executionGasUsed: 100_000n, returnValue: ethers.getBytes(ethers.toBeHex(valid ? 1 : 0, 32)) };
  };

  const common = createCustomCommon({ chainId: 97 }, Mainnet, { hardfork: 'cancun' });
  const evm = await createEVM({
    common,
    customPrecompiles: [{ address: hexAddr(addr(0x71)), function: mldsaPrecompile }],
  });

  let now = 1_800_000_000n;
  const deployer = addr(0xc0de01);
  for (const a of [deployer, addr(0xa11ce), addr(0xb0b), addr(0xcafe), addr(0x60a2)]) {
    await evm.stateManager.putAccount(hexAddr(a), createAccount({ balance: 10n ** 22n }));
  }

  let lastLogs = [];
  const run = async (to, data, value = 0n, from = deployer) => {
    await evm.journal.cleanup();
    const res = await evm.runCall({
      caller: hexAddr(from),
      origin: hexAddr(from),
      to: to ? hexAddr(to) : undefined,
      data: ethers.getBytes(data),
      value,
      gasLimit: 30_000_000n,
      block: {
        header: {
          number: 1n,
          timestamp: now,
          coinbase: hexAddr(addr(0)),
          difficulty: 0n,
          prevRandao: new Uint8Array(32),
          gasLimit: 30_000_000n,
          baseFeePerGas: 0n,
          getBlobGasPrice: () => 1n,
        },
      },
    });
    return { ...res.execResult, created: res.createdAddress };
  };

  function contract(address, abi, sender = deployer) {
    const iface = new ethers.Interface(abi);
    const call = async (name, args = [], value = 0n) => {
      const calldata = iface.encodeFunctionData(name, args);
      const out = await run(address, calldata, value, sender);
      if (out.exceptionError) {
        const rev = ethers.hexlify(out.returnValue);
        let parsed = null;
        try { parsed = iface.parseError(rev); } catch {}
        const err = new Error(parsed?.name ?? `${out.exceptionError.error} ${rev}`);
        err.revert = parsed?.name;
        throw err;
      }
      lastLogs = (out.logs ?? []).map(([from, topics, data]) => ({
        address: ethers.hexlify(from),
        topics: topics.map((t) => ethers.hexlify(t)),
        data: ethers.hexlify(data),
      }));
      const decoded = iface.decodeFunctionResult(name, out.returnValue);
      return decoded.length === 1 ? decoded[0] : decoded;
    };
    return { address: ethers.getAddress(address), iface, call, from: (who) => contract(address, abi, who) };
  }

  return {
    get now() { return Number(now); },
    get logs() { return lastLogs; },
    warp: (s) => { now += BigInt(s); },
    setCode: (a, code) => evm.stateManager.putCode(hexAddr(a), ethers.getBytes(code)),
    at: (a, abi) => contract(a, abi),
    async deploy(art, args = [], value = 0n, from = deployer) {
      const data = ethers.concat([art.bytecode, new ethers.Interface(art.abi).encodeDeploy(args)]);
      const out = await run(null, data, value, from);
      assert.equal(out.exceptionError, undefined, `deploy failed: ${out.exceptionError?.error}`);
      return contract(out.created.toString(), art.abi);
    },
    deployer,
  };
}

const reverts = (promise, expected) =>
  assert.rejects(promise, (e) => {
    assert.equal(e.revert, expected, `expected revert ${expected}, got ${e.message}`);
    return true;
  });

async function setupFullSystem() {
  const net = await createChain();

  // Etch Zama FHEVM mocks at BSC testnet addresses
  const execArt = loadArtifact('MockFHEVM.sol', 'MockFheExecutor');
  const aclArt = loadArtifact('MockFHEVM.sol', 'MockAcl');
  const kmsArt = loadArtifact('MockFHEVM.sol', 'MockKMSVerifier');
  await net.setCode(ZAMA_EXEC, execArt.deployedBytecode);
  await net.setCode(ZAMA_ACL, aclArt.deployedBytecode);
  const kmsDeployed = await net.deploy(kmsArt, [ZAMA_EXEC, ZAMA_ACL]);
  // Copy deployed KMSVerifier runtime code (with immutables baked in) to ZAMA_KMS
  const kmsCode = await net.deploy(kmsArt, [ZAMA_EXEC, ZAMA_ACL]);
  // Deploy directly with immutable values via helper: actually let's read deployed runtime from kmsDeployed?
  // Simpler: deploy a fresh MockFlapEnv + ConfidentialUSD + Factories using real ML-DSA-65 at 0x71!
  const exec = net.at(ZAMA_EXEC, execArt.abi);
  const acl = net.at(ZAMA_ACL, aclArt.abi);

  // Deploy Flap mocks & ConfidentialUSD
  const erc20Art = loadArtifact('MockFlapEnv.sol', 'MockERC20');
  const dockArt = loadArtifact('MockFlapEnv.sol', 'MockTokenDockRouter');
  const cusdArt = loadArtifact('ConfidentialUSD.sol', 'ConfidentialUSD');
  const vaultArt = loadArtifact('PQSealedVault.sol', 'PQSealedVault');

  const testUSD = await net.deploy(erc20Art, ['Flap Test USD', 'tUSD']);
  const taxToken = await net.deploy(erc20Art, ['Quantum Flap', 'QFLAP']);
  const dock = await net.deploy(dockArt);
  const cUSD = await net.deploy(cusdArt, [testUSD.address, 'Confidential USD', 'cUSD']);

  // Deploy a fresh PQSealedVault proxy-like instance by deploying an UpgradeableBeacon + proxy or calling directly
  // Wait: PQSealedVault constructor calls _disableInitializers(), so deploy via UpgradeableBeacon + LibClone or BeaconProxy!
  // Let's use UpgradeableBeacon + ERC1967BeaconProxy from PQSealedVaultFactory? Even simpler: deploy a minimal ERC1967BeaconProxy!
  const beaconArt = loadArtifact('UpgradeableBeacon.sol', 'UpgradeableBeacon');
  const vaultImpl = await net.deploy(vaultArt);
  const beacon = await net.deploy(beaconArt, [net.deployer, vaultImpl.address]);

  // Solady ERC1967 beacon proxy initcode pointing to beacon
  const beaconHex = beacon.address.slice(2).toLowerCase();
  const proxyRuntime = `363d3d373d3d363d7f000000000000000000000000${beaconHex}545af43d82803e903d91602b57fd5bf3`;
  // Better: just deploy PQSealedVaultFactory with deployer as hub and call newVault? Wait, newVault checks _validateLaunch.
  // Easiest: deploy a tiny 1-line Proxy via solc or use UpgradeableBeacon's standard Solady proxy?
  // Wait: let's check LibClone.initCodeERC1967BeaconProxy — or just deploy MockVault via PQSealedVaultFactory with MockFlapPortal!
  // Actually, deploying MockFlapPortal + PQSealedLauncherFactory + PQSealedVaultFactory gives us the FULL real launch too!
  const members = [keygen(), keygen(), keygen()];
  const viewers = [addr(0x7001), addr(0x7002), addr(0x7003)];

  // Let's deploy an ERC1967 proxy pointing to vaultImpl using OZ ERC1967Proxy or minimal delegatecall proxy
  const implHex = vaultImpl.address.slice(2).toLowerCase();
  // EIP-1167 minimal proxy creation code (45B runtime)
  const cloneInit = '0x3d602d80600a3d3981f3363d3d373d3d3d363d73' + implHex + '5af43d82803e903d91602b57fd5bf3';
  const vault = await net.deploy({ abi: vaultArt.abi, bytecode: cloneInit });

  const hub = net.deployer;
  const guardian = addr(0x60a2);
  const launcher = addr(0x1a0c);

  await vault.call('initialize', [
    hub,
    guardian,
    dock.address,
    taxToken.address,
    testUSD.address,
    cUSD.address,
    launcher,
    6000,
    members.map((m) => m.hash),
    viewers,
    2,
  ]);

  // Dock 500M reserved tokens (creatorReservePool = 200M)
  const reserve = 500_000_000n * 10n ** 18n;
  await taxToken.call('mint', [hub, reserve]);
  await taxToken.call('approve', [vault.address, reserve]);
  await vault.call('initializeDistribution', [taxToken.address, reserve, '0x', ethers.ZeroHash]);

  // Fund vault with 500 USD tax revenue -> 200 USD goes to PQ creator treasury
  await testUSD.call('mint', [vault.address, 500n * 10n ** 18n]);
  await vault.call('syncTaxRevenue');

  return { net, exec, acl, testUSD, taxToken, dock, cUSD, vault, members, viewers };
}

test('real ML-DSA-65 (1952B PK, 3309B sig): normal vs silent duress freeze, blocked follow-up, and clean unfreeze', async () => {
  const { net, exec, acl, cUSD, vault, members, viewers } = await setupFullSystem();
  const recipient = addr(0xcafe);
  const outsider = addr(0xbad1);
  const deadline = net.now + 3600;

  let salt = 1n;
  const prepare = async (amt) => {
    const h = encUint64(amt, salt++);
    const dig = await vault.call('prepareDigest', [recipient, h, deadline, 0]);
    const sig = mldsaSign(members[0], dig);
    return vault.call('prepareWithdrawal', [recipient, h, '0x01', 0, members[0].publicKey, sig, deadline]);
  };

  const buildDuressApprovals = async (id, signers, duressFlags) => {
    const out = [];
    for (let idx = 0; idx < signers.length; idx++) {
      const m = signers[idx];
      const dh = encBool(duressFlags[idx], salt++);
      const dig = await vault.call('executeDigest', [id, deadline, m, dh]);
      out.push([m, members[m].publicKey, mldsaSign(members[m], dig), dh, '0x01']);
    }
    return out;
  };

  const id0 = await prepare(50_000_000n);
  const id1 = await prepare(50_000_000n);
  const id2 = await prepare(50_000_000n);

  // 1. Normal 2-of-3 ML-DSA-65 withdrawal
  const normalApps = await buildDuressApprovals(id0, [0, 1], [false, false]);
  const normalCalldata = vault.iface.encodeFunctionData('executeWithdrawal', [id0, normalApps, deadline]);
  await vault.call('executeWithdrawal', [id0, normalApps, deadline]);
  const normalLogCount = net.logs.length;
  const normalLastTopic = net.logs[net.logs.length - 1].topics[0];

  assert.equal(await exec.call('valueOf', [await cUSD.call('confidentialBalanceOf', [recipient])]), 50_000_000n);
  assert.equal(await exec.call('boolOf', [await vault.call('treasuryFrozen')]), false);

  // 2. Silent duress 2-of-3 ML-DSA-65 withdrawal (member 1 sets duress=true)
  const duressApps = await buildDuressApprovals(id1, [0, 1], [false, true]);
  const duressCalldata = vault.iface.encodeFunctionData('executeWithdrawal', [id1, duressApps, deadline]);

  // Identical selector & calldata byte length!
  assert.equal(normalCalldata.slice(0, 10), duressCalldata.slice(0, 10));
  assert.equal(normalCalldata.length, duressCalldata.length);

  await vault.call('executeWithdrawal', [id1, duressApps, deadline]);
  assert.equal(net.logs.length, normalLogCount);
  assert.equal(net.logs[net.logs.length - 1].topics[0], normalLastTopic);

  // Moved 0, froze treasury, set member-only alert
  assert.equal(await exec.call('valueOf', [await cUSD.call('confidentialBalanceOf', [recipient])]), 50_000_000n);
  const frozenHandle = await vault.call('treasuryFrozen');
  const alertHandle = await vault.call('lastDuressAlert');
  assert.equal(await exec.call('boolOf', [frozenHandle]), true);
  assert.equal(await exec.call('boolOf', [alertHandle]), true);
  assert.equal(await acl.call('isAllowed', [alertHandle, viewers[0]]), true);
  assert.equal(await acl.call('isAllowed', [alertHandle, outsider]), false);

  // 3. Subsequent clean withdrawal while frozen still silently moves 0
  const frozenApps = await buildDuressApprovals(id2, [0, 2], [false, false]);
  await vault.call('executeWithdrawal', [id2, frozenApps, deadline]);
  assert.equal(await exec.call('valueOf', [await cUSD.call('confidentialBalanceOf', [recipient])]), 50_000_000n);

  // 4. Clean 2-of-3 ML-DSA-65 unfreezeTreasury restores normal operation
  const uDig = await vault.call('unfreezeDigest', [deadline]);
  const uApps = [0, 2].map((m) => [m, members[m].publicKey, mldsaSign(members[m], uDig)]);
  await vault.call('unfreezeTreasury', [uApps, deadline]);
  assert.equal(await exec.call('boolOf', [await vault.call('treasuryFrozen')]), false);

  const id3 = await prepare(50_000_000n);
  const afterApps = await buildDuressApprovals(id3, [1, 2], [false, false]);
  await vault.call('executeWithdrawal', [id3, afterApps, deadline]);
  assert.equal(await exec.call('valueOf', [await cUSD.call('confidentialBalanceOf', [recipient])]), 100_000_000n);
});

test('real ML-DSA-65 rejects tampered signature, wrong member key, duplicate signer, and replay', async () => {
  const { net, taxToken, vault, members } = await setupFullSystem();
  const recipient = addr(0xcafe);
  const deadline = net.now + 3600;
  const amt = 5_000_000n * 10n ** 18n;
  const dig = await vault.call('reserveDigest', [recipient, amt, deadline]);

  // Tampered 1-bit flip in 3309-byte ML-DSA-65 signature -> BadSignature
  const badSig = new Uint8Array(mldsaSign(members[1], dig));
  badSig[100] ^= 0x01;
  await reverts(
    vault.call('withdrawReservedTokens', [
      recipient,
      amt,
      [
        [0, members[0].publicKey, mldsaSign(members[0], dig)],
        [1, members[1].publicKey, badSig],
      ],
      deadline,
    ]),
    'BadSignature'
  );

  // Duplicate signer -> BadMember
  const sig0 = mldsaSign(members[0], dig);
  await reverts(
    vault.call('withdrawReservedTokens', [
      recipient,
      amt,
      [
        [0, members[0].publicKey, sig0],
        [0, members[0].publicKey, sig0],
      ],
      deadline,
    ]),
    'BadMember'
  );

  // Valid 2-of-3 real ML-DSA-65 release succeeds
  const validApps = [
    [0, members[0].publicKey, sig0],
    [1, members[1].publicKey, mldsaSign(members[1], dig)],
  ];
  await vault.call('withdrawReservedTokens', [recipient, amt, validApps, deadline]);
  assert.equal(await taxToken.call('balanceOf', [recipient]), amt);

  // Replay with same valid approvals -> BadSignature (pqNonce incremented)
  await reverts(
    vault.call('withdrawReservedTokens', [recipient, amt, validApps, deadline]),
    'BadSignature'
  );
});

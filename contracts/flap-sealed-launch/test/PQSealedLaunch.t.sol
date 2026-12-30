// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Test, Vm, console2} from "forge-std/Test.sol";
import {ebool, euint64, externalEbool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {FheType} from "@fhevm/solidity/lib/FheType.sol";
import {IPortalTypes} from "src/flap/IPortal.sol";
import {Distribution, DistributionTarget} from "src/flap/Distribution.sol";

import {ConfidentialUSD} from "../contracts/ConfidentialUSD.sol";
import {PQSealedLauncher, PQSealedConfig} from "../contracts/PQSealedLauncher.sol";
import {PQSealedLauncherFactory} from "../contracts/PQSealedLauncherFactory.sol";
import {PQSealedVault} from "../contracts/PQSealedVault.sol";
import {PQSealedVaultFactory} from "../contracts/PQSealedVaultFactory.sol";
import {MockFheExecutor, MockAcl, MockKMSVerifier, MockMLDSA65Precompile} from "./mocks/MockFHEVM.sol";
import {MockERC20, MockTokenDockRouter, MockFlapPortal} from "./mocks/MockFlapEnv.sol";

contract PQSealedLaunchTest is Test {
    // BSC Testnet (chain 97) Zama FHEVM addresses from ZamaConfig.sol
    address constant ZAMA_ACL = 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36;
    address constant ZAMA_EXEC = 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08;
    address constant ZAMA_KMS = 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB;
    address constant MLDSA65_PRECOMPILE = address(0x71);

    uint256 constant SCALE = 1e12;

    MockFheExecutor exec;
    MockAcl acl;
    MockKMSVerifier kms;
    MockFlapPortal portal;
    MockTokenDockRouter dock;
    MockERC20 testUSD;
    ConfidentialUSD cUSD;

    PQSealedLauncherFactory launcherFactory;
    PQSealedVaultFactory vaultFactory;

    address guardian = address(0x60A2D1A1);
    address creator = address(0xC0DE0001);
    address alice = address(0xA11CE001);
    address bob = address(0xB0B00002);
    address charlie = address(0xC4A20003);
    address verifierAddr = address(0xBEEF0004);
    address outsider = address(0xBAD00005);
    address recipient = address(0xCAFE0006);

    bytes[] pqPks;
    bytes32[] pqKeyHashes;
    address[] viewKeys;

    function setUp() public {
        vm.chainId(97);

        // Etch Zama FHEVM mocks at BSC testnet coprocessor addresses
        MockFheExecutor execImpl = new MockFheExecutor();
        vm.etch(ZAMA_EXEC, address(execImpl).code);
        exec = MockFheExecutor(ZAMA_EXEC);

        MockAcl aclImpl = new MockAcl();
        vm.etch(ZAMA_ACL, address(aclImpl).code);
        acl = MockAcl(ZAMA_ACL);

        MockKMSVerifier kmsImpl = new MockKMSVerifier(ZAMA_EXEC, ZAMA_ACL);
        vm.etch(ZAMA_KMS, address(kmsImpl).code);
        kms = MockKMSVerifier(ZAMA_KMS);

        // Etch BEP-736 ML-DSA-65 precompile mock at 0x71
        MockMLDSA65Precompile mldsaImpl = new MockMLDSA65Precompile();
        vm.etch(MLDSA65_PRECOMPILE, address(mldsaImpl).code);

        // Deploy Flap mock environment
        portal = new MockFlapPortal();
        dock = new MockTokenDockRouter();
        testUSD = new MockERC20("Flap Test USD", "tUSD");
        cUSD = new ConfidentialUSD(address(testUSD), "Confidential USD", "cUSD");

        // Precompute paired factory addresses (exact CREATE nonce prediction)
        uint64 nonce = vm.getNonce(address(this));
        address predictedLauncherFactory = vm.computeCreateAddress(address(this), nonce);
        address predictedVaultFactory = vm.computeCreateAddress(address(this), nonce + 1);

        launcherFactory = new PQSealedLauncherFactory(
            address(portal), guardian, predictedVaultFactory, address(testUSD)
        );
        vaultFactory = new PQSealedVaultFactory(
            address(portal), guardian, address(dock), predictedLauncherFactory, address(testUSD)
        );
        assertEq(address(launcherFactory), predictedLauncherFactory);
        assertEq(address(vaultFactory), predictedVaultFactory);

        // Prepare 3 ML-DSA-65 member keys (1952B each) and ECDSA view keys
        for (uint256 i; i < 3; ++i) {
            bytes memory pk = new bytes(1952);
            pk[0] = bytes1(uint8(0xA0 + i));
            pk[1951] = bytes1(uint8(0x10 + i));
            pqPks.push(pk);
            pqKeyHashes.push(keccak256(pk));
            viewKeys.push(address(uint160(0x7000 + i)));
        }

        // Fund test accounts
        vm.deal(creator, 10 ether);
        testUSD.mint(alice, 10_000 ether);
        testUSD.mint(bob, 10_000 ether);
        testUSD.mint(charlie, 10_000 ether);
    }

    // ─── Helpers ─────────────────────────────────────────────────────────────

    function _encUint64(uint64 v) internal pure returns (externalEuint64) {
        return externalEuint64.wrap(bytes32((uint256(v) << 80) | (uint256(uint8(FheType.Uint64)) << 8)));
    }

    function _encBool(bool v) internal pure returns (externalEbool) {
        return externalEbool.wrap(bytes32((uint256(v ? 1 : 0) << 80) | (uint256(uint8(FheType.Bool)) << 8)));
    }

    function _mockSign(uint256 memberIdx, bytes32 digest) internal view returns (bytes memory sig) {
        sig = new bytes(3309);
        bytes32 tag = keccak256(abi.encodePacked("MOCK_MLDSA65", pqPks[memberIdx], digest));
        assembly {
            mstore(add(sig, 32), tag)
        }
    }

    function _wrapFor(address user, uint256 usdWei) internal {
        vm.startPrank(user);
        testUSD.approve(address(cUSD), usdWei);
        cUSD.wrap(user, usdWei);
        vm.stopPrank();
    }

    function _createLauncher(
        bytes32 salt,
        uint64 minRaiseScaled,
        uint64 hardCapScaled,
        uint64 walletCapScaled
    ) internal returns (PQSealedLauncher) {
        PQSealedConfig memory cfg = PQSealedConfig({
            name: "Quantum Flap",
            symbol: "QFLAP",
            meta: "ipfs://pq-sealed-launch",
            salt: salt,
            quoteToken: address(testUSD),
            cUSD: address(cUSD),
            minRaiseScaled: minRaiseScaled,
            hardCapScaled: hardCapScaled,
            walletCapScaled: walletCapScaled,
            saleDuration: 1 days,
            vaultFactory: address(vaultFactory),
            contributorBps: 6000,
            pqKeyHashes: pqKeyHashes,
            viewKeys: viewKeys,
            pqThreshold: 2
        });

        vm.prank(creator);
        address l = portal.newLauncher{value: 0.005 ether}(address(launcherFactory), abi.encode(cfg));
        return PQSealedLauncher(l);
    }

    function _launchFullFlow(bytes32 salt) internal returns (PQSealedLauncher launcher, PQSealedVault vault) {
        launcher = _createLauncher(salt, 1_000e6, 5_000e6, 800e6);

        // Alice contributes 1000 USD (capped at 800, excess 200) via confidentialTransferAndCall
        _wrapFor(alice, 1_000 ether);
        vm.prank(alice);
        cUSD.confidentialTransferAndCall(address(launcher), _encUint64(1_000e6), hex"01", "");

        // Bob contributes 600 USD via operator + contribute()
        _wrapFor(bob, 600 ether);
        vm.startPrank(bob);
        cUSD.setOperator(address(launcher), uint48(block.timestamp + 1 days));
        launcher.contribute(_encUint64(600e6), hex"01");
        vm.stopPrank();

        // Advance past saleDeadline and close
        vm.warp(block.timestamp + 1 days + 1);
        launcher.closeRaise();

        // Finalize with KMS proofs: metMin = true, acceptedTotal = 800 + 600 = 1400 USD
        launcher.finalizeAndLaunch(true, 1_400e6, hex"aa", hex"bb");
        vault = PQSealedVault(payable(launcher.vault()));
    }

    // ─── 1. Flap lf-v1 & pl-v1 Compliance ────────────────────────────────────

    function test_FactorySpecComplianceAndSchemas() public view {
        assertEq(launcherFactory.version(), "lf-v1");
        assertEq(launcherFactory.factorySpecVersion(), "lf-v1");
        assertEq(vaultFactory.version(), "pl-v1");
        assertEq(vaultFactory.factorySpecVersion(), "pl-v1");
        assertTrue(vaultFactory.isQuoteTokenSupported(address(testUSD)));
        assertFalse(vaultFactory.isQuoteTokenSupported(address(0)));
        assertEq(launcherFactory.launcherDataSchema().fields.length, 10);
        assertEq(vaultFactory.vaultDataSchema().fields.length, 6);
        assertEq(vaultFactory.tokenCreationPolicies().length, 3);
    }

    function test_LauncherDescriptionValidV1Json() public {
        PQSealedLauncher launcher = _createLauncher(bytes32(uint256(1)), 1_000e6, 5_000e6, 800e6);
        string memory desc = launcher.description();
        assertGt(bytes(desc).length, 50);
        assertLe(bytes(desc).length, 4096);
        // Recorded by Portal under our factory
        assertEq(portal.getLauncher(address(launcher)).launcherFactory, address(launcherFactory));
        assertEq(portal.saltLocker(bytes32(uint256(1))), address(launcher));
    }

    function test_GuardianOnlyBeaconUpgrade() public {
        address newImpl = address(new PQSealedLauncher());
        vm.prank(outsider);
        vm.expectRevert();
        launcherFactory.upgradeVaultImplementation(newImpl);

        vm.prank(guardian);
        launcherFactory.upgradeVaultImplementation(newImpl);
        assertEq(launcherFactory.beaconImplementation(), newImpl);

        address newVaultImpl = address(new PQSealedVault());
        vm.prank(outsider);
        vm.expectRevert();
        vaultFactory.upgradeVaultImplementation(newVaultImpl);

        vm.prank(guardian);
        vaultFactory.upgradeVaultImplementation(newVaultImpl);
        assertEq(vaultFactory.beaconImplementation(), newVaultImpl);
    }

    // ─── 2. Encrypted Raise Success, Pro-Rata & Portal Launch ────────────────

    function test_EncryptedRaiseSuccessAndLaunch() public {
        (PQSealedLauncher launcher, PQSealedVault vault) = _launchFullFlow(bytes32(uint256(2)));

        assertEq(uint8(launcher.state()), uint8(PQSealedLauncher.State.LAUNCHED));
        assertEq(launcher.finalAcceptedTotal(), 1_400e6);
        assertTrue(launcher.token() != address(0));
        assertTrue(launcher.pool() != address(0));
        assertEq(address(vault), launcher.vault());

        // Portal recorded vault provenance & docked 50% reserved supply in Token Dock
        (address recordedVault, address recordedVf) = portal.getLaunchVault(launcher.token());
        assertEq(recordedVault, address(vault));
        assertEq(recordedVf, address(vaultFactory));
        assertEq(dock.docked(address(vault), launcher.token()), 500_000_000 ether);
        assertEq(vault.vaultSpecVersion(), "pl-v1");
        assertEq(vault.version(), "1.0.0");

        // Portal received 1400 USD in poolQuote
        assertEq(testUSD.balanceOf(address(portal)), 1_400 ether);

        // Alice's encrypted contribution was capped at 800, excess 200
        assertEq(exec.valueOf(euint64.unwrap(launcher.encryptedContributionOf(alice))), 800e6);
        assertEq(exec.valueOf(euint64.unwrap(launcher.encryptedExcessOf(alice))), 200e6);
        assertEq(exec.valueOf(euint64.unwrap(launcher.encryptedContributionOf(bob))), 600e6);

        // Alice claims her 200 cUSD excess back
        vm.prank(alice);
        launcher.claimExcess();
        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(alice))), 200e6);
    }

    // ─── 3. Failed Raise Never Reveals Total & Refunds Cleanly ───────────────

    function test_FailedRaiseKeepsTotalSealedAndRefunds() public {
        PQSealedLauncher launcher = _createLauncher(bytes32(uint256(3)), 2_000e6, 5_000e6, 1_000e6);

        _wrapFor(alice, 700 ether);
        vm.prank(alice);
        cUSD.confidentialTransferAndCall(address(launcher), _encUint64(700e6), hex"01", "");

        _wrapFor(bob, 500 ether);
        vm.prank(bob);
        cUSD.confidentialTransferAndCall(address(launcher), _encUint64(500e6), hex"01", "");

        vm.warp(block.timestamp + 1 days + 1);
        launcher.closeRaise();

        // Only metMin=false and acceptedTotal=0 are publicly decryptable; real total (1200) is NOT revealed
        assertFalse(exec.boolOf(ebool.unwrap(launcher.closeMetMin())));
        assertEq(exec.valueOf(euint64.unwrap(launcher.closeAcceptedTotal())), 0);

        // Forged metMin=true reverts KMS check
        vm.expectRevert();
        launcher.finalizeAndLaunch(true, 1_200e6, hex"aa", hex"bb");

        // Honest proof transitions cleanly to FAILED
        launcher.finalizeAndLaunch(false, 0, hex"aa", hex"bb");
        assertEq(uint8(launcher.state()), uint8(PQSealedLauncher.State.FAILED));

        // Contributors claim full encrypted refunds in cUSD
        vm.prank(alice);
        launcher.claimRefund();
        vm.prank(bob);
        launcher.claimRefund();

        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(alice))), 700e6);
        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(bob))), 500e6);

        // Double refund reverts
        vm.prank(alice);
        vm.expectRevert(PQSealedLauncher.AlreadyClaimed.selector);
        launcher.claimRefund();
    }

    // ─── 4. Timeout Escape Hatch ─────────────────────────────────────────────

    function test_TimeoutEscapeHatchReCreditsAndRefunds() public {
        PQSealedLauncher launcher = _createLauncher(bytes32(uint256(4)), 500e6, 5_000e6, 1_000e6);

        _wrapFor(alice, 800 ether);
        vm.prank(alice);
        cUSD.confidentialTransferAndCall(address(launcher), _encUint64(800e6), hex"01", "");

        vm.warp(block.timestamp + 1 days + 1);
        launcher.closeRaise();

        // Cannot cancel before UNWRAP_TIMEOUT (1 hour)
        vm.expectRevert(PQSealedLauncher.TimeoutNotReached.selector);
        launcher.cancelStalledClose();

        // After 1 hour, anyone can trigger escape hatch
        vm.warp(block.timestamp + 1 hours);
        launcher.cancelStalledClose();
        assertEq(uint8(launcher.state()), uint8(PQSealedLauncher.State.FAILED));

        // Alice gets her full 800 cUSD back
        vm.prank(alice);
        launcher.claimRefund();
        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(alice))), 800e6);
    }

    // ─── 5. Private Proof of Allocation & Strict ACL ─────────────────────────

    function test_PrivateProofOfAllocationAndACL() public {
        (PQSealedLauncher launcher,) = _launchFullFlow(bytes32(uint256(5)));

        // Alice has 800 USD accepted -> prove >= 500 (true) and >= 900 (false)
        vm.startPrank(alice);
        uint256 pYes = launcher.proveAllocation(500e6, verifierAddr);
        uint256 pNo = launcher.proveAllocation(900e6, verifierAddr);
        vm.stopPrank();

        bytes32 hYes = ebool.unwrap(launcher.allocationProof(pYes));
        bytes32 hNo = ebool.unwrap(launcher.allocationProof(pNo));

        assertTrue(exec.boolOf(hYes));
        assertFalse(exec.boolOf(hNo));

        // ACL: ONLY contributor (alice) and chosen verifier can decrypt; outsider & bob cannot!
        assertTrue(acl.isAllowed(hYes, alice));
        assertTrue(acl.isAllowed(hYes, verifierAddr));
        assertFalse(acl.isAllowed(hYes, outsider));
        assertFalse(acl.isAllowed(hYes, bob));
        assertFalse(acl.isAllowedForDecryption(hYes));
    }

    // ─── 6. Vault Tax Revenue & Encrypted Pro-Rata Reward Claims ─────────────

    function test_VaultTaxIntakeAndEncryptedRewards() public {
        (, PQSealedVault vault) = _launchFullFlow(bytes32(uint256(6)));

        // Simulate 140 USD trading tax arriving in vault (contributorBps = 6000 -> 84 USD contributors, 56 USD creator)
        testUSD.mint(address(vault), 140 ether);
        uint64 synced = vault.syncTaxRevenue();
        assertEq(synced, 140e6);
        assertEq(vault.contributorRewardPoolScaled(), 84e6);
        assertEq(exec.valueOf(euint64.unwrap(vault.encryptedTreasuryBalance())), 56e6);

        // Alice contributed 800 / 1400 -> 48 USD; Bob contributed 600 / 1400 -> 36 USD
        vm.prank(alice);
        vault.claimEncryptedReward();
        vm.prank(bob);
        vault.claimEncryptedReward();

        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(alice))), 48e6);
        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(bob))), 36e6);

        // Second tax wave: another 140 USD -> Alice gets +48 (total 96)
        testUSD.mint(address(vault), 140 ether);
        vault.syncTaxRevenue();
        vm.prank(alice);
        vault.claimEncryptedReward();
        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(alice))), 96e6);
    }

    // ─── 7. BEP-736 ML-DSA-65 M-of-N Approvals & Reserved Token Release ──────

    function test_BEP736MofNApprovalsAndSecurityChecks() public {
        (PQSealedLauncher launcher, PQSealedVault vault) = _launchFullFlow(bytes32(uint256(7)));
        uint256 deadline = block.timestamp + 1 hours;

        // Creator reserve pool = 40% of 500M = 200M tokens
        assertEq(vault.creatorReservePool(), 200_000_000 ether);

        uint256 amt = 10_000_000 ether;
        bytes32 digest = vault.reserveDigest(recipient, amt, deadline);

        // 1 approval (< threshold 2) reverts NotEnoughApprovals
        PQSealedVault.Approval[] memory one = new PQSealedVault.Approval[](1);
        one[0] = PQSealedVault.Approval(0, pqPks[0], _mockSign(0, digest));
        vm.expectRevert(PQSealedVault.NotEnoughApprovals.selector);
        vault.withdrawReservedTokens(recipient, amt, one, deadline);

        // Duplicate member reverts BadMember
        PQSealedVault.Approval[] memory dup = new PQSealedVault.Approval[](2);
        dup[0] = PQSealedVault.Approval(0, pqPks[0], _mockSign(0, digest));
        dup[1] = PQSealedVault.Approval(0, pqPks[0], _mockSign(0, digest));
        vm.expectRevert(PQSealedVault.BadMember.selector);
        vault.withdrawReservedTokens(recipient, amt, dup, deadline);

        // Bad signature reverts BadSignature
        bytes memory badSig = _mockSign(1, digest);
        badSig[0] = bytes1(uint8(badSig[0]) ^ 0xFF);
        PQSealedVault.Approval[] memory bad = new PQSealedVault.Approval[](2);
        bad[0] = PQSealedVault.Approval(0, pqPks[0], _mockSign(0, digest));
        bad[1] = PQSealedVault.Approval(1, pqPks[1], badSig);
        vm.expectRevert(PQSealedVault.BadSignature.selector);
        vault.withdrawReservedTokens(recipient, amt, bad, deadline);

        // Valid 2-of-3 succeeds
        PQSealedVault.Approval[] memory good = new PQSealedVault.Approval[](2);
        good[0] = PQSealedVault.Approval(0, pqPks[0], _mockSign(0, digest));
        good[1] = PQSealedVault.Approval(1, pqPks[1], _mockSign(1, digest));
        vault.withdrawReservedTokens(recipient, amt, good, deadline);
        assertEq(MockERC20(launcher.token()).balanceOf(recipient), amt);

        // Replaying same approvals reverts BadSignature (pqNonce incremented)
        vm.expectRevert(PQSealedVault.BadSignature.selector);
        vault.withdrawReservedTokens(recipient, amt, good, deadline);
    }

    // ─── 8. Silent Duress Freeze: Indistinguishable Footprint + Freeze/Unfreeze

    function test_SilentDuressFreezeIndistinguishableAndFreezes() public {
        (, PQSealedVault vault) = _launchFullFlow(bytes32(uint256(8)));

        // Fund vault with 500 USD tax -> 200 USD goes to creator treasury
        testUSD.mint(address(vault), 500 ether);
        vault.syncTaxRevenue();
        assertEq(exec.valueOf(euint64.unwrap(vault.encryptedTreasuryBalance())), 200e6);

        uint256 deadline = block.timestamp + 1 hours;

        // Prepare two identical 50 USD withdrawals: #0 (normal) and #1 (duress)
        uint256 idNormal = _prepareWithdrawal(vault, recipient, 50e6, 0, deadline);
        uint256 idDuress = _prepareWithdrawal(vault, recipient, 50e6, 0, deadline);
        uint256 idWhileFrozen = _prepareWithdrawal(vault, recipient, 50e6, 0, deadline);

        // Build normal calldata & execute, recording logs
        bytes memory normalCalldata = _encodeExecuteWithdrawal(vault, idNormal, false, false, deadline);
        vm.recordLogs();
        (bool ok1,) = address(vault).call(normalCalldata);
        assertTrue(ok1);
        Vm.Log[] memory normalLogs = vm.getRecordedLogs();

        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(recipient))), 50e6);
        assertFalse(exec.boolOf(ebool.unwrap(vault.treasuryFrozen())));

        // Build duress calldata (member 1 signals duress=true) & execute, recording logs
        bytes memory duressCalldata = _encodeExecuteWithdrawal(vault, idDuress, false, true, deadline);

        // INDISTINGUISHABILITY CHECKS:
        // 1. Exact same function selector (first 4 bytes)
        assertEq(bytes4(normalCalldata), bytes4(duressCalldata));
        // 2. Exact same calldata byte length
        assertEq(normalCalldata.length, duressCalldata.length);

        vm.recordLogs();
        (bool ok2,) = address(vault).call(duressCalldata);
        assertTrue(ok2);
        Vm.Log[] memory duressLogs = vm.getRecordedLogs();

        // 3. Exact same log count and final WithdrawalExecuted topic0
        assertEq(normalLogs.length, duressLogs.length);
        assertEq(normalLogs[normalLogs.length - 1].topics[0], duressLogs[duressLogs.length - 1].topics[0]);

        // Duress moved encrypted 0, set member-only alert, and froze treasury
        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(recipient))), 50e6); // unchanged!
        assertTrue(exec.boolOf(ebool.unwrap(vault.lastDuressAlert())));
        assertTrue(exec.boolOf(ebool.unwrap(vault.treasuryFrozen())));

        // ACL on duress alert: members' viewKeys can decrypt, outsider cannot
        bytes32 alertHandle = ebool.unwrap(vault.lastDuressAlert());
        assertTrue(acl.isAllowed(alertHandle, viewKeys[0]));
        assertTrue(acl.isAllowed(alertHandle, viewKeys[1]));
        assertFalse(acl.isAllowed(alertHandle, outsider));
        assertFalse(acl.isAllowed(alertHandle, recipient));

        // Subsequent CLEAN withdrawal while frozen still silently moves 0!
        bytes memory whileFrozenCalldata = _encodeExecuteWithdrawal(vault, idWhileFrozen, false, false, deadline);
        (bool ok3,) = address(vault).call(whileFrozenCalldata);
        assertTrue(ok3);
        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(recipient))), 50e6); // still 50!

        // Clean 2-of-3 unfreezeTreasury restores normal withdrawals
        bytes32 uDigest = vault.unfreezeDigest(deadline);
        PQSealedVault.Approval[] memory uApp = new PQSealedVault.Approval[](2);
        uApp[0] = PQSealedVault.Approval(0, pqPks[0], _mockSign(0, uDigest));
        uApp[1] = PQSealedVault.Approval(2, pqPks[2], _mockSign(2, uDigest));
        vault.unfreezeTreasury(uApp, deadline);
        assertFalse(exec.boolOf(ebool.unwrap(vault.treasuryFrozen())));

        // After unfreeze, a new withdrawal moves full 50 USD -> recipient now has 100 USD
        uint256 idAfter = _prepareWithdrawal(vault, recipient, 50e6, 0, deadline);
        bytes memory afterCalldata = _encodeExecuteWithdrawal(vault, idAfter, false, false, deadline);
        (bool ok4,) = address(vault).call(afterCalldata);
        assertTrue(ok4);
        assertEq(exec.valueOf(euint64.unwrap(cUSD.confidentialBalanceOf(recipient))), 100e6);
    }

    // ─── 9. Zama FHE HCU Budget Verification (< 20M total, < 5M depth) ───────

    function test_FheHcuWithinZamaLimits() public {
        PQSealedLauncher launcher = _createLauncher(bytes32(uint256(9)), 1_000e6, 5_000e6, 800e6);
        _wrapFor(alice, 1_000 ether);

        exec.resetCounters();
        vm.prank(alice);
        cUSD.confidentialTransferAndCall(address(launcher), _encUint64(1_000e6), hex"01", "");
        uint256 contribOps = exec.opCount();
        uint256 contribHcu = exec.totalHcu();
        console2.log("contribute ops / HCU:", contribOps, contribHcu);
        assertLt(contribHcu, 5_000_000);

        _wrapFor(bob, 600 ether);
        vm.prank(bob);
        cUSD.confidentialTransferAndCall(address(launcher), _encUint64(600e6), hex"01", "");

        vm.warp(block.timestamp + 1 days + 1);
        exec.resetCounters();
        launcher.closeRaise();
        uint256 closeOps = exec.opCount();
        uint256 closeHcu = exec.totalHcu();
        console2.log("closeRaise ops / HCU:", closeOps, closeHcu);
        assertLt(closeHcu, 5_000_000);

        launcher.finalizeAndLaunch(true, 1_400e6, hex"aa", hex"bb");
        PQSealedVault vault = PQSealedVault(payable(launcher.vault()));
        testUSD.mint(address(vault), 200 ether);
        vault.syncTaxRevenue();

        exec.resetCounters();
        vm.prank(alice);
        vault.claimEncryptedReward();
        uint256 claimOps = exec.opCount();
        uint256 claimHcu = exec.totalHcu();
        console2.log("claimEncryptedReward ops / HCU:", claimOps, claimHcu);
        assertLt(claimHcu, 5_000_000);

        uint256 deadline = block.timestamp + 1 hours;
        uint256 wid = _prepareWithdrawal(vault, recipient, 20e6, 0, deadline);
        bytes memory execCd = _encodeExecuteWithdrawal(vault, wid, false, true, deadline);
        exec.resetCounters();
        (bool ok,) = address(vault).call(execCd);
        assertTrue(ok);
        uint256 execOps = exec.opCount();
        uint256 execHcu = exec.totalHcu();
        console2.log("executeWithdrawal (2-of-3 duress) ops / HCU:", execOps, execHcu);
        assertLt(execHcu, 5_000_000);
    }

    function _prepareWithdrawal(
        PQSealedVault vault,
        address to,
        uint64 amt,
        uint256 member,
        uint256 deadline
    ) internal returns (uint256) {
        externalEuint64 encAmt = _encUint64(amt);
        bytes32 digest = vault.prepareDigest(to, externalEuint64.unwrap(encAmt), deadline, member);
        return vault.prepareWithdrawal(to, encAmt, hex"01", member, pqPks[member], _mockSign(member, digest), deadline);
    }

    function _encodeExecuteWithdrawal(
        PQSealedVault vault,
        uint256 id,
        bool duress0,
        bool duress1,
        uint256 deadline
    ) internal view returns (bytes memory) {
        externalEbool d0 = _encBool(duress0);
        externalEbool d1 = _encBool(duress1);
        bytes32 dig0 = vault.executeDigest(id, deadline, 0, externalEbool.unwrap(d0));
        bytes32 dig1 = vault.executeDigest(id, deadline, 1, externalEbool.unwrap(d1));

        PQSealedVault.DuressApproval[] memory apps = new PQSealedVault.DuressApproval[](2);
        apps[0] = PQSealedVault.DuressApproval(0, pqPks[0], _mockSign(0, dig0), d0, hex"01");
        apps[1] = PQSealedVault.DuressApproval(1, pqPks[1], _mockSign(1, dig1), d1, hex"01");

        return abi.encodeWithSelector(PQSealedVault.executeWithdrawal.selector, id, apps, deadline);
    }
}

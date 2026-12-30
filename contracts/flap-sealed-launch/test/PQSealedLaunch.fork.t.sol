// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/token/ERC20/IERC20.sol";
import {ClonesUpgradeable} from "@openzeppelin-contracts-upgradeable/proxy/ClonesUpgradeable.sol";
import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {FheType} from "@fhevm/solidity/lib/FheType.sol";

import {IPortal} from "src/flap/IPortal.sol";
import {ITokenDock} from "src/flap/ILaunchVaultSpec.sol";
import {LaunchVaultAddresses} from "src/flap/LaunchVaultAddresses.sol";

import {ConfidentialUSD} from "../contracts/ConfidentialUSD.sol";
import {PQSealedLauncher, PQSealedConfig} from "../contracts/PQSealedLauncher.sol";
import {PQSealedLauncherFactory} from "../contracts/PQSealedLauncherFactory.sol";
import {PQSealedVault} from "../contracts/PQSealedVault.sol";
import {PQSealedVaultFactory} from "../contracts/PQSealedVaultFactory.sol";
import {MockFheExecutor, MockAcl, MockKMSVerifier, MockMLDSA65Precompile} from "./mocks/MockFHEVM.sol";

/// @notice Fork test against the LIVE BSC Testnet Flap Direct Launch Portal (0x00004210...0000),
///         real Flap test USD (0x190C989D...0157), and real TokenDockRouter (0x000048E8...0000).
///         Skipped automatically unless BSC_TESTNET_RPC_URL is set.
contract PQSealedLaunchForkTest is Test {
    address constant PORTAL = 0x000042108465206185A077Edc3F3fd2b49060000;
    address constant GUARDIAN = 0x00004d58290854c5E9880F4b5B1993c6Ad8b0000;
    address constant TOKEN_DOCK_ROUTER = 0x000048E888aBf09f690a952E1b386b2D031a0000;
    address constant TOKEN_IMPL = 0x7777c57ff7dc441c1715b2e36fa581c48B782222;
    address constant FLAP_TEST_USD = 0x190C989D5665a0e404B444b53CAE9AbCfb600157;

    address constant ZAMA_ACL = 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36;
    address constant ZAMA_EXEC = 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08;
    address constant ZAMA_KMS = 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB;
    address constant MLDSA65_PRECOMPILE = address(0x71);

    address creator = address(uint160(0xC0DE7701));
    address alice = address(uint160(0xC0DE7702));
    address bob = address(uint160(0xC0DE7703));

    function setUp() public {
        string memory rpc = vm.envOr("BSC_TESTNET_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        require(block.chainid == 97, "Expected BSC testnet (97)");
        assertEq(LaunchVaultAddresses.hub(), PORTAL);
        assertEq(LaunchVaultAddresses.guardian(), GUARDIAN);
        assertEq(LaunchVaultAddresses.tokenDockRouter(), TOKEN_DOCK_ROUTER);
    }

    function _encUint64(uint64 v) internal pure returns (externalEuint64) {
        return externalEuint64.wrap(bytes32((uint256(v) << 80) | (uint256(uint8(FheType.Uint64)) << 8)));
    }

    function _mine7777Salt(uint256 seed) internal pure returns (bytes32 salt, address predicted) {
        for (uint256 i = seed; i < seed + 200_000; ++i) {
            salt = keccak256(abi.encodePacked("PQSL_FORK_", i));
            predicted = ClonesUpgradeable.predictDeterministicAddress(TOKEN_IMPL, salt, PORTAL);
            if (uint160(predicted) & 0xffff == 0x7777) {
                return (salt, predicted);
            }
        }
        revert("Failed to mine 7777 salt");
    }

    function test_ForkRealFlapPortalFullLaunch() public {
        // Etch Zama FHEVM mocks on the fork so KMS public decryption runs synchronously in test
        vm.etch(ZAMA_EXEC, address(new MockFheExecutor()).code);
        vm.etch(ZAMA_ACL, address(new MockAcl()).code);
        vm.etch(ZAMA_KMS, address(new MockKMSVerifier(ZAMA_EXEC, ZAMA_ACL)).code);

        // Verify live 0x71 precompile responds on BSC testnet, then etch mock for deterministic test sigs
        (bool live, bytes memory ans) = MLDSA65_PRECOMPILE.staticcall("");
        console2.log("Live 0x71 precompile on fork ok / len:", live, ans.length);
        if (!live || ans.length != 32) {
            vm.etch(MLDSA65_PRECOMPILE, address(new MockMLDSA65Precompile()).code);
        }

        ConfidentialUSD cUSD = new ConfidentialUSD(FLAP_TEST_USD, "Confidential Flap USD", "cUSD");

        uint64 nonce = vm.getNonce(address(this));
        address predictedLF = vm.computeCreateAddress(address(this), nonce);
        address predictedVF = vm.computeCreateAddress(address(this), nonce + 1);

        // Pass address(0) overrides to PQSealedVaultFactory so it resolves real LaunchVaultAddresses on chain 97!
        PQSealedLauncherFactory lf = new PQSealedLauncherFactory(PORTAL, GUARDIAN, predictedVF, FLAP_TEST_USD);
        PQSealedVaultFactory vf = new PQSealedVaultFactory(address(0), address(0), address(0), predictedLF, FLAP_TEST_USD);
        assertEq(address(lf), predictedLF);
        assertEq(address(vf), predictedVF);

        bytes32[] memory keyHashes = new bytes32[](2);
        address[] memory views = new address[](2);
        keyHashes[0] = keccak256("pk0");
        keyHashes[1] = keccak256("pk1");
        views[0] = address(0x7001);
        views[1] = address(0x7002);

        (bytes32 salt, address predictedToken) = _mine7777Salt(1);
        assertEq(uint160(predictedToken) & 0xffff, 0x7777);

        PQSealedConfig memory cfg = PQSealedConfig({
            name: "PQ Sealed Fork",
            symbol: "PQSF",
            meta: "ipfs://pq-sealed-launch-fork",
            salt: salt,
            quoteToken: FLAP_TEST_USD,
            cUSD: address(cUSD),
            minRaiseScaled: 1_000e6,
            hardCapScaled: 5_000e6,
            walletCapScaled: 1_500e6,
            saleDuration: 1 hours,
            vaultFactory: address(vf),
            contributorBps: 6000,
            pqKeyHashes: keyHashes,
            viewKeys: views,
            pqThreshold: 2
        });

        // Create launcher through the REAL Flap Portal!
        uint256 saltFee = IPortal(PORTAL).SALT_LOCK_FEE();
        vm.deal(creator, 1 ether);
        vm.prank(creator);
        address launcherAddr = IPortal(PORTAL).newLauncher{value: saltFee}(address(lf), abi.encode(cfg));
        PQSealedLauncher launcher = PQSealedLauncher(launcherAddr);

        // Verify real Portal recorded our Launcher under our factory
        assertEq(IPortal(PORTAL).getLauncher(launcherAddr).launcherFactory, address(lf));

        // Deal Flap test USD to Alice and Bob and contribute encrypted cUSD
        deal(FLAP_TEST_USD, alice, 1_200 ether);
        deal(FLAP_TEST_USD, bob, 800 ether);

        vm.startPrank(alice);
        IERC20(FLAP_TEST_USD).approve(address(cUSD), 1_200 ether);
        cUSD.wrap(alice, 1_200 ether);
        cUSD.confidentialTransferAndCall(launcherAddr, _encUint64(1_200e6), hex"01", "");
        vm.stopPrank();

        vm.startPrank(bob);
        IERC20(FLAP_TEST_USD).approve(address(cUSD), 800 ether);
        cUSD.wrap(bob, 800 ether);
        cUSD.confidentialTransferAndCall(launcherAddr, _encUint64(800e6), hex"01", "");
        vm.stopPrank();

        // Close and launch through the REAL Flap Portal!
        vm.warp(block.timestamp + 1 hours + 1);
        launcher.closeRaise();
        launcher.finalizeAndLaunch(true, 2_000e6, hex"aa", hex"bb");

        // Verify real ...7777 token, real pool, real paired PQSealedVault, and real Token Dock deposit!
        assertEq(launcher.token(), predictedToken);
        assertEq(uint160(launcher.token()) & 0xffff, 0x7777);
        assertTrue(launcher.pool() != address(0));

        (address recordedVault, address recordedVf) = IPortal(PORTAL).getLaunchVault(predictedToken);
        assertEq(recordedVault, launcher.vault());
        assertEq(recordedVf, address(vf));
        assertEq(ITokenDock(TOKEN_DOCK_ROUTER).balanceOf(predictedToken, recordedVault), 500_000_000 ether);

        console2.log("Fork launch succeeded! Token:", predictedToken);
        console2.log("Pool:", launcher.pool());
        console2.log("Vault:", recordedVault);
    }
}

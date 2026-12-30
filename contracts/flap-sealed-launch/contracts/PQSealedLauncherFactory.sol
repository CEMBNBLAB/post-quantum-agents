// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {LibClone} from "solady/utils/LibClone.sol";
import {UpgradeableBeacon} from "solady/utils/UpgradeableBeacon.sol";
import {LauncherFactoryBase} from "src/flap/LauncherFactoryBase.sol";
import {LauncherDataSchema, FieldDescriptor} from "src/flap/IVaultSchemas.sol";
import {PQSealedLauncher, PQSealedConfig} from "./PQSealedLauncher.sol";

/// @title PQSealedLauncherFactory
/// @notice Flap Pool Launch lf-v1 factory for PQSealedLauncher beacon proxies.
///         Paired with PQSealedVaultFactory; Guardian-only beacon upgrades.
contract PQSealedLauncherFactory is LauncherFactoryBase {
    address public immutable hub;
    address public immutable guardian;
    address public immutable beacon;
    address public immutable pairedVaultFactory;
    address public immutable supportedQuoteToken;

    uint16 public constant MIN_CONTRIBUTOR_BPS = 1000;
    uint16 public constant MAX_CONTRIBUTOR_BPS = 9000;
    uint256 public constant MAX_SALE_DURATION = 30 days;

    error ZeroAddress();
    error InvalidData();
    error WrongVaultFactory(address got, address expected);
    error UnsupportedQuoteToken(address got, address expected);
    error InvalidContributorBps(uint16 bps);
    error InvalidRaiseBounds();
    error SaleDurationOutOfRange(uint256 duration);
    error EmptyField();
    error InvalidPQMembers();

    event PQSealedLauncherCreated(address indexed launcher, address indexed creator, bytes32 launchSalt);
    event FlapLauncherImplementationUpgraded(address implementation);

    constructor(
        address hub_,
        address guardian_,
        address pairedVaultFactory_,
        address supportedQuoteToken_
    ) {
        if (
            hub_ == address(0) || guardian_ == address(0) || pairedVaultFactory_ == address(0)
                || supportedQuoteToken_ == address(0)
        ) revert ZeroAddress();

        hub = hub_;
        guardian = guardian_;
        pairedVaultFactory = pairedVaultFactory_;
        supportedQuoteToken = supportedQuoteToken_;
        beacon = address(new UpgradeableBeacon(address(this), address(new PQSealedLauncher())));
    }

    function version() external pure returns (string memory) {
        return "lf-v1";
    }

    function _getHub() internal view override returns (address) {
        return hub;
    }

    function _getGuardian() internal view override returns (address) {
        return guardian;
    }

    function _newLauncher(address creator, bytes calldata data) internal override returns (address launcher) {
        PQSealedConfig memory c = abi.decode(data, (PQSealedConfig));
        if (keccak256(abi.encode(c)) != keccak256(data)) revert InvalidData();

        if (c.vaultFactory != pairedVaultFactory) revert WrongVaultFactory(c.vaultFactory, pairedVaultFactory);
        if (c.quoteToken != supportedQuoteToken) revert UnsupportedQuoteToken(c.quoteToken, supportedQuoteToken);
        if (c.cUSD == address(0)) revert ZeroAddress();
        if (c.contributorBps < MIN_CONTRIBUTOR_BPS || c.contributorBps > MAX_CONTRIBUTOR_BPS) {
            revert InvalidContributorBps(c.contributorBps);
        }
        if (c.minRaiseScaled == 0 || c.hardCapScaled < c.minRaiseScaled || c.walletCapScaled == 0) {
            revert InvalidRaiseBounds();
        }
        if (c.saleDuration == 0 || c.saleDuration > MAX_SALE_DURATION) {
            revert SaleDurationOutOfRange(c.saleDuration);
        }
        if (bytes(c.name).length == 0 || bytes(c.symbol).length == 0 || c.salt == bytes32(0)) {
            revert EmptyField();
        }
        if (
            c.pqKeyHashes.length < 2 || c.pqKeyHashes.length > 5
                || c.viewKeys.length != c.pqKeyHashes.length
                || c.pqThreshold < 2 || c.pqThreshold > c.pqKeyHashes.length
        ) revert InvalidPQMembers();

        launcher = LibClone.deployDeterministicERC1967BeaconProxy(beacon, c.salt);
        PQSealedLauncher(launcher).initialize{value: msg.value}(hub, guardian, creator, c);
        emit PQSealedLauncherCreated(launcher, creator, c.salt);
    }

    function upgradeVaultImplementation(address newImplementation) external override onlyGuardian {
        UpgradeableBeacon(beacon).upgradeTo(newImplementation);
        emit FlapLauncherImplementationUpgraded(newImplementation);
    }

    function beaconImplementation() external view returns (address) {
        return UpgradeableBeacon(beacon).implementation();
    }

    function launcherDataSchema() external pure override returns (LauncherDataSchema memory schema) {
        schema.description =
            "PQ Sealed Launch: Zama FHE encrypted raise on Flap Pool Launch paired with a BEP-736 ML-DSA-65 post-quantum creator treasury vault with silent duress freeze.";
        FieldDescriptor[] memory f = new FieldDescriptor[](10);
        f[0] = FieldDescriptor("name", "string", "Token name", 0);
        f[1] = FieldDescriptor("symbol", "string", "Token symbol", 0);
        f[2] = FieldDescriptor("meta", "string", "Metadata URI", 0);
        f[3] = FieldDescriptor("salt", "bytes32", "Vanity-mined launch salt ending in 7777", 0);
        f[4] = FieldDescriptor("quoteToken", "address", "Flap-enabled ERC-20 quote token", 0);
        f[5] = FieldDescriptor("cUSD", "address", "ConfidentialUSD wrapper address", 0);
        f[6] = FieldDescriptor("minRaiseScaled", "uint64", "Minimum raise (6-decimal scaled)", 6);
        f[7] = FieldDescriptor("hardCapScaled", "uint64", "Hard cap (6-decimal scaled)", 6);
        f[8] = FieldDescriptor("walletCapScaled", "uint64", "Encrypted per-wallet cap (6-decimal scaled)", 6);
        f[9] = FieldDescriptor("contributorBps", "uint16", "Contributors' share of tax revenue (1000-9000)", 0);
        schema.fields = f;
    }
}

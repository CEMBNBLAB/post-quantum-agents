// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {LibClone} from "solady/utils/LibClone.sol";
import {UpgradeableBeacon} from "solady/utils/UpgradeableBeacon.sol";
import {IPortalTypes, IPortal} from "src/flap/IPortal.sol";
import {Distribution, DistributionTarget} from "src/flap/Distribution.sol";
import {DirectLaunchVaultFactoryBase} from "src/flap/DirectLaunchVaultFactoryBase.sol";
import {VaultDataSchema, FieldDescriptor, FactoryPolicy} from "src/flap/IVaultSchemas.sol";
import {PQSealedVault, IPQSealedLauncher} from "./PQSealedVault.sol";

/// @title PQSealedVaultFactory
/// @notice Flap Pool Launch pl-v1 factory for PQSealedVault beacon proxies.
///         Only accepts launches initiated by the paired PQSealedLauncherFactory.
contract PQSealedVaultFactory is DirectLaunchVaultFactoryBase {
    address public immutable hubOverride;
    address public immutable guardianOverride;
    address public immutable tokenDockRouterOverride;
    address public immutable launcherFactory;
    address public immutable supportedQuoteToken;
    address public immutable beacon;

    uint16 public constant VAULT_SLOT_BPS = 8000;
    uint16 public constant MIN_CONTRIBUTOR_BPS = 1000;
    uint16 public constant MAX_CONTRIBUTOR_BPS = 9000;

    error NotFromLauncherFactory(address caller);
    error VaultDataLauncherMismatch(address expected, address got);
    error InvalidContributorBps(uint16 bps);
    error VaultSlotBpsMismatch(uint16 got, uint16 expected);
    error ReserveMustTargetVault();
    error LauncherNotLaunching(address launcher);

    event PQSealedVaultCreated(address indexed vault, address indexed token, address indexed launcher);
    event FlapVaultImplementationUpgraded(address implementation);

    /// @param hub_ Optional override for local unit tests; pass address(0) on BSC to use LaunchVaultAddresses.hub().
    /// @param guardian_ Optional override for local unit tests; pass address(0) on BSC to use LaunchVaultAddresses.guardian().
    /// @param tokenDockRouter_ Optional override for local unit tests; pass address(0) on BSC to use LaunchVaultAddresses.tokenDockRouter().
    constructor(
        address hub_,
        address guardian_,
        address tokenDockRouter_,
        address launcherFactory_,
        address supportedQuoteToken_
    ) {
        if (launcherFactory_ == address(0) || supportedQuoteToken_ == address(0)) revert ZeroAddress();
        hubOverride = hub_;
        guardianOverride = guardian_;
        tokenDockRouterOverride = tokenDockRouter_;
        launcherFactory = launcherFactory_;
        supportedQuoteToken = supportedQuoteToken_;
        beacon = address(new UpgradeableBeacon(address(this), address(new PQSealedVault())));
    }

    function version() external pure returns (string memory) {
        return "pl-v1";
    }

    function factorySpecVersion() public pure override returns (string memory) {
        return "pl-v1";
    }

    function _getHub() internal view override returns (address) {
        return hubOverride != address(0) ? hubOverride : super._getHub();
    }

    function _getGuardian() internal view override returns (address) {
        return guardianOverride != address(0) ? guardianOverride : super._getGuardian();
    }

    /// @inheritdoc DirectLaunchVaultFactoryBase
    function newVault(address token, address creator, uint8 launchKind, bytes calldata launchParams)
        external
        override
        onlyHub
        returns (address vault)
    {
        (IPortalTypes.CreateTaxTokenParams memory p, Distribution memory d, bytes memory vaultData) =
            _validateLaunch(token, creator, launchKind, launchParams);

        if (d.target != DistributionTarget.VAULT || d.amount == 0) revert ReserveMustTargetVault();

        if (IPortal(_getHub()).getLauncher(creator).launcherFactory != launcherFactory) {
            revert NotFromLauncherFactory(creator);
        }

        if (p.quoteToken != supportedQuoteToken) revert UnsupportedQuoteToken(p.quoteToken);

        uint16 slotBps = _vaultSlotBps(p.feeConfigs);
        if (slotBps != VAULT_SLOT_BPS) revert VaultSlotBpsMismatch(slotBps, VAULT_SLOT_BPS);

        (
            address namedLauncher,
            address cUSD_,
            uint16 contributorBps_,
            bytes32[] memory pqKeyHashes_,
            address[] memory viewKeys_,
            uint256 pqThreshold_
        ) = abi.decode(vaultData, (address, address, uint16, bytes32[], address[], uint256));

        if (namedLauncher != creator) revert VaultDataLauncherMismatch(creator, namedLauncher);
        if (contributorBps_ < MIN_CONTRIBUTOR_BPS || contributorBps_ > MAX_CONTRIBUTOR_BPS) {
            revert InvalidContributorBps(contributorBps_);
        }
        if (!IPQSealedLauncher(creator).launching()) revert LauncherNotLaunching(creator);

        vault = LibClone.deployDeterministicERC1967BeaconProxy(beacon, bytes32(uint256(uint160(token))));
        PQSealedVault(payable(vault)).initialize(
            hubOverride,
            guardianOverride,
            tokenDockRouterOverride,
            token,
            p.quoteToken,
            cUSD_,
            creator,
            contributorBps_,
            pqKeyHashes_,
            viewKeys_,
            pqThreshold_
        );
        emit PQSealedVaultCreated(vault, token, creator);
    }

    function upgradeVaultImplementation(address newImplementation) external override onlyGuardian {
        UpgradeableBeacon(beacon).upgradeTo(newImplementation);
        emit FlapVaultImplementationUpgraded(newImplementation);
    }

    function beaconImplementation() external view returns (address) {
        return UpgradeableBeacon(beacon).implementation();
    }

    function _vaultSlotBps(IPortalTypes.FeeConfig[] memory fees) internal view returns (uint16) {
        for (uint256 i; i < fees.length; ++i) {
            if (fees[i].feeType != IPortalTypes.FeeSlotType.VAULT) continue;
            IPortalTypes.FeeConfigVault memory v = abi.decode(fees[i].configData, (IPortalTypes.FeeConfigVault));
            if (v.vaultFactory == address(this)) return fees[i].bps;
        }
        return 0;
    }

    function isQuoteTokenSupported(address quoteToken) public view override returns (bool) {
        return quoteToken == supportedQuoteToken;
    }

    function vaultDataSchema() public pure override returns (VaultDataSchema memory schema) {
        schema.description =
            "PQSealedVault: paired with PQSealedLauncher. Splits tax into encrypted contributor rewards and a BEP-736 ML-DSA-65 post-quantum creator treasury with silent duress freeze.";
        schema.fields = new FieldDescriptor[](6);
        schema.fields[0] = FieldDescriptor("launcher", "address", "Launching PQSealedLauncher address", 0);
        schema.fields[1] = FieldDescriptor("cUSD", "address", "ConfidentialUSD wrapper address", 0);
        schema.fields[2] = FieldDescriptor("contributorBps", "uint16", "Contributors share in bps (1000-9000)", 0);
        schema.fields[3] = FieldDescriptor("pqKeyHashes", "bytes32[]", "2-5 ML-DSA-65 public key hashes", 0);
        schema.fields[4] = FieldDescriptor("viewKeys", "address[]", "Member ECDSA view keys for encrypted alerts", 0);
        schema.fields[5] = FieldDescriptor("pqThreshold", "uint256", "M-of-N ML-DSA-65 signature threshold", 0);
    }

    function tokenCreationPolicies() public view override returns (FactoryPolicy[] memory policies) {
        policies = new FactoryPolicy[](3);
        policies[0] = FactoryPolicy({
            target: "quoteToken",
            operator: "eq",
            value: abi.encode(supportedQuoteToken),
            description: "Configured ERC-20 quote token only."
        });
        policies[1] = FactoryPolicy({
            target: "vaultSlotBps",
            operator: "eq",
            value: abi.encode(uint256(VAULT_SLOT_BPS)),
            description: "VAULT fee slot must be 8000 bps (80%)."
        });
        policies[2] = FactoryPolicy({
            target: "distribution.target",
            operator: "eq",
            value: abi.encode(uint8(DistributionTarget.VAULT)),
            description: "Reserved token supply must target VAULT."
        });
    }
}

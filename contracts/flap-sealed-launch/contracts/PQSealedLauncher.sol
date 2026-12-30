// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Initializable} from "@openzeppelin-contracts-upgradeable/proxy/utils/Initializable.sol";
import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";

import {IPortalTypes, IPortal} from "src/flap/IPortal.sol";
import {LauncherBase} from "src/flap/LauncherBase.sol";
import {Distribution, DistributionTarget} from "src/flap/Distribution.sol";
import {LaunchExtensionHelper} from "src/flap/LaunchExtensionHelper.sol";
import {LauncherDescription} from "src/flap/LauncherHelper.sol";
import {ConfidentialUSD, IConfidentialReceiver} from "./ConfidentialUSD.sol";

/// @notice Launch configuration passed through Portal.newLauncher(factory, abi.encode(PQSealedConfig)).
struct PQSealedConfig {
    string name;
    string symbol;
    string meta;
    bytes32 salt;
    address quoteToken;
    address cUSD;
    uint64 minRaiseScaled;
    uint64 hardCapScaled;
    uint64 walletCapScaled;
    uint256 saleDuration;
    address vaultFactory;
    uint16 contributorBps;
    bytes32[] pqKeyHashes;
    address[] viewKeys;
    uint256 pqThreshold;
}

/// @title PQSealedLauncher
/// @notice Flap Pool Launch lf-v1 Launcher with Zama FHE encrypted raise, pro-rata settlement,
///         private allocation proofs, KMS-verified unwrap, timeout escape hatch, and paired
///         BEP-736 post-quantum creator treasury vault.
contract PQSealedLauncher is Initializable, LauncherBase, IConfidentialReceiver {
    using SafeTransferLib for address;

    enum State {
        OPEN,
        CLOSING,
        LAUNCHED,
        FAILED
    }

    uint256 public constant TOTAL_SUPPLY = 1_000_000_000 ether;
    uint256 public constant POOL_TOKEN = 500_000_000 ether;
    uint256 public constant RESERVED_TOKEN = 500_000_000 ether;
    uint256 public constant SCALE = 1e12;
    uint16 public constant VAULT_SLOT_BPS = 8000;
    uint16 public constant DEFLATION_SLOT_BPS = 2000;
    uint256 public constant UNWRAP_TIMEOUT = 1 hours;

    address public hub;
    address public guardian;
    address public creator;
    address public vaultFactory;
    address public quoteToken;
    address public cUSD;

    string public name;
    string public symbol;
    string public meta;
    bytes32 public launchSalt;

    uint256 public saleDeadline;
    uint256 public minRaiseWei;
    uint16 public contributorBps;

    // PQ vault config forwarded in vaultData during launchTaxTokenV2
    bytes32[] private _pqKeyHashes;
    address[] private _viewKeys;
    uint256 public pqThreshold;

    // Encrypted raise parameters & accounting (all euint64 in 6-decimal scaled units)
    euint64 private _encryptedMinRaise;
    euint64 private _encryptedHardCap;
    euint64 private _encryptedWalletCap;
    euint64 private _encryptedTotalRaised;

    mapping(address => euint64) private _encryptedContrib;
    mapping(address => euint64) private _encryptedExcess;
    mapping(address => bool) public hasContributed;
    mapping(address => bool) public refunded;
    mapping(address => bool) public excessClaimed;

    // Settlement & launch state
    State public state;
    bool public launching;
    uint256 public closeTimestamp;
    uint256 public unwrapRequestId;
    ebool public closeMetMin;
    euint64 public closeAcceptedTotal;
    uint64 public finalAcceptedTotal;

    address public token;
    address public pool;
    address public vault;

    // Private allocation proofs: proofId -> ebool (readable only by contributor + chosen verifier)
    ebool[] private _allocationProofs;

    event EncryptedContribution(address indexed contributor);
    event RaiseClosing(uint256 indexed unwrapRequestId, bytes32 metMinHandle, bytes32 acceptedTotalHandle);
    event RaiseFailed();
    event StalledCloseCancelled(uint256 indexed unwrapRequestId);
    event Launched(address indexed token, address indexed pool, address indexed vault, uint64 acceptedTotalScaled);
    event RefundClaimed(address indexed contributor);
    event ExcessClaimed(address indexed contributor);
    event AllocationProved(uint256 indexed proofId, address indexed contributor, address indexed verifier);

    error InsufficientSaltLockFee();
    error InvalidState();
    error SaleStillOpen();
    error SaleEnded();
    error OnlyCUSD();
    error AlreadyClaimed();
    error NoContribution();
    error TimeoutNotReached();
    error ZeroAddress();
    error OnlyVault();
    error RefundTransferFailed();

    constructor() {
        _disableInitializers();
    }

    function initialize(
        address hub_,
        address guardian_,
        address creator_,
        PQSealedConfig calldata cfg
    ) external payable initializer {
        hub = hub_;
        guardian = guardian_;
        creator = creator_;
        vaultFactory = cfg.vaultFactory;
        quoteToken = cfg.quoteToken;
        cUSD = cfg.cUSD;

        name = cfg.name;
        symbol = cfg.symbol;
        meta = cfg.meta;
        launchSalt = cfg.salt;
        saleDeadline = block.timestamp + cfg.saleDuration;
        minRaiseWei = uint256(cfg.minRaiseScaled) * SCALE;
        contributorBps = cfg.contributorBps;
        pqThreshold = cfg.pqThreshold;

        for (uint256 i; i < cfg.pqKeyHashes.length; ++i) {
            _pqKeyHashes.push(cfg.pqKeyHashes[i]);
            _viewKeys.push(cfg.viewKeys[i]);
        }

        FHE.setCoprocessor(ZamaConfig.getCoprocessorConfig());

        _encryptedMinRaise = FHE.asEuint64(cfg.minRaiseScaled);
        _encryptedHardCap = FHE.asEuint64(cfg.hardCapScaled);
        _encryptedWalletCap = FHE.asEuint64(cfg.walletCapScaled);
        _encryptedTotalRaised = FHE.asEuint64(0);
        FHE.allowThis(_encryptedMinRaise);
        FHE.allowThis(_encryptedHardCap);
        FHE.allowThis(_encryptedWalletCap);
        FHE.allowThis(_encryptedTotalRaised);

        uint256 fee = IPortal(hub_).SALT_LOCK_FEE();
        if (msg.value < fee) revert InsufficientSaltLockFee();
        IPortal(hub_).lockSalt{value: fee}(cfg.salt, 0);

        uint256 excess = msg.value - fee;
        if (excess > 0) {
            (bool ok,) = creator_.call{value: excess}("");
            if (!ok) revert RefundTransferFailed();
        }
    }

    function _getHub() internal view override returns (address) {
        return hub;
    }

    function _getGuardian() internal view override returns (address) {
        return guardian;
    }

    function _description() internal view override returns (LauncherDescription memory d) {
        d.titleZh = unicode"后量子加密发射";
        d.titleEn = "PQ Sealed Launch";
        d.summaryZh = unicode"使用 Zama FHE 全程加密认购金额，达标后在 Flap Pool Launch 自动发射，税收与保留金库由 BEP-736 后量子多签与静默胁迫冻结保护。";
        d.summaryEn = "Encrypted raise powered by Zama FHE on Flap Pool Launch, paired with a BEP-736 ML-DSA-65 post-quantum creator treasury vault with silent duress freeze.";
        d.name = name;
        d.symbol = symbol;
        d.quoteToken = quoteToken;
        d.targetRaise = minRaiseWei;
        d.poolTokenRatio = 0.5 ether;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Encrypted Contributions (Zama FHE)
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Contribute encrypted cUSD using operator approval on ConfidentialUSD.
    function contribute(externalEuint64 encAmount, bytes calldata inputProof) external {
        if (state != State.OPEN) revert InvalidState();
        if (block.timestamp >= saleDeadline) revert SaleEnded();

        euint64 amt = FHE.fromExternal(encAmount, inputProof);
        FHE.allowThis(amt);
        FHE.allowTransient(amt, cUSD);
        euint64 received = ConfidentialUSD(cUSD).confidentialTransferFrom(msg.sender, address(this), amt);
        _recordContribution(msg.sender, received);
    }

    /// @inheritdoc IConfidentialReceiver
    function onConfidentialTransferReceived(
        address,
        address from,
        euint64 amount,
        bytes calldata
    ) external override returns (ebool) {
        if (msg.sender != cUSD) revert OnlyCUSD();
        if (state != State.OPEN) revert InvalidState();
        if (block.timestamp >= saleDeadline) revert SaleEnded();

        _recordContribution(from, amount);
        ebool ok = FHE.asEbool(true);
        FHE.allowTransient(ok, cUSD);
        return ok;
    }

    function _recordContribution(address contributor, euint64 amount) private {
        euint64 prev = _encryptedContrib[contributor];
        euint64 prevSum = FHE.isInitialized(prev) ? prev : FHE.asEuint64(0);
        euint64 candidate = FHE.add(prevSum, amount);
        euint64 capped = FHE.min(candidate, _encryptedWalletCap);
        euint64 accepted = FHE.sub(capped, prevSum);
        euint64 excess = FHE.sub(amount, accepted);

        _encryptedContrib[contributor] = capped;
        euint64 prevExcess = _encryptedExcess[contributor];
        euint64 newExcess = FHE.isInitialized(prevExcess) ? FHE.add(prevExcess, excess) : excess;
        _encryptedExcess[contributor] = newExcess;

        _encryptedTotalRaised = FHE.add(_encryptedTotalRaised, accepted);
        hasContributed[contributor] = true;

        FHE.allowThis(capped);
        FHE.allow(capped, contributor);
        FHE.allowThis(newExcess);
        FHE.allow(newExcess, contributor);
        FHE.allowThis(_encryptedTotalRaised);

        emit EncryptedContribution(contributor);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Close, KMS Unwrap, Launch, and Timeout Escape Hatch
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Close the encrypted raise after saleDeadline.
    ///         If minimum raise is missed, acceptedTotal is 0 and the real total raised stays sealed.
    function closeRaise() external {
        if (state != State.OPEN) revert InvalidState();
        if (block.timestamp < saleDeadline) revert SaleStillOpen();

        ebool metMin = FHE.ge(_encryptedTotalRaised, _encryptedMinRaise);
        euint64 cappedTotal = FHE.min(_encryptedTotalRaised, _encryptedHardCap);
        euint64 acceptedTotal = FHE.select(metMin, cappedTotal, FHE.asEuint64(0));

        FHE.allowThis(metMin);
        FHE.makePubliclyDecryptable(metMin);
        FHE.allowThis(acceptedTotal);
        FHE.allowTransient(acceptedTotal, cUSD);

        (uint256 reqId, euint64 actualToUnwrap) = ConfidentialUSD(cUSD).requestUnwrap(acceptedTotal);

        state = State.CLOSING;
        closeTimestamp = block.timestamp;
        unwrapRequestId = reqId;
        closeMetMin = metMin;
        closeAcceptedTotal = actualToUnwrap;

        emit RaiseClosing(reqId, ebool.unwrap(metMin), euint64.unwrap(actualToUnwrap));
    }

    /// @notice Finalize with Zama KMS public decryption proofs. Launches via Flap Portal on success,
    ///         or marks FAILED on missed minimum without ever revealing the real total raised.
    function finalizeAndLaunch(
        bool metMinPlain,
        uint64 acceptedTotalPlain,
        bytes calldata metMinProof,
        bytes calldata unwrapProof
    ) external {
        if (state != State.CLOSING) revert InvalidState();

        bytes32[] memory metHandles = new bytes32[](1);
        metHandles[0] = ebool.unwrap(closeMetMin);
        FHE.checkSignatures(metHandles, abi.encode(metMinPlain), metMinProof);

        ConfidentialUSD(cUSD).finalizeUnwrap(unwrapRequestId, acceptedTotalPlain, unwrapProof);

        if (!metMinPlain || acceptedTotalPlain == 0) {
            state = State.FAILED;
            emit RaiseFailed();
            return;
        }

        finalAcceptedTotal = acceptedTotalPlain;
        uint256 poolQuoteWei = uint256(acceptedTotalPlain) * SCALE;

        quoteToken.safeApprove(hub, poolQuoteWei);

        IPortalTypes.CreateTaxTokenParams memory p = _buildParams(poolQuoteWei);
        Distribution memory dist = Distribution({
            target: DistributionTarget.VAULT,
            strategy: address(0),
            amount: uint128(RESERVED_TOKEN),
            configData: ""
        });
        IPortalTypes.CreatorBuyParams memory creatorBuy;

        launching = true;
        (address token_, address pool_) = IPortal(hub).launchTaxTokenV2(p, dist, creatorBuy);
        launching = false;

        state = State.LAUNCHED;
        token = token_;
        pool = pool_;
        (vault,) = IPortal(hub).getLaunchVault(token_);

        emit Launched(token_, pool_, vault, acceptedTotalPlain);
    }

    /// @notice Timeout escape hatch if KMS decryption / unwrap stalls past UNWRAP_TIMEOUT.
    function cancelStalledClose() external {
        if (state != State.CLOSING) revert InvalidState();
        if (block.timestamp < closeTimestamp + UNWRAP_TIMEOUT) revert TimeoutNotReached();

        ConfidentialUSD(cUSD).cancelUnwrap(unwrapRequestId);
        state = State.FAILED;
        emit StalledCloseCancelled(unwrapRequestId);
        emit RaiseFailed();
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Refunds, Excess Claims, Pro-Rata Encrypted Allocation & Private Proofs
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Claim full encrypted refund (contribution + excess) in cUSD if the raise failed.
    function claimRefund() external {
        if (state != State.FAILED) revert InvalidState();
        if (!hasContributed[msg.sender]) revert NoContribution();
        if (refunded[msg.sender]) revert AlreadyClaimed();

        refunded[msg.sender] = true;
        euint64 totalBack = FHE.add(_encryptedContrib[msg.sender], _encryptedExcess[msg.sender]);
        FHE.allowThis(totalBack);
        FHE.allowTransient(totalBack, cUSD);
        ConfidentialUSD(cUSD).confidentialTransfer(msg.sender, totalBack);

        emit RefundClaimed(msg.sender);
    }

    /// @notice Claim any over-cap encrypted excess in cUSD after a successful launch.
    function claimExcess() external {
        if (state != State.LAUNCHED) revert InvalidState();
        if (!hasContributed[msg.sender]) revert NoContribution();
        if (excessClaimed[msg.sender]) revert AlreadyClaimed();

        excessClaimed[msg.sender] = true;
        euint64 ex = _encryptedExcess[msg.sender];
        FHE.allowTransient(ex, cUSD);
        ConfidentialUSD(cUSD).confidentialTransfer(msg.sender, ex);

        emit ExcessClaimed(msg.sender);
    }

    /// @notice Compute a private yes/no proof that caller's accepted contribution >= threshold.
    ///         Only the contributor and their chosen verifier are granted decryption ACL.
    function proveAllocation(uint64 thresholdScaled, address verifier) external returns (uint256 proofId) {
        if (verifier == address(0)) revert ZeroAddress();
        if (!hasContributed[msg.sender]) revert NoContribution();

        ebool ok = FHE.ge(_encryptedContrib[msg.sender], FHE.asEuint64(thresholdScaled));
        FHE.allowThis(ok);
        FHE.allow(ok, msg.sender);
        FHE.allow(ok, verifier);

        proofId = _allocationProofs.length;
        _allocationProofs.push(ok);
        emit AllocationProved(proofId, msg.sender, verifier);
    }

    function allocationProof(uint256 proofId) external view returns (ebool) {
        return _allocationProofs[proofId];
    }

    function encryptedContributionOf(address account) external view returns (euint64) {
        return _encryptedContrib[account];
    }

    function encryptedExcessOf(address account) external view returns (euint64) {
        return _encryptedExcess[account];
    }

    /// @notice Called by the paired PQSealedVault to read a contributor's encrypted stake with transient ACL.
    function getContributionForVault(address contributor) external returns (euint64 contrib) {
        if (msg.sender != vault) revert OnlyVault();
        contrib = _encryptedContrib[contributor];
        if (FHE.isInitialized(contrib)) {
            FHE.allowTransient(contrib, vault);
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Flap Portal Launch Parameters
    // ─────────────────────────────────────────────────────────────────────────

    function _buildParams(uint256 poolQuoteWei) private view returns (IPortalTypes.CreateTaxTokenParams memory p) {
        p.name = name;
        p.symbol = symbol;
        p.meta = meta;
        p.totalSupply = TOTAL_SUPPLY;
        p.salt = launchSalt;
        p.quoteToken = quoteToken;
        p.dexId = 0;
        p.poolQuote = poolQuoteWei;
        p.poolToken = POOL_TOKEN;
        p.buyTaxRate = 300;
        p.sellTaxRate = 500;
        p.taxDuration = 30 days;
        p.antiFarmerDuration = 1 days;
        p.feeConfigs = _feeConfigs();
        p.exemptAddrs = new address[](0);
        (p.extensionID, p.extensionData) = LaunchExtensionHelper.encodeCreator(creator);
    }

    function _feeConfigs() private view returns (IPortalTypes.FeeConfig[] memory fees) {
        fees = new IPortalTypes.FeeConfig[](2);
        fees[0] = IPortalTypes.FeeConfig({
            feeType: IPortalTypes.FeeSlotType.VAULT,
            bps: VAULT_SLOT_BPS,
            configData: abi.encode(
                IPortalTypes.FeeConfigVault({
                    vaultFactory: vaultFactory,
                    vaultData: abi.encode(
                        address(this), cUSD, contributorBps, _pqKeyHashes, _viewKeys, pqThreshold
                    )
                })
            )
        });
        fees[1] = IPortalTypes.FeeConfig({
            feeType: IPortalTypes.FeeSlotType.DEFLATION,
            bps: DEFLATION_SLOT_BPS,
            configData: ""
        });
    }
}

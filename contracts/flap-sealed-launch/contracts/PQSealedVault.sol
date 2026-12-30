// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEbool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Initializable} from "@openzeppelin-contracts-upgradeable/proxy/utils/Initializable.sol";
import {IERC20} from "@openzeppelin/token/ERC20/IERC20.sol";
import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";

import {DirectLaunchVaultBase} from "src/flap/DirectLaunchVaultBase.sol";
import {IStrategy} from "src/flap/IStrategy.sol";
import {ITokenDock} from "src/flap/ILaunchVaultSpec.sol";
import {VaultUISchema, VaultMethodSchema, FieldDescriptor} from "src/flap/IVaultSchemas.sol";
import {ConfidentialUSD} from "./ConfidentialUSD.sol";
import {PQVerify} from "./PQVerify.sol";

interface IPQSealedLauncher {
    function launching() external view returns (bool);
    function finalAcceptedTotal() external view returns (uint64);
    function getContributionForVault(address contributor) external returns (euint64);
}

/// @title PQSealedVault
/// @notice Flap Pool Launch pl-v1 Vault paired with PQSealedLauncher.
///         - Docks 50% reserved supply in Flap Token Dock via TokenDockRouter.
///         - Wraps incoming Flap tax revenue into ConfidentialUSD and splits encrypted rewards to contributors.
///         - Protects creator treasury withdrawals and reserve releases with M-of-N BEP-736 ML-DSA-65 signatures (0x71).
///         - Implements Silent Duress Freeze: duress approvals move encrypted 0, alert members privately,
///           and freeze the encrypted treasury until clean M-of-N unfreeze, with identical on-chain footprint.
contract PQSealedVault is Initializable, DirectLaunchVaultBase, IStrategy {
    using SafeTransferLib for address;

    uint256 public constant SCALE = 1e12;
    uint16 public constant TOTAL_BPS = 10_000;

    bytes32 public constant PREPARE_DOMAIN = keccak256("PQSL_VAULT_PREPARE_V1");
    bytes32 public constant DURESS_WITHDRAW_DOMAIN = keccak256("PQSL_VAULT_DURESS_WITHDRAW_V1");
    bytes32 public constant UNFREEZE_DOMAIN = keccak256("PQSL_VAULT_UNFREEZE_V1");
    bytes32 public constant RESERVE_DOMAIN = keccak256("PQSL_VAULT_RESERVE_V1");

    struct Approval {
        uint256 member;
        bytes publicKey;
        bytes signature;
    }

    struct DuressApproval {
        uint256 member;
        bytes publicKey;
        bytes signature;
        externalEbool duress;
        bytes duressProof;
    }

    struct Withdrawal {
        address to;
        euint64 amount;
        euint64 moved;
        ebool duressTriggered;
        bool executed;
    }

    address public hubOverride;
    address public guardianOverride;
    address public tokenDockRouterOverride;

    address public taxToken;
    address public quoteToken;
    address public cUSD;
    address public launcher;
    uint16 public contributorBps;

    // Token Dock reserve accounting
    bool public distributionInitialized;
    uint256 public reserveAmount;
    uint256 public contributorTokenPool;
    uint256 public creatorReservePool;
    uint256 public creatorReserveWithdrawn;

    // Tax revenue & encrypted contributor rewards
    uint64 public contributorRewardPoolScaled;
    mapping(address => euint64) private _claimedReward;

    // BEP-736 ML-DSA-65 M-of-N creator treasury & silent duress state
    bytes32[] private _pqKeyHashes;
    address[] private _viewKeys;
    uint256 public threshold;
    uint256 public pqNonce;

    euint64 private _encryptedTreasuryBalance;
    ebool private _treasuryFrozen;
    ebool private _lastDuressAlert;

    Withdrawal[] private _withdrawals;

    event TaxRevenueSynced(uint64 totalScaled, uint64 contributorPart, uint64 creatorPart);
    event EncryptedRewardClaimed(address indexed contributor);
    event WithdrawalPrepared(uint256 indexed id, address indexed to, uint256 indexed member);
    event WithdrawalExecuted(uint256 indexed id, address indexed to, uint256 memberMask);
    event TreasuryUnfrozen(uint256 indexed nonce, uint256 memberMask);
    event ReservedTokensWithdrawn(address indexed to, uint256 amount, uint256 memberMask);

    error ZeroAddress();
    error BadMembers();
    error WrongToken(address token);
    error AlreadyInitialized();
    error InvalidAmount();
    error ReceivedLessThanSent(uint256 received, uint256 expected);
    error Expired();
    error BadMember();
    error BadSignature();
    error NotEnoughApprovals();
    error BadWithdrawal();
    error AlreadyExecuted();
    error ReserveExceeded();
    error NoContribution();

    constructor() {
        _disableInitializers();
    }

    receive() external payable {}

    function initialize(
        address hub_,
        address guardian_,
        address tokenDockRouter_,
        address taxToken_,
        address quoteToken_,
        address cUSD_,
        address launcher_,
        uint16 contributorBps_,
        bytes32[] calldata pqKeyHashes_,
        address[] calldata viewKeys_,
        uint256 threshold_
    ) external initializer {
        PQVerify.requirePrecompileLive();

        if (taxToken_ == address(0) || quoteToken_ == address(0) || cUSD_ == address(0) || launcher_ == address(0)) {
            revert ZeroAddress();
        }
        if (
            pqKeyHashes_.length < 2 || pqKeyHashes_.length > 5
                || viewKeys_.length != pqKeyHashes_.length
                || threshold_ < 2 || threshold_ > pqKeyHashes_.length
        ) revert BadMembers();

        for (uint256 i; i < pqKeyHashes_.length; ++i) {
            if (pqKeyHashes_[i] == bytes32(0) || viewKeys_[i] == address(0)) revert BadMembers();
            for (uint256 j; j < i; ++j) {
                if (pqKeyHashes_[i] == pqKeyHashes_[j]) revert BadMembers();
            }
            _pqKeyHashes.push(pqKeyHashes_[i]);
            _viewKeys.push(viewKeys_[i]);
        }

        hubOverride = hub_;
        guardianOverride = guardian_;
        tokenDockRouterOverride = tokenDockRouter_;
        taxToken = taxToken_;
        quoteToken = quoteToken_;
        cUSD = cUSD_;
        launcher = launcher_;
        contributorBps = contributorBps_;
        threshold = threshold_;

        FHE.setCoprocessor(ZamaConfig.getCoprocessorConfig());

        _encryptedTreasuryBalance = FHE.asEuint64(0);
        _treasuryFrozen = FHE.asEbool(false);
        _lastDuressAlert = FHE.asEbool(false);
        _allowMembersUint64(_encryptedTreasuryBalance);
        _allowMembersBool(_treasuryFrozen);
        _allowMembersBool(_lastDuressAlert);
    }

    function version() external pure returns (string memory) {
        return "1.0.0";
    }

    function vaultSpecVersion() external pure returns (string memory) {
        return "pl-v1";
    }

    function _getHub() internal view override returns (address) {
        return hubOverride != address(0) ? hubOverride : super._getHub();
    }

    function _getGuardian() internal view override returns (address) {
        return guardianOverride != address(0) ? guardianOverride : super._getGuardian();
    }

    function _getTokenDockRouter() internal view override returns (address) {
        return tokenDockRouterOverride != address(0) ? tokenDockRouterOverride : super._getTokenDockRouter();
    }

    function description() public pure override returns (string memory) {
        return "PQSealedVault: encrypted contributor tax rewards + BEP-736 ML-DSA-65 post-quantum creator treasury with silent duress freeze.";
    }

    function vaultUISchema() public pure override returns (VaultUISchema memory schema) {
        schema.vaultType = "PQSealedVault";
        schema.description =
            "Encrypted contributor tax rewards (Zama FHE) + BEP-736 ML-DSA-65 post-quantum creator treasury with silent duress freeze.";
        schema.methods = new VaultMethodSchema[](3);

        schema.methods[0].name = "syncTaxRevenue";
        schema.methods[0].description = "Wrap arrived tax revenue into cUSD and split into rewards + PQ treasury.";
        schema.methods[0].isWriteMethod = true;

        schema.methods[1].name = "claimEncryptedReward";
        schema.methods[1].description = "Claim caller's encrypted pro-rata tax reward in cUSD.";
        schema.methods[1].isWriteMethod = true;

        schema.methods[2].name = "contributorRewardPoolScaled";
        schema.methods[2].description = "Total scaled cUSD allocated to contributor rewards.";
        schema.methods[2].outputs = new FieldDescriptor[](1);
        schema.methods[2].outputs[0] = FieldDescriptor("amount", "uint64", "Scaled cUSD (6 decimals)", 6);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Flap IStrategy: Dock Reserved Supply in Token Dock
    // ─────────────────────────────────────────────────────────────────────────

    function initializeDistribution(address token_, uint256 amount, bytes calldata, bytes32)
        external
        override
        onlyHub
    {
        if (token_ != taxToken) revert WrongToken(token_);
        if (distributionInitialized) revert AlreadyInitialized();
        if (amount == 0) revert InvalidAmount();
        distributionInitialized = true;

        uint256 beforeBal = IERC20(token_).balanceOf(address(this));
        token_.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = IERC20(token_).balanceOf(address(this)) - beforeBal;
        if (received != amount) revert ReceivedLessThanSent(received, amount);

        address router = _getTokenDockRouter();
        token_.safeApprove(router, amount);
        ITokenDock(router).deposit(token_, amount);

        reserveAmount = amount;
        contributorTokenPool = (amount * contributorBps) / TOTAL_BPS;
        creatorReservePool = amount - contributorTokenPool;

        emit FlapDistributionInitialized(token_, amount);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Tax Revenue Intake & Encrypted Contributor Reward Claims
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Wraps newly arrived quote-token tax revenue into cUSD and splits between
    ///         encrypted contributor rewards and the PQ-protected creator treasury.
    function syncTaxRevenue() external returns (uint64 scaledAmount) {
        uint256 bal = IERC20(quoteToken).balanceOf(address(this));
        uint256 wrappable = (bal / SCALE) * SCALE;
        if (wrappable == 0) return 0;

        quoteToken.safeApprove(cUSD, wrappable);
        scaledAmount = ConfidentialUSD(cUSD).wrap(address(this), wrappable);

        uint64 contributorPart = uint64((uint256(scaledAmount) * contributorBps) / TOTAL_BPS);
        uint64 creatorPart = scaledAmount - contributorPart;

        contributorRewardPoolScaled += contributorPart;
        _encryptedTreasuryBalance = FHE.add(_encryptedTreasuryBalance, FHE.asEuint64(creatorPart));
        _allowMembersUint64(_encryptedTreasuryBalance);

        emit TaxRevenueSynced(scaledAmount, contributorPart, creatorPart);
    }

    /// @notice Claim caller's encrypted pro-rata share of tax revenue in cUSD.
    function claimEncryptedReward() external {
        euint64 contrib = IPQSealedLauncher(launcher).getContributionForVault(msg.sender);
        if (!FHE.isInitialized(contrib)) revert NoContribution();

        uint64 total = IPQSealedLauncher(launcher).finalAcceptedTotal();
        euint64 entitled = FHE.div(FHE.mul(contrib, contributorRewardPoolScaled), total);
        euint64 prevClaimed = _claimedReward[msg.sender];
        euint64 prev = FHE.isInitialized(prevClaimed) ? prevClaimed : FHE.asEuint64(0);

        ebool hasDelta = FHE.ge(entitled, prev);
        euint64 delta = FHE.select(hasDelta, FHE.sub(entitled, prev), FHE.asEuint64(0));
        euint64 nextClaimed = FHE.select(hasDelta, entitled, prev);

        _claimedReward[msg.sender] = nextClaimed;
        FHE.allowThis(nextClaimed);
        FHE.allow(nextClaimed, msg.sender);
        FHE.allowThis(delta);
        FHE.allow(delta, msg.sender);
        FHE.allowTransient(delta, cUSD);

        ConfidentialUSD(cUSD).confidentialTransfer(msg.sender, delta);
        emit EncryptedRewardClaimed(msg.sender);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // BEP-736 ML-DSA-65 M-of-N Creator Treasury & Silent Duress Freeze
    // ─────────────────────────────────────────────────────────────────────────

    function prepareDigest(address to, bytes32 encAmountHandle, uint256 deadline, uint256 member)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(PREPARE_DOMAIN, block.chainid, address(this), _withdrawals.length, to, encAmountHandle, deadline, member)
        );
    }

    function executeDigest(uint256 id, uint256 deadline, uint256 member, bytes32 duressHandle)
        public
        view
        returns (bytes32)
    {
        Withdrawal storage w = _withdrawals[id];
        return keccak256(
            abi.encode(
                DURESS_WITHDRAW_DOMAIN,
                block.chainid,
                address(this),
                pqNonce,
                id,
                w.to,
                euint64.unwrap(w.amount),
                deadline,
                member,
                duressHandle
            )
        );
    }

    function unfreezeDigest(uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(UNFREEZE_DOMAIN, block.chainid, address(this), pqNonce, deadline));
    }

    function reserveDigest(address to, uint256 amount, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(RESERVE_DOMAIN, block.chainid, address(this), pqNonce, to, amount, deadline));
    }

    function prepareWithdrawal(
        address to,
        externalEuint64 encAmount,
        bytes calldata inputProof,
        uint256 member,
        bytes calldata publicKey,
        bytes calldata signature,
        uint256 deadline
    ) external returns (uint256 id) {
        if (block.timestamp > deadline) revert Expired();
        if (to == address(0)) revert ZeroAddress();
        if (member >= _pqKeyHashes.length) revert BadMember();

        bytes32 digest = prepareDigest(to, externalEuint64.unwrap(encAmount), deadline, member);
        if (!PQVerify.verify(_pqKeyHashes[member], publicKey, digest, signature)) revert BadSignature();

        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        _allowMembersUint64(amount);

        id = _withdrawals.length;
        _withdrawals.push(
            Withdrawal({
                to: to,
                amount: amount,
                moved: FHE.asEuint64(0),
                duressTriggered: FHE.asEbool(false),
                executed: false
            })
        );
        emit WithdrawalPrepared(id, to, member);
    }

    /// @notice Execute a prepared withdrawal with M-of-N ML-DSA-65 approvals carrying encrypted duress bits.
    ///         Normal and duress calls share identical selector, calldata length, and log count.
    ///         If any signer signals duress (or treasury is already frozen), moves encrypted 0,
    ///         sets private member-only duress alert, and freezes the treasury until clean M-of-N unfreeze.
    function executeWithdrawal(uint256 id, DuressApproval[] calldata approvals, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        if (id >= _withdrawals.length) revert BadWithdrawal();
        Withdrawal storage w = _withdrawals[id];
        if (w.executed) revert AlreadyExecuted();
        if (approvals.length < threshold) revert NotEnoughApprovals();

        uint256 seenMask;
        ebool anyDuress = FHE.asEbool(false);

        for (uint256 i; i < approvals.length; ++i) {
            DuressApproval calldata a = approvals[i];
            if (a.member >= _pqKeyHashes.length) revert BadMember();
            uint256 bit = 1 << a.member;
            if ((seenMask & bit) != 0) revert BadMember();
            seenMask |= bit;

            bytes32 digest = executeDigest(id, deadline, a.member, externalEbool.unwrap(a.duress));
            if (!PQVerify.verify(_pqKeyHashes[a.member], a.publicKey, digest, a.signature)) {
                revert BadSignature();
            }

            ebool d = FHE.fromExternal(a.duress, a.duressProof);
            anyDuress = FHE.or(anyDuress, d);
        }

        pqNonce++;
        w.executed = true;

        ebool blocked = FHE.or(_treasuryFrozen, anyDuress);
        ebool canSend = FHE.and(FHE.not(blocked), FHE.le(w.amount, _encryptedTreasuryBalance));
        euint64 toSend = FHE.select(canSend, w.amount, FHE.asEuint64(0));

        _treasuryFrozen = blocked;
        _lastDuressAlert = anyDuress;
        _encryptedTreasuryBalance = FHE.sub(_encryptedTreasuryBalance, toSend);
        w.moved = toSend;
        w.duressTriggered = anyDuress;

        _allowMembersBool(_treasuryFrozen);
        _allowMembersBool(_lastDuressAlert);
        _allowMembersUint64(_encryptedTreasuryBalance);
        _allowMembersUint64(toSend);
        FHE.allow(toSend, w.to);
        FHE.allowTransient(toSend, cUSD);

        ConfidentialUSD(cUSD).confidentialTransfer(w.to, toSend);
        emit WithdrawalExecuted(id, w.to, seenMask);
    }

    /// @notice Clean M-of-N ML-DSA-65 quorum unfreezes the encrypted treasury after a duress event.
    function unfreezeTreasury(Approval[] calldata approvals, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        bytes32 digest = unfreezeDigest(deadline);
        uint256 seenMask = _verifyCleanApprovals(digest, approvals);

        pqNonce++;
        _treasuryFrozen = FHE.asEbool(false);
        _lastDuressAlert = FHE.asEbool(false);
        _allowMembersBool(_treasuryFrozen);
        _allowMembersBool(_lastDuressAlert);

        emit TreasuryUnfrozen(pqNonce, seenMask);
    }

    /// @notice M-of-N ML-DSA-65 release of creator reserved tokens from Flap Token Dock.
    function withdrawReservedTokens(
        address to,
        uint256 amount,
        Approval[] calldata approvals,
        uint256 deadline
    ) external {
        if (block.timestamp > deadline) revert Expired();
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0 || creatorReserveWithdrawn + amount > creatorReservePool) revert ReserveExceeded();

        bytes32 digest = reserveDigest(to, amount, deadline);
        uint256 seenMask = _verifyCleanApprovals(digest, approvals);

        pqNonce++;
        creatorReserveWithdrawn += amount;
        ITokenDock(_getTokenDockRouter()).withdraw(taxToken, amount, to);

        emit ReservedTokensWithdrawn(to, amount, seenMask);
    }

    function _verifyCleanApprovals(bytes32 digest, Approval[] calldata approvals) private view returns (uint256 seenMask) {
        if (approvals.length < threshold) revert NotEnoughApprovals();
        for (uint256 i; i < approvals.length; ++i) {
            Approval calldata a = approvals[i];
            if (a.member >= _pqKeyHashes.length) revert BadMember();
            uint256 bit = 1 << a.member;
            if ((seenMask & bit) != 0) revert BadMember();
            seenMask |= bit;

            if (!PQVerify.verify(_pqKeyHashes[a.member], a.publicKey, digest, a.signature)) {
                revert BadSignature();
            }
        }
    }

    function _allowMembersUint64(euint64 v) private {
        FHE.allowThis(v);
        for (uint256 i; i < _viewKeys.length; ++i) {
            FHE.allow(v, _viewKeys[i]);
        }
    }

    function _allowMembersBool(ebool v) private {
        FHE.allowThis(v);
        for (uint256 i; i < _viewKeys.length; ++i) {
            FHE.allow(v, _viewKeys[i]);
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Views
    // ─────────────────────────────────────────────────────────────────────────

    function memberCount() external view returns (uint256) {
        return _pqKeyHashes.length;
    }

    function pqKeyHash(uint256 index) external view returns (bytes32) {
        return _pqKeyHashes[index];
    }

    function viewKey(uint256 index) external view returns (address) {
        return _viewKeys[index];
    }

    function encryptedTreasuryBalance() external view returns (euint64) {
        return _encryptedTreasuryBalance;
    }

    function treasuryFrozen() external view returns (ebool) {
        return _treasuryFrozen;
    }

    function lastDuressAlert() external view returns (ebool) {
        return _lastDuressAlert;
    }

    function withdrawalInfo(uint256 id)
        external
        view
        returns (address to, euint64 amount, euint64 moved, ebool duressTriggered, bool executed)
    {
        Withdrawal storage w = _withdrawals[id];
        return (w.to, w.amount, w.moved, w.duressTriggered, w.executed);
    }
}

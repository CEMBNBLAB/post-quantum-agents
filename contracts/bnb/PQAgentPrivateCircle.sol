// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEbool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// ERC-7984 confidential token, reduced to what the vault uses.
interface IConfidentialToken {
    function confidentialBalanceOf(address account) external view returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}

/// @title PQAgentPrivateCircle
/// @notice A shared vault whose balance, payment amounts, spending limit, sealed counter-offers,
///         silent duress bits, hidden voting weights, and private funding proofs stay encrypted
///         (Zama FHE, ERC-7984), and whose actions need ML-DSA-65 signatures (BEP-736).
/// @dev UNAUDITED. Chain 97, or 56 once its precompile is live.
///      Private: balance, amounts, spending limit, over-limit flag, individual counter-offer ceilings,
///               per-approval duress bits, duressTriggered flag, hidden member weights & quorum,
///               and recipient-only funding proof.
///      Public: members, recipients, timing, who signed, who submitted an offer, and retry count.
///      Payment authority is post-quantum; the "view keys" that may decrypt are ordinary ECDSA addresses.
///      The number of members is fixed (2-5); `threshold` members can replace a key.
contract PQAgentPrivateCircle {
    address private constant MLDSA65VERIFY = address(0x71);

    bytes32 public constant DOMAIN = keccak256("PQA_PRIVATE_PAYMENT_V1");
    bytes32 public constant DURESS_PAYMENT_DOMAIN = keccak256("PQA_PRIVATE_PAYMENT_V6");
    bytes32 public constant PREPARE_DOMAIN = keccak256("PQA_PRIVATE_PREPARE_V1");
    bytes32 public constant ROTATE_DOMAIN = keccak256("PQA_PRIVATE_ROTATE_V1");
    bytes32 public constant PREPARE_LIMIT_DOMAIN = keccak256("PQA_PRIVATE_PREPARE_LIMIT_V1");
    bytes32 public constant ACTIVATE_LIMIT_DOMAIN = keccak256("PQA_PRIVATE_ACTIVATE_LIMIT_V1");
    bytes32 public constant CLEAR_LIMIT_DOMAIN = keccak256("PQA_PRIVATE_CLEAR_LIMIT_V1");
    bytes32 public constant OFFER_DOMAIN = keccak256("PQA_PRIVATE_OFFER_V1");
    bytes32 public constant SETTLE_OFFERS_DOMAIN = keccak256("PQA_PRIVATE_SETTLE_OFFERS_V1");
    bytes32 public constant DURESS_SETTLE_DOMAIN = keccak256("PQA_PRIVATE_SETTLE_OFFERS_V6");
    bytes32 public constant PREPARE_WEIGHTS_DOMAIN = keccak256("PQA_PRIVATE_PREPARE_WEIGHTS_V1");
    bytes32 public constant ACTIVATE_WEIGHTS_DOMAIN = keccak256("PQA_PRIVATE_ACTIVATE_WEIGHTS_V1");
    bytes32 public constant CLEAR_WEIGHTS_DOMAIN = keccak256("PQA_PRIVATE_CLEAR_WEIGHTS_V1");

    struct Approval {
        uint256 member;
        bytes publicKey;
        bytes signature;
    }

    /// @notice Payment/settlement approval carrying an encrypted duress bit bound to the ML-DSA-65 signature.
    struct DuressApproval {
        uint256 member;
        bytes publicKey;
        bytes signature;
        externalEbool duress;
        bytes duressProof;
    }

    struct Payment {
        address to;
        euint64 amount;
        /// What the token really moved: zero if blocked by limit, duress, hidden quorum, or insufficient balance.
        euint64 moved;
        /// Encrypted flag: true if execution was blocked by spending limit or hidden quorum (and not duress).
        ebool needsMore;
        /// Encrypted flag: true if any approving member set their silent duress bit. Decryptable by members only.
        ebool duressTriggered;
        /// Encrypted yes/no that vault balance >= amount. Decryptable by payment recipient and vault members only.
        ebool fundedProof;
        /// 0 = open, 1 = normal-tier attempted (retryable with highThreshold), 2 = finalized.
        uint8 stage;
        /// Bitmask of members who submitted a sealed counter-offer on this payment.
        uint8 offeredMask;
        /// Count of members who submitted a sealed counter-offer.
        uint8 offerCount;
    }

    struct WeightProposal {
        euint64[] weights;
        euint64 quorum;
    }

    bytes32[] private keys;
    address[] private viewers;
    Payment[] private payments;
    uint256 public threshold;
    uint256 public nonce;
    address public token;

    /// Member signatures already used to create a payment, limit, or weight proposal slot.
    mapping(bytes32 => bool) private prepared;

    /// Encrypted per-payment spending limit: payments above this require highThreshold() approvals.
    euint64 private spendingLimit;
    bool public limitSet;
    euint64[] private pendingLimits;

    /// Optional Hidden Voting Weights mode: encrypted per-member weights and encrypted quorum.
    bool public weightedMode;
    euint64[] private memberWeights;
    euint64 private weightQuorum;
    WeightProposal[] private pendingWeights;

    /// Sealed counter-offer ceilings: offers[paymentId][member]. Only decryptable by that member.
    mapping(uint256 => mapping(uint256 => euint64)) private offers;

    event Rotated(uint256 indexed nonce, uint256 indexed member, bytes32 keyHash, address viewer, uint256 memberMask);
    event Prepared(uint256 indexed id, address indexed to);
    event Paid(uint256 indexed id, address indexed to, uint256 memberMask);
    event LimitProposed(uint256 indexed proposalId, uint256 indexed member);
    event LimitUpdated(uint256 indexed nonce, bool enabled, uint256 memberMask);
    event Offered(uint256 indexed id, uint256 indexed member);
    event OffersSettled(uint256 indexed id, address indexed to, uint8 offeredMask, uint256 memberMask);
    event WeightsProposed(uint256 indexed proposalId, uint256 indexed member);
    event WeightsUpdated(uint256 indexed nonce, bool enabled, uint256 memberMask);
    event FundingProved(uint256 indexed id, address indexed to);

    error UnsupportedChain();
    error BadMembers();
    error Expired();
    error NotEnoughApprovals();
    error BadMember();
    error BadSignature();
    error AlreadySent();
    error AlreadyPrepared();
    error BadRecipient();
    error BadPayment();
    error BadProposal();
    error AlreadyOffered();
    error NoHigherThreshold();
    error BadWeights();

    constructor(bytes32[] memory keyHashes, address[] memory viewKeys, uint256 threshold_, address token_) {
        // Elsewhere 0x71 is missing or is something else (ArbWasm on Arbitrum chains), which would lock funds.
        // On 56 it exists only after the Hooke fork: an active precompile answers empty input with 32 bytes.
        if (block.chainid != 97 && block.chainid != 56) revert UnsupportedChain();
        (bool live, bytes memory answer) = MLDSA65VERIFY.staticcall("");
        if (!live || answer.length != 32) revert UnsupportedChain();
        if (
            keyHashes.length < 2 || keyHashes.length > 5 || viewKeys.length != keyHashes.length
                || threshold_ < 2 || threshold_ > keyHashes.length || token_ == address(0)
        ) revert BadMembers();
        for (uint256 i = 0; i < keyHashes.length; i++) {
            if (keyHashes[i] == bytes32(0) || viewKeys[i] == address(0)) revert BadMembers();
            for (uint256 j = 0; j < i; j++) {
                if (keyHashes[i] == keyHashes[j]) revert BadMembers();
            }
        }
        FHE.setCoprocessor(ZamaConfig.getCoprocessorConfig());
        keys = keyHashes;
        viewers = viewKeys;
        threshold = threshold_;
        token = token_;
    }

    function members() external view returns (bytes32[] memory) {
        return keys;
    }

    function viewKeyList() external view returns (address[] memory) {
        return viewers;
    }

    /// @notice Approvals needed when a payment exceeds the encrypted spending limit (M+1, capped at N).
    function highThreshold() public view returns (uint256) {
        return threshold < keys.length ? threshold + 1 : threshold;
    }

    function paymentCount() external view returns (uint256) {
        return payments.length;
    }

    function payment(uint256 id) external view returns (address to, bytes32 amount, bytes32 moved) {
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        return (p.to, euint64.unwrap(p.amount), euint64.unwrap(p.moved));
    }

    function paymentMeta(uint256 id)
        external
        view
        returns (bytes32 needsMore, uint8 stage, uint8 offeredMask, uint8 offerCount)
    {
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        return (ebool.unwrap(p.needsMore), p.stage, p.offeredMask, p.offerCount);
    }

    function paymentPrivacyMeta(uint256 id) external view returns (bytes32 duressTriggered, bytes32 fundedProof) {
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        return (ebool.unwrap(p.duressTriggered), ebool.unwrap(p.fundedProof));
    }

    function limitInfo()
        external
        view
        returns (bool active, bytes32 handle, uint256 requiredApprovals, uint256 proposalCount)
    {
        return (limitSet, euint64.unwrap(spendingLimit), highThreshold(), pendingLimits.length);
    }

    function limitProposal(uint256 proposalId) external view returns (bytes32 handle) {
        if (proposalId >= pendingLimits.length) revert BadProposal();
        return euint64.unwrap(pendingLimits[proposalId]);
    }

    function weightsInfo()
        external
        view
        returns (bool active, bytes32 quorumHandle, bytes32[] memory weightHandles, uint256 proposalCount)
    {
        weightHandles = new bytes32[](memberWeights.length);
        for (uint256 i = 0; i < memberWeights.length; i++) {
            weightHandles[i] = euint64.unwrap(memberWeights[i]);
        }
        return (weightedMode, euint64.unwrap(weightQuorum), weightHandles, pendingWeights.length);
    }

    function weightProposal(uint256 proposalId)
        external
        view
        returns (bytes32 quorumHandle, bytes32[] memory weightHandles)
    {
        if (proposalId >= pendingWeights.length) revert BadProposal();
        WeightProposal storage wp = pendingWeights[proposalId];
        weightHandles = new bytes32[](wp.weights.length);
        for (uint256 i = 0; i < wp.weights.length; i++) {
            weightHandles[i] = euint64.unwrap(wp.weights[i]);
        }
        return (euint64.unwrap(wp.quorum), weightHandles);
    }

    function memberOffer(uint256 id, uint256 member) external view returns (bytes32 handle) {
        if (id >= payments.length) revert BadPayment();
        if (member >= keys.length) revert BadMember();
        return euint64.unwrap(offers[id][member]);
    }

    // --- Payments & Silent Duress Approval ---

    function prepareDigest(address to, bytes32 encryptedAmount) public view returns (bytes32) {
        return keccak256(abi.encode(PREPARE_DOMAIN, block.chainid, address(this), to, encryptedAmount));
    }

    /// @notice Puts an encrypted amount on chain so members can read it before signing. Moves nothing.
    function prepare(
        address to,
        externalEuint64 encryptedAmount,
        bytes calldata proof,
        uint256 member,
        bytes calldata publicKey,
        bytes calldata signature
    ) external returns (uint256 id) {
        if (member >= keys.length || keccak256(publicKey) != keys[member]) revert BadMember();
        if (to == address(0)) revert BadRecipient();
        bytes32 digest = prepareDigest(to, externalEuint64.unwrap(encryptedAmount));
        if (prepared[digest]) revert AlreadyPrepared();
        prepared[digest] = true;
        _verifyOne(publicKey, digest, signature);

        euint64 amount = FHE.fromExternal(encryptedAmount, proof);
        FHE.allowThis(amount);
        _share(amount);
        id = payments.length;
        payments.push();
        payments[id].to = to;
        payments[id].amount = amount;
        emit Prepared(id, to);
    }

    /// @notice Per-member approval digest binding the member index and encrypted duress handle to the ML-DSA-65 signature.
    function paymentApprovalDigest(uint256 id, uint256 deadline, uint256 member, bytes32 duressHandle)
        public
        view
        returns (bytes32)
    {
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        return keccak256(
            abi.encode(
                DURESS_PAYMENT_DOMAIN,
                block.chainid,
                address(this),
                nonce,
                id,
                p.to,
                euint64.unwrap(p.amount),
                deadline,
                member,
                duressHandle
            )
        );
    }

    /// @notice Anyone may relay a payment; only enough distinct members can authorise it.
    ///         Every approval carries an encrypted duress bit bound to that member's PQ signature.
    ///         If any signer set duress, OR if weighted mode is enabled and combined weight < hidden quorum,
    ///         OR if an active spending limit is exceeded with fewer than highThreshold() signers,
    ///         the transaction still succeeds identically on chain while confidentialTransfer moves 0.
    function execute(uint256 id, DuressApproval[] calldata approvals, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        if (p.stage == 2) revert AlreadySent();

        if (p.stage == 1) {
            _executeRetry(id, p, approvals, deadline);
        } else {
            _executeInitial(id, p, approvals, deadline);
        }
    }

    function _executeRetry(uint256 id, Payment storage p, DuressApproval[] calldata approvals, uint256 deadline)
        private
    {
        if (approvals.length < highThreshold()) revert NotEnoughApprovals();
        (uint256 seen, ebool anyDuress, ebool quorumMet) = _verifyPaymentApprovals(id, deadline, approvals);
        nonce++;

        ebool combinedDuress = FHE.or(p.duressTriggered, anyDuress);
        ebool canSend = FHE.and(FHE.and(p.needsMore, quorumMet), FHE.not(combinedDuress));
        euint64 toSend = FHE.select(canSend, p.amount, FHE.asEuint64(0));
        FHE.allowTransient(toSend, token);
        euint64 moved = IConfidentialToken(token).confidentialTransfer(p.to, toSend);

        p.moved = FHE.select(canSend, moved, p.moved);
        FHE.allowThis(p.moved);
        _share(p.moved);
        p.needsMore = FHE.asEbool(false);
        FHE.allowThis(p.needsMore);
        _shareBool(p.needsMore);
        p.duressTriggered = combinedDuress;
        FHE.allowThis(combinedDuress);
        _shareBool(combinedDuress);
        p.stage = 2;
        shareBalance();
        emit Paid(id, p.to, seen);
    }

    function _executeInitial(uint256 id, Payment storage p, DuressApproval[] calldata approvals, uint256 deadline)
        private
    {
        if (approvals.length < threshold) revert NotEnoughApprovals();
        (uint256 seen, ebool anyDuress, ebool quorumMet) = _verifyPaymentApprovals(id, deadline, approvals);
        nonce++;

        bool checkLimit = limitSet && approvals.length < highThreshold();
        ebool policyOk = checkLimit ? FHE.and(quorumMet, FHE.le(p.amount, spendingLimit)) : quorumMet;
        ebool notDuress = FHE.not(anyDuress);

        euint64 toSend = FHE.select(FHE.and(policyOk, notDuress), p.amount, FHE.asEuint64(0));
        FHE.allowTransient(toSend, token);
        euint64 moved = IConfidentialToken(token).confidentialTransfer(p.to, toSend);

        p.moved = moved;
        FHE.allowThis(moved);
        _share(moved);

        bool allowRetry = checkLimit || (weightedMode && approvals.length < keys.length);
        p.needsMore = allowRetry ? FHE.and(FHE.not(policyOk), notDuress) : FHE.asEbool(false);
        FHE.allowThis(p.needsMore);
        _shareBool(p.needsMore);

        p.duressTriggered = anyDuress;
        FHE.allowThis(anyDuress);
        _shareBool(anyDuress);

        p.stage = allowRetry ? 1 : 2;
        shareBalance();
        emit Paid(id, p.to, seen);
    }

    // --- Private Proof of Funding ---

    /// @notice Computes an encrypted yes/no that the vault balance covers pending payment `id`.
    ///         Only the payment's recipient and vault members can decrypt the result; balance is never revealed.
    function proveFunding(uint256 id) external returns (ebool covered) {
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        if (p.stage == 2) revert AlreadySent();

        euint64 balance = IConfidentialToken(token).confidentialBalanceOf(address(this));
        if (!FHE.isInitialized(balance)) {
            balance = FHE.asEuint64(0);
        }
        covered = FHE.ge(balance, p.amount);
        p.fundedProof = covered;
        FHE.allowThis(covered);
        FHE.allow(covered, p.to);
        _shareBool(covered);
        emit FundingProved(id, p.to);
    }

    // --- Encrypted Spending Limit ---

    function prepareLimitDigest(bytes32 encryptedLimit) public view returns (bytes32) {
        return keccak256(abi.encode(PREPARE_LIMIT_DOMAIN, block.chainid, address(this), encryptedLimit));
    }

    /// @notice Proposes an encrypted per-payment spending limit so members can inspect it before signing.
    function prepareLimit(
        externalEuint64 encryptedLimit,
        bytes calldata proof,
        uint256 member,
        bytes calldata publicKey,
        bytes calldata signature
    ) external returns (uint256 proposalId) {
        if (threshold == keys.length) revert NoHigherThreshold();
        if (member >= keys.length || keccak256(publicKey) != keys[member]) revert BadMember();
        bytes32 digest = prepareLimitDigest(externalEuint64.unwrap(encryptedLimit));
        if (prepared[digest]) revert AlreadyPrepared();
        prepared[digest] = true;
        _verifyOne(publicKey, digest, signature);

        euint64 limitVal = FHE.fromExternal(encryptedLimit, proof);
        FHE.allowThis(limitVal);
        _share(limitVal);
        proposalId = pendingLimits.length;
        pendingLimits.push(limitVal);
        emit LimitProposed(proposalId, member);
    }

    function activateLimitDigest(uint256 proposalId, uint256 deadline) public view returns (bytes32) {
        if (proposalId >= pendingLimits.length) revert BadProposal();
        return keccak256(
            abi.encode(
                ACTIVATE_LIMIT_DOMAIN,
                block.chainid,
                address(this),
                nonce,
                proposalId,
                euint64.unwrap(pendingLimits[proposalId]),
                deadline
            )
        );
    }

    /// @notice Activates a proposed encrypted spending limit. Needs highThreshold() PQ approvals so M members cannot bypass it.
    function activateLimit(uint256 proposalId, Approval[] calldata approvals, uint256 deadline) external {
        if (threshold == keys.length) revert NoHigherThreshold();
        if (block.timestamp > deadline) revert Expired();
        if (proposalId >= pendingLimits.length) revert BadProposal();
        if (approvals.length < highThreshold()) revert NotEnoughApprovals();
        uint256 seen = _verify(approvals, activateLimitDigest(proposalId, deadline));
        nonce++;
        spendingLimit = pendingLimits[proposalId];
        limitSet = true;
        _share(spendingLimit);
        emit LimitUpdated(nonce, true, seen);
    }

    function clearLimitDigest(uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(CLEAR_LIMIT_DOMAIN, block.chainid, address(this), nonce, deadline));
    }

    /// @notice Disables the encrypted spending limit. Needs highThreshold() PQ approvals.
    function clearLimit(Approval[] calldata approvals, uint256 deadline) external {
        if (threshold == keys.length) revert NoHigherThreshold();
        if (block.timestamp > deadline) revert Expired();
        if (approvals.length < highThreshold()) revert NotEnoughApprovals();
        uint256 seen = _verify(approvals, clearLimitDigest(deadline));
        nonce++;
        limitSet = false;
        emit LimitUpdated(nonce, false, seen);
    }

    // --- Hidden Voting Weights ---

    function prepareWeightsDigest(bytes32[] memory weightHandles, bytes32 quorumHandle) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                PREPARE_WEIGHTS_DOMAIN,
                block.chainid,
                address(this),
                keccak256(abi.encodePacked(weightHandles)),
                quorumHandle
            )
        );
    }

    /// @notice Proposes encrypted per-member voting weights and an encrypted quorum for optional weighted mode.
    function prepareWeights(
        externalEuint64[] calldata encryptedWeights,
        bytes[] calldata weightProofs,
        externalEuint64 encryptedQuorum,
        bytes calldata quorumProof,
        uint256 member,
        bytes calldata publicKey,
        bytes calldata signature
    ) external returns (uint256 proposalId) {
        if (encryptedWeights.length != keys.length || weightProofs.length != keys.length) revert BadWeights();
        if (member >= keys.length || keccak256(publicKey) != keys[member]) revert BadMember();
        {
            bytes32[] memory handles = new bytes32[](keys.length);
            for (uint256 i = 0; i < handles.length; i++) {
                handles[i] = externalEuint64.unwrap(encryptedWeights[i]);
            }
            bytes32 digest = prepareWeightsDigest(handles, externalEuint64.unwrap(encryptedQuorum));
            if (prepared[digest]) revert AlreadyPrepared();
            prepared[digest] = true;
            _verifyOne(publicKey, digest, signature);
        }
        proposalId = _storeWeightProposal(encryptedWeights, weightProofs, encryptedQuorum, quorumProof);
        emit WeightsProposed(proposalId, member);
    }

    function _storeWeightProposal(
        externalEuint64[] calldata encryptedWeights,
        bytes[] calldata weightProofs,
        externalEuint64 encryptedQuorum,
        bytes calldata quorumProof
    ) private returns (uint256 proposalId) {
        proposalId = pendingWeights.length;
        pendingWeights.push();
        WeightProposal storage wp = pendingWeights[proposalId];
        for (uint256 i = 0; i < encryptedWeights.length; i++) {
            euint64 w = FHE.fromExternal(encryptedWeights[i], weightProofs[i]);
            FHE.allowThis(w);
            _share(w);
            wp.weights.push(w);
        }
        euint64 q = FHE.fromExternal(encryptedQuorum, quorumProof);
        FHE.allowThis(q);
        _share(q);
        wp.quorum = q;
    }

    function activateWeightsDigest(uint256 proposalId, uint256 deadline) public view returns (bytes32) {
        if (proposalId >= pendingWeights.length) revert BadProposal();
        WeightProposal storage wp = pendingWeights[proposalId];
        bytes32[] memory handles = new bytes32[](wp.weights.length);
        for (uint256 i = 0; i < wp.weights.length; i++) {
            handles[i] = euint64.unwrap(wp.weights[i]);
        }
        return keccak256(
            abi.encode(
                ACTIVATE_WEIGHTS_DOMAIN,
                block.chainid,
                address(this),
                nonce,
                proposalId,
                keccak256(abi.encodePacked(handles)),
                euint64.unwrap(wp.quorum),
                deadline
            )
        );
    }

    /// @notice Activates encrypted voting weights and quorum. Requires highThreshold() PQ approvals.
    function activateWeights(uint256 proposalId, Approval[] calldata approvals, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        if (proposalId >= pendingWeights.length) revert BadProposal();
        if (approvals.length < highThreshold()) revert NotEnoughApprovals();
        uint256 seen = _verify(approvals, activateWeightsDigest(proposalId, deadline));
        nonce++;

        WeightProposal storage wp = pendingWeights[proposalId];
        delete memberWeights;
        for (uint256 i = 0; i < wp.weights.length; i++) {
            memberWeights.push(wp.weights[i]);
            _share(wp.weights[i]);
        }
        weightQuorum = wp.quorum;
        _share(weightQuorum);
        weightedMode = true;
        emit WeightsUpdated(nonce, true, seen);
    }

    function clearWeightsDigest(uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(CLEAR_WEIGHTS_DOMAIN, block.chainid, address(this), nonce, deadline));
    }

    /// @notice Disables hidden voting weights and returns to default M-of-N mode. Requires highThreshold() approvals.
    function clearWeights(Approval[] calldata approvals, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        if (approvals.length < highThreshold()) revert NotEnoughApprovals();
        uint256 seen = _verify(approvals, clearWeightsDigest(deadline));
        nonce++;
        weightedMode = false;
        emit WeightsUpdated(nonce, false, seen);
    }

    // --- Sealed Counter-Offers ---

    function offerDigest(uint256 id, uint256 member, bytes32 encryptedCeiling) public view returns (bytes32) {
        if (id >= payments.length) revert BadPayment();
        return keccak256(abi.encode(OFFER_DOMAIN, block.chainid, address(this), id, member, encryptedCeiling));
    }

    /// @notice Submits one member's sealed maximum ceiling for a proposed payment.
    ///         Only that member (and the contract) can decrypt their ceiling. One offer per member per payment.
    function submitOffer(
        uint256 id,
        externalEuint64 encryptedCeiling,
        bytes calldata proof,
        uint256 member,
        bytes calldata publicKey,
        bytes calldata signature
    ) external {
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        if (p.stage != 0) revert AlreadySent();
        if (member >= keys.length || keccak256(publicKey) != keys[member]) revert BadMember();
        uint8 bit = uint8(1) << member;
        if ((p.offeredMask & bit) != 0) revert AlreadyOffered();

        bytes32 digest = offerDigest(id, member, externalEuint64.unwrap(encryptedCeiling));
        _verifyOne(publicKey, digest, signature);

        euint64 ceiling = FHE.fromExternal(encryptedCeiling, proof);
        FHE.allowThis(ceiling);
        FHE.allow(ceiling, viewers[member]);
        offers[id][member] = ceiling;
        p.offeredMask |= bit;
        p.offerCount += 1;
        emit Offered(id, member);
    }

    /// @notice Per-member settlement digest binding member index and encrypted duress handle to the ML-DSA-65 signature.
    function settleApprovalDigest(uint256 id, uint256 deadline, uint256 member, bytes32 duressHandle)
        public
        view
        returns (bytes32)
    {
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        return keccak256(
            abi.encode(
                DURESS_SETTLE_DOMAIN,
                block.chainid,
                address(this),
                nonce,
                id,
                p.offeredMask,
                deadline,
                member,
                duressHandle
            )
        );
    }

    /// @notice Settles a payment using sealed counter-offers in a single round.
    ///         Computes on ciphertext the largest amount accepted by at least threshold members
    ///         (the M-th highest ceiling), capped at the requested amount, enforces the encrypted limit,
    ///         hidden voting weights (if enabled), and silent duress bits. Permanently closes the payment.
    function settleOffers(uint256 id, DuressApproval[] calldata approvals, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        if (id >= payments.length) revert BadPayment();
        Payment storage p = payments[id];
        if (p.stage != 0) revert AlreadySent();
        uint256 k = p.offerCount;
        if (k < threshold || approvals.length < threshold) revert NotEnoughApprovals();

        (uint256 seen, ebool anyDuress, ebool quorumMet) = _verifySettleApprovals(id, deadline, approvals);
        nonce++;

        (euint64 candidate, ebool limitMore) = _computeOfferCandidate(id, p, k);
        ebool notDuress = FHE.not(anyDuress);
        euint64 toSend = FHE.select(FHE.and(quorumMet, notDuress), candidate, FHE.asEuint64(0));
        ebool more = FHE.and(FHE.or(limitMore, FHE.not(quorumMet)), notDuress);

        FHE.allowTransient(toSend, token);
        euint64 moved = IConfidentialToken(token).confidentialTransfer(p.to, toSend);
        p.moved = moved;
        FHE.allowThis(moved);
        _share(moved);
        p.needsMore = more;
        FHE.allowThis(more);
        _shareBool(more);
        p.duressTriggered = anyDuress;
        FHE.allowThis(anyDuress);
        _shareBool(anyDuress);
        p.stage = 2;
        shareBalance();
        emit OffersSettled(id, p.to, p.offeredMask, seen);
    }

    function _computeOfferCandidate(uint256 id, Payment storage p, uint256 k)
        private
        returns (euint64 candidate, ebool more)
    {
        euint64[] memory vals = new euint64[](k);
        uint256 idx = 0;
        for (uint256 i = 0; i < keys.length; i++) {
            if ((p.offeredMask & (uint8(1) << i)) != 0) {
                vals[idx++] = offers[id][i];
            }
        }

        uint256 high = highThreshold();
        euint64 agreedM;
        if (k == threshold && (!limitSet || k < high)) {
            euint64 m = vals[0];
            for (uint256 i = 1; i < k; i++) {
                m = FHE.min(m, vals[i]);
            }
            agreedM = FHE.min(m, p.amount);
        } else {
            _sortDesc(vals);
            agreedM = FHE.min(vals[threshold - 1], p.amount);
        }

        if (!limitSet) {
            return (agreedM, FHE.asEbool(false));
        }
        ebool withinLimit = FHE.le(agreedM, spendingLimit);
        if (k >= high) {
            euint64 agreedHigh = FHE.min(vals[high - 1], p.amount);
            return (FHE.select(withinLimit, agreedM, agreedHigh), FHE.asEbool(false));
        }
        return (FHE.select(withinLimit, agreedM, FHE.asEuint64(0)), FHE.not(withinLimit));
    }

    /// @dev Optimal compare-exchange sorting network (descending: vals[0] >= ... >= vals[k-1]) for 2 <= k <= 5.
    function _sortDesc(euint64[] memory a) private {
        uint256 k = a.length;
        if (k == 2) {
            _cmpSwap(a, 0, 1);
        } else if (k == 3) {
            _cmpSwap(a, 0, 1);
            _cmpSwap(a, 1, 2);
            _cmpSwap(a, 0, 1);
        } else if (k == 4) {
            _cmpSwap(a, 0, 1);
            _cmpSwap(a, 2, 3);
            _cmpSwap(a, 0, 2);
            _cmpSwap(a, 1, 3);
            _cmpSwap(a, 1, 2);
        } else if (k == 5) {
            _cmpSwap(a, 0, 1);
            _cmpSwap(a, 3, 4);
            _cmpSwap(a, 2, 4);
            _cmpSwap(a, 2, 3);
            _cmpSwap(a, 1, 4);
            _cmpSwap(a, 0, 3);
            _cmpSwap(a, 0, 2);
            _cmpSwap(a, 1, 3);
            _cmpSwap(a, 1, 2);
        }
    }

    function _cmpSwap(euint64[] memory a, uint256 i, uint256 j) private {
        euint64 hi = FHE.max(a[i], a[j]);
        euint64 lo = FHE.min(a[i], a[j]);
        a[i] = hi;
        a[j] = lo;
    }

    // --- Key Rotation ---

    function rotationDigest(uint256 member, bytes32 newKeyHash, address newViewer, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(ROTATE_DOMAIN, block.chainid, address(this), nonce, member, newKeyHash, newViewer, deadline)
        );
    }

    /// @notice Replaces one member's signing and view key when `threshold` members sign for it.
    function rotate(Approval[] calldata approvals, uint256 member, bytes32 newKeyHash, address newViewer, uint256 deadline)
        external
    {
        if (block.timestamp > deadline) revert Expired();
        if (approvals.length < threshold) revert NotEnoughApprovals();
        if (member >= keys.length) revert BadMember();
        if (newKeyHash == bytes32(0) || newViewer == address(0)) revert BadMembers();
        for (uint256 i = 0; i < keys.length; i++) {
            if (keys[i] == newKeyHash) revert BadMembers();
        }
        uint256 seen = _verify(approvals, rotationDigest(member, newKeyHash, newViewer, deadline));
        emit Rotated(nonce, member, newKeyHash, newViewer, seen);
        nonce++;
        keys[member] = newKeyHash;
        viewers[member] = newViewer;
        if (limitSet) _share(spendingLimit);
        if (weightedMode) {
            for (uint256 i = 0; i < memberWeights.length; i++) {
                _share(memberWeights[i]);
            }
            _share(weightQuorum);
        }
        shareBalance();
    }

    // --- Internal Helpers ---

    function _verifyOne(bytes calldata publicKey, bytes32 digest, bytes calldata signature) private view {
        (bool ok, bytes memory result) = MLDSA65VERIFY.staticcall(abi.encodePacked(publicKey, digest, signature));
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadSignature();
    }

    function _verify(Approval[] calldata approvals, bytes32 digest) private view returns (uint256 seen) {
        for (uint256 i = 0; i < approvals.length; i++) {
            Approval calldata a = approvals[i];
            if (a.member >= keys.length || seen & (1 << a.member) != 0 || keccak256(a.publicKey) != keys[a.member]) {
                revert BadMember();
            }
            seen |= 1 << a.member;
            _verifyOne(a.publicKey, digest, a.signature);
        }
    }

    function _verifyPaymentApprovals(uint256 id, uint256 deadline, DuressApproval[] calldata approvals)
        private
        returns (uint256 seen, ebool anyDuress, ebool quorumMet)
    {
        euint64 totalWeight;
        for (uint256 i = 0; i < approvals.length; i++) {
            DuressApproval calldata a = approvals[i];
            if (a.member >= keys.length || seen & (1 << a.member) != 0 || keccak256(a.publicKey) != keys[a.member]) {
                revert BadMember();
            }
            seen |= 1 << a.member;
            bytes32 digest = paymentApprovalDigest(id, deadline, a.member, externalEbool.unwrap(a.duress));
            _verifyOne(a.publicKey, digest, a.signature);
            ebool d = FHE.fromExternal(a.duress, a.duressProof);
            anyDuress = i == 0 ? d : FHE.or(anyDuress, d);
            if (weightedMode) {
                totalWeight = i == 0 ? memberWeights[a.member] : FHE.add(totalWeight, memberWeights[a.member]);
            }
        }
        quorumMet = weightedMode ? FHE.ge(totalWeight, weightQuorum) : FHE.asEbool(true);
    }

    function _verifySettleApprovals(uint256 id, uint256 deadline, DuressApproval[] calldata approvals)
        private
        returns (uint256 seen, ebool anyDuress, ebool quorumMet)
    {
        euint64 totalWeight;
        for (uint256 i = 0; i < approvals.length; i++) {
            DuressApproval calldata a = approvals[i];
            if (a.member >= keys.length || seen & (1 << a.member) != 0 || keccak256(a.publicKey) != keys[a.member]) {
                revert BadMember();
            }
            seen |= 1 << a.member;
            bytes32 digest = settleApprovalDigest(id, deadline, a.member, externalEbool.unwrap(a.duress));
            _verifyOne(a.publicKey, digest, a.signature);
            ebool d = FHE.fromExternal(a.duress, a.duressProof);
            anyDuress = i == 0 ? d : FHE.or(anyDuress, d);
            if (weightedMode) {
                totalWeight = i == 0 ? memberWeights[a.member] : FHE.add(totalWeight, memberWeights[a.member]);
            }
        }
        quorumMet = weightedMode ? FHE.ge(totalWeight, weightQuorum) : FHE.asEbool(true);
    }

    /// @notice Lets the members decrypt the current balance. Anyone may call it, e.g. after a deposit.
    function shareBalance() public {
        euint64 balance = IConfidentialToken(token).confidentialBalanceOf(address(this));
        if (FHE.isInitialized(balance)) _share(balance);
    }

    function _share(euint64 value) private {
        for (uint256 i = 0; i < viewers.length; i++) {
            FHE.allow(value, viewers[i]);
        }
    }

    function _shareBool(ebool value) private {
        for (uint256 i = 0; i < viewers.length; i++) {
            FHE.allow(value, viewers[i]);
        }
    }
}

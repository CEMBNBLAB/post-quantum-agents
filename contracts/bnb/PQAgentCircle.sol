// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PQAgentCircle
/// @notice A shared vault on BNB Smart Chain: a payment needs ML-DSA-65 signatures from several members,
///         verified by the BEP-736 precompile (Hooke hard fork).
/// @dev UNAUDITED reference implementation. Deployable on chain 97, and on 56 once its precompile is live.
///      The number of members is fixed. `threshold` members can replace a key; if fewer than
///      `threshold` keys remain, the funds are locked.
contract PQAgentCircle {
    address private constant MLDSA65VERIFY = address(0x71);
    bytes32 public constant DOMAIN = keccak256("PQA_CIRCLE_PAYMENT_V1");

    bytes32[] private keys;
    uint256 public threshold;
    uint256 public nonce;

    struct Approval {
        uint256 member;
        bytes publicKey;
        bytes signature;
    }

    bytes32 public constant ROTATE_DOMAIN = keccak256("PQA_CIRCLE_ROTATE_V1");

    event Paid(uint256 indexed nonce, address indexed to, uint256 value, uint256 memberMask);
    event Rotated(uint256 indexed nonce, uint256 indexed member, bytes32 keyHash, uint256 memberMask);

    error UnsupportedChain();
    error BadMembers();
    error Expired();
    error NotEnoughApprovals();
    error BadMember();
    error BadSignature();
    error CallFailed();

    constructor(bytes32[] memory keyHashes, uint256 threshold_) payable {
        // Elsewhere 0x71 is missing or is something else (ArbWasm on Arbitrum chains), which would lock funds.
        // On 56 it exists only after the Hooke fork: an active precompile answers empty input with 32 bytes.
        if (block.chainid != 97 && block.chainid != 56) revert UnsupportedChain();
        (bool live, bytes memory answer) = MLDSA65VERIFY.staticcall("");
        if (!live || answer.length != 32) revert UnsupportedChain();
        if (keyHashes.length < 2 || keyHashes.length > 5 || threshold_ < 2 || threshold_ > keyHashes.length) {
            revert BadMembers();
        }
        for (uint256 i = 0; i < keyHashes.length; i++) {
            if (keyHashes[i] == bytes32(0)) revert BadMembers();
            for (uint256 j = 0; j < i; j++) {
                if (keyHashes[i] == keyHashes[j]) revert BadMembers();
            }
        }
        keys = keyHashes;
        threshold = threshold_;
    }

    receive() external payable {}

    function members() external view returns (bytes32[] memory) {
        return keys;
    }

    function paymentDigest(address to, uint256 value, uint256 paymentNonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(DOMAIN, block.chainid, address(this), paymentNonce, to, value, deadline));
    }

    /// @notice Anyone may relay (and pay gas for) a payment; only enough distinct members can authorise it.
    function execute(Approval[] calldata approvals, address to, uint256 value, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        if (approvals.length < threshold) revert NotEnoughApprovals();

        uint256 current = nonce;
        uint256 seen = _verify(approvals, paymentDigest(to, value, current, deadline));

        nonce = current + 1;
        (bool success,) = to.call{value: value}("");
        if (!success) revert CallFailed();
        emit Paid(current, to, value, seen);
    }

    function rotationDigest(uint256 member, bytes32 newKeyHash, uint256 rotationNonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(ROTATE_DOMAIN, block.chainid, address(this), rotationNonce, member, newKeyHash, deadline));
    }

    /// @notice Replaces one member's key, lost or exposed, when `threshold` members sign for it.
    ///         It uses the nonce, so payments signed before the change can no longer be sent.
    function rotate(Approval[] calldata approvals, uint256 member, bytes32 newKeyHash, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        if (approvals.length < threshold) revert NotEnoughApprovals();
        _checkNewKey(member, newKeyHash);
        uint256 current = nonce;
        uint256 seen = _verify(approvals, rotationDigest(member, newKeyHash, current, deadline));
        nonce = current + 1;
        keys[member] = newKeyHash;
        emit Rotated(current, member, newKeyHash, seen);
    }

    function _checkNewKey(uint256 member, bytes32 newKeyHash) private view {
        if (member >= keys.length) revert BadMember();
        if (newKeyHash == bytes32(0)) revert BadMembers();
        for (uint256 i = 0; i < keys.length; i++) {
            if (keys[i] == newKeyHash) revert BadMembers();
        }
    }

    function _verify(Approval[] calldata approvals, bytes32 digest) private view returns (uint256 seen) {
        for (uint256 i = 0; i < approvals.length; i++) {
            Approval calldata a = approvals[i];
            if (a.member >= keys.length || seen & (1 << a.member) != 0 || keccak256(a.publicKey) != keys[a.member]) {
                revert BadMember();
            }
            seen |= 1 << a.member;
            (bool ok, bytes memory result) = MLDSA65VERIFY.staticcall(abi.encodePacked(a.publicKey, digest, a.signature));
            if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadSignature();
        }
    }
}

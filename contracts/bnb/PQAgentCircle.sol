// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PQAgentCircle
/// @notice A shared vault on BNB Smart Chain: a payment needs ML-DSA-65 signatures from several members,
///         verified by the BEP-736 precompile (Hooke hard fork).
/// @dev UNAUDITED reference implementation. Testnet only. Deployable on chain 97 only.
///      Members are fixed at deployment and there is no recovery path: if fewer than `threshold`
///      keys remain, the funds are locked.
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

    event Paid(uint256 indexed nonce, address indexed to, uint256 value, uint256 memberMask);

    error UnsupportedChain();
    error BadMembers();
    error Expired();
    error NotEnoughApprovals();
    error BadMember();
    error BadSignature();
    error CallFailed();

    constructor(bytes32[] memory keyHashes, uint256 threshold_) payable {
        if (block.chainid != 97) revert UnsupportedChain();
        if (keyHashes.length < 2 || keyHashes.length > 5 || threshold_ < 2 || threshold_ > keyHashes.length) {
            revert BadMembers();
        }
        for (uint256 i = 0; i < keyHashes.length; i++) {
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
        bytes32 digest = paymentDigest(to, value, current, deadline);
        uint256 seen;
        for (uint256 i = 0; i < approvals.length; i++) {
            Approval calldata a = approvals[i];
            if (a.member >= keys.length || seen & (1 << a.member) != 0 || keccak256(a.publicKey) != keys[a.member]) {
                revert BadMember();
            }
            seen |= 1 << a.member;
            (bool ok, bytes memory result) = MLDSA65VERIFY.staticcall(abi.encodePacked(a.publicKey, digest, a.signature));
            if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadSignature();
        }

        nonce = current + 1;
        (bool success,) = to.call{value: value}("");
        if (!success) revert CallFailed();
        emit Paid(current, to, value, seen);
    }
}

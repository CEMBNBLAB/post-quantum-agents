// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// ERC-7984 confidential token, reduced to what the vault uses.
interface IConfidentialToken {
    function confidentialBalanceOf(address account) external view returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}

/// @title PQAgentPrivateCircle
/// @notice A shared vault whose balance and payment amounts stay encrypted (Zama FHE, ERC-7984),
///         and whose payments need ML-DSA-65 signatures from several members (BEP-736 precompile).
/// @dev UNAUDITED. Chain 97, or 56 once its precompile is live. Private: balance and amounts. Public: members, recipients, timing.
///      Payment authority is post-quantum; the "view keys" that may decrypt are ordinary ECDSA addresses.
///      The number of members is fixed; `threshold` members can replace a key.
contract PQAgentPrivateCircle {
    address private constant MLDSA65VERIFY = address(0x71);
    bytes32 public constant DOMAIN = keccak256("PQA_PRIVATE_PAYMENT_V1");

    bytes32 public constant PREPARE_DOMAIN = keccak256("PQA_PRIVATE_PREPARE_V1");

    struct Approval {
        uint256 member;
        bytes publicKey;
        bytes signature;
    }

    struct Payment {
        address to;
        euint64 amount;
        /// What the token really moved: zero if the vault did not hold enough. Set when sent.
        euint64 moved;
    }

    bytes32[] private keys;
    address[] private viewers;
    Payment[] private payments;
    uint256 public threshold;
    uint256 public nonce;
    address public token;
    /// Member signatures already used to create a payment slot.
    mapping(bytes32 => bool) private prepared;

    bytes32 public constant ROTATE_DOMAIN = keccak256("PQA_PRIVATE_ROTATE_V1");

    event Rotated(uint256 indexed nonce, uint256 indexed member, bytes32 keyHash, address viewer, uint256 memberMask);
    event Prepared(uint256 indexed id, address indexed to);
    event Paid(uint256 indexed id, address indexed to, uint256 memberMask);

    error UnsupportedChain();
    error BadMembers();
    error Expired();
    error NotEnoughApprovals();
    error BadMember();
    error BadSignature();
    error AlreadySent();
    error AlreadyPrepared();
    error BadRecipient();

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

    function paymentCount() external view returns (uint256) {
        return payments.length;
    }

    function payment(uint256 id) external view returns (address to, bytes32 amount, bytes32 moved) {
        Payment storage p = payments[id];
        return (p.to, euint64.unwrap(p.amount), euint64.unwrap(p.moved));
    }

    function prepareDigest(address to, bytes32 encryptedAmount) public view returns (bytes32) {
        return keccak256(abi.encode(PREPARE_DOMAIN, block.chainid, address(this), to, encryptedAmount));
    }

    /// @notice Puts an encrypted amount on chain so members can read it before signing. Moves nothing.
    /// @dev Anyone may relay it and pay gas, but only with a member's ML-DSA-65 signature, so strangers
    ///      cannot fill the vault with payment slots. Each signature works once.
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
        (bool ok, bytes memory result) = MLDSA65VERIFY.staticcall(abi.encodePacked(publicKey, digest, signature));
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadSignature();

        euint64 amount = FHE.fromExternal(encryptedAmount, proof);
        FHE.allowThis(amount);
        _share(amount);
        id = payments.length;
        payments.push();
        payments[id].to = to;
        payments[id].amount = amount;
        emit Prepared(id, to);
    }

    function paymentDigest(uint256 id, uint256 deadline) public view returns (bytes32) {
        Payment storage p = payments[id];
        return keccak256(
            abi.encode(DOMAIN, block.chainid, address(this), nonce, id, p.to, euint64.unwrap(p.amount), deadline)
        );
    }

    /// @notice Anyone may relay a payment; only enough distinct members can authorise it.
    function execute(uint256 id, Approval[] calldata approvals, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        if (approvals.length < threshold) revert NotEnoughApprovals();
        Payment storage p = payments[id];
        if (FHE.isInitialized(p.moved)) revert AlreadySent();

        uint256 seen = _verify(approvals, paymentDigest(id, deadline));

        nonce++;
        FHE.allowTransient(p.amount, token);
        euint64 moved = IConfidentialToken(token).confidentialTransfer(p.to, p.amount);
        p.moved = moved;
        _share(moved);
        shareBalance();
        emit Paid(id, p.to, seen);
    }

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
    /// @dev The new view key can read the current balance and later amounts, not earlier payments.
    ///      FHE access cannot be revoked: the old view key keeps what it could already read.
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
        shareBalance();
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
}

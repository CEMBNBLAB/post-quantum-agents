// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PQAgentAccount
/// @notice An agent account on BNB Smart Chain whose every action needs an ML-DSA-65 signature,
///         verified by the BEP-736 precompile (Hooke hard fork).
/// @dev UNAUDITED reference implementation. Testnet only. Deployable on chain 97 only.
///      There is no recovery path: if the post-quantum key is lost, the funds are locked.
contract PQAgentAccount {
    address private constant MLDSA65VERIFY = address(0x71);
    bytes32 public constant DOMAIN = keccak256("PQA_AGENT_ACTION_V1");

    bytes32 public publicKeyHash;
    uint256 public limit;
    uint256 public nonce;
    mapping(address => bool) public allowed;

    event Executed(uint256 indexed nonce, address indexed target, uint256 value);
    event RecipientSet(address indexed recipient, bool isAllowed);
    event LimitSet(uint256 limit);
    event KeyRotated(bytes32 publicKeyHash);

    error Expired();
    error WrongKey();
    error OverLimit();
    error NotAllowed();
    error BadSignature();
    error CallFailed();
    error OnlySelf();
    error UnsupportedChain();

    constructor(bytes32 publicKeyHash_, uint256 limit_, address recipient) payable {
        // Elsewhere 0x71 is missing or is something else (ArbWasm on Arbitrum chains), which would lock funds.
        if (block.chainid != 97) revert UnsupportedChain();
        publicKeyHash = publicKeyHash_;
        limit = limit_;
        allowed[recipient] = true;
        emit KeyRotated(publicKeyHash_);
        emit LimitSet(limit_);
        emit RecipientSet(recipient, true);
    }

    receive() external payable {}

    function actionDigest(address target, uint256 value, bytes calldata data, uint256 actionNonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(DOMAIN, block.chainid, address(this), actionNonce, target, value, keccak256(data), deadline)
        );
    }

    /// @notice Anyone may relay (and pay gas for) an action; only the post-quantum key can authorise it.
    /// @dev Calls to allowed recipients may carry any signed calldata. The value limit does not
    ///      cover token amounts encoded in calldata, so do not allowlist token contracts.
    function execute(
        bytes calldata publicKey,
        bytes calldata signature,
        address target,
        uint256 value,
        bytes calldata data,
        uint256 deadline
    ) external {
        if (block.timestamp > deadline) revert Expired();
        if (keccak256(publicKey) != publicKeyHash) revert WrongKey();
        if (value > limit) revert OverLimit();
        if (target != address(this) && !allowed[target]) revert NotAllowed();

        uint256 current = nonce;
        bytes32 digest = actionDigest(target, value, data, current, deadline);
        (bool ok, bytes memory result) = MLDSA65VERIFY.staticcall(abi.encodePacked(publicKey, digest, signature));
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadSignature();

        nonce = current + 1;
        (bool success,) = target.call{value: value}(data);
        if (!success) revert CallFailed();
        emit Executed(current, target, value);
    }

    // Policy changes are only possible through a post-quantum signed `execute` targeting this contract.
    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf();
        _;
    }

    function setRecipient(address recipient, bool isAllowed) external onlySelf {
        allowed[recipient] = isAllowed;
        emit RecipientSet(recipient, isAllowed);
    }

    function setLimit(uint256 newLimit) external onlySelf {
        limit = newLimit;
        emit LimitSet(newLimit);
    }

    function rotateKey(bytes32 newPublicKeyHash) external onlySelf {
        publicKeyHash = newPublicKeyHash;
        emit KeyRotated(newPublicKeyHash);
    }
}

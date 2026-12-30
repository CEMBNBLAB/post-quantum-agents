// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";

/// @notice Receiver interface for ERC-7984-style confidentialTransferAndCall.
interface IConfidentialReceiver {
    function onConfidentialTransferReceived(
        address operator,
        address from,
        euint64 amount,
        bytes calldata data
    ) external returns (ebool);
}

/// @title ConfidentialUSD
/// @notice Minimal ERC-7984-style confidential ERC-20 wrapper using Zama FHEVM.
///         Wraps an 18-decimal ERC-20 (such as Flap test USD) into 6-decimal encrypted euint64 units
///         (SCALE = 1e12), with KMS-verified public-decryption unwrap and a timeout escape hatch.
contract ConfidentialUSD {
    using SafeTransferLib for address;

    uint256 public constant SCALE = 1e12;
    uint256 public constant UNWRAP_TIMEOUT = 1 hours;

    string public name;
    string public symbol;
    uint8 public constant decimals = 6;
    address public immutable underlying;

    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) public operators;

    struct UnwrapRequest {
        address requester;
        euint64 amount;
        uint64 createdAt;
        bool finalized;
        bool cancelled;
    }

    UnwrapRequest[] public unwrapRequests;

    event Wrapped(address indexed from, address indexed to, uint256 underlyingAmount, uint64 scaledAmount);
    event ConfidentialTransfer(address indexed from, address indexed to);
    event OperatorSet(address indexed owner, address indexed operator, uint48 until);
    event UnwrapRequested(uint256 indexed requestId, address indexed requester, bytes32 handle);
    event UnwrapFinalized(uint256 indexed requestId, address indexed to, uint64 scaledAmount);
    event UnwrapCancelled(uint256 indexed requestId, address indexed requester);

    error ZeroAddress();
    error InvalidAmount();
    error NotAuthorized();
    error BadRequest();
    error AlreadySettled();
    error TimeoutNotReached();

    constructor(address underlying_, string memory name_, string memory symbol_) {
        if (underlying_ == address(0)) revert ZeroAddress();
        underlying = underlying_;
        name = name_;
        symbol = symbol_;
        FHE.setCoprocessor(ZamaConfig.getCoprocessorConfig());
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function isOperator(address owner, address operator) public view returns (bool) {
        return owner == operator || operators[owner][operator] >= block.timestamp;
    }

    function setOperator(address operator, uint48 until) external {
        operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    /// @notice Wrap 18-decimal underlying ERC-20 into 6-decimal encrypted euint64 units.
    function wrap(address to, uint256 underlyingAmount) external returns (uint64 scaledAmount) {
        if (to == address(0)) revert ZeroAddress();
        if (underlyingAmount < SCALE || underlyingAmount % SCALE != 0) revert InvalidAmount();
        uint256 scaled = underlyingAmount / SCALE;
        if (scaled > type(uint64).max) revert InvalidAmount();
        scaledAmount = uint64(scaled);

        underlying.safeTransferFrom(msg.sender, address(this), underlyingAmount);

        euint64 minted = FHE.asEuint64(scaledAmount);
        euint64 prev = _balances[to];
        euint64 next = FHE.isInitialized(prev) ? FHE.add(prev, minted) : minted;
        _balances[to] = next;
        FHE.allowThis(next);
        FHE.allow(next, to);

        emit Wrapped(msg.sender, to, underlyingAmount, scaledAmount);
    }

    /// @notice Transfer an already-verified euint64 handle from msg.sender to recipient.
    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred) {
        if (!FHE.isSenderAllowed(amount)) revert NotAuthorized();
        transferred = _transfer(msg.sender, to, amount);
    }

    /// @notice Transfer an external encrypted input from msg.sender to recipient and invoke receiver callback.
    function confidentialTransferAndCall(
        address to,
        externalEuint64 encAmount,
        bytes calldata inputProof,
        bytes calldata data
    ) external returns (euint64 transferred) {
        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        transferred = _transfer(msg.sender, to, amount);
        FHE.allowTransient(transferred, to);
        IConfidentialReceiver(to).onConfidentialTransferReceived(msg.sender, msg.sender, transferred, data);
    }

    /// @notice Operator-authorized transfer of an already-verified euint64 handle.
    function confidentialTransferFrom(
        address from,
        address to,
        euint64 amount
    ) external returns (euint64 transferred) {
        if (!isOperator(from, msg.sender)) revert NotAuthorized();
        if (!FHE.isSenderAllowed(amount)) revert NotAuthorized();
        transferred = _transfer(from, to, amount);
    }

    /// @notice Initiate KMS public-decryption unwrap of an encrypted amount from msg.sender.
    ///         Deducts branchlessly (moves 0 if insufficient balance) and marks the deducted handle publicly decryptable.
    function requestUnwrap(euint64 amount) external returns (uint256 requestId, euint64 actualBurned) {
        if (!FHE.isSenderAllowed(amount)) revert NotAuthorized();
        euint64 bal = _balances[msg.sender];
        if (!FHE.isInitialized(bal)) {
            actualBurned = FHE.asEuint64(0);
        } else {
            ebool ok = FHE.le(amount, bal);
            actualBurned = FHE.select(ok, amount, FHE.asEuint64(0));
            euint64 next = FHE.sub(bal, actualBurned);
            _balances[msg.sender] = next;
            FHE.allowThis(next);
            FHE.allow(next, msg.sender);
        }
        FHE.allowThis(actualBurned);
        FHE.allow(actualBurned, msg.sender);
        FHE.makePubliclyDecryptable(actualBurned);

        requestId = unwrapRequests.length;
        unwrapRequests.push(
            UnwrapRequest({
                requester: msg.sender,
                amount: actualBurned,
                createdAt: uint64(block.timestamp),
                finalized: false,
                cancelled: false
            })
        );
        emit UnwrapRequested(requestId, msg.sender, euint64.unwrap(actualBurned));
    }

    /// @notice Complete an unwrap once Zama KMS provides the signed public decryption proof.
    function finalizeUnwrap(
        uint256 requestId,
        uint64 clearScaledAmount,
        bytes calldata decryptionProof
    ) external {
        if (requestId >= unwrapRequests.length) revert BadRequest();
        UnwrapRequest storage req = unwrapRequests[requestId];
        if (req.finalized || req.cancelled) revert AlreadySettled();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint64.unwrap(req.amount);
        FHE.checkSignatures(handles, abi.encode(clearScaledAmount), decryptionProof);

        req.finalized = true;
        if (clearScaledAmount > 0) {
            underlying.safeTransfer(req.requester, uint256(clearScaledAmount) * SCALE);
        }
        emit UnwrapFinalized(requestId, req.requester, clearScaledAmount);
    }

    /// @notice Timeout escape hatch: if KMS decryption stalls past UNWRAP_TIMEOUT, re-credit requester.
    function cancelUnwrap(uint256 requestId) external {
        if (requestId >= unwrapRequests.length) revert BadRequest();
        UnwrapRequest storage req = unwrapRequests[requestId];
        if (req.finalized || req.cancelled) revert AlreadySettled();
        if (block.timestamp < uint256(req.createdAt) + UNWRAP_TIMEOUT) revert TimeoutNotReached();

        req.cancelled = true;
        euint64 prev = _balances[req.requester];
        euint64 next = FHE.isInitialized(prev) ? FHE.add(prev, req.amount) : req.amount;
        _balances[req.requester] = next;
        FHE.allowThis(next);
        FHE.allow(next, req.requester);
        emit UnwrapCancelled(requestId, req.requester);
    }

    function _transfer(address from, address to, euint64 amount) private returns (euint64 moved) {
        if (to == address(0)) revert ZeroAddress();
        euint64 fromBal = _balances[from];
        if (!FHE.isInitialized(fromBal)) {
            moved = FHE.asEuint64(0);
        } else {
            ebool ok = FHE.le(amount, fromBal);
            moved = FHE.select(ok, amount, FHE.asEuint64(0));
            euint64 newFrom = FHE.sub(fromBal, moved);
            _balances[from] = newFrom;
            FHE.allowThis(newFrom);
            FHE.allow(newFrom, from);
        }

        euint64 toBal = _balances[to];
        euint64 newTo = FHE.isInitialized(toBal) ? FHE.add(toBal, moved) : moved;
        _balances[to] = newTo;
        FHE.allowThis(newTo);
        FHE.allow(newTo, to);
        FHE.allowThis(moved);
        FHE.allow(moved, from);
        FHE.allow(moved, to);

        emit ConfidentialTransfer(from, to);
    }
}

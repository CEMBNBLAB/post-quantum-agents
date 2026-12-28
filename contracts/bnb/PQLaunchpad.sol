// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IMuaVault {
    function threshold() external view returns (uint256);
    function members() external view returns (bytes32[] memory);
}

/// @title PQLaunchpad
/// @notice A sealed-bid token-launch raise whose funds can only settle to an M-of-N post-quantum Mua vault.
/// @dev UNAUDITED. Written for BSC Testnet (97); ML-DSA-65 is checked by the BEP-736 precompile at 0x71,
///      so on a chain without it every commitment fails closed.
///
///      How a bid stays sealed: every wallet escrows the same amount (`maxPerWalletWei`) with a hash of its
///      real bid, so the chain shows nothing about the size while the sale is open. After `endTime` bidders
///      reveal; what they did not bid is returned. This is commit-reveal. No FHE is used by this contract:
///      `fhePolicyHash` only records the sealing policy the founder declared.
///
///      There is no owner, no fee, no pause and no upgrade path. Known limits: a cap per wallet is not a cap
///      per person; a bidder can commit and never reveal (the deposit comes back, the bid does not count);
///      rounding can leave a few wei behind in an oversubscribed sale.
contract PQLaunchpad {
    address private constant MLDSA65VERIFY = address(0x71);
    bytes32 public constant BID_DOMAIN = keccak256("PQA_LAUNCH_BID_V1");
    bytes32 public constant COMMITMENT_DOMAIN = keccak256("PQA_LAUNCH_COMMITMENT_V1");
    /// @notice keccak256 of the published PQAgentCircle (v3) runtime. Only such a vault can be a treasury.
    bytes32 public constant TREASURY_CODE_HASH = 0x4ebf0325f32807969fe307415f41ef0862245d66783d4e8622eb90ed28ca6243;
    uint256 public constant REVEAL_WINDOW = 3 days;
    uint256 public constant MAX_DURATION = 90 days;

    struct Launch {
        address creator;
        address treasury;
        bytes32 fhePolicyHash;
        uint256 softCap;
        uint256 hardCap;
        uint256 maxPerWallet;
        uint64 startTime;
        uint64 endTime;
        bool finalized;
        bool succeeded;
        uint256 bidders;
        uint256 revealedTotal;
    }

    struct Bid {
        bytes32 commitment;
        bytes32 pqKeyHash;
        address recipient;
        uint256 amount;
        bool refunded;
    }

    mapping(bytes32 => Launch) private _launches;
    mapping(bytes32 => mapping(address => Bid)) private _bids;
    uint256 private _lock = 1;

    event LaunchCreated(bytes32 indexed launchId, address indexed creator, address indexed treasury, bytes32 fhePolicyHash, uint256 softCap, uint256 hardCap, uint64 startTime, uint64 endTime, uint256 maxPerWallet);
    event SealedBidCommitted(bytes32 indexed launchId, address indexed bidder, bytes32 commitment, bytes32 pqKeyHash, address recipient);
    event BidRevealed(bytes32 indexed launchId, address indexed bidder, uint256 amount);
    event LaunchFinalized(bytes32 indexed launchId, bool succeeded, uint256 raised, uint256 revealedTotal);
    event Refunded(bytes32 indexed launchId, address indexed bidder, address indexed recipient, uint256 value);

    error LaunchExists();
    error UnknownLaunch();
    error BadTerms();
    error BadTreasury();
    error NotOpen();
    error WrongDeposit();
    error AlreadyCommitted();
    error BadCommitment();
    error BadRecipient();
    error BadSignature();
    error NoBid();
    error NotRevealPhase();
    error AlreadyRevealed();
    error BadReveal();
    error TooEarly();
    error AlreadyFinalized();
    error NotFinalized();
    error NothingToRefund();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    function launch(bytes32 launchId) external view returns (Launch memory) {
        return _launches[launchId];
    }

    function bid(bytes32 launchId, address bidder) external view returns (Bid memory) {
        return _bids[launchId][bidder];
    }

    function createLaunch(
        bytes32 launchId,
        address muaTreasury,
        bytes32 fhePolicyHash,
        uint256 softCapWei,
        uint256 hardCapWei,
        uint64 startTime,
        uint64 endTime,
        uint256 maxPerWalletWei
    ) external {
        if (_launches[launchId].creator != address(0)) revert LaunchExists();
        if (
            launchId == bytes32(0) || softCapWei == 0 || softCapWei > hardCapWei || hardCapWei > type(uint128).max
                || maxPerWalletWei == 0 || maxPerWalletWei > hardCapWei || endTime <= startTime || endTime <= block.timestamp
                || endTime > block.timestamp + MAX_DURATION
        ) revert BadTerms();
        _checkTreasury(muaTreasury);
        _launches[launchId] = Launch(msg.sender, muaTreasury, fhePolicyHash, softCapWei, hardCapWei, maxPerWalletWei, startTime, endTime, false, false, 0, 0);
        emit LaunchCreated(launchId, msg.sender, muaTreasury, fhePolicyHash, softCapWei, hardCapWei, startTime, endTime, maxPerWalletWei);
    }

    /// @dev The code hash alone is not enough: other init code could return the same runtime with a
    ///      one-signature vault, so the members and threshold are checked too.
    function _checkTreasury(address treasury) private view {
        if (treasury.codehash != TREASURY_CODE_HASH) revert BadTreasury();
        bytes32[] memory keys = IMuaVault(treasury).members();
        uint256 threshold = IMuaVault(treasury).threshold();
        if (threshold < 2 || keys.length < threshold || keys.length > 5) revert BadTreasury();
        for (uint256 i = 0; i < keys.length; i++) {
            if (keys[i] == bytes32(0)) revert BadTreasury();
            for (uint256 j = 0; j < i; j++) {
                if (keys[i] == keys[j]) revert BadTreasury();
            }
        }
    }

    /// @notice The hash a bidder publishes while the sale is open. `salt` must be random and kept until the reveal.
    function commitmentOf(bytes32 launchId, address bidder, uint256 amount, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(COMMITMENT_DOMAIN, block.chainid, address(this), launchId, bidder, amount, salt));
    }

    /// @notice What the bidder's ML-DSA-65 key signs: this bid, by this wallet, refundable only to `recipient`.
    function bidDigest(bytes32 launchId, address bidder, bytes32 commitment, address recipient) public view returns (bytes32) {
        return keccak256(abi.encode(BID_DOMAIN, block.chainid, address(this), launchId, bidder, commitment, recipient));
    }

    /// @param mlDsaPublicKeyHashOrProof abi.encode(address recipient, bytes publicKey, bytes signature).
    ///        Every refund of this bid goes to `recipient`, for example the bidder's PQ Safe Wallet.
    function commitSealedBid(bytes32 launchId, bytes32 sealedCommitment, bytes calldata mlDsaPublicKeyHashOrProof) external payable {
        Launch storage l = _launches[launchId];
        if (l.creator == address(0)) revert UnknownLaunch();
        if (block.timestamp < l.startTime || block.timestamp >= l.endTime) revert NotOpen();
        if (msg.value != l.maxPerWallet) revert WrongDeposit();
        Bid storage b = _bids[launchId][msg.sender];
        if (sealedCommitment == bytes32(0)) revert BadCommitment();
        if (b.commitment != bytes32(0)) revert AlreadyCommitted();
        (address recipient, bytes memory publicKey, bytes memory signature) = abi.decode(mlDsaPublicKeyHashOrProof, (address, bytes, bytes));
        if (recipient == address(0) || recipient == address(this)) revert BadRecipient();
        bytes32 digest = bidDigest(launchId, msg.sender, sealedCommitment, recipient);
        (bool ok, bytes memory result) = MLDSA65VERIFY.staticcall(abi.encodePacked(publicKey, digest, signature));
        if (publicKey.length != 1952 || signature.length != 3309 || !ok || result.length != 32 || abi.decode(result, (uint256)) != 1) {
            revert BadSignature();
        }
        b.commitment = sealedCommitment;
        b.pqKeyHash = keccak256(publicKey);
        b.recipient = recipient;
        l.bidders++;
        emit SealedBidCommitted(launchId, msg.sender, sealedCommitment, b.pqKeyHash, recipient);
    }

    function revealBid(bytes32 launchId, uint256 amount, bytes32 salt) external {
        Launch storage l = _launches[launchId];
        Bid storage b = _bids[launchId][msg.sender];
        if (b.commitment == bytes32(0)) revert NoBid();
        if (block.timestamp < l.endTime || block.timestamp >= l.endTime + REVEAL_WINDOW || l.finalized) revert NotRevealPhase();
        if (b.amount != 0) revert AlreadyRevealed();
        if (amount == 0 || amount > l.maxPerWallet || commitmentOf(launchId, msg.sender, amount, salt) != b.commitment) revert BadReveal();
        b.amount = amount;
        l.revealedTotal += amount;
        emit BidRevealed(launchId, msg.sender, amount);
    }

    /// @notice Anyone may call, once the reveal window has closed, or straight after `endTime` when the soft
    ///         cap is already out of reach. Success pays the treasury, up to the hard cap.
    function finalizeLaunch(bytes32 launchId) external nonReentrant {
        Launch storage l = _launches[launchId];
        if (l.creator == address(0)) revert UnknownLaunch();
        if (l.finalized) revert AlreadyFinalized();
        bool unreachable = l.bidders * l.maxPerWallet < l.softCap;
        if (block.timestamp < l.endTime || (!unreachable && block.timestamp < l.endTime + REVEAL_WINDOW)) revert TooEarly();
        uint256 total = l.revealedTotal;
        bool succeeded = total >= l.softCap;
        uint256 raised = !succeeded ? 0 : total < l.hardCap ? total : l.hardCap;
        l.finalized = true;
        l.succeeded = succeeded;
        emit LaunchFinalized(launchId, succeeded, raised, total);
        if (succeeded) _pay(l.treasury, raised);
    }

    /// @notice After finalising: the whole deposit if the sale failed or the bid was never revealed,
    ///         otherwise the part of the deposit the sale did not take. Anyone may call for any bidder: the
    ///         money always goes to the recipient bound in the bid, so a lost wallet key cannot strand it.
    function refund(bytes32 launchId, address bidder) external nonReentrant {
        Launch storage l = _launches[launchId];
        Bid storage b = _bids[launchId][bidder];
        if (b.commitment == bytes32(0)) revert NoBid();
        if (!l.finalized) revert NotFinalized();
        uint256 value = b.refunded ? 0 : l.maxPerWallet - _accepted(l, b.amount);
        if (value == 0) revert NothingToRefund();
        b.refunded = true;
        emit Refunded(launchId, bidder, b.recipient, value);
        _pay(b.recipient, value);
    }

    /// @dev Oversubscribed sales fill every bid by the same fraction, rounded up so the escrow always suffices.
    function _accepted(Launch storage l, uint256 amount) private view returns (uint256) {
        if (!l.succeeded || amount == 0) return 0;
        uint256 total = l.revealedTotal;
        return total <= l.hardCap ? amount : (amount * l.hardCap + total - 1) / total;
    }

    function _pay(address to, uint256 value) private {
        (bool success,) = to.call{value: value}("");
        if (!success) revert TransferFailed();
    }
}

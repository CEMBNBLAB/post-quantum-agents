// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IBuybackRouter {
    function WETH() external view returns (address);
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        payable;
}

interface IBuybackToken {
    function balanceOf(address owner) external view returns (uint256);
}

/// @title PQABuybackSplitter
/// @notice Takes protocol revenue in BNB and splits it: one share buys $PQA on a PancakeSwap V2 router straight to the
///         burn address, the rest goes to a development treasury and a relayer pool.
/// @dev UNAUDITED and not deployed. The owner changes the split (the buyback share never below MIN_BUYBACK_BPS), the
///      recipients, router, keeper and delay only through the timelock, and may pause buybacks at once. BNB leaves only
///      through `executeBuybackAndDistribute`; $PQA held here can only be burned. The caller of a buyback chooses
///      `minPqaOut`, so the keeper is trusted to quote it honestly; the router is trusted with the buyback share.
contract PQABuybackSplitter {
    address public constant DEAD_ADDRESS = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant MIN_BUYBACK_BPS = 2_500;
    uint256 public constant DEFAULT_TIMELOCK_DELAY = 24 hours;
    uint256 public constant MIN_TIMELOCK_DELAY = 1 hours;
    uint256 public constant MAX_TIMELOCK_DELAY = 7 days;
    uint256 public constant TIMELOCK_EXPIRY = 7 days;
    bytes32 public constant SOURCE_DIRECT = "DIRECT";

    uint8 private constant ACTION_SPLIT = 1;
    uint8 private constant ACTION_DEV_TREASURY = 2;
    uint8 private constant ACTION_RELAYER_POOL = 3;
    uint8 private constant ACTION_ROUTER = 4;
    uint8 private constant ACTION_KEEPER = 5;
    uint8 private constant ACTION_DELAY = 6;
    uint8 private constant ACTION_RESCUE = 7;

    address public immutable pqaToken;
    address public immutable wbnb;

    uint256 public buybackBps = 5_000;
    uint256 public devBps = 3_000;
    uint256 public relayerBps = 2_000;

    address public owner;
    address public pendingOwner;
    /// @notice Goes up on every owner change; operations queued in an earlier epoch can never execute.
    uint64 public adminEpoch = 1;
    uint64 public timelockNonce;
    uint256 public timelockDelay;
    bool public paused;

    address public router;
    address public keeper;
    address public devTreasury;
    address public relayerPool;

    uint256 public totalBnbReceived;
    uint256 public totalBuybackBnb;
    uint256 public totalPqaBurned;
    uint256 public totalDevBnb;
    uint256 public totalRelayerBnb;
    uint256 public buybackEpoch;
    mapping(bytes32 => uint256) public revenueBySource;

    struct TimelockOp {
        uint64 eta;
        uint64 expiresAt;
        uint64 epoch;
        uint8 actionType;
        bool executed;
        bool canceled;
        bytes32 paramsHash;
    }

    mapping(bytes32 => TimelockOp) public timelockOps;
    uint256 private _locked = 1;

    event RevenueReceived(address indexed from, bytes32 indexed sourceTag, uint256 amount);
    event BuybackBurned(uint256 indexed epoch, uint256 totalBnb, uint256 buybackBnb, uint256 pqaBurned, uint256 devBnb, uint256 relayerBnb, address caller);
    event StrandedPqaBurned(uint256 amount, address caller);
    event Paused(address indexed by);
    event Unpaused(address indexed by);
    event OwnershipTransferStarted(address indexed owner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferCanceled(address indexed owner, address indexed canceledPendingOwner);
    event TimelockQueued(bytes32 indexed opId, uint8 indexed actionType, bytes32 paramsHash, uint64 eta, uint64 expiresAt);
    event TimelockExecuted(bytes32 indexed opId, uint8 indexed actionType);
    event TimelockCanceled(bytes32 indexed opId, uint8 indexed actionType);
    event SplitUpdated(uint256 buybackBps, uint256 devBps, uint256 relayerBps);
    event DevTreasuryUpdated(address indexed previous, address indexed current);
    event RelayerPoolUpdated(address indexed previous, address indexed current);
    event RouterUpdated(address indexed previous, address indexed current);
    event KeeperUpdated(address indexed previous, address indexed current);
    event TimelockDelayUpdated(uint256 previous, uint256 current);
    event TokenRescued(address indexed token, address indexed to, uint256 amount);

    error BadConfig();
    error NotOwner();
    error NotKeeperOrOwner();
    error NotPendingOwner();
    error NoPendingTransfer();
    error IsPaused();
    error ZeroAmount();
    error Expired();
    error Slippage();
    error TransferFailed();
    error CannotRescuePqa();
    error Reentrancy();
    error UnknownOperation();
    error OperationExecuted();
    error OperationCanceled();
    error StaleOperation();
    error OperationMismatch();
    error TimelockNotReady();
    error TimelockExpired();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @param timelockDelay_ Seconds a queued change must wait; 0 means DEFAULT_TIMELOCK_DELAY.
    constructor(address pqaToken_, address router_, address devTreasury_, address relayerPool_, address keeper_, uint256 timelockDelay_) {
        if (timelockDelay_ == 0) timelockDelay_ = DEFAULT_TIMELOCK_DELAY;
        if (pqaToken_.code.length == 0 || router_.code.length == 0) revert BadConfig();
        _checkRecipient(devTreasury_);
        _checkRecipient(relayerPool_);
        _checkDelay(timelockDelay_);
        address weth = IBuybackRouter(router_).WETH();
        if (weth == address(0)) revert BadConfig();
        pqaToken = pqaToken_;
        wbnb = weth;
        router = router_;
        devTreasury = devTreasury_;
        relayerPool = relayerPool_;
        keeper = keeper_;
        timelockDelay = timelockDelay_;
        owner = msg.sender;
    }

    // ---- Revenue ----

    receive() external payable {
        _record(SOURCE_DIRECT);
    }

    function depositRevenue(bytes32 sourceTag) external payable {
        if (msg.value == 0) revert ZeroAmount();
        _record(sourceTag == bytes32(0) ? SOURCE_DIRECT : sourceTag);
    }

    function _record(bytes32 sourceTag) private {
        totalBnbReceived += msg.value;
        revenueBySource[sourceTag] += msg.value;
        emit RevenueReceived(msg.sender, sourceTag, msg.value);
    }

    // ---- Buyback ----

    /// @notice Splits the whole balance. `minPqaOut` is the least $PQA that must arrive at the burn address.
    function executeBuybackAndDistribute(uint256 minPqaOut, uint256 deadline) external nonReentrant {
        if (msg.sender != keeper && msg.sender != owner) revert NotKeeperOrOwner();
        if (paused) revert IsPaused();
        if (minPqaOut == 0) revert ZeroAmount();
        if (deadline < block.timestamp) revert Expired();
        uint256 balance = address(this).balance;
        if (balance == 0) revert ZeroAmount();
        uint256 buybackBnb = balance * buybackBps / BPS_DENOMINATOR;
        uint256 devBnb = balance * devBps / BPS_DENOMINATOR;
        uint256 relayerBnb = balance - buybackBnb - devBnb;

        address[] memory path = new address[](2);
        path[0] = wbnb;
        path[1] = pqaToken;
        uint256 before = _burned();
        IBuybackRouter(router).swapExactETHForTokensSupportingFeeOnTransferTokens{value: buybackBnb}(minPqaOut, path, DEAD_ADDRESS, deadline);
        uint256 pqaBurned = _burned() - before;
        if (pqaBurned < minPqaOut) revert Slippage();

        totalBuybackBnb += buybackBnb;
        totalPqaBurned += pqaBurned;
        totalDevBnb += devBnb;
        totalRelayerBnb += relayerBnb;
        uint256 epoch = ++buybackEpoch;
        emit BuybackBurned(epoch, balance, buybackBnb, pqaBurned, devBnb, relayerBnb, msg.sender);
        _sendBnb(devTreasury, devBnb);
        _sendBnb(relayerPool, relayerBnb);
    }

    /// @notice Anyone may call: $PQA sent here by mistake goes to the burn address and nowhere else.
    function burnStrandedPqa() external nonReentrant {
        uint256 held = IBuybackToken(pqaToken).balanceOf(address(this));
        if (held == 0) revert ZeroAmount();
        uint256 before = _burned();
        _transfer(pqaToken, DEAD_ADDRESS, held);
        uint256 amount = _burned() - before;
        totalPqaBurned += amount;
        emit StrandedPqaBurned(amount, msg.sender);
    }

    // ---- Owner ----

    function pause() external onlyOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0) || newOwner == owner) revert BadConfig();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address previous = owner;
        owner = msg.sender;
        pendingOwner = address(0);
        adminEpoch++;
        emit OwnershipTransferred(previous, msg.sender);
    }

    function cancelOwnershipTransfer() external onlyOwner {
        address pending = pendingOwner;
        if (pending == address(0)) revert NoPendingTransfer();
        pendingOwner = address(0);
        emit OwnershipTransferCanceled(owner, pending);
    }

    // ---- Timelocked changes ----

    function scheduleSplit(uint256 buyback, uint256 dev, uint256 relayer) external onlyOwner returns (bytes32) {
        _checkSplit(buyback, dev, relayer);
        return _queue(ACTION_SPLIT, keccak256(abi.encode(buyback, dev, relayer)));
    }

    function executeSplit(bytes32 opId, uint256 buyback, uint256 dev, uint256 relayer) external onlyOwner nonReentrant {
        _checkSplit(buyback, dev, relayer);
        _consumeTimelockOp(opId, ACTION_SPLIT, keccak256(abi.encode(buyback, dev, relayer)));
        buybackBps = buyback;
        devBps = dev;
        relayerBps = relayer;
        emit SplitUpdated(buyback, dev, relayer);
    }

    function scheduleDevTreasury(address next) external onlyOwner returns (bytes32) {
        _checkRecipient(next);
        return _queue(ACTION_DEV_TREASURY, keccak256(abi.encode(next)));
    }

    function executeDevTreasury(bytes32 opId, address next) external onlyOwner nonReentrant {
        _checkRecipient(next);
        _consumeTimelockOp(opId, ACTION_DEV_TREASURY, keccak256(abi.encode(next)));
        emit DevTreasuryUpdated(devTreasury, next);
        devTreasury = next;
    }

    function scheduleRelayerPool(address next) external onlyOwner returns (bytes32) {
        _checkRecipient(next);
        return _queue(ACTION_RELAYER_POOL, keccak256(abi.encode(next)));
    }

    function executeRelayerPool(bytes32 opId, address next) external onlyOwner nonReentrant {
        _checkRecipient(next);
        _consumeTimelockOp(opId, ACTION_RELAYER_POOL, keccak256(abi.encode(next)));
        emit RelayerPoolUpdated(relayerPool, next);
        relayerPool = next;
    }

    function scheduleRouter(address next) external onlyOwner nonReentrant returns (bytes32) {
        _checkRouter(next);
        return _queue(ACTION_ROUTER, keccak256(abi.encode(next)));
    }

    function executeRouter(bytes32 opId, address next) external onlyOwner nonReentrant {
        _checkRouter(next);
        _consumeTimelockOp(opId, ACTION_ROUTER, keccak256(abi.encode(next)));
        emit RouterUpdated(router, next);
        router = next;
    }

    function scheduleKeeper(address next) external onlyOwner returns (bytes32) {
        return _queue(ACTION_KEEPER, keccak256(abi.encode(next)));
    }

    function executeKeeper(bytes32 opId, address next) external onlyOwner nonReentrant {
        _consumeTimelockOp(opId, ACTION_KEEPER, keccak256(abi.encode(next)));
        emit KeeperUpdated(keeper, next);
        keeper = next;
    }

    function scheduleTimelockDelay(uint256 next) external onlyOwner returns (bytes32) {
        _checkDelay(next);
        return _queue(ACTION_DELAY, keccak256(abi.encode(next)));
    }

    function executeTimelockDelay(bytes32 opId, uint256 next) external onlyOwner nonReentrant {
        _checkDelay(next);
        _consumeTimelockOp(opId, ACTION_DELAY, keccak256(abi.encode(next)));
        emit TimelockDelayUpdated(timelockDelay, next);
        timelockDelay = next;
    }

    function scheduleRescueToken(address token, address to, uint256 amount) external onlyOwner returns (bytes32) {
        _checkRescue(token, to, amount);
        return _queue(ACTION_RESCUE, keccak256(abi.encode(token, to, amount)));
    }

    function executeRescueToken(bytes32 opId, address token, address to, uint256 amount) external onlyOwner nonReentrant {
        _checkRescue(token, to, amount);
        _consumeTimelockOp(opId, ACTION_RESCUE, keccak256(abi.encode(token, to, amount)));
        emit TokenRescued(token, to, amount);
        _transfer(token, to, amount);
    }

    function cancelTimelockOp(bytes32 opId) external onlyOwner {
        TimelockOp storage op = _pendingOp(opId);
        op.canceled = true;
        emit TimelockCanceled(opId, op.actionType);
    }

    // ---- Internal ----

    /// @dev This contract as a recipient would count the same BNB as revenue again.
    function _checkRecipient(address recipient) private view {
        if (recipient == address(0) || recipient == address(this)) revert BadConfig();
    }

    function _checkSplit(uint256 buyback, uint256 dev, uint256 relayer) private pure {
        if (buyback < MIN_BUYBACK_BPS || buyback + dev + relayer != BPS_DENOMINATOR) revert BadConfig();
    }

    function _checkDelay(uint256 delay) private pure {
        if (delay < MIN_TIMELOCK_DELAY || delay > MAX_TIMELOCK_DELAY) revert BadConfig();
    }

    function _checkRouter(address next) private view {
        if (next.code.length == 0 || IBuybackRouter(next).WETH() != wbnb) revert BadConfig();
    }

    function _checkRescue(address token, address to, uint256 amount) private view {
        if (token == pqaToken) revert CannotRescuePqa();
        if (token.code.length == 0 || to == address(0) || amount == 0) revert BadConfig();
    }

    function _burned() private view returns (uint256) {
        return IBuybackToken(pqaToken).balanceOf(DEAD_ADDRESS);
    }

    function _sendBnb(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @dev Accepts tokens that return nothing; refuses `false`.
    function _transfer(address token, address to, uint256 amount) private {
        (bool ok, bytes memory out) = token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        if (!ok || (out.length != 0 && !abi.decode(out, (bool)))) revert TransferFailed();
    }

    function _queue(uint8 actionType, bytes32 paramsHash) private returns (bytes32 opId) {
        opId = keccak256(abi.encode(block.chainid, address(this), adminEpoch, ++timelockNonce, actionType, paramsHash));
        uint64 eta = uint64(block.timestamp + timelockDelay);
        uint64 expiresAt = uint64(eta + TIMELOCK_EXPIRY);
        timelockOps[opId] = TimelockOp(eta, expiresAt, adminEpoch, actionType, false, false, paramsHash);
        emit TimelockQueued(opId, actionType, paramsHash, eta, expiresAt);
    }

    function _pendingOp(bytes32 opId) private view returns (TimelockOp storage op) {
        op = timelockOps[opId];
        if (op.eta == 0) revert UnknownOperation();
        if (op.executed) revert OperationExecuted();
        if (op.canceled) revert OperationCanceled();
    }

    /// @dev Marks the operation executed before the caller changes any state.
    function _consumeTimelockOp(bytes32 opId, uint8 expectedAction, bytes32 paramsHash) private {
        TimelockOp storage op = _pendingOp(opId);
        if (op.epoch != adminEpoch) revert StaleOperation();
        if (op.actionType != expectedAction || op.paramsHash != paramsHash) revert OperationMismatch();
        if (block.timestamp < op.eta) revert TimelockNotReady();
        if (block.timestamp > op.expiresAt) revert TimelockExpired();
        op.executed = true;
        emit TimelockExecuted(opId, expectedAction);
    }
}

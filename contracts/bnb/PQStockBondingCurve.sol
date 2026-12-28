// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {PQToken} from "./PQToken.sol";

interface IRouterFactory {
    function factory() external view returns (address);
}

interface IStockFactory {
    function getPair(address a, address b) external view returns (address);
    function createPair(address a, address b) external returns (address);
}

interface IStockPair {
    function mint(address to) external returns (uint256);
}

interface IQuoteToken {
    function decimals() external view returns (uint8);
    function balanceOf(address owner) external view returns (uint256);
}

/// @title PQStockBondingCurve
/// @notice PQBondingCurve's constant-product curve with virtual reserves, quoted in a whitelisted ERC-20 instead of
///         BNB. When a curve has raised its graduation threshold, trading stops and the quote reserve and unsold
///         tokens can be moved to a PancakeSwap V2 token/quote pool whose LP tokens are burned.
/// @dev UNAUDITED. Written for BSC Testnet (97). The admin chooses which quote tokens may be used and may pause new
///      launches and buys per quote. The admin cannot stop sells, move reserves, or change the curve settings of a
///      token that already exists. A quote token must be a plain 18-decimal ERC-20: transfers that move any other amount
///      than asked are refused. A whitelisted token that later rebases or blocks this contract would harm its own
///      pool; whitelisting is what rules that out.
///      Changing the platform fee, the fee recipient or an existing quote token's settings is timelocked: queued,
///      then executed by the admin after `adminTimelock` and within TIMELOCK_GRACE_PERIOD. The fee in force when a
///      trade happens applies to every curve, and fees not yet claimed go to whoever is the recipient at claim time.
///      Pausing and first-time registration of a quote token are immediate. Admin transfer takes two steps.
///      Every trade rounds toward the curve, so (virtual quote x virtual tokens) never decreases.
contract PQStockBondingCurve {
    address private constant MLDSA65VERIFY = address(0x71);
    address public constant LP_BURN = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    uint256 public constant CURVE_SUPPLY = 800_000_000e18;
    uint256 public constant MAX_FEE_BPS = 500;
    uint256 public constant MIN_RESERVE = 0.001 ether;
    uint256 public constant MAX_RESERVE = 10_000 ether;
    uint256 public constant MAX_PAGE = 50;

    uint256 public constant MIN_TIMELOCK = 1 hours;
    uint256 public constant MAX_TIMELOCK = 7 days;
    uint256 public constant DEFAULT_TIMELOCK = 24 hours;
    uint256 public constant TIMELOCK_GRACE_PERIOD = 7 days;
    uint8 private constant ACTION_FEE_RECIPIENT = 1;
    uint8 private constant ACTION_FEE_BPS = 2;
    uint8 private constant ACTION_QUOTE_CONFIG = 3;

    address public immutable dexRouter;
    uint256 public immutable adminTimelock;

    uint256 public feeBps;
    address public feeRecipient;
    address public admin;
    address public pendingOwner;
    /// @notice Goes up on every admin change; operations queued in an earlier epoch can never execute.
    uint64 public adminEpoch = 1;
    uint64 public timelockNonce;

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

    struct QuoteConfig {
        bool enabled;
        bool paused;
        string symbol;
        uint256 graduationThreshold;
        uint256 virtualQuoteReserve;
        uint256 creationFee;
    }

    /// @dev The three curve settings are copied from the config at launch and never change for that token.
    struct Curve {
        address creator;
        uint64 createdAt;
        uint64 lastTradeAt;
        bool graduated;
        bool migrated;
        address quoteToken;
        bytes32 pqKeyHash;
        uint256 quoteReserve;
        uint256 tokensSold;
        uint256 volume;
        uint256 trades;
        uint256 virtualQuoteReserve;
        uint256 virtualTokenReserve;
        uint256 graduationThreshold;
        string metadataURI;
    }

    struct TokenInfo {
        address token;
        address creator;
        address quoteToken;
        string name;
        string symbol;
        string metadataURI;
        bool pqVerified;
        bytes32 pqKeyHash;
        bool graduated;
        bool migrated;
        uint64 createdAt;
        uint64 lastTradeAt;
        uint256 quoteReserve;
        uint256 tokensSold;
        uint256 volume;
        uint256 trades;
        uint256 virtualQuoteReserve;
        uint256 virtualTokenReserve;
        uint256 graduationThreshold;
    }

    struct Quote {
        uint256 tokensOut;
        uint256 gross;
        uint256 net;
        uint256 fee;
        bool graduates;
    }

    mapping(address => QuoteConfig) private _configs;
    address[] private _quoteTokens;
    mapping(address => Curve) private _curves;
    address[] private _tokens;
    /// @notice Platform fees waiting to be claimed, per quote token.
    mapping(address => uint256) public accruedFees;
    uint256 private _locked = 1;

    event QuoteTokenSet(address indexed quoteToken, string symbol, uint256 graduationThreshold, uint256 virtualQuoteReserve, uint256 creationFee, bool enabled);
    event QuotePauseSet(address indexed quoteToken, bool paused);
    event TokenCreated(address indexed token, address indexed creator, address indexed quoteToken, string name, string symbol, string metadataURI, bytes32 pqKeyHash);
    event Trade(address indexed token, address indexed trader, bool isBuy, uint256 quoteAmount, uint256 tokenAmount, uint256 fee, uint256 quoteReserve, uint256 tokensSold);
    event TokenGraduated(address indexed token, uint256 quoteReserve, uint256 tokensSold);
    event LiquidityMigrated(address indexed token, address indexed pair, uint256 quoteAmount, uint256 tokenAmount, uint256 liquidity);
    event FeesWithdrawn(address indexed quoteToken, address indexed to, uint256 value);

    event OwnershipTransferStarted(address indexed owner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferCanceled(address indexed owner, address indexed canceledPendingOwner);
    event TimelockQueued(bytes32 indexed opId, uint8 indexed actionType, bytes32 paramsHash, uint64 eta, uint64 expiresAt);
    event TimelockExecuted(bytes32 indexed opId, uint8 indexed actionType);
    event TimelockCanceled(bytes32 indexed opId, uint8 indexed actionType);
    event FeeRecipientUpdated(address indexed previousRecipient, address indexed newRecipient);
    event FeeBpsUpdated(uint256 previousFeeBps, uint256 newFeeBps);

    error NotPendingOwner();
    error NoPendingTransfer();
    error QuoteAlreadyConfigured();
    error UnknownOperation();
    error OperationExecuted();
    error OperationCanceled();
    error StaleOperation();
    error OperationMismatch();
    error TimelockNotReady();
    error TimelockExpired();
    error BadConfig();
    error NotAdmin();
    error QuoteNotWhitelisted();
    error QuotePaused();
    error BadMetadata();
    error BadPqSignature();
    error UnknownToken();
    error Graduated();
    error NotGraduated();
    error AlreadyMigrated();
    error ZeroAmount();
    error Slippage();
    error InsufficientReserve();
    error NothingToWithdraw();
    error TransferFailed();
    error BalanceMismatch();
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    /// @param timelockDelay Seconds a queued change must wait; 0 means DEFAULT_TIMELOCK.
    constructor(uint256 fee, address recipient, address router, uint256 timelockDelay) {
        if (timelockDelay == 0) timelockDelay = DEFAULT_TIMELOCK;
        if (
            fee > MAX_FEE_BPS || recipient == address(0) || router == address(0)
                || timelockDelay < MIN_TIMELOCK || timelockDelay > MAX_TIMELOCK
        ) revert BadConfig();
        feeBps = fee;
        feeRecipient = recipient;
        dexRouter = router;
        adminTimelock = timelockDelay;
        admin = msg.sender;
    }

    function owner() external view returns (address) {
        return admin;
    }

    function transferOwnership(address newOwner) external onlyAdmin {
        if (newOwner == address(0) || newOwner == admin) revert BadConfig();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(admin, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address previous = admin;
        admin = msg.sender;
        pendingOwner = address(0);
        adminEpoch++;
        emit OwnershipTransferred(previous, msg.sender);
    }

    function cancelOwnershipTransfer() external onlyAdmin {
        address pending = pendingOwner;
        if (pending == address(0)) revert NoPendingTransfer();
        pendingOwner = address(0);
        emit OwnershipTransferCanceled(admin, pending);
    }

    function queueFeeRecipient(address newRecipient) external onlyAdmin returns (bytes32 opId) {
        _checkRecipient(newRecipient);
        return _queue(ACTION_FEE_RECIPIENT, keccak256(abi.encode(newRecipient)));
    }

    function executeFeeRecipient(bytes32 opId, address newRecipient) external onlyAdmin nonReentrant {
        _checkRecipient(newRecipient);
        _consumeTimelockOp(opId, ACTION_FEE_RECIPIENT, keccak256(abi.encode(newRecipient)));
        emit FeeRecipientUpdated(feeRecipient, newRecipient);
        feeRecipient = newRecipient;
    }

    function queueFeeBps(uint256 newFeeBps) external onlyAdmin returns (bytes32 opId) {
        if (newFeeBps > MAX_FEE_BPS) revert BadConfig();
        return _queue(ACTION_FEE_BPS, keccak256(abi.encode(newFeeBps)));
    }

    function executeFeeBps(bytes32 opId, uint256 newFeeBps) external onlyAdmin nonReentrant {
        if (newFeeBps > MAX_FEE_BPS) revert BadConfig();
        _consumeTimelockOp(opId, ACTION_FEE_BPS, keccak256(abi.encode(newFeeBps)));
        emit FeeBpsUpdated(feeBps, newFeeBps);
        feeBps = newFeeBps;
    }

    function queueQuoteTokenConfig(
        address quoteToken,
        string calldata symbol,
        uint256 graduationThreshold,
        uint256 virtualQuoteReserve,
        uint256 creationFee,
        bool enabled
    ) external onlyAdmin nonReentrant returns (bytes32 opId) {
        _checkQuoteConfig(quoteToken, symbol, graduationThreshold, virtualQuoteReserve, creationFee);
        return _queue(ACTION_QUOTE_CONFIG, keccak256(abi.encode(quoteToken, symbol, graduationThreshold, virtualQuoteReserve, creationFee, enabled)));
    }

    function executeQuoteTokenConfig(
        bytes32 opId,
        address quoteToken,
        string calldata symbol,
        uint256 graduationThreshold,
        uint256 virtualQuoteReserve,
        uint256 creationFee,
        bool enabled
    ) external onlyAdmin nonReentrant {
        _checkQuoteConfig(quoteToken, symbol, graduationThreshold, virtualQuoteReserve, creationFee);
        _consumeTimelockOp(opId, ACTION_QUOTE_CONFIG, keccak256(abi.encode(quoteToken, symbol, graduationThreshold, virtualQuoteReserve, creationFee, enabled)));
        _setQuoteConfig(quoteToken, symbol, graduationThreshold, virtualQuoteReserve, creationFee, enabled);
    }

    function cancelTimelockOp(bytes32 opId) external onlyAdmin {
        TimelockOp storage op = _pendingOp(opId);
        op.canceled = true;
        emit TimelockCanceled(opId, op.actionType);
    }

    /// @notice Registers a new quote token at once. Changing or disabling a registered one goes through the timelock.
    function setQuoteToken(
        address quoteToken,
        string calldata symbol,
        uint256 graduationThreshold,
        uint256 virtualQuoteReserve,
        uint256 creationFee,
        bool enabled
    ) external onlyAdmin nonReentrant {
        if (_configs[quoteToken].graduationThreshold != 0) revert QuoteAlreadyConfigured();
        _checkQuoteConfig(quoteToken, symbol, graduationThreshold, virtualQuoteReserve, creationFee);
        _setQuoteConfig(quoteToken, symbol, graduationThreshold, virtualQuoteReserve, creationFee, enabled);
    }

    /// @notice Stops new launches and buys for one quote token. Sells and migration keep working.
    function setQuotePaused(address quoteToken, bool paused) external onlyAdmin nonReentrant {
        if (_configs[quoteToken].graduationThreshold == 0) revert QuoteNotWhitelisted();
        _configs[quoteToken].paused = paused;
        emit QuotePauseSet(quoteToken, paused);
    }

    /// @param pqPublicKey Optional ML-DSA-65 key; with `pqSignature` over `creationDigest`. It shows the creator
    ///        holds that key, not who the creator is.
    /// @param initialQuoteIn The creator's first buy. The creation fee, if any, is taken in addition to it.
    function createToken(
        address quoteToken,
        string memory name,
        string memory symbol,
        string memory metadataURI,
        bytes memory pqPublicKey,
        bytes memory pqSignature,
        uint256 initialQuoteIn,
        uint256 minInitialTokensOut
    ) external nonReentrant returns (address token) {
        QuoteConfig storage q = _tradable(quoteToken);
        _checkMetadata(name, symbol, metadataURI);
        bytes32 pqKeyHash;
        if (pqPublicKey.length != 0 || pqSignature.length != 0) {
            _checkPq(creationDigest(msg.sender, quoteToken, name, symbol, metadataURI), pqPublicKey, pqSignature);
            pqKeyHash = keccak256(pqPublicKey);
        }
        token = address(new PQToken(name, symbol, TOTAL_SUPPLY, address(this)));
        Curve storage c = _register(token, quoteToken, q, metadataURI, pqKeyHash);
        emit TokenCreated(token, msg.sender, quoteToken, name, symbol, metadataURI, pqKeyHash);

        uint256 fee = q.creationFee;
        if (fee != 0) {
            _pull(quoteToken, fee);
            accruedFees[quoteToken] += fee;
        }
        if (initialQuoteIn != 0) _buy(token, c, initialQuoteIn, minInitialTokensOut);
        else if (minInitialTokensOut != 0) revert Slippage();
    }

    function creationDigest(address creator, address quoteToken, string memory name, string memory symbol, string memory metadataURI)
        public view returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), creator, quoteToken, name, symbol, metadataURI));
    }

    /// @notice Needs an allowance of `quoteAmountIn`. Past the threshold the excess is sent back.
    function buy(address token, uint256 quoteAmountIn, uint256 minTokensOut) external nonReentrant {
        Curve storage c = _open(token);
        _tradable(c.quoteToken);
        if (quoteAmountIn == 0) revert ZeroAmount();
        _buy(token, c, quoteAmountIn, minTokensOut);
    }

    /// @notice Always open before graduation, whatever the quote token's pause or whitelist state.
    function sell(address token, uint256 tokenAmount, uint256 minQuoteOut) external nonReentrant {
        Curve storage c = _open(token);
        if (tokenAmount == 0) revert ZeroAmount();
        uint256 gross = _quoteSell(c, tokenAmount);
        uint256 fee = _fee(gross);
        uint256 net = gross - fee;
        if (net == 0) revert ZeroAmount();
        if (net < minQuoteOut) revert Slippage();
        if (gross > c.quoteReserve || tokenAmount > c.tokensSold) revert InsufficientReserve();

        address quoteToken = c.quoteToken;
        c.quoteReserve -= gross;
        c.tokensSold -= tokenAmount;
        c.volume += gross;
        c.trades++;
        c.lastTradeAt = uint64(block.timestamp);
        accruedFees[quoteToken] += fee;
        emit Trade(token, msg.sender, false, net, tokenAmount, fee, c.quoteReserve, c.tokensSold);

        if (!PQToken(token).transferFrom(msg.sender, address(this), tokenAmount)) revert TransferFailed();
        _pay(quoteToken, msg.sender, net);
    }

    /// @notice Anyone may call, once. Seeds the token/quote pair, burns the LP tokens and unlocks the token.
    function migrateLiquidity(address token) external nonReentrant {
        Curve storage c = _known(token);
        if (!c.graduated) revert NotGraduated();
        if (c.migrated) revert AlreadyMigrated();
        c.migrated = true;
        address quoteToken = c.quoteToken;
        uint256 quoteAmount = c.quoteReserve;
        uint256 tokenAmount = TOTAL_SUPPLY - c.tokensSold;
        c.quoteReserve = 0;

        // Straight to the pair, as in PQBondingCurve: the router's addLiquidity can be blocked by dust.
        IStockFactory factory = IStockFactory(IRouterFactory(dexRouter).factory());
        address pair = factory.getPair(token, quoteToken);
        if (pair == address(0)) pair = factory.createPair(token, quoteToken);
        _pay(quoteToken, pair, quoteAmount);
        if (!PQToken(token).transfer(pair, tokenAmount)) revert TransferFailed();
        uint256 liquidity = IStockPair(pair).mint(LP_BURN);
        PQToken(token).unlock();
        emit LiquidityMigrated(token, pair, quoteAmount, tokenAmount, liquidity);
    }

    /// @notice Anyone may call; the fees only ever go to `feeRecipient`.
    function claimFees(address quoteToken) external nonReentrant {
        uint256 value = accruedFees[quoteToken];
        if (value == 0) revert NothingToWithdraw();
        accruedFees[quoteToken] = 0;
        emit FeesWithdrawn(quoteToken, feeRecipient, value);
        _pay(quoteToken, feeRecipient, value);
    }

    function quoteBuy(address token, uint256 quoteIn) external view returns (uint256 tokensOut, uint256 fee, uint256 refund, bool graduates) {
        Curve storage c = _known(token);
        if (c.graduated || quoteIn == 0) return (0, 0, 0, false);
        Quote memory q = _quoteBuy(c, quoteIn);
        return (q.tokensOut, q.fee, quoteIn - q.gross, q.graduates);
    }

    /// @notice `quoteOut` is what the seller receives, after the fee.
    function quoteSell(address token, uint256 tokenAmount) external view returns (uint256 quoteOut, uint256 fee) {
        Curve storage c = _known(token);
        if (c.graduated || tokenAmount == 0 || tokenAmount > c.tokensSold) return (0, 0);
        uint256 gross = _quoteSell(c, tokenAmount);
        fee = _fee(gross);
        quoteOut = gross - fee;
    }

    function getQuoteConfig(address quoteToken) external view returns (QuoteConfig memory) {
        return _configs[quoteToken];
    }

    /// @notice Every quote token ever configured, including disabled ones.
    function getQuoteTokens() external view returns (address[] memory) {
        return _quoteTokens;
    }

    function getTokenCount() external view returns (uint256) {
        return _tokens.length;
    }

    function getTokenInfo(address token) public view returns (TokenInfo memory info) {
        Curve storage c = _known(token);
        info.token = token;
        info.creator = c.creator;
        info.quoteToken = c.quoteToken;
        info.name = PQToken(token).name();
        info.symbol = PQToken(token).symbol();
        info.metadataURI = c.metadataURI;
        info.pqVerified = c.pqKeyHash != bytes32(0);
        info.pqKeyHash = c.pqKeyHash;
        info.graduated = c.graduated;
        info.migrated = c.migrated;
        info.createdAt = c.createdAt;
        info.lastTradeAt = c.lastTradeAt;
        info.quoteReserve = c.quoteReserve;
        info.tokensSold = c.tokensSold;
        info.volume = c.volume;
        info.trades = c.trades;
        info.virtualQuoteReserve = c.virtualQuoteReserve;
        info.virtualTokenReserve = c.virtualTokenReserve;
        info.graduationThreshold = c.graduationThreshold;
    }

    /// @notice Tokens in creation order, at most MAX_PAGE at a time.
    function getTokens(uint256 offset, uint256 limit) external view returns (TokenInfo[] memory page) {
        uint256 total = _tokens.length;
        if (limit > MAX_PAGE) limit = MAX_PAGE;
        uint256 size = offset >= total ? 0 : total - offset < limit ? total - offset : limit;
        page = new TokenInfo[](size);
        for (uint256 i = 0; i < size; i++) {
            page[i] = getTokenInfo(_tokens[offset + i]);
        }
    }

    /// @dev This contract as recipient would strand the fees.
    function _checkRecipient(address recipient) private view {
        if (recipient == address(0) || recipient == address(this)) revert BadConfig();
    }

    function _checkQuoteConfig(address quoteToken, string calldata symbol, uint256 graduationThreshold, uint256 virtualQuoteReserve, uint256 creationFee)
        private view
    {
        if (
            quoteToken.code.length == 0 || bytes(symbol).length == 0 || bytes(symbol).length > 10
                || virtualQuoteReserve < MIN_RESERVE || virtualQuoteReserve > MAX_RESERVE
                || graduationThreshold < MIN_RESERVE || graduationThreshold > MAX_RESERVE
                || graduationThreshold > virtualQuoteReserve * 100 || virtualQuoteReserve > graduationThreshold * 100
                || creationFee > graduationThreshold || IQuoteToken(quoteToken).decimals() != 18
        ) revert BadConfig();
    }

    /// @dev Keeps the pause state.
    function _setQuoteConfig(
        address quoteToken,
        string calldata symbol,
        uint256 graduationThreshold,
        uint256 virtualQuoteReserve,
        uint256 creationFee,
        bool enabled
    ) private {
        QuoteConfig storage q = _configs[quoteToken];
        if (q.graduationThreshold == 0) _quoteTokens.push(quoteToken);
        q.enabled = enabled;
        q.symbol = symbol;
        q.graduationThreshold = graduationThreshold;
        q.virtualQuoteReserve = virtualQuoteReserve;
        q.creationFee = creationFee;
        emit QuoteTokenSet(quoteToken, symbol, graduationThreshold, virtualQuoteReserve, creationFee, enabled);
    }

    /// @dev The nonce makes every queued operation distinct, so identical parameters never overwrite each other.
    function _queue(uint8 actionType, bytes32 paramsHash) private returns (bytes32 opId) {
        opId = keccak256(abi.encode(block.chainid, address(this), adminEpoch, ++timelockNonce, actionType, paramsHash));
        uint64 eta = uint64(block.timestamp + adminTimelock);
        uint64 expiresAt = uint64(eta + TIMELOCK_GRACE_PERIOD);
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

    function _register(address token, address quoteToken, QuoteConfig storage q, string memory metadataURI, bytes32 pqKeyHash)
        private returns (Curve storage c)
    {
        c = _curves[token];
        c.creator = msg.sender;
        c.createdAt = uint64(block.timestamp);
        c.lastTradeAt = uint64(block.timestamp);
        c.quoteToken = quoteToken;
        c.pqKeyHash = pqKeyHash;
        c.metadataURI = metadataURI;
        c.virtualQuoteReserve = q.virtualQuoteReserve;
        c.graduationThreshold = q.graduationThreshold;
        // Chosen so that exactly CURVE_SUPPLY is sold when the threshold is reached.
        c.virtualTokenReserve = CURVE_SUPPLY * (q.virtualQuoteReserve + q.graduationThreshold) / q.graduationThreshold;
        _tokens.push(token);
    }

    function _tradable(address quoteToken) private view returns (QuoteConfig storage q) {
        q = _configs[quoteToken];
        if (!q.enabled) revert QuoteNotWhitelisted();
        if (q.paused) revert QuotePaused();
    }

    function _checkMetadata(string memory name, string memory symbol, string memory metadataURI) private pure {
        if (
            bytes(name).length == 0 || bytes(name).length > 32 || bytes(symbol).length == 0 || bytes(symbol).length > 10
                || bytes(metadataURI).length > 1024
        ) revert BadMetadata();
    }

    function _known(address token) private view returns (Curve storage c) {
        c = _curves[token];
        if (c.creator == address(0)) revert UnknownToken();
    }

    function _open(address token) private view returns (Curve storage c) {
        c = _known(token);
        if (c.graduated) revert Graduated();
    }

    function _checkPq(bytes32 digest, bytes memory publicKey, bytes memory signature) private view {
        if (publicKey.length != 1952 || signature.length != 3309) revert BadPqSignature();
        (bool ok, bytes memory result) = MLDSA65VERIFY.staticcall(abi.encodePacked(publicKey, digest, signature));
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadPqSignature();
    }

    /// @dev Rounds up, toward the platform and never against the reserve.
    function _fee(uint256 gross) private view returns (uint256) {
        return (gross * feeBps + 9999) / 10_000;
    }

    function _tokensFor(Curve storage c, uint256 quoteIn) private view returns (uint256) {
        uint256 x = c.virtualQuoteReserve + c.quoteReserve;
        uint256 y = c.virtualTokenReserve - c.tokensSold;
        return y * quoteIn / (x + quoteIn);
    }

    /// @dev Past the threshold only what is needed is kept.
    function _quoteBuy(Curve storage c, uint256 value) private view returns (Quote memory q) {
        uint256 needed = c.graduationThreshold - c.quoteReserve;
        q.gross = value;
        q.fee = _fee(value);
        q.net = value - q.fee;
        if (q.net >= needed) {
            uint256 kept = 10_000 - feeBps;
            q.gross = (needed * 10_000 + kept - 1) / kept;
            if (q.gross > value) q.gross = value;
            q.net = needed;
            q.fee = q.gross - needed;
            q.graduates = true;
        }
        q.tokensOut = _tokensFor(c, q.net);
    }

    function _quoteSell(Curve storage c, uint256 amount) private view returns (uint256 gross) {
        uint256 x = c.virtualQuoteReserve + c.quoteReserve;
        uint256 y = c.virtualTokenReserve - c.tokensSold;
        gross = x * amount / (y + amount);
    }

    /// @dev Takes the whole amount first and checks that exactly it arrived, then effects, then what goes out.
    function _buy(address token, Curve storage c, uint256 amount, uint256 minTokensOut) private {
        address quoteToken = c.quoteToken;
        _pull(quoteToken, amount);
        Quote memory q = _quoteBuy(c, amount);
        if (q.tokensOut == 0) revert ZeroAmount();
        uint256 left = CURVE_SUPPLY - c.tokensSold;
        // Rounding dust must never block graduation.
        if (q.graduates && q.tokensOut > left) q.tokensOut = left;
        if (q.tokensOut < minTokensOut) revert Slippage();
        if (q.tokensOut > left) revert InsufficientReserve();

        c.quoteReserve += q.net;
        c.tokensSold += q.tokensOut;
        c.volume += q.gross;
        c.trades++;
        c.lastTradeAt = uint64(block.timestamp);
        accruedFees[quoteToken] += q.fee;
        emit Trade(token, msg.sender, true, q.gross, q.tokensOut, q.fee, c.quoteReserve, c.tokensSold);
        if (q.graduates) {
            c.graduated = true;
            emit TokenGraduated(token, c.quoteReserve, c.tokensSold);
        }

        if (!PQToken(token).transfer(msg.sender, q.tokensOut)) revert TransferFailed();
        if (amount != q.gross) _pay(quoteToken, msg.sender, amount - q.gross);
    }

    function _balance(address quoteToken) private view returns (uint256) {
        return IQuoteToken(quoteToken).balanceOf(address(this));
    }

    function _pull(address quoteToken, uint256 amount) private {
        uint256 before = _balance(quoteToken);
        _call(quoteToken, abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, address(this), amount));
        if (_balance(quoteToken) != before + amount) revert BalanceMismatch();
    }

    function _pay(address quoteToken, address to, uint256 amount) private {
        uint256 before = _balance(quoteToken);
        _call(quoteToken, abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        if (to != address(this) && _balance(quoteToken) + amount != before) revert BalanceMismatch();
    }

    /// @dev Accepts tokens that return nothing; refuses `false` and addresses without code.
    function _call(address quoteToken, bytes memory data) private {
        (bool ok, bytes memory out) = quoteToken.call(data);
        if (!ok || (out.length != 0 && !abi.decode(out, (bool))) || quoteToken.code.length == 0) revert TransferFailed();
    }
}

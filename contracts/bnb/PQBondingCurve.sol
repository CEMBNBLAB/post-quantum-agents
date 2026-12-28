// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {PQToken} from "./PQToken.sol";
import {TaxConfig} from "./PQTaxDividendToken.sol";

interface IRouterInfo {
    function factory() external view returns (address);
    function WETH() external view returns (address);
}

interface IFactory {
    function getPair(address a, address b) external view returns (address);
    function createPair(address a, address b) external returns (address);
}

interface IPair {
    function mint(address to) external returns (uint256);
}

interface ITaxToken {
    function buyTaxBps() external view returns (uint16);
    function sellTaxBps() external view returns (uint16);
    function maxBuyTaxBps() external view returns (uint16);
    function maxSellTaxBps() external view returns (uint16);
    function taxAdmin() external view returns (address);
    function dividendTracker() external view returns (address);
    function unlock(address pair) external;
}

interface ITaxTokenFactory {
    function create(string calldata name, string calldata symbol, uint256 supply, address admin, address router, TaxConfig calldata cfg)
        external returns (address);
}

interface IDividends {
    function distribute() external payable;
    function minimumShareBalance() external view returns (uint256);
    function antiFarmerDuration() external view returns (uint256);
}

interface IWBNB {
    function deposit() external payable;
    function transfer(address to, uint256 value) external returns (bool);
}

/// @title PQBondingCurve
/// @notice Launches fixed-supply tokens on a constant-product curve with virtual reserves. When a curve has
///         raised `graduationTarget`, trading stops and the reserve and the unsold tokens can be moved to a
///         PancakeSwap V2 pool whose LP tokens are burned.
///      Two kinds of token: standard (no tax) and creator tax with holder rewards, whose tax the curve takes in
///      BNB on top of the price, so the constant product is the same for both. There is no launch fee and no
///      graduation fee.
/// @dev UNAUDITED. Written for BSC Testnet (97). No owner, pause or upgrade path.
///      Every trade rounds toward the curve, so (virtual BNB x virtual tokens) never decreases and no
///      sequence of trades can take out more BNB than was put in.
///      Tokens cannot move between wallets until `migrateLiquidity` has seeded the pool, so nobody can open
///      or price that pool first.
contract PQBondingCurve {
    address private constant MLDSA65VERIFY = address(0x71);
    address public constant LP_BURN = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    uint256 public constant CURVE_SUPPLY = 800_000_000e18;
    uint256 public constant MAX_FEE_BPS = 500;
    /// @notice Platform cut of a taxed trade, on top of the curve fee.
    uint256 public constant TAX_PROTOCOL_FEE_BPS = 30;
    uint256 public constant MIN_RESERVE = 0.001 ether;
    uint256 public constant MAX_RESERVE = 10_000 ether;
    uint256 public constant MAX_PAGE = 50;

    uint256 public immutable virtualBnbReserve;
    uint256 public immutable graduationTarget;
    /// @notice Chosen so that exactly CURVE_SUPPLY is sold when graduationTarget is reached.
    uint256 public immutable virtualTokenReserve;
    uint256 public immutable feeBps;
    address public immutable feeRecipient;
    address public immutable dexRouter;
    address public immutable taxFactory;

    struct Curve {
        address creator;
        uint64 createdAt;
        uint64 lastTradeAt;
        bool graduated;
        bool migrated;
        bytes32 pqKeyHash;
        uint256 bnbReserve;
        uint256 tokensSold;
        uint256 volume;
        uint256 trades;
        string metadataURI;
        bool isTaxToken;
    }

    struct Split {
        address creatorFeeRecipient;
        uint16 creatorBps;
        uint16 dividendBps;
        uint16 burnBps;
        uint16 lpBps;
        address dividendTracker;
    }

    /// @dev All zero for a standard token.
    struct TaxInfo {
        bool isTaxToken;
        address dividendTracker;
        uint16 buyTaxBps;
        uint16 sellTaxBps;
        uint16 maxBuyTaxBps;
        uint16 maxSellTaxBps;
        uint16 creatorBps;
        uint16 dividendBps;
        uint16 burnBps;
        uint16 lpBps;
        address creatorFeeRecipient;
        address taxAdmin;
        uint256 minimumShareBalance;
        uint256 antiFarmerDuration;
        uint256 extraLpBnb;
    }

    struct TokenInfo {
        address token;
        address creator;
        string name;
        string symbol;
        string metadataURI;
        bool pqVerified;
        bytes32 pqKeyHash;
        bool graduated;
        bool migrated;
        uint64 createdAt;
        uint64 lastTradeAt;
        uint256 bnbReserve;
        uint256 tokensSold;
        uint256 volume;
        uint256 trades;
        TaxInfo tax;
    }

    /// @dev BNB taken from a trade.
    struct Fees {
        uint256 platform;
        uint256 protocol;
        uint256 creator;
        uint256 dividend;
        uint256 burn;
        uint256 lp;
    }

    struct Quote {
        uint256 tokensOut;
        uint256 burnTokens;
        uint256 gross;
        uint256 net;
        uint256 refund;
        bool graduates;
        Fees fees;
    }

    mapping(address => Curve) private _curves;
    address[] private _tokens;
    uint256 public accruedFees;
    mapping(address => Split) private _splits;
    mapping(address => uint256) public creatorAccruedFees;
    uint256 public totalCreatorAccrued;
    /// @notice The auto-LP share of each token, added to its pool at migration.
    mapping(address => uint256) public extraLpBnb;
    uint256 public totalExtraLpBnb;
    uint256 private _locked = 1;

    event TokenCreated(address indexed token, address indexed creator, string name, string symbol, string metadataURI, bytes32 pqKeyHash);
    event Trade(address indexed token, address indexed trader, bool isBuy, uint256 bnbAmount, uint256 tokenAmount, uint256 fee, uint256 bnbReserve, uint256 tokensSold);
    event TokenGraduated(address indexed token, uint256 bnbReserve, uint256 tokensSold);
    event LiquidityMigrated(address indexed token, address indexed pair, uint256 bnbAmount, uint256 tokenAmount, uint256 liquidity);
    event FeesWithdrawn(address indexed to, uint256 value);
    event CreatorFeesClaimed(address indexed to, uint256 value);
    event TaxTokenCreated(address indexed token, address indexed creatorFeeRecipient, address dividendTracker);
    event TaxTaken(address indexed token, uint256 protocol, uint256 creator, uint256 dividend, uint256 burn, uint256 lp, uint256 tokensBurned);

    error BadConfig();
    error BadTaxConfig();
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
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(uint256 virtualBnb, uint256 target, uint256 fee, address recipient, address router, address factory) {
        if (
            virtualBnb < MIN_RESERVE || virtualBnb > MAX_RESERVE || target < MIN_RESERVE || target > MAX_RESERVE
                || target > virtualBnb * 100 || virtualBnb > target * 100 || fee > MAX_FEE_BPS || recipient == address(0)
                || router == address(0) || factory == address(0)
        ) revert BadConfig();
        virtualBnbReserve = virtualBnb;
        graduationTarget = target;
        virtualTokenReserve = CURVE_SUPPLY * (virtualBnb + target) / target;
        feeBps = fee;
        feeRecipient = recipient;
        dexRouter = router;
        taxFactory = factory;
    }

    /// @param pqPublicKey Optional ML-DSA-65 key; with `pqSignature` over `creationDigest`. It shows the creator
    ///        holds that key, not who the creator is.
    function createToken(
        string memory name,
        string memory symbol,
        string memory metadataURI,
        bytes memory pqPublicKey,
        bytes memory pqSignature,
        uint256 minInitialTokensOut
    ) external payable nonReentrant returns (address token) {
        _checkMetadata(name, symbol, metadataURI);
        bytes32 pqKeyHash;
        if (pqPublicKey.length != 0 || pqSignature.length != 0) {
            _checkPq(creationDigest(msg.sender, name, symbol, metadataURI), pqPublicKey, pqSignature);
            pqKeyHash = keccak256(pqPublicKey);
        }
        token = address(new PQToken(name, symbol, TOTAL_SUPPLY, address(this)));
        Curve storage c = _register(token, name, symbol, metadataURI, pqKeyHash);
        if (msg.value != 0) _buy(token, c, minInitialTokensOut);
        else if (minInitialTokensOut != 0) revert Slippage();
    }

    /// @notice A token with a creator tax and holder rewards. Sent BNB is the creator's first buy; on a new
    ///         curve nobody can get in front of it, so it takes no minimum.
    /// @param creatorPkHash keccak256 of `pk`, or zero without an attestation.
    function createTaxToken(
        string calldata name,
        string calldata symbol,
        string calldata metadataUri,
        TaxConfig calldata cfg,
        bytes32 creatorPkHash,
        bytes calldata pk,
        bytes calldata sig
    ) external payable nonReentrant returns (address token) {
        _checkMetadata(name, symbol, metadataUri);
        _checkAttestation(name, symbol, metadataUri, cfg, creatorPkHash, pk, sig);
        token = _deployTaxToken(name, symbol, cfg);
        Curve storage c = _register(token, name, symbol, metadataUri, creatorPkHash);
        c.isTaxToken = true;
        if (msg.value != 0) _buy(token, c, 0);
    }

    /// @notice What the creator of a tax token signs: unlike `creationDigest` it also fixes the tax settings.
    function taxCreationDigest(address creator, string memory name, string memory symbol, string memory metadataUri, TaxConfig memory cfg)
        public view returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), creator, name, symbol, metadataUri, cfg));
    }

    function _checkAttestation(
        string calldata name,
        string calldata symbol,
        string calldata metadataUri,
        TaxConfig calldata cfg,
        bytes32 creatorPkHash,
        bytes calldata pk,
        bytes calldata sig
    ) private view {
        if (pk.length == 0 && sig.length == 0) {
            if (creatorPkHash != bytes32(0)) revert BadPqSignature();
            return;
        }
        if (keccak256(pk) != creatorPkHash) revert BadPqSignature();
        _checkPq(taxCreationDigest(msg.sender, name, symbol, metadataUri, cfg), pk, sig);
    }

    /// @dev The token and its tracker check the tax settings themselves.
    function _deployTaxToken(string calldata name, string calldata symbol, TaxConfig calldata cfg) private returns (address token) {
        token = ITaxTokenFactory(taxFactory).create(name, symbol, TOTAL_SUPPLY, msg.sender, dexRouter, cfg);
        address tracker = ITaxToken(token).dividendTracker();
        _splits[token] = Split(cfg.creatorFeeRecipient, cfg.creatorBps, cfg.dividendBps, cfg.burnBps, cfg.lpBps, tracker);
        emit TaxTokenCreated(token, cfg.creatorFeeRecipient, tracker);
    }

    function _register(address token, string memory name, string memory symbol, string memory metadataURI, bytes32 pqKeyHash)
        private returns (Curve storage c)
    {
        c = _curves[token];
        c.creator = msg.sender;
        c.createdAt = uint64(block.timestamp);
        c.lastTradeAt = uint64(block.timestamp);
        c.pqKeyHash = pqKeyHash;
        c.metadataURI = metadataURI;
        _tokens.push(token);
        emit TokenCreated(token, msg.sender, name, symbol, metadataURI, pqKeyHash);
    }

    function _checkMetadata(string memory name, string memory symbol, string memory metadataURI) private pure {
        if (
            bytes(name).length == 0 || bytes(name).length > 32 || bytes(symbol).length == 0 || bytes(symbol).length > 10
                || bytes(metadataURI).length > 1024
        ) revert BadMetadata();
    }

    function creationDigest(address creator, string memory name, string memory symbol, string memory metadataURI) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), creator, name, symbol, metadataURI));
    }

    function buy(address token, uint256 minTokensOut) external payable nonReentrant {
        Curve storage c = _open(token);
        if (msg.value == 0) revert ZeroAmount();
        _buy(token, c, minTokensOut);
    }

    function sell(address token, uint256 tokenAmount, uint256 minBnbOut) external nonReentrant {
        Curve storage c = _open(token);
        if (tokenAmount == 0) revert ZeroAmount();
        uint256 gross = _quoteSell(c, tokenAmount);
        Fees memory f = _fees(token, c, gross, false);
        uint256 net = gross - _total(f);
        if (net == 0) revert ZeroAmount();
        if (net < minBnbOut) revert Slippage();
        if (gross > c.bnbReserve || tokenAmount > c.tokensSold) revert InsufficientReserve();

        c.bnbReserve -= gross;
        c.tokensSold -= tokenAmount;
        // The burn share buys straight back from the curve: the same arithmetic as any buy.
        uint256 burnTokens;
        if (f.burn != 0) {
            burnTokens = _tokensFor(c, f.burn);
            c.bnbReserve += f.burn;
            c.tokensSold += burnTokens;
        }
        c.volume += gross;
        c.trades++;
        c.lastTradeAt = uint64(block.timestamp);
        _book(token, c, f);
        emit Trade(token, msg.sender, false, net, tokenAmount, f.platform, c.bnbReserve, c.tokensSold);

        // The seller's tokens leave first, so they earn nothing from their own sale.
        if (!PQToken(token).transferFrom(msg.sender, address(this), tokenAmount)) revert TransferFailed();
        _payTax(token, c, f, burnTokens);
        _send(msg.sender, net);
    }

    /// @notice Anyone may call, once. Seeds the pair, burns the LP tokens and unlocks the token.
    function migrateLiquidity(address token) external nonReentrant {
        Curve storage c = _known(token);
        if (!c.graduated) revert NotGraduated();
        if (c.migrated) revert AlreadyMigrated();
        c.migrated = true;
        uint256 tokenAmount = TOTAL_SUPPLY - c.tokensSold;
        uint256 extra = extraLpBnb[token];
        uint256 bnbAmount = c.bnbReserve + extra;
        c.bnbReserve = 0;
        extraLpBnb[token] = 0;
        totalExtraLpBnb -= extra;

        // Not the router's addLiquidityETH: it reverts for good if anyone sends the empty pair 1 wei and syncs.
        // No one else can have liquidity there: the token is still locked.
        address wbnb = IRouterInfo(dexRouter).WETH();
        IFactory factory = IFactory(IRouterInfo(dexRouter).factory());
        address pair = factory.getPair(token, wbnb);
        if (pair == address(0)) pair = factory.createPair(token, wbnb);
        IWBNB(wbnb).deposit{value: bnbAmount}();
        if (!IWBNB(wbnb).transfer(pair, bnbAmount)) revert TransferFailed();
        if (!PQToken(token).transfer(pair, tokenAmount)) revert TransferFailed();
        uint256 liquidity = IPair(pair).mint(LP_BURN);
        if (c.isTaxToken) ITaxToken(token).unlock(pair);
        else PQToken(token).unlock();
        emit LiquidityMigrated(token, pair, bnbAmount, tokenAmount, liquidity);
    }

    /// @notice Anyone may call; the platform's fees only ever go to `feeRecipient`. Trades never depend on it.
    function claimFees() external nonReentrant {
        uint256 value = accruedFees;
        if (value == 0) revert NothingToWithdraw();
        accruedFees = 0;
        emit FeesWithdrawn(feeRecipient, value);
        _send(feeRecipient, value);
    }

    /// @notice Tax tokens send the platform's share of their pool trades here.
    function accrueFee() external payable {
        accruedFees += msg.value;
    }

    function claimCreatorFees() external nonReentrant {
        _claimCreator(msg.sender);
    }

    /// @notice For a recipient that cannot call contracts, such as a Mua vault. It is paid, not the caller.
    function claimCreatorFeesFor(address recipient) external nonReentrant {
        _claimCreator(recipient);
    }

    /// @notice `fee` is everything taken from `bnbIn`: the curve fee and, for a tax token, the taxes.
    function quoteBuy(address token, uint256 bnbIn) external view returns (uint256 tokensOut, uint256 fee, uint256 refund, bool graduates) {
        Curve storage c = _known(token);
        if (c.graduated || bnbIn == 0) return (0, 0, 0, false);
        Quote memory q = _quoteBuy(token, c, bnbIn);
        return (q.tokensOut, _total(q.fees), q.refund, q.graduates);
    }

    /// @notice `bnbOut` is what the seller receives, after all fees.
    function quoteSell(address token, uint256 tokenAmount) external view returns (uint256 bnbOut, uint256 fee) {
        Curve storage c = _known(token);
        if (c.graduated || tokenAmount == 0 || tokenAmount > c.tokensSold) return (0, 0);
        uint256 gross = _quoteSell(c, tokenAmount);
        fee = _total(_fees(token, c, gross, false));
        bnbOut = gross - fee;
    }

    function getTokenCount() external view returns (uint256) {
        return _tokens.length;
    }

    function getTokenInfo(address token) public view returns (TokenInfo memory info) {
        Curve storage c = _known(token);
        info.token = token;
        info.creator = c.creator;
        info.name = PQToken(token).name();
        info.symbol = PQToken(token).symbol();
        info.metadataURI = c.metadataURI;
        info.pqVerified = c.pqKeyHash != bytes32(0);
        info.pqKeyHash = c.pqKeyHash;
        info.graduated = c.graduated;
        info.migrated = c.migrated;
        info.createdAt = c.createdAt;
        info.lastTradeAt = c.lastTradeAt;
        info.bnbReserve = c.bnbReserve;
        info.tokensSold = c.tokensSold;
        info.volume = c.volume;
        info.trades = c.trades;
        if (c.isTaxToken) info.tax = _taxInfo(token);
    }

    function _taxInfo(address token) private view returns (TaxInfo memory t) {
        Split storage split = _splits[token];
        ITaxToken taxed = ITaxToken(token);
        t.isTaxToken = true;
        t.dividendTracker = split.dividendTracker;
        t.buyTaxBps = taxed.buyTaxBps();
        t.sellTaxBps = taxed.sellTaxBps();
        t.maxBuyTaxBps = taxed.maxBuyTaxBps();
        t.maxSellTaxBps = taxed.maxSellTaxBps();
        t.creatorBps = split.creatorBps;
        t.dividendBps = split.dividendBps;
        t.burnBps = split.burnBps;
        t.lpBps = split.lpBps;
        t.creatorFeeRecipient = split.creatorFeeRecipient;
        t.taxAdmin = taxed.taxAdmin();
        t.minimumShareBalance = IDividends(split.dividendTracker).minimumShareBalance();
        t.antiFarmerDuration = IDividends(split.dividendTracker).antiFarmerDuration();
        t.extraLpBnb = extraLpBnb[token];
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

    function _claimCreator(address recipient) private {
        uint256 value = creatorAccruedFees[recipient];
        if (value == 0) revert NothingToWithdraw();
        creatorAccruedFees[recipient] = 0;
        totalCreatorAccrued -= value;
        emit CreatorFeesClaimed(recipient, value);
        _send(recipient, value);
    }

    function _taxRate(address token, Curve storage c, bool isBuy) private view returns (uint256) {
        if (!c.isTaxToken) return 0;
        return isBuy ? ITaxToken(token).buyTaxBps() : ITaxToken(token).sellTaxBps();
    }

    /// @dev The curve fee rounds up. The taxes round down, and the dust of the split goes to auto-LP.
    function _fees(address token, Curve storage c, uint256 gross, bool isBuy) private view returns (Fees memory f) {
        f.platform = (gross * feeBps + 9999) / 10_000;
        uint256 rate = _taxRate(token, c, isBuy);
        if (rate == 0) return f;
        Split storage split = _splits[token];
        uint256 tax = gross * rate / 10_000;
        f.protocol = gross * TAX_PROTOCOL_FEE_BPS / 10_000;
        f.creator = tax * split.creatorBps / 10_000;
        f.dividend = tax * split.dividendBps / 10_000;
        f.burn = tax * split.burnBps / 10_000;
        f.lp = tax - f.creator - f.dividend - f.burn;
    }

    function _total(Fees memory f) private pure returns (uint256) {
        return f.platform + f.protocol + f.creator + f.dividend + f.burn + f.lp;
    }

    function _tokensFor(Curve storage c, uint256 bnbIn) private view returns (uint256) {
        uint256 x = virtualBnbReserve + c.bnbReserve;
        uint256 y = virtualTokenReserve - c.tokensSold;
        return y * bnbIn / (x + bnbIn);
    }

    /// @dev What enters the reserve is the buyer's `net` plus the burn share. Past the target only what is
    ///      needed is taken: the rest is refunded.
    function _quoteBuy(address token, Curve storage c, uint256 value) private view returns (Quote memory q) {
        uint256 needed = graduationTarget - c.bnbReserve;
        q.gross = value;
        q.fees = _fees(token, c, value, true);
        q.net = value - _total(q.fees);
        if (q.net + q.fees.burn >= needed) {
            q.gross = _grossFor(token, c, needed);
            if (q.gross > value) q.gross = value;
            q.fees = _fees(token, c, q.gross, true);
            if (q.fees.burn > needed) q.fees.burn = needed;
            q.net = needed - q.fees.burn;
            q.fees.platform = q.gross - needed - q.fees.protocol - q.fees.creator - q.fees.dividend - q.fees.lp;
            q.refund = value - q.gross;
            q.graduates = true;
        }
        q.tokensOut = _tokensFor(c, q.net);
        q.burnTokens = _tokensFor(c, q.net + q.fees.burn) - q.tokensOut;
    }

    /// @dev The payment that leaves exactly `needed` for the reserve, rounded up.
    function _grossFor(address token, Curve storage c, uint256 needed) private view returns (uint256) {
        uint256 rate = _taxRate(token, c, true);
        uint256 kept = (10_000 - feeBps) * 10_000;
        if (rate != 0) kept = (10_000 - feeBps - TAX_PROTOCOL_FEE_BPS - rate) * 10_000 + rate * _splits[token].burnBps;
        return (needed * 100_000_000 + kept - 1) / kept;
    }

    function _quoteSell(Curve storage c, uint256 amount) private view returns (uint256 gross) {
        uint256 x = virtualBnbReserve + c.bnbReserve;
        uint256 y = virtualTokenReserve - c.tokensSold;
        gross = x * amount / (y + amount);
    }

    /// @dev Books the fees that stay in this contract.
    function _book(address token, Curve storage c, Fees memory f) private {
        accruedFees += f.platform + f.protocol;
        if (!c.isTaxToken) return;
        if (f.creator != 0) {
            creatorAccruedFees[_splits[token].creatorFeeRecipient] += f.creator;
            totalCreatorAccrued += f.creator;
        }
        extraLpBnb[token] += f.lp;
        totalExtraLpBnb += f.lp;
    }

    /// @dev Sends the holders' share to their tracker, which only records it, and burns the bought-back tokens.
    function _payTax(address token, Curve storage c, Fees memory f, uint256 burnTokens) private {
        if (!c.isTaxToken || f.protocol + f.creator + f.dividend + f.burn + f.lp == 0) return;
        if (f.dividend != 0) IDividends(_splits[token].dividendTracker).distribute{value: f.dividend}();
        if (burnTokens != 0 && !PQToken(token).transfer(LP_BURN, burnTokens)) revert TransferFailed();
        emit TaxTaken(token, f.protocol, f.creator, f.dividend, f.burn, f.lp, burnTokens);
    }

    /// @dev Effects, then the token transfers, then the refund.
    function _buy(address token, Curve storage c, uint256 minTokensOut) private {
        Quote memory q = _quoteBuy(token, c, msg.value);
        if (q.tokensOut == 0) revert ZeroAmount();
        if (q.tokensOut < minTokensOut) revert Slippage();
        uint256 left = CURVE_SUPPLY - c.tokensSold;
        if (q.graduates && q.tokensOut + q.burnTokens > left) {
            // Rounding dust must never block graduation.
            if (q.tokensOut > left) q.tokensOut = left;
            q.burnTokens = left - q.tokensOut;
        }
        if (q.tokensOut + q.burnTokens > left) revert InsufficientReserve();

        c.bnbReserve += q.net + q.fees.burn;
        c.tokensSold += q.tokensOut + q.burnTokens;
        c.volume += q.gross;
        c.trades++;
        c.lastTradeAt = uint64(block.timestamp);
        _book(token, c, q.fees);
        emit Trade(token, msg.sender, true, q.gross, q.tokensOut, q.fees.platform, c.bnbReserve, c.tokensSold);
        if (q.graduates) {
            c.graduated = true;
            emit TokenGraduated(token, c.bnbReserve, c.tokensSold);
        }

        // Rewards are shared before the new tokens arrive, so a buy earns nothing from itself.
        _payTax(token, c, q.fees, q.burnTokens);
        if (!PQToken(token).transfer(msg.sender, q.tokensOut)) revert TransferFailed();
        if (q.refund != 0) _send(msg.sender, q.refund);
    }

    function _send(address to, uint256 value) private {
        (bool success,) = to.call{value: value}("");
        if (!success) revert TransferFailed();
    }
}

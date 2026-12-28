// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {PQDividendTracker} from "./PQDividendTracker.sol";

/// @dev The four shares of the creator tax sum to 10,000.
struct TaxConfig {
    uint16 buyTaxBps;
    uint16 sellTaxBps;
    address creatorFeeRecipient;
    uint16 creatorBps;
    uint16 dividendBps;
    uint16 burnBps;
    uint16 lpBps;
    uint256 minimumShareBalance;
    uint32 antiFarmerDuration;
}

interface ITaxRouter {
    function factory() external view returns (address);
    function WETH() external view returns (address);
    function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline) external;
    function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)
        external payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity);
}

interface IFeeSink {
    function accrueFee() external payable;
}

/// @title PQTaxDividendToken
/// @notice A fixed-supply BEP-20 with a creator tax on PancakeSwap trades and BNB rewards for holders.
/// @dev UNAUDITED. No tax on transfers while locked: during the bonding curve phase the curve takes the tax in
///      BNB, so its reserve accounting stays exact. After migration, buys from and sells to `dexPair` pay the
///      tax; other transfers, and other pools, do not. The tax can only ever go down.
contract PQTaxDividendToken {
    uint8 public constant decimals = 18;
    uint256 public constant MAX_TAX_BPS = 1000;
    uint256 public constant TAX_PROTOCOL_FEE_BPS = 30;
    uint256 public constant SWAP_THRESHOLD = 500_000e18;
    uint256 public constant MAX_SWAP = 2_500_000e18;
    address private constant DEAD = 0x000000000000000000000000000000000000dEaD;

    string public name;
    string public symbol;
    uint256 public immutable totalSupply;
    address public immutable curve;
    address public immutable router;
    PQDividendTracker public immutable dividendTracker;
    address public immutable creatorFeeRecipient;
    uint16 public immutable maxBuyTaxBps;
    uint16 public immutable maxSellTaxBps;
    uint16 public immutable creatorBps;
    uint16 public immutable dividendBps;
    uint16 public immutable burnBps;
    uint16 public immutable lpBps;

    uint16 public buyTaxBps;
    uint16 public sellTaxBps;
    address public taxAdmin;
    bool public unlocked;
    address public dexPair;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    /// @notice Tax tokens waiting to be swapped, by what they are for.
    uint256 public pendingProtocolTokens;
    uint256 public pendingCreatorTokens;
    uint256 public pendingDividendTokens;
    uint256 public pendingLpTokens;
    /// @notice BNB kept for the next liquidity addition.
    uint256 public pendingLpBnb;
    mapping(address => uint256) public claimableCreatorFees;
    bool private _inSwap;
    uint256 private _claiming = 1;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event TaxChanged(uint256 buyTaxBps, uint256 sellTaxBps);
    event TaxRenounced();
    event TaxSwapped(uint256 tokens, uint256 bnb);
    event CreatorFeesClaimed(address indexed to, uint256 value);

    error BadTaxConfig();
    error ZeroAddress();
    error InsufficientBalance();
    error InsufficientAllowance();
    error TransfersLocked();
    error OnlyCurve();
    error OnlyTaxAdmin();
    error AlreadyUnlocked();
    error NothingToClaim();
    error TransferFailed();
    error Reentrancy();

    constructor(string memory name_, string memory symbol_, uint256 supply, address curve_, address admin, address router_, TaxConfig memory cfg) {
        if (curve_ == address(0) || admin == address(0) || router_ == address(0)) revert ZeroAddress();
        if (cfg.buyTaxBps > MAX_TAX_BPS || cfg.sellTaxBps > MAX_TAX_BPS) revert BadTaxConfig();
        if (cfg.buyTaxBps != 0 || cfg.sellTaxBps != 0) {
            if (uint256(cfg.creatorBps) + cfg.dividendBps + cfg.burnBps + cfg.lpBps != 10_000) revert BadTaxConfig();
        }
        if (cfg.creatorBps != 0 && cfg.creatorFeeRecipient == address(0)) revert BadTaxConfig();
        name = name_;
        symbol = symbol_;
        totalSupply = supply;
        curve = curve_;
        router = router_;
        taxAdmin = admin;
        creatorFeeRecipient = cfg.creatorFeeRecipient;
        buyTaxBps = maxBuyTaxBps = cfg.buyTaxBps;
        sellTaxBps = maxSellTaxBps = cfg.sellTaxBps;
        creatorBps = cfg.creatorBps;
        dividendBps = cfg.dividendBps;
        burnBps = cfg.burnBps;
        lpBps = cfg.lpBps;
        PQDividendTracker tracker = new PQDividendTracker(cfg.minimumShareBalance, cfg.antiFarmerDuration);
        dividendTracker = tracker;
        tracker.exclude(curve_);
        tracker.exclude(router_);
        balanceOf[curve_] = supply;
        emit Transfer(address(0), curve_, supply);
    }

    receive() external payable {}

    /// @notice Called once by the curve when it has seeded the pair.
    function unlock(address pair) external {
        if (msg.sender != curve) revert OnlyCurve();
        if (unlocked) revert AlreadyUnlocked();
        if (pair == address(0)) revert ZeroAddress();
        unlocked = true;
        dexPair = pair;
        dividendTracker.exclude(pair);
    }

    /// @notice The creator may only lower the taxes.
    function lowerTax(uint16 buyBps, uint16 sellBps) external {
        if (msg.sender != taxAdmin) revert OnlyTaxAdmin();
        if (buyBps > buyTaxBps || sellBps > sellTaxBps) revert BadTaxConfig();
        buyTaxBps = buyBps;
        sellTaxBps = sellBps;
        emit TaxChanged(buyBps, sellBps);
    }

    function renounceTax() external {
        if (msg.sender != taxAdmin) revert OnlyTaxAdmin();
        buyTaxBps = 0;
        sellTaxBps = 0;
        taxAdmin = address(0);
        emit TaxChanged(0, 0);
        emit TaxRenounced();
    }

    function claimCreatorFees() external {
        _claimCreator(msg.sender);
    }

    /// @notice For a recipient that cannot call contracts, such as a Mua vault. It is paid, not the caller.
    function claimCreatorFeesFor(address recipient) external {
        _claimCreator(recipient);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        if (spender == address(0)) revert ZeroAddress();
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            if (allowed < value) revert InsufficientAllowance();
            allowance[from][msg.sender] = allowed - value;
        }
        _transfer(from, to, value);
        return true;
    }

    function _claimCreator(address recipient) private {
        if (_claiming != 1) revert Reentrancy();
        _claiming = 2;
        uint256 value = claimableCreatorFees[recipient];
        if (value == 0) revert NothingToClaim();
        claimableCreatorFees[recipient] = 0;
        emit CreatorFeesClaimed(recipient, value);
        (bool ok,) = recipient.call{value: value}("");
        if (!ok) revert TransferFailed();
        _claiming = 1;
    }

    function _transfer(address from, address to, uint256 value) private {
        if (from == address(0) || to == address(0)) revert ZeroAddress();
        if (!unlocked) {
            if (from != curve && to != curve) revert TransfersLocked();
        } else if (!_inSwap && from != address(this) && to != address(this) && from != curve && to != curve) {
            address pair = dexPair;
            if (to == pair && from != pair) _swapBack();
            uint256 rate = from == pair ? buyTaxBps : to == pair ? sellTaxBps : 0;
            if (rate != 0) value -= _takeTax(from, value, rate);
        }
        _move(from, to, value);
    }

    /// @dev The burn share leaves at once; the rest is held until it is swapped.
    function _takeTax(address from, uint256 value, uint256 rate) private returns (uint256 total) {
        uint256 protocol = value * TAX_PROTOCOL_FEE_BPS / 10_000;
        uint256 tax = value * rate / 10_000;
        uint256 burned = tax * burnBps / 10_000;
        uint256 toCreator = tax * creatorBps / 10_000;
        uint256 toDividend = tax * dividendBps / 10_000;
        pendingProtocolTokens += protocol;
        pendingCreatorTokens += toCreator;
        pendingDividendTokens += toDividend;
        pendingLpTokens += tax - burned - toCreator - toDividend;
        total = protocol + tax;
        _move(from, address(this), total - burned);
        if (burned != 0) _move(from, DEAD, burned);
    }

    struct Swap {
        uint256 protocol;
        uint256 creator;
        uint256 dividend;
        uint256 lpSwap;
        uint256 lpKeep;
        uint256 sold;
        uint256 got;
    }

    /// @dev Runs inside a sell. A router that fails leaves everything for a later sell; it cannot block this one.
    function _swapBack() private {
        uint256 total = pendingProtocolTokens + pendingCreatorTokens + pendingDividendTokens + pendingLpTokens;
        if (total < SWAP_THRESHOLD) return;
        uint256 size = total > MAX_SWAP ? MAX_SWAP : total;
        Swap memory s;
        s.protocol = pendingProtocolTokens * size / total;
        s.creator = pendingCreatorTokens * size / total;
        s.dividend = pendingDividendTokens * size / total;
        uint256 lp = pendingLpTokens * size / total;
        s.lpKeep = lp / 2;
        s.lpSwap = lp - s.lpKeep;
        s.sold = s.protocol + s.creator + s.dividend + s.lpSwap;

        _inSwap = true;
        allowance[address(this)][router] = s.sold;
        address[] memory path = new address[](2);
        path[0] = address(this);
        path[1] = ITaxRouter(router).WETH();
        uint256 before = address(this).balance;
        try ITaxRouter(router).swapExactTokensForETHSupportingFeeOnTransferTokens(s.sold, 0, path, address(this), block.timestamp) {
            s.got = address(this).balance - before;
            pendingProtocolTokens -= s.protocol;
            pendingCreatorTokens -= s.creator;
            pendingDividendTokens -= s.dividend;
            pendingLpTokens -= lp;
            _spread(s);
        } catch {}
        allowance[address(this)][router] = 0;
        _inSwap = false;
    }

    function _spread(Swap memory s) private {
        uint256 protocol = s.got * s.protocol / s.sold;
        uint256 creator = s.got * s.creator / s.sold;
        uint256 dividend = s.got * s.dividend / s.sold;
        _addLiquidity(s.lpKeep, s.got - protocol - creator - dividend);
        if (creator != 0) claimableCreatorFees[creatorFeeRecipient] += creator;
        if (dividend != 0) dividendTracker.distribute{value: dividend}();
        // Accrued on the curve, where the platform pulls it with claimFees().
        if (protocol != 0) IFeeSink(curve).accrueFee{value: protocol}();
        emit TaxSwapped(s.sold, s.got);
    }

    /// @dev Whatever the pool does not take, in tokens or BNB, stays for the next time. LP tokens are burned.
    function _addLiquidity(uint256 tokens, uint256 bnb) private {
        bnb += pendingLpBnb;
        uint256 usedTokens;
        uint256 usedBnb;
        if (tokens != 0 && bnb != 0) {
            allowance[address(this)][router] = tokens;
            try ITaxRouter(router).addLiquidityETH{value: bnb}(address(this), tokens, 0, 0, DEAD, block.timestamp) returns (uint256 a, uint256 b, uint256) {
                (usedTokens, usedBnb) = (a, b);
            } catch {}
        }
        pendingLpTokens += tokens - usedTokens;
        pendingLpBnb = bnb - usedBnb;
    }

    function _move(address from, address to, uint256 value) private {
        uint256 held = balanceOf[from];
        if (held < value) revert InsufficientBalance();
        unchecked {
            balanceOf[from] = held - value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
        dividendTracker.setBalance(from, balanceOf[from]);
        dividendTracker.setBalance(to, balanceOf[to]);
    }
}

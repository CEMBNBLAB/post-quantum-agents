// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface ICurve {
    function buy(address token, uint256 minTokensOut) external payable;
    function sell(address token, uint256 amount, uint256 minBnbOut) external;
}

interface IERC20Like {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

interface IWBNBLike {
    function deposit() external payable;
    function withdraw(uint256) external;
    function transfer(address, uint256) external returns (bool);
}

/// Tries to re-enter buy and sell whenever the curve pays it.
contract Reenterer {
    address public curve;
    address public token;
    uint256 public attempts;
    uint256 public blocked;
    bytes4 constant REENTRANCY = bytes4(keccak256("Reentrancy()"));

    constructor(address curve_) {
        curve = curve_;
    }

    function buy(address token_) external payable {
        token = token_;
        ICurve(curve).buy{value: msg.value}(token_, 0);
    }

    function sell(uint256 amount) external {
        IERC20Like(token).approve(curve, type(uint256).max);
        ICurve(curve).sell(token, amount, 0);
    }

    receive() external payable {
        _try(abi.encodeCall(ICurve.buy, (token, 0)), msg.value / 2);
        _try(abi.encodeCall(ICurve.sell, (token, 1e18, 0)), 0);
    }

    function _try(bytes memory data, uint256 value) private {
        attempts++;
        (bool ok, bytes memory out) = curve.call{value: value}(data);
        if (!ok && bytes4(out) == REENTRANCY) blocked++;
    }
}

/// The parts of PancakeSwap V2 that migration touches.
contract MockWBNB {
    mapping(address => uint256) public balanceOf;

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        return true;
    }

    function withdraw(uint256 value) external {
        balanceOf[msg.sender] -= value;
        (bool ok,) = msg.sender.call{value: value}("");
        require(ok);
    }
}

contract MockPair {
    address public token0;
    address public token1;
    uint112 private r0;
    uint112 private r1;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;

    constructor(address a, address b) {
        (token0, token1) = (a, b);
    }

    /// Tests use this to act as the pool paying out: a DEX buy, or a removal of liquidity.
    function give(address token, address to, uint256 value) external {
        require(IERC20Like(token).transfer(to, value));
        sync();
    }

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (r0, r1, 0);
    }

    function sync() public {
        r0 = uint112(IERC20Like(token0).balanceOf(address(this)));
        r1 = uint112(IERC20Like(token1).balanceOf(address(this)));
    }

    function mint(address to) external returns (uint256 liquidity) {
        uint256 a = IERC20Like(token0).balanceOf(address(this)) - r0;
        uint256 b = IERC20Like(token1).balanceOf(address(this)) - r1;
        if (totalSupply == 0) liquidity = sqrt(a * b);
        else {
            uint256 x = a * totalSupply / r0;
            uint256 y = b * totalSupply / r1;
            liquidity = x < y ? x : y;
        }
        require(liquidity > 0, "liquidity");
        totalSupply += liquidity;
        balanceOf[to] += liquidity;
        sync();
    }

    function sqrt(uint256 v) private pure returns (uint256 z) {
        z = v;
        uint256 x = v / 2 + 1;
        while (x < z) (z, x) = (x, (v / x + x) / 2);
    }
}

contract MockRouter {
    address public immutable WETH;
    address public factory = address(this);
    mapping(address => mapping(address => address)) public getPair;

    constructor(address wbnb) {
        WETH = wbnb;
    }

    bool public broken;

    receive() external payable {}

    function setBroken(bool value) external {
        broken = value;
    }

    function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256, address[] calldata path, address to, uint256) external {
        require(!broken, "broken");
        address pair = getPair[path[0]][path[1]];
        uint256 tokens = IERC20Like(path[0]).balanceOf(pair);
        require(IERC20Like(path[0]).transferFrom(msg.sender, pair, amountIn));
        uint256 received = IERC20Like(path[0]).balanceOf(pair) - tokens;
        uint256 out = IERC20Like(path[1]).balanceOf(pair) * received / (tokens + received);
        MockPair(pair).give(path[1], address(this), out);
        IWBNBLike(WETH).withdraw(out);
        (bool ok,) = to.call{value: out}("");
        require(ok);
    }

    function addLiquidityETH(address token, uint256 amount, uint256, uint256, address to, uint256)
        external payable returns (uint256, uint256, uint256 liquidity)
    {
        require(!broken, "broken");
        address pair = getPair[token][WETH];
        MockPair(pair).sync();
        require(IERC20Like(token).transferFrom(msg.sender, pair, amount));
        IWBNBLike(WETH).deposit{value: msg.value}();
        require(IWBNBLike(WETH).transfer(pair, msg.value));
        liquidity = MockPair(pair).mint(to);
        return (amount, msg.value, liquidity);
    }

    function createPair(address a, address b) external returns (address pair) {
        pair = address(new MockPair(a, b));
        getPair[a][b] = pair;
        getPair[b][a] = pair;
    }
}

/// A fee recipient that refuses BNB.
contract RevertingRecipient {
    receive() external payable {
        revert("no");
    }
}

interface IClaims {
    function claimDividend() external;
    function claimCreatorFees() external;
    function claimCreatorFeesFor(address) external;
    function claimDividendFor(address) external;
}

/// Claims, and tries to claim again while it is being paid.
contract ClaimReenterer {
    address private target;
    bool private dividend;
    uint256 public attempts;
    uint256 public succeeded;

    function claim(address target_, bool dividend_) external {
        (target, dividend) = (target_, dividend_);
        if (dividend_) IClaims(target_).claimDividend();
        else IClaims(target_).claimCreatorFees();
    }

    receive() external payable {
        if (msg.sender != target) return;
        bytes[2] memory calls = dividend
            ? [abi.encodeCall(IClaims.claimDividend, ()), abi.encodeCall(IClaims.claimDividendFor, (address(this)))]
            : [abi.encodeCall(IClaims.claimCreatorFees, ()), abi.encodeCall(IClaims.claimCreatorFeesFor, (address(this)))];
        for (uint256 i = 0; i < 2; i++) {
            attempts++;
            (bool ok,) = target.call(calls[i]);
            if (ok) succeeded++;
        }
    }

    function buy(address curve, address token) external payable {
        ICurve(curve).buy{value: msg.value}(token, 0);
    }
}

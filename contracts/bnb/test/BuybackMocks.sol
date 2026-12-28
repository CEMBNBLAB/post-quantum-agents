// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// $PQA stand-in with an optional fee on every transfer.
contract MockPqa {
    mapping(address => uint256) public balanceOf;
    uint256 public feeBps;

    function setFee(uint256 bps) external { feeBps = bps; }
    function mint(address to, uint256 value) external { balanceOf[to] += value; }

    function transfer(address to, uint256 value) external returns (bool) {
        balanceOf[msg.sender] -= value;
        uint256 fee = value * feeBps / 10_000;
        balanceOf[to] += value - fee;
        balanceOf[address(1)] += fee;
        return true;
    }
}

/// Pays 1000 tokens per BNB from its own balance.
contract MockBuybackRouter {
    address public immutable WETH;
    address public immutable token;
    bool public lenient;

    constructor(address weth_, address token_) {
        WETH = weth_;
        token = token_;
    }

    /// A lenient router does not check the minimum, so the splitter's own check is what is left.
    function setLenient(bool value) external { lenient = value; }

    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        payable
    {
        require(deadline >= block.timestamp && path.length == 2 && path[0] == WETH && path[1] == token, "BAD_SWAP");
        uint256 before = MockPqa(token).balanceOf(to);
        MockPqa(token).transfer(to, msg.value * 1000);
        require(lenient || MockPqa(token).balanceOf(to) - before >= amountOutMin, "INSUFFICIENT_OUTPUT_AMOUNT");
    }
}

/// Some other token someone sent by mistake.
contract MockForeignToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 value) external { balanceOf[to] += value; }

    function transfer(address to, uint256 value) external returns (bool) {
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        return true;
    }
}

/// A recipient that calls back when paid, and can refuse BNB.
contract ReentrantReceiver {
    address public target;
    bytes public payload;
    bytes4 public lastError;
    bool public refuse;

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
    }

    function setRefuse(bool value) external { refuse = value; }

    /// Lets the test act as this contract, for example as the keeper.
    function forward(address to, bytes calldata data) external {
        (bool ok,) = to.call(data);
        require(ok, "FORWARD");
    }

    receive() external payable {
        require(!refuse, "REFUSED");
        if (target != address(0)) {
            (bool ok, bytes memory out) = target.call(payload);
            lastError = ok ? bytes4(0) : bytes4(out);
        }
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// A quote token that can misbehave: take a transfer fee, call back into the curve, or return nothing.
contract OddToken {
    uint8 public decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public feeBps;
    bool public silent;
    address public target;
    bytes public payload;
    uint256 public attempts;
    uint256 public blocked;

    function setDecimals(uint8 value) external { decimals = value; }
    function setFee(uint256 bps) external { feeBps = bps; }
    function setSilent(bool value) external { silent = value; }

    /// The next transfers try `data` against `to`.
    function arm(address to, bytes calldata data) external {
        target = to;
        payload = data;
    }

    function mint(address to, uint256 value) external { balanceOf[to] += value; }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return _done();
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        allowance[from][msg.sender] -= value;
        _move(from, to, value);
        return _done();
    }

    function _done() private view returns (bool) {
        if (silent) assembly { return(0, 0) }
        return true;
    }

    function _move(address from, address to, uint256 value) private {
        balanceOf[from] -= value;
        balanceOf[to] += value - value * feeBps / 10_000;
        if (target != address(0)) {
            attempts++;
            (bool ok, bytes memory out) = target.call(payload);
            if (!ok && bytes4(out) == bytes4(keccak256("Reentrancy()"))) blocked++;
        }
    }
}

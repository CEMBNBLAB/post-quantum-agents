// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title PQToken
/// @notice A BEP-20 with a fixed supply, minted once. No owner, mint, burn, blacklist or transfer fee.
/// @dev One restriction: until the curve that minted it moves liquidity to the DEX, tokens move only from
///      or to that curve. This stops anyone seeding a pool first. The curve unlocks once, for good.
contract PQToken {
    uint8 public constant decimals = 18;
    string public name;
    string public symbol;
    uint256 public immutable totalSupply;
    address public immutable curve;
    bool public unlocked;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    error ZeroAddress();
    error InsufficientBalance();
    error InsufficientAllowance();
    error TransfersLocked();
    error OnlyCurve();

    constructor(string memory name_, string memory symbol_, uint256 supply, address holder) {
        if (holder == address(0)) revert ZeroAddress();
        name = name_;
        symbol = symbol_;
        totalSupply = supply;
        curve = msg.sender;
        balanceOf[holder] = supply;
        emit Transfer(address(0), holder, supply);
    }

    function unlock() external {
        if (msg.sender != curve) revert OnlyCurve();
        unlocked = true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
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
        _move(from, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) private {
        if (from == address(0) || to == address(0)) revert ZeroAddress();
        if (!unlocked && from != curve && to != curve) revert TransfersLocked();
        uint256 held = balanceOf[from];
        if (held < value) revert InsufficientBalance();
        unchecked {
            balanceOf[from] = held - value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
    }
}

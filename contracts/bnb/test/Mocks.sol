// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// Stands in for Zama's executor and ACL: every call returns its first argument.
contract MockCoprocessor {
    fallback() external {
        assembly {
            mstore(0, calldataload(4))
            return(0, 32)
        }
    }
}

contract MockToken {
    function confidentialBalanceOf(address) external pure returns (bytes32) {
        return keccak256("balance");
    }

    function confidentialTransfer(address, bytes32 amount) external pure returns (bytes32) {
        return amount;
    }
}

/// A plain BEP-20 for wallet tests. Anyone can mint.
contract MockBep20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }
}

/// Like old USDT: transfer returns nothing.
contract MockSilentToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }
}

/// Reports failure instead of reverting.
contract MockFalseToken {
    function balanceOf(address) external pure returns (uint256) {
        return 0;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

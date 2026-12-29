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

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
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

    mapping(address => mapping(address => uint256)) public allowance;

    function approve(address spender, uint256 amount) external {
        allowance[msg.sender][spender] = amount;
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

interface IAllowanceToken {
    function allowance(address owner, address spender) external view returns (uint256);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// What an agent may be allowed to call. `deposit` and `pull` take approved tokens from the caller.
contract MockCallTarget {
    uint256 public pings;
    uint256 public seenAllowance;
    address public token;

    function setToken(address token_) external {
        token = token_;
    }

    function ping() external payable {
        pings++;
    }

    function fail() external pure {
        revert("no");
    }

    function pull(address from, uint256 amount) public {
        seenAllowance = IAllowanceToken(from).allowance(msg.sender, address(this));
        IAllowanceToken(from).transferFrom(msg.sender, address(this), amount);
    }

    function deposit(uint256 amount) external {
        pull(token, amount);
    }
}

/// Calls back into the caller while being called, and keeps the error it got.
contract MockReentrantCallTarget {
    address private wallet;
    bytes private payload;
    bytes4 public refusal;

    function arm(address wallet_, bytes calldata payload_) external {
        wallet = wallet_;
        payload = payload_;
    }

    function ping() external {
        (bool ok, bytes memory result) = wallet.call(payload);
        require(!ok, "reentered");
        refusal = bytes4(result);
    }
}

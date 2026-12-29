// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FheType} from "@fhevm/solidity/lib/FheType.sol";

/// Stateful mock of Zama's IFHEVMExecutor for local unit tests.
/// Evaluates real uint64/bool arithmetic on ciphertext handles and records values so tests can inspect outcomes.
contract MockFheExecutor {
    mapping(bytes32 => uint64) public valueOf;
    mapping(bytes32 => bool) public boolOf;
    uint256 private seq = 1;

    function _newHandle(FheType t) private returns (bytes32) {
        seq++;
        // Matches fhEVM handle layout: type byte at byte index 30 (bits 8..15).
        return bytes32((seq << 80) | (uint256(uint8(t)) << 8));
    }

    /// Encodes a test plaintext into an externalEuint64/externalEbool handle: upper bits carry the test uint64 value.
    function verifyInput(
        bytes32 inputHandle,
        address,
        bytes memory,
        FheType inputType
    ) external returns (bytes32 result) {
        uint64 plain = uint64(uint256(inputHandle) >> 80);
        result = _newHandle(inputType);
        valueOf[result] = plain;
        boolOf[result] = plain != 0;
    }

    function trivialEncrypt(uint256 ct, FheType toType) external returns (bytes32 result) {
        result = _newHandle(toType);
        valueOf[result] = uint64(ct);
        boolOf[result] = ct != 0;
    }

    function fheAdd(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Uint64);
        unchecked {
            valueOf[result] = a + b;
        }
    }

    function fheLe(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Bool);
        boolOf[result] = a <= b;
        valueOf[result] = a <= b ? 1 : 0;
    }

    function fheGe(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Bool);
        boolOf[result] = a >= b;
        valueOf[result] = a >= b ? 1 : 0;
    }

    function fheBitAnd(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        bool a = boolOf[lhs];
        bool b = scalarByte == 0x01 ? (uint256(rhs) != 0) : boolOf[rhs];
        bool r = a && b;
        result = _newHandle(FheType.Bool);
        boolOf[result] = r;
        valueOf[result] = r ? 1 : 0;
    }

    function fheBitOr(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        bool a = boolOf[lhs];
        bool b = scalarByte == 0x01 ? (uint256(rhs) != 0) : boolOf[rhs];
        bool r = a || b;
        result = _newHandle(FheType.Bool);
        boolOf[result] = r;
        valueOf[result] = r ? 1 : 0;
    }

    function fheNot(bytes32 ct) external returns (bytes32 result) {
        bool v = !boolOf[ct];
        result = _newHandle(FheType.Bool);
        boolOf[result] = v;
        valueOf[result] = v ? 1 : 0;
    }

    function fheMin(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        uint64 r = a < b ? a : b;
        result = _newHandle(FheType.Uint64);
        valueOf[result] = r;
    }

    function fheMax(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        uint64 r = a > b ? a : b;
        result = _newHandle(FheType.Uint64);
        valueOf[result] = r;
    }

    function fheIfThenElse(bytes32 control, bytes32 ifTrue, bytes32 ifFalse) external returns (bytes32 result) {
        bool c = boolOf[control];
        FheType t = FheType(uint8(uint256(ifTrue) >> 8));
        result = _newHandle(t);
        valueOf[result] = c ? valueOf[ifTrue] : valueOf[ifFalse];
        boolOf[result] = c ? boolOf[ifTrue] : boolOf[ifFalse];
    }

    fallback() external {
        assembly {
            mstore(0, calldataload(4))
            return(0, 32)
        }
    }
}

/// Stateful mock of Zama's ACL contract so tests can verify who is allowed to decrypt each handle.
contract MockAcl {
    mapping(bytes32 => mapping(address => bool)) public allowed;
    mapping(bytes32 => mapping(address => bool)) public transientAllowed;

    function allow(bytes32 handle, address account) external {
        allowed[handle][account] = true;
    }

    function allowTransient(bytes32 handle, address account) external {
        transientAllowed[handle][account] = true;
    }

    function isAllowed(bytes32 handle, address account) external view returns (bool) {
        return allowed[handle][account] || transientAllowed[handle][account];
    }

    fallback() external {
        assembly {
            mstore(0, 1)
            return(0, 32)
        }
    }
}

/// Confidential token mock that tracks plaintext balances via MockFheExecutor and returns the moved handle.
contract MockConfidentialToken {
    MockFheExecutor public immutable exec;
    mapping(address => bytes32) public balances;
    mapping(address => uint64) public plainBalance;

    constructor(address exec_) {
        exec = MockFheExecutor(exec_);
    }

    function mintPlain(address account, uint64 amount) external {
        plainBalance[account] += amount;
        balances[account] = exec.trivialEncrypt(plainBalance[account], FheType.Uint64);
    }

    function confidentialBalanceOf(address account) external view returns (bytes32) {
        return balances[account];
    }

    function confidentialTransfer(address to, bytes32 amountHandle) external returns (bytes32 moved) {
        uint64 amt = exec.valueOf(amountHandle);
        if (plainBalance[msg.sender] >= amt) {
            plainBalance[msg.sender] -= amt;
            plainBalance[to] += amt;
            balances[msg.sender] = exec.trivialEncrypt(plainBalance[msg.sender], FheType.Uint64);
            balances[to] = exec.trivialEncrypt(plainBalance[to], FheType.Uint64);
            return amountHandle;
        }
        return exec.trivialEncrypt(0, FheType.Uint64);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FheType} from "@fhevm/solidity/lib/FheType.sol";

/// @notice Stateful mock of Zama's IFHEVMExecutor with exact FHE op & HCU accounting.
///         HCU weights follow Zama's fhEVM uint64/bool cost schedule (conservative upper bounds):
///         add/sub/min/max/le/ge: 100k, mul: 250k, scalar div: 350k, select: 75k, bitAnd/Or/Not: 20k, verifyInput/trivial: 5k.
contract MockFheExecutor {
    mapping(bytes32 => uint64) public valueOf;
    mapping(bytes32 => bool) public boolOf;
    uint256 private seq = 1;

    uint256 public opCount;
    uint256 public totalHcu;

    function resetCounters() external {
        opCount = 0;
        totalHcu = 0;
    }

    function _newHandle(FheType t) private returns (bytes32) {
        seq++;
        return bytes32((seq << 80) | (uint256(uint8(t)) << 8));
    }

    function _charge(uint256 hcu) private {
        opCount++;
        totalHcu += hcu;
    }

    function verifyInput(
        bytes32 inputHandle,
        address,
        bytes memory,
        FheType inputType
    ) external returns (bytes32 result) {
        _charge(5_000);
        uint64 plain = uint64(uint256(inputHandle) >> 80);
        result = _newHandle(inputType);
        valueOf[result] = plain;
        boolOf[result] = plain != 0;
    }

    function trivialEncrypt(uint256 ct, FheType toType) external returns (bytes32 result) {
        _charge(5_000);
        result = _newHandle(toType);
        valueOf[result] = uint64(ct);
        boolOf[result] = ct != 0;
    }

    function fheAdd(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(100_000);
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Uint64);
        unchecked {
            valueOf[result] = a + b;
        }
    }

    function fheSub(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(100_000);
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Uint64);
        unchecked {
            valueOf[result] = a - b;
        }
    }

    function fheMul(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(250_000);
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Uint64);
        unchecked {
            valueOf[result] = a * b;
        }
    }

    function fheDiv(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(350_000);
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Uint64);
        valueOf[result] = b == 0 ? 0 : a / b;
    }

    function fheLe(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(100_000);
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Bool);
        boolOf[result] = a <= b;
        valueOf[result] = a <= b ? 1 : 0;
    }

    function fheGe(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(100_000);
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Bool);
        boolOf[result] = a >= b;
        valueOf[result] = a >= b ? 1 : 0;
    }

    function fheBitAnd(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(20_000);
        bool a = boolOf[lhs];
        bool b = scalarByte == 0x01 ? (uint256(rhs) != 0) : boolOf[rhs];
        bool r = a && b;
        result = _newHandle(FheType.Bool);
        boolOf[result] = r;
        valueOf[result] = r ? 1 : 0;
    }

    function fheBitOr(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(20_000);
        bool a = boolOf[lhs];
        bool b = scalarByte == 0x01 ? (uint256(rhs) != 0) : boolOf[rhs];
        bool r = a || b;
        result = _newHandle(FheType.Bool);
        boolOf[result] = r;
        valueOf[result] = r ? 1 : 0;
    }

    function fheNot(bytes32 ct) external returns (bytes32 result) {
        _charge(20_000);
        bool v = !boolOf[ct];
        result = _newHandle(FheType.Bool);
        boolOf[result] = v;
        valueOf[result] = v ? 1 : 0;
    }

    function fheMin(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(100_000);
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Uint64);
        valueOf[result] = a < b ? a : b;
    }

    function fheMax(bytes32 lhs, bytes32 rhs, bytes1 scalarByte) external returns (bytes32 result) {
        _charge(100_000);
        uint64 a = valueOf[lhs];
        uint64 b = scalarByte == 0x01 ? uint64(uint256(rhs)) : valueOf[rhs];
        result = _newHandle(FheType.Uint64);
        valueOf[result] = a > b ? a : b;
    }

    function fheIfThenElse(bytes32 control, bytes32 ifTrue, bytes32 ifFalse) external returns (bytes32 result) {
        _charge(75_000);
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

/// @notice Stateful mock of Zama's ACL contract tracking per-account and public-decryption permissions.
contract MockAcl {
    mapping(bytes32 => mapping(address => bool)) public allowed;
    mapping(bytes32 => mapping(address => bool)) public transientAllowed;
    mapping(bytes32 => bool) public publiclyDecryptable;

    function allow(bytes32 handle, address account) external {
        allowed[handle][account] = true;
    }

    function allowTransient(bytes32 handle, address account) external {
        transientAllowed[handle][account] = true;
    }

    function allowForDecryption(bytes32[] memory handlesList) external {
        for (uint256 i; i < handlesList.length; ++i) {
            publiclyDecryptable[handlesList[i]] = true;
        }
    }

    function isAllowed(bytes32 handle, address account) external view returns (bool) {
        return allowed[handle][account] || transientAllowed[handle][account];
    }

    function isAllowedForDecryption(bytes32 handle) external view returns (bool) {
        return publiclyDecryptable[handle];
    }

    fallback() external {
        assembly {
            mstore(0, 1)
            return(0, 32)
        }
    }
}

/// @notice Stateful mock of Zama's KMSVerifier that validates decrypted cleartexts against MockFheExecutor.
contract MockKMSVerifier {
    address public immutable executor;
    address public immutable acl;

    constructor(address executor_, address acl_) {
        executor = executor_;
        acl = acl_;
    }

    function verifyDecryptionEIP712KMSSignatures(
        bytes32[] memory handlesList,
        bytes memory decryptedResult,
        bytes memory decryptionProof
    ) external view returns (bool) {
        if (decryptionProof.length == 0 || handlesList.length != 1) return false;
        bytes32 h = handlesList[0];
        if (!MockAcl(acl).publiclyDecryptable(h)) return false;

        uint8 fheType = uint8(uint256(h) >> 8);
        if (fheType == uint8(FheType.Bool)) {
            bool claimed = abi.decode(decryptedResult, (bool));
            return claimed == MockFheExecutor(executor).boolOf(h);
        } else {
            uint64 claimed = abi.decode(decryptedResult, (uint64));
            return claimed == MockFheExecutor(executor).valueOf(h);
        }
    }
}

/// @notice Deterministic mock of BEP-736 0x71 ML-DSA-65 precompile for Foundry unit tests.
///         (Real cryptographic ML-DSA-65 1952B PK / 3309B sig verification runs in test/mldsa-e2e.test.mjs.)
///         Convention in Foundry mock: a valid signature has length 3309 and its first 32 bytes equal
///         keccak256(abi.encodePacked("MOCK_MLDSA65", pk, digest)).
contract MockMLDSA65Precompile {
    fallback(bytes calldata input) external returns (bytes memory) {
        // Active probe: empty input returns 32 bytes of 0
        if (input.length == 0) {
            return abi.encode(uint256(0));
        }
        if (input.length != 1952 + 32 + 3309) {
            return abi.encode(uint256(0));
        }
        bytes calldata pk = input[0:1952];
        bytes32 digest = bytes32(input[1952:1984]);
        bytes32 sigTag = bytes32(input[1984:2016]);
        bytes32 expected = keccak256(abi.encodePacked("MOCK_MLDSA65", pk, digest));
        return abi.encode(uint256(sigTag == expected ? 1 : 0));
    }
}

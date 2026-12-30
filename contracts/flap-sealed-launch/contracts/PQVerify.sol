// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @title PQVerify
/// @notice BEP-736 ML-DSA-65 signature verification via BNB Chain precompile 0x71.
/// @dev Precompile 0x71 is active on BSC testnet (chain 97) and on BSC mainnet (chain 56)
///      after the Hooke hardfork. An active precompile answers empty staticcall with 32 bytes.
library PQVerify {
    address internal constant MLDSA65VERIFY = address(0x71);
    uint256 internal constant PK_LEN = 1952;
    uint256 internal constant SIG_LEN = 3309;

    error UnsupportedChain();

    /// @notice Reverts unless running on BSC (56/97) with an active 0x71 ML-DSA-65 precompile.
    function requirePrecompileLive() internal view {
        if (block.chainid != 97 && block.chainid != 56) revert UnsupportedChain();
        (bool live, bytes memory answer) = MLDSA65VERIFY.staticcall("");
        if (!live || answer.length != 32) revert UnsupportedChain();
    }

    /// @notice Verifies an ML-DSA-65 signature over a 32-byte digest against a committed key hash.
    function verify(
        bytes32 expectedKeyHash,
        bytes calldata publicKey,
        bytes32 digest,
        bytes calldata signature
    ) internal view returns (bool) {
        if (publicKey.length != PK_LEN || signature.length != SIG_LEN) return false;
        if (keccak256(publicKey) != expectedKeyHash) return false;
        (bool ok, bytes memory out) = MLDSA65VERIFY.staticcall(abi.encodePacked(publicKey, digest, signature));
        return ok && out.length == 32 && abi.decode(out, (uint256)) == 1;
    }
}

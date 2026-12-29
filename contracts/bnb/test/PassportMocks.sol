// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// A vault with an `owner()` address that lacks the optional breaker getters, to prove tokenURI never bricks.
contract MockOwnerVault {
    address public owner;
    bytes32 public publicKeyHash;

    constructor(address owner_, bytes32 keyHash_) {
        owner = owner_;
        publicKeyHash = keyHash_;
    }
}

/// A contract that is not a vault at all.
contract MockEmpty {}

/// Pays a mint and tries to re-enter the passport when its excess refund arrives.
contract RefundReenterer {
    address public passport;
    bytes public payload;
    bool public reentered;
    bool public reentryOk;
    bytes4 public reentryError;

    function mint(address passport_, bytes calldata mintData, bytes calldata reentryData) external payable {
        passport = passport_;
        payload = reentryData;
        (bool ok, bytes memory out) = passport_.call{value: msg.value}(mintData);
        if (!ok) {
            assembly {
                revert(add(out, 32), mload(out))
            }
        }
    }

    receive() external payable {
        if (payload.length != 0 && !reentered) {
            reentered = true;
            (bool ok, bytes memory out) = passport.call(payload);
            reentryOk = ok;
            if (!ok && out.length >= 4) reentryError = bytes4(out);
        }
    }
}

/// A fee recipient that refuses BNB.
contract RefusingReceiver {
    receive() external payable {
        revert("NO");
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// Test only: tries to re-enter the launchpad while being paid.
contract Reenter {
    address private immutable pad;
    bytes32 private immutable id;
    bool public blocked;

    constructor(address pad_, bytes32 id_) {
        pad = pad_;
        id = id_;
    }

    receive() external payable {
        (bool ok, bytes memory why) = pad.call(abi.encodeWithSignature("finalizeLaunch(bytes32)", id));
        blocked = !ok && bytes4(why) == bytes4(keccak256("Reentrancy()"));
    }
}

/// Calls back into a PQ wallet while it is paying: as a BNB recipient and as a token.
contract WalletReenter {
    address private wallet;
    bytes[] private payloads;
    uint256 public attempts;
    uint256 public blocked;

    function arm(address wallet_, bytes[] calldata payloads_) external {
        wallet = wallet_;
        delete payloads;
        for (uint256 i = 0; i < payloads_.length; i++) payloads.push(payloads_[i]);
    }

    function balanceOf(address) external pure returns (uint256) {
        return 0;
    }

    function transfer(address, uint256) external returns (bool) {
        _attack();
        return true;
    }

    receive() external payable {
        _attack();
    }

    function _attack() private {
        for (uint256 i = 0; i < payloads.length; i++) {
            attempts++;
            (bool ok, bytes memory why) = wallet.call(payloads[i]);
            if (!ok && why.length >= 4 && bytes4(why) == bytes4(keccak256("Reentrancy()"))) blocked++;
        }
    }
}

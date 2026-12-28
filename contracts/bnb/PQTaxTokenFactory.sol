// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {PQTaxDividendToken, TaxConfig} from "./PQTaxDividendToken.sol";

/// @notice Creates tax tokens for PQBondingCurve, which would be over the contract size limit if it carried
///         the token's code itself. The token is bound to whoever calls, so calling it directly gains nothing.
contract PQTaxTokenFactory {
    function create(string calldata name, string calldata symbol, uint256 supply, address admin, address router, TaxConfig calldata cfg)
        external returns (address)
    {
        return address(new PQTaxDividendToken(name, symbol, supply, msg.sender, admin, router, cfg));
    }
}

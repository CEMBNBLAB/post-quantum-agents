// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC20} from "@openzeppelin/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/token/ERC20/ERC20.sol";
import {IPortalTypes} from "src/flap/IPortal.sol";
import {ILauncherFactory, LauncherRecord} from "src/flap/ILauncher.sol";
import {IDirectLaunchVaultFactory, ITokenDock} from "src/flap/ILaunchVaultSpec.sol";
import {Distribution, DistributionTarget} from "src/flap/Distribution.sol";
import {IStrategy} from "src/flap/IStrategy.sol";

contract MockERC20 is ERC20 {
    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockTokenDockRouter is ITokenDock {
    mapping(address => mapping(address => uint256)) public docked;
    mapping(address => uint256) public totalReservedMap;

    function balanceOf(address token, address owner) external view override returns (uint256) {
        return docked[owner][token];
    }

    function totalReserved(address token) external view override returns (uint256) {
        return totalReservedMap[token];
    }

    function isWhitelisted(address, address) external pure override returns (bool) {
        return true;
    }

    function deposit(address token, uint256 amount) external override {
        IERC20(token).transferFrom(msg.sender, address(this), amount);
        docked[msg.sender][token] += amount;
        totalReservedMap[token] += amount;
        emit FlapTokenDockDeposited(token, msg.sender, amount);
    }

    function withdraw(address token, uint256 amount, address to) external override {
        require(docked[msg.sender][token] >= amount, "InsufficientDocked");
        docked[msg.sender][token] -= amount;
        totalReservedMap[token] -= amount;
        IERC20(token).transfer(to, amount);
        emit FlapTokenDockWithdrawn(token, msg.sender, to, amount);
    }
}

/// @notice Faithful mock of the Flap Direct Launch Portal for local unit & integration tests.
contract MockFlapPortal {
    uint256 public constant SALT_LOCK_FEE = 0.005 ether;

    mapping(bytes32 => address) public saltLocker;
    mapping(address => LauncherRecord) private _launchers;
    mapping(address => address) public tokenVault;
    mapping(address => address) public tokenVaultFactory;
    mapping(address => bool) public launcherUsed;

    uint256 private _poolSeq;

    function lockSalt(bytes32 salt, uint8) external payable {
        require(msg.value == SALT_LOCK_FEE, "BadFee");
        require(saltLocker[salt] == address(0), "SaltLocked");
        saltLocker[salt] = msg.sender;
    }

    function newLauncher(address factory, bytes calldata data) external payable returns (address launcher) {
        launcher = ILauncherFactory(factory).newLauncher{value: msg.value}(msg.sender, data);
        _launchers[launcher] = LauncherRecord({launcherFactory: factory});
    }

    function getLauncher(address launcher) external view returns (LauncherRecord memory) {
        return _launchers[launcher];
    }

    function getLaunchVault(address token) external view returns (address vault, address vaultFactory) {
        return (tokenVault[token], tokenVaultFactory[token]);
    }

    function launchTaxTokenV2(
        IPortalTypes.CreateTaxTokenParams calldata params,
        Distribution calldata distribution,
        IPortalTypes.CreatorBuyParams calldata
    ) external payable returns (address token, address pool) {
        require(!launcherUsed[msg.sender], "LauncherAlreadyLaunched");
        require(saltLocker[params.salt] == msg.sender, "SaltNotLockedByCaller");
        launcherUsed[msg.sender] = true;

        // Pull poolQuote from Launcher
        if (params.quoteToken != address(0) && params.poolQuote > 0) {
            IERC20(params.quoteToken).transferFrom(msg.sender, address(this), params.poolQuote);
        }

        // Pre-compute deterministic token address via CREATE2 (matching real Portal: newVault runs BEFORE token deploy)
        bytes memory tokenInit = abi.encodePacked(type(MockERC20).creationCode, abi.encode(params.name, params.symbol));
        address predictedToken = address(
            uint160(
                uint256(
                    keccak256(abi.encodePacked(bytes1(0xff), address(this), params.salt, keccak256(tokenInit)))
                )
            )
        );

        // Find VAULT fee slot and call newVault BEFORE deploying token
        address vault;
        address vf;
        for (uint256 i; i < params.feeConfigs.length; ++i) {
            if (params.feeConfigs[i].feeType == IPortalTypes.FeeSlotType.VAULT) {
                IPortalTypes.FeeConfigVault memory fcv =
                    abi.decode(params.feeConfigs[i].configData, (IPortalTypes.FeeConfigVault));
                vf = fcv.vaultFactory;
                bytes memory launchParams = abi.encode(params, distribution);
                vault = IDirectLaunchVaultFactory(vf).newVault(predictedToken, msg.sender, 0, launchParams);
                break;
            }
        }

        // Now deploy token at predictedToken
        bytes32 s = params.salt;
        assembly {
            token := create2(0, add(tokenInit, 0x20), mload(tokenInit), s)
        }
        require(token == predictedToken, "TokenAddrMismatch");

        MockERC20(token).mint(address(this), params.totalSupply);
        tokenVault[token] = vault;
        tokenVaultFactory[token] = vf;


        // Execute distribution to VAULT
        if (distribution.target == DistributionTarget.VAULT && distribution.amount > 0) {
            IERC20(token).approve(vault, distribution.amount);
            IStrategy(vault).initializeDistribution(token, distribution.amount, distribution.configData, params.salt);
        }

        _poolSeq++;
        pool = address(uint160(uint256(keccak256(abi.encodePacked("MOCK_POOL", token, _poolSeq)))));
    }
}

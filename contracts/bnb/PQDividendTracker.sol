// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title PQDividendTracker
/// @notice Shares BNB among the holders of one PQTaxDividendToken, by balance, without ever looping over them.
/// @dev UNAUDITED. Rewards earned by a balance that has not yet been held for `antiFarmerDuration` are locked,
///      and are given back to the other holders if the holder sends or sells any token before then. Receiving
///      more moves the holding time forward in proportion to the amount received, so dust cannot reset it.
contract PQDividendTracker {
    uint256 public constant MAGNITUDE = 2 ** 128;
    uint256 public constant MAX_ANTI_FARMER_DURATION = 365 days;
    /// @dev The floor keeps `shares x dividend per share` far from overflowing.
    uint256 public constant MIN_SHARE_FLOOR = 1e18;
    uint256 public constant MAX_SHARE_FLOOR = 10_000_000e18;
    uint256 public constant DEFAULT_SHARE_FLOOR = 10_000e18;

    address public immutable token;
    uint256 public immutable minimumShareBalance;
    uint256 public immutable antiFarmerDuration;

    struct Account {
        uint256 held;
        uint256 shares;
        uint256 paid;
        uint256 owed;
        uint256 locked;
        uint64 since;
        bool excluded;
    }

    mapping(address => Account) private _accounts;
    mapping(address => uint256) private withdrawnDividends;
    uint256 public totalShares;
    uint256 public magnifiedDividendPerShare;
    /// @notice BNB waiting for someone to hold shares, or forfeited by early sellers.
    uint256 public pendingUndistributed;
    uint256 private _received;
    uint256 private _locked = 1;

    event DividendsAdded(address indexed from, uint256 value);
    event DividendClaimed(address indexed account, uint256 value);
    event Excluded(address indexed account);

    error BadTaxConfig();
    error OnlyToken();
    error NothingToClaim();
    error TransferFailed();
    error Reentrancy();

    modifier onlyToken() {
        if (msg.sender != token) revert OnlyToken();
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(uint256 minimumShare, uint256 duration) {
        if (minimumShare == 0) minimumShare = DEFAULT_SHARE_FLOOR;
        if (minimumShare < MIN_SHARE_FLOOR || minimumShare > MAX_SHARE_FLOOR || duration > MAX_ANTI_FARMER_DURATION) {
            revert BadTaxConfig();
        }
        token = msg.sender;
        minimumShareBalance = minimumShare;
        antiFarmerDuration = duration;
        _accounts[address(0)].excluded = true;
        _accounts[0x000000000000000000000000000000000000dEaD].excluded = true;
        _accounts[address(this)].excluded = true;
        _accounts[msg.sender].excluded = true;
    }

    /// @notice Adds BNB for current holders. Never reverts when nobody holds shares: the BNB waits.
    function distribute() external payable {
        _received += msg.value;
        uint256 amount = msg.value + pendingUndistributed;
        if (totalShares == 0) {
            pendingUndistributed = amount;
        } else if (amount != 0) {
            pendingUndistributed = 0;
            magnifiedDividendPerShare += amount * MAGNITUDE / totalShares;
        }
        emit DividendsAdded(msg.sender, msg.value);
    }

    function setBalance(address who, uint256 balance) external onlyToken {
        Account storage a = _accounts[who];
        if (a.excluded) return;
        _settle(a);
        uint256 held = a.held;
        if (antiFarmerDuration != 0) {
            if (balance > held) {
                // Time held counts for at most one full duration, so old dust cannot vouch for a new bag.
                uint256 floor = block.timestamp > antiFarmerDuration ? block.timestamp - antiFarmerDuration : 0;
                uint256 since = a.since > floor ? a.since : floor;
                a.since = uint64(held == 0 ? block.timestamp : (since * held + block.timestamp * (balance - held)) / balance);
            } else if (balance < held && !_matured(a) && a.locked != 0) {
                pendingUndistributed += a.locked;
                a.locked = 0;
            }
        }
        a.held = balance;
        uint256 shares = balance >= minimumShareBalance ? balance : 0;
        totalShares = totalShares - a.shares + shares;
        a.shares = shares;
    }

    function exclude(address who) external onlyToken {
        Account storage a = _accounts[who];
        if (a.excluded) return;
        _settle(a);
        pendingUndistributed += a.owed + a.locked;
        totalShares -= a.shares;
        a.shares = a.owed = a.locked = 0;
        a.excluded = true;
        emit Excluded(who);
    }

    function claimDividend() external nonReentrant {
        _claim(msg.sender);
    }

    /// @notice For holders that cannot call contracts, such as a vault: anyone may send them their own rewards.
    function claimDividendFor(address who) external nonReentrant {
        _claim(who);
    }

    function claimableDividendOf(address who) public view returns (uint256) {
        Account storage a = _accounts[who];
        return _matured(a) ? a.owed + a.locked + _accrued(a) : a.owed;
    }

    /// @notice Earned but not yet claimable, because of `antiFarmerDuration`.
    function lockedDividendOf(address who) external view returns (uint256) {
        Account storage a = _accounts[who];
        return _matured(a) ? 0 : a.locked + _accrued(a);
    }

    function eligibleAt(address who) external view returns (uint256) {
        return _accounts[who].since + antiFarmerDuration;
    }

    function withdrawnDividendOf(address who) external view returns (uint256) {
        return withdrawnDividends[who];
    }

    function accumulativeDividendOf(address who) external view returns (uint256) {
        Account storage a = _accounts[who];
        return withdrawnDividends[who] + a.owed + a.locked + _accrued(a);
    }

    function totalDividendsDistributed() external view returns (uint256) {
        return _received > pendingUndistributed ? _received - pendingUndistributed : 0;
    }

    function isExcluded(address who) external view returns (bool) {
        return _accounts[who].excluded;
    }

    function sharesOf(address who) external view returns (uint256) {
        return _accounts[who].shares;
    }

    function _matured(Account storage a) private view returns (bool) {
        return block.timestamp >= a.since + antiFarmerDuration;
    }

    function _accrued(Account storage a) private view returns (uint256) {
        return a.shares * (magnifiedDividendPerShare - a.paid) / MAGNITUDE;
    }

    function _settle(Account storage a) private {
        uint256 accrued = _accrued(a);
        a.paid = magnifiedDividendPerShare;
        if (_matured(a)) {
            a.owed += a.locked + accrued;
            a.locked = 0;
        } else {
            a.locked += accrued;
        }
    }

    function _claim(address who) private {
        _settle(_accounts[who]);
        uint256 value = _accounts[who].owed;
        if (value == 0) revert NothingToClaim();
        _accounts[who].owed = 0;
        withdrawnDividends[who] += value;
        emit DividendClaimed(who, value);
        (bool ok,) = who.call{value: value}("");
        if (!ok) revert TransferFailed();
    }
}

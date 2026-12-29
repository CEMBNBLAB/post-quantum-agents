// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PQAgentAccount (v7): PQ Safe Wallet with scoped sub-agents, a hash-based cold key and a circuit breaker
/// @notice An account on BNB Smart Chain whose every action needs an ML-DSA-65 signature, verified by the
///         BEP-736 precompile (Hooke hard fork). Rolling spending caps for BNB and for each BEP-20 token, and
///         timelocked guardian recovery.
/// @dev UNAUDITED reference implementation. Deployable on chain 97, and on 56 once its precompile is live.
///      Adding an allowed recipient waits for the delay; removing one and revoking an agent are immediate.
///      What the guardian can do: ask for a new owner key, which takes effect only after `rotationDelay`
///      unless the owner cancels. It can never move funds. It recovers a LOST key: whoever holds a stolen
///      owner key can cancel a recovery, and can spend up to the limits.
///      The owner sends BEP-20 tokens only through `executeTokenTransfer`, which applies that token's limits;
///      `execute` sends no calldata to other addresses. NFTs sent to the account cannot be moved by the owner.
///      Session agents are further ML-DSA-65 keys the owner delegates to. An agent can send BNB, with no
///      calldata, to its own listed targets, within its own per-payment and 24 hour limits, until it expires
///      or the owner revokes it. Its payments also count against the wallet's limits.
///      v7, when the owner sets a policy for it: an agent can also send a listed BEP-20 token to its listed
///      targets, and call a listed function of a listed contract, with at most a set BNB value and a token
///      approval of the exact signed amount that is set back to zero in the same transaction.
///      LIMITATION OF A SELECTOR ALLOWLIST: it checks the contract, the function selector, the BNB value and
///      the approval. It does NOT check the other arguments in the calldata. A swap's `recipient`, a minimum
///      output, a beneficiary or a token id are whatever the agent signed. A compromised agent can therefore
///      make an allowed function send what it receives, or what the approval lets it pull, to someone else, and
///      a function can act on anything the account already holds or has granted there. Allow only contracts
///      you have read, whose functions cannot redirect value, and keep the caps small. The named ERC-20
///      selectors are refused, but other ways a contract can move assets are not detected. An approval counts
///      against the caps in full even if less is pulled.
///      Cold key (optional): an SLH-DSA-SHA2-128s key, checked by the 0x72 precompile. The owner key can set it
///      ONCE; after that only the cold key itself can replace or remove it. It can replace the owner key, lift a
///      freeze at once, loosen the breaker and cancel the owner's unfreeze request.
///      Circuit breaker: a correctly signed payment by an active agent that breaks policy, sent through
///      `executeAsAgentChecked`, is recorded as a strike; at `maxStrikes` the vault freezes and pays nothing.
///      `executeAsAgent` reverts instead and so records nothing.
///      With no cold key the owner key unfreezes and sets the breaker freely. With one, the owner key may only
///      tighten the breaker and REQUEST an unfreeze, which takes effect after the waiting period unless the cold
///      key cancels it. So a lost cold key cannot lock funds: the owner waits. It also means a thief of the owner
///      key gets through a freeze if the cold key holder does not act within that period.
///      Limits of this design: if no cold key is set, a thief of the owner key can set their own, and it cannot
///      be taken back (a guardian rotation replaces the owner key, not the cold key), so set one early. Rotation
///      and recovery never lift a freeze, but they drop a pending unfreeze request.
contract PQAgentAccount {
    address private constant MLDSA65VERIFY = address(0x71);
    address private constant SLHDSA128SVERIFY = address(0x72);
    bytes32 public constant UNFREEZE_DOMAIN = keccak256("PQA_UNFREEZE_V1");
    bytes32 public constant SLH_RECOVER_DOMAIN = keccak256("PQA_SLH_RECOVER_OWNER_V1");
    bytes32 public constant SLH_ROTATE_KEY_DOMAIN = keccak256("PQA_SLH_ROTATE_KEY_V1");
    bytes32 public constant SLH_MAX_STRIKES_DOMAIN = keccak256("PQA_SLH_MAX_STRIKES_V1");
    bytes32 public constant REQUEST_UNFREEZE_DOMAIN = keccak256("PQA_REQUEST_UNFREEZE_V1");
    bytes32 public constant CANCEL_UNFREEZE_DOMAIN = keccak256("PQA_CANCEL_UNFREEZE_V1");
    bytes32 public constant DOMAIN = keccak256("PQA_AGENT_ACTION_V1");
    bytes32 public constant ROTATE_DOMAIN = keccak256("PQA_GUARDIAN_ROTATE_V1");
    bytes32 public constant CANCEL_DOMAIN = keccak256("PQA_CANCEL_ROTATE_V1");
    bytes32 public constant TOKEN_DOMAIN = keccak256("PQA_TOKEN_TRANSFER_V1");
    bytes32 public constant SESSION_DOMAIN = keccak256("PQA_SESSION_ACTION_V1");
    bytes32 public constant SESSION_TOKEN_DOMAIN = keccak256("PQA_SESSION_TOKEN_V1");
    bytes32 public constant SESSION_CALL_DOMAIN = keccak256("PQA_SESSION_CALL_V1");
    uint256 public constant VERSION = 7;
    uint256 public constant MAX_AGENT_TARGETS = 10;
    uint256 public constant MAX_AGENT_LIFETIME = 365 days;
    uint256 public constant MIN_DELAY = 1 hours;
    uint256 public constant MAX_DELAY = 30 days;
    /// Payments that can be live inside one period; keeps the cost of expiring them bounded.
    uint256 public constant MAX_LIVE_SPENDS = 64;

    struct Spend {
        uint64 time;
        uint192 amount;
    }

    struct Window {
        uint256 head;
        uint256 tail;
        uint256 total;
        mapping(uint256 => Spend) spends;
    }

    struct Queued {
        uint256 limit;
        uint256 periodLimit;
        uint64 readyAt;
        uint64 epoch;
    }

    struct Session {
        uint256 perTxLimit;
        uint256 dailyLimit;
        uint64 expiresAt;
        uint64 epoch;
        uint32 generation;
    }

    // Slots 0-3 keep the v1 layout.
    bytes32 public publicKeyHash;
    uint256 public limit;
    uint256 public nonce;
    mapping(address => bool) public allowed;

    /// True if the account was created without a fixed recipient: plain transfers may go anywhere.
    bool public anyRecipient;
    /// Zero means no period cap.
    uint256 public periodLimit;
    uint256 public periodDuration;
    Window private nativeWindow;

    bytes32 public guardianKeyHash;
    uint256 public rotationDelay;
    bytes32 public pendingKeyHash;
    uint256 public pendingKeyReadyAt;
    uint256 public guardianNonce;

    /// A queued loosening of the limits. `readyAt` is zero when nothing is queued.
    uint256 public pendingLimit;
    uint256 public pendingPeriodLimit;
    uint256 public pendingLimitsReadyAt;

    /// Per BEP-20 token, in the token's smallest unit. A token with no limit cannot be sent.
    mapping(address => uint256) public tokenLimit;
    /// Zero means no period cap for that token.
    mapping(address => uint256) public tokenPeriodLimit;
    mapping(address => Window) private tokenWindows;
    mapping(address => Queued) private queuedTokenLimits;
    /// Moves on when a guardian rotation replaces the key, which drops what the old key queued.
    uint64 private keyEpoch;

    mapping(bytes32 => Session) private sessions;
    /// Keyed by generation, so registering an agent again starts from an empty target list.
    mapping(bytes32 => mapping(uint32 => mapping(address => bool))) private sessionTargets;
    /// Never reset, so an old signature cannot be replayed after revoking and registering again.
    mapping(bytes32 => uint256) private agentNonces;
    mapping(bytes32 => Window) private agentWindows;

    struct QueuedRecipient {
        uint64 readyAt;
        uint64 epoch;
    }

    mapping(address => QueuedRecipient) private queuedRecipients;

    /// The optional SLH-DSA-SHA2-128s cold key; zero when not set.
    bytes32 public slhDsaPublicKey;
    /// Moves on with every cold-key action and every unfreeze, so their signatures work once.
    uint256 public recoveryNonce;
    /// Zero turns automatic freezing off; strikes are still counted.
    uint256 public maxStrikes = 3;
    uint256 public strikeCount;
    bool public vaultFrozen;
    bytes32 public lastViolationReason;
    uint256 public lastViolationAt;
    /// Counts the owner's unfreeze requests. Separate from `recoveryNonce`, so the owner key cannot use up
    /// signatures the cold key holder is preparing offline.
    uint256 public unfreezeRequestNonce;
    uint256 private unfreezeReadyAt;
    uint64 private unfreezeEpoch;
    bool private entered;

    // ---- v7 storage, appended so that the v1-v6 layout is unchanged ----

    struct AgentTokenPolicy {
        uint256 perTxLimit;
        uint256 dailyLimit;
    }

    struct AgentCallPolicy {
        address approvalToken;
        bool allowed;
        uint256 maxValue;
        uint256 maxApproval;
    }

    struct CallContext {
        bytes32 agent;
        uint256 current;
        address token;
        bytes4 selector;
    }

    /// Keyed by the session's generation, so registering an agent again starts with no policies.
    mapping(bytes32 => mapping(uint32 => mapping(address => AgentTokenPolicy))) private agentTokenPolicies;
    mapping(bytes32 => mapping(address => Window)) private agentTokenWindows;
    mapping(bytes32 => mapping(uint32 => mapping(address => mapping(bytes4 => AgentCallPolicy)))) private agentCallPolicies;

    event AgentAdded(bytes32 indexed agentKeyHash, uint256 perTxLimit, uint256 dailyLimit, uint64 expiresAt);
    event AgentTarget(bytes32 indexed agentKeyHash, address indexed target);
    event AgentRevoked(bytes32 indexed agentKeyHash);
    event AgentTokenPolicySet(bytes32 indexed agentKeyHash, address indexed token, uint256 perTxLimit, uint256 dailyLimit);
    event AgentTokenPaid(bytes32 indexed agentKeyHash, uint256 indexed agentNonce, address indexed token, address to, uint256 amount);
    event AgentCallPolicySet(
        bytes32 indexed agentKeyHash,
        address indexed target,
        bytes4 indexed selector,
        bool isAllowed,
        uint256 maxValue,
        address approvalToken,
        uint256 maxApproval
    );
    event AgentCalled(
        bytes32 indexed agentKeyHash,
        uint256 indexed agentNonce,
        address indexed target,
        bytes4 selector,
        uint256 value,
        uint256 approvalAmount
    );
    event AgentPaid(bytes32 indexed agentKeyHash, uint256 indexed agentNonce, address indexed target, uint256 value);
    event Executed(uint256 indexed nonce, address indexed target, uint256 value);
    event TokenSent(uint256 indexed nonce, address indexed token, address indexed to, uint256 amount);
    event TokenLimitsSet(address indexed token, uint256 limit, uint256 periodLimit);
    event TokenLimitsQueued(address indexed token, uint256 limit, uint256 periodLimit, uint256 readyAt);
    event RecipientSet(address indexed recipient, bool isAllowed);
    event RecipientQueued(address indexed recipient, uint256 readyAt);
    event LimitsSet(uint256 limit, uint256 periodLimit);
    event LimitsQueued(uint256 limit, uint256 periodLimit, uint256 readyAt);
    event KeyRotated(bytes32 publicKeyHash);
    event RotationRequested(bytes32 newKeyHash, uint256 readyAt);
    event RotationCancelled(bytes32 newKeyHash);
    event GuardianRemoved();
    event PolicyViolationRecorded(bytes32 indexed agentKeyHash, bytes32 indexed reason, uint256 strikeCount, uint256 maxStrikes);
    event VaultAutoFrozen(uint256 strikeCount);
    event VaultUnfrozen(uint8 scheme);
    event MaxStrikesSet(uint256 maxStrikes);
    event SlhDsaKeySet(bytes32 publicKey);
    event OwnerRecoveredWithSlh(bytes32 newKeyHash);
    event UnfreezeRequested(uint256 readyAt);
    event UnfreezeCancelled();

    error Expired();
    error WrongKey();
    error OverLimit();
    error OverPeriodLimit();
    error TooManyPayments();
    error NotAllowed();
    error BadSignature();
    error CallFailed();
    error OnlySelf();
    error UnsupportedChain();
    error BadPolicy();
    error NoGuardian();
    error NothingPending();
    error TooEarly();
    error CalldataNotAllowed();
    error NotAToken();
    error UnknownAgent();
    error AgentExpired();
    error VaultFrozen();
    error NoSlhKey();
    error ColdKeyAlreadySet();
    error ColdKeyRequired();
    error AlreadyPending();
    error Reentrancy();

    /// @dev On everything that moves value, checks a signature or changes who holds the account. The policy
    ///      functions reached through `execute` are `onlySelf` and unguarded.
    modifier nonReentrant() {
        _lock();
        _;
        entered = false;
    }

    // Functions rather than modifier bodies, so each check is in the bytecode once.
    function _lock() private {
        if (entered) revert Reentrancy();
        entered = true;
    }

    function _notExpired(uint256 deadline) private view {
        if (block.timestamp > deadline) revert Expired();
    }

    function _requireOwner(bytes calldata publicKey) private view {
        if (keccak256(publicKey) != publicKeyHash) revert WrongKey();
    }

    constructor(
        bytes32 publicKeyHash_,
        uint256 limit_,
        address recipient,
        uint256 periodLimit_,
        uint256 periodDuration_,
        bytes32 guardianKeyHash_,
        uint256 rotationDelay_
    ) payable {
        // Elsewhere 0x71 is missing or is something else (ArbWasm on Arbitrum chains), which would lock funds.
        // On 56 it exists only after the Hooke fork: an active precompile answers empty input with 32 bytes.
        if (block.chainid != 97 && block.chainid != 56) revert UnsupportedChain();
        (bool live, bytes memory answer) = MLDSA65VERIFY.staticcall("");
        if (!live || answer.length != 32) revert UnsupportedChain();
        if (publicKeyHash_ == bytes32(0)) revert BadPolicy();
        if (periodLimit_ != 0 && (periodDuration_ < MIN_DELAY || periodDuration_ > MAX_DELAY)) revert BadPolicy();
        if (rotationDelay_ != 0 && (rotationDelay_ < MIN_DELAY || rotationDelay_ > MAX_DELAY)) revert BadPolicy();
        if (guardianKeyHash_ != bytes32(0) && (guardianKeyHash_ == publicKeyHash_ || rotationDelay_ == 0)) {
            revert BadPolicy();
        }
        publicKeyHash = publicKeyHash_;
        limit = limit_;
        periodLimit = periodLimit_;
        periodDuration = periodDuration_;
        guardianKeyHash = guardianKeyHash_;
        rotationDelay = rotationDelay_;
        if (recipient == address(0)) {
            anyRecipient = true;
        } else {
            allowed[recipient] = true;
            emit RecipientSet(recipient, true);
        }
        emit KeyRotated(publicKeyHash_);
        emit LimitsSet(limit_, periodLimit_);
    }

    receive() external payable {}

    function actionDigest(address target, uint256 value, bytes calldata data, uint256 actionNonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(DOMAIN, block.chainid, address(this), actionNonce, target, value, keccak256(data), deadline)
        );
    }

    /// @notice Anyone may relay (and pay gas for) an action; only the post-quantum key can authorise it.
    /// @dev Calldata is accepted only for this account's own policy functions. To any other address this
    ///      sends BNB and nothing else.
    function execute(
        bytes calldata publicKey,
        bytes calldata signature,
        address target,
        uint256 value,
        bytes calldata data,
        uint256 deadline
    ) external nonReentrant {
        _notExpired(deadline);
        _requireOwner(publicKey);
        if (target == address(this)) {
            if (value != 0) revert NotAllowed();
        } else {
            if (data.length != 0) revert CalldataNotAllowed();
            if (value != 0 && vaultFrozen) revert VaultFrozen();
            if (value > limit) revert OverLimit();
            if (!allowed[target] && !anyRecipient) revert NotAllowed();
        }

        uint256 current = nonce;
        _verify(publicKey, actionDigest(target, value, data, current, deadline), signature);
        nonce = current + 1;
        if (target != address(this)) _spend(nativeWindow, periodLimit, value, _window());

        (bool success, bytes memory reason) = target.call{value: value}(data);
        if (!success) {
            // Keep the reason of a rejected policy change.
            if (target == address(this) && reason.length != 0) {
                assembly {
                    revert(add(reason, 32), mload(reason))
                }
            }
            revert CallFailed();
        }
        emit Executed(current, target, value);
    }

    // ---- Session agents ----

    function agentDigest(bytes32 agentKeyHash, address target, uint256 value, uint256 agentNonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(SESSION_DOMAIN, block.chainid, address(this), agentKeyHash, agentNonce, target, value, deadline)
        );
    }

    /// @notice A payment signed by a session agent's own ML-DSA-65 key. Anyone may relay it.
    ///         A payment outside the policy reverts, so nothing is recorded.
    function executeAsAgent(
        bytes calldata publicKey,
        bytes calldata signature,
        address target,
        uint256 value,
        uint256 deadline
    ) external nonReentrant {
        if (vaultFrozen) revert VaultFrozen();
        _notExpired(deadline);
        bytes32 agent = keccak256(publicKey);
        _revertFor(_policyBreach(agent, target, value));

        uint256 current = agentNonces[agent];
        _verify(publicKey, agentDigest(agent, target, value, current, deadline), signature);
        _revertFor(_capBreach(agent, value));
        _payAsAgent(agent, current, target, value);
    }

    /// @notice The same payment, but a breach of policy by an ACTIVE agent's valid signature is recorded as a
    ///         strike instead of reverting, and uses up that signature. A revoked or expired agent is refused as
    ///         by `executeAsAgent`, so an old key cannot freeze the vault. Anyone may relay it.
    function executeAsAgentChecked(
        bytes calldata publicKey,
        bytes calldata signature,
        address target,
        uint256 value,
        uint256 deadline
    ) external nonReentrant returns (bool executed, bytes32 violationCode) {
        bytes32 agent = _agentReady(publicKey, deadline);
        violationCode = _policyBreach(agent, target, value);
        uint256 current = agentNonces[agent];
        // Before anything is counted: only the agent's own signature can create a strike.
        _verify(publicKey, agentDigest(agent, target, value, current, deadline), signature);

        if (violationCode == bytes32(0)) violationCode = _capBreach(agent, value);
        if (violationCode != bytes32(0)) return _consumeStrike(agent, current, violationCode);
        _payAsAgent(agent, current, target, value);
        return (true, bytes32(0));
    }

    /// @dev The policy checks that need no spending history. Zero when the payment passes them.
    function _policyBreach(bytes32 agent, address target, uint256 value) private view returns (bytes32) {
        Session storage s = sessions[agent];
        if (s.perTxLimit == 0 || s.epoch != keyEpoch) return "AGENT_REVOKED";
        if (block.timestamp >= s.expiresAt) return "AGENT_EXPIRED";
        if (!sessionTargets[agent][s.generation][target] || (!anyRecipient && !allowed[target])) return "TARGET_NOT_ALLOWED";
        if (value == 0 || value > s.perTxLimit || value > limit) return "OVER_LIMIT";
        return bytes32(0);
    }

    /// @dev The agent's daily cap, then the wallet's period cap, without spending from either.
    function _capBreach(bytes32 agent, uint256 value) private view returns (bytes32) {
        bytes32 code = _windowBreach(agentWindows[agent], sessions[agent].dailyLimit, value, 1 days, MAX_LIVE_SPENDS);
        // Agents may fill only half of the wallet's payment slots, so they cannot lock the owner out.
        if (code == bytes32(0) && periodLimit != 0) {
            code = _windowBreach(nativeWindow, periodLimit, value, _window(), MAX_LIVE_SPENDS / 2);
        }
        return code;
    }

    function _windowBreach(Window storage w, uint256 cap, uint256 value, uint256 duration, uint256 slots)
        private
        view
        returns (bytes32)
    {
        uint256 first = w.head;
        uint256 total = w.total;
        for (; first < w.tail && w.spends[first].time + duration <= block.timestamp; first++) {
            total -= w.spends[first].amount;
        }
        if (value > type(uint192).max || total + value > cap) return "OVER_PERIOD_LIMIT";
        if (w.tail - first >= slots) return "TOO_MANY_PAYMENTS";
        return bytes32(0);
    }

    function _revertFor(bytes32 code) private pure {
        if (code == bytes32(0)) return;
        if (code == "AGENT_REVOKED") revert UnknownAgent();
        if (code == "AGENT_EXPIRED") revert AgentExpired();
        if (code == "TARGET_NOT_ALLOWED") revert NotAllowed();
        if (code == "OVER_LIMIT") revert OverLimit();
        if (code == "OVER_PERIOD_LIMIT") revert OverPeriodLimit();
        revert TooManyPayments();
    }

    function _payAsAgent(bytes32 agent, uint256 current, address target, uint256 value) private {
        agentNonces[agent] = current + 1;
        _spend(agentWindows[agent], sessions[agent].dailyLimit, value, 1 days);
        _spend(nativeWindow, periodLimit, value, _window());
        (bool success,) = target.call{value: value}("");
        if (!success) revert CallFailed();
        emit AgentPaid(agent, current, target, value);
    }

    /// @dev A revoked or expired agent is refused outright, so an old key can never add a strike.
    function _agentReady(bytes calldata publicKey, uint256 deadline) private view returns (bytes32 agent) {
        if (vaultFrozen) revert VaultFrozen();
        _notExpired(deadline);
        agent = keccak256(publicKey);
        _rejectInactive(agent);
        if (block.timestamp >= sessions[agent].expiresAt) revert AgentExpired();
    }

    function _rejectInactive(bytes32 agent) private view {
        Session storage s = sessions[agent];
        if (s.perTxLimit == 0 || s.epoch != keyEpoch) revert UnknownAgent();
    }

    /// @dev The breach is recorded and the signature is used up.
    function _consumeStrike(bytes32 agent, uint256 current, bytes32 reason) private returns (bool, bytes32) {
        agentNonces[agent] = current + 1;
        _strike(agent, reason);
        return (false, reason);
    }

    // ---- Session agents and BEP-20 tokens ----

    /// @notice Lets an active agent send `token` to its allowed targets. A per-payment limit of zero removes it.
    function setAgentTokenPolicy(bytes32 agentKeyHash, address token, uint256 perTxLimit, uint256 dailyLimit)
        external
        onlySelf
    {
        _rejectInactive(agentKeyHash);
        uint32 generation = sessions[agentKeyHash].generation;
        if (perTxLimit == 0) {
            delete agentTokenPolicies[agentKeyHash][generation][token];
            dailyLimit = 0;
        } else {
            _requireToken(token);
            if (dailyLimit < perTxLimit || dailyLimit > type(uint192).max) revert BadPolicy();
            agentTokenPolicies[agentKeyHash][generation][token] = AgentTokenPolicy(perTxLimit, dailyLimit);
        }
        emit AgentTokenPolicySet(agentKeyHash, token, perTxLimit, dailyLimit);
    }

    function agentTokenPolicy(bytes32 agentKeyHash, address token)
        external
        view
        returns (uint256 perTxLimit, uint256 dailyLimit, uint256 spent)
    {
        AgentTokenPolicy storage p = agentTokenPolicies[agentKeyHash][sessions[agentKeyHash].generation][token];
        return (p.perTxLimit, p.dailyLimit, _spent(agentTokenWindows[agentKeyHash][token], 1 days));
    }

    function agentTokenDigest(
        bytes32 agentKeyHash,
        address token,
        address to,
        uint256 amount,
        uint256 agentNonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(SESSION_TOKEN_DOMAIN, block.chainid, address(this), agentKeyHash, agentNonce, token, to, amount, deadline)
        );
    }

    /// @notice A BEP-20 payment signed by a session agent. There is only the checked form: a breach of policy is
    ///         recorded as a strike and nothing is sent. Anyone may relay it.
    function executeTokenAsAgentChecked(
        bytes calldata publicKey,
        bytes calldata signature,
        address token,
        address to,
        uint256 amount,
        uint256 deadline
    ) external nonReentrant returns (bool executed, bytes32 violationCode) {
        bytes32 agent = _agentReady(publicKey, deadline);
        uint256 current = agentNonces[agent];
        _verify(publicKey, agentTokenDigest(agent, token, to, amount, current, deadline), signature);

        violationCode = _tokenBreach(agent, token, to, amount);
        if (violationCode != bytes32(0)) return _consumeStrike(agent, current, violationCode);
        agentNonces[agent] = current + 1;
        _spendToken(agent, token, amount);
        _tokenCall(token, abi.encodeWithSelector(0xa9059cbb, to, amount));
        emit AgentTokenPaid(agent, current, token, to, amount);
        return (true, bytes32(0));
    }

    function _tokenBreach(bytes32 agent, address token, address to, uint256 amount) private view returns (bytes32) {
        uint32 generation = sessions[agent].generation;
        AgentTokenPolicy storage p = agentTokenPolicies[agent][generation][token];
        uint256 cap = tokenLimit[token];
        if (p.perTxLimit == 0 || cap == 0) return "TOKEN_NOT_ALLOWED";
        if (to == address(0) || !sessionTargets[agent][generation][to] || (!anyRecipient && !allowed[to])) {
            return "TARGET_NOT_ALLOWED";
        }
        if (amount == 0 || amount > p.perTxLimit || amount > cap) return "OVER_LIMIT";
        return _tokenCapBreach(agent, token, p.dailyLimit, amount);
    }

    function _tokenCapBreach(bytes32 agent, address token, uint256 dailyLimit, uint256 amount)
        private
        view
        returns (bytes32 code)
    {
        code = _windowBreach(agentTokenWindows[agent][token], dailyLimit, amount, 1 days, MAX_LIVE_SPENDS);
        uint256 walletCap = tokenPeriodLimit[token];
        if (code == bytes32(0) && walletCap != 0) {
            code = _windowBreach(tokenWindows[token], walletCap, amount, _window(), MAX_LIVE_SPENDS / 2);
        }
    }

    function _spendToken(bytes32 agent, address token, uint256 amount) private {
        uint32 generation = sessions[agent].generation;
        _spend(agentTokenWindows[agent][token], agentTokenPolicies[agent][generation][token].dailyLimit, amount, 1 days);
        _spend(tokenWindows[token], tokenPeriodLimit[token], amount, _window());
    }

    // ---- Session agents and allowlisted contract calls ----

    /// @notice Lets an active agent call one function of one contract. See the limitation in the contract notes:
    ///         only the selector, the BNB value and the approval are checked, not the other arguments.
    function setAgentCallPolicy(
        bytes32 agentKeyHash,
        address target,
        bytes4 selector,
        bool isAllowed,
        uint256 maxValue,
        address approvalToken,
        uint256 maxApproval
    ) external onlySelf {
        _rejectInactive(agentKeyHash);
        uint32 generation = sessions[agentKeyHash].generation;
        if (!isAllowed) {
            delete agentCallPolicies[agentKeyHash][generation][target][selector];
            maxValue = 0;
            approvalToken = address(0);
            maxApproval = 0;
        } else {
            if (target == address(this) || target.code.length == 0 || selector == bytes4(0)) revert BadPolicy();
            // transfer, approve, transferFrom, increaseAllowance, permit: these would step around the token limits.
            if (
                selector == 0xa9059cbb || selector == 0x095ea7b3 || selector == 0x23b872dd || selector == 0x39509351
                    || selector == 0xd505accf
            ) revert BadPolicy();
            if (approvalToken == address(0)) {
                if (maxApproval != 0) revert BadPolicy();
            } else {
                _requireToken(approvalToken);
                if (maxApproval == 0 || maxApproval > type(uint192).max) revert BadPolicy();
            }
            agentCallPolicies[agentKeyHash][generation][target][selector] =
                AgentCallPolicy(approvalToken, true, maxValue, maxApproval);
        }
        emit AgentCallPolicySet(agentKeyHash, target, selector, isAllowed, maxValue, approvalToken, maxApproval);
    }

    function agentCallPolicy(bytes32 agentKeyHash, address target, bytes4 selector)
        external
        view
        returns (bool isAllowed, uint256 maxValue, address approvalToken, uint256 maxApproval)
    {
        AgentCallPolicy storage p = agentCallPolicies[agentKeyHash][sessions[agentKeyHash].generation][target][selector];
        return (p.allowed, p.maxValue, p.approvalToken, p.maxApproval);
    }

    function agentCallDigest(
        bytes32 agentKeyHash,
        address target,
        uint256 value,
        bytes calldata data,
        uint256 approvalAmount,
        uint256 agentNonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                SESSION_CALL_DOMAIN,
                block.chainid,
                address(this),
                agentKeyHash,
                agentNonce,
                target,
                value,
                keccak256(data),
                approvalAmount,
                deadline
            )
        );
    }

    /// @notice A contract call signed by a session agent, within the owner's call policy. A breach of policy is
    ///         recorded as a strike and nothing is called. If the called contract reverts, so does this and
    ///         nothing is recorded. Anyone may relay it.
    function executeCallAsAgentChecked(
        bytes calldata publicKey,
        bytes calldata signature,
        address target,
        uint256 value,
        bytes calldata data,
        uint256 approvalAmount,
        uint256 deadline
    ) external nonReentrant returns (bool executed, bytes32 violationCode) {
        CallContext memory c;
        c.agent = _agentReady(publicKey, deadline);
        c.current = agentNonces[c.agent];
        _verify(publicKey, agentCallDigest(c.agent, target, value, data, approvalAmount, c.current, deadline), signature);

        c.selector = data.length < 4 ? bytes4(0) : bytes4(data[:4]);
        (violationCode, c.token) = _callBreach(c.agent, target, c.selector, value, approvalAmount);
        if (violationCode != bytes32(0)) return _consumeStrike(c.agent, c.current, violationCode);
        _callAsAgent(c, target, value, data, approvalAmount);
        return (true, bytes32(0));
    }

    function _callAsAgent(
        CallContext memory c,
        address target,
        uint256 value,
        bytes calldata data,
        uint256 approvalAmount
    ) private {
        agentNonces[c.agent] = c.current + 1;
        if (value != 0) {
            _spend(agentWindows[c.agent], sessions[c.agent].dailyLimit, value, 1 days);
            _spend(nativeWindow, periodLimit, value, _window());
        }
        if (approvalAmount != 0) {
            _spendToken(c.agent, c.token, approvalAmount);
            _approve(c.token, target, 0);
            _approve(c.token, target, approvalAmount);
        }
        (bool success,) = target.call{value: value}(data);
        if (!success) revert CallFailed();
        if (approvalAmount != 0) _approve(c.token, target, 0);
        emit AgentCalled(c.agent, c.current, target, c.selector, value, approvalAmount);
    }

    /// @dev `selector` is zero for calldata shorter than 4 bytes, which no policy can name.
    function _callBreach(bytes32 agent, address target, bytes4 selector, uint256 value, uint256 approvalAmount)
        private
        view
        returns (bytes32 code, address token)
    {
        uint32 generation = sessions[agent].generation;
        AgentCallPolicy storage p = agentCallPolicies[agent][generation][target][selector];
        if (target == address(this) || target.code.length == 0 || !p.allowed) return ("CALL_NOT_ALLOWED", token);
        // A wallet with fixed recipients calls only those, so a new policy cannot skip the recipient delay.
        if (!anyRecipient && !allowed[target]) return ("TARGET_NOT_ALLOWED", token);
        if (value > p.maxValue || value > sessions[agent].perTxLimit || value > limit) return ("OVER_LIMIT", token);
        uint256 dailyLimit;
        if (approvalAmount != 0) {
            token = p.approvalToken;
            AgentTokenPolicy storage t = agentTokenPolicies[agent][generation][token];
            uint256 cap = tokenLimit[token];
            if (token == address(0) || p.maxApproval == 0 || t.perTxLimit == 0 || cap == 0) {
                return ("APPROVAL_NOT_ALLOWED", token);
            }
            if (approvalAmount > p.maxApproval || approvalAmount > t.perTxLimit || approvalAmount > cap) {
                return ("OVER_LIMIT", token);
            }
            dailyLimit = t.dailyLimit;
        }
        if (value != 0) code = _capBreach(agent, value);
        if (code == bytes32(0) && approvalAmount != 0) code = _tokenCapBreach(agent, token, dailyLimit, approvalAmount);
    }

    function _approve(address token, address spender, uint256 amount) private {
        _tokenCall(token, abi.encodeWithSelector(0x095ea7b3, spender, amount));
    }

    /// @dev Some tokens return nothing instead of true.
    function _tokenCall(address token, bytes memory data) private {
        (bool success, bytes memory result) = token.call(data);
        if (!success || (result.length != 0 && !abi.decode(result, (bool)))) revert CallFailed();
    }

    function _requireToken(address token) private view {
        if (token == address(this) || token.code.length == 0) revert NotAToken();
    }

    // ---- Circuit breaker ----

    function _strike(bytes32 agent, bytes32 reason) private {
        uint256 count = ++strikeCount;
        lastViolationReason = reason;
        lastViolationAt = block.timestamp;
        emit PolicyViolationRecorded(agent, reason, count, maxStrikes);
        _freezeIfDue();
    }

    function _freezeIfDue() private {
        if (maxStrikes != 0 && strikeCount >= maxStrikes && !vaultFrozen) {
            vaultFrozen = true;
            emit VaultAutoFrozen(strikeCount);
        }
    }

    /// @notice Zero turns automatic freezing off. It never lifts a freeze. With a cold key set, the owner may
    ///         only tighten: enable it, or lower it.
    function setMaxStrikes(uint256 newMaxStrikes) external onlySelf {
        if (slhDsaPublicKey != bytes32(0) && (newMaxStrikes == 0 || (maxStrikes != 0 && newMaxStrikes > maxStrikes))) {
            revert ColdKeyRequired();
        }
        _setMaxStrikes(newMaxStrikes);
    }

    function slhMaxStrikesDigest(uint256 newMaxStrikes, uint256 deadline) public view returns (bytes32) {
        return keccak256(
            abi.encode(SLH_MAX_STRIKES_DOMAIN, block.chainid, address(this), recoveryNonce, newMaxStrikes, deadline)
        );
    }

    /// @notice Any breaker setting, on the cold key's signature. Anyone may relay it.
    function setMaxStrikesWithSlh(
        bytes calldata slhPublicKey,
        bytes calldata signature,
        uint256 newMaxStrikes,
        uint256 deadline
    ) external nonReentrant {
        _notExpired(deadline);
        bytes32 digest = slhMaxStrikesDigest(newMaxStrikes, deadline);
        recoveryNonce++;
        _verifySlh(slhPublicKey, digest, signature);
        _setMaxStrikes(newMaxStrikes);
    }

    function _setMaxStrikes(uint256 newMaxStrikes) private {
        maxStrikes = newMaxStrikes;
        emit MaxStrikesSet(newMaxStrikes);
        _freezeIfDue();
    }

    function unfreezeDigest(uint8 scheme, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(UNFREEZE_DOMAIN, block.chainid, address(this), recoveryNonce, scheme, deadline));
    }

    /// @notice Lifts a freeze and clears the strikes at once: with the cold key (scheme 0x72), or with the owner
    ///         key (0x71) only while no cold key is set. Anyone may relay it.
    function unfreezeVault(uint8 scheme, bytes calldata publicKey, bytes calldata signature, uint256 deadline)
        external
        nonReentrant
    {
        _notExpired(deadline);
        if (!vaultFrozen && strikeCount == 0) revert NothingPending();
        bytes32 digest = unfreezeDigest(scheme, deadline);
        recoveryNonce++;
        if (scheme == 0x71) {
            if (slhDsaPublicKey != bytes32(0)) revert ColdKeyRequired();
            _requireOwner(publicKey);
            _verify(publicKey, digest, signature);
        } else if (scheme == 0x72) {
            _verifySlh(publicKey, digest, signature);
        } else {
            revert BadPolicy();
        }
        _unfreeze(scheme);
    }

    function requestUnfreezeDigest(uint256 deadline) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                REQUEST_UNFREEZE_DOMAIN, block.chainid, address(this), recoveryNonce, unfreezeRequestNonce, deadline
            )
        );
    }

    /// @notice With a cold key set, the owner key asks for a frozen vault to be unfrozen after the waiting
    ///         period. Only while frozen, so it cannot be armed ahead of a freeze.
    function requestUnfreeze(bytes calldata publicKey, bytes calldata signature, uint256 deadline)
        external
        nonReentrant
    {
        _notExpired(deadline);
        if (slhDsaPublicKey == bytes32(0)) revert NoSlhKey(); // unfreezeVault does it at once
        if (!vaultFrozen) revert NothingPending();
        if (pendingUnfreeze() != 0) revert AlreadyPending();
        _requireOwner(publicKey);
        bytes32 digest = requestUnfreezeDigest(deadline);
        unfreezeRequestNonce++;
        _verify(publicKey, digest, signature);
        unfreezeReadyAt = block.timestamp + _wait();
        unfreezeEpoch = keyEpoch;
        emit UnfreezeRequested(unfreezeReadyAt);
    }

    /// @notice When the pending request can be executed; zero if none. A change of owner key drops it.
    function pendingUnfreeze() public view returns (uint256) {
        return unfreezeEpoch == keyEpoch ? unfreezeReadyAt : 0;
    }

    /// @notice Anyone may complete a request once the waiting period has passed without a cancellation.
    function executeUnfreeze() external nonReentrant {
        uint256 readyAt = pendingUnfreeze();
        if (readyAt == 0) revert NothingPending();
        if (block.timestamp < readyAt) revert TooEarly();
        recoveryNonce++; // an unused cold-key unfreeze signature must not lift a later freeze
        _unfreeze(0x71);
    }

    function cancelUnfreezeDigest(uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(CANCEL_UNFREEZE_DOMAIN, block.chainid, address(this), recoveryNonce, deadline));
    }

    function cancelUnfreeze(bytes calldata slhPublicKey, bytes calldata signature, uint256 deadline)
        external
        nonReentrant
    {
        _notExpired(deadline);
        if (pendingUnfreeze() == 0) revert NothingPending();
        bytes32 digest = cancelUnfreezeDigest(deadline);
        recoveryNonce++;
        _verifySlh(slhPublicKey, digest, signature);
        delete unfreezeReadyAt;
        emit UnfreezeCancelled();
    }

    function _unfreeze(uint8 scheme) private {
        delete unfreezeReadyAt;
        vaultFrozen = false;
        strikeCount = 0;
        emit VaultUnfrozen(scheme);
    }

    // ---- SLH-DSA cold key ----

    /// @notice Sets the cold key, once. Afterwards only `rotateSlhDsaKey` changes or removes it.
    function setSlhDsaKey(bytes32 newKey) external onlySelf {
        if (slhDsaPublicKey != bytes32(0)) revert ColdKeyAlreadySet();
        if (newKey == bytes32(0)) revert BadPolicy();
        slhDsaPublicKey = newKey;
        emit SlhDsaKeySet(newKey);
    }

    function slhRotateKeyDigest(bytes32 newKey, uint256 deadline) public view returns (bytes32) {
        return keccak256(
            abi.encode(SLH_ROTATE_KEY_DOMAIN, block.chainid, address(this), recoveryNonce, newKey, deadline)
        );
    }

    /// @notice Replaces or (with zero) removes the cold key, on the current cold key's signature.
    function rotateSlhDsaKey(
        bytes calldata currentSlhPublicKey,
        bytes calldata signature,
        bytes32 newKey,
        uint256 deadline
    ) external nonReentrant {
        _notExpired(deadline);
        bytes32 digest = slhRotateKeyDigest(newKey, deadline);
        recoveryNonce++;
        _verifySlh(currentSlhPublicKey, digest, signature);
        slhDsaPublicKey = newKey;
        delete unfreezeReadyAt;
        emit SlhDsaKeySet(newKey);
    }

    function slhRecoverDigest(bytes32 newOwnerKeyHash, uint256 deadline) public view returns (bytes32) {
        return keccak256(
            abi.encode(SLH_RECOVER_DOMAIN, block.chainid, address(this), recoveryNonce, newOwnerKeyHash, deadline)
        );
    }

    /// @notice Replaces the owner key at once, on the cold key's signature. Works while frozen.
    function recoverOwnerKeyWithSlh(
        bytes calldata slhPublicKey,
        bytes calldata signature,
        bytes32 newOwnerKeyHash,
        uint256 deadline
    ) external nonReentrant {
        _notExpired(deadline);
        if (newOwnerKeyHash == bytes32(0) || newOwnerKeyHash == guardianKeyHash) revert BadPolicy();
        bytes32 digest = slhRecoverDigest(newOwnerKeyHash, deadline);
        recoveryNonce++;
        _verifySlh(slhPublicKey, digest, signature);
        _replaceKey(newOwnerKeyHash);
        emit OwnerRecoveredWithSlh(newOwnerKeyHash);
    }

    function _verifySlh(bytes calldata publicKey, bytes32 digest, bytes calldata signature) private view {
        if (slhDsaPublicKey == bytes32(0)) revert NoSlhKey();
        if (publicKey.length != 32 || bytes32(publicKey) != slhDsaPublicKey) revert WrongKey();
        // Exact lengths, so no byte can move from one field into the next.
        if (signature.length != 7856) revert BadSignature();
        (bool ok, bytes memory result) = SLHDSA128SVERIFY.staticcall(abi.encodePacked(publicKey, digest, signature));
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadSignature();
    }

    /// @notice Delegates to an agent key with one allowed target. Registering it again replaces its policy.
    function addSessionAgent(
        bytes32 agentKeyHash,
        address allowedTarget,
        uint256 perTxLimit,
        uint256 dailyLimit,
        uint64 expiresAt
    ) external onlySelf {
        uint32 generation = _addAgent(agentKeyHash, perTxLimit, dailyLimit, expiresAt);
        _addTarget(agentKeyHash, generation, allowedTarget);
    }

    /// @notice The same with a list of up to `MAX_AGENT_TARGETS` allowed targets.
    function addSessionAgentList(
        bytes32 agentKeyHash,
        address[] calldata allowedTargets,
        uint256 perTxLimit,
        uint256 dailyLimit,
        uint64 expiresAt
    ) external onlySelf {
        if (allowedTargets.length == 0 || allowedTargets.length > MAX_AGENT_TARGETS) revert BadPolicy();
        uint32 generation = _addAgent(agentKeyHash, perTxLimit, dailyLimit, expiresAt);
        for (uint256 i = 0; i < allowedTargets.length; i++) {
            _addTarget(agentKeyHash, generation, allowedTargets[i]);
        }
    }

    /// @notice The kill switch: from this block on, nothing the agent signed or signs is accepted.
    function revokeSessionAgent(bytes32 agentKeyHash) external onlySelf {
        Session storage s = sessions[agentKeyHash];
        if (s.perTxLimit == 0) revert UnknownAgent();
        s.perTxLimit = 0;
        emit AgentRevoked(agentKeyHash);
    }

    /// @notice An agent's policy. `active` is false once revoked or after the owner key changed; an active
    ///         agent still stops at `expiresAt`.
    function agentSession(bytes32 agentKeyHash)
        external
        view
        returns (bool active, uint256 perTxLimit, uint256 dailyLimit, uint64 expiresAt, uint256 spent, uint256 agentNonce)
    {
        Session storage s = sessions[agentKeyHash];
        active = s.perTxLimit != 0 && s.epoch == keyEpoch;
        return (active, s.perTxLimit, s.dailyLimit, s.expiresAt, _spent(agentWindows[agentKeyHash], 1 days), agentNonces[agentKeyHash]);
    }

    function agentTargetAllowed(bytes32 agentKeyHash, address target) external view returns (bool) {
        return sessionTargets[agentKeyHash][sessions[agentKeyHash].generation][target];
    }

    function _addAgent(bytes32 agentKeyHash, uint256 perTxLimit, uint256 dailyLimit, uint64 expiresAt)
        private
        returns (uint32 generation)
    {
        if (agentKeyHash == bytes32(0) || agentKeyHash == publicKeyHash || agentKeyHash == guardianKeyHash) {
            revert BadPolicy();
        }
        if (perTxLimit == 0 || dailyLimit < perTxLimit) revert BadPolicy();
        if (expiresAt <= block.timestamp || expiresAt > block.timestamp + MAX_AGENT_LIFETIME) revert BadPolicy();
        generation = sessions[agentKeyHash].generation + 1;
        sessions[agentKeyHash] = Session(perTxLimit, dailyLimit, expiresAt, keyEpoch, generation);
        emit AgentAdded(agentKeyHash, perTxLimit, dailyLimit, expiresAt);
    }

    function _addTarget(bytes32 agentKeyHash, uint32 generation, address target) private {
        if (target == address(0) || target == address(this)) revert BadPolicy();
        sessionTargets[agentKeyHash][generation][target] = true;
        emit AgentTarget(agentKeyHash, target);
    }

    // ---- BEP-20 tokens ----

    function tokenDigest(address token, address to, uint256 amount, uint256 actionNonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(TOKEN_DOMAIN, block.chainid, address(this), actionNonce, token, to, amount, deadline)
        );
    }

    /// @notice Sends a BEP-20 token within that token's limits. Anyone may relay it.
    function executeTokenTransfer(
        bytes calldata publicKey,
        bytes calldata signature,
        address token,
        address to,
        uint256 amount,
        uint256 deadline
    ) external nonReentrant {
        _notExpired(deadline);
        _requireOwner(publicKey);
        if (vaultFrozen) revert VaultFrozen();
        _requireToken(token);
        if (to == address(0) || (!anyRecipient && !allowed[to])) revert NotAllowed();
        if (amount > tokenLimit[token]) revert OverLimit();
        if (tokenLimit[token] == 0) revert NotAllowed();

        uint256 current = nonce;
        _verify(publicKey, tokenDigest(token, to, amount, current, deadline), signature);
        nonce = current + 1;
        _spend(tokenWindows[token], tokenPeriodLimit[token], amount, _window());

        _tokenCall(token, abi.encodeWithSelector(0xa9059cbb, to, amount));
        emit TokenSent(current, token, to, amount);
    }

    /// @notice Sets a token's per-payment limit and period cap; a limit of zero blocks the token.
    /// @dev Tightening applies at once. So does the first limit of a token the account holds none of, as
    ///      there is nothing to take yet. Every other loosening waits for the delay.
    function setTokenLimits(address token, uint256 newLimit, uint256 newPeriodLimit) external onlySelf {
        _requireToken(token);
        uint256 oldLimit = tokenLimit[token];
        uint256 oldPeriod = tokenPeriodLimit[token];
        bool loosens;
        if (newLimit == 0) {
            newPeriodLimit = 0;
        } else if (oldLimit == 0) {
            (bool ok, bytes memory held) = token.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
            if (!ok || held.length != 32) revert NotAToken();
            loosens = abi.decode(held, (uint256)) != 0;
        } else {
            loosens = newLimit > oldLimit || (oldPeriod != 0 && (newPeriodLimit == 0 || newPeriodLimit > oldPeriod));
        }
        if (loosens) {
            uint256 readyAt = block.timestamp + _wait();
            queuedTokenLimits[token] = Queued(newLimit, newPeriodLimit, uint64(readyAt), keyEpoch);
            emit TokenLimitsQueued(token, newLimit, newPeriodLimit, readyAt);
        } else {
            delete queuedTokenLimits[token];
            _setTokenLimits(token, newLimit, newPeriodLimit);
        }
    }

    function applyTokenLimits(address token) external {
        (uint256 newLimit, uint256 newPeriodLimit, uint256 readyAt) = pendingTokenLimits(token);
        if (readyAt == 0) revert NothingPending();
        if (block.timestamp < readyAt) revert TooEarly();
        delete queuedTokenLimits[token];
        _setTokenLimits(token, newLimit, newPeriodLimit);
    }

    /// @notice The queued limits of a token; `readyAt` is zero when nothing is queued.
    function pendingTokenLimits(address token)
        public
        view
        returns (uint256 newLimit, uint256 newPeriodLimit, uint256 readyAt)
    {
        Queued storage q = queuedTokenLimits[token];
        if (q.readyAt == 0 || q.epoch != keyEpoch) return (0, 0, 0);
        return (q.limit, q.periodLimit, q.readyAt);
    }

    function _setTokenLimits(address token, uint256 newLimit, uint256 newPeriodLimit) private {
        tokenLimit[token] = newLimit;
        tokenPeriodLimit[token] = newPeriodLimit;
        emit TokenLimitsSet(token, newLimit, newPeriodLimit);
    }

    // ---- Spending caps: an exact sliding window over the last `_window()` seconds ----

    function _window() private view returns (uint256) {
        return periodDuration == 0 ? 1 days : periodDuration;
    }

    function _wait() private view returns (uint256) {
        return rotationDelay == 0 ? 1 days : rotationDelay;
    }

    function _spend(Window storage w, uint256 cap, uint256 value, uint256 duration) private {
        if (cap == 0 || value == 0) return;
        uint256 first = w.head;
        while (first < w.tail && w.spends[first].time + duration <= block.timestamp) {
            w.total -= w.spends[first].amount;
            delete w.spends[first];
            first++;
        }
        w.head = first;
        if (value > type(uint192).max || w.total + value > cap) revert OverPeriodLimit();
        if (w.tail - first >= MAX_LIVE_SPENDS) revert TooManyPayments();
        w.spends[w.tail++] = Spend(uint64(block.timestamp), uint192(value));
        w.total += value;
    }

    function _spent(Window storage w, uint256 duration) private view returns (uint256 total) {
        total = w.total;
        for (uint256 i = w.head; i < w.tail && w.spends[i].time + duration <= block.timestamp; i++) {
            total -= w.spends[i].amount;
        }
    }

    /// @notice BNB sent during the last `periodDuration` seconds.
    function periodSpent() public view returns (uint256) {
        return _spent(nativeWindow, _window());
    }

    /// @notice Amount of a token sent during the window.
    function tokenPeriodSpent(address token) external view returns (uint256) {
        return _spent(tokenWindows[token], _window());
    }

    /// @notice When the oldest BNB payment still counted was sent; zero if none is.
    function periodStart() external view returns (uint256) {
        uint256 duration = _window();
        for (uint256 i = nativeWindow.head; i < nativeWindow.tail; i++) {
            if (nativeWindow.spends[i].time + duration > block.timestamp) return nativeWindow.spends[i].time;
        }
        return 0;
    }

    // ---- Guardian recovery ----

    function rotationDigest(bytes32 newKeyHash, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(ROTATE_DOMAIN, block.chainid, address(this), guardianNonce, newKeyHash, deadline));
    }

    function cancelDigest(uint256 deadline) public view returns (bytes32) {
        return keccak256(
            abi.encode(CANCEL_DOMAIN, block.chainid, address(this), guardianNonce, pendingKeyHash, deadline)
        );
    }

    /// @notice The guardian asks for a new owner key. Nothing changes until `executeRotate`.
    function requestRotate(bytes calldata guardianKey, bytes calldata signature, bytes32 newKeyHash, uint256 deadline)
        external
        nonReentrant
    {
        _notExpired(deadline);
        if (guardianKeyHash == bytes32(0)) revert NoGuardian();
        if (keccak256(guardianKey) != guardianKeyHash) revert WrongKey();
        if (newKeyHash == bytes32(0) || newKeyHash == publicKeyHash || newKeyHash == guardianKeyHash) {
            revert BadPolicy();
        }
        _verify(guardianKey, rotationDigest(newKeyHash, deadline), signature);
        guardianNonce++;
        pendingKeyHash = newKeyHash;
        pendingKeyReadyAt = block.timestamp + rotationDelay;
        emit RotationRequested(newKeyHash, pendingKeyReadyAt);
    }

    /// @notice The owner refuses a requested rotation, at any time before it is executed.
    function cancelRotate(bytes calldata publicKey, bytes calldata signature, uint256 deadline) external nonReentrant {
        _notExpired(deadline);
        if (pendingKeyHash == bytes32(0)) revert NothingPending();
        _requireOwner(publicKey);
        _verify(publicKey, cancelDigest(deadline), signature);
        _clearRotation();
    }

    /// @notice Anyone may complete a rotation once the delay has passed without a cancellation.
    function executeRotate() external nonReentrant {
        bytes32 next = pendingKeyHash;
        if (next == bytes32(0)) revert NothingPending();
        if (block.timestamp < pendingKeyReadyAt) revert TooEarly();
        _replaceKey(next);
    }

    function _replaceKey(bytes32 next) private {
        publicKeyHash = next;
        delete pendingKeyHash;
        delete pendingKeyReadyAt;
        delete pendingLimitsReadyAt; // queued by the old key
        keyEpoch++; // and so were any token limits, and its agents
        guardianNonce++;
        nonce++; // signatures from the old key are dead
        emit KeyRotated(next);
    }

    function _clearRotation() private {
        bytes32 dropped = pendingKeyHash;
        if (dropped == bytes32(0)) return;
        delete pendingKeyHash;
        delete pendingKeyReadyAt;
        guardianNonce++;
        emit RotationCancelled(dropped);
    }

    // ---- Policy: only through a post-quantum signed `execute` targeting this contract ----

    modifier onlySelf() {
        _onlySelf();
        _;
    }

    function _onlySelf() private view {
        if (msg.sender != address(this)) revert OnlySelf();
    }

    /// @notice Removing a recipient, or cancelling a queued one, applies at once. Adding one waits for the
    ///         delay, so a thief cannot list a new address and pay it in one step.
    function setRecipient(address recipient, bool isAllowed) external onlySelf {
        if (!isAllowed) {
            delete queuedRecipients[recipient];
            allowed[recipient] = false;
            emit RecipientSet(recipient, false);
        } else if (!allowed[recipient]) {
            uint256 readyAt = block.timestamp + _wait();
            queuedRecipients[recipient] = QueuedRecipient(uint64(readyAt), keyEpoch);
            emit RecipientQueued(recipient, readyAt);
        }
    }

    /// @notice Anyone may complete an addition once the delay has passed.
    function applyRecipient(address recipient) external {
        uint256 readyAt = pendingRecipient(recipient);
        if (readyAt == 0) revert NothingPending();
        if (block.timestamp < readyAt) revert TooEarly();
        delete queuedRecipients[recipient];
        allowed[recipient] = true;
        emit RecipientSet(recipient, true);
    }

    /// @notice When a queued recipient can be applied; zero if none. A change of owner key drops it.
    function pendingRecipient(address recipient) public view returns (uint256) {
        QueuedRecipient storage q = queuedRecipients[recipient];
        return q.epoch == keyEpoch ? q.readyAt : 0;
    }

    /// @notice Tightening applies at once. Loosening waits for the delay, so a thief cannot lift the caps
    ///         and empty the account in one step.
    function setLimits(uint256 newLimit, uint256 newPeriodLimit) external onlySelf {
        bool loosens = newLimit > limit || (periodLimit != 0 && (newPeriodLimit == 0 || newPeriodLimit > periodLimit));
        if (newPeriodLimit != 0 && periodDuration == 0) revert BadPolicy();
        if (loosens) {
            pendingLimit = newLimit;
            pendingPeriodLimit = newPeriodLimit;
            pendingLimitsReadyAt = block.timestamp + _wait();
            emit LimitsQueued(newLimit, newPeriodLimit, pendingLimitsReadyAt);
        } else {
            limit = newLimit;
            periodLimit = newPeriodLimit;
            delete pendingLimitsReadyAt;
            emit LimitsSet(newLimit, newPeriodLimit);
        }
    }

    function applyLimits() external {
        if (pendingLimitsReadyAt == 0) revert NothingPending();
        if (block.timestamp < pendingLimitsReadyAt) revert TooEarly();
        limit = pendingLimit;
        periodLimit = pendingPeriodLimit;
        delete pendingLimitsReadyAt;
        emit LimitsSet(limit, periodLimit);
    }

    function rotateKey(bytes32 newPublicKeyHash) external onlySelf {
        if (newPublicKeyHash == bytes32(0) || newPublicKeyHash == guardianKeyHash) revert BadPolicy();
        _clearRotation();
        delete pendingLimitsReadyAt; // a raise queued by the old key
        keyEpoch++; // agents and queued token limits end with the old key
        publicKeyHash = newPublicKeyHash;
        emit KeyRotated(newPublicKeyHash);
    }

    /// @notice Removing a guardian takes effect at once. It gives a thief nothing: the owner key can already
    ///         cancel every recovery.
    function removeGuardian() external onlySelf {
        _clearRotation();
        delete guardianKeyHash;
        emit GuardianRemoved();
    }

    function _verify(bytes calldata publicKey, bytes32 digest, bytes calldata signature) private view {
        (bool ok, bytes memory result) = MLDSA65VERIFY.staticcall(abi.encodePacked(publicKey, digest, signature));
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadSignature();
    }
}

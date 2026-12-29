// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title PQAgentPassport (PQPASS): soulbound, 100% on-chain dynamic SVG identity of a Post-Quantum AI agent
/// @notice Each passport binds 1-to-1 to a (PQ Safe vault, agent ML-DSA-65 key hash) pair. Its image and metadata are
///         drawn on chain from the vault's live circuit-breaker state, so strikes and freezes show up with no NFT
///         transaction. Passports cannot be transferred: an agent's clean record cannot be sold or spoofed.
/// @dev UNAUDITED and not deployed. Mint fees go to the PQABuybackSplitter under the "PQ_NFT" source tag.
///      PQAgentAccount v6 has no `owner()` address (its owner is an ML-DSA-65 key) and cannot send calldata to other
///      contracts, so a vault cannot call this contract itself. Minting is therefore done by the passport owner or an
///      owner-approved minter after checking the vault off chain; `msg.sender == vault` and a vault `owner()`
///      (for vaults that expose one) are also accepted.
contract PQAgentPassport {
    string public constant name = "PQ Agent Passport";
    string public constant symbol = "PQPASS";
    uint256 public constant MAX_MINT_FEE = 0.25 ether;
    uint256 public constant MAX_LABEL_BYTES = 32;
    bytes32 public constant SOURCE_PQ_NFT = "PQ_NFT";

    struct Passport {
        address vault;
        bytes32 agentKeyHash;
        uint64 mintedAt;
        string label;
    }

    address public owner;
    address public pendingOwner;
    bool public paused;
    uint256 public mintFee;
    address public feeSplitter;
    address public feeRecipient;
    uint256 public totalMinted;
    uint256 public totalBurned;
    uint256 private _entered;

    mapping(uint256 => Passport) private _passports;
    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(address => mapping(bytes32 => uint256)) public passportOf;
    mapping(address => bool) public approvedMinters;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event PassportMinted(uint256 indexed tokenId, address indexed vault, bytes32 indexed agentKeyHash, address to, string label, uint256 fee);
    event PassportBurned(uint256 indexed tokenId, address indexed vault, bytes32 indexed agentKeyHash);
    event MintFeeRouted(uint256 indexed tokenId, address indexed to, uint256 amount, bool viaSplitter);
    event MintFeeSet(uint256 mintFee);
    event FeeSplitterSet(address feeSplitter, address feeRecipient);
    event MinterSet(address indexed minter, bool approved);
    event Paused(address account);
    event Unpaused(address account);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferCanceled(address indexed pendingOwner);

    error NotOwner();
    error NotPendingOwner();
    error ZeroAddress();
    error PausedError();
    error Reentrancy();
    error FeeTooHigh();
    error InsufficientFee();
    error NotAContract();
    error ZeroKeyHash();
    error BadLabel();
    error UnknownAgent();
    error NotAuthorized();
    error PassportExists();
    error NonexistentToken();
    error SoulboundTransferBlocked();
    error FeeRouteFailed();
    error RefundFailed();
    error NoPendingTransfer();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_entered != 0) revert Reentrancy();
        _entered = 1;
        _;
        _entered = 0;
    }

    constructor(uint256 mintFee_, address feeSplitter_, address feeRecipient_) {
        if (mintFee_ > MAX_MINT_FEE) revert FeeTooHigh();
        if (feeSplitter_ != address(0) && feeSplitter_.code.length == 0) revert NotAContract();
        owner = msg.sender;
        mintFee = mintFee_;
        feeSplitter = feeSplitter_;
        feeRecipient = feeRecipient_;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    // ---- Mint ----

    /// @notice Mints the passport of `agentKeyHash` on `vault` to the caller. Pays `mintFee`; anything above it is refunded.
    function mintPassport(address vault, bytes32 agentKeyHash, string calldata agentLabel)
        external
        payable
        nonReentrant
        returns (uint256 tokenId)
    {
        if (paused) revert PausedError();
        if (vault.code.length == 0) revert NotAContract();
        if (agentKeyHash == bytes32(0)) revert ZeroKeyHash();
        _checkLabel(agentLabel);
        if (!_authorized(vault)) revert NotAuthorized();
        if (!_knownAgent(vault, agentKeyHash)) revert UnknownAgent();
        if (passportOf[vault][agentKeyHash] != 0) revert PassportExists();
        uint256 fee = mintFee;
        if (msg.value < fee) revert InsufficientFee();

        tokenId = ++totalMinted;
        _passports[tokenId] = Passport(vault, agentKeyHash, uint64(block.timestamp), agentLabel);
        passportOf[vault][agentKeyHash] = tokenId;
        _owners[tokenId] = msg.sender;
        unchecked {
            _balances[msg.sender] += 1;
        }
        emit Transfer(address(0), msg.sender, tokenId);
        emit PassportMinted(tokenId, vault, agentKeyHash, msg.sender, agentLabel, fee);

        if (fee != 0) _routeFee(tokenId, fee);
        if (msg.value > fee) {
            (bool ok,) = msg.sender.call{value: msg.value - fee}("");
            if (!ok) revert RefundFailed();
        }
    }

    function _routeFee(uint256 tokenId, uint256 fee) private {
        address splitter = feeSplitter;
        if (splitter != address(0)) {
            (bool ok,) = splitter.call{value: fee}(abi.encodeWithSignature("depositRevenue(bytes32)", SOURCE_PQ_NFT));
            if (ok) {
                emit MintFeeRouted(tokenId, splitter, fee, true);
                return;
            }
        }
        address recipient = feeRecipient;
        if (recipient == address(0)) revert FeeRouteFailed();
        (bool sent,) = recipient.call{value: fee}("");
        if (!sent) revert FeeRouteFailed();
        emit MintFeeRouted(tokenId, recipient, fee, false);
    }

    function _authorized(address vault) private view returns (bool) {
        if (msg.sender == vault || msg.sender == owner || approvedMinters[msg.sender]) return true;
        (bool ok, bytes memory ret) = vault.staticcall(abi.encodeWithSignature("owner()"));
        return ok && ret.length >= 32 && abi.decode(ret, (address)) == msg.sender;
    }

    /// @dev The vault's own owner key, or a session agent the vault knows (active or revoked: a revoked agent keeps its record).
    function _knownAgent(address vault, bytes32 agentKeyHash) private view returns (bool) {
        (bool ok, bytes memory ret) = vault.staticcall(abi.encodeWithSignature("publicKeyHash()"));
        if (ok && ret.length >= 32 && abi.decode(ret, (bytes32)) == agentKeyHash) return true;
        (ok, ret) = vault.staticcall(abi.encodeWithSignature("agentSession(bytes32)", agentKeyHash));
        return ok && ret.length >= 192 && abi.decode(ret, (uint256)) != 0;
    }

    function _checkLabel(string calldata label) private pure {
        bytes calldata b = bytes(label);
        if (b.length == 0 || b.length > MAX_LABEL_BYTES) revert BadLabel();
        for (uint256 i = 0; i < b.length; i++) {
            uint8 c = uint8(b[i]);
            bool safe = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c == 0x2d
                || c == 0x5f || c == 0x2e || c == 0x20;
            if (!safe) revert BadLabel();
        }
    }

    /// @notice Burns a passport. The holder, the vault, the vault's `owner()` (if it has one) or the passport owner may burn.
    ///         The (vault, agent) pair is freed, so it can be issued again later.
    function burn(uint256 tokenId) external {
        Passport storage p = _passports[tokenId];
        address holder = _owners[tokenId];
        if (holder == address(0)) revert NonexistentToken();
        address vault = p.vault;
        if (msg.sender != holder && msg.sender != vault && msg.sender != owner) {
            (bool ok, bytes memory ret) = vault.staticcall(abi.encodeWithSignature("owner()"));
            if (!(ok && ret.length >= 32 && abi.decode(ret, (address)) == msg.sender)) revert NotAuthorized();
        }
        bytes32 keyHash = p.agentKeyHash;
        delete passportOf[vault][keyHash];
        delete _owners[tokenId];
        delete _passports[tokenId];
        unchecked {
            _balances[holder] -= 1;
            totalBurned += 1;
        }
        emit Transfer(holder, address(0), tokenId);
        emit PassportBurned(tokenId, vault, keyHash);
    }

    // ---- ERC-721 (soulbound) ----

    function balanceOf(address holder) external view returns (uint256) {
        if (holder == address(0)) revert ZeroAddress();
        return _balances[holder];
    }

    function ownerOf(uint256 tokenId) public view returns (address holder) {
        holder = _owners[tokenId];
        if (holder == address(0)) revert NonexistentToken();
    }

    function approve(address, uint256) external pure {
        revert SoulboundTransferBlocked();
    }

    function setApprovalForAll(address, bool) external pure {
        revert SoulboundTransferBlocked();
    }

    function getApproved(uint256 tokenId) external view returns (address) {
        ownerOf(tokenId);
        return address(0);
    }

    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    function transferFrom(address, address, uint256) external pure {
        revert SoulboundTransferBlocked();
    }

    function safeTransferFrom(address, address, uint256) external pure {
        revert SoulboundTransferBlocked();
    }

    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert SoulboundTransferBlocked();
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == 0x80ac58cd || interfaceId == 0x5b5e139f;
    }

    function passportInfo(uint256 tokenId)
        external
        view
        returns (address vault, bytes32 agentKeyHash, string memory label, uint64 mintedAt)
    {
        ownerOf(tokenId);
        Passport storage p = _passports[tokenId];
        return (p.vault, p.agentKeyHash, p.label, p.mintedAt);
    }

    // ---- Live state ----

    struct Live {
        bool frozen;
        bool active;
        uint256 strikes;
        uint256 maxStrikes;
    }

    function liveState(uint256 tokenId) public view returns (bool frozen, bool active, uint256 strikes, uint256 maxStrikes) {
        ownerOf(tokenId);
        Live memory s = _live(_passports[tokenId]);
        return (s.frozen, s.active, s.strikes, s.maxStrikes);
    }

    function _live(Passport storage p) private view returns (Live memory s) {
        address vault = p.vault;
        s.frozen = _word(vault, abi.encodeWithSignature("vaultFrozen()")) != 0;
        s.strikes = _word(vault, abi.encodeWithSignature("strikeCount()"));
        s.maxStrikes = _word(vault, abi.encodeWithSignature("maxStrikes()"));
        (bool ok, bytes memory ret) = vault.staticcall(abi.encodeWithSignature("agentSession(bytes32)", p.agentKeyHash));
        if (ok && ret.length >= 192) {
            s.active = abi.decode(ret, (uint256)) != 0;
            if (ret.length >= 224) {
                uint256 expiresAt = abi.decode(_slice(ret, 3), (uint256));
                if (expiresAt != 0 && block.timestamp > expiresAt) s.active = false;
            }
        } else {
            // The vault's own owner key is always its active identity.
            (ok, ret) = vault.staticcall(abi.encodeWithSignature("publicKeyHash()"));
            s.active = ok && ret.length >= 32 && abi.decode(ret, (bytes32)) == p.agentKeyHash;
        }
    }

    function _word(address target, bytes memory data) private view returns (uint256) {
        (bool ok, bytes memory ret) = target.staticcall(data);
        if (!ok || ret.length < 32) return 0;
        return abi.decode(ret, (uint256));
    }

    function _slice(bytes memory ret, uint256 index) private pure returns (bytes memory out) {
        out = new bytes(32);
        for (uint256 i = 0; i < 32; i++) out[i] = ret[index * 32 + i];
    }

    function _status(Live memory s) private pure returns (string memory) {
        if (s.frozen) return "CIRCUIT BREAKER FROZEN";
        if (!s.active) return "AGENT REVOKED";
        if (s.strikes != 0) return "ACTIVE \xc2\xb7 WARNING";
        return "ACTIVE \xc2\xb7 CLEAN";
    }

    function _accent(Live memory s) private pure returns (string memory) {
        if (s.frozen) return "#CC3419";
        if (!s.active || s.strikes != 0) return "#C87A19";
        return "#0D6361";
    }

    // ---- Metadata: 100% on chain ----

    function tokenURI(uint256 tokenId) external view returns (string memory) {
        ownerOf(tokenId);
        Passport storage p = _passports[tokenId];
        Live memory s = _live(p);
        string memory head = string.concat(
            '{"name":"PQ Agent Passport #', _pad4(tokenId),
            '","description":"Soulbound, 100% on-chain dynamic SVG identity of a Post-Quantum AI agent on BNB Chain. Drawn live from its PQ Safe vault: circuit breaker, strikes and key status.","image":"data:image/svg+xml;base64,'
        );
        string memory image = _b64(bytes(_svg(tokenId, p, s)));
        string memory tail = _attributes(p, s);
        string memory json = string.concat(head, image, tail);
        return string.concat("data:application/json;base64,", _b64(bytes(json)));
    }

    function _attributes(Passport storage p, Live memory s) private view returns (string memory) {
        string memory a = string.concat(
            '","attributes":[{"trait_type":"Standard","value":"BEP-736 0x71"},{"trait_type":"Status","value":"', _status(s),
            '"},{"trait_type":"Vault Frozen","value":"', s.frozen ? "true" : "false"
        );
        string memory b = string.concat(
            '"},{"trait_type":"Agent Active","value":"', s.active ? "true" : "false",
            '"},{"trait_type":"Strikes","value":', _u(s.strikes), '},{"trait_type":"Max Strikes","value":', _u(s.maxStrikes)
        );
        string memory c = string.concat(
            '},{"trait_type":"Vault","value":"', _hex(abi.encodePacked(p.vault)),
            '"},{"trait_type":"Key Hash","value":"', _hex(abi.encodePacked(p.agentKeyHash)),
            '"},{"trait_type":"Agent Label","value":"', p.label, '"}]}'
        );
        return string.concat(a, b, c);
    }

    function svgOf(uint256 tokenId) external view returns (string memory) {
        ownerOf(tokenId);
        return _svg(tokenId, _passports[tokenId], _live(_passports[tokenId]));
    }

    function _svg(uint256 tokenId, Passport storage p, Live memory s) private view returns (string memory) {
        return string.concat(_svgHead(tokenId, p, s), _svgBody(p, s), _svgFoot(s));
    }

    function _svgHead(uint256 tokenId, Passport storage p, Live memory s) private view returns (string memory) {
        string memory accent = _accent(s);
        string memory frame = string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 360" width="600" height="360" font-family="ui-monospace,Menlo,Consolas,monospace">',
            '<rect width="600" height="360" fill="#320C1A"/><rect x="12" y="12" width="576" height="336" fill="none" stroke="#F4AEBE" stroke-width="2"/>',
            '<rect x="20" y="20" width="560" height="320" fill="none" stroke="#F4AEBE" stroke-opacity=".35"/>'
        );
        string memory emblem = string.concat(
            '<g fill="#F4AEBE"><rect x="36" y="34" width="10" height="10"/><rect x="50" y="34" width="10" height="10"/><rect x="64" y="34" width="10" height="10"/>',
            '<rect x="36" y="48" width="10" height="10"/><rect x="64" y="48" width="10" height="10"/><rect x="36" y="62" width="10" height="10"/>',
            '<rect x="50" y="62" width="10" height="10"/><rect x="64" y="62" width="10" height="10"/></g><rect x="50" y="48" width="10" height="10" fill="',
            accent, '"/>'
        );
        string memory title = string.concat(
            '<text x="88" y="50" fill="#FAF0F2" font-size="20" font-weight="700" letter-spacing="2">PQ AGENT PASSPORT</text>',
            '<text x="88" y="68" fill="#F4AEBE" font-size="11" letter-spacing="1">POST-QUANTUM AGENTS \xc2\xb7 BNB CHAIN</text>',
            '<text x="564" y="52" fill="#FAF0F2" font-size="22" font-weight="700" text-anchor="end">#', _pad4(tokenId), '</text>',
            '<line x1="36" y1="86" x2="564" y2="86" stroke="#F4AEBE" stroke-opacity=".6"/>',
            '<text x="36" y="124" fill="#FAF0F2" font-size="30" font-weight="700">', p.label, '</text>',
            '<text x="36" y="150" fill="#F4AEBE" font-size="13" letter-spacing="1">BEP-736 0x71 ML-DSA-65 \xc2\xb7 SOULBOUND</text>'
        );
        return string.concat(frame, emblem, title);
    }

    function _svgBody(Passport storage p, Live memory s) private view returns (string memory) {
        string memory ids = string.concat(
            '<text x="36" y="190" fill="#F4AEBE" font-size="11" letter-spacing="1">VAULT</text><text x="120" y="190" fill="#FAF0F2" font-size="15">',
            _short(abi.encodePacked(p.vault)),
            '</text><text x="36" y="216" fill="#F4AEBE" font-size="11" letter-spacing="1">KEY HASH</text><text x="120" y="216" fill="#FAF0F2" font-size="15">0x71 \xc2\xb7 ',
            _short(abi.encodePacked(p.agentKeyHash)), '</text>'
        );
        string memory strikes = string.concat(
            '<text x="36" y="242" fill="#F4AEBE" font-size="11" letter-spacing="1">STRIKES</text><text x="120" y="242" fill="#FAF0F2" font-size="15">STRIKES: ',
            _u(s.strikes), ' / ', _u(s.maxStrikes), '</text><text x="300" y="242" fill="#F4AEBE" font-size="13">',
            s.active ? "KEY ACTIVE" : "KEY REVOKED", '</text>'
        );
        return string.concat(ids, strikes);
    }

    function _svgFoot(Live memory s) private pure returns (string memory) {
        string memory pill = string.concat(
            '<rect x="36" y="266" width="528" height="44" fill="', _accent(s),
            '"/><text x="300" y="294" fill="#FAF0F2" font-size="18" font-weight="700" letter-spacing="2" text-anchor="middle">',
            _status(s), '</text>'
        );
        return string.concat(
            pill,
            '<text x="36" y="330" fill="#F4AEBE" font-size="10" letter-spacing="1">100% ON-CHAIN SVG \xc2\xb7 NO IPFS \xc2\xb7 LIVE VAULT STATE</text>',
            '<text x="564" y="330" fill="#F4AEBE" font-size="10" text-anchor="end">pqagents.fun</text></svg>'
        );
    }

    // ---- Formatting ----

    function _u(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 n = v;
        uint256 len;
        while (n != 0) {
            len++;
            n /= 10;
        }
        bytes memory b = new bytes(len);
        while (v != 0) {
            b[--len] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
        return string(b);
    }

    function _pad4(uint256 v) private pure returns (string memory) {
        bytes memory d = bytes(_u(v));
        if (d.length >= 4) return string(d);
        bytes memory b = new bytes(4);
        uint256 pad = 4 - d.length;
        for (uint256 i = 0; i < 4; i++) b[i] = i < pad ? bytes1("0") : d[i - pad];
        return string(b);
    }

    bytes16 private constant HEX = "0123456789abcdef";

    function _hex(bytes memory data) private pure returns (string memory) {
        bytes memory out = new bytes(2 + data.length * 2);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i = 0; i < data.length; i++) {
            out[2 + i * 2] = HEX[uint8(data[i]) >> 4];
            out[3 + i * 2] = HEX[uint8(data[i]) & 0x0f];
        }
        return string(out);
    }

    /// @dev 0xabcd...1234
    function _short(bytes memory data) private pure returns (string memory) {
        bytes memory full = bytes(_hex(data));
        return string.concat(_take(full, 0, 6), "...", _take(full, full.length - 4, 4));
    }

    function _take(bytes memory b, uint256 start, uint256 len) private pure returns (string memory) {
        bytes memory out = new bytes(len);
        for (uint256 i = 0; i < len; i++) out[i] = b[start + i];
        return string(out);
    }

    function _b64(bytes memory data) private pure returns (string memory) {
        if (data.length == 0) return "";
        bytes memory table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        bytes memory out = new bytes(4 * ((data.length + 2) / 3));
        uint256 o;
        uint256 i;
        for (; i + 3 <= data.length; i += 3) {
            uint256 n = (uint256(uint8(data[i])) << 16) | (uint256(uint8(data[i + 1])) << 8) | uint256(uint8(data[i + 2]));
            out[o++] = table[(n >> 18) & 63];
            out[o++] = table[(n >> 12) & 63];
            out[o++] = table[(n >> 6) & 63];
            out[o++] = table[n & 63];
        }
        uint256 rest = data.length - i;
        if (rest == 1) {
            uint256 n = uint256(uint8(data[i])) << 16;
            out[o++] = table[(n >> 18) & 63];
            out[o++] = table[(n >> 12) & 63];
            out[o++] = "=";
            out[o] = "=";
        } else if (rest == 2) {
            uint256 n = (uint256(uint8(data[i])) << 16) | (uint256(uint8(data[i + 1])) << 8);
            out[o++] = table[(n >> 18) & 63];
            out[o++] = table[(n >> 12) & 63];
            out[o++] = table[(n >> 6) & 63];
            out[o] = "=";
        }
        return string(out);
    }

    // ---- Owner ----

    function setMintFee(uint256 newFee) external onlyOwner {
        if (newFee > MAX_MINT_FEE) revert FeeTooHigh();
        mintFee = newFee;
        emit MintFeeSet(newFee);
    }

    /// @notice `splitter` must be a contract (or zero to send fees to `recipient`). `recipient` is the fallback.
    function setFeeSplitter(address splitter, address recipient) external onlyOwner {
        if (splitter != address(0) && splitter.code.length == 0) revert NotAContract();
        feeSplitter = splitter;
        feeRecipient = recipient;
        emit FeeSplitterSet(splitter, recipient);
    }

    function setMinter(address minter, bool approved) external onlyOwner {
        if (minter == address(0)) revert ZeroAddress();
        approvedMinters[minter] = approved;
        emit MinterSet(minter, approved);
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0) || newOwner == owner) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address previous = owner;
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnershipTransferred(previous, msg.sender);
    }

    function cancelOwnershipTransfer() external onlyOwner {
        address pending = pendingOwner;
        if (pending == address(0)) revert NoPendingTransfer();
        pendingOwner = address(0);
        emit OwnershipTransferCanceled(pending);
    }
}

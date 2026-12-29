// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title PQVaultNFT (PQVAULT): 0x72 SLH-DSA cold-locked ERC-721 and the Genesis 30 Post-Quantum collection
/// @notice 30 Genesis editions (#0001..#0030) with 100% on-chain deterministic Swiss-lattice SVG art (zero IPFS).
///         A holder can cold-lock an edition behind an SLH-DSA-SHA2-128s (BEP-736 0x72) key. While locked, every
///         standard ERC-721 path (transferFrom, both safeTransferFrom overloads, approve, approved operators) reverts,
///         so a drained ECDSA wallet or a malicious approval cannot move it. Only a fresh 0x72 signature over a
///         domain-separated digest (chain, contract, token, owner, recipient, nonce, deadline) moves or unlocks it.
/// @dev UNAUDITED and not deployed. The 0x72 key convention is the one of PQAgentAccount v6: the stored key is the
///      32-byte SLH-DSA-SHA2-128s public key itself, and the precompile input is abi.encodePacked(publicKey, digest, signature).
///      Mint fees go to the PQABuybackSplitter under the "PQ_NFT" source tag.
contract PQVaultNFT {
    string public constant name = "PQ Vault Genesis";
    string public constant symbol = "PQVAULT";
    uint256 public constant MAX_SUPPLY = 30;
    uint256 public constant MAX_MINT_FEE = 0.25 ether;
    bytes32 public constant SOURCE_PQ_NFT = "PQ_NFT";
    address private constant SLHDSA128SVERIFY = address(0x72);
    uint256 private constant SLH_PUBLIC_KEY_BYTES = 32;
    uint256 private constant SLH_SIGNATURE_BYTES = 7856;

    bytes32 public immutable genesisProvenanceHash;

    address public owner;
    address public pendingOwner;
    bool public paused;
    bool public publicMintOpen;
    uint256 public mintFee;
    address public feeSplitter;
    address public feeRecipient;
    uint256 public totalSupply;
    uint256 private _entered;

    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(uint256 => address) private _tokenApprovals;
    mapping(address => mapping(address => bool)) private _operatorApprovals;

    /// The 32-byte SLH-DSA-SHA2-128s public key an edition is cold-locked to; zero means unlocked.
    mapping(uint256 => bytes32) public slhDsaKeyHash;
    /// Optional PQAgentAccount v6 vault bound to an edition; while it is frozen the edition cannot move.
    mapping(uint256 => address) public boundVault;
    /// Strictly increases with every 0x72 action on the edition, so a signature works once.
    mapping(uint256 => uint256) public tokenNonce;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);
    event GenesisAirdropped(address indexed to, uint256 indexed tokenId);
    event GenesisMinted(uint256 indexed tokenId, address indexed to, uint256 fee);
    event MintFeeRouted(uint256 indexed tokenId, address indexed to, uint256 amount, bool viaSplitter);
    event ColdLocked(uint256 indexed tokenId, bytes32 indexed slhKey);
    event VaultBound(uint256 indexed tokenId, address indexed vault);
    event ColdTransferExecuted(uint256 indexed tokenId, address indexed from, address indexed to, uint256 nonce);
    event ColdLockReleased(uint256 indexed tokenId, address indexed holder, uint256 nonce);
    event MintFeeSet(uint256 mintFee);
    event FeeSplitterSet(address feeSplitter, address feeRecipient);
    event PublicMintSet(bool open);
    event Paused(address account);
    event Unpaused(address account);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferCanceled(address indexed pendingOwner);

    error NotOwner();
    error NotPendingOwner();
    error NoPendingTransfer();
    error ZeroAddress();
    error PausedError();
    error Reentrancy();
    error FeeTooHigh();
    error InsufficientFee();
    error NotAContract();
    error FeeRouteFailed();
    error RefundFailed();
    error EmptyBatch();
    error MaxSupplyReached();
    error PublicMintClosed();
    error NonexistentToken();
    error NotAuthorized();
    error WrongFrom();
    error UnsafeRecipient();
    error ZeroKey();
    error NotColdLocked();
    error AlreadyColdLocked();
    error ColdLockedTransferBlocked();
    error VaultIsFrozen();
    error Expired();
    error WrongKey();
    error BadSignature();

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

    constructor(
        uint256 mintFee_,
        address feeSplitter_,
        address feeRecipient_,
        bytes32 genesisProvenanceHash_
    ) {
        if (mintFee_ > MAX_MINT_FEE) revert FeeTooHigh();
        if (feeSplitter_ != address(0) && feeSplitter_.code.length == 0) revert NotAContract();
        owner = msg.sender;
        mintFee = mintFee_;
        feeSplitter = feeSplitter_;
        feeRecipient = feeRecipient_;
        genesisProvenanceHash = genesisProvenanceHash_;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    // ---- Genesis minting ----

    /// @notice Batch-mints Genesis editions to up to 30 holder addresses.
    function airdropGenesis(address[] calldata recipients) external onlyOwner nonReentrant {
        if (paused) revert PausedError();
        uint256 count = recipients.length;
        if (count == 0) revert EmptyBatch();
        uint256 supply = totalSupply;
        if (supply + count > MAX_SUPPLY) revert MaxSupplyReached();
        for (uint256 i = 0; i < count; i++) {
            address to = recipients[i];
            if (to == address(0)) revert ZeroAddress();
            uint256 tokenId = ++supply;
            _owners[tokenId] = to;
            unchecked {
                _balances[to] += 1;
            }
            emit Transfer(address(0), to, tokenId);
            emit GenesisAirdropped(to, tokenId);
        }
        totalSupply = supply;
    }

    /// @notice Mints one remaining Genesis edition to the caller while the public mint is open. Pays mintFee; excess is refunded.
    function mintGenesis() external payable nonReentrant returns (uint256 tokenId) {
        if (paused) revert PausedError();
        if (!publicMintOpen) revert PublicMintClosed();
        uint256 supply = totalSupply;
        if (supply >= MAX_SUPPLY) revert MaxSupplyReached();
        uint256 fee = mintFee;
        if (msg.value < fee) revert InsufficientFee();
        tokenId = supply + 1;
        totalSupply = tokenId;
        _owners[tokenId] = msg.sender;
        unchecked {
            _balances[msg.sender] += 1;
        }
        emit Transfer(address(0), msg.sender, tokenId);
        emit GenesisMinted(tokenId, msg.sender, fee);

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

    // ---- ERC-721 ----

    function balanceOf(address holder) external view returns (uint256) {
        if (holder == address(0)) revert ZeroAddress();
        return _balances[holder];
    }

    function ownerOf(uint256 tokenId) public view returns (address holder) {
        holder = _owners[tokenId];
        if (holder == address(0)) revert NonexistentToken();
    }

    function approve(address to, uint256 tokenId) external {
        address holder = ownerOf(tokenId);
        if (msg.sender != holder && !_operatorApprovals[holder][msg.sender]) revert NotAuthorized();
        if (slhDsaKeyHash[tokenId] != bytes32(0)) revert ColdLockedTransferBlocked();
        _tokenApprovals[tokenId] = to;
        emit Approval(holder, to, tokenId);
    }

    function getApproved(uint256 tokenId) external view returns (address) {
        ownerOf(tokenId);
        return _tokenApprovals[tokenId];
    }

    function setApprovalForAll(address operator, bool approved) external {
        if (operator == msg.sender) revert NotAuthorized();
        _operatorApprovals[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    function isApprovedForAll(address holder, address operator) external view returns (bool) {
        return _operatorApprovals[holder][operator];
    }

    function transferFrom(address from, address to, uint256 tokenId) public {
        _standardTransfer(from, to, tokenId);
    }

    function safeTransferFrom(address from, address to, uint256 tokenId) external {
        safeTransferFrom(from, to, tokenId, "");
    }

    function safeTransferFrom(address from, address to, uint256 tokenId, bytes memory data) public {
        _standardTransfer(from, to, tokenId);
        _checkReceiver(from, to, tokenId, data);
    }

    function _standardTransfer(address from, address to, uint256 tokenId) private {
        address holder = ownerOf(tokenId);
        if (holder != from) revert WrongFrom();
        if (
            msg.sender != holder && msg.sender != _tokenApprovals[tokenId]
                && !_operatorApprovals[holder][msg.sender]
        ) revert NotAuthorized();
        if (slhDsaKeyHash[tokenId] != bytes32(0)) revert ColdLockedTransferBlocked();
        _requireNotFrozen(tokenId);
        _move(holder, to, tokenId);
    }

    function _move(address from, address to, uint256 tokenId) private {
        if (to == address(0)) revert ZeroAddress();
        delete _tokenApprovals[tokenId];
        unchecked {
            _balances[from] -= 1;
            _balances[to] += 1;
        }
        _owners[tokenId] = to;
        emit Transfer(from, to, tokenId);
    }

    function _checkReceiver(address from, address to, uint256 tokenId, bytes memory data) private {
        if (to.code.length == 0) return;
        (bool ok, bytes memory ret) = to.call(abi.encodeWithSelector(0x150b7a02, msg.sender, from, tokenId, data));
        if (!ok || ret.length < 32 || bytes4(ret) != 0x150b7a02) revert UnsafeRecipient();
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == 0x80ac58cd || interfaceId == 0x5b5e139f;
    }

    // ---- 0x72 SLH-DSA cold lock ----

    /// @notice Cold-locks an edition behind a 32-byte SLH-DSA-SHA2-128s public key. Only while unlocked, so a thief of
    ///         the ECDSA wallet cannot swap in their own cold key. Clears any token approval.
    function lockWithSlhDsa(uint256 tokenId, bytes32 slhKeyHash) external {
        if (ownerOf(tokenId) != msg.sender) revert NotAuthorized();
        if (slhKeyHash == bytes32(0)) revert ZeroKey();
        if (slhDsaKeyHash[tokenId] != bytes32(0)) revert AlreadyColdLocked();
        slhDsaKeyHash[tokenId] = slhKeyHash;
        if (_tokenApprovals[tokenId] != address(0)) {
            delete _tokenApprovals[tokenId];
            emit Approval(msg.sender, address(0), tokenId);
        }
        emit ColdLocked(tokenId, slhKeyHash);
    }

    /// @notice Binds an edition to a PQAgentAccount v6 vault (or address(0) to unbind). The holder may do it while
    ///         unlocked; while cold-locked it needs the 0x72 key (bindVaultWithSlhDsa). A frozen binding cannot be removed.
    function bindVault(uint256 tokenId, address vault) external {
        if (ownerOf(tokenId) != msg.sender) revert NotAuthorized();
        if (slhDsaKeyHash[tokenId] != bytes32(0)) revert ColdLockedTransferBlocked();
        _bind(tokenId, vault);
    }

    function bindVaultDigest(uint256 tokenId, address vault, uint256 deadline) public view returns (bytes32) {
        return keccak256(
            abi.encode("PQVAULT_BIND", block.chainid, address(this), tokenId, ownerOf(tokenId), vault, tokenNonce[tokenId], deadline)
        );
    }

    /// @notice Binds or unbinds the vault of a cold-locked edition on its 0x72 key's signature. Anyone may relay it.
    function bindVaultWithSlhDsa(
        uint256 tokenId,
        address vault,
        uint256 deadline,
        bytes calldata slhPubKey,
        bytes calldata slhSignature
    ) external nonReentrant {
        _verifyCold(tokenId, bindVaultDigest(tokenId, vault, deadline), deadline, slhPubKey, slhSignature);
        tokenNonce[tokenId] += 1;
        _bind(tokenId, vault);
    }

    function _bind(uint256 tokenId, address vault) private {
        if (_frozen(tokenId)) revert VaultIsFrozen();
        if (vault != address(0) && vault.code.length == 0) revert NotAContract();
        boundVault[tokenId] = vault;
        emit VaultBound(tokenId, vault);
    }

    function transferDigest(uint256 tokenId, address to, uint256 deadline) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                "PQVAULT_TRANSFER", block.chainid, address(this), tokenId, ownerOf(tokenId), to, tokenNonce[tokenId], deadline
            )
        );
    }

    function unlockDigest(uint256 tokenId, uint256 deadline) public view returns (bytes32) {
        return keccak256(
            abi.encode("PQVAULT_UNLOCK", block.chainid, address(this), tokenId, ownerOf(tokenId), tokenNonce[tokenId], deadline)
        );
    }

    /// @notice Moves a cold-locked edition on its 0x72 key's signature. Clears the lock and binding for the new owner.
    function transferWithSlhDsa(
        uint256 tokenId,
        address to,
        uint256 deadline,
        bytes calldata slhPubKey,
        bytes calldata slhSignature
    ) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        _verifyCold(tokenId, transferDigest(tokenId, to, deadline), deadline, slhPubKey, slhSignature);
        _requireNotFrozen(tokenId);
        address from = _owners[tokenId];
        uint256 nonce = tokenNonce[tokenId];
        tokenNonce[tokenId] = nonce + 1;
        delete slhDsaKeyHash[tokenId];
        delete boundVault[tokenId];
        _move(from, to, tokenId);
        emit ColdTransferExecuted(tokenId, from, to, nonce);
    }

    /// @notice Releases the cold lock on the 0x72 key's signature, restoring standard transfers. The binding is kept
    ///         only while its vault is frozen, so unlocking can never bypass a freeze.
    function unlockWithSlhDsa(
        uint256 tokenId,
        uint256 deadline,
        bytes calldata slhPubKey,
        bytes calldata slhSignature
    ) external nonReentrant {
        _verifyCold(tokenId, unlockDigest(tokenId, deadline), deadline, slhPubKey, slhSignature);
        uint256 nonce = tokenNonce[tokenId];
        tokenNonce[tokenId] = nonce + 1;
        delete slhDsaKeyHash[tokenId];
        if (!_frozen(tokenId)) delete boundVault[tokenId];
        emit ColdLockReleased(tokenId, _owners[tokenId], nonce);
    }

    function _verifyCold(
        uint256 tokenId,
        bytes32 digest,
        uint256 deadline,
        bytes calldata slhPubKey,
        bytes calldata slhSignature
    ) private view {
        bytes32 key = slhDsaKeyHash[tokenId];
        if (key == bytes32(0)) revert NotColdLocked();
        if (block.timestamp > deadline) revert Expired();
        if (slhPubKey.length != SLH_PUBLIC_KEY_BYTES || bytes32(slhPubKey) != key) revert WrongKey();
        // Exact lengths, so no byte can move from one field into the next.
        if (slhSignature.length != SLH_SIGNATURE_BYTES) revert BadSignature();
        (bool ok, bytes memory result) = SLHDSA128SVERIFY.staticcall(abi.encodePacked(slhPubKey, digest, slhSignature));
        if (!ok || result.length != 32 || abi.decode(result, (uint256)) != 1) revert BadSignature();
    }

    /// @dev True only when a bound vault answers vaultFrozen() with true.
    function _frozen(uint256 tokenId) private view returns (bool) {
        address vault = boundVault[tokenId];
        if (vault == address(0)) return false;
        (bool ok, bytes memory ret) = vault.staticcall(abi.encodeWithSignature("vaultFrozen()"));
        return ok && ret.length >= 32 && abi.decode(ret, (uint256)) != 0;
    }

    function _requireNotFrozen(uint256 tokenId) private view {
        if (_frozen(tokenId)) revert VaultIsFrozen();
    }

    /// @notice Live security state of an edition, as drawn on its SVG.
    function lockState(uint256 tokenId) public view returns (bool locked, bool frozen, address vault) {
        ownerOf(tokenId);
        return (slhDsaKeyHash[tokenId] != bytes32(0), _frozen(tokenId), boundVault[tokenId]);
    }

    // ---- Metadata: 100% on chain ----

    function tierOf(uint256 tokenId) public view returns (string memory) {
        ownerOf(tokenId);
        return _tier(tokenId);
    }

    function _tier(uint256 tokenId) private pure returns (string memory) {
        if (tokenId <= 3) return "SOVEREIGN";
        if (tokenId <= 10) return "SENTINEL";
        return "GENESIS";
    }

    function artSeed(uint256 tokenId) public view returns (bytes32) {
        ownerOf(tokenId);
        return keccak256(abi.encodePacked("PQ_GENESIS_V1", tokenId, genesisProvenanceHash));
    }

    function tokenURI(uint256 tokenId) external view returns (string memory) {
        ownerOf(tokenId);
        string memory head = string.concat(
            '{"name":"PQ Vault Genesis #', _pad4(tokenId),
            '","description":"Genesis 30 Post-Quantum NFT on BNB Chain. 100% on-chain Swiss-lattice SVG art with BEP-736 provenance; transfers can be cold-locked behind a 0x72 SLH-DSA key.","image":"data:image/svg+xml;base64,'
        );
        string memory json = string.concat(head, _b64(bytes(svgOf(tokenId))), _attributes(tokenId));
        return string.concat("data:application/json;base64,", _b64(bytes(json)));
    }

    function _status(uint256 tokenId) private view returns (string memory) {
        if (_frozen(tokenId)) return "VAULT FROZEN \xc2\xb7 LOCKED";
        if (slhDsaKeyHash[tokenId] != bytes32(0)) return "0x72 SLH-DSA LOCKED \xc2\xb7 DRAINER-PROOF";
        return "STANDARD ERC-721 \xc2\xb7 UNLOCKED";
    }

    function _accent(uint256 tokenId) private view returns (string memory) {
        if (_frozen(tokenId)) return "#CC3419";
        if (slhDsaKeyHash[tokenId] != bytes32(0)) return "#0D6361";
        return "#C87A19";
    }

    function _attributes(uint256 tokenId) private view returns (string memory) {
        return string.concat(
            '","attributes":[{"trait_type":"Collection","value":"Genesis 30"},{"trait_type":"Edition","value":"#', _pad4(tokenId),
            '"},{"trait_type":"Tier","value":"', _tier(tokenId),
            '"},{"trait_type":"Lock Status","value":"', _status(tokenId),
            '"},{"trait_type":"Vault Frozen","value":"', _frozen(tokenId) ? "true" : "false",
            '"},{"trait_type":"Standard","value":"BEP-736 0x72"},{"trait_type":"Provenance","value":"',
            _hex(abi.encodePacked(genesisProvenanceHash)), '"}]}'
        );
    }

    function svgOf(uint256 tokenId) public view returns (string memory) {
        ownerOf(tokenId);
        return string.concat(_svgHead(tokenId), _lattice(tokenId), _svgFoot(tokenId));
    }

    function _svgHead(uint256 tokenId) private view returns (string memory) {
        string memory tier = _tier(tokenId);
        string memory tierColor = tokenId <= 3 ? "#E5A93C" : tokenId <= 10 ? "#0D6361" : "#F4AEBE";
        string memory tierInk = tokenId <= 10 ? "#320C1A" : "#320C1A";
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 600" width="480" height="600" font-family="ui-monospace,Menlo,Consolas,monospace">',
            '<rect width="480" height="600" fill="#320C1A"/><rect x="12" y="12" width="456" height="576" fill="none" stroke="#F4AEBE" stroke-width="2"/>',
            '<rect x="20" y="20" width="440" height="560" fill="none" stroke="#F4AEBE" stroke-opacity=".35"/>',
            '<text x="36" y="58" fill="#FAF0F2" font-size="22" font-weight="700" letter-spacing="1">PQVAULT #', _pad4(tokenId), ' / 0030</text>',
            '<rect x="330" y="36" width="114" height="30" fill="', tierColor, '"/><text x="387" y="56" fill="', tierInk,
            '" font-size="13" font-weight="700" letter-spacing="1" text-anchor="middle">', tier, '</text>',
            '<text x="36" y="80" fill="#F4AEBE" font-size="11" letter-spacing="1">GENESIS 30 \xc2\xb7 POST-QUANTUM AGENTS \xc2\xb7 BNB CHAIN</text>',
            '<rect x="60" y="96" width="360" height="360" fill="#1B0710" stroke="#F4AEBE" stroke-width="2"/>',
            '<rect x="68" y="96" width="344" height="360" fill="none" stroke="#F4AEBE" stroke-opacity=".25"/>'
        );
    }

    /// @dev 5x5 lattice, mirrored left-right. Each half-cell takes a motif and a colour from the edition seed.
    function _lattice(uint256 tokenId) private view returns (string memory) {
        bytes32 seed = keccak256(abi.encodePacked("PQ_GENESIS_V1", tokenId, genesisProvenanceHash));
        bytes memory out;
        for (uint256 row = 0; row < 5; row++) {
            for (uint256 col = 0; col < 3; col++) {
                uint256 b = uint8(seed[(row * 3 + col) % 32]);
                uint256 motif = b % 6;
                string memory color = _color((b >> 3) % 5);
                out = bytes.concat(out, bytes(_cell(col, row, motif, color)));
                if (col != 2) out = bytes.concat(out, bytes(_cell(4 - col, row, motif, color)));
            }
        }
        return string(out);
    }

    function _color(uint256 i) private pure returns (string memory) {
        if (i == 0) return "#F4AEBE";
        if (i == 1) return "#0D6361";
        if (i == 2) return "#E5A93C";
        if (i == 3) return "#CC3419";
        return "#FAF0F2";
    }

    function _cell(uint256 col, uint256 row, uint256 motif, string memory color) private pure returns (string memory) {
        uint256 x = 80 + col * 64;
        uint256 y = 116 + row * 64;
        string memory grid = string.concat(
            '<rect x="', _u(x), '" y="', _u(y), '" width="64" height="64" fill="none" stroke="#F4AEBE" stroke-opacity=".18"/>'
        );
        if (motif == 0) return grid;
        if (motif == 1) {
            return string.concat(grid, '<rect x="', _u(x + 12), '" y="', _u(y + 12), '" width="40" height="40" fill="', color, '"/>');
        }
        if (motif == 2) {
            return string.concat(grid, '<circle cx="', _u(x + 32), '" cy="', _u(y + 32), '" r="20" fill="', color, '"/>');
        }
        if (motif == 3) {
            return string.concat(
                grid, '<polygon points="', _u(x + 32), ',', _u(y + 8), ' ', _u(x + 56), ',', _u(y + 32), ' ', _u(x + 32), ',',
                _u(y + 56), ' ', _u(x + 8), ',', _u(y + 32), '" fill="', color, '"/>'
            );
        }
        if (motif == 4) {
            return string.concat(
                grid, '<circle cx="', _u(x + 32), '" cy="', _u(y + 32), '" r="20" fill="none" stroke="', color,
                '" stroke-width="6"/><circle cx="', _u(x + 32), '" cy="', _u(y + 32), '" r="6" fill="', color, '"/>'
            );
        }
        return string.concat(
            grid, '<rect x="', _u(x + 26), '" y="', _u(y + 8), '" width="12" height="48" fill="', color, '"/><rect x="', _u(x + 8),
            '" y="', _u(y + 26), '" width="48" height="12" fill="', color, '"/>'
        );
    }

    function _svgFoot(uint256 tokenId) private view returns (string memory) {
        return string.concat(
            '<rect x="36" y="476" width="408" height="44" fill="', _accent(tokenId),
            '"/><text x="240" y="504" fill="#FAF0F2" font-size="15" font-weight="700" letter-spacing="1" text-anchor="middle">',
            _status(tokenId), '</text>',
            '<text x="36" y="552" fill="#F4AEBE" font-size="11" letter-spacing="1">BEP-736 \xc2\xb7 SLH-DSA 0x72 \xc2\xb7 ',
            _short(abi.encodePacked(genesisProvenanceHash)),
            '</text><text x="444" y="552" fill="#F4AEBE" font-size="11" text-anchor="end">pqagents.fun</text>',
            '<text x="36" y="570" fill="#F4AEBE" font-size="9" letter-spacing="1">100% ON-CHAIN SVG \xc2\xb7 NO IPFS</text></svg>'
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

    function setFeeSplitter(address splitter, address recipient) external onlyOwner {
        if (splitter != address(0) && splitter.code.length == 0) revert NotAContract();
        feeSplitter = splitter;
        feeRecipient = recipient;
        emit FeeSplitterSet(splitter, recipient);
    }

    function setPublicMintOpen(bool open) external onlyOwner {
        publicMintOpen = open;
        emit PublicMintSet(open);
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

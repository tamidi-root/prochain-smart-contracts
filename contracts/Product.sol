// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC721/ERC721Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/metatx/ERC2771ContextUpgradeable.sol";
import "./IEntity.sol";
import "./IProduct.sol";
import "./IPaymentProcessor.sol";

/// @title Product
/// @notice ERC721 registry of on-chain products.
///         Each product is an NFT minted to an EntityAccount, transferable between entities.
///         tokenId = uint256(uint128(productUuid)) where productUuid is bytes16.
contract Product is
    ERC721Upgradeable,
    OwnableUpgradeable,
    UUPSUpgradeable,
    ERC2771ContextUpgradeable,
    IProduct
{
    // ─── Errors ──────────────────────────────────────────────────────────

    error NotEntityOwner();
    error ProductAlreadyRegistered();
    error TransferToNonEntity();
    error ProductNotOwnedByEntity();

    // ─── State variables (append-only for upgrade safety) ───────────────

    IEntity public entityContract;
    mapping(uint256 => string) private _metadataUris;
    mapping(uint256 => address) private _productEntity;
    IPaymentProcessor public paymentProcessor;
    /// @dev 0 = Goods (default for every existing product), 1 = Asset.
    mapping(uint256 => uint8) private _productKind;
    // ---- future state variables go below this line ----

    uint8 public constant KIND_GOODS = 0;
    uint8 public constant KIND_ASSET = 1;

    // ─── Events ─────────────────────────────────────────────────────────

    event ProductRegistered(
        address indexed entity,
        bytes16 indexed productUuid,
        string name,
        string metadataUri
    );

    event ProductMetadataUpdated(
        address indexed entity,
        bytes16 indexed productUuid,
        string name,
        string metadataUri
    );

    event ProductKindSet(
        address indexed entity,
        bytes16 indexed productUuid,
        uint8 kind
    );

    event ProductTransferred(
        address indexed fromEntity,
        address indexed toEntity,
        bytes16 indexed productUuid
    );

    // ─── Modifiers ──────────────────────────────────────────────────────

    modifier onlyEntityOwner(address entity) {
        if (entityContract.ownerOfEntity(entity) != _msgSender())
            revert NotEntityOwner();
        _;
    }

    // ─── Constructor / Initializer ──────────────────────────────────────

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(
        address trustedForwarder_
    ) ERC2771ContextUpgradeable(trustedForwarder_) {
        _disableInitializers();
    }

    function initialize(address _entityContract) public initializer {
        __ERC721_init("SupplyChainProduct", "SCP");
        __Ownable_init(_msgSender());
        __UUPSUpgradeable_init();
        entityContract = IEntity(_entityContract);
    }

    // ─── Product Registration ───────────────────────────────────────────

    /// @notice Register a product on-chain. Mints an NFT to the
    ///         entity's EntityAccount contract.
    /// @param entity The EntityAccount address that owns this product.
    /// @param productUuid The product's UUID as bytes16.
    /// @param name Product name (emitted in event for indexer).
    /// @param metadataUri IPFS URI pointing to product metadata JSON.
    function registerProduct(
        address entity,
        bytes16 productUuid,
        string calldata name,
        string calldata metadataUri
    ) external onlyEntityOwner(entity) {
        if (address(paymentProcessor) != address(0)) {
            paymentProcessor.collectPayment(
                _msgSender(),
                IPaymentProcessor.ActionType.RegisterProduct
            );
        }

        uint256 tokenId = uint256(uint128(productUuid));
        if (_ownerOf(tokenId) != address(0)) revert ProductAlreadyRegistered();

        // Use _mint (not _safeMint) — EntityAccount is a known contract
        _mint(entity, tokenId);
        _metadataUris[tokenId] = metadataUri;

        emit ProductRegistered(entity, productUuid, name, metadataUri);
    }

    /// @notice Update product metadata. Only the entity owner can call this.
    /// @param entity The EntityAccount address that owns this product.
    /// @param productUuid The product's UUID as bytes16.
    /// @param name Updated product name (emitted in event for indexer).
    /// @param metadataUri Updated IPFS URI.
    function updateProductMetadata(
        address entity,
        bytes16 productUuid,
        string calldata name,
        string calldata metadataUri
    ) external onlyEntityOwner(entity) {
        uint256 tokenId = uint256(uint128(productUuid));
        require(_ownerOf(tokenId) == entity, "Product not owned by entity");

        if (address(paymentProcessor) != address(0)) {
            paymentProcessor.collectPayment(
                _msgSender(),
                IPaymentProcessor.ActionType.UpdateProductMeta
            );
        }

        _metadataUris[tokenId] = metadataUri;

        emit ProductMetadataUpdated(entity, productUuid, name, metadataUri);
    }

    /// @notice Set a product's kind. Lots of an Asset product can only be
    ///         used in production, never consumed; they leave the chain by
    ///         burning (reason Disposed) or by being sold.
    function setProductKind(
        address entity,
        bytes16 productUuid,
        uint8 kind
    ) external onlyEntityOwner(entity) {
        uint256 tokenId = uint256(uint128(productUuid));
        if (_ownerOf(tokenId) != entity) revert ProductNotOwnedByEntity();
        _productKind[tokenId] = kind;
        emit ProductKindSet(entity, productUuid, kind);
    }

    // ─── Transfer ──────────────────────────────────────────────────────

    /// @notice Transfer a product NFT from one entity to another.
    /// @param fromEntity The current EntityAccount owner.
    /// @param toEntity The target EntityAccount (must be registered).
    /// @param productUuid The product's UUID as bytes16.
    function transferProduct(
        address fromEntity,
        address toEntity,
        bytes16 productUuid
    ) external onlyEntityOwner(fromEntity) {
        uint256 tokenId = uint256(uint128(productUuid));
        _transfer(fromEntity, toEntity, tokenId);
        emit ProductTransferred(fromEntity, toEntity, productUuid);
    }

    // ─── View functions ─────────────────────────────────────────────────

    /// @notice Check if a product UUID is registered on-chain.
    function isRegisteredProduct(
        bytes16 productUuid
    ) external view override returns (bool) {
        return _ownerOf(uint256(uint128(productUuid))) != address(0);
    }

    /// @notice Returns the EntityAccount address that owns a product token.
    function productEntity(
        uint256 tokenId
    ) external view override returns (address) {
        return _ownerOf(tokenId);
    }

    /// @notice Returns the product kind (0 = Goods, 1 = Asset).
    function productKind(
        uint256 tokenId
    ) external view override returns (uint8) {
        return _productKind[tokenId];
    }

    /// @notice ERC721 tokenURI override — returns the product's metadata URI.
    function tokenURI(
        uint256 tokenId
    ) public view override(ERC721Upgradeable, IProduct) returns (string memory) {
        _requireOwned(tokenId);
        return _metadataUris[tokenId];
    }

    // ─── Transfer validation ─────────────────────────────────────────────

    /// @dev Override _update to validate that the recipient is a registered entity.
    ///      Skips check for minting (from == address(0)) and burning (to == address(0)).
    function _update(
        address to,
        uint256 tokenId,
        address auth
    ) internal override returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0) && to != address(0)) {
            if (!entityContract.isRegisteredEntity(to))
                revert TransferToNonEntity();
        }
        return super._update(to, tokenId, auth);
    }

    // ─── ERC2771 context overrides ──────────────────────────────────────

    function _msgSender()
        internal
        view
        override(ContextUpgradeable, ERC2771ContextUpgradeable)
        returns (address)
    {
        return ERC2771ContextUpgradeable._msgSender();
    }

    function _msgData()
        internal
        view
        override(ContextUpgradeable, ERC2771ContextUpgradeable)
        returns (bytes calldata)
    {
        return ERC2771ContextUpgradeable._msgData();
    }

    function _contextSuffixLength()
        internal
        view
        override(ContextUpgradeable, ERC2771ContextUpgradeable)
        returns (uint256)
    {
        return ERC2771ContextUpgradeable._contextSuffixLength();
    }

    // ─── Admin ──────────────────────────────────────────────────────────

    /// @notice Set the payment processor contract address.
    function setPaymentProcessor(address _pp) external onlyOwner {
        paymentProcessor = IPaymentProcessor(_pp);
    }

    // ─── UUPS ───────────────────────────────────────────────────────────

    function _authorizeUpgrade(
        address newImplementation
    ) internal override onlyOwner {}
}

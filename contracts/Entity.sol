// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC721/ERC721Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/metatx/ERC2771ContextUpgradeable.sol";
import "@openzeppelin/contracts/proxy/Clones.sol";
import "./EntityAccount.sol";
import "./IPaymentProcessor.sol";

/// @title Entity
/// @notice ERC721-based registry of supply chain entities.
///         Each entity is an EntityAccount contract (EIP-1167 clone) that holds
///         ERC1155 production tokens. The ERC721 NFT represents ownership/control
///         of that entity. tokenId = uint256(uint160(entityAccountAddress)).
contract Entity is
    ERC721Upgradeable,
    OwnableUpgradeable,
    UUPSUpgradeable,
    ERC2771ContextUpgradeable
{
    using Clones for address;

    address public entityAccountImplementation;
    mapping(bytes32 => bool) private _usedNonces;
    mapping(address => string) private _metadataUris;
    IPaymentProcessor public paymentProcessor;
    // ---- future state variables go below this line ----

    event EntityRegistered(
        address indexed owner,
        address indexed entity,
        string name,
        string metadataUri,
        string peerUrl
    );
    event EntityMetadataUpdated(
        address indexed entity,
        string name,
        string metadataUri,
        string peerUrl
    );

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(
        address trustedForwarder_
    ) ERC2771ContextUpgradeable(trustedForwarder_) {
        _disableInitializers();
    }

    function initialize(
        address _entityAccountImplementation
    ) public initializer {
        __ERC721_init("SupplyChainEntity", "SCE");
        __Ownable_init(_msgSender());
        __UUPSUpgradeable_init();
        entityAccountImplementation = _entityAccountImplementation;
    }

    /// @notice Register a new entity. Deploys an EntityAccount clone and mints
    ///         an ERC721 NFT to the caller.
    /// @param nonce Caller-provided nonce (UUID) used as CREATE2 salt.
    /// @param name Entity name (emitted in event for indexer).
    /// @param metadataUri IPFS URI pointing to entity metadata JSON.
    /// @param peerUrl URL of the entity's backend peer (emitted in event for indexer).
    /// @return entity The address of the deployed EntityAccount.
    function register(
        bytes32 nonce,
        string calldata name,
        string calldata metadataUri,
        string calldata peerUrl
    ) external returns (address entity) {
        require(!_usedNonces[nonce], "Nonce already used");
        _usedNonces[nonce] = true;

        if (address(paymentProcessor) != address(0)) {
            paymentProcessor.collectPayment(
                _msgSender(),
                IPaymentProcessor.ActionType.RegisterEntity
            );
        }

        entity = entityAccountImplementation.cloneDeterministic(nonce);
        EntityAccount(entity).initialize(address(this));

        uint256 tokenId = uint256(uint160(entity));
        _mint(_msgSender(), tokenId);
        _metadataUris[entity] = metadataUri;

        emit EntityRegistered(_msgSender(), entity, name, metadataUri, peerUrl);
    }

    /// @notice Predict the EntityAccount address for a given nonce.
    /// @param nonce The nonce (UUID) that will be used as CREATE2 salt.
    /// @return The predicted EntityAccount address.
    function predictEntityAddress(
        bytes32 nonce
    ) external view returns (address) {
        return entityAccountImplementation.predictDeterministicAddress(nonce);
    }

    /// @notice Check if a nonce has already been used for registration.
    /// @param nonce The nonce to check.
    /// @return True if the nonce has been used.
    function isNonceUsed(bytes32 nonce) external view returns (bool) {
        return _usedNonces[nonce];
    }

    /// @notice Update the metadata URI for an entity you own.
    /// @param entity The EntityAccount address.
    /// @param name Updated entity name (emitted in event for indexer).
    /// @param metadataUri Updated IPFS URI.
    /// @param peerUrl Updated URL of the entity's backend peer.
    function updateMetadata(
        address entity,
        string calldata name,
        string calldata metadataUri,
        string calldata peerUrl
    ) external {
        require(
            ownerOf(uint256(uint160(entity))) == _msgSender(),
            "Not entity owner"
        );

        if (address(paymentProcessor) != address(0)) {
            paymentProcessor.collectPayment(
                _msgSender(),
                IPaymentProcessor.ActionType.UpdateEntityMeta
            );
        }

        _metadataUris[entity] = metadataUri;
        emit EntityMetadataUpdated(entity, name, metadataUri, peerUrl);
    }

    /// @notice Returns the owner of a given entity (EntityAccount address).
    function ownerOfEntity(address entity) external view returns (address) {
        return ownerOf(uint256(uint160(entity)));
    }

    /// @notice Check if an address is a registered entity.
    function isRegisteredEntity(address entity) external view returns (bool) {
        return _ownerOf(uint256(uint160(entity))) != address(0);
    }

    /// @notice Returns the metadata URI for a given entity.
    function entityMetadataUri(
        address entity
    ) external view returns (string memory) {
        return _metadataUris[entity];
    }

    /// @notice ERC721 tokenURI override — returns the entity's metadata URI.
    function tokenURI(
        uint256 tokenId
    ) public view override returns (string memory) {
        _requireOwned(tokenId);
        return _metadataUris[address(uint160(tokenId))];
    }

    // ─── Admin ──────────────────────────────────────────────────────────

    /// @notice Set the payment processor contract address.
    function setPaymentProcessor(address _pp) external onlyOwner {
        paymentProcessor = IPaymentProcessor(_pp);
    }

    /// @notice Rescue an entity NFT by transferring it to a new owner.
    ///         Only the contract owner (admin) can call this.
    /// @param entity The EntityAccount address whose NFT to transfer.
    /// @param newOwner The address to transfer the NFT to.
    function rescueEntity(address entity, address newOwner) external onlyOwner {
        uint256 tokenId = uint256(uint160(entity));
        address currentOwner = ownerOf(tokenId); // reverts if not minted
        _transfer(currentOwner, newOwner, tokenId);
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

    function _authorizeUpgrade(
        address newImplementation
    ) internal override onlyOwner {}
}

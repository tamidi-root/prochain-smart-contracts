// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC721/ERC721Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/metatx/ERC2771ContextUpgradeable.sol";
import "@openzeppelin/contracts/proxy/Clones.sol";
import "./EntityAccount.sol";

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
    uint256 private _nonce;
    mapping(address => string) private _metadataUris;
    // ---- future state variables go below this line ----

    event EntityRegistered(
        address indexed owner,
        address indexed entity,
        string name,
        string metadataUri
    );
    event EntityMetadataUpdated(
        address indexed entity,
        string name,
        string metadataUri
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
    /// @param name Entity name (emitted in event for indexer).
    /// @param metadataUri IPFS URI pointing to entity metadata JSON.
    /// @return entity The address of the deployed EntityAccount.
    function register(
        string calldata name,
        string calldata metadataUri
    ) external returns (address entity) {
        entity = entityAccountImplementation.cloneDeterministic(
            bytes32(_nonce++)
        );
        EntityAccount(entity).initialize(address(this));

        uint256 tokenId = uint256(uint160(entity));
        _mint(_msgSender(), tokenId);
        _metadataUris[entity] = metadataUri;

        emit EntityRegistered(_msgSender(), entity, name, metadataUri);
    }

    /// @notice Update the metadata URI for an entity you own.
    /// @param entity The EntityAccount address.
    /// @param name Updated entity name (emitted in event for indexer).
    /// @param metadataUri Updated IPFS URI.
    function updateMetadata(
        address entity,
        string calldata name,
        string calldata metadataUri
    ) external {
        require(
            ownerOf(uint256(uint160(entity))) == _msgSender(),
            "Not entity owner"
        );
        _metadataUris[entity] = metadataUri;
        emit EntityMetadataUpdated(entity, name, metadataUri);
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

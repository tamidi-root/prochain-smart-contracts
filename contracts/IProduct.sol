// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title IProduct
/// @notice Interface for the Product registry contract, used by Production
///         for product validation.
interface IProduct {
    /// @notice Check if a product UUID is registered on-chain.
    function isRegisteredProduct(bytes16 productUuid) external view returns (bool);

    /// @notice Returns the EntityAccount address that owns a product token.
    function productEntity(uint256 tokenId) external view returns (address);
}

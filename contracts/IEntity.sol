// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title IEntity
/// @notice Interface for the Entity registry contract, used by Production
///         for access control and entity validation.
interface IEntity {
    /// @notice Returns the owner of a given entity (EntityAccount address).
    function ownerOfEntity(address entity) external view returns (address);

    /// @notice Check if an address is a registered entity.
    function isRegisteredEntity(address entity) external view returns (bool);
}

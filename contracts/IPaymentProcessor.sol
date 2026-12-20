// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IPaymentProcessor {
    enum ActionType {
        RegisterEntity,      // 0
        RegisterProduct,     // 1
        CreateOrder,         // 2
        FulfillOrder,        // 3
        UpdateEntityMeta,    // 4
        UpdateProductMeta,   // 5
        CreateProduction     // 6
    }

    function collectPayment(address payer, ActionType action) external;

    /// @notice Burns `actionPrices[action] + actionUnitPrices[action] * units`.
    function collectPaymentUnits(
        address payer,
        ActionType action,
        uint256 units
    ) external;
}

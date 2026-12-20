// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "./IPaymentProcessor.sol";
import "./SupplyChainToken.sol";

/// @title PaymentProcessor
/// @notice Orchestrates payment collection for supply chain actions by burning
///         SupplyChainToken credits. Called by authorized contracts (Entity, Product, Production).
contract PaymentProcessor is
    OwnableUpgradeable,
    UUPSUpgradeable,
    IPaymentProcessor
{
    // ─── Errors ──────────────────────────────────────────────────────────

    error UnauthorizedCaller();

    // ─── State variables (append-only for upgrade safety) ───────────────

    SupplyChainToken public token;
    mapping(ActionType => uint256) public actionPrices;
    mapping(address => bool) public authorizedCallers;
    /// @dev Extra price per unit (e.g. per production output), added to the base price.
    mapping(ActionType => uint256) public actionUnitPrices;
    // ---- future state variables go below this line ----

    // ─── Events ─────────────────────────────────────────────────────────

    event PaymentCollected(
        address indexed payer,
        ActionType indexed action,
        uint256 amount
    );
    event ActionPriceSet(ActionType indexed action, uint256 price);
    event ActionUnitPriceSet(ActionType indexed action, uint256 price);
    event AuthorizedCallerSet(address indexed caller, bool authorized);
    event TokenUpdated(address indexed token);

    // ─── Constructor / Initializer ──────────────────────────────────────

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address _token) public initializer {
        __Ownable_init(_msgSender());
        __UUPSUpgradeable_init();
        token = SupplyChainToken(_token);
    }

    // ─── Admin functions ────────────────────────────────────────────────

    /// @notice Update the token contract address.
    function setToken(address _token) external onlyOwner {
        token = SupplyChainToken(_token);
        emit TokenUpdated(_token);
    }

    /// @notice Set the price for a given action type.
    function setActionPrice(
        ActionType action,
        uint256 price
    ) external onlyOwner {
        actionPrices[action] = price;
        emit ActionPriceSet(action, price);
    }

    /// @notice Set the per-unit price for an action. The charge for an action
    ///         collected with units is `base + unitPrice * units`.
    function setActionUnitPrice(
        ActionType action,
        uint256 price
    ) external onlyOwner {
        actionUnitPrices[action] = price;
        emit ActionUnitPriceSet(action, price);
    }

    /// @notice Authorize or deauthorize a caller contract.
    function setAuthorizedCaller(
        address caller,
        bool authorized
    ) external onlyOwner {
        authorizedCallers[caller] = authorized;
        emit AuthorizedCallerSet(caller, authorized);
    }

    // ─── Payment collection ─────────────────────────────────────────────

    /// @notice Collect payment for a supply chain action by burning tokens.
    ///         Only authorized callers (Entity, Product, Production contracts) can call.
    ///         If price is 0, this is a no-op (free action).
    function collectPayment(
        address payer,
        ActionType action
    ) external override {
        _collect(payer, action, actionPrices[action]);
    }

    /// @notice Collect `base + unitPrice * units` in one burn. Production uses
    ///         it with units = number of outputs; inputs are never charged.
    function collectPaymentUnits(
        address payer,
        ActionType action,
        uint256 units
    ) external override {
        _collect(
            payer,
            action,
            actionPrices[action] + actionUnitPrices[action] * units
        );
    }

    function _collect(
        address payer,
        ActionType action,
        uint256 amount
    ) private {
        if (!authorizedCallers[msg.sender]) revert UnauthorizedCaller();
        if (amount == 0) return;
        token.burnFrom(payer, amount);
        emit PaymentCollected(payer, action, amount);
    }

    // ─── UUPS ───────────────────────────────────────────────────────────

    function _authorizeUpgrade(
        address newImplementation
    ) internal override onlyOwner {}
}

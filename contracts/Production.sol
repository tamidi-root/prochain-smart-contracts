// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC1155/ERC1155Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/metatx/ERC2771ContextUpgradeable.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import "./IEntity.sol";
import "./IProduct.sol";

/// @title Production
/// @notice ERC1155-based production batch management with on-chain orders and
///         two-way fulfillment escrow. Each production batch is a semi-fungible
///         token type. Tokens are held by EntityAccount contracts and managed
///         internally — no external approvals needed.
contract Production is
    ERC1155Upgradeable,
    OwnableUpgradeable,
    UUPSUpgradeable,
    ERC2771ContextUpgradeable,
    IERC1155Receiver
{
    // ─── Errors ──────────────────────────────────────────────────────────

    error NotEntityOwner();
    error InputLengthMismatch();
    error QuantityMustBePositive();
    error ProductNotRegistered();
    error ProductNotOwnedByEntity();
    error ItemLengthMismatch();
    error EmptyOrder();
    error SupplierNotRegistered();
    error ItemQuantityMustBePositive();
    error NotOrderConsumer();
    error OrderNotCancellable();
    error NotOrderSupplier();
    error OrderNotOpen();
    error FulfillmentBatchLengthMismatch();
    error FulfillmentItemCountMismatch();
    error FulfillmentAmountMismatch();
    error NotFulfillmentConsumer();
    error FulfillmentNotProposed();
    error NotFulfillmentSupplier();
    error EscrowTimeoutNotReached();

    // ─── Enums ──────────────────────────────────────────────────────────

    enum OrderStatus {
        Open,
        Proposed,
        Fulfilled,
        Cancelled
    }

    enum FulfillmentStatus {
        Proposed,
        Accepted,
        Rejected,
        Cancelled,
        Expired
    }

    // ─── Structs ────────────────────────────────────────────────────────

    struct ProduceParams {
        address entity;
        bytes16 productionUuid;
        bytes16 productUuid;
        uint256 quantity;
        uint256[] inputTokenIds;
        uint256[] inputAmounts;
        bytes16[] inputIngredientUuids;
        string metadataUri;
    }

    struct CreateOrderParams {
        address consumer;
        address supplier;
        bytes16 orderUuid;
        bytes16[] productUuids;
        uint256[] quantities;
    }

    struct Order {
        address consumer;
        address supplier;
        bytes16 orderUuid;
        uint256 itemCount;
        uint256 activeFulfillmentId; // 0 = none (fulfillment IDs start at 1)
        OrderStatus status;
    }

    struct OrderItem {
        bytes16 productUuid;
        uint256 quantity;
    }

    struct Fulfillment {
        uint256 orderId;
        uint256[] batchTokenIds;
        uint256[] batchAmounts;
        uint256[] itemBatchCounts;
        address supplier;
        address consumer;
        uint256 proposedAt;
        FulfillmentStatus status;
    }

    // ─── State variables (append-only for upgrade safety) ───────────────

    IEntity public entityContract;
    uint256 public escrowTimeout;
    uint256 public nextOrderId;
    uint256 public nextFulfillmentId;
    mapping(uint256 => Order) private _orders;
    mapping(uint256 => mapping(uint256 => OrderItem)) private _orderItems;
    mapping(uint256 => Fulfillment) private _fulfillments;
    IProduct public productContract;
    // ---- future state variables go below this line ----

    // ─── Events ─────────────────────────────────────────────────────────

    event ProductionExecuted(
        uint256 indexed batchTokenId,
        address indexed producer,
        bytes16 productionUuid,
        bytes16 productUuid,
        uint256 quantity,
        uint256[] inputTokenIds,
        uint256[] inputAmounts,
        string metadataUri
    );

    event ProductionIngredients(
        uint256 indexed batchTokenId,
        bytes16[] inputIngredientUuids
    );

    event OrderCreated(
        uint256 indexed orderId,
        address indexed consumer,
        address indexed supplier,
        bytes16 orderUuid,
        bytes16[] productUuids,
        uint256[] quantities
    );

    event OrderCancelled(uint256 indexed orderId);

    event FulfillmentProposed(
        uint256 indexed fulfillmentId,
        uint256 indexed orderId,
        address supplier,
        address consumer
    );

    event FulfillmentBatches(
        uint256 indexed fulfillmentId,
        uint256[] batchTokenIds,
        uint256[] batchAmounts,
        uint256[] itemBatchCounts
    );

    event FulfillmentAccepted(uint256 indexed fulfillmentId);
    event FulfillmentRejected(uint256 indexed fulfillmentId);
    event FulfillmentCancelled(uint256 indexed fulfillmentId);
    event FulfillmentExpired(uint256 indexed fulfillmentId);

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

    function initialize(
        address _entityContract,
        address _productContract,
        uint256 _escrowTimeout
    ) public initializer {
        __ERC1155_init("");
        __Ownable_init(_msgSender());
        __UUPSUpgradeable_init();
        entityContract = IEntity(_entityContract);
        productContract = IProduct(_productContract);
        escrowTimeout = _escrowTimeout;
        nextFulfillmentId = 1; // start at 1 so 0 means "no active fulfillment"
    }

    // ─── Production ─────────────────────────────────────────────────────

    /// @notice Produce a batch: burn input tokens (ingredients) and mint
    ///         output tokens to the entity's EntityAccount.
    function produce(
        ProduceParams calldata p
    ) external onlyEntityOwner(p.entity) {
        if (
            p.inputTokenIds.length != p.inputAmounts.length ||
            p.inputTokenIds.length != p.inputIngredientUuids.length
        ) revert InputLengthMismatch();
        if (p.quantity == 0) revert QuantityMustBePositive();

        // Validate product is registered on-chain and belongs to this entity
        if (!productContract.isRegisteredProduct(p.productUuid))
            revert ProductNotRegistered();
        uint256 productTokenId = uint256(uint128(p.productUuid));
        if (productContract.productEntity(productTokenId) != p.entity)
            revert ProductNotOwnedByEntity();

        if (p.inputTokenIds.length > 0) {
            _burnBatch(p.entity, p.inputTokenIds, p.inputAmounts);
        }

        uint256 batchTokenId = uint256(uint128(p.productionUuid));
        _mint(p.entity, batchTokenId, p.quantity, "");

        emit ProductionExecuted(
            batchTokenId,
            p.entity,
            p.productionUuid,
            p.productUuid,
            p.quantity,
            p.inputTokenIds,
            p.inputAmounts,
            p.metadataUri
        );

        if (p.inputIngredientUuids.length > 0) {
            emit ProductionIngredients(
                batchTokenId,
                p.inputIngredientUuids
            );
        }
    }

    // ─── Orders ─────────────────────────────────────────────────────────

    /// @notice Create a multi-item order (buy intent) from consumer to supplier.
    function createOrder(
        CreateOrderParams calldata p
    ) external onlyEntityOwner(p.consumer) returns (uint256 orderId) {
        if (p.productUuids.length != p.quantities.length)
            revert ItemLengthMismatch();
        if (p.productUuids.length == 0) revert EmptyOrder();
        if (!entityContract.isRegisteredEntity(p.supplier))
            revert SupplierNotRegistered();

        orderId = nextOrderId++;
        Order storage order = _orders[orderId];
        order.consumer = p.consumer;
        order.supplier = p.supplier;
        order.orderUuid = p.orderUuid;
        order.itemCount = p.productUuids.length;
        order.status = OrderStatus.Open;

        for (uint256 i = 0; i < p.productUuids.length; i++) {
            if (p.quantities[i] == 0) revert ItemQuantityMustBePositive();
            _orderItems[orderId][i] = OrderItem({
                productUuid: p.productUuids[i],
                quantity: p.quantities[i]
            });
        }

        emit OrderCreated(
            orderId,
            p.consumer,
            p.supplier,
            p.orderUuid,
            p.productUuids,
            p.quantities
        );
    }

    /// @notice Cancel an order. Auto-rejects any pending fulfillment proposal.
    function cancelOrder(
        address consumer,
        uint256 orderId
    ) external onlyEntityOwner(consumer) {
        Order storage order = _orders[orderId];
        if (order.consumer != consumer) revert NotOrderConsumer();
        if (
            order.status != OrderStatus.Open &&
            order.status != OrderStatus.Proposed
        ) revert OrderNotCancellable();

        if (order.status == OrderStatus.Proposed) {
            uint256 fId = order.activeFulfillmentId;
            Fulfillment storage f = _fulfillments[fId];
            f.status = FulfillmentStatus.Rejected;
            _returnFulfillmentTokens(fId);
            emit FulfillmentRejected(fId);
        }

        order.status = OrderStatus.Cancelled;
        order.activeFulfillmentId = 0;
        emit OrderCancelled(orderId);
    }

    // ─── Fulfillment ────────────────────────────────────────────────────

    /// @notice Propose fulfillment for an order. Escrows all required tokens.
    ///         Each order item can be fulfilled by multiple batches.
    ///         `itemBatchCounts[i]` = how many entries in batchTokenIds/batchAmounts
    ///         belong to order item i. The sum of amounts per item must match the
    ///         order item quantity.
    function proposeFulfillment(
        address supplier,
        uint256 orderId,
        uint256[] calldata batchTokenIds,
        uint256[] calldata batchAmounts,
        uint256[] calldata itemBatchCounts
    ) external onlyEntityOwner(supplier) returns (uint256 fulfillmentId) {
        Order storage order = _orders[orderId];
        if (order.supplier != supplier) revert NotOrderSupplier();
        if (order.status != OrderStatus.Open) revert OrderNotOpen();
        if (batchTokenIds.length != batchAmounts.length)
            revert FulfillmentBatchLengthMismatch();
        if (itemBatchCounts.length != order.itemCount)
            revert FulfillmentItemCountMismatch();

        // Validate amounts per order item and escrow tokens
        uint256 cursor;
        for (uint256 i = 0; i < order.itemCount; i++) {
            uint256 total;
            for (uint256 j = 0; j < itemBatchCounts[i]; j++) {
                total += batchAmounts[cursor];
                _safeTransferFrom(
                    supplier,
                    address(this),
                    batchTokenIds[cursor],
                    batchAmounts[cursor],
                    ""
                );
                cursor++;
            }
            if (total != _orderItems[orderId][i].quantity)
                revert FulfillmentAmountMismatch();
        }
        if (cursor != batchTokenIds.length)
            revert FulfillmentBatchLengthMismatch();

        fulfillmentId = nextFulfillmentId++;
        _fulfillments[fulfillmentId] = Fulfillment({
            orderId: orderId,
            batchTokenIds: batchTokenIds,
            batchAmounts: batchAmounts,
            itemBatchCounts: itemBatchCounts,
            supplier: supplier,
            consumer: order.consumer,
            proposedAt: block.timestamp,
            status: FulfillmentStatus.Proposed
        });

        order.status = OrderStatus.Proposed;
        order.activeFulfillmentId = fulfillmentId;

        emit FulfillmentProposed(
            fulfillmentId,
            orderId,
            supplier,
            order.consumer
        );

        emit FulfillmentBatches(
            fulfillmentId,
            batchTokenIds,
            batchAmounts,
            itemBatchCounts
        );
    }

    /// @notice Accept a fulfillment. Transfers escrowed tokens to consumer.
    function acceptFulfillment(
        address consumer,
        uint256 fulfillmentId
    ) external onlyEntityOwner(consumer) {
        Fulfillment storage f = _fulfillments[fulfillmentId];
        if (f.consumer != consumer) revert NotFulfillmentConsumer();
        if (f.status != FulfillmentStatus.Proposed)
            revert FulfillmentNotProposed();

        f.status = FulfillmentStatus.Accepted;

        for (uint256 i = 0; i < f.batchTokenIds.length; i++) {
            _safeTransferFrom(
                address(this),
                consumer,
                f.batchTokenIds[i],
                f.batchAmounts[i],
                ""
            );
        }

        _orders[f.orderId].status = OrderStatus.Fulfilled;
        emit FulfillmentAccepted(fulfillmentId);
    }

    /// @notice Reject a fulfillment. Returns escrowed tokens to supplier.
    function rejectFulfillment(
        address consumer,
        uint256 fulfillmentId
    ) external onlyEntityOwner(consumer) {
        Fulfillment storage f = _fulfillments[fulfillmentId];
        if (f.consumer != consumer) revert NotFulfillmentConsumer();
        if (f.status != FulfillmentStatus.Proposed)
            revert FulfillmentNotProposed();

        f.status = FulfillmentStatus.Rejected;
        _returnFulfillmentTokens(fulfillmentId);

        Order storage order = _orders[f.orderId];
        order.status = OrderStatus.Open;
        order.activeFulfillmentId = 0;
        emit FulfillmentRejected(fulfillmentId);
    }

    /// @notice Cancel a fulfillment proposal. Supplier reclaims escrowed tokens.
    function cancelFulfillment(
        address supplier,
        uint256 fulfillmentId
    ) external onlyEntityOwner(supplier) {
        Fulfillment storage f = _fulfillments[fulfillmentId];
        if (f.supplier != supplier) revert NotFulfillmentSupplier();
        if (f.status != FulfillmentStatus.Proposed)
            revert FulfillmentNotProposed();

        f.status = FulfillmentStatus.Cancelled;
        _returnFulfillmentTokens(fulfillmentId);

        Order storage order = _orders[f.orderId];
        order.status = OrderStatus.Open;
        order.activeFulfillmentId = 0;
        emit FulfillmentCancelled(fulfillmentId);
    }

    /// @notice Reclaim escrowed tokens after escrow timeout expires.
    function reclaimFulfillment(
        address supplier,
        uint256 fulfillmentId
    ) external onlyEntityOwner(supplier) {
        Fulfillment storage f = _fulfillments[fulfillmentId];
        if (f.supplier != supplier) revert NotFulfillmentSupplier();
        if (f.status != FulfillmentStatus.Proposed)
            revert FulfillmentNotProposed();
        if (block.timestamp < f.proposedAt + escrowTimeout)
            revert EscrowTimeoutNotReached();

        f.status = FulfillmentStatus.Expired;
        _returnFulfillmentTokens(fulfillmentId);

        Order storage order = _orders[f.orderId];
        order.status = OrderStatus.Open;
        order.activeFulfillmentId = 0;
        emit FulfillmentExpired(fulfillmentId);
    }

    // ─── Admin ──────────────────────────────────────────────────────────

    /// @notice Update the escrow timeout duration.
    function setEscrowTimeout(uint256 _escrowTimeout) external onlyOwner {
        escrowTimeout = _escrowTimeout;
    }

    // ─── View functions ─────────────────────────────────────────────────

    /// @notice Get an order by ID.
    function getOrder(
        uint256 orderId
    )
        external
        view
        returns (
            address consumer,
            address supplier,
            bytes16 orderUuid,
            uint256 itemCount,
            uint256 activeFulfillmentId,
            OrderStatus status
        )
    {
        Order storage o = _orders[orderId];
        return (
            o.consumer,
            o.supplier,
            o.orderUuid,
            o.itemCount,
            o.activeFulfillmentId,
            o.status
        );
    }

    /// @notice Get an order item by order ID and index.
    function getOrderItem(
        uint256 orderId,
        uint256 itemIndex
    ) external view returns (bytes16 productUuid, uint256 quantity) {
        OrderItem storage item = _orderItems[orderId][itemIndex];
        return (item.productUuid, item.quantity);
    }

    /// @notice Get a fulfillment by ID.
    function getFulfillment(
        uint256 fulfillmentId
    )
        external
        view
        returns (
            uint256 orderId,
            uint256[] memory batchTokenIds,
            uint256[] memory batchAmounts,
            uint256[] memory itemBatchCounts,
            address supplier,
            address consumer,
            uint256 proposedAt,
            FulfillmentStatus status
        )
    {
        Fulfillment storage f = _fulfillments[fulfillmentId];
        return (
            f.orderId,
            f.batchTokenIds,
            f.batchAmounts,
            f.itemBatchCounts,
            f.supplier,
            f.consumer,
            f.proposedAt,
            f.status
        );
    }

    // ─── Internal helpers ───────────────────────────────────────────────

    /// @dev Returns escrowed tokens for a fulfillment back to the supplier.
    function _returnFulfillmentTokens(uint256 fulfillmentId) private {
        Fulfillment storage f = _fulfillments[fulfillmentId];
        for (uint256 i = 0; i < f.batchTokenIds.length; i++) {
            _safeTransferFrom(
                address(this),
                f.supplier,
                f.batchTokenIds[i],
                f.batchAmounts[i],
                ""
            );
        }
    }

    // ─── IERC1155Receiver (for holding escrowed tokens) ─────────────────

    function onERC1155Received(
        address,
        address,
        uint256,
        uint256,
        bytes calldata
    ) external pure override returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(
        address,
        address,
        uint256[] calldata,
        uint256[] calldata,
        bytes calldata
    ) external pure override returns (bytes4) {
        return this.onERC1155BatchReceived.selector;
    }

    /// @notice ERC165 support — declares ERC1155 + ERC1155Receiver interfaces.
    function supportsInterface(
        bytes4 interfaceId
    ) public view override(ERC1155Upgradeable, IERC165) returns (bool) {
        return
            interfaceId == type(IERC1155Receiver).interfaceId ||
            super.supportsInterface(interfaceId);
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

    // ─── UUPS ───────────────────────────────────────────────────────────

    function _authorizeUpgrade(
        address newImplementation
    ) internal override onlyOwner {}
}

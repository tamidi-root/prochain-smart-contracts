// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC1155/ERC1155Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/metatx/ERC2771ContextUpgradeable.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import "./IEntity.sol";
import "./IProduct.sol";
import "./IPaymentProcessor.sol";

/// @title Production
/// @notice ERC1155-based production batch management with on-chain orders and
///         two-way fulfillment escrow. Each production batch is a semi-fungible
///         token type. Tokens are held by EntityAccount contracts and managed
///         internally — no external approvals needed.
///
///         Token ID scheme: upper 128 bits = product UUID, lower 128 bits = production UUID.
///         This allows Production.uri() to delegate to Product.tokenURI() using the
///         product portion of the composite ID.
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
    error BatchExpired(uint256 tokenId);
    error EmptyRun();
    error LotAlreadyExists(bytes16 productionUuid);
    error AssetCannotBeConsumed(uint256 tokenId);
    error InsufficientBalanceForUse(uint256 tokenId);
    error BurnLengthMismatch();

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

    /// @notice Why lots were burned outside a production run.
    enum BurnReason {
        Defect,
        Spoilage,
        Sample,
        Correction,
        TransitLoss,
        SoldOffChain, // sold to a party that is not an entity
        Disposed, // an asset scrapped, cut down or lost
        Other
    }

    // ─── Structs ────────────────────────────────────────────────────────

    /// @notice One input of a production run. `consume` burns `amount` of the
    ///         lot; otherwise the lot is only used (e.g. a machine, a plot) and
    ///         the entity must hold at least `amount` of it. Lots of an Asset
    ///         product can only be used, never consumed.
    struct RunInput {
        uint256 tokenId;
        uint256 amount;
        bool consume;
        bytes16 ingredientUuid; // recipe ingredient, or zero
    }

    /// @notice One output lot of a production run.
    struct RunOutput {
        bytes16 productUuid;
        bytes16 productionUuid; // the lot UUID; must be new
        uint256 quantity;
        string metadataUri;
        uint64 expirationDate;
    }

    /// @notice A production run: any number of inputs (consumed or used)
    ///         to one or more output lots (A + B -> C + D + E).
    struct RunParams {
        address entity;
        bytes16 runUuid;
        RunInput[] inputs;
        RunOutput[] outputs;
    }

    struct ProduceParams {
        address entity;
        bytes16 productionUuid;
        bytes16 productUuid;
        uint256 quantity;
        uint256[] inputTokenIds;
        uint256[] inputAmounts;
        bytes16[] inputIngredientUuids;
        string metadataUri;
        uint64 expirationDate;
    }

    struct BatchInfo {
        address producer;
        uint64 producedAt;
        uint64 expirationDate;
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
        uint256 itemCount;
        uint256 activeFulfillmentId; // 0 = none (fulfillment IDs start at 1)
        OrderStatus status;
    }

    struct OrderItem {
        bytes16 productUuid;
        uint256 quantity;
    }

    struct Fulfillment {
        bytes16 orderUuid;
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
    uint256 public nextFulfillmentId;
    mapping(uint256 => Fulfillment) private _fulfillments;
    IProduct public productContract;
    mapping(bytes16 => BatchInfo) public batchInfo;
    mapping(bytes16 => Order) private _orders;
    mapping(bytes16 => mapping(uint256 => OrderItem)) private _orderItems;
    IPaymentProcessor public paymentProcessor;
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
        string metadataUri,
        uint64 expirationDate
    );

    /// @notice A production run's inputs. Its outputs follow as RunOutputMinted.
    event RunExecuted(
        bytes16 indexed runUuid,
        address indexed producer,
        RunInput[] inputs,
        uint256 outputCount
    );

    event RunOutputMinted(
        bytes16 indexed runUuid,
        uint256 indexed batchTokenId,
        address indexed producer,
        bytes16 productionUuid,
        bytes16 productUuid,
        uint256 quantity,
        string metadataUri,
        uint64 expirationDate
    );

    event LotsBurned(
        address indexed entity,
        uint256[] tokenIds,
        uint256[] amounts,
        BurnReason reason,
        string note
    );

    event ProductionIngredients(
        uint256 indexed batchTokenId,
        bytes16[] inputIngredientUuids
    );

    event OrderCreated(
        bytes16 indexed orderUuid,
        address indexed consumer,
        address indexed supplier,
        bytes16[] productUuids,
        uint256[] quantities
    );

    event OrderCancelled(bytes16 indexed orderUuid);

    event FulfillmentProposed(
        uint256 indexed fulfillmentId,
        bytes16 indexed orderUuid,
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

    // ─── Token ID helpers ─────────────────────────────────────────────

    /// @notice Encode product UUID and production UUID into a composite token ID.
    ///         Upper 128 bits = product UUID, lower 128 bits = production UUID.
    function encodeTokenId(
        bytes16 productUuid,
        bytes16 productionUuid
    ) public pure returns (uint256) {
        return (uint256(uint128(productUuid)) << 128) | uint256(uint128(productionUuid));
    }

    /// @notice Decode a composite token ID back to product and production UUIDs.
    function decodeTokenId(
        uint256 tokenId
    ) public pure returns (bytes16 productUuid, bytes16 productionUuid) {
        productUuid = bytes16(uint128(tokenId >> 128));
        productionUuid = bytes16(uint128(tokenId));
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

        if (address(paymentProcessor) != address(0)) {
            paymentProcessor.collectPaymentUnits(
                _msgSender(),
                IPaymentProcessor.ActionType.CreateProduction,
                1
            );
        }

        // Validate product is registered on-chain and belongs to this entity
        if (!productContract.isRegisteredProduct(p.productUuid))
            revert ProductNotRegistered();
        uint256 productTokenId = uint256(uint128(p.productUuid));
        if (productContract.productEntity(productTokenId) != p.entity)
            revert ProductNotOwnedByEntity();

        if (p.inputTokenIds.length > 0) {
            _requireConsumable(p.inputTokenIds);
            _burnBatch(p.entity, p.inputTokenIds, p.inputAmounts);
        }

        uint256 batchTokenId = encodeTokenId(p.productUuid, p.productionUuid);
        _mint(p.entity, batchTokenId, p.quantity, "");

        // Store batch info keyed by productionUuid
        batchInfo[p.productionUuid] = BatchInfo({
            producer: p.entity,
            producedAt: uint64(block.timestamp),
            expirationDate: p.expirationDate
        });

        emit ProductionExecuted(
            batchTokenId,
            p.entity,
            p.productionUuid,
            p.productUuid,
            p.quantity,
            p.inputTokenIds,
            p.inputAmounts,
            p.metadataUri,
            p.expirationDate
        );

        if (p.inputIngredientUuids.length > 0) {
            emit ProductionIngredients(
                batchTokenId,
                p.inputIngredientUuids
            );
        }
    }

    /// @notice Run a production with any number of inputs and outputs.
    ///         Used inputs are checked before anything is burned, so the same
    ///         lot can be both used and consumed in one run. The fee is charged
    ///         once: base + per-output price x number of outputs.
    function produceRun(
        RunParams calldata r
    ) external onlyEntityOwner(r.entity) {
        uint256 outputCount = r.outputs.length;
        if (outputCount == 0) revert EmptyRun();

        if (address(paymentProcessor) != address(0)) {
            paymentProcessor.collectPaymentUnits(
                _msgSender(),
                IPaymentProcessor.ActionType.CreateProduction,
                outputCount
            );
        }

        //-- 1. Check used inputs, count consumed ones
        uint256 consumeCount;
        for (uint256 i = 0; i < r.inputs.length; i++) {
            RunInput calldata input = r.inputs[i];
            if (input.consume) {
                consumeCount++;
            } else if (balanceOf(r.entity, input.tokenId) < input.amount) {
                revert InsufficientBalanceForUse(input.tokenId);
            }
        }

        //-- 2. Burn consumed inputs (never assets)
        if (consumeCount > 0) {
            uint256[] memory ids = new uint256[](consumeCount);
            uint256[] memory amounts = new uint256[](consumeCount);
            uint256 k;
            for (uint256 i = 0; i < r.inputs.length; i++) {
                if (!r.inputs[i].consume) continue;
                ids[k] = r.inputs[i].tokenId;
                amounts[k] = r.inputs[i].amount;
                k++;
            }
            _requireConsumable(ids);
            _burnBatch(r.entity, ids, amounts);
        }

        emit RunExecuted(r.runUuid, r.entity, r.inputs, outputCount);

        //-- 3. Mint each output as a new lot
        for (uint256 i = 0; i < outputCount; i++) {
            _mintRunOutput(r.entity, r.runUuid, r.outputs[i]);
        }
    }

    /// @notice Burn lots outside a production run: defects, spoilage, a sale
    ///         to a party that is not an entity (SoldOffChain), or disposing
    ///         of an asset (Disposed).
    function burnLots(
        address entity,
        uint256[] calldata tokenIds,
        uint256[] calldata amounts,
        BurnReason reason,
        string calldata note
    ) external onlyEntityOwner(entity) {
        if (tokenIds.length == 0 || tokenIds.length != amounts.length)
            revert BurnLengthMismatch();
        _burnBatch(entity, tokenIds, amounts);
        emit LotsBurned(entity, tokenIds, amounts, reason, note);
    }

    function _mintRunOutput(
        address entity,
        bytes16 runUuid,
        RunOutput calldata o
    ) private {
        if (o.quantity == 0) revert QuantityMustBePositive();
        if (!productContract.isRegisteredProduct(o.productUuid))
            revert ProductNotRegistered();
        if (productContract.productEntity(uint256(uint128(o.productUuid))) != entity)
            revert ProductNotOwnedByEntity();
        if (batchInfo[o.productionUuid].producer != address(0))
            revert LotAlreadyExists(o.productionUuid);

        uint256 batchTokenId = encodeTokenId(o.productUuid, o.productionUuid);
        _mint(entity, batchTokenId, o.quantity, "");
        batchInfo[o.productionUuid] = BatchInfo({
            producer: entity,
            producedAt: uint64(block.timestamp),
            expirationDate: o.expirationDate
        });

        emit RunOutputMinted(
            runUuid,
            batchTokenId,
            entity,
            o.productionUuid,
            o.productUuid,
            o.quantity,
            o.metadataUri,
            o.expirationDate
        );
    }

    /// @dev Reverts if any lot belongs to an Asset product (kind 1).
    function _requireConsumable(uint256[] memory tokenIds) private view {
        for (uint256 i = 0; i < tokenIds.length; i++) {
            if (productContract.productKind(tokenIds[i] >> 128) == 1)
                revert AssetCannotBeConsumed(tokenIds[i]);
        }
    }

    // ─── Metadata URI ─────────────────────────────────────────────────

    /// @notice Returns the product metadata URI for a production batch token.
    ///         Delegates to Product.tokenURI() using the upper 128 bits of the
    ///         composite token ID (the product UUID).
    function uri(uint256 tokenId) public view override returns (string memory) {
        uint256 productTokenId = tokenId >> 128;
        return productContract.tokenURI(productTokenId);
    }

    // ─── Orders ─────────────────────────────────────────────────────────

    /// @notice Create a multi-item order (buy intent) from consumer to supplier.
    function createOrder(
        CreateOrderParams calldata p
    ) external onlyEntityOwner(p.consumer) {
        if (p.productUuids.length != p.quantities.length)
            revert ItemLengthMismatch();
        if (p.productUuids.length == 0) revert EmptyOrder();
        if (!entityContract.isRegisteredEntity(p.supplier))
            revert SupplierNotRegistered();

        if (address(paymentProcessor) != address(0)) {
            paymentProcessor.collectPayment(
                _msgSender(),
                IPaymentProcessor.ActionType.CreateOrder
            );
        }

        bytes16 orderUuid = p.orderUuid;
        Order storage order = _orders[orderUuid];
        order.consumer = p.consumer;
        order.supplier = p.supplier;
        order.itemCount = p.productUuids.length;
        order.status = OrderStatus.Open;

        for (uint256 i = 0; i < p.productUuids.length; i++) {
            if (p.quantities[i] == 0) revert ItemQuantityMustBePositive();
            _orderItems[orderUuid][i] = OrderItem({
                productUuid: p.productUuids[i],
                quantity: p.quantities[i]
            });
        }

        emit OrderCreated(
            orderUuid,
            p.consumer,
            p.supplier,
            p.productUuids,
            p.quantities
        );
    }

    /// @notice Cancel an order. Auto-rejects any pending fulfillment proposal.
    function cancelOrder(
        address consumer,
        bytes16 orderUuid
    ) external onlyEntityOwner(consumer) {
        Order storage order = _orders[orderUuid];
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
        emit OrderCancelled(orderUuid);
    }

    // ─── Fulfillment ────────────────────────────────────────────────────

    /// @notice Propose fulfillment for an order. Escrows all required tokens.
    ///         Each order item can be fulfilled by multiple batches.
    ///         `itemBatchCounts[i]` = how many entries in batchTokenIds/batchAmounts
    ///         belong to order item i. The sum of amounts per item must match the
    ///         order item quantity.
    ///         Rejects expired batches.
    function proposeFulfillment(
        address supplier,
        bytes16 orderUuid,
        uint256[] calldata batchTokenIds,
        uint256[] calldata batchAmounts,
        uint256[] calldata itemBatchCounts
    ) external onlyEntityOwner(supplier) returns (uint256 fulfillmentId) {
        Order storage order = _orders[orderUuid];
        if (order.supplier != supplier) revert NotOrderSupplier();
        if (order.status != OrderStatus.Open) revert OrderNotOpen();
        if (batchTokenIds.length != batchAmounts.length)
            revert FulfillmentBatchLengthMismatch();
        if (itemBatchCounts.length != order.itemCount)
            revert FulfillmentItemCountMismatch();

        if (address(paymentProcessor) != address(0)) {
            paymentProcessor.collectPayment(
                _msgSender(),
                IPaymentProcessor.ActionType.FulfillOrder
            );
        }

        _validateAndEscrowBatches(
            supplier, orderUuid, batchTokenIds, batchAmounts, itemBatchCounts
        );

        fulfillmentId = nextFulfillmentId++;
        _fulfillments[fulfillmentId] = Fulfillment({
            orderUuid: orderUuid,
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
            orderUuid,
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

        _orders[f.orderUuid].status = OrderStatus.Fulfilled;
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

        Order storage order = _orders[f.orderUuid];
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

        Order storage order = _orders[f.orderUuid];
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

        Order storage order = _orders[f.orderUuid];
        order.status = OrderStatus.Open;
        order.activeFulfillmentId = 0;
        emit FulfillmentExpired(fulfillmentId);
    }

    // ─── Provisional Import (atomic) ────────────────────────────────────

    struct ProvisionalImportParams {
        address supplier;
        address consumer;
        bytes16 orderUuid;
        ProduceParams[] productions;
    }

    /// @notice Atomic provisional import: produce batches, create order,
    ///         propose and accept fulfillment — all in one transaction.
    ///         Caller must own both supplier and consumer entities.
    function provisionalImport(
        ProvisionalImportParams calldata p
    ) external returns (uint256 fulfillmentId) {
        address sender = _msgSender();
        if (entityContract.ownerOfEntity(p.supplier) != sender)
            revert NotEntityOwner();
        if (entityContract.ownerOfEntity(p.consumer) != sender)
            revert NotEntityOwner();
        if (p.productions.length == 0) revert EmptyOrder();
        if (!entityContract.isRegisteredEntity(p.supplier))
            revert SupplierNotRegistered();

        //-- collect all payments upfront
        if (address(paymentProcessor) != address(0)) {
            for (uint256 i = 0; i < p.productions.length; i++) {
                paymentProcessor.collectPaymentUnits(sender, IPaymentProcessor.ActionType.CreateProduction, 1);
            }
            paymentProcessor.collectPayment(sender, IPaymentProcessor.ActionType.CreateOrder);
            paymentProcessor.collectPayment(sender, IPaymentProcessor.ActionType.FulfillOrder);
        }

        //-- 1. Produce each batch
        uint256[] memory batchTokenIds = new uint256[](p.productions.length);
        uint256[] memory batchAmounts = new uint256[](p.productions.length);
        bytes16[] memory productUuids = new bytes16[](p.productions.length);
        uint256[] memory quantities = new uint256[](p.productions.length);

        for (uint256 i = 0; i < p.productions.length; i++) {
            ProduceParams calldata prod = p.productions[i];
            if (prod.entity != p.supplier) revert NotEntityOwner();
            if (prod.quantity == 0) revert QuantityMustBePositive();
            if (!productContract.isRegisteredProduct(prod.productUuid))
                revert ProductNotRegistered();
            uint256 productTokenId = uint256(uint128(prod.productUuid));
            if (productContract.productEntity(productTokenId) != p.supplier)
                revert ProductNotOwnedByEntity();

            if (prod.inputTokenIds.length > 0) {
                _requireConsumable(prod.inputTokenIds);
                _burnBatch(p.supplier, prod.inputTokenIds, prod.inputAmounts);
            }

            uint256 batchTokenId = encodeTokenId(prod.productUuid, prod.productionUuid);
            _mint(p.supplier, batchTokenId, prod.quantity, "");

            batchInfo[prod.productionUuid] = BatchInfo({
                producer: p.supplier,
                producedAt: uint64(block.timestamp),
                expirationDate: prod.expirationDate
            });

            batchTokenIds[i] = batchTokenId;
            batchAmounts[i] = prod.quantity;
            productUuids[i] = prod.productUuid;
            quantities[i] = prod.quantity;

            emit ProductionExecuted(
                batchTokenId, p.supplier, prod.productionUuid, prod.productUuid,
                prod.quantity, prod.inputTokenIds, prod.inputAmounts,
                prod.metadataUri, prod.expirationDate
            );

            if (prod.inputIngredientUuids.length > 0) {
                emit ProductionIngredients(batchTokenId, prod.inputIngredientUuids);
            }
        }

        //-- 2. Create order
        Order storage order = _orders[p.orderUuid];
        order.consumer = p.consumer;
        order.supplier = p.supplier;
        order.itemCount = p.productions.length;
        order.status = OrderStatus.Open;

        for (uint256 i = 0; i < p.productions.length; i++) {
            _orderItems[p.orderUuid][i] = OrderItem({
                productUuid: productUuids[i],
                quantity: quantities[i]
            });
        }

        emit OrderCreated(p.orderUuid, p.consumer, p.supplier, productUuids, quantities);

        //-- 3. Propose fulfillment (escrow tokens)
        uint256[] memory itemBatchCounts = new uint256[](p.productions.length);
        for (uint256 i = 0; i < p.productions.length; i++) {
            itemBatchCounts[i] = 1;
            _safeTransferFrom(p.supplier, address(this), batchTokenIds[i], batchAmounts[i], "");
        }

        fulfillmentId = nextFulfillmentId++;
        _fulfillments[fulfillmentId] = Fulfillment({
            orderUuid: p.orderUuid,
            batchTokenIds: batchTokenIds,
            batchAmounts: batchAmounts,
            itemBatchCounts: itemBatchCounts,
            supplier: p.supplier,
            consumer: p.consumer,
            proposedAt: block.timestamp,
            status: FulfillmentStatus.Proposed
        });

        order.status = OrderStatus.Proposed;
        order.activeFulfillmentId = fulfillmentId;

        emit FulfillmentProposed(fulfillmentId, p.orderUuid, p.supplier, p.consumer);
        emit FulfillmentBatches(fulfillmentId, batchTokenIds, batchAmounts, itemBatchCounts);

        //-- 4. Accept fulfillment (transfer to consumer)
        Fulfillment storage f = _fulfillments[fulfillmentId];
        f.status = FulfillmentStatus.Accepted;

        for (uint256 i = 0; i < f.batchTokenIds.length; i++) {
            _safeTransferFrom(address(this), p.consumer, f.batchTokenIds[i], f.batchAmounts[i], "");
        }

        order.status = OrderStatus.Fulfilled;
        emit FulfillmentAccepted(fulfillmentId);
    }

    // ─── Admin ──────────────────────────────────────────────────────────

    /// @notice Update the escrow timeout duration.
    function setEscrowTimeout(uint256 _escrowTimeout) external onlyOwner {
        escrowTimeout = _escrowTimeout;
    }

    /// @notice Set the payment processor contract address.
    function setPaymentProcessor(address _pp) external onlyOwner {
        paymentProcessor = IPaymentProcessor(_pp);
    }

    // ─── View functions ─────────────────────────────────────────────────

    /// @notice Get an order by UUID.
    function getOrder(
        bytes16 orderUuid
    )
        external
        view
        returns (
            address consumer,
            address supplier,
            uint256 itemCount,
            uint256 activeFulfillmentId,
            OrderStatus status
        )
    {
        Order storage o = _orders[orderUuid];
        return (
            o.consumer,
            o.supplier,
            o.itemCount,
            o.activeFulfillmentId,
            o.status
        );
    }

    /// @notice Get an order item by order UUID and index.
    function getOrderItem(
        bytes16 orderUuid,
        uint256 itemIndex
    ) external view returns (bytes16 productUuid, uint256 quantity) {
        OrderItem storage item = _orderItems[orderUuid][itemIndex];
        return (item.productUuid, item.quantity);
    }

    /// @notice Batch-read order statuses for multiple order UUIDs.
    function getOrderStatuses(
        bytes16[] calldata orderUuids
    ) external view returns (OrderStatus[] memory) {
        OrderStatus[] memory statuses = new OrderStatus[](orderUuids.length);
        for (uint256 i = 0; i < orderUuids.length; i++) {
            statuses[i] = _orders[orderUuids[i]].status;
        }
        return statuses;
    }

    /// @notice Get a fulfillment by ID.
    function getFulfillment(
        uint256 fulfillmentId
    )
        external
        view
        returns (
            bytes16 orderUuid,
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
            f.orderUuid,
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

    /// @dev Validates batch amounts match order items and escrows tokens.
    ///      Reverts if any batch is expired.
    function _validateAndEscrowBatches(
        address supplier,
        bytes16 orderUuid,
        uint256[] calldata batchTokenIds,
        uint256[] calldata batchAmounts,
        uint256[] calldata itemBatchCounts
    ) private {
        uint256 itemCount = _orders[orderUuid].itemCount;
        uint256 cursor;
        for (uint256 i = 0; i < itemCount; i++) {
            uint256 total;
            for (uint256 j = 0; j < itemBatchCounts[i]; j++) {
                bytes16 prodUuid = bytes16(uint128(batchTokenIds[cursor]));
                BatchInfo memory info = batchInfo[prodUuid];
                if (info.expirationDate != 0 && block.timestamp > info.expirationDate)
                    revert BatchExpired(batchTokenIds[cursor]);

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
            if (total != _orderItems[orderUuid][i].quantity)
                revert FulfillmentAmountMismatch();
        }
        if (cursor != batchTokenIds.length)
            revert FulfillmentBatchLengthMismatch();
    }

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

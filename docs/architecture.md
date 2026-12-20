# Contract Architecture

## Contract Diagram

```
                    Owner (wallet address)
                    ├── owns Entity NFT (tokenId = uint160(0x111))
                    │       └── EntityAccount 0x111 holds [flour×200]
                    └── owns Entity NFT (tokenId = uint160(0x222))
                            └── EntityAccount 0x222 holds [bread×100]

┌──────────────────────────────────────────────────────────────────┐
│                        On-chain (L2)                             │
│                                                                  │
│  ┌─────────────────┐          ┌────────────────────────────────┐ │
│  │ Entity.sol      │          │ Production.sol                 │ │
│  │ (ERC721 + UUPS) │◄─────── │ (ERC1155 + UUPS)               │ │
│  │                 │ isReg?   │                                │ │
│  │ • register()    │          │ • produce()        ← mint/burn │ │
│  │ • updateMeta()  │          │ • createOrder()       ← demand │ │
│  │ • ownerOfEntity │          │ • proposeFulfillment  ← escrow │ │
│  │ • transferFrom  │          │ • acceptFulfillment   ← settle │ │
│  └────────┬────────┘          │ • rejectFulfillment   ← return │ │
│           │ deploys            │ • cancelOrder                  │ │
│           ▼                   │ • cancelFulfillment             │ │
│  ┌─────────────────┐          │ • reclaimFulfillment  ← timeout│ │
│  │ EntityAccount   │          └────────────────────────────────┘ │
│  │ (EIP-1167 clone)│                                             │
│  │ • holds tokens  │                                             │
│  └─────────────────┘                                             │
└──────────────────────────────────────────────────────────────────┘
         │  events                          │  events
         ▼                                  ▼
┌──────────────────────────────────────────────────────────────────┐
│                         Indexer                                   │
│  Builds queryable state from events:                             │
│  • Entity directory    • Open orders         • Production history│
│  • Fulfillment status  • Token balances      • Demand analytics  │
└──────────────────────────────────────────────────────────────────┘
```

## Entity System

### Entity.sol (ERC721 + UUPS)

Entity identity = EntityAccount contract address. The ERC721 tokenId is `uint256(uint160(entityAccountAddress))`.

```solidity
// State variables (append-only for upgrade safety)
address public entityAccountImplementation;
uint256 private _nonce;
mapping(address => string) private _metadataUris;
```

**Functions:**

| Function | Access | Description |
|---|---|---|
| `register(metadataUri)` | Anyone | Deploys EntityAccount clone, mints NFT to caller |
| `updateMetadata(entity, metadataUri)` | Entity owner | Updates IPFS metadata URI |
| `ownerOfEntity(entity)` | View | Returns current owner of entity |
| `isRegisteredEntity(entity)` | View | Checks if address is a registered entity |
| `entityMetadataUri(entity)` | View | Returns metadata URI |
| `tokenURI(tokenId)` | View | ERC721 standard — returns metadata URI |
| `transferFrom(from, to, tokenId)` | NFT owner | Standard ERC721 transfer (provisional supplier flow) |

### EntityAccount.sol (EIP-1167 Clone)

Minimal contract deployed per entity. Acts as a token vault.

- Implements `IERC1155Receiver` to accept production tokens
- Stores reference to Entity registry
- No execute/wallet logic — purely passive token holder
- Controlled indirectly by whoever owns the corresponding Entity NFT

### Provisional Supplier Flow

```
Consumer (0xAAA)                                   Supplier (0xBBB)
      │                                                  │
      ├─ register(metadata)                              │
      │  → Entity NFT minted to 0xAAA                   │
      │  → EntityAccount deployed at 0x333               │
      │                                                  │
      │  (sets up products, creates orders, etc.)        │
      │                                                  │
      ├─ transferFrom(0xAAA, 0xBBB, tokenId)             │
      │  ─────────────────────────────────────────────── ►│
      │                                                  │ now owns Entity NFT
      │                                                  │ can operate EntityAccount 0x333
      │                                                  │ all existing tokens stay at 0x333
```

## Production System

### Data Structures

```solidity
struct Order {
    address consumer;           // EntityAccount address
    address supplier;           // EntityAccount address
    string orderUuid;           // off-chain correlation
    uint256 itemCount;
    OrderStatus status;         // Open, Proposed, Fulfilled, Cancelled
}

struct OrderItem {
    string productUuid;
    uint256 quantity;
}

struct Fulfillment {
    uint256 orderId;
    uint256[] batchTokenIds;    // one per order item
    address supplier;           // EntityAccount address
    address consumer;           // EntityAccount address
    uint256 proposedAt;         // block.timestamp for escrow timeout
    FulfillmentStatus status;   // Proposed, Accepted, Rejected, Cancelled, Expired
}
```

### Access Control

Every function takes an entity address. The contract verifies the caller owns that entity via the Entity contract:

```solidity
modifier onlyEntityOwner(address entity) {
    require(entityContract.ownerOfEntity(entity) == msg.sender, "Not entity owner");
    _;
}
```

| Function | Who can call |
|---|---|
| `produce(entity, ...)` | Owner of the entity |
| `createOrder(consumer, supplier, ...)` | Owner of the consumer entity |
| `cancelOrder(consumer, orderId)` | Owner of the consumer entity |
| `proposeFulfillment(supplier, orderId, ...)` | Owner of the supplier entity |
| `acceptFulfillment(consumer, fulfillmentId)` | Owner of the consumer entity |
| `rejectFulfillment(consumer, fulfillmentId)` | Owner of the consumer entity |
| `cancelFulfillment(supplier, fulfillmentId)` | Owner of the supplier entity |
| `reclaimFulfillment(supplier, fulfillmentId)` | Owner of the supplier entity (after timeout) |
| `setEscrowTimeout(newTimeout)` | Platform admin (onlyOwner) |

### Token Flow — No Approvals Needed

Since Production.sol **is** the ERC1155 contract, it uses internal functions to manage its own state. No external approvals from EntityAccounts are required:

```
_mint(entityAccount, tokenId, amount, "")         ← internal, no approval check
_burn(entityAccount, tokenId, amount)              ← internal, no approval check
_safeTransferFrom(entityAccount, escrow, ...)      ← internal, bypasses approval
```

### Order State Machine

```
                    createOrder()
                         │
                         ▼
                    ┌──────────┐  cancelOrder()   ┌───────────┐
                    │          │─────────────────► │ Cancelled │
                    │   Open   │                   └───────────┘
                    │          │◄──────────┐
                    └────┬─────┘           │
                         │                 │ rejectFulfillment()
              proposeFulfillment()         │ cancelFulfillment()
                         │                 │ reclaimFulfillment() (timeout)
                         ▼                 │
                    ┌──────────┐           │
                    │ Proposed ├───────────┘
                    └────┬─────┘
                         │
              acceptFulfillment()
                         │
                         ▼
                    ┌───────────┐
                    │ Fulfilled │
                    └───────────┘
```

### Full Flow Example

```
Consumer owns Entity #bakery (EntityAccount at 0x222)
Supplier owns Entity #flour-mill (EntityAccount at 0x111)

1. createOrder(#bakery, #flour-mill, "ord-123",
               ["flour", "sugar"], [200, 50])
   → Order #1 created (Open)

2. produce(#flour-mill, "batch-99", "flour", 200, [], [], ipfsUri)
   → _mint(0x111, hash("batch-99"), 200)
   → 0x111 now holds 200 flour tokens

   produce(#flour-mill, "batch-100", "sugar", 50, [], [], ipfsUri)
   → _mint(0x111, hash("batch-100"), 50)

3. proposeFulfillment(#flour-mill, orderId, [hash("batch-99"), hash("batch-100")])
   → _safeTransferFrom(0x111, address(Production), hash("batch-99"), 200)
   → _safeTransferFrom(0x111, address(Production), hash("batch-100"), 50)
   → tokens in escrow, Order → Proposed

4. acceptFulfillment(#bakery, fulfillmentId)
   → _safeTransferFrom(address(Production), 0x222, hash("batch-99"), 200)
   → _safeTransferFrom(address(Production), 0x222, hash("batch-100"), 50)
   → 0x222 now holds the tokens, Order → Fulfilled

5. produce(#bakery, "batch-101", "bread", 50,
           [hash("batch-99"), hash("batch-100")], [200, 50], ipfsUri)
   → _burn(0x222, hash("batch-99"), 200)
   → _burn(0x222, hash("batch-100"), 50)
   → _mint(0x222, hash("batch-101"), 50)
   → 0x222 now holds 50 bread tokens
```

## Production Runs (multi-output, assets)

`produceRun(RunParams)` records one production run with any number of inputs and one or more output lots (`A + B → C + D + E`). The single-output `produce()` stays for existing callers.

```solidity
struct RunInput  { uint256 tokenId; uint256 amount; bool consume; bytes16 ingredientUuid; }
struct RunOutput { bytes16 productUuid; bytes16 productionUuid; uint256 quantity; string metadataUri; uint64 expirationDate; }
struct RunParams { address entity; bytes16 runUuid; RunInput[] inputs; RunOutput[] outputs; }
```

A run is processed in this order, atomically:

1. Charge the fee once: `base + perOutput × outputs.length` (`PaymentProcessor.collectPaymentUnits`). Inputs are never charged.
2. For every **used** input (`consume = false`), require `balanceOf(entity, lot) >= amount`. These checks run before any burn, so one lot can be both used and consumed (a crate pool where some crates are lost).
3. Burn every **consumed** input in one `_burnBatch`. A lot of an **Asset** product cannot be consumed (`AssetCannotBeConsumed`); the same rule applies to `produce()` and `provisionalImport()`.
4. Mint each output as a new lot; a reused `productionUuid` reverts (`LotAlreadyExists`).

**Assets.** `Product.setProductKind(entity, productUuid, kind)` marks a product as `Asset` (1) instead of `Goods` (0, the default). Asset lots (a machine, a plot, a tree) are only ever *used* in runs. They leave the chain by `burnLots(..., Disposed, note)` or by being sold. How often an asset was used is counted by the indexer from `RunExecuted`, not stored on-chain.

**Burning outside a run.** `burnLots(entity, tokenIds, amounts, reason, note)` with `BurnReason { Defect, Spoilage, Sample, Correction, TransitLoss, SoldOffChain, Disposed, Other }`. `SoldOffChain` records a sale to a party that is not an entity.

**Fees.** `PaymentProcessor` keeps the base price per action (`actionPrices`) and a per-unit price (`actionUnitPrices`, default 0). With no per-unit price set, every run costs what a production cost before.

## Event Design

Events are the indexer's API. They contain all data needed to build queryable off-chain state.

```solidity
// ─── Entity ─────────────────────────────────────
event EntityRegistered(address indexed owner, address indexed entity, string metadataUri);
event EntityMetadataUpdated(address indexed entity, string metadataUri);

// ─── Production ─────────────────────────────────
event ProductionExecuted(
    uint256 indexed batchTokenId,
    address indexed producer,           // EntityAccount address
    string productionUuid,
    string productUuid,
    uint256 quantity,
    uint256[] inputTokenIds,
    uint256[] inputAmounts,
    string metadataUri                  // IPFS CID
);

// Production runs (multi-output). Emitted once per run, then once per output.
event RunExecuted(bytes16 indexed runUuid, address indexed producer, RunInput[] inputs, uint256 outputCount);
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
event LotsBurned(address indexed entity, uint256[] tokenIds, uint256[] amounts, BurnReason reason, string note);

// ─── Product ────────────────────────────────────
event ProductKindSet(address indexed entity, bytes16 indexed productUuid, uint8 kind);

// ─── Orders ─────────────────────────────────────
event OrderCreated(
    uint256 indexed orderId,
    address indexed consumer,           // EntityAccount address
    address indexed supplier,           // EntityAccount address
    string orderUuid,
    string[] productUuids,
    uint256[] quantities
);
event OrderCancelled(uint256 indexed orderId);

// ─── Fulfillments ───────────────────────────────
event FulfillmentProposed(
    uint256 indexed fulfillmentId,
    uint256 indexed orderId,
    uint256[] batchTokenIds,
    address supplier,
    address consumer
);
event FulfillmentAccepted(uint256 indexed fulfillmentId);
event FulfillmentRejected(uint256 indexed fulfillmentId);
event FulfillmentCancelled(uint256 indexed fulfillmentId);
event FulfillmentExpired(uint256 indexed fulfillmentId);
```

Note: Solidity limits events to 3 indexed parameters. `orderUuid` stays non-indexed — the indexer reads it from event data and builds its own lookup.

## Upgrade Strategy

- Both Entity.sol and Production.sol use **UUPS proxy pattern** with `OwnableUpgradeable`
- Platform admin retains upgrade rights via `_authorizeUpgrade` restricted to `onlyOwner`
- State variables use **append-only discipline** — never reorder or insert, only append at the end
- OZ v5 base contracts use ERC-7201 namespaced storage internally, so their state won't collide with ours
- The production-runs upgrade (`ignition/modules/UpgradeProductionRuns.ts`) upgrades PaymentProcessor and Product **before** Production, because Production calls `collectPaymentUnits` and `productKind`
- EntityAccount.sol is not upgradeable (minimal clone), but new entities can use a new implementation if `entityAccountImplementation` is updated

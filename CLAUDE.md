# Smart Contracts — On-Chain Supply Chain Verification

These contracts replace the `registry-backend` entirely. All supply chain integrity that was previously enforced by the registry's co-signatures is now enforced by token mechanics on L2.

## Contract Architecture

Four contracts, three behind UUPS upgradeable proxies:

| Contract | Type | Upgradeable | Role |
|---|---|---|---|
| `Entity.sol` | ERC721 | Yes (UUPS) | Entity registry, deploys EntityAccounts |
| `EntityAccount.sol` | EIP-1167 clone | No (minimal proxy) | Token vault per entity |
| `Product.sol` | ERC721 | Yes (UUPS) | Product registry, transferable between entities |
| `Production.sol` | ERC1155 | Yes (UUPS) | Production, orders, fulfillment |

Platform admin deploys and retains upgrade rights on Entity and Production via `OwnableUpgradeable`.

## Entity Model

Each entity is an **EntityAccount contract** (EIP-1167 clone) that holds ERC1155 production tokens. The Entity ERC721 NFT represents ownership/control of that entity.

- Entity identity = EntityAccount contract address (not a UUID)
- `tokenId = uint256(uint160(entityAccountAddress))` — bidirectional cast, no mapping needed
- One owner can register multiple entities
- NFTs are **transferable** — enables provisional supplier flow (consumer sets up entity, later transfers to supplier)
- Metadata stored on IPFS, URI kept on-chain

## Production Model (ERC1155)

Token ID model: **semi-fungible (token ID = production batch)**

Each production batch gets its own token type. Units within a batch are fungible, but batches are distinct.

```
tokenId = uint256(keccak256(abi.encodePacked(productionUuid)))
```

### produce()

- Burns input batch tokens from the entity's EntityAccount
- Mints output batch tokens to the entity's EntityAccount
- **No on-chain recipe enforcement** — contract just burns/mints as instructed
- Emits events for the indexer to build queryable state
- Quality/tracking data lives on IPFS, CID passed as parameter
- Only the entity owner can call produce on behalf of their entity

### produceRun() — multi-output runs and assets

- Any number of inputs, one or more output lots in one atomic run
- Inputs are either **consumed** (burned) or **used** (balance checked, not burned)
- Lots of an **Asset** product (`Product.setProductKind`) can only be used; they end via `burnLots(..., Disposed)` or a sale
- `burnLots()` burns with a reason (`Defect`, `SoldOffChain`, `Disposed`, …)
- Fee per run: `base + perOutput × outputs` via `PaymentProcessor.collectPaymentUnits`
- See docs/architecture.md "Production Runs" and docs/decisions.md D13

### Orders (on-chain buy intent)

Orders are submitted on-chain with multiple items, providing a full demand→supply→settlement trail:

- Consumer creates an order referencing a supplier entity, with multiple product+quantity pairs
- Orders reference an off-chain `orderUuid` for correlation with the backend
- **All-or-nothing fulfillment** — supplier must fulfill all items in the order at once, no partial fulfillment

### Fulfillment (two-way agreement with escrow)

Supplier cannot push tokens directly — requires consumer consent:

1. **Supplier** calls `proposeFulfillment(orderId, batchTokenIds[])` — tokens move to escrow (Production contract)
2. **Consumer** calls `acceptFulfillment(fulfillmentId)` — tokens move from escrow to consumer's EntityAccount
3. Or **consumer** calls `rejectFulfillment(fulfillmentId)` — tokens return to supplier's EntityAccount
4. Or **supplier** calls `cancelFulfillment(fulfillmentId)` — reclaim before consumer acts
5. After **escrow timeout** (3 days, admin-configurable) — supplier can reclaim via `reclaimFulfillment()`

Cancelling an order auto-rejects any pending fulfillment proposals.

## Key Design Decisions

See [docs/decisions.md](docs/decisions.md) for the full decision log with rationale.

## Detailed Architecture

See [docs/architecture.md](docs/architecture.md) for contract interactions, data structures, state machines, and event design.

## Relationship to Existing Codebase

### What moves on-chain

| Current (Registry Backend) | New (Smart Contracts) |
|---|---|
| Registry co-signature on seal | Atomic burn/mint on ERC1155 |
| `validateAndStoreFulfillments` | Token balance enforcement + escrow |
| `seal_hash_v1` / `seal_signature_v1` | Transaction hash |
| Entity discovery (`GET /entity`) | ERC721 contract query + indexer |
| Registry DB copies of entities/productions | On-chain token state |
| Polling `/production/seal/probe` | Transaction confirmation |

### What stays off-chain

- Tenant-scoped CRUD data (order details, relationships, product properties)
- User sessions and JWT auth
- Files/images in S3
- Production tracking measurements (stored on IPFS, referenced on-chain)
- Email notifications

### Backend changes (`monorepo/apps/backend`)

- Remove all registry communication (`POST /production/seal`, `GET /production/seal/probe`)
- Remove seal-related fields from Production model or mark deprecated
- Add contract interaction endpoints or move contract calls to web-ui
- Tenant-scoped data (orders, relationships, tracking) stays as-is

### Web UI changes (`monorepo/apps/web-ui`)

- Seal flow → calls contract instead of registry
- Production status page → checks on-chain state instead of registry probe
- Entity registration → mints ERC721 instead of registry API call
- Add wallet connection (the entity private key is already an Ethereum key)

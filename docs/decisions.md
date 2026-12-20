# Design Decisions Log

Architectural decisions made during the smart contract design phase, with context and rationale.

## D1: Token ID Derivation

**Decision:** `uint256(keccak256(abi.encodePacked(productionUuid)))` for production batch token IDs.

**Context:** Production batches are identified by UUID v4 off-chain. ERC1155 uses `uint256` token IDs.

**Rationale:** UUID v4 is collision-resistant. Hashing to uint256 is deterministic and one-way. The off-chain UUID remains the canonical identifier; the token ID is derived from it.

---

## D2: No On-chain Recipe Enforcement

**Decision:** The `produce()` function does not validate input/output ratios. It burns what it's told to burn and mints what it's told to mint.

**Context:** Recipes define how inputs are consumed to produce outputs. Enforcing ratios on-chain would require storing recipe data in the contract.

**Rationale:**
- Keeps contracts simple and gas-efficient
- Recipes can evolve without contract upgrades
- The indexer validates consistency off-chain
- Quality/tracking data lives on IPFS, referenced by CID in the event
- On-chain, the burn-to-mint transaction provides the immutable audit trail

---

## D3: Entity as Contract Address (not UUID)

**Decision:** Each entity is an EntityAccount contract. The entity's identity IS its contract address.

**Context:** Originally considered UUID v4 for entity identification. Changed when the entity-as-contract pattern emerged.

**Rationale:**
- The EntityAccount contract holds ERC1155 tokens, providing entity-level isolation
- Even if one owner controls multiple entities, tokens are separated by contract address
- Standard ERC1155 compatibility maintained (tokens are at different addresses)
- No mapping needed between entity ID and account — the address serves both roles
- ERC721 tokenId = `uint256(uint160(entityAccountAddress))` — bidirectional cast

---

## D4: One Owner Can Own Multiple Entities

**Decision:** No restriction on how many Entity NFTs one wallet can hold.

**Context:** A company might operate multiple supply chain entities (e.g., a conglomerate with multiple factories).

**Rationale:** Reflects real-world organizational structures. Access control in Production.sol checks ownership per-entity, not per-wallet.

---

## D5: Transferable Entity NFTs

**Decision:** Entity NFTs use standard ERC721 transfer (no soulbound restriction).

**Context:** The system has a "provisional supplier" pattern where a consumer sets up a supplier entity on their behalf.

**Rationale:**
- Consumer registers entity → later transfers ownership to the actual supplier
- Company acquisitions can be represented as NFT transfers
- The EntityAccount address doesn't change on transfer — only who can operate it
- All existing tokens stay at the EntityAccount regardless of ownership change

---

## D6: Two-way Fulfillment with Escrow

**Decision:** Supplier cannot push tokens directly. Fulfillment requires propose → accept/reject.

**Context:** In the supply chain domain, a supplier cannot force-deliver products — the consumer must consent.

**Rationale:**
- Mirrors real-world procurement: consumer places order, supplier delivers, consumer inspects and accepts
- Escrow prevents double-spending — tokens are locked while consumer reviews
- Consumer can reject and supplier can re-propose with different batches

---

## D7: On-chain Buy Intent (Orders)

**Decision:** Orders are submitted on-chain as lightweight buy intents, not just off-chain.

**Context:** Considered three options:
1. Orders fully off-chain, only fulfillment on-chain
2. Lightweight on-chain buy intent
3. Off-chain orders with on-chain escrow only

**Rationale:** Option 2 provides a full on-chain demand→supply→settlement trail. The indexer can answer: "What outstanding demand exists?", "How long between order and fulfillment?", "What % of orders from entity A were fulfilled?". The buy request is lightweight (product UUIDs + quantities), so gas cost stays reasonable on L2.

---

## D8: Multi-item Orders, All-or-nothing Fulfillment

**Decision:** An order contains multiple items (product + quantity pairs). Fulfillment covers the entire order — no partial fulfillment.

**Context:** Initially considered per-item partial fulfillment with `fulfilledQuantity` tracking.

**Rationale:**
- Eliminates per-item status tracking, over-fulfillment checks, quantity arithmetic
- Simpler state machine: order is either Open, Proposed, Fulfilled, or Cancelled
- One fulfillment per order, one batchTokenId per item
- Partial fulfillment can be added later via contract upgrade if needed

---

## D9: Escrow Timeout (3 days, configurable)

**Decision:** After 3 days, if the consumer hasn't responded to a fulfillment proposal, the supplier can reclaim escrowed tokens.

**Context:** Without a timeout, tokens could be locked indefinitely if the consumer goes silent.

**Rationale:**
- 3 days is a reasonable default for supply chain operations
- Admin-configurable via `setEscrowTimeout()` (onlyOwner) to adapt to different contexts
- Supplier calls `reclaimFulfillment()` — not automatic, requires explicit action
- Order returns to Open state, allowing re-proposal

---

## D10: UUPS Proxy Pattern

**Decision:** Use UUPS (Universal Upgradeable Proxy Standard) with `OwnableUpgradeable`.

**Context:** Contracts need to be upgradeable since the system is evolving from registry to on-chain.

**Rationale:**
- UUPS is lighter than Transparent Proxy (upgrade logic in implementation, not proxy)
- OpenZeppelin recommends UUPS for new projects
- Platform admin retains upgrade rights — appropriate for a platform-operated system
- `OwnableUpgradeable` provides simple single-admin access control for both upgrades and config

---

## D11: Plain State Variables (append-only)

**Decision:** Use plain Solidity state variables with append-only discipline, not ERC-7201 namespaced storage or `__gap`.

**Context:** Three options considered:
1. ERC-7201 namespaced storage — most robust, significant boilerplate (struct, hash computation, assembly accessor)
2. `__gap` — simpler, requires manual slot counting on each upgrade
3. Plain variables, append-only — simplest, relies on discipline

**Rationale:**
- OZ v5 base contracts already use ERC-7201 for their own storage, so no collision with our variables
- The boilerplate of ERC-7201 (hash computation, assembly `_getStorage()`) adds ceremony without proportional benefit for a small number of state variables
- Append-only rule is simple: never reorder or insert, only add new variables at the end
- Can always migrate to ERC-7201 in a future upgrade if the contract grows complex

---

## D12: EntityAccount as Passive Token Vault

**Decision:** EntityAccount is a minimal contract that only receives tokens. No `execute()`, no wallet logic.

**Context:** Could have made EntityAccount a full smart wallet (like ERC-6551 Token Bound Accounts).

**Rationale:**
- Production.sol is the ERC1155 and manages all token operations internally — no external approvals needed
- EntityAccount doesn't need to initiate transactions; all actions go through Production.sol
- Minimal code = smaller clone deployment cost
- If future needs arise, new entities can be registered with a richer implementation

---

## D13: Multi-Output Runs, Assets and Per-Output Fees (in-place upgrade)

**Decision (2026-12-20):** add `produceRun` (any inputs, one or more outputs), used vs consumed inputs, Asset products, `burnLots` with a reason, and a `base + perOutput × outputs` production fee, as an upgrade of the existing contracts. Existing entities, products and lots stay.

**Rationale:**
- Real production has by-products and reusable inputs (machines, plots, crate pools) that `A + B → C` with every input burned cannot represent.
- **Assets can only be used, never consumed** (enforced on-chain). An asset ends by `burnLots(..., Disposed)` or by being sold; no special "consume an asset" path.
- **Fee per output, inputs free:** charging per input would push organisations to record fewer inputs, which is the traceability itself. The fee is collected once per run (each extra `collectPayment` call costs ~8.5k gas).
- **Usage count in the indexer:** an on-chain counter would cost ~5k gas per asset per run and no contract rule depends on it.
- **via-IR:** Production was 23.0 KB of the 24 KB limit; via-IR brings it to ~21.8 KB with the new code.
- The rest of the v2 design (new registries, guardian recovery, timelock) is not part of this change.

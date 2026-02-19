import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

const THREE_DAYS = 3 * 24 * 60 * 60;

// ─── Deployment helpers ──────────────────────────────────────────────

async function deployContracts() {
  const [owner, consumerOwner, supplierOwner, other] =
    await ethers.getSigners();

  // Deploy EntityAccount implementation
  const entityAccountImpl = await ethers.deployContract("EntityAccount");

  // Deploy Entity behind UUPS proxy
  const Entity = await ethers.getContractFactory("Entity");
  const entityImpl = await Entity.deploy();
  const entityInitData = Entity.interface.encodeFunctionData("initialize", [
    await entityAccountImpl.getAddress(),
  ]);
  const entityProxy = await ethers.deployContract("UUPSProxy", [
    await entityImpl.getAddress(),
    entityInitData,
  ]);
  const entity = Entity.attach(await entityProxy.getAddress());

  // Deploy Production behind UUPS proxy
  const Production = await ethers.getContractFactory("Production");
  const productionImpl = await Production.deploy();
  const productionInitData = Production.interface.encodeFunctionData(
    "initialize",
    [await entityProxy.getAddress(), THREE_DAYS]
  );
  const productionProxy = await ethers.deployContract("UUPSProxy", [
    await productionImpl.getAddress(),
    productionInitData,
  ]);
  const production = Production.attach(await productionProxy.getAddress());

  return { entity, production, owner, consumerOwner, supplierOwner, other };
}

async function registerEntity(entity: any, signer: any, metadataUri: string) {
  const entityAddress = await entity
    .connect(signer)
    .register.staticCall(metadataUri);
  await entity.connect(signer).register(metadataUri);
  return entityAddress;
}

function batchTokenId(productionUuid: string): bigint {
  return BigInt(ethers.solidityPackedKeccak256(["string"], [productionUuid]));
}

// ─── Tests ───────────────────────────────────────────────────────────

describe("Production", function () {
  describe("Initialization", function () {
    it("Should set the correct entity contract", async function () {
      const { entity, production } = await deployContracts();
      expect(await production.entityContract()).to.equal(
        await entity.getAddress()
      );
    });

    it("Should set the correct escrow timeout", async function () {
      const { production } = await deployContracts();
      expect(await production.escrowTimeout()).to.equal(BigInt(THREE_DAYS));
    });

    it("Should set the correct owner", async function () {
      const { production, owner } = await deployContracts();
      expect(await production.owner()).to.equal(owner.address);
    });

    it("Should start fulfillment IDs at 1", async function () {
      const { production } = await deployContracts();
      expect(await production.nextFulfillmentId()).to.equal(1n);
    });
  });

  describe("produce()", function () {
    it("Should mint batch tokens to the entity account", async function () {
      const { entity, production, supplierOwner } = await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      const tokenId = batchTokenId("batch-001");

      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: "batch-001",
        productUuid: "flour",
        quantity: 200,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://QmTracking",
      });

      expect(await production.balanceOf(supplier, tokenId)).to.equal(200n);
    });

    it("Should emit ProductionExecuted event", async function () {
      const { entity, production, supplierOwner } = await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      const tokenId = batchTokenId("batch-001");

      await expect(
        production.connect(supplierOwner).produce({
          entity: supplier,
          productionUuid: "batch-001",
          productUuid: "flour",
          quantity: 200,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
        })
      )
        .to.emit(production, "ProductionExecuted")
        .withArgs(
          tokenId,
          supplier,
          "batch-001",
          "flour",
          200,
          [],
          [],
          "ipfs://QmTracking"
        );
    });

    it("Should burn inputs and mint output (ingredient consumption)", async function () {
      const { entity, production, supplierOwner } = await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      // First produce ingredients
      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: "wheat-batch",
        productUuid: "wheat",
        quantity: 100,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://wheat",
      });

      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: "water-batch",
        productUuid: "water",
        quantity: 50,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://water",
      });

      const wheatToken = batchTokenId("wheat-batch");
      const waterToken = batchTokenId("water-batch");
      const flourToken = batchTokenId("flour-batch");

      // Produce flour consuming wheat and water
      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: "flour-batch",
        productUuid: "flour",
        quantity: 80,
        inputTokenIds: [wheatToken, waterToken],
        inputAmounts: [100, 50],
        inputIngredientUuids: ["ingredient-wheat", "ingredient-water"],
        metadataUri: "ipfs://flour",
      });

      expect(await production.balanceOf(supplier, wheatToken)).to.equal(0n);
      expect(await production.balanceOf(supplier, waterToken)).to.equal(0n);
      expect(await production.balanceOf(supplier, flourToken)).to.equal(80n);
    });

    it("Should revert if caller is not entity owner", async function () {
      const { entity, production, supplierOwner, other } =
        await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      await expect(
        production.connect(other).produce({
          entity: supplier,
          productionUuid: "batch-001",
          productUuid: "flour",
          quantity: 200,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
        })
      ).to.be.revertedWithCustomError(production, "NotEntityOwner");
    });

    it("Should revert if input arrays length mismatch", async function () {
      const { entity, production, supplierOwner } = await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      await expect(
        production.connect(supplierOwner).produce({
          entity: supplier,
          productionUuid: "batch-001",
          productUuid: "flour",
          quantity: 200,
          inputTokenIds: [1n],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
        })
      ).to.be.revertedWithCustomError(production, "InputLengthMismatch");
    });

    it("Should revert if quantity is zero", async function () {
      const { entity, production, supplierOwner } = await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      await expect(
        production.connect(supplierOwner).produce({
          entity: supplier,
          productionUuid: "batch-001",
          productUuid: "flour",
          quantity: 0,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
        })
      ).to.be.revertedWithCustomError(production, "QuantityMustBePositive");
    });
  });

  describe("createOrder()", function () {
    it("Should create a multi-item order", async function () {
      const { entity, production, consumerOwner, supplierOwner } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      const orderId = await production
        .connect(consumerOwner)
        .createOrder.staticCall({
          consumer,
          supplier,
          orderUuid: "ord-001",
          productUuids: ["flour", "sugar"],
          quantities: [200n, 50n],
        });

      await production.connect(consumerOwner).createOrder({
        consumer,
        supplier,
        orderUuid: "ord-001",
        productUuids: ["flour", "sugar"],
        quantities: [200n, 50n],
      });

      const order = await production.getOrder(orderId);
      expect(order.consumer).to.equal(consumer);
      expect(order.supplier).to.equal(supplier);
      expect(order.orderUuid).to.equal("ord-001");
      expect(order.itemCount).to.equal(2n);
      expect(order.status).to.equal(0n); // Open

      const item0 = await production.getOrderItem(orderId, 0);
      expect(item0.productUuid).to.equal("flour");
      expect(item0.quantity).to.equal(200n);

      const item1 = await production.getOrderItem(orderId, 1);
      expect(item1.productUuid).to.equal("sugar");
      expect(item1.quantity).to.equal(50n);
    });

    it("Should emit OrderCreated event", async function () {
      const { entity, production, consumerOwner, supplierOwner } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      await expect(
        production.connect(consumerOwner).createOrder({
          consumer,
          supplier,
          orderUuid: "ord-001",
          productUuids: ["flour"],
          quantities: [100n],
        })
      )
        .to.emit(production, "OrderCreated")
        .withArgs(0n, consumer, supplier, "ord-001", ["flour"], [100n]);
    });

    it("Should revert if supplier is not registered", async function () {
      const { entity, production, consumerOwner, other } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "ipfs://consumer"
      );

      await expect(
        production.connect(consumerOwner).createOrder({
          consumer,
          supplier: other.address,
          orderUuid: "ord-001",
          productUuids: ["flour"],
          quantities: [100n],
        })
      ).to.be.revertedWithCustomError(production, "SupplierNotRegistered");
    });

    it("Should revert if caller is not consumer entity owner", async function () {
      const { entity, production, consumerOwner, supplierOwner, other } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      await expect(
        production.connect(other).createOrder({
          consumer,
          supplier,
          orderUuid: "ord-001",
          productUuids: ["flour"],
          quantities: [100n],
        })
      ).to.be.revertedWithCustomError(production, "NotEntityOwner");
    });
  });

  describe("Fulfillment flow", function () {
    async function setupOrderWithProduction() {
      const contracts = await deployContracts();
      const { entity, production, consumerOwner, supplierOwner } = contracts;

      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      // Produce tokens
      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: "flour-batch-01",
        productUuid: "flour",
        quantity: 200,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://flour",
      });

      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: "sugar-batch-01",
        productUuid: "sugar",
        quantity: 50,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://sugar",
      });

      // Create order
      const orderId = await production
        .connect(consumerOwner)
        .createOrder.staticCall({
          consumer,
          supplier,
          orderUuid: "ord-001",
          productUuids: ["flour", "sugar"],
          quantities: [200n, 50n],
        });

      await production.connect(consumerOwner).createOrder({
        consumer,
        supplier,
        orderUuid: "ord-001",
        productUuids: ["flour", "sugar"],
        quantities: [200n, 50n],
      });

      const flourToken = batchTokenId("flour-batch-01");
      const sugarToken = batchTokenId("sugar-batch-01");

      return {
        ...contracts,
        consumer,
        supplier,
        orderId,
        flourToken,
        sugarToken,
      };
    }

    describe("proposeFulfillment()", function () {
      it("Should escrow tokens and create fulfillment", async function () {
        const {
          production,
          supplierOwner,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        const fulfillmentId = await production
          .connect(supplierOwner)
          .proposeFulfillment.staticCall(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        // Tokens should be in escrow (production contract)
        const productionAddr = await production.getAddress();
        expect(
          await production.balanceOf(productionAddr, flourToken)
        ).to.equal(200n);
        expect(
          await production.balanceOf(productionAddr, sugarToken)
        ).to.equal(50n);

        // Supplier should have 0
        expect(await production.balanceOf(supplier, flourToken)).to.equal(0n);
        expect(await production.balanceOf(supplier, sugarToken)).to.equal(0n);

        // Order should be Proposed
        const order = await production.getOrder(orderId);
        expect(order.status).to.equal(1n); // Proposed
        expect(order.activeFulfillmentId).to.equal(fulfillmentId);
      });

      it("Should emit FulfillmentProposed event", async function () {
        const {
          production,
          supplierOwner,
          supplier,
          consumer,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await expect(
          production
            .connect(supplierOwner)
            .proposeFulfillment(
              supplier,
              orderId,
              [flourToken, sugarToken],
              [200n, 50n],
              [1n, 1n]
            )
        )
          .to.emit(production, "FulfillmentProposed")
          .withArgs(1n, orderId, supplier, consumer);
      });

      it("Should revert if not the order supplier", async function () {
        const {
          production,
          consumerOwner,
          consumer,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await expect(
          production
            .connect(consumerOwner)
            .proposeFulfillment(
              consumer,
              orderId,
              [flourToken, sugarToken],
              [200n, 50n],
              [1n, 1n]
            )
        ).to.be.revertedWithCustomError(production, "NotOrderSupplier");
      });

      it("Should revert if order is not open", async function () {
        const {
          production,
          consumerOwner,
          supplierOwner,
          consumer,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        // Cancel the order first
        await production
          .connect(consumerOwner)
          .cancelOrder(consumer, orderId);

        await expect(
          production
            .connect(supplierOwner)
            .proposeFulfillment(
              supplier,
              orderId,
              [flourToken, sugarToken],
              [200n, 50n],
              [1n, 1n]
            )
        ).to.be.revertedWithCustomError(production, "OrderNotOpen");
      });
    });

    describe("acceptFulfillment()", function () {
      it("Should transfer tokens from escrow to consumer", async function () {
        const {
          production,
          consumerOwner,
          supplierOwner,
          consumer,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        const fulfillmentId = await production
          .connect(supplierOwner)
          .proposeFulfillment.staticCall(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await production
          .connect(consumerOwner)
          .acceptFulfillment(consumer, fulfillmentId);

        // Consumer should have the tokens
        expect(await production.balanceOf(consumer, flourToken)).to.equal(
          200n
        );
        expect(await production.balanceOf(consumer, sugarToken)).to.equal(50n);

        // Order should be Fulfilled
        const order = await production.getOrder(orderId);
        expect(order.status).to.equal(2n); // Fulfilled
      });

      it("Should emit FulfillmentAccepted event", async function () {
        const {
          production,
          consumerOwner,
          supplierOwner,
          consumer,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await expect(
          production
            .connect(consumerOwner)
            .acceptFulfillment(consumer, 1n)
        )
          .to.emit(production, "FulfillmentAccepted")
          .withArgs(1n);
      });
    });

    describe("rejectFulfillment()", function () {
      it("Should return tokens to supplier and reopen order", async function () {
        const {
          production,
          consumerOwner,
          supplierOwner,
          consumer,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await production
          .connect(consumerOwner)
          .rejectFulfillment(consumer, 1n);

        // Tokens should be back with supplier
        expect(await production.balanceOf(supplier, flourToken)).to.equal(
          200n
        );
        expect(await production.balanceOf(supplier, sugarToken)).to.equal(50n);

        // Order should be Open again
        const order = await production.getOrder(orderId);
        expect(order.status).to.equal(0n); // Open
        expect(order.activeFulfillmentId).to.equal(0n);
      });

      it("Should emit FulfillmentRejected event", async function () {
        const {
          production,
          consumerOwner,
          supplierOwner,
          consumer,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await expect(
          production
            .connect(consumerOwner)
            .rejectFulfillment(consumer, 1n)
        )
          .to.emit(production, "FulfillmentRejected")
          .withArgs(1n);
      });
    });

    describe("cancelFulfillment()", function () {
      it("Should return tokens to supplier and reopen order", async function () {
        const {
          production,
          supplierOwner,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await production
          .connect(supplierOwner)
          .cancelFulfillment(supplier, 1n);

        expect(await production.balanceOf(supplier, flourToken)).to.equal(
          200n
        );
        expect(await production.balanceOf(supplier, sugarToken)).to.equal(50n);

        const order = await production.getOrder(orderId);
        expect(order.status).to.equal(0n); // Open
      });

      it("Should emit FulfillmentCancelled event", async function () {
        const {
          production,
          supplierOwner,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await expect(
          production
            .connect(supplierOwner)
            .cancelFulfillment(supplier, 1n)
        )
          .to.emit(production, "FulfillmentCancelled")
          .withArgs(1n);
      });
    });

    describe("reclaimFulfillment()", function () {
      it("Should return tokens after timeout", async function () {
        const {
          production,
          supplierOwner,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        // Advance time past escrow timeout
        await ethers.provider.send("evm_increaseTime", [THREE_DAYS + 1]);
        await ethers.provider.send("evm_mine", []);

        await production
          .connect(supplierOwner)
          .reclaimFulfillment(supplier, 1n);

        expect(await production.balanceOf(supplier, flourToken)).to.equal(
          200n
        );
        expect(await production.balanceOf(supplier, sugarToken)).to.equal(50n);

        const order = await production.getOrder(orderId);
        expect(order.status).to.equal(0n); // Open
      });

      it("Should emit FulfillmentExpired event", async function () {
        const {
          production,
          supplierOwner,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await ethers.provider.send("evm_increaseTime", [THREE_DAYS + 1]);
        await ethers.provider.send("evm_mine", []);

        await expect(
          production
            .connect(supplierOwner)
            .reclaimFulfillment(supplier, 1n)
        )
          .to.emit(production, "FulfillmentExpired")
          .withArgs(1n);
      });

      it("Should revert if timeout not reached", async function () {
        const {
          production,
          supplierOwner,
          supplier,
          orderId,
          flourToken,
          sugarToken,
        } = await setupOrderWithProduction();

        await production
          .connect(supplierOwner)
          .proposeFulfillment(
            supplier,
            orderId,
            [flourToken, sugarToken],
            [200n, 50n],
            [1n, 1n]
          );

        await expect(
          production
            .connect(supplierOwner)
            .reclaimFulfillment(supplier, 1n)
        ).to.be.revertedWithCustomError(production, "EscrowTimeoutNotReached");
      });
    });
  });

  describe("cancelOrder()", function () {
    it("Should cancel an open order", async function () {
      const { entity, production, consumerOwner, supplierOwner } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      await production.connect(consumerOwner).createOrder({
        consumer,
        supplier,
        orderUuid: "ord-001",
        productUuids: ["flour"],
        quantities: [100n],
      });

      await production.connect(consumerOwner).cancelOrder(consumer, 0n);

      const order = await production.getOrder(0n);
      expect(order.status).to.equal(3n); // Cancelled
    });

    it("Should auto-reject pending fulfillment when cancelling", async function () {
      const { entity, production, consumerOwner, supplierOwner } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://supplier"
      );

      // Produce
      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: "flour-batch",
        productUuid: "flour",
        quantity: 100,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://flour",
      });

      // Create order and propose fulfillment
      await production.connect(consumerOwner).createOrder({
        consumer,
        supplier,
        orderUuid: "ord-001",
        productUuids: ["flour"],
        quantities: [100n],
      });

      const flourToken = batchTokenId("flour-batch");
      await production
        .connect(supplierOwner)
        .proposeFulfillment(supplier, 0n, [flourToken], [100n], [1n]);

      // Cancel order — should auto-reject fulfillment
      await expect(
        production.connect(consumerOwner).cancelOrder(consumer, 0n)
      )
        .to.emit(production, "FulfillmentRejected")
        .withArgs(1n);

      // Tokens should be back with supplier
      expect(await production.balanceOf(supplier, flourToken)).to.equal(100n);

      const order = await production.getOrder(0n);
      expect(order.status).to.equal(3n); // Cancelled
    });
  });

  describe("setEscrowTimeout()", function () {
    it("Should allow owner to update escrow timeout", async function () {
      const { production, owner } = await deployContracts();
      const oneWeek = 7 * 24 * 60 * 60;

      await production.connect(owner).setEscrowTimeout(oneWeek);
      expect(await production.escrowTimeout()).to.equal(BigInt(oneWeek));
    });

    it("Should revert if caller is not owner", async function () {
      const { production, other } = await deployContracts();

      await expect(
        production.connect(other).setEscrowTimeout(1000)
      ).to.be.revertedWithCustomError(production, "OwnableUnauthorizedAccount");
    });
  });

  describe("Full end-to-end flow", function () {
    it("Should complete: register → produce → order → fulfill → accept → consume", async function () {
      const { entity, production, consumerOwner, supplierOwner } =
        await deployContracts();

      // 1. Register entities
      const flourMill = await registerEntity(
        entity,
        supplierOwner,
        "ipfs://flour-mill"
      );
      const bakery = await registerEntity(
        entity,
        consumerOwner,
        "ipfs://bakery"
      );

      // 2. Supplier produces flour
      await production.connect(supplierOwner).produce({
        entity: flourMill,
        productionUuid: "flour-batch-99",
        productUuid: "flour",
        quantity: 200,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://QmFlourTracking",
      });

      const flourToken = batchTokenId("flour-batch-99");
      expect(await production.balanceOf(flourMill, flourToken)).to.equal(200n);

      // 3. Consumer creates order
      await production.connect(consumerOwner).createOrder({
        consumer: bakery,
        supplier: flourMill,
        orderUuid: "ord-550e8400",
        productUuids: ["flour"],
        quantities: [200n],
      });

      // 4. Supplier proposes fulfillment
      await production
        .connect(supplierOwner)
        .proposeFulfillment(flourMill, 0n, [flourToken], [200n], [1n]);

      // Tokens in escrow
      const productionAddr = await production.getAddress();
      expect(await production.balanceOf(productionAddr, flourToken)).to.equal(
        200n
      );

      // 5. Consumer accepts
      await production
        .connect(consumerOwner)
        .acceptFulfillment(bakery, 1n);

      // Bakery now has flour tokens
      expect(await production.balanceOf(bakery, flourToken)).to.equal(200n);

      // 6. Bakery consumes flour to produce bread
      await production.connect(consumerOwner).produce({
        entity: bakery,
        productionUuid: "bread-batch-01",
        productUuid: "bread",
        quantity: 50,
        inputTokenIds: [flourToken],
        inputAmounts: [200n],
        inputIngredientUuids: ["ingredient-flour"],
        metadataUri: "ipfs://QmBreadTracking",
      });

      const breadToken = batchTokenId("bread-batch-01");
      expect(await production.balanceOf(bakery, flourToken)).to.equal(0n);
      expect(await production.balanceOf(bakery, breadToken)).to.equal(50n);

      // Order should be fulfilled
      const order = await production.getOrder(0n);
      expect(order.status).to.equal(2n); // Fulfilled
    });
  });
});

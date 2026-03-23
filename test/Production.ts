import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

const THREE_DAYS = 3 * 24 * 60 * 60;

// ─── UUID helpers ───────────────────────────────────────────────────

function uuidToBytes16(uuid: string): string {
  return "0x" + uuid.replace(/-/g, "");
}

function uuidToTokenId(uuid: string): bigint {
  return BigInt(uuidToBytes16(uuid));
}

function encodeTokenId(productUuid: string, productionUuid: string): bigint {
  return (uuidToTokenId(productUuid) << 128n) | uuidToTokenId(productionUuid);
}

// ─── Deployment helpers ──────────────────────────────────────────────

async function deployContracts() {
  const [owner, consumerOwner, supplierOwner, other] =
    await ethers.getSigners();

  // Deploy ERC2771Forwarder
  const forwarder = await ethers.deployContract("ForwarderHelper", [
    "SupplyChainForwarder",
  ]);
  const forwarderAddr = await forwarder.getAddress();

  // Deploy EntityAccount implementation
  const entityAccountImpl = await ethers.deployContract("EntityAccount");

  // Deploy Entity behind UUPS proxy
  const Entity = await ethers.getContractFactory("Entity");
  const entityImpl = await Entity.deploy(forwarderAddr);
  const entityInitData = Entity.interface.encodeFunctionData("initialize", [
    await entityAccountImpl.getAddress(),
  ]);
  const entityProxy = await ethers.deployContract("UUPSProxy", [
    await entityImpl.getAddress(),
    entityInitData,
  ]);
  const entity = Entity.attach(await entityProxy.getAddress());

  // Deploy Product behind UUPS proxy
  const Product = await ethers.getContractFactory("Product");
  const productImpl = await Product.deploy(forwarderAddr);
  const productInitData = Product.interface.encodeFunctionData("initialize", [
    await entityProxy.getAddress(),
  ]);
  const productProxy = await ethers.deployContract("UUPSProxy", [
    await productImpl.getAddress(),
    productInitData,
  ]);
  const product = Product.attach(await productProxy.getAddress());

  // Deploy Production behind UUPS proxy
  const Production = await ethers.getContractFactory("Production");
  const productionImpl = await Production.deploy(forwarderAddr);
  const productionInitData = Production.interface.encodeFunctionData(
    "initialize",
    [
      await entityProxy.getAddress(),
      await productProxy.getAddress(),
      THREE_DAYS,
    ]
  );
  const productionProxy = await ethers.deployContract("UUPSProxy", [
    await productionImpl.getAddress(),
    productionInitData,
  ]);
  const production = Production.attach(await productionProxy.getAddress());

  return {
    entity,
    product,
    production,
    forwarder,
    owner,
    consumerOwner,
    supplierOwner,
    other,
  };
}

async function registerEntity(
  entity: any,
  signer: any,
  name: string,
  metadataUri: string
) {
  const nonce = ethers.hexlify(ethers.randomBytes(32));
  const entityAddress = await entity
    .connect(signer)
    .register.staticCall(nonce, name, metadataUri, "");
  await entity.connect(signer).register(nonce, name, metadataUri, "");
  return entityAddress;
}

async function registerProduct(
  product: any,
  signer: any,
  entity: string,
  productUuid: string,
  name: string,
  metadataUri: string
) {
  await product
    .connect(signer)
    .registerProduct(entity, uuidToBytes16(productUuid), name, metadataUri);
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

    it("Should set the correct product contract", async function () {
      const { product, production } = await deployContracts();
      expect(await production.productContract()).to.equal(
        await product.getAddress()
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

    it("Should set the trusted forwarder", async function () {
      const { production, forwarder } = await deployContracts();
      expect(await production.trustedForwarder()).to.equal(
        await forwarder.getAddress()
      );
    });
  });

  describe("produce()", function () {
    it("Should mint batch tokens to the entity account", async function () {
      const { entity, product, production, supplierOwner } =
        await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        productUuid,
        "Flour",
        "ipfs://flour"
      );

      const productionUuid = "660e8400-e29b-41d4-a716-446655440001";
      const tokenId = encodeTokenId(productUuid, productionUuid);

      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: uuidToBytes16(productionUuid),
        productUuid: uuidToBytes16(productUuid),
        quantity: 200,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://QmTracking",
        expirationDate: 0,
      });

      expect(await production.balanceOf(supplier, tokenId)).to.equal(200n);
    });

    it("Should emit ProductionExecuted event", async function () {
      const { entity, product, production, supplierOwner } =
        await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        productUuid,
        "Flour",
        "ipfs://flour"
      );

      const productionUuid = "660e8400-e29b-41d4-a716-446655440001";
      const tokenId = encodeTokenId(productUuid, productionUuid);

      await expect(
        production.connect(supplierOwner).produce({
          entity: supplier,
          productionUuid: uuidToBytes16(productionUuid),
          productUuid: uuidToBytes16(productUuid),
          quantity: 200,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
          expirationDate: 0,
        })
      )
        .to.emit(production, "ProductionExecuted")
        .withArgs(
          tokenId,
          supplier,
          uuidToBytes16(productionUuid),
          uuidToBytes16(productUuid),
          200,
          [],
          [],
          "ipfs://QmTracking",
          0
        );
    });

    it("Should burn inputs and mint output (ingredient consumption)", async function () {
      const { entity, product, production, supplierOwner } =
        await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      // Register products
      const wheatProductUuid = "550e8400-e29b-41d4-a716-446655440010";
      const waterProductUuid = "550e8400-e29b-41d4-a716-446655440011";
      const flourProductUuid = "550e8400-e29b-41d4-a716-446655440012";
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        wheatProductUuid,
        "Wheat",
        "ipfs://wheat"
      );
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        waterProductUuid,
        "Water",
        "ipfs://water"
      );
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        flourProductUuid,
        "Flour",
        "ipfs://flour"
      );

      // Produce ingredients
      const wheatBatchUuid = "770e8400-e29b-41d4-a716-446655440001";
      const waterBatchUuid = "770e8400-e29b-41d4-a716-446655440002";
      const flourBatchUuid = "770e8400-e29b-41d4-a716-446655440003";

      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: uuidToBytes16(wheatBatchUuid),
        productUuid: uuidToBytes16(wheatProductUuid),
        quantity: 100,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://wheat-batch",
        expirationDate: 0,
      });

      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: uuidToBytes16(waterBatchUuid),
        productUuid: uuidToBytes16(waterProductUuid),
        quantity: 50,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://water-batch",
        expirationDate: 0,
      });

      const wheatToken = encodeTokenId(wheatProductUuid, wheatBatchUuid);
      const waterToken = encodeTokenId(waterProductUuid, waterBatchUuid);
      const flourToken = encodeTokenId(flourProductUuid, flourBatchUuid);
      const ingredientWheat = uuidToBytes16(
        "880e8400-e29b-41d4-a716-446655440001"
      );
      const ingredientWater = uuidToBytes16(
        "880e8400-e29b-41d4-a716-446655440002"
      );

      // Produce flour consuming wheat and water
      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: uuidToBytes16(flourBatchUuid),
        productUuid: uuidToBytes16(flourProductUuid),
        quantity: 80,
        inputTokenIds: [wheatToken, waterToken],
        inputAmounts: [100, 50],
        inputIngredientUuids: [ingredientWheat, ingredientWater],
        metadataUri: "ipfs://flour-batch",
        expirationDate: 0,
      });

      expect(await production.balanceOf(supplier, wheatToken)).to.equal(0n);
      expect(await production.balanceOf(supplier, waterToken)).to.equal(0n);
      expect(await production.balanceOf(supplier, flourToken)).to.equal(80n);
    });

    it("Should revert if product is not registered on-chain", async function () {
      const { entity, production, supplierOwner } = await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const unregisteredProductUuid = "550e8400-e29b-41d4-a716-446655440099";
      const productionUuid = "660e8400-e29b-41d4-a716-446655440099";

      await expect(
        production.connect(supplierOwner).produce({
          entity: supplier,
          productionUuid: uuidToBytes16(productionUuid),
          productUuid: uuidToBytes16(unregisteredProductUuid),
          quantity: 100,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
          expirationDate: 0,
        })
      ).to.be.revertedWithCustomError(production, "ProductNotRegistered");
    });

    it("Should revert if product is not owned by entity", async function () {
      const { entity, product, production, supplierOwner, consumerOwner } =
        await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "Consumer",
        "ipfs://consumer"
      );

      // Register product under consumer entity
      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(
        product,
        consumerOwner,
        consumer,
        productUuid,
        "Flour",
        "ipfs://flour"
      );

      // Try to produce under supplier entity using consumer's product
      const productionUuid = "660e8400-e29b-41d4-a716-446655440001";

      await expect(
        production.connect(supplierOwner).produce({
          entity: supplier,
          productionUuid: uuidToBytes16(productionUuid),
          productUuid: uuidToBytes16(productUuid),
          quantity: 100,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
          expirationDate: 0,
        })
      ).to.be.revertedWithCustomError(production, "ProductNotOwnedByEntity");
    });

    it("Should revert if caller is not entity owner", async function () {
      const { entity, product, production, supplierOwner, other } =
        await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        productUuid,
        "Flour",
        "ipfs://flour"
      );

      const productionUuid = "660e8400-e29b-41d4-a716-446655440001";

      await expect(
        production.connect(other).produce({
          entity: supplier,
          productionUuid: uuidToBytes16(productionUuid),
          productUuid: uuidToBytes16(productUuid),
          quantity: 200,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
          expirationDate: 0,
        })
      ).to.be.revertedWithCustomError(production, "NotEntityOwner");
    });

    it("Should revert if input arrays length mismatch", async function () {
      const { entity, product, production, supplierOwner } =
        await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        productUuid,
        "Flour",
        "ipfs://flour"
      );

      const productionUuid = "660e8400-e29b-41d4-a716-446655440001";

      await expect(
        production.connect(supplierOwner).produce({
          entity: supplier,
          productionUuid: uuidToBytes16(productionUuid),
          productUuid: uuidToBytes16(productUuid),
          quantity: 200,
          inputTokenIds: [1n],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
          expirationDate: 0,
        })
      ).to.be.revertedWithCustomError(production, "InputLengthMismatch");
    });

    it("Should revert if quantity is zero", async function () {
      const { entity, product, production, supplierOwner } =
        await deployContracts();
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        productUuid,
        "Flour",
        "ipfs://flour"
      );

      const productionUuid = "660e8400-e29b-41d4-a716-446655440001";

      await expect(
        production.connect(supplierOwner).produce({
          entity: supplier,
          productionUuid: uuidToBytes16(productionUuid),
          productUuid: uuidToBytes16(productUuid),
          quantity: 0,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
          expirationDate: 0,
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
        "Consumer",
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const orderUuid = "990e8400-e29b-41d4-a716-446655440001";
      const flourUuid = "550e8400-e29b-41d4-a716-446655440001";
      const sugarUuid = "550e8400-e29b-41d4-a716-446655440002";
      const orderId = uuidToBytes16(orderUuid);

      await production.connect(consumerOwner).createOrder({
        consumer,
        supplier,
        orderUuid: orderId,
        productUuids: [uuidToBytes16(flourUuid), uuidToBytes16(sugarUuid)],
        quantities: [200n, 50n],
      });

      const order = await production.getOrder(orderId);
      expect(order.consumer).to.equal(consumer);
      expect(order.supplier).to.equal(supplier);
      expect(order.itemCount).to.equal(2n);
      expect(order.status).to.equal(0n); // Open

      const item0 = await production.getOrderItem(orderId, 0);
      expect(item0.productUuid).to.equal(uuidToBytes16(flourUuid));
      expect(item0.quantity).to.equal(200n);

      const item1 = await production.getOrderItem(orderId, 1);
      expect(item1.productUuid).to.equal(uuidToBytes16(sugarUuid));
      expect(item1.quantity).to.equal(50n);
    });

    it("Should emit OrderCreated event", async function () {
      const { entity, production, consumerOwner, supplierOwner } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "Consumer",
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const orderUuid = "990e8400-e29b-41d4-a716-446655440001";
      const flourUuid = "550e8400-e29b-41d4-a716-446655440001";
      const orderId = uuidToBytes16(orderUuid);

      await expect(
        production.connect(consumerOwner).createOrder({
          consumer,
          supplier,
          orderUuid: orderId,
          productUuids: [uuidToBytes16(flourUuid)],
          quantities: [100n],
        })
      )
        .to.emit(production, "OrderCreated")
        .withArgs(
          orderId,
          consumer,
          supplier,
          [uuidToBytes16(flourUuid)],
          [100n]
        );
    });

    it("Should revert if supplier is not registered", async function () {
      const { entity, production, consumerOwner, other } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "Consumer",
        "ipfs://consumer"
      );

      const orderUuid = "990e8400-e29b-41d4-a716-446655440001";
      const flourUuid = "550e8400-e29b-41d4-a716-446655440001";

      await expect(
        production.connect(consumerOwner).createOrder({
          consumer,
          supplier: other.address,
          orderUuid: uuidToBytes16(orderUuid),
          productUuids: [uuidToBytes16(flourUuid)],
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
        "Consumer",
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const orderUuid = "990e8400-e29b-41d4-a716-446655440001";
      const flourUuid = "550e8400-e29b-41d4-a716-446655440001";

      await expect(
        production.connect(other).createOrder({
          consumer,
          supplier,
          orderUuid: uuidToBytes16(orderUuid),
          productUuids: [uuidToBytes16(flourUuid)],
          quantities: [100n],
        })
      ).to.be.revertedWithCustomError(production, "NotEntityOwner");
    });
  });

  describe("Fulfillment flow", function () {
    // UUIDs for test fixtures
    const flourProductUuid = "550e8400-e29b-41d4-a716-446655440001";
    const sugarProductUuid = "550e8400-e29b-41d4-a716-446655440002";
    const flourBatchUuid = "660e8400-e29b-41d4-a716-446655440001";
    const sugarBatchUuid = "660e8400-e29b-41d4-a716-446655440002";
    const orderUuid = "990e8400-e29b-41d4-a716-446655440001";

    async function setupOrderWithProduction() {
      const contracts = await deployContracts();
      const { entity, product, production, consumerOwner, supplierOwner } =
        contracts;

      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "Consumer",
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      // Register products
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        flourProductUuid,
        "Flour",
        "ipfs://flour-product"
      );
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        sugarProductUuid,
        "Sugar",
        "ipfs://sugar-product"
      );

      // Produce tokens
      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: uuidToBytes16(flourBatchUuid),
        productUuid: uuidToBytes16(flourProductUuid),
        quantity: 200,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://flour",
        expirationDate: 0,
      });

      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: uuidToBytes16(sugarBatchUuid),
        productUuid: uuidToBytes16(sugarProductUuid),
        quantity: 50,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://sugar",
        expirationDate: 0,
      });

      // Create order
      const orderId = uuidToBytes16(orderUuid);
      await production.connect(consumerOwner).createOrder({
        consumer,
        supplier,
        orderUuid: orderId,
        productUuids: [
          uuidToBytes16(flourProductUuid),
          uuidToBytes16(sugarProductUuid),
        ],
        quantities: [200n, 50n],
      });

      const flourToken = encodeTokenId(flourProductUuid, flourBatchUuid);
      const sugarToken = encodeTokenId(sugarProductUuid, sugarBatchUuid);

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
        "Consumer",
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const orderUuid = "990e8400-e29b-41d4-a716-446655440001";
      const flourUuid = "550e8400-e29b-41d4-a716-446655440001";
      const orderId = uuidToBytes16(orderUuid);

      await production.connect(consumerOwner).createOrder({
        consumer,
        supplier,
        orderUuid: orderId,
        productUuids: [uuidToBytes16(flourUuid)],
        quantities: [100n],
      });

      await production.connect(consumerOwner).cancelOrder(consumer, orderId);

      const order = await production.getOrder(orderId);
      expect(order.status).to.equal(3n); // Cancelled
    });

    it("Should auto-reject pending fulfillment when cancelling", async function () {
      const { entity, product, production, consumerOwner, supplierOwner } =
        await deployContracts();
      const consumer = await registerEntity(
        entity,
        consumerOwner,
        "Consumer",
        "ipfs://consumer"
      );
      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const flourProductUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        flourProductUuid,
        "Flour",
        "ipfs://flour"
      );

      const flourBatchUuid = "660e8400-e29b-41d4-a716-446655440001";
      await production.connect(supplierOwner).produce({
        entity: supplier,
        productionUuid: uuidToBytes16(flourBatchUuid),
        productUuid: uuidToBytes16(flourProductUuid),
        quantity: 100,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://flour",
        expirationDate: 0,
      });

      const orderUuid = "990e8400-e29b-41d4-a716-446655440001";
      const orderId = uuidToBytes16(orderUuid);
      await production.connect(consumerOwner).createOrder({
        consumer,
        supplier,
        orderUuid: orderId,
        productUuids: [uuidToBytes16(flourProductUuid)],
        quantities: [100n],
      });

      const flourToken = encodeTokenId(flourProductUuid, flourBatchUuid);
      await production
        .connect(supplierOwner)
        .proposeFulfillment(supplier, orderId, [flourToken], [100n], [1n]);

      // Cancel order — should auto-reject fulfillment
      await expect(
        production.connect(consumerOwner).cancelOrder(consumer, orderId)
      )
        .to.emit(production, "FulfillmentRejected")
        .withArgs(1n);

      // Tokens should be back with supplier
      expect(await production.balanceOf(supplier, flourToken)).to.equal(100n);

      const order = await production.getOrder(orderId);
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
    it("Should complete: register → product → produce → order → fulfill → accept → consume", async function () {
      const { entity, product, production, consumerOwner, supplierOwner } =
        await deployContracts();

      // 1. Register entities
      const flourMill = await registerEntity(
        entity,
        supplierOwner,
        "Flour Mill",
        "ipfs://flour-mill"
      );
      const bakery = await registerEntity(
        entity,
        consumerOwner,
        "Bakery",
        "ipfs://bakery"
      );

      // 2. Register products on-chain
      const flourProductUuid = "550e8400-e29b-41d4-a716-446655440001";
      const breadProductUuid = "550e8400-e29b-41d4-a716-446655440002";

      await registerProduct(
        product,
        supplierOwner,
        flourMill,
        flourProductUuid,
        "Flour",
        "ipfs://flour-product"
      );
      await registerProduct(
        product,
        consumerOwner,
        bakery,
        breadProductUuid,
        "Bread",
        "ipfs://bread-product"
      );

      // 3. Supplier produces flour
      const flourBatchUuid = "660e8400-e29b-41d4-a716-446655440001";
      await production.connect(supplierOwner).produce({
        entity: flourMill,
        productionUuid: uuidToBytes16(flourBatchUuid),
        productUuid: uuidToBytes16(flourProductUuid),
        quantity: 200,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://QmFlourTracking",
        expirationDate: 0,
      });

      const flourToken = encodeTokenId(flourProductUuid, flourBatchUuid);
      expect(await production.balanceOf(flourMill, flourToken)).to.equal(200n);

      // 4. Consumer creates order
      const orderUuid = "990e8400-e29b-41d4-a716-446655440001";
      const orderId = uuidToBytes16(orderUuid);
      await production.connect(consumerOwner).createOrder({
        consumer: bakery,
        supplier: flourMill,
        orderUuid: orderId,
        productUuids: [uuidToBytes16(flourProductUuid)],
        quantities: [200n],
      });

      // 5. Supplier proposes fulfillment
      await production
        .connect(supplierOwner)
        .proposeFulfillment(flourMill, orderId, [flourToken], [200n], [1n]);

      // Tokens in escrow
      const productionAddr = await production.getAddress();
      expect(await production.balanceOf(productionAddr, flourToken)).to.equal(
        200n
      );

      // 6. Consumer accepts
      await production
        .connect(consumerOwner)
        .acceptFulfillment(bakery, 1n);

      // Bakery now has flour tokens
      expect(await production.balanceOf(bakery, flourToken)).to.equal(200n);

      // 7. Bakery consumes flour to produce bread
      const breadBatchUuid = "660e8400-e29b-41d4-a716-446655440002";
      const ingredientFlour = uuidToBytes16(
        "880e8400-e29b-41d4-a716-446655440001"
      );

      await production.connect(consumerOwner).produce({
        entity: bakery,
        productionUuid: uuidToBytes16(breadBatchUuid),
        productUuid: uuidToBytes16(breadProductUuid),
        quantity: 50,
        inputTokenIds: [flourToken],
        inputAmounts: [200n],
        inputIngredientUuids: [ingredientFlour],
        metadataUri: "ipfs://QmBreadTracking",
        expirationDate: 0,
      });

      const breadToken = encodeTokenId(breadProductUuid, breadBatchUuid);
      expect(await production.balanceOf(bakery, flourToken)).to.equal(0n);
      expect(await production.balanceOf(bakery, breadToken)).to.equal(50n);

      // Order should be fulfilled
      const order = await production.getOrder(orderId);
      expect(order.status).to.equal(2n); // Fulfilled
    });
  });

  describe("ERC2771 Meta-transactions", function () {
    it("Should produce via meta-transaction", async function () {
      const {
        entity,
        product,
        production,
        forwarder,
        supplierOwner,
      } = await deployContracts();

      const supplier = await registerEntity(
        entity,
        supplierOwner,
        "Supplier",
        "ipfs://supplier"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(
        product,
        supplierOwner,
        supplier,
        productUuid,
        "Flour",
        "ipfs://flour"
      );

      const productionUuid = "660e8400-e29b-41d4-a716-446655440001";
      const productionAddr = await production.getAddress();
      const forwarderAddr = await forwarder.getAddress();

      const calldata = production.interface.encodeFunctionData("produce", [
        {
          entity: supplier,
          productionUuid: uuidToBytes16(productionUuid),
          productUuid: uuidToBytes16(productUuid),
          quantity: 100,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmMeta",
          expirationDate: 0,
        },
      ]);

      const nonce = await forwarder.nonces(supplierOwner.address);
      const block = await ethers.provider.getBlock("latest");
      const deadline = block!.timestamp + 3600;

      const domain = {
        name: "SupplyChainForwarder",
        version: "1",
        chainId: (await ethers.provider.getNetwork()).chainId,
        verifyingContract: forwarderAddr,
      };

      const types = {
        ForwardRequest: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "gas", type: "uint256" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint48" },
          { name: "data", type: "bytes" },
        ],
      };

      const value = {
        from: supplierOwner.address,
        to: productionAddr,
        value: 0n,
        gas: 500000n,
        nonce: nonce,
        deadline: deadline,
        data: calldata,
      };

      const signature = await supplierOwner.signTypedData(
        domain,
        types,
        value
      );

      const [, , , relayer] = await ethers.getSigners();
      await forwarder.connect(relayer).execute({
        from: supplierOwner.address,
        to: productionAddr,
        value: 0n,
        gas: 500000n,
        deadline: deadline,
        data: calldata,
        signature,
      });

      const tokenId = encodeTokenId(productUuid, productionUuid);
      expect(await production.balanceOf(supplier, tokenId)).to.equal(100n);
    });
  });

  describe("Product transfer + production", function () {
    it("New entity can produce() after product transfer", async function () {
      const { entity, product, production, supplierOwner, consumerOwner } =
        await deployContracts();
      const entityA = await registerEntity(entity, supplierOwner, "Mill", "ipfs://mill");
      const entityB = await registerEntity(entity, consumerOwner, "Bakery", "ipfs://bakery");

      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(product, supplierOwner, entityA, productUuid, "Flour", "ipfs://flour");

      // Transfer product from A to B
      await product.connect(supplierOwner).transferProduct(
        entityA, entityB, uuidToBytes16(productUuid)
      );

      // B can now produce
      const productionUuid = "660e8400-e29b-41d4-a716-446655440099";
      await production.connect(consumerOwner).produce({
        entity: entityB,
        productionUuid: uuidToBytes16(productionUuid),
        productUuid: uuidToBytes16(productUuid),
        quantity: 50,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "ipfs://QmTracking",
        expirationDate: 0,
      });

      const batchTokenId = encodeTokenId(productUuid, productionUuid);
      expect(await production.balanceOf(entityB, batchTokenId)).to.equal(50n);
    });

    it("Old entity cannot produce() after product transfer", async function () {
      const { entity, product, production, supplierOwner, consumerOwner } =
        await deployContracts();
      const entityA = await registerEntity(entity, supplierOwner, "Mill", "ipfs://mill");
      const entityB = await registerEntity(entity, consumerOwner, "Bakery", "ipfs://bakery");

      const productUuid = "550e8400-e29b-41d4-a716-446655440001";
      await registerProduct(product, supplierOwner, entityA, productUuid, "Flour", "ipfs://flour");

      // Transfer product from A to B
      await product.connect(supplierOwner).transferProduct(
        entityA, entityB, uuidToBytes16(productUuid)
      );

      // A can no longer produce
      const productionUuid = "660e8400-e29b-41d4-a716-446655440098";
      await expect(
        production.connect(supplierOwner).produce({
          entity: entityA,
          productionUuid: uuidToBytes16(productionUuid),
          productUuid: uuidToBytes16(productUuid),
          quantity: 50,
          inputTokenIds: [],
          inputAmounts: [],
          inputIngredientUuids: [],
          metadataUri: "ipfs://QmTracking",
          expirationDate: 0,
        })
      ).to.be.revertedWithCustomError(production, "ProductNotOwnedByEntity");
    });
  });
});

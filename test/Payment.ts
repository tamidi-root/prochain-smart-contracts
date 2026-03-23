import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

function randomNonce(): string {
  return ethers.hexlify(ethers.randomBytes(32));
}

function uuidToBytes16(uuid: string): string {
  return "0x" + uuid.replace(/-/g, "");
}

async function deployPaymentSystem() {
  const [owner, user1, user2] = await ethers.getSigners();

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
    [await entityProxy.getAddress(), await productProxy.getAddress(), 259200n],
  );
  const productionProxy = await ethers.deployContract("UUPSProxy", [
    await productionImpl.getAddress(),
    productionInitData,
  ]);
  const production = Production.attach(await productionProxy.getAddress());

  // Deploy SupplyChainToken behind UUPS proxy
  const Token = await ethers.getContractFactory("SupplyChainToken");
  const tokenImpl = await Token.deploy();
  const tokenInitData = Token.interface.encodeFunctionData("initialize");
  const tokenProxy = await ethers.deployContract("UUPSProxy", [
    await tokenImpl.getAddress(),
    tokenInitData,
  ]);
  const token = Token.attach(await tokenProxy.getAddress());

  // Deploy PaymentProcessor behind UUPS proxy
  const Processor = await ethers.getContractFactory("PaymentProcessor");
  const processorImpl = await Processor.deploy();
  const processorInitData = Processor.interface.encodeFunctionData(
    "initialize",
    [await tokenProxy.getAddress()],
  );
  const processorProxy = await ethers.deployContract("UUPSProxy", [
    await processorImpl.getAddress(),
    processorInitData,
  ]);
  const processor = Processor.attach(await processorProxy.getAddress());

  return {
    entity,
    product,
    production,
    token,
    processor,
    forwarder,
    owner,
    user1,
    user2,
  };
}

async function wirePaymentSystem(
  token: any,
  processor: any,
  entity: any,
  product: any,
  production: any,
) {
  // Approve processor as burner on token
  await token.setApprovedBurner(await processor.getAddress(), true);

  // Authorize entity, product, production as callers on processor
  await processor.setAuthorizedCaller(await entity.getAddress(), true);
  await processor.setAuthorizedCaller(await product.getAddress(), true);
  await processor.setAuthorizedCaller(await production.getAddress(), true);

  // Set payment processor on contracts
  const ppAddr = await processor.getAddress();
  await entity.setPaymentProcessor(ppAddr);
  await product.setPaymentProcessor(ppAddr);
  await production.setPaymentProcessor(ppAddr);
}

async function registerEntity(
  entity: any,
  signer: any,
  name: string,
  metadataUri: string,
) {
  const nonce = randomNonce();
  const entityAddress = await entity
    .connect(signer)
    .register.staticCall(nonce, name, metadataUri, "");
  await entity.connect(signer).register(nonce, name, metadataUri, "");
  return entityAddress;
}

describe("SupplyChainToken", function () {
  describe("Initialization", function () {
    it("Should set correct name and symbol", async function () {
      const { token } = await deployPaymentSystem();
      expect(await token.name()).to.equal("SupplyChainToken");
      expect(await token.symbol()).to.equal("SCT");
    });

    it("Should set the correct owner", async function () {
      const { token, owner } = await deployPaymentSystem();
      expect(await token.owner()).to.equal(owner.address);
    });

    it("Should not allow initializing twice", async function () {
      const { token } = await deployPaymentSystem();
      await expect(token.initialize()).to.be.revertedWithCustomError(
        token,
        "InvalidInitialization",
      );
    });
  });

  describe("Minting", function () {
    it("Should allow owner to mint tokens", async function () {
      const { token, user1 } = await deployPaymentSystem();

      await token.mint(user1.address, 1000n, "INV-001");
      expect(await token.balanceOf(user1.address)).to.equal(1000n);
    });

    it("Should emit TokensMinted event", async function () {
      const { token, user1 } = await deployPaymentSystem();

      await expect(token.mint(user1.address, 500n, "INV-002"))
        .to.emit(token, "TokensMinted")
        .withArgs(user1.address, 500n, "INV-002");
    });

    it("Should revert when non-owner tries to mint", async function () {
      const { token, user1, user2 } = await deployPaymentSystem();

      await expect(
        token.connect(user1).mint(user2.address, 1000n, "INV-003"),
      ).to.be.revertedWithCustomError(token, "NotApprovedMinter");
    });
  });

  describe("Non-transferability", function () {
    it("Should revert on transfer between addresses", async function () {
      const { token, owner, user1, user2 } = await deployPaymentSystem();

      await token.mint(user1.address, 1000n, "INV-001");

      await expect(
        token.connect(user1).transfer(user2.address, 100n),
      ).to.be.revertedWithCustomError(token, "TransferNotAllowed");
    });

    it("Should allow minting (from zero address)", async function () {
      const { token, user1 } = await deployPaymentSystem();
      await token.mint(user1.address, 1000n, "INV-001");
      expect(await token.balanceOf(user1.address)).to.equal(1000n);
    });
  });

  describe("Approved Burners", function () {
    it("Should allow owner to set approved burners", async function () {
      const { token, user1 } = await deployPaymentSystem();

      await token.setApprovedBurner(user1.address, true);
      expect(await token.approvedBurners(user1.address)).to.equal(true);
    });

    it("Should emit BurnerApproved event", async function () {
      const { token, user1 } = await deployPaymentSystem();

      await expect(token.setApprovedBurner(user1.address, true))
        .to.emit(token, "BurnerApproved")
        .withArgs(user1.address, true);
    });

    it("Should allow approved burner to burn tokens", async function () {
      const { token, user1, user2 } = await deployPaymentSystem();

      await token.mint(user2.address, 1000n, "INV-001");
      await token.setApprovedBurner(user1.address, true);

      await token.connect(user1).burnFrom(user2.address, 300n);
      expect(await token.balanceOf(user2.address)).to.equal(700n);
    });

    it("Should revert when non-approved address tries to burn", async function () {
      const { token, user1, user2 } = await deployPaymentSystem();

      await token.mint(user2.address, 1000n, "INV-001");

      await expect(
        token.connect(user1).burnFrom(user2.address, 300n),
      ).to.be.revertedWithCustomError(token, "NotApprovedBurner");
    });

    it("Should allow revoking burner approval", async function () {
      const { token, user1, user2 } = await deployPaymentSystem();

      await token.mint(user2.address, 1000n, "INV-001");
      await token.setApprovedBurner(user1.address, true);
      await token.setApprovedBurner(user1.address, false);

      await expect(
        token.connect(user1).burnFrom(user2.address, 300n),
      ).to.be.revertedWithCustomError(token, "NotApprovedBurner");
    });
  });
});

describe("PaymentProcessor", function () {
  describe("Initialization", function () {
    it("Should set the correct token", async function () {
      const { processor, token } = await deployPaymentSystem();
      expect(await processor.token()).to.equal(await token.getAddress());
    });

    it("Should set the correct owner", async function () {
      const { processor, owner } = await deployPaymentSystem();
      expect(await processor.owner()).to.equal(owner.address);
    });
  });

  describe("Action Prices", function () {
    it("Should allow owner to set action prices", async function () {
      const { processor } = await deployPaymentSystem();

      await processor.setActionPrice(0, 100n); // RegisterEntity
      expect(await processor.actionPrices(0)).to.equal(100n);
    });

    it("Should emit ActionPriceSet event", async function () {
      const { processor } = await deployPaymentSystem();

      await expect(processor.setActionPrice(1, 50n)) // RegisterProduct
        .to.emit(processor, "ActionPriceSet")
        .withArgs(1, 50n);
    });

    it("Should revert when non-owner sets prices", async function () {
      const { processor, user1 } = await deployPaymentSystem();

      await expect(
        processor.connect(user1).setActionPrice(0, 100n),
      ).to.be.revertedWithCustomError(processor, "OwnableUnauthorizedAccount");
    });
  });

  describe("Authorized Callers", function () {
    it("Should allow owner to set authorized callers", async function () {
      const { processor, entity } = await deployPaymentSystem();
      const entityAddr = await entity.getAddress();

      await processor.setAuthorizedCaller(entityAddr, true);
      expect(await processor.authorizedCallers(entityAddr)).to.equal(true);
    });

    it("Should emit AuthorizedCallerSet event", async function () {
      const { processor, entity } = await deployPaymentSystem();
      const entityAddr = await entity.getAddress();

      await expect(processor.setAuthorizedCaller(entityAddr, true))
        .to.emit(processor, "AuthorizedCallerSet")
        .withArgs(entityAddr, true);
    });

    it("Should revert when unauthorized caller collects payment", async function () {
      const { processor, user1 } = await deployPaymentSystem();

      await expect(
        processor.connect(user1).collectPayment(user1.address, 0),
      ).to.be.revertedWithCustomError(processor, "UnauthorizedCaller");
    });
  });

  describe("Token Update", function () {
    it("Should allow owner to update token address", async function () {
      const { processor, user1 } = await deployPaymentSystem();

      await expect(processor.setToken(user1.address))
        .to.emit(processor, "TokenUpdated")
        .withArgs(user1.address);
      expect(await processor.token()).to.equal(user1.address);
    });
  });
});

describe("Payment Integration", function () {
  describe("Entity Registration with Payment", function () {
    it("Should deduct tokens on entity registration", async function () {
      const { entity, product, production, token, processor, user1 } =
        await deployPaymentSystem();

      await wirePaymentSystem(token, processor, entity, product, production);
      await processor.setActionPrice(0, 100n); // RegisterEntity = 100
      await token.mint(user1.address, 1000n, "INV-001");

      await registerEntity(entity, user1, "Test Entity", "ipfs://QmTest");

      expect(await token.balanceOf(user1.address)).to.equal(900n);
    });

    it("Should emit PaymentCollected event", async function () {
      const { entity, product, production, token, processor, user1 } =
        await deployPaymentSystem();

      await wirePaymentSystem(token, processor, entity, product, production);
      await processor.setActionPrice(0, 100n);
      await token.mint(user1.address, 1000n, "INV-001");

      const nonce = randomNonce();
      await expect(
        entity.connect(user1).register(nonce, "Test", "ipfs://QmTest", ""),
      )
        .to.emit(processor, "PaymentCollected")
        .withArgs(user1.address, 0, 100n);
    });

    it("Should revert if user has insufficient balance", async function () {
      const { entity, product, production, token, processor, user1 } =
        await deployPaymentSystem();

      await wirePaymentSystem(token, processor, entity, product, production);
      await processor.setActionPrice(0, 100n);
      // Don't mint tokens — user has 0

      const nonce = randomNonce();
      await expect(
        entity.connect(user1).register(nonce, "Test", "ipfs://QmTest", ""),
      ).to.be.revertedWithCustomError(token, "ERC20InsufficientBalance");
    });
  });

  describe("Free Mode (no payment processor)", function () {
    it("Should allow entity registration without payment processor", async function () {
      const { entity, user1 } = await deployPaymentSystem();
      // No wirePaymentSystem — paymentProcessor is address(0)

      const entityAddress = await registerEntity(
        entity,
        user1,
        "Free Entity",
        "ipfs://QmFree",
      );

      expect(await entity.isRegisteredEntity(entityAddress)).to.equal(true);
    });

    it("Should allow entity registration when price is 0", async function () {
      const { entity, product, production, token, processor, user1 } =
        await deployPaymentSystem();

      await wirePaymentSystem(token, processor, entity, product, production);
      // Price is 0 by default — no tokens needed

      const entityAddress = await registerEntity(
        entity,
        user1,
        "Free Entity",
        "ipfs://QmFree",
      );

      expect(await entity.isRegisteredEntity(entityAddress)).to.equal(true);
    });
  });

  describe("Product Registration with Payment", function () {
    it("Should deduct tokens on product registration", async function () {
      const { entity, product, production, token, processor, user1 } =
        await deployPaymentSystem();

      await wirePaymentSystem(token, processor, entity, product, production);
      await processor.setActionPrice(1, 50n); // RegisterProduct = 50
      await token.mint(user1.address, 1000n, "INV-001");

      const entityAddress = await registerEntity(
        entity,
        user1,
        "Entity",
        "ipfs://QmEntity",
      );

      const productUuid = uuidToBytes16("11111111-1111-1111-1111-111111111111");
      await product
        .connect(user1)
        .registerProduct(entityAddress, productUuid, "Product", "ipfs://QmProd");

      expect(await token.balanceOf(user1.address)).to.equal(950n);
    });
  });

  describe("Order Creation with Payment", function () {
    it("Should deduct tokens on order creation", async function () {
      const { entity, product, production, token, processor, user1, user2 } =
        await deployPaymentSystem();

      await wirePaymentSystem(token, processor, entity, product, production);
      await processor.setActionPrice(2, 25n); // CreateOrder = 25
      await token.mint(user1.address, 1000n, "INV-001");

      // Register consumer and supplier entities
      const consumerEntity = await registerEntity(
        entity,
        user1,
        "Consumer",
        "ipfs://QmConsumer",
      );
      const supplierEntity = await registerEntity(
        entity,
        user2,
        "Supplier",
        "ipfs://QmSupplier",
      );

      // Register a product owned by supplier
      const productUuid = uuidToBytes16("22222222-2222-2222-2222-222222222222");
      await product
        .connect(user2)
        .registerProduct(
          supplierEntity,
          productUuid,
          "Product",
          "ipfs://QmProd",
        );

      const orderUuid = uuidToBytes16("33333333-3333-3333-3333-333333333333");
      await production.connect(user1).createOrder({
        consumer: consumerEntity,
        supplier: supplierEntity,
        orderUuid: orderUuid,
        productUuids: [productUuid],
        quantities: [10n],
      });

      expect(await token.balanceOf(user1.address)).to.equal(975n);
    });
  });
});

describe("Entity Rescue", function () {
  it("Should allow owner to rescue an entity NFT", async function () {
    const { entity, owner, user1, user2 } = await deployPaymentSystem();

    const entityAddress = await registerEntity(
      entity,
      user1,
      "Lost Entity",
      "ipfs://QmLost",
    );
    const tokenId = BigInt(entityAddress);

    expect(await entity.ownerOf(tokenId)).to.equal(user1.address);

    // Owner (admin) rescues the entity
    await entity.connect(owner).rescueEntity(entityAddress, user2.address);

    expect(await entity.ownerOf(tokenId)).to.equal(user2.address);
    expect(await entity.ownerOfEntity(entityAddress)).to.equal(user2.address);
  });

  it("Should revert when non-owner tries to rescue", async function () {
    const { entity, user1, user2 } = await deployPaymentSystem();

    const entityAddress = await registerEntity(
      entity,
      user1,
      "Entity",
      "ipfs://QmEntity",
    );

    await expect(
      entity.connect(user1).rescueEntity(entityAddress, user2.address),
    ).to.be.revertedWithCustomError(entity, "OwnableUnauthorizedAccount");
  });

  it("Should revert when rescuing non-existent entity", async function () {
    const { entity, owner, user2 } = await deployPaymentSystem();

    const fakeEntity = "0x0000000000000000000000000000000000001234";

    await expect(
      entity.connect(owner).rescueEntity(fakeEntity, user2.address),
    ).to.be.revertedWithCustomError(entity, "ERC721NonexistentToken");
  });

  it("New owner should be able to manage entity after rescue", async function () {
    const { entity, owner, user1, user2 } = await deployPaymentSystem();

    const entityAddress = await registerEntity(
      entity,
      user1,
      "Rescued",
      "ipfs://QmOriginal",
    );

    await entity.connect(owner).rescueEntity(entityAddress, user2.address);

    // user2 can now update metadata
    await entity
      .connect(user2)
      .updateMetadata(entityAddress, "New Owner", "ipfs://QmNew", "");
    expect(await entity.entityMetadataUri(entityAddress)).to.equal(
      "ipfs://QmNew",
    );

    // user1 can no longer update
    await expect(
      entity
        .connect(user1)
        .updateMetadata(entityAddress, "Fail", "ipfs://QmFail", ""),
    ).to.be.revertedWith("Not entity owner");
  });
});

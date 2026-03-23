import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

// Helper: convert UUID string to bytes16
function uuidToBytes16(uuid: string): string {
  return "0x" + uuid.replace(/-/g, "");
}

// Helper: UUID bytes16 → uint256 token ID
function uuidToTokenId(uuid: string): bigint {
  return BigInt(uuidToBytes16(uuid));
}

async function deployContracts() {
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

  return { entity, product, forwarder, owner, user1, user2 };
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

describe("Product", function () {
  describe("Initialization", function () {
    it("Should set the correct name and symbol", async function () {
      const { product } = await deployContracts();
      expect(await product.name()).to.equal("SupplyChainProduct");
      expect(await product.symbol()).to.equal("SCP");
    });

    it("Should set the correct entity contract", async function () {
      const { entity, product } = await deployContracts();
      expect(await product.entityContract()).to.equal(
        await entity.getAddress()
      );
    });

    it("Should set the trusted forwarder", async function () {
      const { product, forwarder } = await deployContracts();
      expect(await product.trustedForwarder()).to.equal(
        await forwarder.getAddress()
      );
    });

    it("Should not allow initializing twice", async function () {
      const { product, entity } = await deployContracts();
      await expect(
        product.initialize(await entity.getAddress())
      ).to.be.revertedWithCustomError(product, "InvalidInitialization");
    });
  });

  describe("Registration", function () {
    it("Should register a product and mint soulbound NFT to entity", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Flour Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);
      const tokenId = uuidToTokenId(productUuid);

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          productBytes16,
          "Flour",
          "ipfs://QmFlour"
        );

      expect(await product.ownerOf(tokenId)).to.equal(entityAddress);
      expect(await product.balanceOf(entityAddress)).to.equal(1n);
    });

    it("Should store metadata URI", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);
      const tokenId = uuidToTokenId(productUuid);

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          productBytes16,
          "Flour",
          "ipfs://QmFlour"
        );

      expect(await product.tokenURI(tokenId)).to.equal("ipfs://QmFlour");
    });

    it("Should track product entity ownership", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);
      const tokenId = uuidToTokenId(productUuid);

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          productBytes16,
          "Flour",
          "ipfs://QmFlour"
        );

      expect(await product.productEntity(tokenId)).to.equal(entityAddress);
    });

    it("Should emit ProductRegistered event", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);

      await expect(
        product
          .connect(user1)
          .registerProduct(
            entityAddress,
            productBytes16,
            "Flour",
            "ipfs://QmFlour"
          )
      )
        .to.emit(product, "ProductRegistered")
        .withArgs(entityAddress, productBytes16, "Flour", "ipfs://QmFlour");
    });

    it("Should allow multiple products per entity", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const uuid1 = "550e8400-e29b-41d4-a716-446655440001";
      const uuid2 = "550e8400-e29b-41d4-a716-446655440002";

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          uuidToBytes16(uuid1),
          "Flour",
          "ipfs://QmFlour"
        );
      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          uuidToBytes16(uuid2),
          "Wheat",
          "ipfs://QmWheat"
        );

      expect(await product.balanceOf(entityAddress)).to.equal(2n);
    });

    it("Should revert if product UUID already registered", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          productBytes16,
          "Flour",
          "ipfs://QmFlour"
        );

      await expect(
        product
          .connect(user1)
          .registerProduct(
            entityAddress,
            productBytes16,
            "Flour Again",
            "ipfs://QmFlour2"
          )
      ).to.be.revertedWithCustomError(product, "ProductAlreadyRegistered");
    });

    it("Should revert if caller is not entity owner", async function () {
      const { entity, product, user1, user2 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";

      await expect(
        product
          .connect(user2)
          .registerProduct(
            entityAddress,
            uuidToBytes16(productUuid),
            "Flour",
            "ipfs://QmFlour"
          )
      ).to.be.revertedWithCustomError(product, "NotEntityOwner");
    });
  });

  describe("Product transfer", function () {
    it("Should transfer product to another registered entity", async function () {
      const { entity, product, user1, user2 } = await deployContracts();
      const entityA = await registerEntity(entity, user1, "Mill", "ipfs://mill");
      const entityB = await registerEntity(entity, user2, "Bakery", "ipfs://bakery");

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);
      const tokenId = uuidToTokenId(productUuid);

      await product.connect(user1).registerProduct(entityA, productBytes16, "Flour", "ipfs://QmFlour");

      await product.connect(user1).transferProduct(entityA, entityB, productBytes16);

      expect(await product.ownerOf(tokenId)).to.equal(entityB);
      expect(await product.productEntity(tokenId)).to.equal(entityB);
    });

    it("Should revert if target is not a registered entity", async function () {
      const { entity, product, user1, user2 } = await deployContracts();
      const entityA = await registerEntity(entity, user1, "Mill", "ipfs://mill");

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);

      await product.connect(user1).registerProduct(entityA, productBytes16, "Flour", "ipfs://QmFlour");

      await expect(
        product.connect(user1).transferProduct(entityA, user2.address, productBytes16)
      ).to.be.revertedWithCustomError(product, "TransferToNonEntity");
    });

    it("Should revert if caller is not entity owner", async function () {
      const { entity, product, user1, user2 } = await deployContracts();
      const entityA = await registerEntity(entity, user1, "Mill", "ipfs://mill");
      const entityB = await registerEntity(entity, user2, "Bakery", "ipfs://bakery");

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);

      await product.connect(user1).registerProduct(entityA, productBytes16, "Flour", "ipfs://QmFlour");

      await expect(
        product.connect(user2).transferProduct(entityA, entityB, productBytes16)
      ).to.be.revertedWithCustomError(product, "NotEntityOwner");
    });

    it("Should emit ProductTransferred event", async function () {
      const { entity, product, user1, user2 } = await deployContracts();
      const entityA = await registerEntity(entity, user1, "Mill", "ipfs://mill");
      const entityB = await registerEntity(entity, user2, "Bakery", "ipfs://bakery");

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);

      await product.connect(user1).registerProduct(entityA, productBytes16, "Flour", "ipfs://QmFlour");

      await expect(
        product.connect(user1).transferProduct(entityA, entityB, productBytes16)
      )
        .to.emit(product, "ProductTransferred")
        .withArgs(entityA, entityB, productBytes16);
    });

    it("Old entity cannot updateProductMetadata after transfer", async function () {
      const { entity, product, user1, user2 } = await deployContracts();
      const entityA = await registerEntity(entity, user1, "Mill", "ipfs://mill");
      const entityB = await registerEntity(entity, user2, "Bakery", "ipfs://bakery");

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);

      await product.connect(user1).registerProduct(entityA, productBytes16, "Flour", "ipfs://QmFlour");
      await product.connect(user1).transferProduct(entityA, entityB, productBytes16);

      await expect(
        product.connect(user1).updateProductMetadata(entityA, productBytes16, "Hacked", "ipfs://hacked")
      ).to.be.revertedWith("Product not owned by entity");
    });

    it("New entity owner can updateProductMetadata after transfer", async function () {
      const { entity, product, user1, user2 } = await deployContracts();
      const entityA = await registerEntity(entity, user1, "Mill", "ipfs://mill");
      const entityB = await registerEntity(entity, user2, "Bakery", "ipfs://bakery");

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);
      const tokenId = uuidToTokenId(productUuid);

      await product.connect(user1).registerProduct(entityA, productBytes16, "Flour", "ipfs://QmFlour");
      await product.connect(user1).transferProduct(entityA, entityB, productBytes16);

      await product.connect(user2).updateProductMetadata(entityB, productBytes16, "Premium Flour", "ipfs://QmFlourV2");
      expect(await product.tokenURI(tokenId)).to.equal("ipfs://QmFlourV2");
    });
  });

  describe("Metadata updates", function () {
    it("Should allow entity owner to update product metadata", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);
      const tokenId = uuidToTokenId(productUuid);

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          productBytes16,
          "Flour",
          "ipfs://QmFlour"
        );

      await product
        .connect(user1)
        .updateProductMetadata(
          entityAddress,
          productBytes16,
          "Premium Flour",
          "ipfs://QmFlourV2"
        );

      expect(await product.tokenURI(tokenId)).to.equal("ipfs://QmFlourV2");
    });

    it("Should emit ProductMetadataUpdated event", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          productBytes16,
          "Flour",
          "ipfs://QmFlour"
        );

      await expect(
        product
          .connect(user1)
          .updateProductMetadata(
            entityAddress,
            productBytes16,
            "Premium Flour",
            "ipfs://QmFlourV2"
          )
      )
        .to.emit(product, "ProductMetadataUpdated")
        .withArgs(
          entityAddress,
          productBytes16,
          "Premium Flour",
          "ipfs://QmFlourV2"
        );
    });

    it("Should revert when non-owner tries to update metadata", async function () {
      const { entity, product, user1, user2 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";
      const productBytes16 = uuidToBytes16(productUuid);

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          productBytes16,
          "Flour",
          "ipfs://QmFlour"
        );

      await expect(
        product
          .connect(user2)
          .updateProductMetadata(
            entityAddress,
            productBytes16,
            "Hacked",
            "ipfs://QmHacked"
          )
      ).to.be.revertedWithCustomError(product, "NotEntityOwner");
    });
  });

  describe("View functions", function () {
    it("isRegisteredProduct should return true for registered products", async function () {
      const { entity, product, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productUuid = "550e8400-e29b-41d4-a716-446655440000";

      await product
        .connect(user1)
        .registerProduct(
          entityAddress,
          uuidToBytes16(productUuid),
          "Flour",
          "ipfs://QmFlour"
        );

      expect(
        await product.isRegisteredProduct(uuidToBytes16(productUuid))
      ).to.equal(true);
    });

    it("isRegisteredProduct should return false for unregistered products", async function () {
      const { product } = await deployContracts();

      const fakeUuid = "00000000-0000-0000-0000-000000000001";
      expect(
        await product.isRegisteredProduct(uuidToBytes16(fakeUuid))
      ).to.equal(false);
    });

    it("tokenURI should revert for non-existent token", async function () {
      const { product } = await deployContracts();

      await expect(product.tokenURI(12345n)).to.be.revertedWithCustomError(
        product,
        "ERC721NonexistentToken"
      );
    });
  });

  describe("ERC2771 Meta-transactions", function () {
    it("Should register product via meta-transaction", async function () {
      const { entity, product, forwarder, user1 } = await deployContracts();
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Mill",
        "ipfs://mill"
      );

      const productAddr = await product.getAddress();
      const forwarderAddr = await forwarder.getAddress();
      const productUuid = "550e8400-e29b-41d4-a716-446655440000";

      const calldata = product.interface.encodeFunctionData("registerProduct", [
        entityAddress,
        uuidToBytes16(productUuid),
        "Meta Flour",
        "ipfs://QmMetaFlour",
      ]);

      const nonce = await forwarder.nonces(user1.address);
      const deadline = Math.floor(Date.now() / 1000) + 3600;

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
        from: user1.address,
        to: productAddr,
        value: 0n,
        gas: 500000n,
        nonce: nonce,
        deadline: deadline,
        data: calldata,
      };

      const signature = await user1.signTypedData(domain, types, value);

      const [, , relayer] = await ethers.getSigners();
      await forwarder.connect(relayer).execute({
        from: user1.address,
        to: productAddr,
        value: 0n,
        gas: 500000n,
        deadline: deadline,
        data: calldata,
        signature,
      });

      expect(
        await product.isRegisteredProduct(uuidToBytes16(productUuid))
      ).to.equal(true);
      expect(await product.balanceOf(entityAddress)).to.equal(1n);
    });
  });
});

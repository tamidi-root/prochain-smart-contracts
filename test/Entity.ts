import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

async function deployEntity() {
  const [owner, user1, user2] = await ethers.getSigners();

  // Deploy EntityAccount implementation (used as clone template)
  const entityAccountImpl = await ethers.deployContract("EntityAccount");

  // Deploy Entity implementation + UUPS proxy
  const Entity = await ethers.getContractFactory("Entity");
  const entityImpl = await Entity.deploy();

  const initData = Entity.interface.encodeFunctionData("initialize", [
    await entityAccountImpl.getAddress(),
  ]);

  const proxy = await ethers.deployContract("UUPSProxy", [
    await entityImpl.getAddress(),
    initData,
  ]);

  const entity = Entity.attach(await proxy.getAddress());

  return { entity, entityAccountImpl, owner, user1, user2 };
}

async function registerEntity(entity: any, signer: any, metadataUri: string) {
  const entityAddress = await entity
    .connect(signer)
    .register.staticCall(metadataUri);
  const tx = await entity.connect(signer).register(metadataUri);
  await tx.wait();
  return entityAddress;
}

describe("Entity", function () {
  describe("Initialization", function () {
    it("Should set the correct name and symbol", async function () {
      const { entity } = await deployEntity();
      expect(await entity.name()).to.equal("SupplyChainEntity");
      expect(await entity.symbol()).to.equal("SCE");
    });

    it("Should set the correct owner", async function () {
      const { entity, owner } = await deployEntity();
      expect(await entity.owner()).to.equal(owner.address);
    });

    it("Should set the entity account implementation", async function () {
      const { entity, entityAccountImpl } = await deployEntity();
      expect(await entity.entityAccountImplementation()).to.equal(
        await entityAccountImpl.getAddress()
      );
    });

    it("Should not allow initializing twice", async function () {
      const { entity, entityAccountImpl } = await deployEntity();
      await expect(
        entity.initialize(await entityAccountImpl.getAddress())
      ).to.be.revertedWithCustomError(entity, "InvalidInitialization");
    });
  });

  describe("Registration", function () {
    it("Should register an entity and mint an NFT to the caller", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmEntity1"
      );

      // NFT ownership: tokenId = uint256(uint160(entityAddress))
      const tokenId = BigInt(entityAddress);
      expect(await entity.ownerOf(tokenId)).to.equal(user1.address);
      expect(await entity.balanceOf(user1.address)).to.equal(1n);
    });

    it("Should deploy an EntityAccount contract at the entity address", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmEntity1"
      );

      // The entity address should have code (it's a contract)
      const code = await ethers.provider.getCode(entityAddress);
      expect(code).to.not.equal("0x");
    });

    it("Should store the metadata URI", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmEntity1"
      );

      expect(await entity.entityMetadataUri(entityAddress)).to.equal(
        "ipfs://QmEntity1"
      );
      expect(await entity.tokenURI(BigInt(entityAddress))).to.equal(
        "ipfs://QmEntity1"
      );
    });

    it("Should allow one owner to register multiple entities", async function () {
      const { entity, user1 } = await deployEntity();

      await registerEntity(entity, user1, "ipfs://QmFactory");
      await registerEntity(entity, user1, "ipfs://QmWarehouse");

      expect(await entity.balanceOf(user1.address)).to.equal(2n);
    });

    it("Should emit EntityRegistered event", async function () {
      const { entity, user1 } = await deployEntity();

      // Get predicted address via staticCall
      const entityAddress = await entity
        .connect(user1)
        .register.staticCall("ipfs://QmTest");

      await expect(entity.connect(user1).register("ipfs://QmTest"))
        .to.emit(entity, "EntityRegistered")
        .withArgs(user1.address, entityAddress, "ipfs://QmTest");
    });
  });

  describe("Metadata", function () {
    it("Should allow entity owner to update metadata", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmOriginal"
      );

      await entity
        .connect(user1)
        .updateMetadata(entityAddress, "ipfs://QmUpdated");

      expect(await entity.entityMetadataUri(entityAddress)).to.equal(
        "ipfs://QmUpdated"
      );
    });

    it("Should emit EntityMetadataUpdated event", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmOriginal"
      );

      await expect(
        entity
          .connect(user1)
          .updateMetadata(entityAddress, "ipfs://QmUpdated")
      )
        .to.emit(entity, "EntityMetadataUpdated")
        .withArgs(entityAddress, "ipfs://QmUpdated");
    });

    it("Should revert when non-owner tries to update metadata", async function () {
      const { entity, user1, user2 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmOriginal"
      );

      await expect(
        entity
          .connect(user2)
          .updateMetadata(entityAddress, "ipfs://QmHacked")
      ).to.be.revertedWith("Not entity owner");
    });
  });

  describe("Query functions", function () {
    it("isRegisteredEntity should return true for registered entities", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmEntity"
      );

      expect(await entity.isRegisteredEntity(entityAddress)).to.equal(true);
    });

    it("isRegisteredEntity should return false for unregistered addresses", async function () {
      const { entity, user1 } = await deployEntity();

      expect(await entity.isRegisteredEntity(user1.address)).to.equal(false);
    });

    it("ownerOfEntity should return the correct owner", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmEntity"
      );

      expect(await entity.ownerOfEntity(entityAddress)).to.equal(
        user1.address
      );
    });

    it("tokenURI should revert for non-existent token", async function () {
      const { entity } = await deployEntity();

      await expect(entity.tokenURI(12345n)).to.be.revertedWithCustomError(
        entity,
        "ERC721NonexistentToken"
      );
    });
  });

  describe("Transfer (Provisional Supplier)", function () {
    it("Should allow transferring entity ownership to another address", async function () {
      const { entity, user1, user2 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmSupplier"
      );
      const tokenId = BigInt(entityAddress);

      // user1 transfers entity NFT to user2
      await entity
        .connect(user1)
        .transferFrom(user1.address, user2.address, tokenId);

      expect(await entity.ownerOf(tokenId)).to.equal(user2.address);
      expect(await entity.ownerOfEntity(entityAddress)).to.equal(
        user2.address
      );
    });

    it("New owner should be able to update metadata after transfer", async function () {
      const { entity, user1, user2 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmOriginal"
      );
      const tokenId = BigInt(entityAddress);

      await entity
        .connect(user1)
        .transferFrom(user1.address, user2.address, tokenId);

      await entity
        .connect(user2)
        .updateMetadata(entityAddress, "ipfs://QmNewOwner");

      expect(await entity.entityMetadataUri(entityAddress)).to.equal(
        "ipfs://QmNewOwner"
      );
    });

    it("Old owner should not be able to update metadata after transfer", async function () {
      const { entity, user1, user2 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "ipfs://QmOriginal"
      );
      const tokenId = BigInt(entityAddress);

      await entity
        .connect(user1)
        .transferFrom(user1.address, user2.address, tokenId);

      await expect(
        entity
          .connect(user1)
          .updateMetadata(entityAddress, "ipfs://QmShouldFail")
      ).to.be.revertedWith("Not entity owner");
    });
  });
});

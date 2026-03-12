import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

function randomNonce(): string {
  return ethers.hexlify(ethers.randomBytes(32));
}

async function deployEntity() {
  const [owner, user1, user2] = await ethers.getSigners();

  // Deploy ERC2771Forwarder
  const forwarder = await ethers.deployContract("ForwarderHelper", [
    "SupplyChainForwarder",
  ]);
  const forwarderAddr = await forwarder.getAddress();

  // Deploy EntityAccount implementation (used as clone template)
  const entityAccountImpl = await ethers.deployContract("EntityAccount");

  // Deploy Entity implementation + UUPS proxy
  const Entity = await ethers.getContractFactory("Entity");
  const entityImpl = await Entity.deploy(forwarderAddr);

  const initData = Entity.interface.encodeFunctionData("initialize", [
    await entityAccountImpl.getAddress(),
  ]);

  const proxy = await ethers.deployContract("UUPSProxy", [
    await entityImpl.getAddress(),
    initData,
  ]);

  const entity = Entity.attach(await proxy.getAddress());

  return { entity, entityAccountImpl, forwarder, owner, user1, user2 };
}

async function registerEntity(
  entity: any,
  signer: any,
  name: string,
  metadataUri: string,
  nonce?: string,
  peerUrl: string = ""
) {
  const salt = nonce || randomNonce();
  const entityAddress = await entity
    .connect(signer)
    .register.staticCall(salt, name, metadataUri, peerUrl);
  const tx = await entity.connect(signer).register(salt, name, metadataUri, peerUrl);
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

    it("Should set the trusted forwarder", async function () {
      const { entity, forwarder } = await deployEntity();
      expect(await entity.trustedForwarder()).to.equal(
        await forwarder.getAddress()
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
        "Flour Mill",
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
        "Flour Mill",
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
        "Flour Mill",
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

      await registerEntity(entity, user1, "Factory", "ipfs://QmFactory");
      await registerEntity(entity, user1, "Warehouse", "ipfs://QmWarehouse");

      expect(await entity.balanceOf(user1.address)).to.equal(2n);
    });

    it("Should emit EntityRegistered event with name", async function () {
      const { entity, user1 } = await deployEntity();
      const nonce = randomNonce();

      // Get predicted address via staticCall
      const entityAddress = await entity
        .connect(user1)
        .register.staticCall(nonce, "Test Entity", "ipfs://QmTest", "");

      await expect(
        entity.connect(user1).register(nonce, "Test Entity", "ipfs://QmTest", "")
      )
        .to.emit(entity, "EntityRegistered")
        .withArgs(
          user1.address,
          entityAddress,
          "Test Entity",
          "ipfs://QmTest",
          ""
        );
    });

    it("Should revert when using the same nonce twice", async function () {
      const { entity, user1 } = await deployEntity();
      const nonce = randomNonce();

      await registerEntity(entity, user1, "First", "ipfs://QmFirst", nonce);

      await expect(
        entity.connect(user1).register(nonce, "Second", "ipfs://QmSecond", "")
      ).to.be.revertedWith("Nonce already used");
    });
  });

  describe("predictEntityAddress", function () {
    it("Should predict the correct address before registration", async function () {
      const { entity, user1 } = await deployEntity();
      const nonce = randomNonce();

      const predicted = await entity.predictEntityAddress(nonce);
      const actual = await registerEntity(
        entity,
        user1,
        "Predicted",
        "ipfs://QmPredicted",
        nonce
      );

      expect(predicted).to.equal(actual);
    });

    it("Should return different addresses for different nonces", async function () {
      const { entity } = await deployEntity();
      const nonce1 = randomNonce();
      const nonce2 = randomNonce();

      const addr1 = await entity.predictEntityAddress(nonce1);
      const addr2 = await entity.predictEntityAddress(nonce2);

      expect(addr1).to.not.equal(addr2);
    });
  });

  describe("isNonceUsed", function () {
    it("Should return false for unused nonce", async function () {
      const { entity } = await deployEntity();
      const nonce = randomNonce();

      expect(await entity.isNonceUsed(nonce)).to.equal(false);
    });

    it("Should return true after nonce is used for registration", async function () {
      const { entity, user1 } = await deployEntity();
      const nonce = randomNonce();

      await registerEntity(entity, user1, "Entity", "ipfs://QmEntity", nonce);

      expect(await entity.isNonceUsed(nonce)).to.equal(true);
    });
  });

  describe("Metadata", function () {
    it("Should allow entity owner to update metadata", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "Original",
        "ipfs://QmOriginal"
      );

      await entity
        .connect(user1)
        .updateMetadata(entityAddress, "Updated", "ipfs://QmUpdated", "");

      expect(await entity.entityMetadataUri(entityAddress)).to.equal(
        "ipfs://QmUpdated"
      );
    });

    it("Should emit EntityMetadataUpdated event with name", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "Original",
        "ipfs://QmOriginal"
      );

      await expect(
        entity
          .connect(user1)
          .updateMetadata(entityAddress, "Updated Name", "ipfs://QmUpdated", "")
      )
        .to.emit(entity, "EntityMetadataUpdated")
        .withArgs(entityAddress, "Updated Name", "ipfs://QmUpdated", "");
    });

    it("Should revert when non-owner tries to update metadata", async function () {
      const { entity, user1, user2 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "Original",
        "ipfs://QmOriginal"
      );

      await expect(
        entity
          .connect(user2)
          .updateMetadata(entityAddress, "Hacked", "ipfs://QmHacked", "")
      ).to.be.revertedWith("Not entity owner");
    });
  });

  describe("Query functions", function () {
    it("isRegisteredEntity should return true for registered entities", async function () {
      const { entity, user1 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "Entity",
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
        "Entity",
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
        "Supplier",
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
        "Original",
        "ipfs://QmOriginal"
      );
      const tokenId = BigInt(entityAddress);

      await entity
        .connect(user1)
        .transferFrom(user1.address, user2.address, tokenId);

      await entity
        .connect(user2)
        .updateMetadata(entityAddress, "New Owner", "ipfs://QmNewOwner", "");

      expect(await entity.entityMetadataUri(entityAddress)).to.equal(
        "ipfs://QmNewOwner"
      );
    });

    it("Old owner should not be able to update metadata after transfer", async function () {
      const { entity, user1, user2 } = await deployEntity();

      const entityAddress = await registerEntity(
        entity,
        user1,
        "Original",
        "ipfs://QmOriginal"
      );
      const tokenId = BigInt(entityAddress);

      await entity
        .connect(user1)
        .transferFrom(user1.address, user2.address, tokenId);

      await expect(
        entity
          .connect(user1)
          .updateMetadata(entityAddress, "Should Fail", "ipfs://QmShouldFail", "")
      ).to.be.revertedWith("Not entity owner");
    });
  });

  describe("ERC2771 Meta-transactions", function () {
    it("Should accept meta-transaction for register via forwarder", async function () {
      const { entity, forwarder, user1 } = await deployEntity();
      const entityAddr = await entity.getAddress();
      const forwarderAddr = await forwarder.getAddress();
      const nonce = randomNonce();

      // Build the calldata for register(nonce, "Meta Entity", "ipfs://QmMeta")
      const calldata = entity.interface.encodeFunctionData("register", [
        nonce,
        "Meta Entity",
        "ipfs://QmMeta",
        "",
      ]);

      // Get the forwarder nonce for user1
      const forwarderNonce = await forwarder.nonces(user1.address);

      // Build EIP-712 ForwardRequest
      const deadline = Math.floor(Date.now() / 1000) + 3600; // 1 hour
      const request = {
        from: user1.address,
        to: entityAddr,
        value: 0n,
        gas: 500000n,
        deadline: deadline,
        data: calldata,
        signature: "0x",
      };

      // Sign the EIP-712 typed data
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
        to: entityAddr,
        value: 0n,
        gas: 500000n,
        nonce: forwarderNonce,
        deadline: deadline,
        data: calldata,
      };

      const signature = await user1.signTypedData(domain, types, value);
      request.signature = signature;

      // Execute via forwarder (called by relayer/owner, not user1)
      const [, , relayer] = await ethers.getSigners();
      await forwarder.connect(relayer).execute(request);

      // user1 should now own an entity NFT
      expect(await entity.balanceOf(user1.address)).to.equal(1n);
    });

    it("Should accept meta-transaction for updateMetadata via forwarder", async function () {
      const { entity, forwarder, user1 } = await deployEntity();
      const entityAddr = await entity.getAddress();
      const forwarderAddr = await forwarder.getAddress();

      // First register directly
      const entityAddress = await registerEntity(
        entity,
        user1,
        "Direct Entity",
        "ipfs://QmDirect"
      );

      // Now update metadata via meta-tx
      const calldata = entity.interface.encodeFunctionData("updateMetadata", [
        entityAddress,
        "Meta Updated",
        "ipfs://QmMetaUpdated",
        "",
      ]);

      const forwarderNonce = await forwarder.nonces(user1.address);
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
        to: entityAddr,
        value: 0n,
        gas: 200000n,
        nonce: forwarderNonce,
        deadline: deadline,
        data: calldata,
      };

      const signature = await user1.signTypedData(domain, types, value);

      const [, , relayer] = await ethers.getSigners();
      await forwarder.connect(relayer).execute({
        from: user1.address,
        to: entityAddr,
        value: 0n,
        gas: 200000n,
        deadline: deadline,
        data: calldata,
        signature,
      });

      expect(await entity.entityMetadataUri(entityAddress)).to.equal(
        "ipfs://QmMetaUpdated"
      );
    });
  });
});

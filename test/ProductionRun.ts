import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

const KIND_ASSET = 1;
const CREATE_PRODUCTION = 6;
const BURN = { Defect: 0, SoldOffChain: 5, Disposed: 6 };

const b16 = () => ethers.hexlify(ethers.randomBytes(16));
const lotId = (productUuid: string, productionUuid: string) =>
  (BigInt(productUuid) << 128n) | BigInt(productionUuid);

async function deployProxy(name: string, ctorArgs: any[], initArgs: any[]) {
  const F = await ethers.getContractFactory(name);
  const impl = await F.deploy(...ctorArgs);
  const proxy = await ethers.deployContract("UUPSProxy", [
    await impl.getAddress(),
    F.interface.encodeFunctionData("initialize", initArgs),
  ]);
  return F.attach(await proxy.getAddress()) as any;
}

async function setup({ withFee = false } = {}) {
  const [owner, user, other] = await ethers.getSigners();
  const forwarder = await ethers.deployContract("ForwarderHelper", ["F"]);
  const fwd = await forwarder.getAddress();
  const account = await ethers.deployContract("EntityAccount");
  const entity = await deployProxy("Entity", [fwd], [await account.getAddress()]);
  const product = await deployProxy("Product", [fwd], [await entity.getAddress()]);
  const production = await deployProxy("Production", [fwd], [
    await entity.getAddress(),
    await product.getAddress(),
    259200n,
  ]);

  let token: any, processor: any;
  if (withFee) {
    token = await deployProxy("SupplyChainToken", [], []);
    processor = await deployProxy("PaymentProcessor", [], [await token.getAddress()]);
    await token.setApprovedBurner(await processor.getAddress(), true);
    await processor.setAuthorizedCaller(await production.getAddress(), true);
    await production.setPaymentProcessor(await processor.getAddress());
    await token.mint(user.address, 1000n, "INV-1");
  }

  const nonce = ethers.hexlify(ethers.randomBytes(32));
  const ent = await entity.connect(user).register.staticCall(nonce, "Farm", "ipfs://e", "");
  await entity.connect(user).register(nonce, "Farm", "ipfs://e", "");

  const newProduct = async (kind = 0) => {
    const uuid = b16();
    await product.connect(user).registerProduct(ent, uuid, "P", "ipfs://p");
    if (kind) await product.connect(user).setProductKind(ent, uuid, kind);
    return uuid;
  };

  const out = (productUuid: string, quantity = 100) => ({
    productUuid,
    productionUuid: b16(),
    quantity,
    metadataUri: "ipfs://lot",
    expirationDate: 0,
  });

  const run = (inputs: any[], outputs: any[], runUuid = b16()) =>
    production.connect(user).produceRun({ entity: ent, runUuid, inputs, outputs });

  /** Mint a lot from a run with no inputs and return its token id. */
  const lot = async (productUuid: string, quantity = 100) => {
    const o = out(productUuid, quantity);
    await run([], [o]);
    return lotId(productUuid, o.productionUuid);
  };

  return { owner, user, other, ent, product, production, token, processor, newProduct, out, run, lot };
}

const consume = (tokenId: bigint, amount: number) => ({
  tokenId,
  amount,
  consume: true,
  ingredientUuid: ethers.ZeroHash.slice(0, 34),
});
const use = (tokenId: bigint, amount: number) => ({ ...consume(tokenId, amount), consume: false });

describe("Production runs (multi-output, assets)", function () {
  describe("produceRun()", function () {
    it("consumes inputs and mints several output lots in one run", async function () {
      const s = await setup();
      const cherries = await s.newProduct();
      const [green, husk, waste] = [await s.newProduct(), await s.newProduct(), await s.newProduct()];
      const input = await s.lot(cherries, 1000);

      const outs = [s.out(green, 600), s.out(husk, 300), s.out(waste, 100)];
      const runUuid = b16();
      const tx = s.run([consume(input, 1000)], outs, runUuid);

      await expect(tx).to.emit(s.production, "RunExecuted");
      for (const o of outs) {
        const id = lotId(o.productUuid, o.productionUuid);
        await expect(tx)
          .to.emit(s.production, "RunOutputMinted")
          .withArgs(runUuid, id, s.ent, o.productionUuid, o.productUuid, o.quantity, o.metadataUri, 0);
        expect(await s.production.balanceOf(s.ent, id)).to.equal(BigInt(o.quantity));
      }
      expect(await s.production.balanceOf(s.ent, input)).to.equal(0n);
    });

    it("records the batch info used for expiry checks", async function () {
      const s = await setup();
      const p = await s.newProduct();
      const o = { ...s.out(p), expirationDate: 4102444800 };
      await s.run([], [o]);
      const info = await s.production.batchInfo(o.productionUuid);
      expect(info.producer).to.equal(s.ent);
      expect(info.expirationDate).to.equal(4102444800n);
    });

    it("uses an asset without burning it", async function () {
      const s = await setup();
      const machine = await s.lot(await s.newProduct(KIND_ASSET), 1);
      const beans = await s.lot(await s.newProduct(), 50);
      await s.run([use(machine, 1), consume(beans, 50)], [s.out(await s.newProduct(), 45)]);
      expect(await s.production.balanceOf(s.ent, machine)).to.equal(1n);
      expect(await s.production.balanceOf(s.ent, beans)).to.equal(0n);
    });

    it("refuses to consume an asset", async function () {
      const s = await setup();
      const tree = await s.lot(await s.newProduct(KIND_ASSET), 1);
      await expect(s.run([consume(tree, 1)], [s.out(await s.newProduct())]))
        .to.be.revertedWithCustomError(s.production, "AssetCannotBeConsumed")
        .withArgs(tree);
    });

    it("refuses to consume an asset through the single-output produce()", async function () {
      const s = await setup();
      const tree = await s.lot(await s.newProduct(KIND_ASSET), 1);
      await expect(
        s.production.connect(s.user).produce({
          entity: s.ent,
          productionUuid: b16(),
          productUuid: await s.newProduct(),
          quantity: 1,
          inputTokenIds: [tree],
          inputAmounts: [1],
          inputIngredientUuids: [b16()],
          metadataUri: "",
          expirationDate: 0,
        })
      ).to.be.revertedWithCustomError(s.production, "AssetCannotBeConsumed");
    });

    it("requires the entity to hold what it uses", async function () {
      const s = await setup();
      const crates = await s.lot(await s.newProduct(), 10);
      await expect(s.run([use(crates, 11)], [s.out(await s.newProduct())]))
        .to.be.revertedWithCustomError(s.production, "InsufficientBalanceForUse")
        .withArgs(crates);
    });

    it("checks uses before burning, so a lot can be both used and consumed", async function () {
      const s = await setup();
      const crates = await s.lot(await s.newProduct(), 10);
      // uses 10, loses 2: allowed, 8 left
      await s.run([use(crates, 10), consume(crates, 2)], [s.out(await s.newProduct())]);
      expect(await s.production.balanceOf(s.ent, crates)).to.equal(8n);
      // uses 8 then consumes 8: the use check sees 8 before the burn
      await s.run([use(crates, 8), consume(crates, 8)], [s.out(await s.newProduct())]);
      expect(await s.production.balanceOf(s.ent, crates)).to.equal(0n);
    });

    it("rejects a run without outputs, a zero quantity and a reused lot UUID", async function () {
      const s = await setup();
      const p = await s.newProduct();
      await expect(s.run([], [])).to.be.revertedWithCustomError(s.production, "EmptyRun");
      await expect(s.run([], [s.out(p, 0)])).to.be.revertedWithCustomError(
        s.production,
        "QuantityMustBePositive"
      );
      const o = s.out(p);
      await s.run([], [o]);
      await expect(s.run([], [o]))
        .to.be.revertedWithCustomError(s.production, "LotAlreadyExists")
        .withArgs(o.productionUuid);
    });

    it("rejects outputs of a product the entity does not own, and other callers", async function () {
      const s = await setup();
      await expect(s.run([], [s.out(b16())])).to.be.revertedWithCustomError(
        s.production,
        "ProductNotRegistered"
      );
      await expect(
        s.production
          .connect(s.other)
          .produceRun({ entity: s.ent, runUuid: b16(), inputs: [], outputs: [s.out(await s.newProduct())] })
      ).to.be.revertedWithCustomError(s.production, "NotEntityOwner");
    });

    it("keeps the run atomic when one output fails", async function () {
      const s = await setup();
      const input = await s.lot(await s.newProduct(), 10);
      await expect(
        s.run([consume(input, 10)], [s.out(await s.newProduct()), s.out(b16())])
      ).to.be.revertedWithCustomError(s.production, "ProductNotRegistered");
      expect(await s.production.balanceOf(s.ent, input)).to.equal(10n);
    });
  });

  describe("fees", function () {
    it("charges base + per-output price once per run; inputs are free", async function () {
      const s = await setup({ withFee: true });
      await s.processor.setActionPrice(CREATE_PRODUCTION, 3n);
      await s.processor.setActionUnitPrice(CREATE_PRODUCTION, 1n);
      const a = await s.lot(await s.newProduct(), 10); // 3 + 1
      const b = await s.lot(await s.newProduct(), 10); // 3 + 1
      expect(await s.token.balanceOf(s.user.address)).to.equal(992n);

      const tx = s.run(
        [consume(a, 10), consume(b, 10)],
        [s.out(await s.newProduct()), s.out(await s.newProduct()), s.out(await s.newProduct())]
      );
      await expect(tx)
        .to.emit(s.processor, "PaymentCollected")
        .withArgs(s.user.address, CREATE_PRODUCTION, 6n);
      expect(await s.token.balanceOf(s.user.address)).to.equal(986n);
    });

    it("charges the single-output produce() as one output", async function () {
      const s = await setup({ withFee: true });
      await s.processor.setActionPrice(CREATE_PRODUCTION, 3n);
      await s.processor.setActionUnitPrice(CREATE_PRODUCTION, 1n);
      await s.production.connect(s.user).produce({
        entity: s.ent,
        productionUuid: b16(),
        productUuid: await s.newProduct(),
        quantity: 1,
        inputTokenIds: [],
        inputAmounts: [],
        inputIngredientUuids: [],
        metadataUri: "",
        expirationDate: 0,
      });
      expect(await s.token.balanceOf(s.user.address)).to.equal(996n);
    });

    it("keeps today's price when no per-output price is set", async function () {
      const s = await setup({ withFee: true });
      await s.processor.setActionPrice(CREATE_PRODUCTION, 5n);
      await s.run([], [s.out(await s.newProduct()), s.out(await s.newProduct())]);
      expect(await s.token.balanceOf(s.user.address)).to.equal(995n);
    });

    it("lets only the owner set the per-output price", async function () {
      const s = await setup({ withFee: true });
      await expect(
        s.processor.connect(s.user).setActionUnitPrice(CREATE_PRODUCTION, 1n)
      ).to.be.revertedWithCustomError(s.processor, "OwnableUnauthorizedAccount");
    });
  });

  describe("burnLots()", function () {
    it("disposes of an asset", async function () {
      const s = await setup();
      const machine = await s.lot(await s.newProduct(KIND_ASSET), 1);
      await expect(
        s.production.connect(s.user).burnLots(s.ent, [machine], [1], BURN.Disposed, "scrapped")
      )
        .to.emit(s.production, "LotsBurned")
        .withArgs(s.ent, [machine], [1], BURN.Disposed, "scrapped");
      expect(await s.production.balanceOf(s.ent, machine)).to.equal(0n);
    });

    it("records a sale to a party that is not an entity", async function () {
      const s = await setup();
      const lot = await s.lot(await s.newProduct(), 100);
      await s.production.connect(s.user).burnLots(s.ent, [lot], [40], BURN.SoldOffChain, "");
      expect(await s.production.balanceOf(s.ent, lot)).to.equal(60n);
    });

    it("rejects other callers, mismatched arrays and more than the balance", async function () {
      const s = await setup();
      const lot = await s.lot(await s.newProduct(), 10);
      await expect(
        s.production.connect(s.other).burnLots(s.ent, [lot], [1], BURN.Defect, "")
      ).to.be.revertedWithCustomError(s.production, "NotEntityOwner");
      await expect(
        s.production.connect(s.user).burnLots(s.ent, [lot], [], BURN.Defect, "")
      ).to.be.revertedWithCustomError(s.production, "BurnLengthMismatch");
      await expect(
        s.production.connect(s.user).burnLots(s.ent, [lot], [11], BURN.Defect, "")
      ).to.be.revertedWithCustomError(s.production, "ERC1155InsufficientBalance");
    });
  });

  describe("product kind", function () {
    it("defaults to Goods and only the owning entity can change it", async function () {
      const s = await setup();
      const p = await s.newProduct();
      expect(await s.product.productKind(BigInt(p))).to.equal(0n);
      await expect(s.product.connect(s.user).setProductKind(s.ent, p, KIND_ASSET))
        .to.emit(s.product, "ProductKindSet")
        .withArgs(s.ent, p, KIND_ASSET);
      expect(await s.product.productKind(BigInt(p))).to.equal(1n);
      await expect(
        s.product.connect(s.other).setProductKind(s.ent, p, 0)
      ).to.be.revertedWithCustomError(s.product, "NotEntityOwner");
    });
  });
});

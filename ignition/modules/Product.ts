import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import EntityModule from "./Entity.js";

const ProductModule = buildModule("ProductModule", (m) => {
  const { entityProxy, forwarder } = m.useModule(EntityModule);

  const productImpl = m.contract("Product", [forwarder], {
    id: "ProductImplementation",
  });
  const initData = m.encodeFunctionCall(productImpl, "initialize", [
    entityProxy,
  ]);
  const productProxy = m.contract("UUPSProxy", [productImpl, initData], {
    id: "ProductProxy",
  });
  const product = m.contractAt("Product", productProxy, {
    id: "ProductContract",
  });

  return { productProxy, product };
});

export default ProductModule;

import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import EntityModule from "./Entity.js";
import ProductModule from "./Product.js";

const SupplyChainModule = buildModule("SupplyChainModule", (m) => {
  const { entityAccountImpl, entityProxy, entity, forwarder } =
    m.useModule(EntityModule);
  const { productProxy, product } = m.useModule(ProductModule);

  const escrowTimeout = m.getParameter("escrowTimeout", 259200n);

  const productionImpl = m.contract("Production", [forwarder], {
    id: "ProductionImplementation",
  });
  const initData = m.encodeFunctionCall(productionImpl, "initialize", [
    entityProxy,
    productProxy,
    escrowTimeout,
  ]);
  const productionProxy = m.contract(
    "UUPSProxy",
    [productionImpl, initData],
    { id: "ProductionProxy" },
  );
  const production = m.contractAt("Production", productionProxy, {
    id: "ProductionContract",
  });

  return {
    forwarder,
    entityAccountImpl,
    entity,
    entityProxy,
    product,
    productProxy,
    production,
    productionProxy,
  };
});

export default SupplyChainModule;

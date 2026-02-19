import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import EntityModule from "./Entity.js";

const SupplyChainModule = buildModule("SupplyChainModule", (m) => {
  const { entityAccountImpl, entityProxy, entity } =
    m.useModule(EntityModule);

  const escrowTimeout = m.getParameter("escrowTimeout", 259200n);

  const productionImpl = m.contract("Production", [], {
    id: "ProductionImplementation",
  });
  const initData = m.encodeFunctionCall(productionImpl, "initialize", [
    entityProxy,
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

  return { entityAccountImpl, entity, entityProxy, production, productionProxy };
});

export default SupplyChainModule;

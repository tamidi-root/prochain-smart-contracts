import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeProductionModule = buildModule("UpgradeProductionModule", (m) => {
  const proxyAddress = m.getParameter("productionProxyAddress");
  const proxy = m.contractAt("Production", proxyAddress, {
    id: "ProductionProxy",
  });

  const newImpl = m.contract("Production", [], { id: "ProductionV2" });
  m.call(proxy, "upgradeToAndCall", [newImpl, "0x"]);

  return { newImpl };
});

export default UpgradeProductionModule;

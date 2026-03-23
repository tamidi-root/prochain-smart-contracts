import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeProductionV3Module = buildModule(
  "UpgradeProductionV3Module",
  (m) => {
    const proxyAddress = m.getParameter("productionProxyAddress");
    const forwarderAddress = m.getParameter("forwarderAddress");

    const proxy = m.contractAt("Production", proxyAddress, {
      id: "ProductionProxy",
    });
    const newImpl = m.contract("Production", [forwarderAddress], {
      id: "ProductionV3",
    });
    m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
      id: "UpgradeProduction",
    });

    return { newImpl };
  },
);

export default UpgradeProductionV3Module;

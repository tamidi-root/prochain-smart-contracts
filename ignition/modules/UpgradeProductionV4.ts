import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeProductionV4Module = buildModule(
  "UpgradeProductionV4Module",
  (m) => {
    const proxyAddress = m.getParameter("productionProxyAddress");
    const forwarderAddress = m.getParameter("forwarderAddress");

    const proxy = m.contractAt("Production", proxyAddress, {
      id: "ProductionProxy",
    });
    const newImpl = m.contract("Production", [forwarderAddress], {
      id: "ProductionV4",
    });
    m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
      id: "UpgradeProduction",
    });

    return { newImpl };
  },
);

export default UpgradeProductionV4Module;

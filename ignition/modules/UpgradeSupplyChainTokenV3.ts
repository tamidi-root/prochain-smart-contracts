import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeSupplyChainTokenV3Module = buildModule(
  "UpgradeSupplyChainTokenV3Module",
  (m) => {
    const proxyAddress = m.getParameter("tokenProxyAddress");

    const proxy = m.contractAt("SupplyChainToken", proxyAddress, {
      id: "TokenProxy",
    });
    const newImpl = m.contract("SupplyChainToken", [], {
      id: "SupplyChainTokenV3",
    });
    m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
      id: "UpgradeToken",
    });

    return { newImpl };
  },
);

export default UpgradeSupplyChainTokenV3Module;

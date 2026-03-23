import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeSupplyChainTokenV4Module = buildModule(
  "UpgradeSupplyChainTokenV4Module",
  (m) => {
    const proxyAddress = m.getParameter("tokenProxyAddress");

    const proxy = m.contractAt("SupplyChainToken", proxyAddress, {
      id: "TokenProxy",
    });
    const newImpl = m.contract("SupplyChainToken", [], {
      id: "SupplyChainTokenV4",
    });
    m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
      id: "UpgradeToken",
    });

    return { newImpl };
  },
);

export default UpgradeSupplyChainTokenV4Module;

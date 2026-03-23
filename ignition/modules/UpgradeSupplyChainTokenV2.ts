import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeSupplyChainTokenV2Module = buildModule(
  "UpgradeSupplyChainTokenV2Module",
  (m) => {
    const proxyAddress = m.getParameter("tokenProxyAddress");

    const proxy = m.contractAt("SupplyChainToken", proxyAddress, {
      id: "TokenProxy",
    });
    const newImpl = m.contract("SupplyChainToken", [], {
      id: "SupplyChainTokenV2",
    });
    m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
      id: "UpgradeToken",
    });

    return { newImpl };
  },
);

export default UpgradeSupplyChainTokenV2Module;

import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeProductModule = buildModule("UpgradeProductModule", (m) => {
  const proxyAddress = m.getParameter("productProxyAddress");
  const forwarderAddress = m.getParameter("forwarderAddress");

  const proxy = m.contractAt("Product", proxyAddress, {
    id: "ProductProxy",
  });
  const newImpl = m.contract("Product", [forwarderAddress], {
    id: "ProductV2",
  });
  m.call(proxy, "upgradeToAndCall", [newImpl, "0x"]);

  return { newImpl };
});

export default UpgradeProductModule;

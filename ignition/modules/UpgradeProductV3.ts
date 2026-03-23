import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeProductV3Module = buildModule("UpgradeProductV3Module", (m) => {
  const proxyAddress = m.getParameter("productProxyAddress");
  const forwarderAddress = m.getParameter("forwarderAddress");

  const proxy = m.contractAt("Product", proxyAddress, {
    id: "ProductProxy",
  });
  const newImpl = m.contract("Product", [forwarderAddress], {
    id: "ProductV3",
  });
  m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
    id: "UpgradeProduct",
  });

  return { newImpl };
});

export default UpgradeProductV3Module;

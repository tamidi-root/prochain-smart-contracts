import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeEntityV5Module = buildModule("UpgradeEntityV5Module", (m) => {
  const proxyAddress = m.getParameter("entityProxyAddress");
  const forwarderAddress = m.getParameter("forwarderAddress");

  const proxy = m.contractAt("Entity", proxyAddress, { id: "EntityProxy" });
  const newImpl = m.contract("Entity", [forwarderAddress], {
    id: "EntityV5",
  });
  m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
    id: "UpgradeEntity",
  });

  return { newImpl };
});

export default UpgradeEntityV5Module;

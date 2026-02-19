import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeEntityModule = buildModule("UpgradeEntityModule", (m) => {
  const proxyAddress = m.getParameter("entityProxyAddress");
  const proxy = m.contractAt("Entity", proxyAddress, { id: "EntityProxy" });

  const newImpl = m.contract("Entity", [], { id: "EntityV2" });
  m.call(proxy, "upgradeToAndCall", [newImpl, "0x"]);

  return { newImpl };
});

export default UpgradeEntityModule;

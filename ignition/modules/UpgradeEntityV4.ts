import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeEntityV4Module = buildModule("UpgradeEntityV4Module", (m) => {
  const proxyAddress = m.getParameter("entityProxyAddress");
  const forwarderAddress = m.getParameter("forwarderAddress");
  const paymentProcessorAddress = m.getParameter("paymentProcessorAddress");

  const proxy = m.contractAt("Entity", proxyAddress, { id: "EntityProxy" });
  const newImpl = m.contract("Entity", [forwarderAddress], {
    id: "EntityV4",
  });
  const upgrade = m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
    id: "UpgradeEntity",
  });
  m.call(proxy, "setPaymentProcessor", [paymentProcessorAddress], {
    id: "SetPaymentProcessor",
    after: [upgrade],
  });

  return { newImpl };
});

export default UpgradeEntityV4Module;

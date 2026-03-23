import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeProductV2Module = buildModule("UpgradeProductV2Module", (m) => {
  const proxyAddress = m.getParameter("productProxyAddress");
  const forwarderAddress = m.getParameter("forwarderAddress");
  const paymentProcessorAddress = m.getParameter("paymentProcessorAddress");

  const proxy = m.contractAt("Product", proxyAddress, {
    id: "ProductProxy",
  });
  const newImpl = m.contract("Product", [forwarderAddress], {
    id: "ProductV2",
  });
  const upgrade = m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
    id: "UpgradeProduct",
  });
  m.call(proxy, "setPaymentProcessor", [paymentProcessorAddress], {
    id: "SetPaymentProcessor",
    after: [upgrade],
  });

  return { newImpl };
});

export default UpgradeProductV2Module;

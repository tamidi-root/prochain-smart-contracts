import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradeProductionV2Module = buildModule(
  "UpgradeProductionV2Module",
  (m) => {
    const proxyAddress = m.getParameter("productionProxyAddress");
    const forwarderAddress = m.getParameter("forwarderAddress");
    const paymentProcessorAddress = m.getParameter("paymentProcessorAddress");

    const proxy = m.contractAt("Production", proxyAddress, {
      id: "ProductionProxy",
    });
    const newImpl = m.contract("Production", [forwarderAddress], {
      id: "ProductionV2",
    });
    const upgrade = m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
      id: "UpgradeProduction",
    });
    m.call(proxy, "setPaymentProcessor", [paymentProcessorAddress], {
      id: "SetPaymentProcessor",
      after: [upgrade],
    });

    return { newImpl };
  },
);

export default UpgradeProductionV2Module;

import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const UpgradePaymentProcessorV2Module = buildModule(
  "UpgradePaymentProcessorV2Module",
  (m) => {
    const proxyAddress = m.getParameter("processorProxyAddress");

    const proxy = m.contractAt("PaymentProcessor", proxyAddress, {
      id: "ProcessorProxy",
    });
    const newImpl = m.contract("PaymentProcessor", [], {
      id: "PaymentProcessorV2",
    });
    m.call(proxy, "upgradeToAndCall", [newImpl, "0x"], {
      id: "UpgradeProcessor",
    });

    return { newImpl };
  },
);

export default UpgradePaymentProcessorV2Module;

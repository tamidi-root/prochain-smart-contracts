import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import SupplyChainTokenModule from "./SupplyChainToken.js";

const PaymentProcessorModule = buildModule("PaymentProcessorModule", (m) => {
  const { tokenProxy } = m.useModule(SupplyChainTokenModule);

  const processorImpl = m.contract("PaymentProcessor", [], {
    id: "PaymentProcessorImplementation",
  });
  const initData = m.encodeFunctionCall(processorImpl, "initialize", [
    tokenProxy,
  ]);
  const processorProxy = m.contract("UUPSProxy", [processorImpl, initData], {
    id: "PaymentProcessorProxy",
  });
  const processor = m.contractAt("PaymentProcessor", processorProxy, {
    id: "PaymentProcessorContract",
  });

  return { processorProxy, processor };
});

export default PaymentProcessorModule;

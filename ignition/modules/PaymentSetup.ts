import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import SupplyChainTokenModule from "./SupplyChainToken.js";
import PaymentProcessorModule from "./PaymentProcessor.js";
import SupplyChainModule from "./SupplyChain.js";

const PaymentSetupModule = buildModule("PaymentSetupModule", (m) => {
  const { token } = m.useModule(SupplyChainTokenModule);
  const { processor, processorProxy } = m.useModule(PaymentProcessorModule);
  const { entity, entityProxy, product, productProxy, production, productionProxy } =
    m.useModule(SupplyChainModule);

  // Prices (in token units, configurable via parameters)
  const registerEntityPrice = m.getParameter("registerEntityPrice", 0n);
  const registerProductPrice = m.getParameter("registerProductPrice", 0n);
  const createOrderPrice = m.getParameter("createOrderPrice", 0n);
  const fulfillOrderPrice = m.getParameter("fulfillOrderPrice", 0n);

  // 1. Approve PaymentProcessor as burner on token
  m.call(token, "setApprovedBurner", [processorProxy, true], {
    id: "ApproveProcessorAsBurner",
  });

  // 2. Authorize Entity, Product, Production as callers on processor
  m.call(processor, "setAuthorizedCaller", [entityProxy, true], {
    id: "AuthorizeEntity",
  });
  m.call(processor, "setAuthorizedCaller", [productProxy, true], {
    id: "AuthorizeProduct",
  });
  m.call(processor, "setAuthorizedCaller", [productionProxy, true], {
    id: "AuthorizeProduction",
  });

  // 3. Set action prices
  m.call(processor, "setActionPrice", [0, registerEntityPrice], {
    id: "SetRegisterEntityPrice",
  });
  m.call(processor, "setActionPrice", [1, registerProductPrice], {
    id: "SetRegisterProductPrice",
  });
  m.call(processor, "setActionPrice", [2, createOrderPrice], {
    id: "SetCreateOrderPrice",
  });
  m.call(processor, "setActionPrice", [3, fulfillOrderPrice], {
    id: "SetFulfillOrderPrice",
  });

  // 4. Set payment processor on domain contracts
  m.call(entity, "setPaymentProcessor", [processorProxy], {
    id: "SetEntityPaymentProcessor",
  });
  m.call(product, "setPaymentProcessor", [processorProxy], {
    id: "SetProductPaymentProcessor",
  });
  m.call(production, "setPaymentProcessor", [processorProxy], {
    id: "SetProductionPaymentProcessor",
  });

  return { token, processor };
});

export default PaymentSetupModule;

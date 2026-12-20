import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Multi-output runs, assets and per-output fees.
 *
 * Order matters: Production calls PaymentProcessor.collectPaymentUnits and
 * Product.productKind, so those two are upgraded first.
 */
const UpgradeProductionRunsModule = buildModule(
  "UpgradeProductionRunsModule",
  (m) => {
    const forwarderAddress = m.getParameter("forwarderAddress");

    const processorProxy = m.contractAt(
      "PaymentProcessor",
      m.getParameter("processorProxyAddress"),
      { id: "ProcessorProxy" },
    );
    const processorImpl = m.contract("PaymentProcessor", [], {
      id: "PaymentProcessorV3",
    });
    const upgradeProcessor = m.call(
      processorProxy,
      "upgradeToAndCall",
      [processorImpl, "0x"],
      { id: "UpgradeProcessor" },
    );

    const productProxy = m.contractAt(
      "Product",
      m.getParameter("productProxyAddress"),
      { id: "ProductProxy" },
    );
    const productImpl = m.contract("Product", [forwarderAddress], {
      id: "ProductV4",
    });
    const upgradeProduct = m.call(
      productProxy,
      "upgradeToAndCall",
      [productImpl, "0x"],
      { id: "UpgradeProduct" },
    );

    const productionProxy = m.contractAt(
      "Production",
      m.getParameter("productionProxyAddress"),
      { id: "ProductionProxy" },
    );
    const productionImpl = m.contract("Production", [forwarderAddress], {
      id: "ProductionV5",
    });
    m.call(productionProxy, "upgradeToAndCall", [productionImpl, "0x"], {
      id: "UpgradeProduction",
      after: [upgradeProcessor, upgradeProduct],
    });

    return { processorImpl, productImpl, productionImpl };
  },
);

export default UpgradeProductionRunsModule;

import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const SupplyChainTokenModule = buildModule("SupplyChainTokenModule", (m) => {
  const tokenImpl = m.contract("SupplyChainToken", [], {
    id: "SupplyChainTokenImplementation",
  });
  const initData = m.encodeFunctionCall(tokenImpl, "initialize", []);
  const tokenProxy = m.contract("UUPSProxy", [tokenImpl, initData], {
    id: "SupplyChainTokenProxy",
  });
  const token = m.contractAt("SupplyChainToken", tokenProxy, {
    id: "SupplyChainTokenContract",
  });

  return { tokenProxy, token };
});

export default SupplyChainTokenModule;

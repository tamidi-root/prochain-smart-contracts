import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const SupplyChainTokenV2Module = buildModule("SupplyChainTokenV2Module", (m) => {
  const tokenImpl = m.contract("SupplyChainToken", [], {
    id: "SupplyChainTokenV2Implementation",
  });
  const initData = m.encodeFunctionCall(tokenImpl, "initialize", []);
  const tokenProxy = m.contract("UUPSProxy", [tokenImpl, initData], {
    id: "SupplyChainTokenV2Proxy",
  });
  const token = m.contractAt("SupplyChainToken", tokenProxy, {
    id: "SupplyChainTokenV2Contract",
  });

  return { tokenProxy, token };
});

export default SupplyChainTokenV2Module;

import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import EntityAccountModule from "./EntityAccount.js";

const EntityModule = buildModule("EntityModule", (m) => {
  const { entityAccountImpl } = m.useModule(EntityAccountModule);

  const entityImpl = m.contract("Entity", [], { id: "EntityImplementation" });
  const initData = m.encodeFunctionCall(entityImpl, "initialize", [
    entityAccountImpl,
  ]);
  const entityProxy = m.contract("UUPSProxy", [entityImpl, initData], {
    id: "EntityProxy",
  });
  const entity = m.contractAt("Entity", entityProxy, {
    id: "EntityContract",
  });

  return { entityAccountImpl, entityProxy, entity };
});

export default EntityModule;

import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import EntityAccountModule from "./EntityAccount.js";
import ForwarderModule from "./Forwarder.js";

const EntityModule = buildModule("EntityModule", (m) => {
  const { entityAccountImpl } = m.useModule(EntityAccountModule);
  const { forwarder } = m.useModule(ForwarderModule);

  const entityImpl = m.contract("Entity", [forwarder], {
    id: "EntityImplementation",
  });
  const initData = m.encodeFunctionCall(entityImpl, "initialize", [
    entityAccountImpl,
  ]);
  const entityProxy = m.contract("UUPSProxy", [entityImpl, initData], {
    id: "EntityProxy",
  });
  const entity = m.contractAt("Entity", entityProxy, {
    id: "EntityContract",
  });

  return { entityAccountImpl, entityProxy, entity, forwarder };
});

export default EntityModule;

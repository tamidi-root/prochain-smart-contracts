import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const EntityAccountModule = buildModule("EntityAccountModule", (m) => {
  const entityAccountImpl = m.contract("EntityAccount");
  return { entityAccountImpl };
});

export default EntityAccountModule;

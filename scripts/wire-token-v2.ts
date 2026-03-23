import { network } from "hardhat";

const { ethers } = await network.connect();

const NEW_TOKEN = "0x769e407516137f16517d9C5F2c91d09A972676bB";
const PROCESSOR = "0x988b7557749Fa726bDbDC4436B7d80BD96efD932";

const [deployer] = await ethers.getSigners();
console.log("Deployer:", deployer.address);

const token = await ethers.getContractAt("SupplyChainToken", NEW_TOKEN);
const processor = await ethers.getContractAt("PaymentProcessor", PROCESSOR);

// 1. Update processor to point to new token
console.log("Updating processor token...");
const tx1 = await processor.setToken(NEW_TOKEN);
await tx1.wait();
console.log("  tx:", tx1.hash);

// 2. Set processor as approved burner on new token
console.log("Setting processor as approved burner on new token...");
const tx2 = await token.setApprovedBurner(PROCESSOR, true);
await tx2.wait();
console.log("  tx:", tx2.hash);

// Verify
console.log("\n=== Verification ===");
console.log("Processor token:", await processor.token());
console.log("Processor is approved burner:", await token.approvedBurners(PROCESSOR));
console.log("Token owner:", await token.owner());
console.log("Minter:", await token.minter());
console.log("\nDone!");

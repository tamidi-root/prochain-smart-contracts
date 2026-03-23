import { network } from "hardhat";

const { ethers } = await network.connect();

const TOKEN = "0xaCD670Ef31C11f9EB1A7346F9605142e58df216D";
const PROCESSOR = "0x988b7557749Fa726bDbDC4436B7d80BD96efD932";
const ENTITY = "0x49a098f0590bdd9F9CC5c619dD6C58152B645F3d";
const PRODUCT = "0x83DB7d92A45cA40Ff037D56d6b0eb57876aF1df6";
const PRODUCTION = "0x9Fa6d8a566C21f8d30751344004884D0748a8709";

const [deployer] = await ethers.getSigners();
console.log("Deployer:", deployer.address);

const token = await ethers.getContractAt("SupplyChainToken", TOKEN);
const processor = await ethers.getContractAt("PaymentProcessor", PROCESSOR);

// Check and set approved burner
if (!(await token.approvedBurners(PROCESSOR))) {
    console.log("Setting approved burner...");
    const tx = await token.setApprovedBurner(PROCESSOR, true);
    await tx.wait();
    console.log("  tx:", tx.hash);
} else {
    console.log("Processor already approved as burner, skipping.");
}

// Check and authorize callers
for (const [name, addr] of [["Entity", ENTITY], ["Product", PRODUCT], ["Production", PRODUCTION]]) {
    if (!(await processor.authorizedCallers(addr))) {
        console.log(`Authorizing ${name}...`);
        const tx = await processor.setAuthorizedCaller(addr, true);
        await tx.wait();
        console.log("  tx:", tx.hash);
    } else {
        console.log(`${name} already authorized, skipping.`);
    }
}

// Verify
console.log("\n=== Verification ===");
console.log("Token decimals:", Number(await token.decimals()));
console.log("Processor is approved burner:", await token.approvedBurners(PROCESSOR));
console.log("Entity is authorized caller:", await processor.authorizedCallers(ENTITY));
console.log("Product is authorized caller:", await processor.authorizedCallers(PRODUCT));
console.log("Production is authorized caller:", await processor.authorizedCallers(PRODUCTION));
console.log("\nDone!");

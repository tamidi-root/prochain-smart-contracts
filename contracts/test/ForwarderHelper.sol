// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC2771Forwarder} from "@openzeppelin/contracts/metatx/ERC2771Forwarder.sol";

/// @dev Thin wrapper so Hardhat generates an artifact for ERC2771Forwarder.
contract ForwarderHelper is ERC2771Forwarder {
    constructor(string memory name) ERC2771Forwarder(name) {}
}

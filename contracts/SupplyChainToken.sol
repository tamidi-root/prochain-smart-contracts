// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC20/ERC20Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/// @title SupplyChainToken
/// @notice Non-transferable ERC20 token used as payment credits for supply chain actions.
///         Only the owner or the designated minter can mint. Only approved burners can burn.
contract SupplyChainToken is
    ERC20Upgradeable,
    OwnableUpgradeable,
    UUPSUpgradeable
{
    // ─── Errors ──────────────────────────────────────────────────────────

    error TransferNotAllowed();
    error NotApprovedBurner();
    error NotApprovedMinter();

    // ─── State variables (append-only for upgrade safety) ───────────────

    mapping(address => bool) public approvedBurners;
    address public minter;
    // ---- future state variables go below this line ----

    // ─── Events ─────────────────────────────────────────────────────────

    event TokensMinted(
        address indexed to,
        uint256 amount,
        string paymentReference
    );
    event BurnerApproved(address indexed burner, bool approved);
    event MinterUpdated(address indexed minter);

    // ─── Constructor / Initializer ──────────────────────────────────────

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize() public initializer {
        __ERC20_init("SupplyChainToken", "SCT");
        __Ownable_init(_msgSender());
        __UUPSUpgradeable_init();
    }

    /// @notice Returns 6 decimals (like USDC) instead of the default 18.
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    // ─── Admin functions ────────────────────────────────────────────────

    /// @notice Mint tokens to an address. Owner or the minter can call.
    function mint(
        address to,
        uint256 amount,
        string calldata ref
    ) external {
        if (msg.sender != owner() && msg.sender != minter)
            revert NotApprovedMinter();
        _mint(to, amount);
        emit TokensMinted(to, amount, ref);
    }

    /// @notice Set the minter address. Only owner can call.
    function setMinter(address _minter) external onlyOwner {
        minter = _minter;
        emit MinterUpdated(_minter);
    }

    /// @notice Set or revoke an approved burner.
    function setApprovedBurner(
        address burner,
        bool approved
    ) external onlyOwner {
        approvedBurners[burner] = approved;
        emit BurnerApproved(burner, approved);
    }

    // ─── Burn ───────────────────────────────────────────────────────────

    /// @notice Burn tokens from an account. Only approved burners can call.
    function burnFrom(address account, uint256 amount) external {
        if (!approvedBurners[msg.sender]) revert NotApprovedBurner();
        _burn(account, amount);
    }

    // ─── Transfer restriction ───────────────────────────────────────────

    /// @dev Override _update to block all transfers (only mint and burn allowed).
    function _update(
        address from,
        address to,
        uint256 value
    ) internal override {
        if (from != address(0) && to != address(0))
            revert TransferNotAllowed();
        super._update(from, to, value);
    }

    // ─── UUPS ───────────────────────────────────────────────────────────

    function _authorizeUpgrade(
        address newImplementation
    ) internal override onlyOwner {}
}

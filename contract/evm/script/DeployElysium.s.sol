// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/BridlePolicyVault.sol";

interface VmScript {
    function envAddress(string calldata) external view returns (address);
    function startBroadcast() external;
    function stopBroadcast() external;
}

contract DeployElysium {
    VmScript constant vm = VmScript(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external returns (BridlePolicyVault vault) {
        address admin = vm.envAddress("ELYSIUM_ADMIN");
        vm.startBroadcast();
        vault = new BridlePolicyVault(admin);
        vm.stopBroadcast();
    }
}

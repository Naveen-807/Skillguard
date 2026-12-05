// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/**
 * @title Create2Factory
 * @notice Minimal CREATE2 factory matching Sepolia's canonical 0x4e59... proxy for local tests.
 */
contract Create2Factory {
    event Deployed(address addr, bytes32 salt);

    function deploy(bytes memory initCode, bytes32 salt) external returns (address addr) {
        assembly {
            addr := create2(0, add(initCode, 0x20), mload(initCode), salt)
            if iszero(extcodesize(addr)) {
                revert(0, 0)
            }
        }
        emit Deployed(addr, salt);
    }
}

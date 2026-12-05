// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {TestERC20} from "@uniswap/v4-core/src/test/TestERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";

/**
 * @title V4LocalTestRig
 * @notice Test-only Hardhat helper compiling Uniswap v4 PoolManager, liquidity test router,
 *         and a local ERC20 for automated unit testing without external RPC dependencies.
 */
contract V4LocalTestRig {
    PoolManager public immutable manager;
    PoolModifyLiquidityTest public immutable modifyLiquidityRouter;
    TestERC20 public immutable token;

    constructor(address initialOwner) {
        manager = new PoolManager(initialOwner);
        modifyLiquidityRouter = new PoolModifyLiquidityTest(IPoolManager(address(manager)));
        token = new TestERC20(1_000_000 ether);
        token.transfer(initialOwner, 1_000_000 ether);
    }
}

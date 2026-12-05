// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IMsgSender} from "@uniswap/v4-periphery/src/interfaces/IMsgSender.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title SafeSwapAdapter
 * @notice Non-custodial Uniswap v4 adapter that exposes IMsgSender to AgentGuardHook
 *         and locks swap output settlement strictly to msg.sender (the Bloxchain Smart Account).
 */
contract SafeSwapAdapter is IUnlockCallback, IMsgSender, Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IPoolManager public immutable poolManager;
    address private _activeCaller;

    struct SwapCallbackData {
        address caller;
        PoolKey key;
        SwapParams params;
    }

    event GuardedSwapExecuted(
        address indexed account,
        bool zeroForOne,
        int256 amount0Delta,
        int256 amount1Delta
    );

    error ZeroAddress();
    error ZeroAmount();
    error OnlyPoolManager(address sender);
    error RefundFailed();

    constructor(IPoolManager _poolManager, address _owner) Ownable(_owner) {
        if (address(_poolManager) == address(0) || _owner == address(0)) revert ZeroAddress();
        poolManager = _poolManager;
    }

    function msgSender() external view override returns (address) {
        return _activeCaller;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /**
     * @notice Executes a Uniswap v4 swap where all outputs always settle directly to msg.sender.
     */
    function executeGuardedSwap(
        PoolKey calldata key,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96
    ) external payable nonReentrant whenNotPaused returns (int256 amount0Delta, int256 amount1Delta) {
        if (amountSpecified == 0) revert ZeroAmount();

        _activeCaller = msg.sender;
        BalanceDelta delta = abi.decode(
            poolManager.unlock(
                abi.encode(
                    SwapCallbackData({
                        caller: msg.sender,
                        key: key,
                        params: SwapParams({
                            zeroForOne: zeroForOne,
                            amountSpecified: amountSpecified,
                            sqrtPriceLimitX96: sqrtPriceLimitX96
                        })
                    })
                )
            ),
            (BalanceDelta)
        );
        _activeCaller = address(0);

        amount0Delta = delta.amount0();
        amount1Delta = delta.amount1();

        uint256 leftoverEth = address(this).balance;
        if (leftoverEth > 0) {
            (bool ok, ) = payable(msg.sender).call{value: leftoverEth}("");
            if (!ok) revert RefundFailed();
        }

        emit GuardedSwapExecuted(msg.sender, zeroForOne, amount0Delta, amount1Delta);
    }

    function unlockCallback(bytes calldata rawData) external override returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager(msg.sender);

        SwapCallbackData memory data = abi.decode(rawData, (SwapCallbackData));
        BalanceDelta delta = poolManager.swap(data.key, data.params, "");

        int256 d0 = delta.amount0();
        int256 d1 = delta.amount1();

        if (d0 < 0) _settleCurrency(data.key.currency0, data.caller, uint256(-d0));
        if (d1 < 0) _settleCurrency(data.key.currency1, data.caller, uint256(-d1));
        if (d0 > 0) poolManager.take(data.key.currency0, data.caller, uint256(d0));
        if (d1 > 0) poolManager.take(data.key.currency1, data.caller, uint256(d1));

        return abi.encode(delta);
    }

    function _settleCurrency(Currency currency, address payer, uint256 amount) internal {
        if (currency.isAddressZero()) {
            poolManager.settle{value: amount}();
        } else {
            poolManager.sync(currency);
            IERC20(Currency.unwrap(currency)).safeTransferFrom(payer, address(poolManager), amount);
            poolManager.settle();
        }
    }

    receive() external payable {}
}

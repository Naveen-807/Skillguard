// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseHook} from "@uniswap/v4-periphery/src/utils/BaseHook.sol";
import {IMsgSender} from "@uniswap/v4-periphery/src/interfaces/IMsgSender.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title AgentGuardHook
 * @notice Uniswap v4 beforeSwap guardrail hook enforcing per-account swap size caps
 *         and cooldown rate limits for governed AI agent smart accounts.
 */
contract AgentGuardHook is BaseHook, Ownable2Step, Pausable {
    struct GuardPolicy {
        uint256 maxSwapAmountWei;
        uint256 cooldownSeconds;
        bool enforced;
    }

    mapping(address => bool) public trustedRouters;
    mapping(address => GuardPolicy) public policies;
    mapping(address => uint256) public lastSwapAt;

    event TrustedRouterUpdated(address indexed router, bool allowed);
    event PolicyUpdated(
        address indexed account,
        uint256 maxSwapAmountWei,
        uint256 cooldownSeconds,
        bool enforced
    );
    event SwapGuardPassed(address indexed account, uint256 amountWei, uint256 timestamp);

    error ZeroAddress();
    error UnauthorizedPolicySetter(address caller, address account);
    error UntrustedRouter(address sender);
    error MaxSwapExceeded(address account, uint256 requested, uint256 maxAllowed);
    error CooldownActive(address account, uint256 nextAllowedAt);

    constructor(IPoolManager _poolManager, address _owner)
        BaseHook(_poolManager)
        Ownable(_owner)
    {
        if (_owner == address(0)) revert ZeroAddress();
    }

    function getHookPermissions() public pure override returns (Hooks.Permissions memory p) {
        p.beforeSwap = true;
    }

    function setTrustedRouter(address router, bool allowed) external onlyOwner {
        if (router == address(0)) revert ZeroAddress();
        trustedRouters[router] = allowed;
        emit TrustedRouterUpdated(router, allowed);
    }

    function setPolicy(
        address account,
        uint256 maxSwapWei,
        uint256 cooldownSec,
        bool enforced
    ) external {
        if (account == address(0)) revert ZeroAddress();
        if (msg.sender != owner() && msg.sender != account) {
            revert UnauthorizedPolicySetter(msg.sender, account);
        }
        policies[account] = GuardPolicy({
            maxSwapAmountWei: maxSwapWei,
            cooldownSeconds: cooldownSec,
            enforced: enforced
        });
        emit PolicyUpdated(account, maxSwapWei, cooldownSec, enforced);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function _beforeSwap(
        address sender,
        PoolKey calldata,
        SwapParams calldata params,
        bytes calldata
    ) internal override whenNotPaused returns (bytes4, BeforeSwapDelta, uint24) {
        if (!trustedRouters[sender]) revert UntrustedRouter(sender);
        address account = IMsgSender(sender).msgSender();
        if (account == address(0)) revert ZeroAddress();

        GuardPolicy memory pol = policies[account];
        if (pol.enforced) {
            uint256 absAmount = params.amountSpecified < 0
                ? uint256(-params.amountSpecified)
                : uint256(params.amountSpecified);

            if (absAmount > pol.maxSwapAmountWei) {
                revert MaxSwapExceeded(account, absAmount, pol.maxSwapAmountWei);
            }

            uint256 prev = lastSwapAt[account];
            uint256 nextAllowed = prev + pol.cooldownSeconds;
            if (prev != 0 && block.timestamp < nextAllowed) {
                revert CooldownActive(account, nextAllowed);
            }
            lastSwapAt[account] = block.timestamp;
            emit SwapGuardPassed(account, absAmount, block.timestamp);
        }

        return (BaseHook.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }
}

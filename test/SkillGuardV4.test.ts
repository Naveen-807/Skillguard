import assert from "node:assert/strict";
import hre from "hardhat";
import {
  encodeAbiParameters,
  encodeDeployData,
  getContractAddress,
  keccak256,
  pad,
  parseEther,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";

const BEFORE_SWAP_FLAG = 0x0080n;
const ALL_HOOK_MASK = 0x3fffn;
const MIN_SQRT_PRICE_LIMIT = 4295128740n;
const SQRT_PRICE_1_1 = 79228162514264337593543950336n;

function mineHookSalt(factory: Address, initCode: Hex): { salt: Hex; predicted: Address } {
  const bytecodeHash = keccak256(initCode);
  for (let i = 0n; i < 200_000n; i++) {
    const salt = pad(toHex(i), { size: 32 });
    const predicted = getContractAddress({
      from: factory,
      salt,
      bytecodeHash,
      opcode: "CREATE2",
    });
    if ((BigInt(predicted) & ALL_HOOK_MASK) === BEFORE_SWAP_FLAG) {
      return { salt, predicted };
    }
  }
  throw new Error("Could not mine BEFORE_SWAP hook salt within 200k iterations");
}

describe("SkillGuard Uniswap v4 Defense-in-Depth", function () {
  it("enforces bounded swap allow, cooldown revert, Trojan max-swap revert, and governed policy expansion", async function () {
    const [owner, trader, attacker] = await hre.viem.getWalletClients();
    const publicClient = await hre.viem.getPublicClient();

    // 1. Deploy local Uniswap v4 rig + Create2Factory + SafeSwapAdapter
    const rig = await hre.viem.deployContract("V4LocalTestRig", [owner.account.address]);
    const poolManagerAddr = await rig.read.manager();
    const modifyRouterAddr = await rig.read.modifyLiquidityRouter();
    const tokenAddr = await rig.read.token();

    const factory = await hre.viem.deployContract("Create2Factory", []);
    const adapter = await hre.viem.deployContract("SafeSwapAdapter", [
      poolManagerAddr,
      owner.account.address,
    ]);

    // 2. Mine CREATE2 salt for AgentGuardHook (beforeSwap flag = 0x0080)
    const hookArtifact = await hre.artifacts.readArtifact("AgentGuardHook");
    const initCode = encodeDeployData({
      abi: hookArtifact.abi,
      bytecode: hookArtifact.bytecode as Hex,
      args: [poolManagerAddr, owner.account.address],
    });
    const { salt, predicted } = mineHookSalt(factory.address, initCode);
    await factory.write.deploy([initCode, salt]);

    const hook = await hre.viem.getContractAt("AgentGuardHook", predicted);
    assert.equal((BigInt(hook.address) & ALL_HOOK_MASK) === BEFORE_SWAP_FLAG, true);

    // 3. Trust adapter & enforce policy for trader account
    await hook.write.setTrustedRouter([adapter.address, true]);
    await hook.write.setPolicy([trader.account.address, parseEther("0.01"), 15n, true]);

    // 4. Initialize ETH (currency0) / TestERC20 (currency1) pool & add liquidity
    const poolKey = {
      currency0: zeroAddress,
      currency1: tokenAddr,
      fee: 3000,
      tickSpacing: 60,
      hooks: hook.address,
    };

    const poolManager = await hre.viem.getContractAt(
      "@uniswap/v4-core/src/interfaces/IPoolManager.sol:IPoolManager",
      poolManagerAddr
    );
    await poolManager.write.initialize([poolKey, SQRT_PRICE_1_1]);

    const testToken = await hre.viem.getContractAt(
      "@uniswap/v4-core/src/test/TestERC20.sol:TestERC20",
      tokenAddr
    );
    await testToken.write.approve([modifyRouterAddr, parseEther("1000")]);

    const modifyRouter = await hre.viem.getContractAt(
      "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol:PoolModifyLiquidityTest",
      modifyRouterAddr
    );
    await modifyRouter.write.modifyLiquidity(
      [
        poolKey,
        {
          tickLower: -600,
          tickUpper: 600,
          liquidityDelta: parseEther("10"),
          salt: pad("0x00", { size: 32 }),
        },
        "0x",
      ],
      { value: parseEther("10") }
    );

    // 5. Outcome A: Allowed bounded swap (0.002 ETH -> token)
    const tokenBefore = await testToken.read.balanceOf([trader.account.address]);
    await adapter.write.executeGuardedSwap(
      [poolKey, true, -parseEther("0.002"), MIN_SQRT_PRICE_LIMIT],
      { account: trader.account, value: parseEther("0.002") }
    );
    const tokenAfter = await testToken.read.balanceOf([trader.account.address]);
    assert.equal(tokenAfter > tokenBefore, true, "Trader should receive swapped output tokens");
    assert.equal(
      await testToken.read.balanceOf([adapter.address]),
      0n,
      "Adapter must never retain user swap proceeds"
    );

    // 6. Outcome B: Cooldown block inside 15s window
    await assert.rejects(
      adapter.write.executeGuardedSwap(
        [poolKey, true, -parseEther("0.002"), MIN_SQRT_PRICE_LIMIT],
        { account: trader.account, value: parseEther("0.002") }
      ),
      /CooldownActive|WrappedError|reverted/i
    );

    // Advance block timestamp by 20 seconds
    const testClient = await hre.viem.getTestClient();
    await testClient.increaseTime({ seconds: 20 });
    await testClient.mine({ blocks: 1 });

    // 7. Outcome C: Trojan Swap (> 0.01 ETH cap) reverts in beforeSwap
    await assert.rejects(
      adapter.write.executeGuardedSwap(
        [poolKey, true, -parseEther("0.05"), MIN_SQRT_PRICE_LIMIT],
        { account: trader.account, value: parseEther("0.05") }
      ),
      /MaxSwapExceeded|WrappedError|reverted/i
    );

    // 8. Governance: Attacker cannot raise policy; trader (governed account) can after review
    await assert.rejects(
      hook.write.setPolicy([trader.account.address, parseEther("1"), 0n, true], {
        account: attacker.account,
      })
    );

    await hook.write.setPolicy([trader.account.address, parseEther("0.05"), 15n, true], {
      account: trader.account,
    });

    await adapter.write.executeGuardedSwap(
      [poolKey, true, -parseEther("0.05"), MIN_SQRT_PRICE_LIMIT],
      { account: trader.account, value: parseEther("0.05") }
    );
    assert.equal((await publicClient.getBalance({ address: adapter.address })) === 0n, true);
  });
});

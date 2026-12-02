import {
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it } from "vitest";
import {
  CONVEX_BOOSTER_ADDRESS,
  CURVE_META_REGISTRY_ADDRESS,
  STAKEDAO_CURVE_PROTOCOL_CONTROLLER_ADDRESS,
  YEARN_V2_CURVE_FACTORY_ADDRESS,
} from "../constants";
import { verifyCanonicalCurveLpTarget } from "./registry";

const POOL: Address = getAddress("0x971add32Ea87f10bD192671630be3BE8A11b8623");
const LP_TOKEN: Address = getAddress("0x971add32Ea87f10bD192671630be3BE8A11b8623");
const COIN0: Address = getAddress("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const COIN1: Address = getAddress("0xf939E0A03FB07F59A73314E73794Be0E57ac1b4E");
const GAUGE: Address = getAddress("0x3333333333333333333333333333333333333333");
const SD_VAULT: Address = getAddress("0x4444444444444444444444444444444444444444");
const CVX_REWARDS: Address = getAddress("0x5555555555555555555555555555555555555555");
const SPOOF_VAULT: Address = getAddress("0x6666666666666666666666666666666666666666");

const DISPATCH_ABI = parseAbi([
  "function get_pool_from_lp_token(address lp) view returns (address)",
  "function get_n_coins(address pool) view returns (uint256)",
  "function get_coins(address pool) view returns (address[8])",
  "function get_gauge(address pool) view returns (address)",
  "function lp_token() view returns (address)",
  "function gauge() view returns (address)",
  "function token() view returns (address)",
  "function stakingToken() view returns (address)",
  "function pid() view returns (uint256)",
  "function stored_rates() view returns (uint256[])",
  "function vault(address gauge) view returns (address)",
  "function latestStandardVaultFromGauge(address gauge) view returns (address)",
  "function poolInfo(uint256 pid) view returns (address lptoken, address token, address gauge, address crvRewards, address stash, bool shutdown)",
]);

function createMockClient(
  handler: (target: Address, fn: string, args: readonly unknown[]) => Hex | null,
): Pick<PublicClient, "readContract"> {
  const readContract = async (params: {
    address: Address;
    functionName: string;
    args?: readonly unknown[];
  }) => {
    if (params.functionName === "aggregate3") {
      const calls = params.args?.[0] as Array<{
        target: Address;
        callData: Hex;
      }>;
      return calls.map((c) => {
        const decoded = decodeFunctionData({
          abi: DISPATCH_ABI,
          data: c.callData,
        });
        const res = handler(
          getAddress(c.target),
          decoded.functionName,
          decoded.args ?? [],
        );
        return res
          ? { success: true, returnData: res }
          : { success: false, returnData: "0x" as Hex };
      });
    }
    if (
      getAddress(params.address) === CURVE_META_REGISTRY_ADDRESS &&
      params.functionName === "get_pool_from_lp_token"
    ) {
      const lp = getAddress(params.args?.[0] as Address);
      return lp === LP_TOKEN ? POOL : zeroAddress;
    }
    return zeroAddress;
  };

  return { readContract } as unknown as Pick<PublicClient, "readContract">;
}

function defaultMetaHandler(
  target: Address,
  fn: string,
  args: readonly unknown[],
): Hex | null {
  if (target === CURVE_META_REGISTRY_ADDRESS) {
    if (fn === "get_pool_from_lp_token") {
      const lp = getAddress(args[0] as Address);
      return encodeFunctionResult({
        abi: DISPATCH_ABI,
        functionName: "get_pool_from_lp_token",
        result: lp === LP_TOKEN ? POOL : zeroAddress,
      });
    }
    if (fn === "get_n_coins") {
      return encodeFunctionResult({
        abi: DISPATCH_ABI,
        functionName: "get_n_coins",
        result: 2n,
      });
    }
    if (fn === "get_coins") {
      return encodeFunctionResult({
        abi: DISPATCH_ABI,
        functionName: "get_coins",
        result: [
          COIN0,
          COIN1,
          zeroAddress,
          zeroAddress,
          zeroAddress,
          zeroAddress,
          zeroAddress,
          zeroAddress,
        ],
      });
    }
    if (fn === "get_gauge") {
      return encodeFunctionResult({
        abi: DISPATCH_ABI,
        functionName: "get_gauge",
        result: GAUGE,
      });
    }
  }
  if (target === POOL && fn === "stored_rates") {
    return encodeFunctionResult({
      abi: DISPATCH_ABI,
      functionName: "stored_rates",
      result: [10n ** 30n, 10n ** 18n],
    });
  }
  return null;
}

describe("verifyCanonicalCurveLpTarget", () => {
  it("verifies a direct StableSwap-NG LP token", async () => {
    const client = createMockClient(defaultMetaHandler);
    const verified = await verifyCanonicalCurveLpTarget(client, LP_TOKEN);
    expect(verified).toEqual({
      token: LP_TOKEN,
      kind: "lp",
      pool: POOL,
      lpToken: LP_TOKEN,
      gauge: GAUGE,
      nCoins: 2,
      coins: [COIN0, COIN1],
      isStableSwapNg: true,
    });
  });

  it("verifies a canonical Stake DAO vault and rejects a spoofed vault", async () => {
    const client = createMockClient((target, fn, args) => {
      const base = defaultMetaHandler(target, fn, args);
      if (base) return base;
      if ((target === SD_VAULT || target === SPOOF_VAULT) && fn === "token") {
        return encodeFunctionResult({
          abi: DISPATCH_ABI,
          functionName: "token",
          result: LP_TOKEN,
        });
      }
      if (target === STAKEDAO_CURVE_PROTOCOL_CONTROLLER_ADDRESS && fn === "vault") {
        return encodeFunctionResult({
          abi: DISPATCH_ABI,
          functionName: "vault",
          result: SD_VAULT,
        });
      }
      if (
        target === YEARN_V2_CURVE_FACTORY_ADDRESS &&
        fn === "latestStandardVaultFromGauge"
      ) {
        return encodeFunctionResult({
          abi: DISPATCH_ABI,
          functionName: "latestStandardVaultFromGauge",
          result: zeroAddress,
        });
      }
      return null;
    });

    const verified = await verifyCanonicalCurveLpTarget(client, SD_VAULT);
    expect(verified?.kind).toBe("stakedao");
    expect(verified?.pool).toBe(POOL);

    const spoofed = await verifyCanonicalCurveLpTarget(client, SPOOF_VAULT);
    expect(spoofed).toBeNull();
  });

  it("verifies a canonical Convex rewards contract via Booster.poolInfo", async () => {
    const client = createMockClient((target, fn, args) => {
      const base = defaultMetaHandler(target, fn, args);
      if (base) return base;
      if (target === CVX_REWARDS && fn === "stakingToken") {
        return encodeFunctionResult({
          abi: DISPATCH_ABI,
          functionName: "stakingToken",
          result: LP_TOKEN,
        });
      }
      if (target === CVX_REWARDS && fn === "pid") {
        return encodeFunctionResult({
          abi: DISPATCH_ABI,
          functionName: "pid",
          result: 42n,
        });
      }
      if (target === CONVEX_BOOSTER_ADDRESS && fn === "poolInfo") {
        return encodeFunctionResult({
          abi: DISPATCH_ABI,
          functionName: "poolInfo",
          result: [LP_TOKEN, zeroAddress, GAUGE, CVX_REWARDS, zeroAddress, false],
        });
      }
      return null;
    });

    const verified = await verifyCanonicalCurveLpTarget(client, CVX_REWARDS);
    expect(verified?.kind).toBe("convex");
    expect(verified?.convexPid).toBe(42);
  });
});

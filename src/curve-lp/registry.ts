import {
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  CONVEX_BOOSTER_ADDRESS,
  CURVE_META_REGISTRY_ADDRESS,
  MAINNET_MULTICALL3_ADDRESS,
  STAKEDAO_CURVE_PROTOCOL_CONTROLLER_ADDRESS,
  YEARN_V2_CURVE_FACTORY_ADDRESS,
} from "../constants";

export type CurveLpWrapperKind =
  | "lp"
  | "curve-gauge"
  | "stakedao"
  | "convex"
  | "yearn-v2";

export interface VerifiedCurveLpTarget {
  /** Input address that was verified. */
  token: Address;
  /** Wrapper kind verified against canonical on-chain registries. */
  kind: CurveLpWrapperKind;
  /** Underlying Curve pool address. */
  pool: Address;
  /** Underlying Curve LP token address. */
  lpToken: Address;
  /** Canonical Curve liquidity gauge address (when available). */
  gauge?: Address;
  /** Convex pool ID (for `kind === "convex"`). */
  convexPid?: number;
  /** Number of coins in the Curve pool. */
  nCoins: number;
  /** Pool coin addresses. */
  coins: Address[];
  /** Whether the pool uses StableSwap-NG `uint256[]` ABI (`true`) or legacy `uint256[2]` ABI (`false`). */
  isStableSwapNg: boolean;
}

const MULTICALL3_ABI = parseAbi([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
]);

const CURVE_META_REGISTRY_ABI = parseAbi([
  "function get_pool_from_lp_token(address lp) view returns (address)",
  "function get_n_coins(address pool) view returns (uint256)",
  "function get_coins(address pool) view returns (address[8])",
  "function get_gauge(address pool) view returns (address)",
]);

const PROBE_ABI = parseAbi([
  "function lp_token() view returns (address)",
  "function gauge() view returns (address)",
  "function token() view returns (address)",
  "function curveToken() view returns (address)",
  "function stakingToken() view returns (address)",
  "function pid() view returns (uint256)",
  "function stored_rates() view returns (uint256[])",
]);

const STAKEDAO_CONTROLLER_ABI = parseAbi([
  "function vault(address gauge) view returns (address)",
]);

const CONVEX_BOOSTER_ABI = parseAbi([
  "function poolInfo(uint256 pid) view returns (address lptoken, address token, address gauge, address crvRewards, address stash, bool shutdown)",
]);

const YEARN_CURVE_FACTORY_ABI = parseAbi([
  "function latestStandardVaultFromGauge(address gauge) view returns (address)",
]);

function isNonZero(addr: Address | undefined): addr is Address {
  return Boolean(addr && addr.toLowerCase() !== zeroAddress);
}

/**
 * Verifies an arbitrary Ethereum mainnet token address against canonical
 * on-chain registries (Curve MetaRegistry, Stake DAO Curve ProtocolController,
 * Convex Booster, Yearn V2 Curve Factory) via Multicall3.
 *
 * Returns `null` if the address is not a canonical 2-coin Curve LP or verified
 * gauge/wrapper.
 */
export async function verifyCanonicalCurveLpTarget(
  client: Pick<PublicClient, "readContract">,
  targetAddress: Address,
  blockNumber?: bigint,
): Promise<VerifiedCurveLpTarget | null> {
  const token = getAddress(targetAddress);

  // Step 1: Probe wrapper getters + direct Curve MetaRegistry lookup in 1 Multicall3.
  const step1Calls = [
    {
      target: CURVE_META_REGISTRY_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: CURVE_META_REGISTRY_ABI,
        functionName: "get_pool_from_lp_token",
        args: [token],
      }),
    },
    {
      target: token,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: PROBE_ABI,
        functionName: "lp_token",
      }),
    },
    {
      target: token,
      allowFailure: true,
      callData: encodeFunctionData({ abi: PROBE_ABI, functionName: "gauge" }),
    },
    {
      target: token,
      allowFailure: true,
      callData: encodeFunctionData({ abi: PROBE_ABI, functionName: "token" }),
    },
    {
      target: token,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: PROBE_ABI,
        functionName: "stakingToken",
      }),
    },
    {
      target: token,
      allowFailure: true,
      callData: encodeFunctionData({ abi: PROBE_ABI, functionName: "pid" }),
    },
  ];

  const step1 = await client.readContract({
    address: MAINNET_MULTICALL3_ADDRESS,
    abi: MULTICALL3_ABI,
    functionName: "aggregate3",
    args: [step1Calls],
    ...(blockNumber !== undefined ? { blockNumber } : {}),
  });

  const decodeAddr = (idx: number, fn: "get_pool_from_lp_token" | "lp_token" | "gauge" | "token" | "stakingToken"): Address | undefined => {
    const entry = step1[idx];
    if (!entry?.success || !entry.returnData || entry.returnData === "0x") {
      return undefined;
    }
    try {
      const abi =
        fn === "get_pool_from_lp_token" ? CURVE_META_REGISTRY_ABI : PROBE_ABI;
      const addr = decodeFunctionResult({
        abi,
        functionName: fn,
        data: entry.returnData as Hex,
      }) as Address;
      return isNonZero(addr) ? getAddress(addr) : undefined;
    } catch {
      return undefined;
    }
  };

  const directPool = decodeAddr(0, "get_pool_from_lp_token");
  const lpFromGauge = decodeAddr(1, "lp_token");
  const gaugeField = decodeAddr(2, "gauge");
  const tokenField = decodeAddr(3, "token");
  const stakingTokenField = decodeAddr(4, "stakingToken");
  let pidField: number | undefined;
  if (step1[5]?.success && step1[5].returnData && step1[5].returnData !== "0x") {
    try {
      const p = decodeFunctionResult({
        abi: PROBE_ABI,
        functionName: "pid",
        data: step1[5].returnData as Hex,
      }) as bigint;
      if (p >= 0n && p < 100_000n) pidField = Number(p);
    } catch {
      // ignore
    }
  }

  // Determine candidate LP token
  const candidateLp =
    directPool !== undefined
      ? token
      : (lpFromGauge ?? tokenField ?? stakingTokenField);
  if (!candidateLp) return null;

  // Step 2: Verify pool in Curve MetaRegistry + inspect coins, gauge, NG ABI, and wrapper registries.
  const poolLookup =
    directPool ??
    (await (async () => {
      const p = (await client.readContract({
        address: CURVE_META_REGISTRY_ADDRESS,
        abi: CURVE_META_REGISTRY_ABI,
        functionName: "get_pool_from_lp_token",
        args: [candidateLp],
        ...(blockNumber !== undefined ? { blockNumber } : {}),
      })) as Address;
      return isNonZero(p) ? getAddress(p) : undefined;
    })());

  if (!poolLookup) return null;

  const step2Calls = [
    {
      target: CURVE_META_REGISTRY_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: CURVE_META_REGISTRY_ABI,
        functionName: "get_n_coins",
        args: [poolLookup],
      }),
    },
    {
      target: CURVE_META_REGISTRY_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: CURVE_META_REGISTRY_ABI,
        functionName: "get_coins",
        args: [poolLookup],
      }),
    },
    {
      target: CURVE_META_REGISTRY_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: CURVE_META_REGISTRY_ABI,
        functionName: "get_gauge",
        args: [poolLookup],
      }),
    },
    {
      target: poolLookup,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: PROBE_ABI,
        functionName: "stored_rates",
      }),
    },
  ];

  const step2 = await client.readContract({
    address: MAINNET_MULTICALL3_ADDRESS,
    abi: MULTICALL3_ABI,
    functionName: "aggregate3",
    args: [step2Calls],
    ...(blockNumber !== undefined ? { blockNumber } : {}),
  });

  if (!step2[0]?.success || !step2[1]?.success) return null;
  const nCoins = Number(
    decodeFunctionResult({
      abi: CURVE_META_REGISTRY_ABI,
      functionName: "get_n_coins",
      data: step2[0].returnData as Hex,
    }),
  );
  if (nCoins !== 2) return null;

  const rawCoins = decodeFunctionResult({
    abi: CURVE_META_REGISTRY_ABI,
    functionName: "get_coins",
    data: step2[1].returnData as Hex,
  }) as readonly Address[];
  const coins = rawCoins
    .slice(0, nCoins)
    .filter(isNonZero)
    .map((c) => getAddress(c));
  if (coins.length !== 2) return null;

  let canonicalGauge: Address | undefined;
  if (step2[2]?.success && step2[2].returnData && step2[2].returnData !== "0x") {
    try {
      const g = decodeFunctionResult({
        abi: CURVE_META_REGISTRY_ABI,
        functionName: "get_gauge",
        data: step2[2].returnData as Hex,
      }) as Address;
      if (isNonZero(g)) canonicalGauge = getAddress(g);
    } catch {
      // ignore
    }
  }
  const isStableSwapNg = Boolean(step2[3]?.success && step2[3].returnData !== "0x");

  // Direct LP token
  if (token.toLowerCase() === candidateLp.toLowerCase()) {
    return {
      token,
      kind: "lp",
      pool: poolLookup,
      lpToken: candidateLp,
      gauge: canonicalGauge,
      nCoins,
      coins,
      isStableSwapNg,
    };
  }

  // Canonical Curve Liquidity Gauge
  if (canonicalGauge && token.toLowerCase() === canonicalGauge.toLowerCase()) {
    return {
      token,
      kind: "curve-gauge",
      pool: poolLookup,
      lpToken: candidateLp,
      gauge: canonicalGauge,
      nCoins,
      coins,
      isStableSwapNg,
    };
  }

  // Verify Stake DAO, Yearn V2, or Convex against canonical registries in 1 Multicall3.
  const verifyGauge = canonicalGauge ?? gaugeField;
  const step3Calls: Array<{ target: Address; allowFailure: boolean; callData: Hex }> = [];
  if (verifyGauge) {
    step3Calls.push(
      {
        target: STAKEDAO_CURVE_PROTOCOL_CONTROLLER_ADDRESS,
        allowFailure: true,
        callData: encodeFunctionData({
          abi: STAKEDAO_CONTROLLER_ABI,
          functionName: "vault",
          args: [verifyGauge],
        }),
      },
      {
        target: YEARN_V2_CURVE_FACTORY_ADDRESS,
        allowFailure: true,
        callData: encodeFunctionData({
          abi: YEARN_CURVE_FACTORY_ABI,
          functionName: "latestStandardVaultFromGauge",
          args: [verifyGauge],
        }),
      },
    );
  }
  if (pidField !== undefined) {
    step3Calls.push({
      target: CONVEX_BOOSTER_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: CONVEX_BOOSTER_ABI,
        functionName: "poolInfo",
        args: [BigInt(pidField)],
      }),
    });
  }
  if (step3Calls.length === 0) return null;

  const step3 = await client.readContract({
    address: MAINNET_MULTICALL3_ADDRESS,
    abi: MULTICALL3_ABI,
    functionName: "aggregate3",
    args: [step3Calls],
    ...(blockNumber !== undefined ? { blockNumber } : {}),
  });

  let idx = 0;
  if (verifyGauge) {
    const sdRes = step3[idx++];
    if (sdRes?.success && sdRes.returnData && sdRes.returnData !== "0x") {
      try {
        const sdVault = decodeFunctionResult({
          abi: STAKEDAO_CONTROLLER_ABI,
          functionName: "vault",
          data: sdRes.returnData as Hex,
        }) as Address;
        if (sdVault.toLowerCase() === token.toLowerCase()) {
          return {
            token,
            kind: "stakedao",
            pool: poolLookup,
            lpToken: candidateLp,
            gauge: verifyGauge,
            nCoins,
            coins,
            isStableSwapNg,
          };
        }
      } catch {
        // ignore
      }
    }
    const yvRes = step3[idx++];
    if (yvRes?.success && yvRes.returnData && yvRes.returnData !== "0x") {
      try {
        const yvVault = decodeFunctionResult({
          abi: YEARN_CURVE_FACTORY_ABI,
          functionName: "latestStandardVaultFromGauge",
          data: yvRes.returnData as Hex,
        }) as Address;
        if (yvVault.toLowerCase() === token.toLowerCase()) {
          return {
            token,
            kind: "yearn-v2",
            pool: poolLookup,
            lpToken: candidateLp,
            gauge: verifyGauge,
            nCoins,
            coins,
            isStableSwapNg,
          };
        }
      } catch {
        // ignore
      }
    }
  }

  if (pidField !== undefined) {
    const cvxRes = step3[idx];
    if (cvxRes?.success && cvxRes.returnData && cvxRes.returnData !== "0x") {
      try {
        const [lp, depositToken, , crvRewards] = decodeFunctionResult({
          abi: CONVEX_BOOSTER_ABI,
          functionName: "poolInfo",
          data: cvxRes.returnData as Hex,
        }) as readonly [Address, Address, Address, Address, Address, boolean];
        const matchesToken =
          depositToken.toLowerCase() === token.toLowerCase() ||
          crvRewards.toLowerCase() === token.toLowerCase();
        if (matchesToken && lp.toLowerCase() === candidateLp.toLowerCase()) {
          return {
            token,
            kind: "convex",
            pool: poolLookup,
            lpToken: candidateLp,
            gauge: canonicalGauge,
            convexPid: pidField,
            nCoins,
            coins,
            isStableSwapNg,
          };
        }
      } catch {
        // ignore
      }
    }
  }

  return null;
}

# @yldfi/enso-core

Runtime-agnostic (`viem`-only) Enso Router V2 safety guards, Weiroll calldata inspection, `safeRouteSingle` wrapping, and balanced Curve LP / wrapper bundle builders.

## Install

```bash
pnpm add @yldfi/enso-core viem
```

## Security Model

On Ethereum Mainnet, Enso V2 exposes three distinct contracts:

| Contract | Address | Role |
| --- | --- | --- |
| `EnsoRouter V2` | `0xF75584eF6673aD213a685a1B58Cc0330B8eA22Cf` | Safe `router`-mode entry point and ERC-20 approval spender |
| `DelegateEnsoShortcuts V2` | `0xA2F4f9C6ec598CA8c633024f8851c79CA5F43e48` | `delegate`-mode target (delegatecall from a smart account) |
| `EnsoShortcuts` | `0x4Fe93ebC4Ce6Ae4f81601cC7Ce7139023919E003` | Shared Weiroll executor — **never** approve or call directly |

Approving `EnsoShortcuts` allows any caller invoking `EnsoRouter` to pull tokens from the approving account. `@yldfi/enso-core` enforces four invariants:

1. **Spender & target validation (`assertSafeEnsoTx`, `assertSafeApprovalSpender`, `assertSafeErc20ApprovalData`)** — rejects `EnsoShortcuts`, `0x0`, and targets that do not match the selected routing strategy (`router` vs `delegate`).
2. **Weiroll & nested calldata inspection (`assertNoEnsoShortcutsApprovalInCalldata`)** — scans contiguous `approve`/`increaseAllowance` slices and decodes Weiroll `execute`/`executeShortcut` commands (both direct and inside `EnsoRouter` `routeSingle` / `safeRouteSingle` / `routeMulti` / `safeRouteMulti`, including extended commands) without false positives on legitimate `balanceOf(ENSO_SHORTCUTS)` calls.
3. **Bundle action guards (`assertSafeEnsoBundleActions`)** — blocks `enso:balance` with `estimate` (which causes Enso to emit `EnsoShortcuts` approvals), restricts `enso:balance` `account`, and validates `erc20:approve`, raw `approve`/`increaseAllowance`, and `transferFrom` calls.
4. **On-chain slippage floor (`wrapRouteSingleAsSafeRouteSingle`)** — upgrades `EnsoRouter.routeSingle` calldata to `safeRouteSingle` so `EnsoRouter` enforces `balanceAfter - balanceBefore >= minAmountOut` on-chain for `receiver`.

## Subpath Exports

- `@yldfi/enso-core` — all constants, safety guards, calldata helpers, bundle builders, and Curve LP utilities.
- `@yldfi/enso-core/bundles` — `buildSafeApproveActions`, `buildBalancedCurveLpAddActions`, `buildPxCvxBundleActions`, and bundle types.
- `@yldfi/enso-core/curve-lp` — `computeBalancedSplit`, `computeCurveLpNavUsd`, and `verifyCanonicalCurveLpTarget`.

## Usage

### Validate an Enso Route and Enforce On-Chain `minAmountOut`

```ts
import {
  assertSafeEnsoTx,
  wrapRouteSingleAsSafeRouteSingle,
  applySlippageBps,
} from "@yldfi/enso-core";

const tx = assertSafeEnsoTx(ensoResponse, {
  context: "swap",
  strategy: "router",
  requireZeroValue: true,
});

const safeData = wrapRouteSingleAsSafeRouteSingle({
  data: tx.data,
  tokenOut,
  minAmountOut: applySlippageBps(expectedOut, 50),
  receiver,
  expectedTokenIn: tokenIn,
  expectedAmountIn: amountIn,
});
```

### Build a Balanced 2-Coin Curve LP Add Bundle

```ts
import {
  buildBalancedCurveLpAddActions,
  computeBalancedSplit,
} from "@yldfi/enso-core";

const split = computeBalancedSplit(amountIn, {
  balances: [bal0, bal1],
  storedRates: [rate0, rate1],
});

const actions = buildBalancedCurveLpAddActions({
  tokenIn,
  pool,
  lpToken,
  coins: [coin0, coin1],
  amountForCoin0: split.amountForCoin0,
  amountForCoin1: split.amountForCoin1,
  minMintAmount,
  receiver,
  slippageBps: 50,
  isStableSwapNg: true,
});
```

### Verify a Canonical Curve LP or Wrapper On-Chain

```ts
import { verifyCanonicalCurveLpTarget } from "@yldfi/enso-core/curve-lp";

const verified = await verifyCanonicalCurveLpTarget(publicClient, targetAddress);
// verified?.kind is "lp" | "curve-gauge" | "stakedao" | "convex" | "yearn-v2"
```

## License

MIT

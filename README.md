<p align="center">
  <img src="logo-128.png" alt="yldfi" width="128" height="128">
</p>

<h1 align="center">@yldfi/enso-core</h1>

<p align="center">
  Runtime-agnostic Enso Router V2 safety guards, Weiroll calldata inspection, safeRouteSingle wrapping, and balanced Curve LP bundle builders
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@yldfi/enso-core"><img src="https://badge.fury.io/js/@yldfi%2Fenso-core.svg" alt="npm version"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  <a href="https://socket.dev/npm/package/@yldfi/enso-core"><img src="https://badge.socket.dev/npm/package/@yldfi/enso-core/0.1.2" alt="Socket Badge"></a> <!-- x-release-please-version -->
</p>

<p align="center">
  <a href="https://yldfi.co">Website</a> •
  <a href="https://docs.yldfi.co">Docs</a> •
  <a href="https://x.com/yld_fi">X.com</a> •
  <a href="https://github.com/yldfi">GitHub</a>
</p>

---

## Features

- **Enso V2 target & spender validation** - Blocks approvals and direct calls targeting the shared `EnsoShortcuts` executor or zero address, and enforces strict `router` vs `delegate` strategy targets
- **Weiroll calldata inspection** - Scans contiguous ERC-20 `approve` / `increaseAllowance` slices and decodes Weiroll `execute` and `executeShortcut` commands (both short and extended flags, direct or wrapped inside `EnsoRouter`) with zero false positives on legitimate `balanceOf(EnsoShortcuts)` calls
- **On-chain `safeRouteSingle` wrapping** - Decodes `EnsoRouter.routeSingle` (`tokenIn`, `amountIn`, `innerData`) and upgrades it to `safeRouteSingle` so `EnsoRouter` enforces `balanceAfter - balanceBefore >= minAmountOut` on-chain
- **Bundle action & swap-protection guards** - Rejects unprotected `enso:route` / `enso:swap` / raw swap `call` actions, blocks `enso:balance` with `estimate`, and guards `erc20:approve` and `transferFrom`
- **Zero-first ERC-20 approval handling** - Automatically brackets `USDT` and `CRV` approvals with leading and trailing `approve(spender, 0)` resets
- **Balanced Curve 2-coin LP math & bundles** - Value-weighted split math across mixed decimals (`stored_rates`), LP NAV USD pricing, and StableSwap-NG / Legacy `add_liquidity` bundle builders
- **LP entry & exit guards** - Exact pool bid and deposit-deviation maths, a gas-aware bounded guard for single-sided deposits, net-of-gas exit venue selection, and fail-closed quote helpers that throw instead of guessing
- **Bounded Maverick V2 quote window** - A positive-int32 `tickLimit` that turns an oversized swap into a fast partial fill instead of an empty-tick walk that stalls the node
- **Canonical Curve LP & wrapper verification** - On-chain Multicall3 verification against Curve MetaRegistry, Stake DAO ProtocolController, Convex Booster, and Yearn V2 Curve Factory
- **Runtime-agnostic** - Pure TypeScript (`viem` peer dependency only), dual CJS + ESM builds for Node.js, Bun, Cloudflare Workers, and browsers (ES2020+)

## Installation

```bash
npm install @yldfi/enso-core viem
# or
pnpm add @yldfi/enso-core viem
# or
yarn add @yldfi/enso-core viem
```

## Security Model

On Ethereum Mainnet, Enso V2 exposes three distinct contracts:

| Contract | Address | Role |
| --- | --- | --- |
| `EnsoRouter V2` | `0xF75584eF6673aD213a685a1B58Cc0330B8eA22Cf` | Safe `router`-mode entry point and ERC-20 approval spender |
| `DelegateEnsoShortcuts V2` | `0xA2F4f9C6ec598CA8c633024f8851c79CA5F43e48` | `delegate`-mode target (delegatecall from a smart account) |
| `EnsoShortcuts` | `0x4Fe93ebC4Ce6Ae4f81601cC7Ce7139023919E003` | Shared Weiroll executor — **never** approve or call directly |

Approving `EnsoShortcuts` allows any caller invoking `EnsoRouter` to pull tokens from the approving account. `@yldfi/enso-core` enforces four invariants:

1. **Spender & target validation** (`assertSafeEnsoTx`, `assertSafeApprovalSpender`, `assertSafeErc20ApprovalData`)
2. **Weiroll & nested calldata inspection** (`assertNoEnsoShortcutsApprovalInCalldata`)
3. **Bundle action & slippage protection** (`assertSafeEnsoBundleActions`, `assertProtectedEnsoBundleActions`, `assertSafeSlippageBps`)
4. **On-chain slippage floor** (`wrapRouteSingleAsSafeRouteSingle`, `decodeEnsoRouteSingle`)

## Usage

### Validate an Enso Route and Wrap as `safeRouteSingle`

```typescript
import {
  applySlippageBps,
  assertSafeEnsoTx,
  wrapRouteSingleAsSafeRouteSingle,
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

### Guard Enso Bundle Actions Before Submission

```typescript
import {
  assertProtectedEnsoBundleActions,
  assertSafeEnsoBundleActions,
} from "@yldfi/enso-core";

assertProtectedEnsoBundleActions(actions);
assertSafeEnsoBundleActions(actions, "zap bundle");
```

### Build a Balanced 2-Coin Curve LP Add Bundle

```typescript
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

```typescript
import { verifyCanonicalCurveLpTarget } from "@yldfi/enso-core/curve-lp";

const verified = await verifyCanonicalCurveLpTarget(publicClient, targetAddress);
// verified?.kind is "lp" | "curve-gauge" | "stakedao" | "convex" | "yearn-v2"
```

## API Reference

### Entry Points

| Subpath | Contents |
| --- | --- |
| `@yldfi/enso-core` | All constants, safety guards, swap protection, calldata helpers, bundle builders, and Curve LP utilities |
| `@yldfi/enso-core/bundles` | `buildSafeApproveActions`, `buildBalancedCurveLpAddActions`, `buildPxCvxBundleActions`, and bundle types |
| `@yldfi/enso-core/curve-lp` | `computeBalancedSplit`, `computeCurveLpNavUsd`, `verifyCanonicalCurveLpTarget`, and the LP guard: `curveBidForCoin`, `curveDepositOvershootIncreaseBps`, `curveDepositDeviationIncreaseBps`, `curveDepositBidMoveBps`, `calcExpectedLpMint`, `calcExpectedWithdrawOneCoin`, `heavierCoinIndex`, `computeBalancedCurveSplit`, `selectBalancedZapInMode`, `selectBetterExitVenue`, `DEFAULT_LP_GUARD_LIMITS` |

### Safety & Swap Protection (`@yldfi/enso-core`)

| Function | Description |
| --- | --- |
| `assertSafeEnsoTx(response, options)` | Validates `to`, `data`, `value`, strategy target, and scans calldata/Weiroll for forbidden `EnsoShortcuts` approvals |
| `assertNoEnsoShortcutsApprovalInCalldata(data, context)` | Inspects contiguous ERC-20 `approve` / `increaseAllowance` bytes and decoded Weiroll `execute` / `executeShortcut` commands |
| `assertSafeApprovalSpender(spender, context, options?)` | Rejects `0x0`, `EnsoShortcuts`, forbidden spenders, or spenders outside `allowedSpenders` |
| `assertSafeErc20ApprovalData(data, context, options?)` | Decodes ERC-20 `approve` / `increaseAllowance` calldata and validates its spender |
| `assertSafeEnsoBundleActions(actions, context?, options?)` | Guards `erc20:approve`, `enso:balance` (`estimate` / `account`), and raw `approve` / `increaseAllowance` / `transferFrom` calls |
| `assertProtectedEnsoBundleActions(actions, options?)` | Rejects `enso:route` / `enso:swap` / raw swap `call` actions missing explicit slippage or positive minimum output |
| `assertSafeSlippageBps(value, field?)` | Validates integer basis-point slippage within `0..MAX_SAFE_SLIPPAGE_BPS` (`5000`) |
| `requiresZeroFirstApproval(token)` | Returns `true` for Ethereum mainnet tokens requiring zero-first allowance resets (`USDT`, `CRV`) |

### Calldata Helpers (`@yldfi/enso-core`)

| Function | Description |
| --- | --- |
| `decodeEnsoRouteSingle(data, expected?)` | Decodes `EnsoRouter.routeSingle` and optionally asserts `tokenIn`, `exactAmountIn`, or `maxAmountIn` |
| `wrapRouteSingleAsSafeRouteSingle(params)` | Upgrades `routeSingle` calldata to `safeRouteSingle` with on-chain `minAmountOut` enforcement |
| `applySlippageBps(amount, slippageBps)` | Computes `floor(amount * (10_000 - slippageBps) / 10_000)` |

### Bundles & Curve LP (`@yldfi/enso-core/bundles`, `@yldfi/enso-core/curve-lp`)

| Function | Description |
| --- | --- |
| `buildSafeApproveActions(params)` | Emits exact ERC-20 approval actions, bracketing `USDT` / `CRV` with leading and trailing zero resets |
| `buildBalancedCurveLpAddActions(params)` | Builds balanced 2-coin Curve LP `add_liquidity` bundle actions (StableSwap-NG & Legacy with optional distinct `lpToken`) |
| `buildPxCvxBundleActions(params)` | Builds `tokenIn -> CVX -> lpxCVX.swap -> pxCVX` sweep bundle actions |
| `computeBalancedSplit(totalAmountIn, pool)` | Value-weighted 2-coin deposit split supporting mixed decimals via `storedRates` |
| `computeCurveLpNavUsd(params)` | Mark-to-market 2-coin Curve LP NAV in USD from raw balances, decimals, prices, and total supply |
| `verifyCanonicalCurveLpTarget(client, targetAddress, blockNumber?)` | Verifies Curve LP, Curve Gauge, Stake DAO, Convex, or Yearn V2 wrapper targets via Multicall3 |
| `curveBidForCoin(params, i, dxUnit, balances?)` | Pool's marginal bid for coin `i` in the other coin, from exact StableSwap-NG/Legacy maths |
| `curveDepositOvershootIncreaseBps(params, i, amountIn, referenceBid, dxUnit?)` | bps a single-sided deposit widens the gap between the pool bid and a market reference |
| `curveDepositDeviationIncreaseBps(params, amounts, i, referenceBid, dxUnit?)` | Same, in either direction, for a two-coin deposit |
| `curveDepositBidMoveBps(params, i, amountIn, dxUnit?)` | bps a single-sided deposit moves the pool's own bid, with no external reference |
| `calcExpectedLpMint(params, amounts)` / `calcExpectedWithdrawOneCoin(params, lp, i)` | Exact LP minted by `add_liquidity` / coin out of `remove_liquidity_one_coin` |
| `heavierCoinIndex(params)` | Index of the heavier coin in rate-adjusted pool units |
| `computeBalancedCurveSplit(amountIn, balances, coin1PerCoin0, dxUnit?)` | Split that lands on the pool's raw ratio; sub-0.5% legs collapse |
| `selectBalancedZapInMode(params)` | Picks single-sided vs balanced by LP net of gas under `DEFAULT_LP_GUARD_LIMITS`, with a bounded price guard |
| `selectBetterExitVenue({ first, second, unitGasCost })` | Exit venue by output net of gas; ties go to `second`, an unquoted venue is never chosen |
| `maverickTickLimit(tokenAIn, span?)` / `isMaverickPartialFill(amountIn, usedIn, amountOut)` | Bounded quote tick window and the partial-fill rejection it relies on |
| `requireQuote(value, context)` / `requirePositiveQuote(value, context)` | Fail-closed helpers: throw `QuoteUnavailableError` instead of falling back |

## Development

```bash
pnpm install
pnpm type-check
pnpm lint
pnpm test
pnpm build
```

## License

MIT

import {
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  pad,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { describe, expect, it } from "vitest";
import {
  ENSO_DELEGATE_V2_ADDRESS,
  ENSO_ROUTER_V2_ADDRESS,
  ENSO_SHORTCUTS_ADDRESS,
} from "./constants";
import {
  ENSO_ROUTER_ABI,
  WEIROLL_EXECUTE_ABI,
  assertNoEnsoShortcutsApprovalInCalldata,
  assertSafeApprovalSpender,
  assertSafeEnsoBundleActions,
  assertSafeEnsoTx,
  assertSafeErc20ApprovalData,
  expectedEnsoTargetForStrategy,
  extractErc20ApproveSpender,
  requiresZeroFirstApproval,
} from "./safety";

const ERC20_ABI = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function increaseAllowance(address spender, uint256 addedValue) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);

const USDC: Address = getAddress("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USDT: Address = getAddress("0xdAC17F958D2ee523a2206206994597C13D831ec7");
const CRV: Address = getAddress("0xD533a949740bb3306d119CC777fa900bA034cd52");
const POOL: Address = getAddress("0x971add32Ea87f10bD192671630be3BE8A11b8623");
const RECEIVER: Address = getAddress(
  "0x1111111111111111111111111111111111111111",
);

function padAddr(addr: Address): Hex {
  return pad(addr, { size: 32 });
}

function makeShortWeirollCmd(
  selectorHex: string,
  firstArgSlot: number,
  target: Address,
): Hex {
  const slotHex = firstArgSlot.toString(16).padStart(2, "0");
  // selector (4B) + flags 0x01 (1B) + args [firstArgSlot, 0x01, ff, ff, ff, ff] (6B) + ret 0xff (1B) + target (20B) = 32B
  return `0x${selectorHex}01${slotHex}01ffffffffff${target.toLowerCase().slice(2)}` as Hex;
}

function makeExtendedWeirollCmd(
  selectorHex: string,
  firstArgSlot: number,
  target: Address,
): [Hex, Hex] {
  const slotHex = firstArgSlot.toString(16).padStart(2, "0");
  // flags 0x41 (extended + call)
  const word0 =
    `0x${selectorHex}41000000000000ff${target.toLowerCase().slice(2)}` as Hex;
  const word1 = `0x${slotHex}01${"ff".repeat(30)}` as Hex;
  return [word0, word1];
}

function wrapInRouteSingle(innerData: Hex): Hex {
  const tokenInData = encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }],
    [USDC, 1_000_000n],
  );
  return encodeFunctionData({
    abi: ENSO_ROUTER_ABI,
    functionName: "routeSingle",
    args: [{ tokenType: 1, data: tokenInData }, innerData],
  });
}

describe("safety", () => {
  it("flags USDT and CRV as zero-first approval tokens", () => {
    expect(requiresZeroFirstApproval(USDT)).toBe(true);
    expect(requiresZeroFirstApproval(USDT.toLowerCase())).toBe(true);
    expect(requiresZeroFirstApproval(CRV)).toBe(true);
    expect(requiresZeroFirstApproval(USDC)).toBe(false);
  });

  it("maps routing strategies to canonical V2 targets", () => {
    expect(expectedEnsoTargetForStrategy("router")).toBe(
      ENSO_ROUTER_V2_ADDRESS,
    );
    expect(expectedEnsoTargetForStrategy("delegate")).toBe(
      ENSO_DELEGATE_V2_ADDRESS,
    );
  });

  it("extracts and validates ERC-20 approve & increaseAllowance spenders", () => {
    const okApprove = encodeFunctionData({
      abi: ERC20_ABI,
      functionName: "approve",
      args: [ENSO_ROUTER_V2_ADDRESS, 1000n],
    });
    expect(extractErc20ApproveSpender(okApprove)).toBe(ENSO_ROUTER_V2_ADDRESS);
    expect(
      assertSafeErc20ApprovalData(okApprove, "test", {
        allowedSpenders: [ENSO_ROUTER_V2_ADDRESS],
      }),
    ).toBe(ENSO_ROUTER_V2_ADDRESS);

    const badApprove = encodeFunctionData({
      abi: ERC20_ABI,
      functionName: "approve",
      args: [ENSO_SHORTCUTS_ADDRESS, 1000n],
    });
    expect(() => assertSafeErc20ApprovalData(badApprove, "test")).toThrow(
      /forbidden Enso Shortcuts spender/,
    );

    const badIncrease = encodeFunctionData({
      abi: ERC20_ABI,
      functionName: "increaseAllowance",
      args: [ENSO_SHORTCUTS_ADDRESS, 1000n],
    });
    expect(() => assertSafeErc20ApprovalData(badIncrease, "test")).toThrow(
      /forbidden Enso Shortcuts spender/,
    );

    expect(() => assertSafeApprovalSpender(zeroAddress, "test")).toThrow(
      /zero address/,
    );
  });

  it("blocks contiguous approve/increaseAllowance to EnsoShortcuts", () => {
    const evilApprove = encodeFunctionData({
      abi: ERC20_ABI,
      functionName: "approve",
      args: [ENSO_SHORTCUTS_ADDRESS, 500n],
    });
    expect(() =>
      assertNoEnsoShortcutsApprovalInCalldata(evilApprove, "top-level"),
    ).toThrow(/forbidden Enso Shortcuts approval/);

    const evilIncrease = encodeFunctionData({
      abi: ERC20_ABI,
      functionName: "increaseAllowance",
      args: [ENSO_SHORTCUTS_ADDRESS, 500n],
    });
    expect(() =>
      assertNoEnsoShortcutsApprovalInCalldata(evilIncrease, "top-level"),
    ).toThrow(/forbidden Enso Shortcuts approval/);
  });

  it("blocks Weiroll execute & executeShortcut approvals to EnsoShortcuts (short & extended)", () => {
    const evilShort = makeShortWeirollCmd("095ea7b3", 0, USDC);
    const amountSlot = pad("0x01", { size: 32 });

    const execPayload = encodeFunctionData({
      abi: WEIROLL_EXECUTE_ABI,
      functionName: "execute",
      args: [[evilShort], [padAddr(ENSO_SHORTCUTS_ADDRESS), amountSlot]],
    });
    expect(() =>
      assertNoEnsoShortcutsApprovalInCalldata(execPayload, "weiroll execute"),
    ).toThrow(/forbidden Enso Shortcuts approval/);

    const shortcutPayload = encodeFunctionData({
      abi: WEIROLL_EXECUTE_ABI,
      functionName: "executeShortcut",
      args: [
        pad("0x01", { size: 32 }),
        pad("0x02", { size: 32 }),
        [evilShort],
        [padAddr(ENSO_SHORTCUTS_ADDRESS), amountSlot],
      ],
    });
    expect(() =>
      assertNoEnsoShortcutsApprovalInCalldata(
        wrapInRouteSingle(shortcutPayload),
        "routeSingle executeShortcut",
      ),
    ).toThrow(/forbidden Enso Shortcuts approval/);

    const extCmds = makeExtendedWeirollCmd("39509351", 0, USDC);
    const extPayload = encodeFunctionData({
      abi: WEIROLL_EXECUTE_ABI,
      functionName: "executeShortcut",
      args: [
        pad("0x01", { size: 32 }),
        pad("0x02", { size: 32 }),
        extCmds,
        [padAddr(ENSO_SHORTCUTS_ADDRESS), amountSlot],
      ],
    });
    expect(() =>
      assertNoEnsoShortcutsApprovalInCalldata(
        wrapInRouteSingle(extPayload),
        "extended weiroll",
      ),
    ).toThrow(/forbidden Enso Shortcuts approval/);
  });

  it("allows legitimate Weiroll bundles that hold EnsoShortcuts in state for balanceOf while approving a pool", () => {
    // slot 0 = POOL, slot 1 = amount, slot 2 = ENSO_SHORTCUTS (used by balanceOf)
    const approvePoolCmd = makeShortWeirollCmd("095ea7b3", 0, USDC);
    const balanceOfShortcutsCmd = makeShortWeirollCmd("70a08231", 2, USDC);
    const payload = encodeFunctionData({
      abi: WEIROLL_EXECUTE_ABI,
      functionName: "executeShortcut",
      args: [
        pad("0x01", { size: 32 }),
        pad("0x02", { size: 32 }),
        [approvePoolCmd, balanceOfShortcutsCmd],
        [
          padAddr(POOL),
          pad("0x64", { size: 32 }),
          padAddr(ENSO_SHORTCUTS_ADDRESS),
        ],
      ],
    });
    expect(() =>
      assertNoEnsoShortcutsApprovalInCalldata(
        wrapInRouteSingle(payload),
        "legit bundle",
      ),
    ).not.toThrow();
  });

  it("validates Enso tx targets, strategy mismatch, value, and calldata", () => {
    const validInner = encodeFunctionData({
      abi: WEIROLL_EXECUTE_ABI,
      functionName: "execute",
      args: [[makeShortWeirollCmd("095ea7b3", 0, USDC)], [padAddr(POOL)]],
    });
    const validData = wrapInRouteSingle(validInner);

    const safe = assertSafeEnsoTx(
      { tx: { to: ENSO_ROUTER_V2_ADDRESS, data: validData, value: "0" } },
      { context: "swap", strategy: "router", requireZeroValue: true },
    );
    expect(safe.to).toBe(ENSO_ROUTER_V2_ADDRESS);
    expect(safe.value).toBe(0n);

    expect(() =>
      assertSafeEnsoTx(
        { tx: { to: ENSO_SHORTCUTS_ADDRESS, data: validData, value: "0" } },
        { context: "swap", strategy: "router" },
      ),
    ).toThrow(/forbidden Enso Shortcuts target/);

    expect(() =>
      assertSafeEnsoTx(
        { tx: { to: ENSO_DELEGATE_V2_ADDRESS, data: validData, value: "0" } },
        { context: "swap", strategy: "router" },
      ),
    ).toThrow(/target must be/);

    expect(() =>
      assertSafeEnsoTx(
        { tx: { to: ENSO_ROUTER_V2_ADDRESS, data: validData, value: "1" } },
        { context: "swap", strategy: "router", requireZeroValue: true },
      ),
    ).toThrow(/non-zero ETH value/);
  });

  it("enforces bundle action safety rules including enso:balance", () => {
    expect(() =>
      assertSafeEnsoBundleActions(
        [
          {
            protocol: "erc20",
            action: "approve",
            args: { token: USDC, spender: ENSO_SHORTCUTS_ADDRESS, amount: "1" },
          },
        ],
        "bundle",
      ),
    ).toThrow(/forbidden Enso Shortcuts spender/);

    expect(() =>
      assertSafeEnsoBundleActions(
        [
          {
            protocol: "enso",
            action: "balance",
            args: { token: USDC, estimate: "1000" },
          },
        ],
        "bundle",
      ),
    ).toThrow(/must not pass estimate/);

    expect(() =>
      assertSafeEnsoBundleActions(
        [
          {
            protocol: "enso",
            action: "balance",
            args: { token: USDC, account: RECEIVER },
          },
        ],
        "bundle",
      ),
    ).toThrow(/must not pass account/);

    expect(() =>
      assertSafeEnsoBundleActions(
        [
          {
            protocol: "enso",
            action: "balance",
            args: { token: USDC, account: RECEIVER },
          },
        ],
        "bundle",
        { allowBalanceAccount: true },
      ),
    ).not.toThrow();

    expect(() =>
      assertSafeEnsoBundleActions(
        [
          {
            protocol: "enso",
            action: "call",
            args: {
              address: USDC,
              method: "transferFrom",
              args: [RECEIVER, ENSO_SHORTCUTS_ADDRESS, "1"],
            },
          },
        ],
        "bundle",
      ),
    ).toThrow(/transferFrom must not target Enso Shortcuts/);
  });
});

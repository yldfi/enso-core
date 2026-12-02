import {
  decodeFunctionData,
  getAddress,
  isAddress,
  isHex,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import {
  ENSO_DELEGATE_V2_ADDRESS,
  ENSO_ROUTER_V2_ADDRESS,
  ENSO_SHORTCUTS_ADDRESS,
  ZERO_FIRST_APPROVAL_TOKENS,
} from "./constants";
import type {
  EnsoBundleAction,
  EnsoRouteLike,
  EnsoRoutingStrategy,
} from "./bundles/types";

const ERC20_APPROVE_SELECTOR_HEX = "095ea7b3";
const ERC20_INCREASE_ALLOWANCE_SELECTOR_HEX = "39509351";
const WEIROLL_FLAG_EXTENDED_COMMAND = 0x40;
const WEIROLL_END_OF_ARGS = 0xff;
const WEIROLL_IDX_MASK = 0x7f;

export const ENSO_ROUTER_ABI = parseAbi([
  "function routeSingle((uint8 tokenType, bytes data) tokenIn, bytes data) payable returns (bytes)",
  "function safeRouteSingle((uint8 tokenType, bytes data) tokenIn, (uint8 tokenType, bytes data) tokenOut, address receiver, bytes data) payable returns (bytes)",
  "function routeMulti((uint8 tokenType, bytes data)[] tokensIn, bytes data) payable returns (bytes)",
  "function safeRouteMulti((uint8 tokenType, bytes data)[] tokensIn, (uint8 tokenType, bytes data)[] tokensOut, address receiver, bytes data) payable returns (bytes)",
]);

export const WEIROLL_EXECUTE_ABI = parseAbi([
  "function execute(bytes32[] commands, bytes[] state) payable returns (bytes[])",
  "function executeShortcut(bytes32 accountId, bytes32 requestId, bytes32[] commands, bytes[] state) payable returns (bytes[])",
]);

export function requiresZeroFirstApproval(token: string): boolean {
  return ZERO_FIRST_APPROVAL_TOKENS.has(token.toLowerCase());
}

export function isEnsoShortcutsAddress(address: string): boolean {
  return address.toLowerCase() === ENSO_SHORTCUTS_ADDRESS.toLowerCase();
}

export function isEnsoRouterV2Address(address: string): boolean {
  return address.toLowerCase() === ENSO_ROUTER_V2_ADDRESS.toLowerCase();
}

export function isEnsoDelegateV2Address(address: string): boolean {
  return address.toLowerCase() === ENSO_DELEGATE_V2_ADDRESS.toLowerCase();
}

export function expectedEnsoTargetForStrategy(
  strategy: EnsoRoutingStrategy,
): Address {
  return strategy === "router"
    ? ENSO_ROUTER_V2_ADDRESS
    : ENSO_DELEGATE_V2_ADDRESS;
}

export function extractErc20ApproveSpender(data: string): Address | null {
  const normalized = data.toLowerCase();
  if (
    (!normalized.startsWith(`0x${ERC20_APPROVE_SELECTOR_HEX}`) &&
      !normalized.startsWith(`0x${ERC20_INCREASE_ALLOWANCE_SELECTOR_HEX}`)) ||
    normalized.length < 74
  ) {
    return null;
  }
  const address = `0x${normalized.slice(34, 74)}`;
  return isAddress(address) ? getAddress(address) : null;
}

export function assertSafeApprovalSpender(
  spender: string | null | undefined,
  context: string,
  options?: {
    allowedSpenders?: readonly string[];
    forbiddenSpenders?: readonly string[];
  },
): Address {
  if (!spender || !isAddress(spender)) {
    throw new Error(`${context} returned no decodable approval spender`);
  }
  const normalized = getAddress(spender);
  if (normalized.toLowerCase() === zeroAddress) {
    throw new Error(`${context} targets zero address approval spender`);
  }
  if (isEnsoShortcutsAddress(normalized)) {
    throw new Error(`${context} targets forbidden Enso Shortcuts spender`);
  }
  if (
    options?.forbiddenSpenders?.some(
      (addr) => addr.toLowerCase() === normalized.toLowerCase(),
    )
  ) {
    throw new Error(
      `${context} targets forbidden approval spender ${normalized}`,
    );
  }
  if (
    options?.allowedSpenders &&
    !options.allowedSpenders.some(
      (addr) => addr.toLowerCase() === normalized.toLowerCase(),
    )
  ) {
    throw new Error(
      `${context} targets unexpected approval spender ${normalized}`,
    );
  }
  return normalized;
}

export function assertSafeErc20ApprovalData(
  data: string,
  context: string,
  options?: {
    allowedSpenders?: readonly string[];
    forbiddenSpenders?: readonly string[];
  },
): Address {
  return assertSafeApprovalSpender(
    extractErc20ApproveSpender(data),
    context,
    options,
  );
}

/**
 * Inspects top-level ERC-20 approve/increaseAllowance calldata, raw nested
 * approve/increaseAllowance slices, and Weiroll `execute`/`executeShortcut`
 * commands (direct or wrapped in EnsoRouter routeSingle / safeRouteSingle /
 * routeMulti / safeRouteMulti) to block any approval targeting EnsoShortcuts.
 */
export function assertNoEnsoShortcutsApprovalInCalldata(
  data: string | undefined,
  context: string,
): void {
  const normalized = String(data || "").toLowerCase();
  if (!normalized || normalized === "0x") {
    return;
  }
  const hexBody = normalized.startsWith("0x")
    ? normalized.slice(2)
    : normalized;
  const paddedShortcuts = ENSO_SHORTCUTS_ADDRESS.toLowerCase()
    .slice(2)
    .padStart(64, "0");

  if (
    hexBody.includes(`${ERC20_APPROVE_SELECTOR_HEX}${paddedShortcuts}`) ||
    hexBody.includes(
      `${ERC20_INCREASE_ALLOWANCE_SELECTOR_HEX}${paddedShortcuts}`,
    )
  ) {
    throw new Error(`${context} contains forbidden Enso Shortcuts approval`);
  }

  if (!isHex(normalized)) {
    return;
  }
  const weirollPayloads = extractWeirollExecutePayloads(normalized);
  for (const payload of weirollPayloads) {
    assertNoShortcutsApprovalInWeiroll(payload, paddedShortcuts, context);
  }
}

export function extractWeirollExecutePayloads(data: Hex): Hex[] {
  const payloads: Hex[] = [data];
  try {
    const decoded = decodeFunctionData({
      abi: ENSO_ROUTER_ABI,
      data,
    });
    const inner =
      decoded.functionName === "routeSingle" ||
      decoded.functionName === "routeMulti"
        ? (decoded.args[1] as Hex)
        : (decoded.args[3] as Hex);
    if (typeof inner === "string" && isHex(inner) && inner.length >= 10) {
      payloads.push(inner);
    }
  } catch {
    // Not an EnsoRouter top-level call; top-level Weiroll decode still runs.
  }
  return payloads;
}

function assertNoShortcutsApprovalInWeiroll(
  payload: Hex,
  paddedShortcuts: string,
  context: string,
): void {
  let commands: readonly Hex[];
  let state: readonly Hex[];
  try {
    const decoded = decodeFunctionData({
      abi: WEIROLL_EXECUTE_ABI,
      data: payload,
    });
    if (decoded.functionName === "executeShortcut") {
      commands = decoded.args[2];
      state = decoded.args[3];
    } else {
      commands = decoded.args[0];
      state = decoded.args[1];
    }
  } catch {
    return;
  }

  for (let i = 0; i < commands.length; i += 1) {
    const cmdHex = commands[i].toLowerCase().slice(2).padStart(64, "0");
    const selector = cmdHex.slice(0, 8);
    const flags = Number.parseInt(cmdHex.slice(8, 10), 16);
    const isExtended = (flags & WEIROLL_FLAG_EXTENDED_COMMAND) !== 0;

    let firstArgIndexHex: string | undefined;
    if (isExtended) {
      if (i + 1 < commands.length) {
        const extHex = commands[i + 1].toLowerCase().slice(2).padStart(64, "0");
        firstArgIndexHex = extHex.slice(0, 2);
      }
      i += 1;
    } else {
      firstArgIndexHex = cmdHex.slice(10, 12);
    }

    if (
      selector !== ERC20_APPROVE_SELECTOR_HEX &&
      selector !== ERC20_INCREASE_ALLOWANCE_SELECTOR_HEX
    ) {
      continue;
    }

    if (!firstArgIndexHex) continue;
    const rawIdx = Number.parseInt(firstArgIndexHex, 16);
    if (rawIdx === WEIROLL_END_OF_ARGS) continue;
    const slot = rawIdx & WEIROLL_IDX_MASK;
    const slotValue = state[slot]?.toLowerCase().slice(2) ?? "";
    if (slotValue === paddedShortcuts || slotValue.endsWith(paddedShortcuts)) {
      throw new Error(`${context} contains forbidden Enso Shortcuts approval`);
    }
  }
}

export function extractEnsoTx(response: EnsoRouteLike): {
  to: string;
  data: string;
  value: string;
} {
  const to = String(response.tx?.to ?? response.to ?? "");
  const data = String(response.tx?.data ?? response.data ?? "");
  const value = String(response.tx?.value ?? response.value ?? "0");
  return { to, data, value };
}

export function assertSafeEnsoTx(
  response: EnsoRouteLike,
  options: {
    context: string;
    strategy: EnsoRoutingStrategy;
    allowedTargets?: readonly string[];
    forbiddenTargets?: readonly string[];
    requireZeroValue?: boolean;
    requireData?: boolean;
  },
): { to: Address; data: Hex; value: bigint } {
  const { to: rawTo, data: rawData, value: rawValue } = extractEnsoTx(response);

  if (!rawTo || !isAddress(rawTo)) {
    throw new Error(`${options.context} returned invalid target address`);
  }
  const to = getAddress(rawTo);

  if (to.toLowerCase() === zeroAddress) {
    throw new Error(`${options.context} returned zero address target`);
  }
  if (isEnsoShortcutsAddress(to)) {
    throw new Error(
      `${options.context} returned forbidden Enso Shortcuts target`,
    );
  }
  if (
    options.forbiddenTargets?.some(
      (addr) => addr.toLowerCase() === to.toLowerCase(),
    )
  ) {
    throw new Error(`${options.context} returned forbidden target ${to}`);
  }

  const allowed =
    options.allowedTargets && options.allowedTargets.length > 0
      ? options.allowedTargets
      : [expectedEnsoTargetForStrategy(options.strategy)];
  if (!allowed.some((addr) => addr.toLowerCase() === to.toLowerCase())) {
    throw new Error(
      `${options.context} target must be ${allowed.join(" or ")}; got ${to}`,
    );
  }

  const requireData = options.requireData ?? true;
  if (requireData && (!isHex(rawData) || rawData.length < 10)) {
    throw new Error(`${options.context} returned invalid calldata`);
  }
  const data = (isHex(rawData) ? rawData : "0x") as Hex;

  let value: bigint;
  try {
    value = BigInt(rawValue || "0");
  } catch {
    throw new Error(`${options.context} returned invalid value ${rawValue}`);
  }
  if (value < 0n) {
    throw new Error(`${options.context} returned negative value`);
  }
  if (options.requireZeroValue && value !== 0n) {
    throw new Error(
      `${options.context} returned unexpected non-zero ETH value (${value.toString()})`,
    );
  }

  assertNoEnsoShortcutsApprovalInCalldata(data, options.context);

  return { to, data, value };
}

export function assertSafeEnsoBundleActions(
  actions: readonly Partial<EnsoBundleAction>[],
  context = "Enso bundle",
  options?: { allowBalanceAccount?: boolean },
): void {
  for (const action of actions) {
    const protocol = String(action.protocol || "").toLowerCase();
    const actionName = String(action.action || "").toLowerCase();
    const args = action.args ?? {};

    if (protocol === "erc20" && actionName === "approve") {
      assertSafeApprovalSpender(
        typeof args.spender === "string" ? args.spender : null,
        `${context} erc20 approval`,
      );
    }

    if (protocol === "enso" && actionName === "balance") {
      if (args.estimate !== undefined) {
        throw new Error(
          `${context} enso:balance must not pass estimate (triggers EnsoShortcuts approval)`,
        );
      }
      if (args.account !== undefined) {
        if (!options?.allowBalanceAccount) {
          throw new Error(
            `${context} enso:balance must not pass account unless explicitly allowed for router pulls`,
          );
        }
        if (
          typeof args.account !== "string" ||
          !isAddress(args.account) ||
          isEnsoShortcutsAddress(args.account)
        ) {
          throw new Error(
            `${context} enso:balance account must be a valid non-Shortcuts address`,
          );
        }
      }
    }

    if (protocol === "enso" && actionName === "call") {
      const method = String(args.method || "").toLowerCase();
      const callArgs = Array.isArray(args.args) ? args.args : [];
      if (method === "approve" || method === "increaseallowance") {
        assertSafeApprovalSpender(
          typeof callArgs[0] === "string" ? callArgs[0] : null,
          `${context} raw ${method}`,
        );
      }
      if (method === "transferfrom") {
        const recipient =
          typeof callArgs[1] === "string" && isAddress(callArgs[1])
            ? getAddress(callArgs[1])
            : null;
        if (recipient && isEnsoShortcutsAddress(recipient)) {
          throw new Error(
            `${context} transferFrom must not target Enso Shortcuts`,
          );
        }
      }
    }
  }
}

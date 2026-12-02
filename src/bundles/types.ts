export type EnsoRoutingStrategy = "router" | "delegate";

export interface EnsoAmountRef {
  useOutputOfCallAt: number;
}

export type EnsoActionArg =
  | string
  | number
  | boolean
  | EnsoAmountRef
  | readonly EnsoActionArg[]
  | { readonly [key: string]: EnsoActionArg };

export interface EnsoBundleAction {
  protocol: string;
  action: string;
  args: Record<string, unknown>;
}

export interface EnsoTxLike {
  to?: string | null;
  data?: string | null;
  value?: string | number | bigint | null;
}

export interface EnsoRouteLike {
  tx?: EnsoTxLike | null;
  to?: string | null;
  data?: string | null;
  value?: string | number | bigint | null;
}

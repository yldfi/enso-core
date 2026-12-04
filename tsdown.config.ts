import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "bundles/index": "src/bundles/index.ts",
    "curve-lp/index": "src/curve-lp/index.ts",
  },
  format: {
    cjs: { dts: false },
    esm: {},
  },
  dts: true,
  clean: true,
  sourcemap: true,
  minify: true,
  target: "es2020",
  platform: "neutral",
  treeshake: true,
  deps: {
    neverBundle: ["viem", "@yldfi/curve-amm-math"],
  },
  outExtensions: ({ format }) =>
    format === "cjs" ? { js: ".js" } : { js: ".mjs", dts: ".d.ts" },
});

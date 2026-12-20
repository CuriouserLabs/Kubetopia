import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // The simulator is a package: use its public entry point only.
    files: ["**/*.{js,jsx,mjs,ts,tsx}"],
    ignores: ["packages/kube-engine/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/kube-engine/src/*", "@curiouserlabs/kube-engine/*", "**/lib/k8s/*"],
          message: "Import from @curiouserlabs/kube-engine, not its internal files.",
        }],
      }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;

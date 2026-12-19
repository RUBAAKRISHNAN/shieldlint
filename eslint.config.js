import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/out/**",
      "**/generated/**",
      "**/coverage/**",
      "**/test/fixtures/**",
      "**/.vscode-test/**",
      "packages/vscode/sample/**",
      "packages/vscode/test-fixtures/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["apps/web/public/**/*.js"],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // The scanner engine must stay fully typed.
    files: ["packages/core/src/**/*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "error" },
  },
);

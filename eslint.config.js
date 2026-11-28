// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
const js = require("@eslint/js");
const globals = require("globals");
const reactHooks = require("eslint-plugin-react-hooks");
const reactRefresh = require("eslint-plugin-react-refresh");
const tseslint = require("typescript-eslint");
const reactRefreshPlugin = reactRefresh.default ?? reactRefresh;

const ignores = [
  "dist/**",
  "node_modules/**",
  "cache/**",
  "data/**",
  "docs/**",
  "*.txt",
  "*.md",
  "*_proposal.js",
  "*_proposal.ts",
];

const legacyJsRules = {
  "no-unused-vars": "off",
  "prefer-const": "off",
  "no-empty": ["error", { allowEmptyCatch: true }],
};

const relaxedTsRules = {
  "@typescript-eslint/no-explicit-any": "off",
  "@typescript-eslint/no-require-imports": "off",
  "@typescript-eslint/ban-ts-comment": "off",
  "@typescript-eslint/no-empty-object-type": "off",
  "@typescript-eslint/no-unused-vars": "off",
  "prefer-const": "off",
};

module.exports = tseslint.config(
  { ignores },
  {
    files: ["*.{js,cjs}"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: globals.node,
    },
    rules: legacyJsRules,
  },
  {
    files: ["*.mjs"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: globals.node,
    },
    rules: legacyJsRules,
  },
  {
    files: ["addon/**/*.{js,cjs,mjs}", "scripts/**/*.{js,cjs,mjs}"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: globals.node,
    },
    rules: legacyJsRules,
  },
  {
    // .mjs files are ES modules wherever they live.
    files: ["scripts/**/*.mjs"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: globals.node,
    },
    rules: legacyJsRules,
  },
  {
    files: ["addon/utils/JSONCrush.js"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: globals.node,
    },
    rules: legacyJsRules,
  },
  {
    files: ["addon/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}", "*.{ts,mts,cts}"],
    extends: [...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.node,
    },
    rules: {
      ...relaxedTsRules,
    },
  },
  {
    // Under Bun a bare `undici` is a stub that ignores dispatchers, proxies and timeouts.
    files: ["addon/**/*.{js,cjs,mjs,ts}", "scripts/**/*.{js,cjs,mjs,ts}"],
    ignores: ["addon/utils/undici.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [
          { name: "undici", message: "Import from addon/utils/undici, which loads the real package under Bun." },
          { name: "fetch-socks", message: "Use addon/utils/socksDispatcher; fetch-socks gets Bun's undici stub." },
        ],
      }],
      "no-restricted-syntax": ["error", {
        selector: "CallExpression[callee.name='require'][arguments.0.value=/^(undici|fetch-socks)$/]",
        message: "Require addon/utils/undici or addon/utils/socksDispatcher instead.",
      }],
    },
  },
  {
    files: ["configure/**/*.{ts,tsx}"],
    extends: [...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefreshPlugin,
    },
    rules: {
      ...relaxedTsRules,
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
    },
  }
);

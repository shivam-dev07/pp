// Shared flat ESLint config for all workspaces.
// Usage (eslint.config.mjs in a workspace):
//   import base from '@party/config/eslint/base.mjs';
//   export default [...base];
//
// Every workspace has two TypeScript programs:
//   tsconfig.json       -> build sources (rootDir: src)
//   tsconfig.test.json  -> tests, the Tailwind preset and test config
// The project service resolves each linted file to one of them automatically.
import js from '@eslint/js';
import importPlugin from 'eslint-plugin-import';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      '**/.turbo/**',
      // Tool config files are not part of any tsconfig program; `pnpm format:check` keeps them
      // tidy and code review covers their content.
      '**/*.config.{ts,mts,mjs,js,cjs}',
      '**/*.timestamp-*.mjs',
      '**/turbo-*.log',
      '**/eslint.config.mjs',
      // Standalone operator scripts run with plain `node` (not compiled, not typechecked), kept as
      // .mjs on purpose so they can be run against a deployed build without a toolchain.
      '**/test/live-*.mjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: process.cwd(),
      },
    },
    plugins: { import: importPlugin },
    rules: {
      // Section 0 rule 1: strict TS, no `any` without a justifying comment, no ts-ignore.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': 'allow-with-description' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],
      '@typescript-eslint/no-confusing-void-expression': 'off',
      '@typescript-eslint/consistent-type-definitions': 'off',
      '@typescript-eslint/prefer-nullish-coalescing': 'warn',
      'import/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
          'newlines-between': 'always',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],
      'no-console': 'off',
      eqeqeq: ['error', 'smart'],
    },
  },
  {
    /*
     * Deliberately plain JavaScript: `apps/server/src/party-tables.js` and the Nightshift
     * engines (`src/sunset-*.mjs`, `src/party/*.js`).
     *
     * They are compiled with `checkJs: false` and are expressly outside static type checking (see
     * PARTY_TABLES.md, "the JS rules are outside static type checking"). Type-aware rules need real
     * types, so running them over untyped JS reports hundreds of unsafe-`any` errors for code that
     * is typed to be untyped. Disable the type-checked rule set for JS/MJS sources only.
     */
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      // Plain JS has no TS `lib` to supply these Node globals, so declare the ones the Nightshift
      // server modules use. Without them `no-undef` flags every timer and `performance.now()`.
      globals: {
        performance: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
      },
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', '**/test/**/*.ts', '**/e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/unbound-method': 'off',
      // Test doubles implement an async interface without awaiting anything. A fake database that
      // returns a fixed array is *supposed* to be synchronous inside an `async` signature; forcing an
      // `await Promise.resolve()` into every stub would add noise to make a lint rule happy without
      // making the test any better. Production code keeps the rule.
      '@typescript-eslint/require-await': 'off',
    },
  },
);

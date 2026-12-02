import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**', '**/out/**', '**/release/**', '**/renderer/**', '**/node_modules/**',
      '.claude/**', 'native/**', '**/target/**', '**/*.wasm', '**/*.tsbuildinfo',
      'apps/web/public/sw.js', 'mockups/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // Only the two classic rules (v7 "recommended" adds many React-Compiler rules we don't want).
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // Deliberate style: non-null assertions on known-present typed-array/DOM values.
      '@typescript-eslint/no-non-null-assertion': 'off',
      // `any` is used intentionally at untyped boundaries (wasm/worker/vendor APIs); surface but don't fail.
      '@typescript-eslint/no-explicit-any': 'warn',
      // Best-effort code uses empty catch blocks on purpose.
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Codebase style uses `a && b()` and `(x = 1), (y = 2)` statements on purpose.
      '@typescript-eslint/no-unused-expressions': 'off',
      // Control chars in api.ts are a deliberate filename sanitiser.
      'no-control-regex': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
);

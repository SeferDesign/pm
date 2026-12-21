import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import { brandLiterals } from '@seferdesign/brand/eslint';
import { a11y } from '@seferdesign/ui/eslint';

export default [
  {
    ignores: ['**/node_modules/**', 'web/.next/**', 'web/.next-e2e/**', 'web/out/**', 'e2e/test-results/**', 'docs/**', 'docker/**', 'cli/**', 'cdk/cdk.out/**', 'apple/build/**']
  },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // Unused catch bindings and underscore-prefixed names are deliberate.
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      // A file this long is more than one thing: split it before it grows (the Rust and Swift files have a limit too: scripts/file-size.test.mjs).
      'max-lines': ['error', { max: 600, skipBlankLines: true, skipComments: true }]
    }
  },
  {
    // A test reads as one story and a fixture is data: neither is split to a size.
    files: ['**/test/**', '**/test-support/**', '**/*.test.{js,mjs}'],
    rules: { 'max-lines': 'off' }
  },
  {
    // The Next.js client: React components (JSX) that run in the browser and on the server.
    files: ['web/**/*.{js,mjs,jsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } }
    },
    rules: {
      // Marks components used only in JSX as used, so no-unused-vars stays accurate.
      'react/jsx-uses-vars': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    }
  },
  // The accessibility rules every Sefer Design Co. web app runs (jsx-a11y: names for controls, labels for inputs, keyboard access). These are pm's own form components, which a label may wrap.
  a11y({ files: ['web/**/*.{js,mjs,jsx}'], controlComponents: ['FilterSelect', 'SettingSelect', 'Combobox', 'AccessSelect'] }),
  // No color written as a value in the web's code: a color is a role (var(--primary), bg-muted). Data colors say so on their line (`brand literals web --kind web` in the lint script counts the same).
  brandLiterals({ files: ['web/**/*.{js,jsx,mjs}'] })
];

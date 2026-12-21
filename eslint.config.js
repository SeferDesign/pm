import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';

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
    plugins: { react, 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } }
    },
    rules: {
      // Accessibility of the markup: names for controls, labels for inputs, keyboard access for clickable elements.
      ...jsxA11y.flatConfigs.recommended.rules,
      // A label around one of our form components (web/components/ui/input.js and friends) is associated with it.
      'jsx-a11y/label-has-associated-control': ['error', { controlComponents: ['Input', 'Textarea', 'RichSelect', 'FilterSelect', 'SettingSelect', 'Combobox', 'ColorPicker', 'AccessSelect'], assert: 'either', depth: 4 }],
      // Opening a dialog or a page whose one job is a field puts the cursor in it; our own Input components are such fields.
      'jsx-a11y/no-autofocus': ['error', { ignoreNonDOM: true }],
      // Marks components used only in JSX as used, so no-unused-vars stays accurate.
      'react/jsx-uses-vars': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    }
  }
];

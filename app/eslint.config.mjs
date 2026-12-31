import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

export default tseslint.config(
  {
    ignores: [
      'node_modules',
      'out',
      'out-*',
      'dist',
      'release',
      // electron-vite writes this for a moment during a build, which CI runs next to the lint.
      'electron.vite.config.mts.*',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // The screens use these, and not the other way around: that makes a circle of imports.
    files: ['src/renderer/src/{api,calls,components,hooks,lib,store}/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/features/*', '**/features/*'],
              message: 'Move what is shared to lib or components.',
            },
          ],
        },
      ],
    },
  },
  {
    // A promise that nobody waits for hides its error. Write `void` where that is meant.
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: { '@typescript-eslint/no-floating-promises': 'error' },
  },
  {
    files: ['src/renderer/web-public/*.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['src/main/**/*.ts', 'src/preload/**/*.ts', 'scripts/*.{mjs,cjs}', '*.mts'],
    languageOptions: { globals: globals.node },
  },
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // Runs inside a web page, see src/main/snapchat/page.ts.
    files: ['src/main/snapchat/inject.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['scripts/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  prettier,
)

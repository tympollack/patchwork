import { react } from '@digitalcanopy/eslint-config/react';
import { staged } from '@digitalcanopy/eslint-config/staged';
import globals from 'globals';

// Ecosystem lint rollout adoption (2026-12): shared strict react config,
// staged burndown last so its severities win. Ratchet lives in the lint
// script (--max-warnings N). Explicit react version: eslint-plugin-react
// 7.x crashes on eslint 10 during version detection — pinning bypasses it.
//
// React Native/Expo shape: no browser DOM. RN runtime is node-ish plus
// fetch — covered by globals.node. require() of assets/modules is the
// idiomatic Metro pattern; tailwind/babel/metro configs and the Expo
// registerRootComponent entrypoint are legitimate CJS.
export default [
  ...react,
  {
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // Jest setup and tests: jest global plus idiomatic require() usage.
    files: ['jest.setup.js', '**/__tests__/**', '**/*.test.{ts,tsx,js}'],
    languageOptions: { globals: { ...globals.jest } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // Legitimate CJS: bundler/tailwind configs and the Expo entrypoint.
    files: [
      '*.config.js', 'babel.config.js', 'metro.config.js',
      '**/tailwind.config.{js,ts}', 'index.js', 'generate-mock-data.js',
    ],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  staged,
  {
    settings: { react: { version: '19.2.0' } },
  },
  { ignores: ['dist/**', 'coverage/**', 'public/**', 'web-build/**', '.expo/**', 'node_modules/**', 'android/**', 'ios/**'] },
];

// Code checks that run before every test and deploy.
// They catch mistakes tests can miss, like a name that was never imported.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', '.wrangler/', 'dist/', 'coverage/'] },
  js.configs.recommended,
  {
    // the Worker and tests run as modules with Cloudflare's web-style globals
    files: ['src/**/*.js', 'test/**/*.js', 'scripts/**/*.js', 'prospector/**/*.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.serviceworker, ...globals.node } },
  },
  {
    // the page script runs in the browser as a plain script
    files: ['public/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'script', globals: { ...globals.browser } },
  },
  {
    // the extension runs in the browser with the web-extension APIs (chrome.*)
    files: ['extension/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser, ...globals.webextensions } },
  },
  {
    rules: {
      'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none' }],
      eqeqeq: ['error', 'always'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },
];

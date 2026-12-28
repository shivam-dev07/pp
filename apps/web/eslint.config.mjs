import base from '@party/config/eslint/base.mjs';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  ...base,
  {
    /*
     * `public/*.js` are the plain browser scripts behind the standalone preview pages
     * (`party-tables-demo.js`, `nightshift.js`). They are static files served as-is, not part of the
     * React app's TypeScript program, so the project service cannot resolve them and lint would only
     * report a parse error. (The party-tables demo script lives here because the gateway's
     * `script-src 'self'` CSP blocks the inline <script> the page originally shipped with.)
     */
    ignores: ['public/**'],
  },
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
];

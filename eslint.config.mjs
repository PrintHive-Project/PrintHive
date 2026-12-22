import js from '@eslint/js';
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const web = ['apps/web/**/*.{js,jsx,mjs,ts,tsx}'];
const server = ['apps/api/**/*.{js,mjs,ts}', 'packages/shared-types/**/*.ts', '*.mjs'];

export default tseslint.config(
  // Frontend/ ist der alte Klick-Prototyp und wird nicht geprüft
  { ignores: ['**/dist/**', '**/.next/**', '**/next-env.d.ts', 'Frontend/**'] },
  {
    files: server,
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  // Express-Erweiterung in apps/api braucht "namespace", deshalb vorerst nur Warnung
  { files: ['apps/api/**/*.ts'], rules: { '@typescript-eslint/no-namespace': 'warn' } },
  // Die Next-Regeln gelten nur für das Web
  ...nextCoreWebVitals.map((config) => (config.ignores && !config.files && !config.rules ? config : { ...config, files: web })),
  {
    files: web,
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    settings: { next: { rootDir: 'apps/web' } },
  },
);

// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['eslint.config.mjs', 'src/blog/**'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    linterOptions: { noInlineConfig: true }, // 주석으로 규칙을 끌 수 없다
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      // 밖에서 온 값은 any 대신 unknown 으로 받고 src/shared/unknown.ts 로 확인한다
      '@typescript-eslint/no-explicit-any': 'error',
      "prettier/prettier": ["error", { endOfLine: "auto" }],
    },
  },
);

// 커밋 전 검사(.husky/pre-commit)에서 staged 파일에만 돈다.
const config = {
  "*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}": [
    "eslint --fix --no-warn-ignored --max-warnings=0",
    "prettier --write --ignore-unknown",
  ],
  "*.{json,jsonc,md,yml,yaml,css}": "prettier --write --ignore-unknown",
};

export default config;

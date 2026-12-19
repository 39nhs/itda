import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/** AI 평가 전용 (pnpm ai:eval). 모델을 실제로 부르므로 pnpm test에는 넣지 않는다. */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    include: ["tests/eval/**/*.eval.ts"],
    testTimeout: 60 * 60_000,
  },
});

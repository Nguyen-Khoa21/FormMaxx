import { defineConfig } from "vitest/config";

/** Accuracy check over labelled clips — not part of `npm test` (needs the downloaded data). */
export default defineConfig({
  test: { environment: "node", include: ["src/eval/**/*.eval.ts"] },
});

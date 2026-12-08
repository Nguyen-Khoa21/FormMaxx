import { defineConfig } from "vitest/config";

// `npm run eval`: scores the labeled clips in eval/fixtures (see eval/README.md).
export default defineConfig({
  test: {
    environment: "node",
    include: ["eval/**/*.eval.ts"],
    testTimeout: 600_000,
    silent: false,
  },
});

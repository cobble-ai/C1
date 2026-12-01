import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@openreel/core": path.resolve(__dirname, "../core/src/index.ts"),
    },
  },
});

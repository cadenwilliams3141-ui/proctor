/* The browser smoke test (web/e2e/README.md). Its own config, so the unit
 * suite (`npx vitest run`) never starts a browser or needs a database.
 *
 * Run from web/:  npx vitest run --config e2e/vitest.config.mts
 *
 * "@/lib/db" resolves to the pg shim, so the app's route handlers read the
 * smoke database; every other "@/" import is the app's own code. */

import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const web = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig({
  root: web,
  resolve: {
    alias: [
      { find: "@/lib/db", replacement: fileURLToPath(new URL("./pg-shim.mjs", import.meta.url)) },
      { find: /^@\//, replacement: web },
    ],
  },
  test: {
    include: ["e2e/**/*.e2e.mjs"],
    testTimeout: 300_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});

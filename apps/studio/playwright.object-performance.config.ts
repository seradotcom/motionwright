import { defineConfig } from "@playwright/test";
import standard from "./playwright.config";

const url = standard.use?.baseURL;
if (!url) throw new Error("Object performance requires the bounded local test URL.");
const candidateDirectory = process.env.MOTIONWRIGHT_OBJECT_PERF_CANDIDATE;
if (candidateDirectory !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(candidateDirectory)) {
  throw new Error("Object performance candidate must be one directory name inside .local.");
}
const outDir = candidateDirectory === undefined ? "dist" : ".local/" + candidateDirectory + "/dist";

export default defineConfig({
  ...standard,
  testDir: "./tooling/object-performance",
  testMatch: "performance-object.spec.ts",
  webServer: {
    command: "node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port " + new URL(url).port + " --strictPort --outDir " + outDir,
    url,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import studio from "../package.json?raw";

// The development server runs code from the modules it serves, so it stays on this computer (GHSA-p4f5-76q4-ffq7).
describe("Studio development server", () => {
  let server: ViteDevServer;
  beforeAll(async () => {
    server = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true } });
  });
  afterAll(() => server.close());

  it("listens only on this computer", () => {
    const { scripts } = JSON.parse(studio) as { scripts: Record<string, string> };
    for (const name of ["dev", "preview"]) expect(scripts[name]).toMatch(/ --host 127\.0\.0\.1 /);
  });

  it.each(["__vite-browser-external:", "__vite-optional-peer-dep:"])("keeps the requested name of %s as text", async prefix => {
    const name = "a\"`);marker();(`b";
    const loaded = await server.environments.client.pluginContainer.load(prefix + name);
    const code = typeof loaded === "string" ? loaded : loaded?.code ?? "";
    expect(code).toContain(JSON.stringify(name));
    expect(code.replaceAll(JSON.stringify(name), "")).not.toContain("marker()");
  });
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

type Pages = { page(address: string): { files: Record<string, string>; config: unknown } | undefined };
const own = (name: string) => readFileSync(fileURLToPath(new URL("../../../crates/web-scene/runtime/" + name, import.meta.url)), "utf8");
const runtime: Record<string, string> = { "guard.js": own("guard.js"), "runtime.js": own("runtime.js"), "preview.js": own("preview.js") };

/** Serves each page the way the app does: its own files, the runtime and nothing else. */
export async function serveScenes(page: Page) {
  await page.route("http://motionwright-scene.localhost/**", async route => {
    const [, address, ...rest] = new URL(route.request().url()).pathname.split("/");
    const scene = await page.evaluate(id => (window as unknown as { freeScene: Pages }).freeScene.page(id), address!);
    const path = rest.join("/");
    const headers = { "access-control-allow-origin": "*", "content-security-policy": "sandbox allow-scripts" };
    if (!scene) return route.fulfill({ status: 404, headers });
    const js = (body: string) => route.fulfill({ contentType: "text/javascript", headers, body });
    if (path === "_motionwright/scene.js") return js("window.__motionwright=" + JSON.stringify(scene.config) + ";");
    if (path.startsWith("_motionwright/")) return js(runtime[path.slice(14)] ?? "");
    const text = scene.files[path];
    if (text === undefined) return route.fulfill({ status: 404, headers });
    const tags = (names: string[]) => names.map(name => `<script src="_motionwright/${name}.js"></script>`).join("");
    return route.fulfill({ contentType: path.endsWith(".css") ? "text/css" : "text/html", headers, body: path !== "index.html" ? text : text
      .replace("<head>", "<head><style>body{margin:0;position:relative;width:1920px;height:1080px;overflow:hidden;background:#0f1216}</style>" + tags(["guard", "scene", "runtime"]))
      .replace("<body>", '<body data-composition-id="motionwright-scene" data-start="0" data-duration="4" data-width="1920" data-height="1080">')
      .replace("</body>", tags(["preview"]) + "</body>") });
  });
}

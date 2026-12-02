import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { availableParallelism, cpus, platform, release } from "node:os";
import { expect, test, type Response } from "@playwright/test";
import { fixtureBootstrap } from "../../src/fixture";
import type { Bootstrap, Project } from "../../src/types";
import { seedSyntheticProjectSelection } from "../../tests/support/selectedSyntheticProject";

const budgetMs = 100;
const samplesPerScene = 5;
const frontendIndexPath = "/assets/licenses/frontend/index.json";
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

type FrontendIndex = {
  schema?: string;
  source_binding?: { mode?: string; source_sha?: string };
  original_outputs?: { path: string; kind: string; bytes: number; sha256: string }[];
};

async function bindObservedOutput(index: FrontendIndex, response: Response, path: string, kind: "asset" | "chunk") {
  const outputs = index.original_outputs?.filter(row => row.path === path) ?? [];
  expect(outputs, "unique compiled output at " + path).toHaveLength(1);
  const [output] = outputs;
  expect(output.kind).toBe(kind);
  expect(response.status(), "browser received " + path).toBe(200);
  const bytes = await response.body();
  const observed = { path, bytes: bytes.byteLength, sha256: sha256(bytes) };
  expect(observed.bytes, "served file size at " + path).toBe(output.bytes);
  expect(observed.sha256, "served file SHA-256 at " + path).toBe(output.sha256);
  return observed;
}

test("S-profile Canvas object selection updates the inspector within the interactive budget", async ({ page, browser }, info) => {
  test.skip(process.env.MOTIONWRIGHT_OBJECT_PERF !== "1", "dedicated S-profile object selection benchmark");
  const path = process.env.MOTIONWRIGHT_OBJECT_PERF_PROJECT;
  const expectedHash = process.env.MOTIONWRIGHT_OBJECT_PERF_PROJECT_SHA256;
  if (!path || !expectedHash || !/^[a-f0-9]{64}$/.test(expectedHash)) {
    throw new Error("Point the benchmark at the retained responsiveness S prepared-project.json and its SHA-256.");
  }
  const sourceSha = process.env.MOTIONWRIGHT_OBJECT_PERF_SOURCE_SHA ?? process.env.GITHUB_SHA;
  const expectedIndex = process.env.MOTIONWRIGHT_OBJECT_PERF_FRONTEND_INDEX_SHA256;
  if (!sourceSha || !/^[a-f0-9]{40}$/.test(sourceSha) || !expectedIndex || !/^[a-f0-9]{64}$/.test(expectedIndex)) {
    throw new Error("Supply the exact frontend source SHA and the SHA-256 of its candidate frontend index.");
  }
  const indexResponse = await page.request.get(frontendIndexPath, { maxRedirects: 0 });
  expect(indexResponse.status(), "candidate frontend build index").toBe(200);
  const indexBytes = await indexResponse.body();
  const indexHash = sha256(indexBytes);
  expect(indexHash, "candidate frontend index SHA-256").toBe(expectedIndex);
  const index = JSON.parse(indexBytes.toString("utf8")) as FrontendIndex;
  expect(index.schema).toBe("motionwright.frontend-notices/1");
  expect(index.source_binding?.mode).toBe("EXACT_HEAD_AND_TRACKED_BLOBS");
  expect(index.source_binding?.source_sha, "candidate frontend source SHA").toBe(sourceSha);
  expect(Array.isArray(index.original_outputs)).toBe(true);

  const bytes = await readFile(path);
  const digest = sha256(bytes);
  expect(digest).toBe(expectedHash);
  const project = JSON.parse(bytes.toString("utf8")) as Project;
  const shape = {
    scenes: project.scenes.length,
    beats: project.scenes.reduce((sum, scene) => sum + scene.beats.length, 0),
    canvas_nodes: project.scenes.reduce((sum, scene) => sum + scene.nodes.length, 0),
    voice_duration: project.audio.voice_tracks[0]?.measured_duration,
    width: project.deliverables[0]?.width,
    height: project.deliverables[0]?.height,
    frame_rate: project.deliverables[0]?.frame_rate,
  };
  expect(shape).toEqual({
    scenes: 12, beats: 80, canvas_nodes: 300, voice_duration: { num: "300", den: "1" },
    width: 1920, height: 1080, frame_rate: { num: "30", den: "1" },
  });
  expect(new Set(project.scenes.map(scene => scene.name)).size).toBe(shape.scenes);

  const boot: Bootstrap = { project, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" } };
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedSyntheticProjectSelection(page, project.id);
  await page.addInitScript(value => {
    const permitted = new Set(["bootstrap", "project_projection_head", "open_project"]);
    const writes: string[] = [];
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args: unknown) => Promise<unknown> };
      __OBJECT_BENCH_UNEXPECTED__: string[];
    };
    runtime.__OBJECT_BENCH_UNEXPECTED__ = writes;
    runtime.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        if (permitted.has(command)) return window.__SYNTHETIC_PROJECT_READ__(command, args, value);
        if (command === "production_runtime_status") throw new Error("No production runtime is used by this benchmark.");
        writes.push(command);
        throw new Error("Object selection must stay within the read-only Project fixture.");
      },
    };
  }, boot);
  const responses: Response[] = [];
  const record = (response: Response) => {
    if (["script", "stylesheet", "font"].includes(response.request().resourceType())) responses.push(response);
  };
  page.on("response", record);
  const documentResponse = await page.goto("/");
  if (!documentResponse) throw new Error("The compiled HTML did not return a browser response.");
  const entryScripts = await page.evaluate(() => [...document.scripts].filter(script => script.src)
    .map(script => new URL(script.src).pathname));
  expect(entryScripts).toHaveLength(1);
  expect(entryScripts[0]).toMatch(/^\/assets\/[^\/]+\.js$/);
  const entryUrl = new URL(entryScripts[0], documentResponse.url()).href;
  const entryResponses = responses.filter(response => response.url() === entryUrl && response.request().resourceType() === "script");
  expect(entryResponses, "unique entry script actually loaded by the browser").toHaveLength(1);
  const documentOutput = await bindObservedOutput(index, documentResponse, "index.html", "asset");
  const entryOutput = await bindObservedOutput(index, entryResponses[0], entryScripts[0].slice(1), "chunk");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + project.revision);
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  const canvas = page.getByRole("region", { name: "Semantic canvas", exact: true });
  await expect(canvas).toBeVisible();

  const sceneSamples = [];
  for (const scene of project.scenes) {
    expect(new Set(scene.nodes.map(node => node.name)).size).toBe(scene.nodes.length);
    await page.locator(".tree-row").filter({ has: page.getByText(scene.name, { exact: true }) }).click();
    const tree = page.getByRole("complementary", { name: "Canvas object tree", exact: true });
    await expect(tree.locator(".canvas-tree-row")).toHaveCount(scene.nodes.length);
    const sampleIndexes = [0, 4, 9, 14, 19, 24];
    expect(scene.nodes.length).toBeGreaterThan(sampleIndexes[samplesPerScene]);
    const targets = sampleIndexes.map(index => {
      const node = scene.nodes[index];
      return { name: node.name, x: node.x };
    });
    const samples = await page.evaluate(async values => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>(".canvas-tree-row")];
      const xField = () => document.querySelector<HTMLInputElement>('.canvas-properties input[aria-label="Canvas X"]');
      const title = () => document.querySelector(".canvas-properties .canvas-selection-title strong");
      const measure = ({ name, x }: typeof values[number]) => {
        const candidates = buttons.filter(row => row.children[1]?.textContent === name);
        if (candidates.length !== 1) throw new Error("The benchmark object was not present exactly once.");
        const button = candidates[0];
        const started = performance.now();
        button.click();
        return new Promise<number>((resolve, reject) => {
          let frames = 0;
          const check = () => {
            const input = xField();
            if (button.classList.contains("selected") && title()?.textContent === name &&
                input?.value.trim() && Number(input.value) === x) {
              requestAnimationFrame(() => resolve(performance.now() - started));
              return;
            }
            if (++frames > 120) { reject(new Error("The inspector did not resolve the selected object.")); return; }
            requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
      };
      await measure(values[0]);
      const measured: number[] = [];
      for (const value of values.slice(1)) measured.push(await measure(value));
      return measured;
    }, targets);
    sceneSamples.push({ scene_id: scene.id, objects: scene.nodes.length, samples_ms: samples });
  }

  page.off("response", record);
  const origin = new URL(documentResponse.url()).origin;
  const observedAssets = [entryOutput];
  for (const response of responses) {
    if (response === entryResponses[0]) continue;
    const url = new URL(response.url());
    expect(url.origin, "compiled asset came from the same local frontend").toBe(origin);
    const kind = response.request().resourceType() === "script" ? "chunk" : "asset";
    observedAssets.push(await bindObservedOutput(index, response, url.pathname.slice(1), kind));
  }
  const samples = sceneSamples.flatMap(scene => scene.samples_ms);
  const ranked = [...samples].sort((a, b) => a - b);
  const p95 = ranked[Math.ceil(ranked.length * .95) - 1];
  const report = {
    schema: "motionwright.ui-object-selection/1",
    source_sha: sourceSha,
    frontend: { mode: "production", index_sha256: indexHash, document: documentOutput, loaded_assets: observedAssets },
    fixture: { sha256: digest, bytes: bytes.byteLength, shape },
    runner: {
      platform: platform(), release: release(), parallelism: availableParallelism(),
      cpu: cpus()[0]?.model ?? null, browser: browser.version(), viewport: page.viewportSize(),
    },
    surface: "Canvas object-tree click to confirmed object title, transform field and next animation frame",
    budget_ms: budgetMs,
    sample_count: samples.length,
    p95_ms: p95,
    max_ms: ranked.at(-1),
    scenes: sceneSamples,
  };
  const reportPath = info.outputPath("object-selection.json");
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  await info.attach("object-selection-evidence", { path: reportPath, contentType: "application/json" });
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + project.revision);
  expect(await page.evaluate(() => (window as unknown as { __OBJECT_BENCH_UNEXPECTED__: string[] })
    .__OBJECT_BENCH_UNEXPECTED__)).toEqual([]);
  expect(samples).toHaveLength(shape.scenes * samplesPerScene);
  expect(p95).toBeLessThan(budgetMs);
});

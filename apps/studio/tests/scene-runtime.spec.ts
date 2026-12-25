import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const crate = (path: string) => readFileSync(fileURLToPath(new URL("../../../crates/web-scene/" + path, import.meta.url)));
/** Four seconds at 30 fps. Each picture says its number in eight black or white columns. */
const footage = readFileSync(fileURLToPath(new URL("./fixtures/frame-codes.webm", import.meta.url)));

/** One scene page inside a stand-in for the Studio, which owns the clock. */
async function open(page: Page, body: string, adjustments: unknown[] = []) {
  const config = { adjustments, canvas: null, captions: null, composition: "motionwright-scene", duration: 3, fps: 30, height: 180, seed: 5, values: {}, width: 320 };
  const files: Record<string, [string, string | Buffer]> = {
    "studio.html": ["text/html", '<iframe src="index.html" width="320" height="180"></iframe>'],
    "index.html": ["text/html", `<!doctype html><html><head><style>body{margin:0}canvas,video{position:absolute;left:0;top:0;width:320px;height:180px}</style>
      <script>window.__motionwright=${JSON.stringify(config)}</script><script src="runtime.js"></script>
      <script type="importmap">{"imports":{"three":"./three.module.js"}}</script></head>
      <body data-composition-id="motionwright-scene" data-start="0" data-duration="3" data-width="320" data-height="180">${body}<script src="preview.js"></script></body></html>`],
    "runtime.js": ["text/javascript", crate("runtime/runtime.js")],
    "preview.js": ["text/javascript", crate("runtime/preview.js")],
    "three.module.js": ["text/javascript", crate("library/three/three.module.js")],
    "three.core.js": ["text/javascript", crate("library/three/three.core.js")],
    "footage.webm": ["video/webm", footage],
  };
  await page.route("http://scene.test/**", route => {
    const [contentType, content] = files[new URL(route.request().url()).pathname.slice(1)] ?? ["", ""];
    if (!contentType) return route.fulfill({ status: 404 });
    const from = /bytes=(\d+)-/.exec(route.request().headers().range ?? "")?.[1];
    if (from === undefined) return route.fulfill({ contentType, body: content });
    return route.fulfill({ status: 206, contentType, body: (content as Buffer).subarray(Number(from)),
      headers: { "accept-ranges": "bytes", "content-range": `bytes ${from}-${content.length - 1}/${content.length}` } });
  });
  await page.addInitScript(() => {
    addEventListener("message", event => { if (event.data?.type === "ready") document.documentElement.dataset.ready = ""; });
  });
  await page.goto("http://scene.test/studio.html");
  await expect(page.locator("html[data-ready]")).toBeAttached();
  return page.frame({ url: /index\.html/ })!;
}
const clock = (page: Page, time: number, playing: boolean) => page.evaluate(([time, playing]) =>
  frames[0]!.postMessage({ motionwright: "studio", type: "clock", time, playing }, "*"), [time, playing] as const);
/** The number a picture says. */
const readCode = `window.code = id => {
  const context = new OffscreenCanvas(64, 4).getContext("2d");
  context.drawImage(document.getElementById(id), 0, 0, 64, 4);
  const pixels = context.getImageData(0, 0, 64, 4).data;
  return Array.from({ length: 8 }, (_, bit) => pixels[(64 * 2 + 4 + 8 * bit) * 4 + 1] > 128 ? 1 : 0).reduce((sum, bit) => sum * 2 + bit, 0);
};`;

test("a drawing that copies a 3D scene shows the same moment, not the one before", async ({ page }) => {
  const scene = await open(page, `<canvas id="copy" width="320" height="180"></canvas><canvas id="view" width="320" height="180"></canvas><script>
    ${readCode}
    const gl = view.getContext("webgl"), context = copy.getContext("2d");
    let now = 0, drawn = 0;
    mw.onFrame(({ frame }) => { now = frame; context.drawImage(view, 0, 0); });
    mw.onFrame(() => { drawn += 1; });
    mw.scene3d("bars", { scene: { name: "bars" }, camera: {}, render() {
      gl.enable(gl.SCISSOR_TEST);
      for (let bit = 0; bit < 8; bit += 1) {
        const on = now >> (7 - bit) & 1;
        gl.scissor(bit * 40, 0, 40, 180); gl.clearColor(on, on, on, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      }
    } });
    window.at = time => { drawn = 0; __motionwrightScene.seek(time); return [code("copy"), drawn]; };
  </script>`);
  // Only the drawing that copies it is made again.
  for (const frame of [12, 45, 3]) expect(await scene.evaluate(time => (window as never as { at(time: number): number[] }).at(time), (frame + 0.01) / 30)).toEqual([frame, 1]);
});

test("a drawing and a 3D scene show the picture of a video once the recorder has it", async ({ page }) => {
  const scene = await open(page, `<video id="clip" src="footage.webm" data-start="0" data-duration="3" muted></video>
    <canvas id="flat" width="320" height="180"></canvas><canvas id="view"></canvas><script type="module">
    import * as THREE from "three";
    ${readCode}
    const clip = document.getElementById("clip"), flat = document.getElementById("flat").getContext("2d");
    const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById("view"), preserveDrawingBuffer: true });
    renderer.setSize(320, 180, false);
    const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-160, 160, 90, -90, 0.1, 10);
    camera.position.z = 5;
    const map = new THREE.VideoTexture(clip); map.colorSpace = THREE.SRGBColorSpace;
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(320, 180), new THREE.MeshBasicMaterial({ map })));
    mw.onFrame(() => flat.drawImage(clip, 0, 0, 320, 180));
    mw.scene3d("film", { scene, camera, render: () => renderer.render(scene, camera) });
    // What the recorder does: it moves the page, and then puts the picture beside the video.
    window.record = async number => {
      __motionwrightScene.seek(0.5);
      const picture = clip.nextElementSibling.classList.contains("__render_frame__") ? clip.nextElementSibling : document.createElement("img");
      picture.className = "__render_frame__"; clip.after(picture);
      const drawing = Object.assign(document.createElement("canvas"), { width: 320, height: 180 }), context = drawing.getContext("2d");
      for (let bit = 0; bit < 8; bit += 1) { context.fillStyle = number >> (7 - bit) & 1 ? "#fff" : "#000"; context.fillRect(bit * 40, 0, 40, 180); }
      picture.src = drawing.toDataURL();
      await picture.decode();
      return [code("flat"), code("view")];
    };
  </script>`);
  for (const number of [170, 85, 7]) expect(await scene.evaluate(number => (window as never as { record(number: number): Promise<number[]> }).record(number), number)).toEqual([number, number]);
});

test("an object keeps what was changed by hand when the scene places it while drawing", async ({ page }) => {
  const adjustments = [{ target: { kind: "object3d", scene: "space", path: "block" }, label: "Block", property: "x", value: 100 }];
  const scene = await open(page, `<canvas id="view"></canvas><script type="module">
    import * as THREE from "three";
    const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById("view"), preserveDrawingBuffer: true });
    renderer.setSize(320, 180, false);
    const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-160, 160, 90, -90, 0.1, 10);
    camera.position.z = 5;
    const block = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial()); block.name = "block"; scene.add(block);
    // Drawn twice, the way effects do.
    mw.scene3d("space", { scene, camera, render() { block.position.set(-100, 0, 0); renderer.render(scene, camera); renderer.render(scene, camera); } });
    window.lit = x => {
      const gl = renderer.getContext(), pixel = new Uint8Array(4);
      __motionwrightScene.seek(0.4); gl.readPixels(x, 90, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return [pixel[0] > 128, block.position.x];
    };
  </script>`, adjustments);
  const lit = (x: number) => scene.evaluate(x => (window as never as { lit(x: number): unknown[] }).lit(x), x);
  expect(await lit(160)).toEqual([true, -100]);
  expect(await lit(60)).toEqual([false, -100]);
});

test("pieces of the same footage never show pictures from outside", async ({ page }) => {
  const scene = await open(page, `<video id="one" src="footage.webm" data-start="0" data-duration="1" data-media-start="0.5" muted></video>
    <video id="two" src="footage.webm" data-start="1" data-duration="1" data-media-start="2" muted></video><script>${readCode}</script>`);
  const shown = (id: string) => scene.evaluate(id => { const video = document.getElementById(id) as HTMLVideoElement;
    return { code: (window as never as { code(id: string): number }).code(id), waiting: video.paused && !video.seeking }; }, id);
  await clock(page, 0.4, false);
  // The next piece already waits on its first picture.
  await expect.poll(() => shown("two")).toEqual({ code: 60, waiting: true });
  await expect.poll(() => shown("one")).toEqual({ code: 27, waiting: true });
  // At the end it stops on its last one, although the footage goes on.
  await clock(page, 0.99, true);
  await page.waitForTimeout(200);
  await clock(page, 0.995, true);
  await expect.poll(() => shown("one")).toEqual({ code: 44, waiting: true });
});

test("the recorder draws each moment once, although it asks for it three times", async ({ page }) => {
  const scene = await open(page, `<script>
    let drawn = [];
    mw.onFrame(({ time }) => { drawn.push(time); });
    window.ask = (...times) => { drawn = [];
      for (const [time, quiet] of times) __timelines["motionwright-scene"].totalTime(time, quiet);
      return drawn; };
  </script>`);
  const ask = (...times: [number, boolean][]) => scene.evaluate(times => (window as never as { ask(...times: [number, boolean][]): number[] }).ask(...times), times);
  expect(await ask([1, false], [0.999, true], [1, true])).toEqual([1]);
  expect(await ask([1, true])).toEqual([1]);
  expect(await ask([1, false], [2, true])).toEqual([1, 2]);
});

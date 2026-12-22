/* Connects a preview page with the Studio around it.
 *
 * The Studio owns the clock and draws the selection. This page only answers
 * what is under a point, where it is now, and how it looks. Nothing here is
 * trusted by the other side: it reads every answer as plain data. */
(() => {
  "use strict";
  const scene = window.__motionwrightScene;
  const { parts, width, height } = window.__motionwright;
  const studio = window.parent;
  const send = message => studio.postMessage({ motionwright: "scene", ...message }, "*");
  const round = value => Math.round(value * 100) / 100;

  /* ---- Video ---- */
  // The recorder places footage by itself. Here it follows the same attributes.
  const followClock = (time, playing) => {
    for (const video of document.querySelectorAll("video[data-start]")) {
      const local = time - (Number(video.dataset.start) || 0);
      const length = Number(video.dataset.duration) || Infinity;
      const showing = local >= 0 && local < length;
      video.style.visibility = showing ? "" : "hidden";
      video.muted = true;
      const rate = Number(video.dataset.playbackRate) || 1;
      const at = (Number(video.dataset.mediaStart) || 0) + Math.max(0, local) * rate;
      if (showing && playing) {
        if (Math.abs(video.currentTime - at) > 0.15) video.currentTime = at;
        video.playbackRate = rate;
        if (video.paused) video.play().catch(() => {});
      } else {
        if (!video.paused) video.pause();
        if (showing && Math.abs(video.currentTime - at) > 0.001) video.currentTime = at;
      }
    }
  };

  /* ---- Elements ---- */
  const own = element => element.closest("[data-motionwright-canvas], [data-motionwright-captions]");
  const only = (selector, element) => {
    try { const found = document.querySelectorAll(selector); return found.length === 1 && found[0] === element; } catch { return false; }
  };
  const selectorOf = element => {
    const steps = [];
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      const byId = node.id && "#" + CSS.escape(node.id);
      if (byId && only(byId, node)) return [byId, ...steps].join(" > ");
      const alike = [...(node.parentElement?.children ?? [])].filter(item => item.localName === node.localName);
      steps.unshift(CSS.escape(node.localName) + ":nth-of-type(" + (alike.indexOf(node) + 1) + ")");
    }
    return ["body", ...steps].join(" > ");
  };
  const words = element => (element.textContent ?? "").replace(/\s+/g, " ").trim();
  /** Only text, even if a scene wrapped its words to move them. */
  const writable = element => element instanceof HTMLElement && Boolean(words(element))
    && (element.hasAttribute("data-motionwright-split") || [...element.children].every(child => child.localName === "br"));
  const names = { img: "Image", video: "Video", canvas: "Drawing", svg: "Vector drawing", path: "Shape", rect: "Shape", circle: "Shape", ellipse: "Shape", line: "Line" };
  const partOf = target => parts.find(part => part.target.kind === target.kind && (target.kind === "element"
    ? (() => { try { return document.querySelector(part.target.selector) === scene.locate(target.selector); } catch { return false; } })()
    : part.target.scene === target.scene && part.target.path === target.path));
  const labelOf = element => {
    const text = words(element);
    if (writable(element) || (text && element instanceof SVGTextContentElement)) return text.length > 60 ? text.slice(0, 57) + "..." : text;
    const name = element.getAttribute("aria-label") || element.getAttribute("alt") || element.id;
    if (name) return name.replace(/[-_]+/g, " ").replace(/^./, letter => letter.toUpperCase()).slice(0, 60);
    return names[element.localName] ?? "Group";
  };
  const named = (target, fallback) => partOf(target)?.label ?? fallback;
  const elementItem = element => {
    const target = { kind: "element", selector: selectorOf(element) };
    return { target, label: named(target, labelOf(element)) };
  };
  const boxOf = element => {
    const { x, y, width: w, height: h } = element.getBoundingClientRect();
    return { x: round(x), y: round(y), width: round(w), height: round(h) };
  };
  const strength = element => {
    let amount = 1;
    for (let node = element; node; node = node.parentElement) amount *= Number(getComputedStyle(node).opacity);
    return amount;
  };
  /** How one unit of its own movement shows on the page: [x to x, x to y, y to x, y to y]. */
  const axesOf = element => {
    if (element.ownerSVGElement) {
      const matrix = element.parentNode.getScreenCTM?.();
      if (matrix) return [matrix.a, matrix.b, matrix.c, matrix.d];
    }
    let total = new DOMMatrix();
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      const turn = parseFloat(style.rotate) || 0, sizes = style.scale === "none" ? [1] : style.scale.split(" ").map(Number);
      const own = new DOMMatrix().rotateSelf(turn).scaleSelf(sizes[0], sizes[1] ?? sizes[0]);
      if (style.transform !== "none") own.multiplySelf(new DOMMatrix(style.transform));
      total = own.multiply(total);
    }
    return [total.a, total.b, total.c, total.d];
  };
  const describeElement = element => {
    const style = getComputedStyle(element);
    const ancestors = [];
    for (let node = element.parentElement; node && node !== document.body && ancestors.length < 12; node = node.parentElement) ancestors.unshift(elementItem(node));
    const drawn = element instanceof SVGElement && !(element instanceof SVGSVGElement);
    return {
      ...elementItem(element), ancestors, box: boxOf(element), axes: axesOf(element),
      kind: writable(element) ? "text" : names[element.localName] ? element.localName : "group",
      text: writable(element) ? words(element) : null,
      style: {
        color: drawn ? style.fill : style.color, background: style.backgroundColor, font_size: parseFloat(style.fontSize),
        font_weight: Number(style.fontWeight), font_family: style.fontFamily, letter_spacing: parseFloat(style.letterSpacing) || 0,
        line_height: parseFloat(style.lineHeight) / parseFloat(style.fontSize) || 1.2, radius: parseFloat(style.borderRadius) || 0,
        width: round(element.offsetWidth || boxOf(element).width), height: round(element.offsetHeight || boxOf(element).height),
      },
    };
  };

  /* ---- Objects of a 3D scene ---- */
  const canvasOf = world => world.canvas ?? document.querySelector("canvas");
  const pathOf = object => {
    const steps = [];
    for (let node = object; node.parent; node = node.parent) {
      const first = node.name && !node.name.includes("/") && node.parent.children.find(child => child.name === node.name) === node;
      steps.unshift(first ? node.name : "#" + node.parent.children.indexOf(node));
    }
    return steps.join("/");
  };
  const objectItem = (name, object) => {
    const target = { kind: "object3d", scene: name, path: pathOf(object) };
    const kind = object.isLight ? "Light" : object.isMesh ? "Object" : "Group";
    return { target, label: named(target, object.name ? object.name.replace(/[-_]+/g, " ") : kind) };
  };
  const objectBox = (world, object) => {
    const view = canvasOf(world)?.getBoundingClientRect();
    if (!view || !world.camera) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    object.traverse(child => {
      if (!child.geometry || !child.visible) return;
      if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
      const { min, max } = child.geometry.boundingBox;
      for (let corner = 0; corner < 8; corner += 1) {
        const point = min.clone().set(corner & 1 ? max.x : min.x, corner & 2 ? max.y : min.y, corner & 4 ? max.z : min.z)
          .applyMatrix4(child.matrixWorld).project(world.camera);
        const x = view.x + (point.x + 1) / 2 * view.width, y = view.y + (1 - point.y) / 2 * view.height;
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    });
    if (!Number.isFinite(left + top + right + bottom)) return null;
    return { x: round(left), y: round(top), width: round(right - left), height: round(bottom - top) };
  };
  const objectAxes = (world, object) => {
    const view = canvasOf(world)?.getBoundingClientRect();
    if (!view || !world.camera || !object.parent) return [1, 0, 0, 1];
    const step = 0.01;
    const place = (x, y) => {
      const point = object.position.clone();
      point.x += x; point.y += y;
      point.applyMatrix4(object.parent.matrixWorld).project(world.camera);
      return [point.x / 2 * view.width, -point.y / 2 * view.height];
    };
    const from = place(0, 0), right = place(step, 0), up = place(0, step);
    return [right[0] - from[0], right[1] - from[1], up[0] - from[0], up[1] - from[1]].map(value => value / step);
  };
  const describeObject = (name, world, object) => {
    const ancestors = [];
    for (let node = object.parent; node?.parent && ancestors.length < 12; node = node.parent) ancestors.unshift(objectItem(name, node));
    const color = object.material?.color;
    return { ...objectItem(name, object), ancestors, box: objectBox(world, object), axes: objectAxes(world, object), kind: "object3d", text: null,
      style: color ? { color: "#" + color.getHexString() } : {} };
  };
  let three = null;
  const objectAt = (element, x, y) => {
    for (const [name, world] of scene.worlds) {
      if (canvasOf(world) !== element || !world.camera) continue;
      const view = element.getBoundingClientRect();
      const point = { x: (x - view.x) / view.width * 2 - 1, y: 1 - (y - view.y) / view.height * 2 };
      if (three) {
        const ray = new three.Raycaster();
        ray.setFromCamera(point, world.camera);
        const seen = object => { for (let node = object; node; node = node.parent) if (!node.visible) return false; return true; };
        const hit = ray.intersectObject(world.scene, true).find(item => seen(item.object));
        if (!hit) continue;
        let object = hit.object;
        while (!object.name && object.parent?.parent && object.parent.name) object = object.parent;
        return describeObject(name, world, object);
      }
    }
    return null;
  };

  /* ---- Answers ---- */
  const at = (x, y) => {
    const seen = document.elementsFromPoint(x, y).filter(element => element !== document.documentElement && element !== document.body
      && !own(element) && strength(element) > 0.02);
    // A vignette or gradient over everything is rarely what someone points at.
    const covers = element => { const box = element.getBoundingClientRect(); return box.width * box.height > width * height * 0.9; };
    for (const element of [...seen.filter(item => !covers(item)), ...seen.filter(covers)]) {
      if (element.localName === "canvas") {
        const object = objectAt(element, x, y);
        if (object) return object;
        if (scene.worlds.size) continue;
      }
      return describeElement(element.closest("[data-motionwright-split]") ?? element);
    }
    return null;
  };
  const describe = target => {
    if (target?.kind === "element") {
      const element = scene.locate(target.selector);
      return element ? { ...describeElement(element), target } : null;
    }
    const world = scene.worlds.get(target?.scene);
    const object = world && scene.findObject(world.scene, target.path);
    return object ? { ...describeObject(target.scene, world, object), target } : null;
  };
  /** What someone can choose without pointing: named parts, words, media and 3D objects. */
  const layers = () => {
    const items = [], seen = new Set();
    const add = item => {
      const key = JSON.stringify(item.target);
      if (items.length < 300 && !seen.has(key)) { seen.add(key); items.push(item); }
    };
    for (const part of parts) if (describe(part.target)) add({ target: part.target, label: part.label });
    for (const element of document.body.querySelectorAll("*")) {
      if (own(element) || ["script", "style", "source", "defs", "template"].includes(element.localName)) continue;
      const split = element.closest("[data-motionwright-split]");
      if (split && split !== element) continue;
      if (writable(element) || element.id || ["img", "video", "text"].includes(element.localName)) add(elementItem(element));
    }
    for (const [name, world] of scene.worlds) world.scene.traverse(object => { if (object.name && object.parent) add(objectItem(name, object)); });
    return items;
  };

  let clock = { time: 0, playing: false }, selected = null, pending = false, ready = false;
  const draw = () => {
    pending = false;
    scene.seek(clock.time);
    followClock(clock.time, clock.playing);
    const element = selected?.kind === "element" ? scene.locate(selected.selector) : null;
    const world = selected?.kind === "object3d" ? scene.worlds.get(selected.scene) : null;
    const object = world && scene.findObject(world.scene, selected.path);
    send({ type: "frame", time: clock.time, box: element ? boxOf(element) : object ? objectBox(world, object) : null });
  };
  const request = () => { if (ready && !pending) { pending = true; requestAnimationFrame(draw); } };

  addEventListener("message", event => {
    if (event.source !== studio || event.data?.motionwright !== "studio") return;
    const { type, id } = event.data;
    if (type === "clock") { clock = { time: Number(event.data.time) || 0, playing: Boolean(event.data.playing) }; request(); }
    if (!ready) return;
    if (type === "select") { selected = event.data.target ?? null; request(); }
    if (type === "adjust") {
      scene.adjust(event.data.adjustments);
      send({ type: "adjusted", id, lost: scene.unresolved().map(({ target, label, property }) => ({ target, label, property })) });
      request();
    }
    if (type === "point") send({ type: "answer", id, item: at(Number(event.data.x), Number(event.data.y)) });
    if (type === "describe") send({ type: "answer", id, item: describe(event.data.target) });
    if (type === "layers") send({ type: "answer", id, items: layers() });
  });
  // Footage shows its first picture only once it has loaded.
  addEventListener("loadeddata", request, true);
  scene.listeners.problem.push(problem => { if (ready) send({ type: "problem", ...problem }); });

  scene.ready.then(async () => {
    if (scene.worlds.size) three = await import("three").catch(() => null);
    ready = true;
    draw();
    send({ type: "ready", problems: scene.problems });
  }).catch(error => send({ type: "failed", detail: String(error?.message ?? error).slice(0, 600) }));
})();

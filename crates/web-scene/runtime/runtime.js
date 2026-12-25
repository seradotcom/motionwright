/* Runs inside every web scene, in the Studio preview and in the final render.
 *
 * One clock drives everything: `seek(seconds)` puts style animations, drawing
 * callbacks and exposed 3D scenes at that exact time. Adjustments made on the
 * picture are applied on top of whatever the scene does, never by rewriting it.
 */
(() => {
  "use strict";
  const config = window.__motionwright;
  const { width, height, fps, duration, seed } = config;
  const problems = [];
  const report = (kind, detail) => {
    if (problems.length < 200 && !problems.some(item => item.kind === kind && item.detail === detail)) {
      problems.push({ kind, detail });
      listeners.problem.forEach(listener => listener({ kind, detail }));
    }
  };
  const listeners = { problem: [], seek: [] };
  addEventListener("error", event => {
    if (event.target && event.target !== window) {
      report("missing_file", String(event.target.currentSrc || event.target.src || event.target.href || "").slice(0, 300));
    } else report("error", String(event.message).slice(0, 600) + (event.lineno ? " (line " + event.lineno + ")" : ""));
  }, true);
  addEventListener("motionwright-missing", event => report("missing_file", String(event.detail).slice(0, 300)));
  addEventListener("unhandledrejection", event => report("error", String(event.reason?.message ?? event.reason).slice(0, 600)));
  addEventListener("securitypolicyviolation", event => report("blocked_request", String(event.blockedURI).slice(0, 300)));

  // Every frame may be drawn by another worker, so chance has to be repeatable.
  const generator = start => {
    let state = start >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = Math.imul(state ^ (state >>> 15), 1 | state);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  };
  Math.random = generator(seed);

  /* ---- Animation ---- */
  const curves = {
    linear: "linear",
    in: "cubic-bezier(0.55, 0, 1, 0.45)",
    out: "cubic-bezier(0.16, 1, 0.3, 1)",
    "in-out": "cubic-bezier(0.65, 0, 0.35, 1)",
    back: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  };
  /** A damped spring written as a CSS curve. Bounce 0 settles without passing the target. */
  const spring = (bounce = 0.3) => {
    const amount = Math.min(0.95, Math.max(0, Number(bounce) || 0));
    const damping = 1 - amount, frequency = 2 * Math.PI, points = [];
    const settle = damping >= 1 ? 1.6 : Math.min(8, 5 / (damping * frequency) + 0.35);
    for (let step = 0; step <= 60; step += 1) {
      const time = settle * step / 60;
      const value = damping >= 1
        ? 1 - Math.exp(-frequency * time) * (1 + frequency * time)
        : 1 - Math.exp(-damping * frequency * time) * (Math.cos(frequency * Math.sqrt(1 - damping ** 2) * time)
          + damping / Math.sqrt(1 - damping ** 2) * Math.sin(frequency * Math.sqrt(1 - damping ** 2) * time));
      points.push((step === 60 ? 1 : value).toFixed(4));
    }
    return "linear(" + points.join(", ") + ")";
  };
  const elements = target => typeof target === "string" ? [...document.querySelectorAll(target)]
    : target instanceof Element ? [target] : [...(target ?? [])];
  const known = new Set();
  // element -> property -> its animations, in the order they were written.
  const tracks = new Map();
  const described = new Set(["offset", "computedOffset", "easing", "composite"]);
  /** Every property gets its own animation, so an entrance and an exit written
   *  for the same element can overlap in time without cancelling each other. */
  const animate = (target, keyframes, options = {}) => {
    const { at = 0, duration: length = 0.6, ease = "out", stagger = 0, repeat = 1, alternate = false, composite = "replace" } = options;
    const list = elements(target);
    if (!list.length) report("missing_element", String(target));
    const frames = new KeyframeEffect(null, keyframes).getKeyframes();
    const properties = [...new Set(frames.flatMap(Object.keys))].filter(name => !described.has(name));
    return list.flatMap((element, index) => properties.map(property => {
      const own = frames.filter(frame => property in frame)
        .map(frame => ({ offset: frame.computedOffset, easing: frame.easing, [property]: frame[property] }));
      const animation = element.animate(own, {
        delay: (at + index * stagger) * 1000,
        duration: Math.max(0, length) * 1000,
        easing: curves[ease] ?? ease,
        iterations: repeat === "forever" ? Math.max(1, Math.ceil(duration / Math.max(length, 0.001))) : repeat,
        direction: alternate ? "alternate" : "normal",
        fill: "both",
        composite,
      });
      animation.pause();
      known.add(animation);
      if (composite === "replace") {
        if (!tracks.has(element)) tracks.set(element, new Map());
        const track = tracks.get(element);
        track.set(property, [...(track.get(property) ?? []), animation]);
      }
      return animation;
    }));
  };
  /** Of several animations of one property, those that have not started yet do
   *  nothing, and the one that started last wins whatever order they were written in. */
  const silent = time => {
    const quiet = new Set();
    for (const [element, properties] of tracks) {
      if (!element.isConnected) { tracks.delete(element); continue; }
      for (const list of properties.values()) {
        if (list.length < 2) continue;
        const starts = list.map(animation => Number(animation.effect.getTiming().delay) / 1000);
        let winner = -1;
        starts.forEach((start, index) => {
          if (start <= time + 1e-6 && (winner < 0 || start >= starts[winner])) winner = index;
        });
        if (winner < 0) winner = starts.indexOf(Math.min(...starts));
        list.forEach((animation, index) => {
          if (index > winner || (index !== winner && starts[index] > time + 1e-6)) quiet.add(animation);
        });
      }
    }
    return quiet;
  };
  /** Wraps words or characters so they can move on their own. Reads the text as it is now. */
  const split = (target, unit = "words") => (keepText(), elements(target)).flatMap(element => {
    element.setAttribute("data-motionwright-split", "");
    const pieces = [];
    const visit = node => {
      if (node.nodeType === Node.ELEMENT_NODE) { [...node.childNodes].forEach(visit); return; }
      if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) return;
      const holder = document.createDocumentFragment();
      const parts = unit === "characters"
        ? [...new Intl.Segmenter(document.documentElement.lang || undefined, { granularity: "grapheme" }).segment(node.data)].map(item => item.segment)
        : node.data.split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (!part.trim()) { holder.append(part); continue; }
        const piece = document.createElement("span");
        piece.style.display = "inline-block";
        piece.textContent = part;
        holder.append(piece);
        pieces.push(piece);
      }
      node.replaceWith(holder);
    };
    visit(element);
    return pieces;
  });

  const callbacks = [];
  const waits = [];
  const worlds = new Map();

  /* ---- Adjustments ---- */
  const same = (left, right) => left.kind === right.kind && left.selector === right.selector
    && left.scene === right.scene && left.path === right.path;
  let adjustments = config.adjustments.map(item => ({ ...item }));
  const sheet = document.head.appendChild(document.createElement("style")).sheet;
  const tagged = new Map();   // selector -> { element, id, rule, layers, shift }
  let tags = 0;
  const written = new WeakMap();   // element -> { original, value }
  const styles = {
    color: "color", background: "background", font_size: "font-size", font_family: "font-family",
    font_weight: "font-weight", letter_spacing: "letter-spacing", line_height: "line-height",
    width: "width", height: "height", radius: "border-radius",
  };
  const lengths = new Set(["font_size", "letter_spacing", "width", "height", "radius"]);
  const motion = new Set(["x", "y", "scale", "rotation", "opacity"]);
  const locate = selector => { try { return document.querySelector(selector); } catch { return null; } };

  const applyElement = selector => {
    const element = locate(selector);
    let entry = tagged.get(selector);
    if (!element) return false;
    if (!entry || entry.element !== element) {
      entry?.layers.forEach(layer => { known.delete(layer); layer.cancel(); });
      const id = String(entry?.id ?? ++tags);
      element.setAttribute("data-motionwright-adjusted", id);
      if (!entry) sheet.insertRule('[data-motionwright-adjusted="' + id + '"] {}', sheet.cssRules.length);
      entry = { element, id, rule: entry?.rule ?? sheet.cssRules[sheet.cssRules.length - 1], layers: [], shift: 0 };
      tagged.set(selector, entry);
    }
    const values = new Map(adjustments.filter(item => item.target.selector === selector).map(item => [item.property, item.value]));

    // The text is written once per element, so a scene that later splits it
    // into words splits the adjusted text and keeps its own animation.
    if (values.has("text")) {
      const previous = written.get(element);
      if (previous?.value !== values.get("text")) {
        written.set(element, { original: previous?.original ?? element.innerHTML, value: values.get("text") });
        element.textContent = String(values.get("text"));
      }
    } else if (written.has(element)) {
      element.innerHTML = written.get(element).original;
      written.delete(element);
    }

    entry.rule.style.cssText = "";
    for (const [property, value] of values) {
      if (property === "text" || property === "start" || motion.has(property)) continue;
      if (property === "hidden") { if (value) entry.rule.style.setProperty("visibility", "hidden", "important"); continue; }
      const name = property.startsWith("css:") ? property.slice(4) : styles[property];
      const text = typeof value === "number" && lengths.has(property) ? value + "px" : String(value);
      if (!name || !CSS.supports(name, text)) { report("unusable_adjustment", property + ": " + text); continue; }
      entry.rule.style.setProperty(name, text, "important");
      if (property === "color" && element instanceof SVGElement) entry.rule.style.setProperty("fill", text, "important");
    }

    // Added on top of the scene's own movement instead of replacing it.
    entry.layers.forEach(layer => { known.delete(layer); layer.cancel(); });
    entry.layers = [];
    const layer = (property, value) => {
      const animation = element.animate({ [property]: [value, value] },
        { duration: duration * 1000 + 1000, fill: "both", composite: "add" });
      animation.pause();
      animation.__motionwrightLayer = true;
      known.add(animation);
      entry.layers.push(animation);
    };
    const number = (property, neutral) => values.has(property) ? Number(values.get(property)) : neutral;
    const x = number("x", 0), y = number("y", 0), scale = number("scale", 1), rotation = number("rotation", 0), opacity = number("opacity", 1);
    if ((scale !== 1 || rotation !== 0 || x || y) && getComputedStyle(element).display === "inline") {
      entry.rule.style.setProperty("display", "inline-block", "important");
    }
    if (x || y) layer("translate", x + "px " + y + "px");
    if (scale !== 1 || rotation !== 0) layer("transform", "rotate(" + rotation + "deg) scale(" + scale + ")");
    if (opacity !== 1) layer("filter", "opacity(" + Math.max(0, opacity) + ")");

    const shift = number("start", 0);
    if (shift !== entry.shift) {
      for (const animation of collect()) {
        if (animation.__motionwrightLayer || !element.contains(animation.effect?.target)) continue;
        const timing = animation.effect.getTiming();
        animation.effect.updateTiming({ delay: Number(timing.delay) + (shift - entry.shift) * 1000 });
      }
      entry.shift = shift;
    }
    return true;
  };
  // A scene can write its words after they were adjusted, or on every frame.
  const words = text => String(text).replace(/\s+/g, "");
  const keepText = () => {
    for (const { element } of tagged.values()) {
      const own = written.get(element);
      if (!own || words(element.textContent) === words(own.value)) continue;
      own.original = element.innerHTML;
      element.textContent = String(own.value);
    }
  };
  const applyElements = () => {
    const selectors = new Set(adjustments.filter(item => item.target.kind === "element").map(item => item.target.selector));
    for (const selector of selectors) applyElement(selector);
    for (const selector of [...tagged.keys()]) if (!selectors.has(selector)) {
      applyElement(selector);
      const entry = tagged.get(selector);
      entry.element.removeAttribute("data-motionwright-adjusted");
      tagged.delete(selector);
    }
  };
  // Elements are adjusted as soon as they exist, before the scripts after them run.
  const observer = new MutationObserver(() => {
    for (const item of adjustments) if (item.target.kind === "element") {
      const entry = tagged.get(item.target.selector);
      if (!entry || !entry.element.isConnected) applyElement(item.target.selector);
    }
    keepText();
  });
  const watch = () => { if (adjustments.length) observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true }); };
  watch();

  const findObject = (root, path) => path.split("/").reduce((object, step) => {
    if (!object) return null;
    const index = /^#(\d+)$/.exec(step);
    return index ? object.children[Number(index[1])] ?? null : object.children.find(child => child.name === step) ?? null;
  }, root);
  const radians = Math.PI / 180;
  const objectEdits = {
    x: (object, value) => { object.position.x += value; },
    y: (object, value) => { object.position.y += value; },
    z: (object, value) => { object.position.z += value; },
    scale: (object, value) => object.scale.multiplyScalar(value),
    rotation_x: (object, value) => { object.rotation.x += value * radians; },
    rotation_y: (object, value) => { object.rotation.y += value * radians; },
    rotation_z: (object, value) => { object.rotation.z += value * radians; },
    hidden: (object, value) => { if (value) object.visible = false; },
    color: (object, value) => { object.material?.color?.set(value); },
  };
  /** Moves the adjusted objects of a 3D scene, and returns what puts them back. */
  const place = (world, own) => {
    const restore = [];
    for (const item of own) {
      const object = findObject(world.scene, item.target.path);
      if (!object || !objectEdits[item.property]) continue;
      const position = object.position.clone(), scale = object.scale.clone(), rotation = object.rotation.clone();
      const visible = object.visible, color = object.material?.color?.clone();
      restore.push(() => {
        object.position.copy(position); object.scale.copy(scale); object.rotation.copy(rotation);
        object.visible = visible; if (color) object.material.color.copy(color);
      });
      objectEdits[item.property](object, item.value);
    }
    return () => restore.reverse().forEach(undo => undo());
  };
  /** The scene may set its objects inside its own `render`, more than once per
   *  frame. So they are adjusted when three.js is about to draw, not before. */
  const drawWorld = (name, world) => {
    const own = adjustments.filter(item => item.target.kind === "object3d" && item.target.scene === name), scene = world.scene;
    if (!own.length) { world.render(); return; }
    if (!scene.isScene) {
      const undo = place(world, own);
      try { world.render(); } finally { undo(); }
      return;
    }
    const { onBeforeRender, onAfterRender } = scene, held = [];
    scene.onBeforeRender = function (...given) {
      onBeforeRender.apply(this, given);
      held.push(place(world, own));
      if (scene.matrixWorldAutoUpdate !== false) scene.updateMatrixWorld();
    };
    scene.onAfterRender = function (...given) {
      held.pop()?.();
      onAfterRender.apply(this, given);
    };
    try { world.render(); } finally {
      while (held.length) held.pop()();
      Object.assign(scene, { onBeforeRender, onAfterRender });
    }
  };

  /* ---- Pictures a drawing takes from elsewhere ---- */
  // A drawing can copy a 3D scene, which is drawn after it, or a video, whose
  // picture arrives later. Then it is drawn once more when the picture is there.
  const webgl = new WeakSet(), readers = { world: new Set(), video: new Set() };
  let drawing = null;
  const recorded = video => { const next = video.nextElementSibling; return next?.classList.contains("__render_frame__") ? next : null; };
  const taken = source => {
    if (source instanceof HTMLVideoElement) {
      if (drawing) readers.video.add(drawing);
      // The recorder never plays a video: it puts each picture next to it.
      return recorded(source) ?? source;
    }
    if (drawing && webgl.has(source)) readers.world.add(drawing);
    return source;
  };
  const wrap = (type, method, index) => {
    const original = type?.prototype[method];
    if (!original) return;
    type.prototype[method] = function (...given) {
      const at = index < 0 ? given.length + index : index;
      const source = given[at];
      if (source !== null && typeof source === "object") given[at] = taken(source);
      // A picture that is still loading has nothing to copy yet.
      if (given[at] !== source && !given[at].naturalWidth) given[at] = source;
      return original.apply(this, given);
    };
  };
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest);
    if (context && /webgl|webgpu/.test(kind)) webgl.add(this);
    return context;
  };
  for (const type of [window.CanvasRenderingContext2D, window.OffscreenCanvasRenderingContext2D]) {
    wrap(type, "drawImage", 0); wrap(type, "createPattern", 0);
  }
  for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { wrap(type, "texImage2D", -1); wrap(type, "texSubImage2D", -1); }
  /** three.js only looks at a video while it plays, and here nothing plays by itself. */
  const videoTextures = world => {
    const found = [];
    const look = value => { if (value?.isVideoTexture) found.push(value); };
    look(world.scene.background); look(world.scene.environment);
    world.scene.traverse?.(object => {
      for (const material of [object.material].flat()) if (material) {
        Object.values(material).forEach(look);
        Object.values(material.uniforms ?? {}).forEach(uniform => look(uniform?.value));
      }
    });
    return found;
  };

  /* ---- Clock ---- */
  const collect = () => {
    for (const animation of document.getAnimations()) known.add(animation);
    return known;
  };
  let now = 0;
  const seek = time => {
    now = Math.min(duration, Math.max(0, Number(time) || 0));
    const animations = collect(), quiet = silent(now);
    for (const animation of animations) {
      const target = animation.effect?.target;
      if (target && !target.isConnected) { known.delete(animation); continue; }
      if (quiet.has(animation)) { if (animation.playState !== "idle") animation.cancel(); continue; }
      if (animation.playState !== "paused") animation.pause();
      animation.currentTime = now * 1000;
    }
    draw(callbacks);
    listeners.seek.forEach(listener => listener(moment()));
  };
  const moment = () => ({ time: now, progress: duration ? now / duration : 0, frame: Math.round(now * fps) });
  const attempt = work => { try { work(); } catch (error) { report("error", String(error?.message ?? error).slice(0, 600)); } };
  const run = list => {
    const frame = moment();
    for (const callback of list) { drawing = callback; attempt(() => callback(frame)); }
    drawing = null;
  };
  let filmed = new Set();
  const draw = list => {
    for (const kind of Object.values(readers)) for (const callback of list) kind.delete(callback);
    run(list);
    filmed = new Set();
    for (const [name, world] of worlds) {
      const textures = videoTextures(world);
      if (textures.length) filmed.add(name);
      for (const texture of textures) texture.needsUpdate = Boolean(recorded(texture.image)) || texture.image?.readyState >= 2;
      attempt(() => drawWorld(name, world));
    }
    if (readers.world.size) run([...readers.world]);
  };
  /** The pictures of the videos have arrived, so whatever shows them is drawn again. */
  const refresh = () => { if (readers.video.size || filmed.size) draw(callbacks); };
  // The recorder waits for each picture to be ready, and this is part of it.
  const decode = HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode = function () {
    const done = decode.call(this);
    return this.classList.contains("__render_frame__") ? done.then(refresh) : done;
  };

  window.mw = Object.freeze({
    width, height, fps, duration,
    values: Object.freeze({ ...config.values }),
    animate, split, spring,
    random: start => generator((seed ^ Math.imul(start | 0, 0x9e3779b1)) >>> 0),
    onFrame: callback => { callbacks.push(callback); },
    /** Lets the Studio read and adjust the objects of a 3D scene. `render` draws one frame. */
    scene3d: (name, world) => {
      if (!world?.scene || typeof world.render !== "function") throw new Error("scene3d needs { scene, render }");
      worlds.set(String(name), world);
    },
    /** Delays the first frame until a font, model or texture is ready. */
    wait: promise => { waits.push(Promise.resolve(promise)); return promise; },
  });
  window.__motionwrightScene = {
    seek, refresh, problems, listeners, worlds, locate, findObject,
    get time() { return now; },
    get adjustments() { return adjustments; },
    adjust(next) { adjustments = next.map(item => ({ ...item })); watch(); applyElements(); seek(now); },
    unresolved() {
      return adjustments.filter(item => item.target.kind === "element" ? !locate(item.target.selector)
        : !worlds.has(item.target.scene) || !findObject(worlds.get(item.target.scene).scene, item.target.path));
    },
  };

  const settled = async () => {
    await Promise.all([...document.images].map(image => image.decode?.().catch(() => report("missing_file", image.src.slice(0, 300)))));
    await document.fonts.ready;
    // A wait may register another one while it resolves.
    for (let index = 0; index < waits.length; index += 1) await waits[index].catch(error => report("error", String(error?.message ?? error)));
  };
  const loaded = new Promise(resolve => {
    if (document.readyState === "complete") resolve(); else addEventListener("load", resolve, { once: true });
  });
  // Tells the page recorder what drives this page and when it may start.
  window.__hf = window.__hf || {};
  window.__hf.buildReady = { ...window.__hf.buildReady, motionwright: loaded.then(settled) };
  window.__motionwrightScene.ready = loaded.then(settled).then(() => {
    applyElements();
    for (const item of window.__motionwrightScene.unresolved()) report("lost_adjustment", item.label);
    seek(0);
  });
  // The recorder asks for each moment three times: as it is, almost there and
  // again. Other engines need it. Here it would only draw everything three times.
  let shown = null;
  const turn = (value, quiet) => {
    if (quiet && shown !== null && Math.abs(value - shown) < 0.002) return;
    seek(value);
    shown = now;
    queueMicrotask(() => { shown = null; });
  };
  window.__timelines = window.__timelines || {};
  window.__timelines[config.composition] = {
    play() {}, pause() { return this; }, paused: () => true, kill() {},
    time(value) { if (value === undefined) return now; seek(value); return this; },
    totalTime(value, quiet) { if (value === undefined) return now; turn(value, quiet); return this; },
    seek(value, quiet) { turn(value, quiet); return this; },
    progress(value) { if (value === undefined) return duration ? now / duration : 0; seek(value * duration); return this; },
    duration: () => duration, totalDuration: () => duration, timeScale: () => 1,
    getChildren: () => [], eventCallback() { return this; },
  };
})();

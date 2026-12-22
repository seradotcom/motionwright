/* Draws the scene's Canvas objects on top of its page, from saved data.
 *
 * Coordinates, curves, baselines and clipping match the Studio's Canvas, so
 * an object looks the same while it is edited and in the finished video. */
(() => {
  "use strict";
  const { canvas, width, height } = window.__motionwright;
  if (!canvas) return;
  const { projection, camera, nodes } = canvas;
  const NS = "http://www.w3.org/2000/svg";
  const make = (name, attributes = {}, parent = null) => {
    const element = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attributes)) if (value != null) element.setAttribute(key, value);
    parent?.append(element);
    return element;
  };
  const svg = make("svg", { viewBox: "0 0 " + width + " " + height, width, height, "data-motionwright-canvas": "" });
  svg.style.cssText = "position:absolute;left:0;top:0;z-index:2147483000;overflow:hidden;pointer-events:none;isolation:" + (canvas.blends ? "auto" : "isolate");
  const defs = make("defs", {}, svg);
  const view = make("g", {}, svg);

  const ease = (progress, curve) => curve === "hold" ? 0
    : curve === "ease_in_out" ? progress * progress * (3 - 2 * progress)
      : curve === "ease_out_cubic" ? 1 - (1 - progress) ** 3 : progress;
  const sample = (base, keys, time) => {
    let from = base, start = 0;
    for (const key of keys) {
      if (time < key.at) return key.at > start ? from + (key.value - from) * ease((time - start) / (key.at - start), key.curve) : from;
      from = key.value; start = key.at;
    }
    return from;
  };
  const properties = ["x", "y", "width", "height", "rotation_deg", "opacity"];
  // Centers follow the frame; sizes keep their proportions.
  const place = (node, time) => {
    const pose = {};
    for (const property of properties) pose[property] = sample(node[property], node.tracks[property] ?? [], time);
    const w = pose.width * projection.object, h = pose.height * projection.object;
    return { ...pose, width: w, height: h,
      x: (pose.x + pose.width / 2) * projection.x + projection.left - w / 2,
      y: (pose.y + pose.height / 2) * projection.y + projection.top - h / 2 };
  };

  const drawn = nodes.map((node, index) => {
    if (node.kind === "group" || node.kind === "clip_group") return { node, group: true };
    const outer = make("g", {}, view);
    if (node.blend !== "normal") outer.style.mixBlendMode = node.blend;
    let clip = null;
    if (node.clips.length) {
      const id = "motionwright-clip-" + index;
      clip = make("rect", {}, make("clipPath", { id, clipPathUnits: "userSpaceOnUse" }, defs));
      outer.setAttribute("clip-path", "url(#" + id + ")");
    }
    const inner = make("g", { "data-motionwright-object": node.id }, outer);
    const paint = { fill: node.fill, stroke: node.stroke, "stroke-width": node.stroke_width * projection.object };
    if (node.kind !== "text") return { node, outer, inner, clip, shape: make(node.kind === "circle" ? "ellipse" : "rect", paint, inner) };
    const size = node.font_size * projection.object;
    const shape = make("text", { fill: node.fill, "font-family": node.font_family, "font-size": size, "font-weight": node.font_weight }, inner);
    const lines = node.text.split("\n").map((line, row) => {
      const element = make("tspan", { dy: row ? size * node.line_height : 0 }, shape);
      element.textContent = line;
      return element;
    });
    return { node, outer, inner, clip, shape, lines, size };
  });
  const byId = new Map(drawn.map(item => [item.node.id, item.node]));

  const draw = ({ time }) => {
    if (camera) {
      const x = sample(camera.x, camera.tracks.x ?? [], time) * projection.x + projection.left;
      const y = sample(camera.y, camera.tracks.y ?? [], time) * projection.y + projection.top;
      const zoom = sample(camera.zoom, camera.tracks.zoom ?? [], time);
      view.setAttribute("transform", "translate(" + width / 2 + " " + height / 2 + ") rotate(" + -camera.rotation_deg
        + ") scale(" + zoom + ") translate(" + -x + " " + -y + ")");
    }
    for (const item of drawn) {
      if (item.group) continue;
      const pose = place(item.node, time);
      item.inner.setAttribute("opacity", pose.opacity);
      item.inner.setAttribute("transform", "rotate(" + pose.rotation_deg + " " + (pose.x + pose.width / 2) + " " + (pose.y + pose.height / 2) + ")");
      if (item.lines) {
        item.shape.setAttribute("x", pose.x);
        item.shape.setAttribute("y", pose.y + item.size * 0.88);
        item.lines.forEach(line => line.setAttribute("x", pose.x));
      } else if (item.node.kind === "circle") {
        for (const [key, value] of [["cx", pose.x + pose.width / 2], ["cy", pose.y + pose.height / 2], ["rx", pose.width / 2], ["ry", pose.height / 2]]) item.shape.setAttribute(key, value);
      } else for (const key of ["x", "y", "width", "height"]) item.shape.setAttribute(key, pose[key]);
      if (item.clip) {
        const areas = item.node.clips.map(id => place(byId.get(id), time));
        const left = Math.max(...areas.map(area => area.x)), top = Math.max(...areas.map(area => area.y));
        item.clip.setAttribute("x", left); item.clip.setAttribute("y", top);
        item.clip.setAttribute("width", Math.max(0, Math.min(...areas.map(area => area.x + area.width)) - left));
        item.clip.setAttribute("height", Math.max(0, Math.min(...areas.map(area => area.y + area.height)) - top));
      }
    }
  };
  document.body.append(svg);
  window.mw.onFrame(draw);
})();

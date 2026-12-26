/* Shows the saved captions over any scene, however the scene is drawn. */
(() => {
  "use strict";
  const { captions, width, height } = window.__motionwright;
  const size = Math.round(Math.min(width, height) * 0.044);
  const layer = document.body.appendChild(document.createElement("div"));
  layer.setAttribute("data-motionwright-captions", "");
  layer.style.cssText = "all:initial;position:absolute;z-index:2147483001;left:8%;right:8%;pointer-events:none;"
    + "display:flex;justify-content:center;bottom:" + Math.round(height * (height > width ? 0.16 : 0.07)) + "px";
  const cues = captions.cues.map(cue => {
    const line = layer.appendChild(document.createElement("div"));
    line.style.cssText = "display:none;max-width:100%;color:#fff;font:600 " + size
      + "px/1.52 \"Instrument Sans Variable\",sans-serif;text-align:center;"
      + "white-space:pre-line;overflow-wrap:break-word;text-wrap:balance";
    // The dark shape follows each line, so a short last line stays compact.
    const words = line.appendChild(document.createElement("span"));
    words.style.cssText = "padding:" + size * 0.18 + "px " + size * 0.42 + "px;border-radius:" + size * 0.3 + "px;"
      + "background:rgba(10,12,16,0.74);-webkit-box-decoration-break:clone;box-decoration-break:clone";
    for (const [text, strong] of cue.runs) {
      const run = words.appendChild(document.createElement("span"));
      run.textContent = text;
      if (strong) run.style.cssText = "font-weight:700;color:" + captions.accent;
    }
    return { line, start: cue.start, end: cue.end };
  });
  window.mw.onFrame(({ time }) => {
    for (const { line, start, end } of cues) {
      line.style.display = time + 1e-6 >= start && time + 1e-6 < end ? "block" : "none";
    }
  });
})();

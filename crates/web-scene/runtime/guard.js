/* First thing in a preview page, before anything the scene brings. */
(() => {
  "use strict";
  // The page is already isolated; this also takes away whatever the window may
  // have left within its reach.
  const hide = (owner, name) => {
    try { delete owner[name]; } catch { /* defined for good: covered below */ }
    if (owner[name] === undefined) return;
    try { Object.defineProperty(owner, name, { value: undefined, configurable: false, writable: false }); } catch { /* read only */ }
  };
  for (const name of Object.getOwnPropertyNames(window)) if (/^__TAURI/i.test(name) || name === "ipc") hide(window, name);
  if (window.chrome) hide(window.chrome, "webview");
  if (window.webkit) hide(window, "webkit");
  // Nothing in a scene needs a connection, and these are the ones a page's
  // content policy does not cover.
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) hide(window, name);

  // Some windows cannot play footage straight from the scene's folder, though
  // they can read it. There it is read in parts and played from memory.
  const { fetch, Blob, URL } = window;
  const kept = new Map();
  const read = async address => {
    const parts = [];
    for (let from = 0; ;) {
      const answer = await fetch(address + "?from=" + from);
      if (!answer.ok) throw new Error(String(answer.status));
      const part = await answer.blob();
      if (!part.size) break;
      parts.push(part);
      from += part.size;
    }
    if (!parts.length) throw new Error("empty");
    return URL.createObjectURL(new Blob(parts, { type: parts[0].type }));
  };
  addEventListener("error", event => {
    const element = event.target;
    const video = element?.localName === "source" ? element.parentElement : element;
    const address = element?.src;
    if (video?.localName !== "video" || !address?.startsWith(document.baseURI.replace(/[^/]*$/, ""))) return;
    event.stopImmediatePropagation();
    if (!kept.has(address)) kept.set(address, read(address));
    kept.get(address).then(copy => { video.src = copy; }, () => video.dispatchEvent(new CustomEvent("motionwright-missing", { bubbles: true, detail: address })));
  }, true);
})();

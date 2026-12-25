# Writing a scene

A scene is a small web page that draws one shot of the film. Motionwright opens it in an isolated browser, moves its clock and records every frame, then joins all the scenes with the voice, music and captions. HTML, CSS, SVG, canvas, WebGL and three.js all work, alone or mixed. There is no list of allowed effects: if a browser can draw it, the scene can use it.

## The page
- `index.html` is the entry. Add as many other files as you like (`style.css`, `scene.js`, `shaders/glow.glsl`) and load them by relative path. ES modules work.
- Design for the stage in `film.formats`, where the first one is the main one. The short side is always 1080, and 4K is recorded at a higher density, so sizes in px never change. When there is more than one format, the same page is recorded in each: place things from `mw.width` and `mw.height`, or with percentages and `@media (orientation: portrait)`.
- Keep text at least 5% away from the edges. Backgrounds can fill the whole stage.
- The body is already the size of the stage, without margins, with the brand background, text color and font. `Instrument Sans Variable` and `IBM Plex Mono` are available, plus the brand's own fonts by family name.
- There is no network. Fonts, scripts and media from a URL do not load. Use the project's media through `assets`, or draw it.
- Sound belongs to the film, not to the page.
- `<video id="clip" src="media/clip.mp4" muted playsinline data-start="0" data-duration="6">` plays in step with the film: `data-start` is when it begins inside the scene, and `data-media-start` skips the beginning of the file. Never call `play()`. Several videos can use pieces of the same file. A canvas, a shader or a three.js `VideoTexture` can read a video too: add `crossorigin="anonymous"` to it, keep it in the page with its size, cover it if it should not be seen instead of hiding it with `display: none`, and copy it inside `mw.onFrame` or `render`. The code that copies it runs again when the picture arrives, so it has to give the same result twice.

## Time
Everything follows one clock that can jump to any second, in any order. Real time does not exist: `setTimeout`, `setInterval`, `requestAnimationFrame`, `Date.now()` and `video.play()` do not move a scene.
- CSS animations written with `@keyframes` follow the clock.
- `mw.animate(target, keyframes, { at, duration, ease, stagger, repeat, alternate, composite })` animates any CSS property. Times are in seconds. `target` is a selector, an element or a list. `ease` is `linear`, `in`, `out`, `in-out`, `back`, `mw.spring(bounce)` or any CSS easing. `repeat` is a number or `"forever"`. Write an entrance and an exit as two calls.
- `mw.split(target, "words" | "characters")` wraps the text and returns the pieces, ready for `mw.animate` with `stagger`.
- `mw.onFrame(({ time, progress, frame }) => { ... })` draws one frame of a canvas, shader or 3D scene. Compute everything from `time`. Do not add to the previous frame, because a frame can be drawn more than once. All of them run in the order they were written, and then the 3D scenes are drawn. A 2D canvas can still copy a 3D one with `drawImage`: it is drawn again after it.
- `mw.random(n)` returns a repeatable generator: `const next = mw.random(1); next()`. `Math.random` is also repeatable.
- `mw.wait(promise)` holds the first frame until a model, texture or font is ready.
- `mw.width`, `mw.height`, `mw.fps`, `mw.duration` describe the stage.

## 3D
`import * as THREE from "three"` works without adding a file. Create the renderer with `{ antialias: true, preserveDrawingBuffer: true }`, name the objects, and expose the scene with `mw.scene3d("name", { scene, camera, render })`, where `render` draws one frame. Motionwright calls it for you, and the person can then move, turn, scale and recolor each object by its name. Move objects in `mw.onFrame`, or inside `render` just before drawing. Videos are recorded without a graphics card, so 3D takes longer to make than to play: keep shadows, transparent layers and full-screen shaders to what the shot needs.

## What the person can change
The person edits the picture afterwards, by clicking on it or with controls. Help them:
- Give the important elements a stable `id` and keep it in later versions. Manual adjustments are saved apart from your code and stay attached to it.
- `parts` names the important regions in plain words: `{ "id": "title", "label": "Title", "target": { "kind": "element", "selector": "#title" } }`. Objects of a 3D scene use `{ "kind": "object3d", "scene": "name", "path": "phone/screen" }`.
- `controls` are the values worth changing without touching the code: `{ "id": "accent", "label": "Accent color", "part": "title", "value": { "kind": "color" }, "default": "#FFD166" }`. Kinds are `text`, `color`, `number` with `min`, `max` and `step`, `toggle`, and `choice` with `options`. Read them with `mw.values.accent`.
- Neither list limits what can be edited. They only make it easier.

## Media
`assets` places project media in the page's folder: `{ "path": "media/photo.png", "asset_id": "<id from the media list>" }`. Then use `<img src="media/photo.png">`. Images, videos, fonts, `.glb` models and data files all work.

## Good shots
- Something should already be on screen within the first half second, and something should keep moving until the end.
- When there is a voice, `spoken` gives each phrase and its seconds inside the scene. Bring things in on the words that name them.
- Captions are added by Motionwright near the bottom when the format shows them. Keep that band calm.
- Do not write placeholder text or invent figures, logos or quotes. Use what the brief, the script and the media give you.

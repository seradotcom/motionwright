# The engine that records scenes

**Make video** needs a browser, FFmpeg, Node and the scene runner: about 260 MB on Windows. The installer does not carry them. The first time the application opens it downloads them, shows how far it is, and lets the person start working meanwhile. Nobody sets up a connection by hand.

## What the person sees

- A small window, only as large as its content, with the progress, the time left and two buttons: **Pause** and **Start working**. When the person goes in, or when everything is ready, it grows to the usual size and becomes the Studio. This happens once per computer account.
- After entering, a small button with the percentage. It opens the list of downloads and minimizes it again, and opens by itself only when one stops. **Make video** says that it is waiting for the download.
- A download that stops, also by closing the application or losing the connection, goes on from where it was.
- An update only downloads the parts that changed.
- If a file of the engine disappears, for example because of an antivirus, starting a video brings it again.

Any other download of the application goes in the same list: call `useDownload` from `apps/studio/src/downloads/downloads.ts`. The button is in the corner, or in a rail that renders `<DownloadsDock rail />`.

A copy of the application without the `engine/` folder shows none of this and keeps using the connection chosen in **Integrations**.

## What travels with the application

The `engine/` folder next to the application's resources holds:

| File | What it is |
| --- | --- |
| `semwrightd`, `semwright`, `semwright-hyperframes-driver` | The broker, its client and the scene driver. On Linux, also `semwright-sandbox`. |
| `scenes.json` | The engine pack: every part, where it comes from, its size and its digest. |
| `parts/<sha256>` | Parts that come with the application instead of being downloaded. |

`tooling/engine-pack/stage.py` puts that folder together from a pack and the compiled programs, and writes the build configuration that ships it:

```sh
python tooling/engine-pack/stage.py --pack <pack> --programs target/release --out /tmp/engine
(cd apps/desktop && npm --prefix ../studio exec -- tauri build --config /tmp/engine.tauri.json)
```

The ordinary package jobs do not use it: carrying the engine in a public installer also needs its entries in the distribution review.

## The pack

One pack describes one engine on one platform. The format, `motionwright.engine-pack/1`, does not know about any engine in particular, so others can use it.

```json
{
  "schema": "motionwright.engine-pack/1",
  "engine": "scenes",
  "version": "0.8.181-1",
  "platform": "windows-x86_64",
  "parts": [{
    "name": "ffprobe",
    "url": "https://registry.npmjs.org/…/win32-x64-5.1.0.tgz",
    "format": "tar-gz",
    "sha256": "…", "bytes": 28822426, "unpacked_bytes": 80995328,
    "take": [{ "from": "package/ffprobe.exe", "to": "runtime/tools/ffprobe.exe" }],
    "programs": ["runtime/tools/ffprobe.exe"]
  }]
}
```

- The description ships inside the application, so the application decides which bytes it accepts. An address is only a place to look: a part with another digest is never unpacked.
- `take` says which files of the archive are used and where they go, always inside `runtime/` or `tools/`. Links, unusual names and anything larger than announced are refused.
- A part without `url` must be in `parts/`. A part found there is never downloaded, which also makes an installation without a connection possible.
- What is already in place is recorded per part in `installed.json`.

Build a pack with `tooling/engine-pack/build.py` and a recipe such as `tooling/engine-pack/scenes.windows-x86_64.json`. The recipe names the archives that come from their official address. The tool installs the pinned Node packages, seals the runtime, checks the program versions, and writes the description and the remaining parts. It publishes nothing: `--address` only writes down where the parts will be.

Windows needs a Node program with a fix that no official release carries yet, so the recipe takes it with `--node`.

## While it runs

`crates/local-engine` keeps everything in a private folder of the computer, outside roaming profiles. Each project gets its own broker, with one driver, its own folders and no network. The broker runs the same sandbox and the same checks as a connection made by hand. It stops with the application, also if the application ends badly. Finished scenes stay in `work/`, so making a video again records only what changed.

`cargo run -p motionwright-local-engine --example make-a-video -- <engine folder> <private folder>` does all of it from the command line: it downloads, installs, starts the engine and makes a short MP4. The Windows workflow runs it on every change, and then does the same from the application's window.

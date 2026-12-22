//! One scene as a folder of files that opens on its own.
use crate::{Error, Result, canvas, document};
use motionwright_domain::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, Read, Write},
    path::Path,
};
use uuid::Uuid;

pub const SCENE_BUNDLE_SCHEMA: &str = "motionwright.web-scene/1";
pub const SCENE_MANIFEST: &str = "motionwright-scene.json";
/// Raise it when the same saved scene would draw differently.
const COMPILER: &str = "motionwright-web-scene/1";
const COMPOSITION: &str = "motionwright-scene";
const RUNTIME: &str = include_str!("../runtime/runtime.js");
const CANVAS: &str = include_str!("../runtime/canvas.js");
const CAPTIONS: &str = include_str!("../runtime/captions.js");
const PREVIEW: &str = include_str!("../runtime/preview.js");
const GUARD: &str = include_str!("../runtime/guard.js");
const FONTS: [(&str, &[u8]); 2] = [
    (
        "instrument-sans.woff2",
        include_bytes!(
            "../../../apps/studio/src/assets/semantic-graph-fonts/instrument-sans/files/instrument-sans-latin-wght-normal.woff2"
        ),
    ),
    (
        "ibm-plex-mono.woff2",
        include_bytes!(
            "../../../apps/studio/src/assets/semantic-graph-fonts/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2"
        ),
    ),
];
/// A bundled library: its import name, its entry file and its files.
type Library = (
    &'static str,
    &'static str,
    &'static [(&'static str, &'static [u8])],
);

/// Libraries a scene can import by name without adding a file.
const LIBRARIES: [Library; 1] = [(
    "three",
    "three.module.js",
    &[
        (
            "three.module.js",
            include_bytes!("../library/three/three.module.js"),
        ),
        (
            "three.core.js",
            include_bytes!("../library/three/three.core.js"),
        ),
    ],
)];
/// The scheme the Studio serves preview pages from.
pub const PREVIEW_SCHEME: &str = "motionwright-scene";

/// Nothing outside the scene's own folder, even if the page asks for it.
pub fn content_policy(purpose: Purpose) -> String {
    let own = match purpose {
        Purpose::Render => "'self'".to_owned(),
        // A preview page has no origin of its own, so it names where its files
        // come from. Each preview lives under an address that cannot be guessed.
        Purpose::Preview => {
            format!("{PREVIEW_SCHEME}: http://{PREVIEW_SCHEME}.localhost")
        }
    };
    format!(
        "default-src {own} data: blob: 'unsafe-inline' 'unsafe-eval'; \
         connect-src {own} data: blob:; object-src 'none'; frame-src data: blob:; \
         form-action 'none'; base-uri 'none'"
    )
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneFile {
    pub path: String,
    pub sha256: String,
    pub bytes: u64,
}

/// What the renderer checks before it opens the page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneManifest {
    pub schema: String,
    pub scene_id: Uuid,
    pub width: u32,
    pub height: u32,
    /// Physical pixels per page pixel, 1 or 2.
    pub density: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub frames: u64,
    pub files: Vec<SceneFile>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SceneContent {
    Bytes(Cow<'static, [u8]>),
    /// Copied from the project's own storage when the folder is written.
    Asset {
        asset_id: Uuid,
        sha256: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SceneBundle {
    /// Names the exact picture: equal fingerprints give equal clips.
    pub fingerprint: String,
    pub scene_id: Uuid,
    pub width: u32,
    pub height: u32,
    pub density: u32,
    pub frame_rate: RationalTime,
    pub frames: u64,
    pub contents: BTreeMap<String, SceneContent>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Purpose {
    Render,
    /// Adds the bridge the Studio uses to play, select and adjust.
    Preview,
}

pub(crate) fn digest(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// The stage and how many physical pixels each of its pixels takes.
pub fn stage_size(profile: &DeliverableProfile) -> (u32, u32, u32) {
    let (width, height) = profile.stage_size();
    // The recorder draws at double density only for these shapes.
    let doubles = matches!((width, height), (1920, 1080) | (1080, 1920) | (1080, 1080));
    let larger = profile.width.min(profile.height) > 1080;
    (width, height, if larger && doubles { 2 } else { 1 })
}

fn font_face(family: &str, path: &str, weight: &str) -> String {
    format!(
        "@font-face{{font-family:{};src:url(\"{path}\");font-weight:{weight};font-display:block}}",
        serde_json::Value::from(family)
    )
}

fn brand_fonts(project: &Project) -> impl Iterator<Item = (&str, &Asset, String)> {
    project
        .visual_language
        .fonts
        .iter()
        .enumerate()
        .filter(|(_, font)| font.rights_status == RightsStatus::Cleared)
        .filter_map(|(index, font)| {
            let id = font.source.strip_prefix("asset:")?.parse::<Uuid>().ok()?;
            let asset = project
                .assets
                .iter()
                .find(|asset| asset.id == id && asset.content_sha256.is_some())?;
            let extension = asset
                .name
                .rsplit_once('.')
                .map(|(_, extension)| extension.to_ascii_lowercase())
                .filter(|extension| {
                    matches!(extension.as_str(), "ttf" | "otf" | "woff" | "woff2")
                })?;
            Some((
                font.family.as_str(),
                asset,
                format!("{FREE_SCENE_RESERVED_DIRECTORY}/fonts/brand-{index}.{extension}"),
            ))
        })
}

/// Whether authored code imports a library by its bare name.
fn imports(text: &str, name: &str) -> bool {
    ['"', '\''].iter().any(|quote| {
        [format!("{quote}{name}{quote}"), format!("{quote}{name}/")]
            .iter()
            .any(|needle| text.contains(needle.as_str()))
    })
}

struct Contents(BTreeMap<String, SceneContent>);
impl Contents {
    fn bytes(&mut self, path: String, bytes: impl Into<Cow<'static, [u8]>>) {
        self.0.insert(path, SceneContent::Bytes(bytes.into()));
    }

    fn own(&mut self, name: &str, bytes: impl Into<Cow<'static, [u8]>>) {
        self.bytes(format!("{FREE_SCENE_RESERVED_DIRECTORY}/{name}"), bytes);
    }

    fn asset(&mut self, project: &Project, path: String, asset_id: Uuid) -> Result<()> {
        let sha256 = project
            .assets
            .iter()
            .find(|asset| asset.id == asset_id)
            .and_then(|asset| asset.content_sha256.clone())
            .ok_or_else(|| Error::Cut(format!("'{path}' is no longer in the project")))?;
        self.0
            .insert(path, SceneContent::Asset { asset_id, sha256 });
        Ok(())
    }
}

/// Parts of a scene that only another engine draws today.
fn unsupported(project: &Project, scene: &Scene) -> Option<&'static str> {
    let design = &project.production_design;
    if design
        .semantic_graphs
        .iter()
        .any(|graph| graph.scene_id == scene.id)
    {
        Some("it contains an animated graph")
    } else if design
        .procedural_fields
        .iter()
        .any(|field| field.scene_id == scene.id)
    {
        Some("it contains a generated pattern")
    } else if design
        .capture_boards
        .iter()
        .any(|board| board.scene_id == scene.id)
        || design.stages.iter().any(|stage| {
            stage.scene_id == scene.id
                && design
                    .stage_capture_cards
                    .iter()
                    .any(|card| card.stage_id == stage.id)
        })
    {
        Some("it contains product captures")
    } else {
        None
    }
}

/// Words on the picture for part of a clip, in seconds from its start.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CaptionCue {
    pub start: f64,
    pub end: f64,
    /// Text and whether it is emphasized.
    pub runs: Vec<(String, bool)>,
}

pub fn compile_scene(
    project: &Project,
    profile: &DeliverableProfile,
    scene_id: Uuid,
    frames: u64,
    captions: &[CaptionCue],
    purpose: Purpose,
) -> Result<SceneBundle> {
    let scene = project
        .scenes
        .iter()
        .find(|scene| scene.id == scene_id)
        .ok_or_else(|| Error::Cut("Choose a saved scene".into()))?;
    let refuse = |why: &str| Error::Scene {
        name: scene.name.clone(),
        why: why.into(),
    };
    if let Some(why) = unsupported(project, scene) {
        return Err(refuse(why));
    }
    let (width, height, density) = stage_size(profile);
    let rate = profile.frame_rate;
    if rate.num <= 0 || rate.den <= 0 || frames == 0 {
        return Err(refuse("it is shorter than one frame"));
    }
    let duration = frames as f64 * rate.den as f64 / rate.num as f64;
    let canvas = canvas::compile(project, profile, scene, width, height)?;
    let free = project.free_scene(scene_id);

    let mut contents = Contents(BTreeMap::new());
    let mut page = document::Document::default();
    let mut libraries = BTreeSet::new();
    if let Some(free) = free {
        let source = &free.current.source;
        for file in &source.files {
            if file.path == source.entry {
                page = document::split(&file.text);
            } else {
                contents.bytes(file.path.clone(), file.text.clone().into_bytes());
            }
            for library in &LIBRARIES {
                if imports(&file.text, library.0) {
                    libraries.insert(library.0);
                }
            }
        }
        for asset in &source.assets {
            contents.asset(project, asset.path.clone(), asset.asset_id)?;
        }
    }

    let own = FREE_SCENE_RESERVED_DIRECTORY;
    let mut style = font_face(
        "Instrument Sans Variable",
        &format!("{own}/fonts/{}", FONTS[0].0),
        "400 700",
    ) + &font_face(
        "IBM Plex Mono",
        &format!("{own}/fonts/{}", FONTS[1].0),
        "400",
    );
    for (name, bytes) in FONTS {
        contents.own(&format!("fonts/{name}"), bytes);
    }
    for (family, asset, path) in brand_fonts(project) {
        style += &font_face(family, &path, "100 900");
        contents.asset(project, path, asset.id)?;
    }
    style += &format!(
        "html,body{{margin:0;padding:0}}\
         body{{position:relative;width:{width}px;height:{height}px;overflow:hidden;\
         background:{};color:{};font-family:\"Instrument Sans Variable\",sans-serif}}",
        canvas::palette(project, ["surface", "background"]).unwrap_or_else(|| "#0F1216".into()),
        canvas::palette(project, ["text", "ink"]).unwrap_or_else(|| "#F2F4F3".into()),
    );

    let adjustments = free
        .map_or(&[][..], |free| &free.adjustments)
        .iter()
        // The Studio sends the rest to an open page, so moving or recoloring
        // something never reloads it. Words come first: the scene may split them.
        .filter(|item| purpose == Purpose::Render || item.property == "text")
        .collect::<Vec<_>>();
    let seed = u32::from_str_radix(&digest(scene_id.as_bytes())[..8], 16).unwrap_or(1);
    let captions = (!captions.is_empty()).then(|| {
        serde_json::json!({
            "cues": captions,
            "accent": canvas::palette(project, ["accent", "primary"])
                .unwrap_or_else(|| "#FFD166".into()),
        })
    });
    let mut config = serde_json::json!({
        "composition": COMPOSITION,
        "width": width,
        "height": height,
        "fps": rate.num as f64 / rate.den as f64,
        "duration": duration,
        "seed": seed,
        "values": free.map(FreeScene::resolved_values).unwrap_or_default(),
        "adjustments": adjustments,
        "canvas": canvas,
        "captions": captions,
    });
    if purpose == Purpose::Preview {
        config["parts"] =
            serde_json::json!(free.map_or(&[][..], |free| &free.current.source.parts));
    }
    contents.own(
        "scene.js",
        format!("window.__motionwright={config};").into_bytes(),
    );
    contents.own("runtime.js", RUNTIME.as_bytes());

    let mut import_map = BTreeMap::new();
    for (name, entry, files) in LIBRARIES {
        if !libraries.contains(name) {
            continue;
        }
        import_map.insert(name, format!("./{own}/library/{name}/{entry}"));
        for (file, bytes) in files {
            contents.own(&format!("library/{name}/{file}"), *bytes);
        }
    }
    let import_map = if import_map.is_empty() || page.head.contains("importmap") {
        String::new()
    } else {
        format!(
            "<script type=\"importmap\">{}</script>",
            serde_json::json!({ "imports": import_map })
        )
    };
    let mut scripts = String::new();
    let mut script = |name: &str, source: &'static str| {
        contents.own(name, source.as_bytes());
        scripts += &format!("<script src=\"{own}/{name}\"></script>");
    };
    if canvas.is_some() {
        script("canvas.js", CANVAS);
    }
    if captions.is_some() {
        script("captions.js", CAPTIONS);
    }
    if purpose == Purpose::Preview {
        script("preview.js", PREVIEW);
    }

    let guard = if purpose == Purpose::Preview {
        contents.own("guard.js", GUARD.as_bytes());
        format!("<script src=\"{own}/guard.js\"></script>")
    } else {
        String::new()
    };
    let policy = content_policy(purpose);
    let html = format!(
        "<!doctype html>\n<html {}>\n<head>\n<meta charset=\"utf-8\">\n\
         <meta http-equiv=\"Content-Security-Policy\" content=\"{policy}\">\n\
         <style>{style}</style>\n\
         {guard}<script src=\"{own}/scene.js\"></script><script src=\"{own}/runtime.js\"></script>{import_map}\n\
         {}\n</head>\n\
         <body data-composition-id=\"{COMPOSITION}\" data-start=\"0\" \
         data-duration=\"{duration}\" data-width=\"{width}\" data-height=\"{height}\" {}>\n{}\n{scripts}\n</body>\n</html>\n",
        page.html_attributes, page.head, page.body_attributes, page.body,
    );
    contents.bytes("index.html".into(), html.into_bytes());

    let mut bundle = SceneBundle {
        fingerprint: String::new(),
        scene_id,
        width,
        height,
        density,
        frame_rate: rate,
        frames,
        contents: contents.0,
    };
    bundle.fingerprint = bundle.identity();
    Ok(bundle)
}

impl SceneBundle {
    fn identity(&self) -> String {
        let mut hash = Sha256::new();
        let mut add = |part: &str| {
            hash.update((part.len() as u64).to_le_bytes());
            hash.update(part.as_bytes());
        };
        add(COMPILER);
        for number in [
            u64::from(self.width),
            u64::from(self.height),
            u64::from(self.density),
            self.frame_rate.num as u64,
            self.frame_rate.den as u64,
            self.frames,
        ] {
            add(&number.to_string());
        }
        for (path, content) in &self.contents {
            add(path);
            match content {
                SceneContent::Bytes(bytes) => add(&digest(bytes)),
                SceneContent::Asset { sha256, .. } => add(sha256),
            }
        }
        hex::encode(hash.finalize())
    }

    pub fn directory(&self) -> String {
        format!("scene-{}", self.fingerprint)
    }

    /// Writes the folder under `root`, or keeps it when it is already there.
    /// `open` returns a project asset's bytes by its digest.
    pub fn write<R: Read>(
        &self,
        root: &Path,
        open: impl FnMut(&str) -> io::Result<R>,
    ) -> Result<()> {
        write_folder(
            root,
            &self.directory(),
            SCENE_MANIFEST,
            &self.contents,
            open,
            |files| SceneManifest {
                schema: SCENE_BUNDLE_SCHEMA.into(),
                scene_id: self.scene_id,
                width: self.width,
                height: self.height,
                density: self.density,
                fps_num: self.frame_rate.num as u32,
                fps_den: self.frame_rate.den as u32,
                frames: self.frames,
                files,
            },
        )
    }
}

/// Writes a folder completely or not at all. Its name identifies its content,
/// so one that already exists is kept.
pub(crate) fn write_folder<R: Read, M: Serialize>(
    root: &Path,
    name: &str,
    manifest_name: &str,
    contents: &BTreeMap<String, SceneContent>,
    mut open: impl FnMut(&str) -> io::Result<R>,
    manifest: impl FnOnce(Vec<SceneFile>) -> M,
) -> Result<()> {
    let target = root.join(name);
    if target.join(manifest_name).is_file() {
        return Ok(());
    }
    let draft = root.join(format!(".{name}-{}", Uuid::now_v7()));
    fs::create_dir(&draft)?;
    let written = (|| {
        let mut files = Vec::with_capacity(contents.len());
        for (path, content) in contents {
            let destination = draft.join(path);
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut file = Hashing(fs::File::create_new(&destination)?, Sha256::new());
            let bytes = match content {
                SceneContent::Bytes(bytes) => io::copy(&mut bytes.as_ref(), &mut file)?,
                SceneContent::Asset { sha256, .. } => io::copy(&mut open(sha256)?, &mut file)?,
            };
            let found = hex::encode(file.1.finalize());
            if matches!(content, SceneContent::Asset { sha256, .. } if *sha256 != found) {
                return Err(Error::Cut(format!("'{path}' changed on disk")));
            }
            files.push(SceneFile {
                path: path.clone(),
                sha256: found,
                bytes,
            });
        }
        fs::write(
            draft.join(manifest_name),
            serde_json::to_vec_pretty(&manifest(files))?,
        )?;
        fs::rename(&draft, &target)?;
        Ok(())
    })();
    if written.is_err() {
        // Only the unfinished copy made above.
        let _ = fs::remove_dir_all(&draft);
    }
    written
}

struct Hashing(fs::File, Sha256);
impl Write for Hashing {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let count = self.0.write(bytes)?;
        self.1.update(&bytes[..count]);
        Ok(count)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

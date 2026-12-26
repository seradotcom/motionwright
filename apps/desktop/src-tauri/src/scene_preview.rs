//! Shows scenes inside the Studio exactly as the video will draw them.
//!
//! A scene is a page with code, so it is served from a scheme of its own and
//! the Studio opens it in a frame without an origin: it cannot read the Studio,
//! call the desktop or reach the network. What is served is a copy of one saved
//! scene taken when it was opened; it grants nothing and changes nothing.
use motionwright_domain::{
    Change, FreeSceneAuthor, FreeSceneEdit, FreeSceneRestore, FreeSceneRestorePoint, Project,
};
use motionwright_web_scene::{
    PREVIEW_SCHEME, Purpose, SceneBundle, SceneContent, compile_preview, content_policy,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    sync::{Arc, Mutex},
};
use tauri::{
    Url,
    http::{Request, Response, StatusCode, header},
};
use uuid::Uuid;

pub const SCHEME: &str = PREVIEW_SCHEME;
/// A film being reviewed plus what the Studio shows around it.
const MAX_PAGES: usize = 256;
/// One answer. Longer media is read in parts.
const MAX_PART_BYTES: u64 = 8 * 1024 * 1024;
/// A picture, font or model arrives in one piece.
const MAX_WHOLE_BYTES: u64 = 512 * 1024 * 1024;
const UNAVAILABLE: &str = "This scene could not be opened.";
const CHANGED: &str = "The project changed. Open the scene again.";

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OpenRequest {
    pub project_id: Uuid,
    pub generation: Uuid,
    pub revision: u64,
    pub deliverable_id: Uuid,
    /// The saved scenes to open.
    #[serde(default)]
    pub scene_ids: Vec<Uuid>,
    /// An earlier version of the code of the one scene in `scene_ids`.
    #[serde(default)]
    pub version: Option<u32>,
    /// Changes to try without saving them. Every scene they touch is opened.
    #[serde(default)]
    pub changes: Vec<FreeSceneEdit>,
}

/// What a change does to a scene, for whoever decides about it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Touched {
    /// Its place in the list of changes.
    pub index: usize,
    pub is_new: bool,
    /// Chosen control values the new code would no longer use, by name.
    pub lost_controls: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Page {
    pub scene_id: Uuid,
    pub name: String,
    pub start_seconds: f64,
    pub seconds: f64,
    pub touched: Option<Touched>,
    /// Absent when the scene cannot be drawn as a page; `problem` says why.
    pub url: Option<String>,
    pub problem: Option<String>,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
}

#[derive(Debug)]
struct Entry {
    token: Uuid,
    bundle: SceneBundle,
}

#[derive(Debug, Clone, Default)]
pub struct ScenePreviews {
    entries: Arc<Mutex<VecDeque<Arc<Entry>>>>,
}

fn address(token: Uuid) -> String {
    if cfg!(any(target_os = "windows", target_os = "android")) {
        format!("http://{SCHEME}.localhost/{token}/index.html")
    } else {
        format!("{SCHEME}://localhost/{token}/index.html")
    }
}

/// Whether a frame may open this address. Only pages of this scheme.
pub(crate) fn is_scene_address(target: &Url) -> bool {
    if cfg!(any(target_os = "windows", target_os = "android")) {
        is_web_address(target)
    } else {
        is_scheme_address(target)
    }
}

/// How Windows and Android name the page, since they have no schemes of their own.
fn is_web_address(target: &Url) -> bool {
    target.scheme() == "http"
        && target.host_str() == Some("motionwright-scene.localhost")
        && target.port().is_none()
}

fn is_scheme_address(target: &Url) -> bool {
    target.scheme() == SCHEME && target.host_str() == Some("localhost")
}

/// Whether a request is for one of these pages. The window turns the address
/// back into the scheme before it asks, also where the frame uses the other one.
fn is_scene_request(target: &Url) -> bool {
    is_scheme_address(target) || is_web_address(target)
}

/// The project as it would be with an earlier version or with the changes.
/// Nothing is saved.
fn candidate(project: &Project, request: &OpenRequest) -> Result<(Project, Vec<Uuid>), String> {
    let mut next = project.clone();
    if let Some(number) = request.version {
        let [scene_id] = request.scene_ids[..] else {
            return Err(UNAVAILABLE.into());
        };
        let current = next.free_scene(scene_id).map(|free| free.current.number);
        if current != Some(number) {
            // Looking at an earlier version is fine even in a locked scene.
            next.locks.clear();
            next.apply_change(&Change::RestoreFreeScenes {
                scenes: vec![FreeSceneRestore {
                    scene_id,
                    to: FreeSceneRestorePoint::Version { number },
                    values: None,
                    duration: None,
                }],
            })
            .map_err(|error| error.to_string())?;
        }
    }
    if request.changes.is_empty() {
        return Ok((next, Vec::new()));
    }
    next.with_free_scene_edits(FreeSceneAuthor::Agent, &request.changes)
        .map_err(|error| error.to_string())
}

impl ScenePreviews {
    /// Opens pages for the scenes asked for. A page that did not change keeps
    /// its address, so whoever is showing it does not have to load it again.
    pub fn open(&self, project: &Project, request: &OpenRequest) -> Result<Vec<Page>, String> {
        if project.id != request.project_id
            || project.generation != request.generation
            || project.revision != request.revision
        {
            return Err(CHANGED.into());
        }
        let (next, touched) = candidate(project, request)?;
        let profile = next
            .deliverables
            .iter()
            .find(|profile| profile.id == request.deliverable_id)
            .ok_or("Choose a saved video format.")?;
        let (width, height) = profile.stage_size();
        let fps = profile.frame_rate.num as f64 / profile.frame_rate.den as f64;
        let mut start_seconds = 0.0;
        let mut pages = Vec::new();
        for scene in &next.scenes {
            let seconds = scene.duration.num as f64 / scene.duration.den as f64;
            let index = touched.iter().position(|id| *id == scene.id);
            if index.is_some() || request.scene_ids.contains(&scene.id) {
                let opened = compile_preview(&next, profile.id, scene.id)
                    .map_err(|error| error.to_string())
                    .and_then(|bundle| self.keep(bundle));
                let (url, problem) = match opened {
                    Ok(token) => (Some(address(token)), None),
                    Err(problem) => (None, Some(problem)),
                };
                pages.push(Page {
                    scene_id: scene.id,
                    name: scene.name.clone(),
                    start_seconds,
                    seconds,
                    touched: index.map(|index| Touched {
                        index,
                        is_new: request.changes[index].new.is_some(),
                        lost_controls: project
                            .free_scene(scene.id)
                            .zip(next.free_scene(scene.id))
                            .map(|(saved, new)| {
                                saved
                                    .values_lost_with(&new.current.source)
                                    .into_iter()
                                    .map(|control| control.label.clone())
                                    .collect()
                            })
                            .unwrap_or_default(),
                    }),
                    url,
                    problem,
                    width,
                    height,
                    fps,
                });
            }
            start_seconds += seconds;
        }
        Ok(pages)
    }

    fn keep(&self, bundle: SceneBundle) -> Result<Uuid, String> {
        let mut entries = self.entries.lock().map_err(|_| UNAVAILABLE)?;
        let known = entries
            .iter()
            .position(|entry| entry.bundle.fingerprint == bundle.fingerprint)
            .and_then(|index| entries.remove(index));
        let entry = known.unwrap_or_else(|| {
            Arc::new(Entry {
                token: Uuid::new_v4(),
                bundle,
            })
        });
        let token = entry.token;
        // The oldest unused page goes first.
        entries.push_back(entry);
        while entries.len() > MAX_PAGES {
            entries.pop_front();
        }
        Ok(token)
    }

    /// Answers one request of an open page. `open` reads a project file.
    pub fn respond(
        &self,
        request: &Request<Vec<u8>>,
        open: impl FnOnce(&str) -> io::Result<File>,
    ) -> Response<Vec<u8>> {
        self.answer(request, open).unwrap_or_else(refusal)
    }

    fn answer(
        &self,
        request: &Request<Vec<u8>>,
        open: impl FnOnce(&str) -> io::Result<File>,
    ) -> Result<Response<Vec<u8>>, StatusCode> {
        let head = match request.method().as_str() {
            "GET" => false,
            "HEAD" => true,
            _ => return Err(StatusCode::METHOD_NOT_ALLOWED),
        };
        let target = Url::parse(&request.uri().to_string()).map_err(|_| StatusCode::BAD_REQUEST)?;
        if !is_scene_request(&target) {
            return Err(StatusCode::BAD_REQUEST);
        }
        let (token, path) = target
            .path()
            .strip_prefix('/')
            .and_then(|path| path.split_once('/'))
            .ok_or(StatusCode::NOT_FOUND)?;
        let token = Uuid::parse_str(token).map_err(|_| StatusCode::NOT_FOUND)?;
        let entry = self
            .entries
            .lock()
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
            .iter()
            .find(|entry| entry.token == token)
            .cloned()
            .ok_or(StatusCode::GONE)?;
        // Names come from the scene's own list and never need decoding, so there
        // is no path to escape.
        let content = entry
            .bundle
            .contents
            .get(path)
            .ok_or(StatusCode::NOT_FOUND)?;
        let mut file = match content {
            SceneContent::Bytes(_) => None,
            SceneContent::Asset { sha256, .. } => {
                Some(open(sha256).map_err(|_| StatusCode::NOT_FOUND)?)
            }
        };
        let size = match (content, &file) {
            (SceneContent::Bytes(bytes), _) => bytes.len() as u64,
            (_, Some(file)) => file.metadata().map_err(|_| StatusCode::NOT_FOUND)?.len(),
            _ => return Err(StatusCode::NOT_FOUND),
        };
        let asked = request
            .headers()
            .get(header::RANGE)
            .map(|value| value.to_str().map_err(|_| StatusCode::BAD_REQUEST))
            .transpose()?;
        let part = part(asked, target.query(), size)?;
        let length = part.end - part.start;
        let mut body = Vec::new();
        if !head && length > 0 {
            match (content, &mut file) {
                (SceneContent::Bytes(bytes), _) => {
                    body.extend_from_slice(&bytes[part.start as usize..part.end as usize]);
                }
                (_, Some(file)) => {
                    file.seek(SeekFrom::Start(part.start))
                        .and_then(|_| file.take(length).read_to_end(&mut body))
                        .map_err(|_| StatusCode::NOT_FOUND)?;
                    if body.len() as u64 != length {
                        return Err(StatusCode::GONE);
                    }
                }
                _ => return Err(StatusCode::NOT_FOUND),
            }
        }
        let mut response = Response::builder()
            .status(if asked.is_some() {
                StatusCode::PARTIAL_CONTENT
            } else {
                StatusCode::OK
            })
            .header(header::CONTENT_TYPE, media_type(path))
            .header(header::CONTENT_LENGTH, length.to_string())
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::REFERRER_POLICY, "no-referrer")
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .header(header::X_DNS_PREFETCH_CONTROL, "off")
            // The page has no origin, so its own files count as foreign.
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            // The frame says the same; this holds wherever the page is opened.
            .header(
                header::CONTENT_SECURITY_POLICY,
                format!(
                    "{}; sandbox allow-scripts",
                    content_policy(Purpose::Preview)
                ),
            );
        if asked.is_some() {
            response = response.header(
                header::CONTENT_RANGE,
                format!("bytes {}-{}/{size}", part.start, part.end.saturating_sub(1)),
            );
        }
        response
            .body(body)
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    }
}

/// The bytes to send: a `Range`, a part that starts at `?from=`, or all of it.
fn part(
    range: Option<&str>,
    query: Option<&str>,
    size: u64,
) -> Result<std::ops::Range<u64>, StatusCode> {
    if let Some(range) = range {
        let (first, last) = range
            .strip_prefix("bytes=")
            .filter(|range| range.len() <= 96)
            .and_then(|range| range.split_once('-'))
            .ok_or(StatusCode::RANGE_NOT_SATISFIABLE)?;
        let number = |text: &str| {
            text.parse::<u64>()
                .map_err(|_| StatusCode::RANGE_NOT_SATISFIABLE)
        };
        let (start, end) = match (first, last) {
            ("", last) => (size.saturating_sub(number(last)?), size),
            (first, "") => (number(first)?, size),
            (first, last) => (number(first)?, number(last)?.saturating_add(1).min(size)),
        };
        if start >= end {
            return Err(StatusCode::RANGE_NOT_SATISFIABLE);
        }
        return Ok(start..end.min(start + MAX_PART_BYTES));
    }
    match query {
        None if size > MAX_WHOLE_BYTES => Err(StatusCode::PAYLOAD_TOO_LARGE),
        None => Ok(0..size),
        Some(query) => {
            let start = query
                .strip_prefix("from=")
                .and_then(|start| start.parse::<u64>().ok())
                .ok_or(StatusCode::BAD_REQUEST)?
                .min(size);
            Ok(start..size.min(start + MAX_PART_BYTES))
        }
    }
}

fn media_type(path: &str) -> &'static str {
    let extension = path
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "gltf" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml; charset=utf-8",
        "txt" | "csv" | "glsl" | "vert" | "frag" | "wgsl" => "text/plain; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "ogg" => "audio/ogg",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "glb" => "model/gltf-binary",
        _ => "application/octet-stream",
    }
}

pub(crate) fn refusal(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::*;
    use std::io::Write;

    fn project() -> (Project, Uuid) {
        let mut project = Project::new("Launch").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Opening".into(),
                objective: String::new(),
                duration_seconds: 4,
            })
            .unwrap();
        let clip = Uuid::now_v7();
        project
            .apply_change(&Change::AddAsset {
                asset: Asset {
                    id: clip,
                    name: "clip.mp4".into(),
                    media_type: "video/mp4".into(),
                    content_sha256: Some("ab".repeat(32)),
                    source_revision: None,
                },
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        project
            .apply_change(&Change::EditFreeScenes {
                author: FreeSceneAuthor::Person,
                scenes: vec![FreeSceneEdit {
                    scene_id: Some(scene_id),
                    version: None,
                    new: None,
                    seconds: None,
                    note: String::new(),
                    code: page("First", Some(clip)),
                }],
            })
            .unwrap();
        (project, scene_id)
    }

    fn page(text: &str, clip: Option<Uuid>) -> FreeSceneCodeEdit {
        FreeSceneCodeEdit {
            files: vec![FreeSceneFile {
                path: "index.html".into(),
                text: format!("<h1 id=\"title\">{text}</h1>"),
            }],
            assets: clip.map(|asset_id| {
                vec![FreeSceneAsset {
                    path: "media/clip.mp4".into(),
                    asset_id,
                }]
            }),
            ..FreeSceneCodeEdit::default()
        }
    }

    fn request(project: &Project, scene_ids: &[Uuid]) -> OpenRequest {
        OpenRequest {
            project_id: project.id,
            generation: project.generation,
            revision: project.revision,
            deliverable_id: project.deliverables[0].id,
            scene_ids: scene_ids.to_vec(),
            version: None,
            changes: Vec::new(),
        }
    }

    fn media() -> File {
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(&[7; 100]).unwrap();
        file
    }

    fn get(previews: &ScenePreviews, url: &str, range: Option<&str>) -> Response<Vec<u8>> {
        let mut request = Request::builder().uri(url);
        if let Some(range) = range {
            request = request.header(header::RANGE, range);
        }
        previews.respond(&request.body(Vec::new()).unwrap(), |_| Ok(media()))
    }

    fn html(previews: &ScenePreviews, page: &Page) -> String {
        String::from_utf8(get(previews, page.url.as_ref().unwrap(), None).into_body()).unwrap()
    }

    #[test]
    fn a_page_keeps_its_address_until_its_picture_changes() {
        let (mut project, scene_id) = project();
        let previews = ScenePreviews::default();
        let first = previews
            .open(&project, &request(&project, &[scene_id]))
            .unwrap();
        assert!(html(&previews, &first[0]).contains(">First</h1>"));
        let moved = FreeSceneAdjustment {
            target: FreeSceneTarget::Element {
                selector: "#title".into(),
            },
            label: "Title".into(),
            property: "y".into(),
            value: FreeSceneValue::Number(40.0),
        };
        project
            .apply_change(&Change::AdjustFreeScene {
                scene_id,
                set: vec![moved.clone()],
                clear: vec![],
            })
            .unwrap();
        let same = previews
            .open(&project, &request(&project, &[scene_id]))
            .unwrap();
        assert_eq!(first[0].url, same[0].url);
        project
            .apply_change(&Change::AdjustFreeScene {
                scene_id,
                set: vec![FreeSceneAdjustment {
                    property: "text".into(),
                    value: FreeSceneValue::Text("Other words".into()),
                    ..moved
                }],
                clear: vec![],
            })
            .unwrap();
        let other = previews
            .open(&project, &request(&project, &[scene_id]))
            .unwrap();
        assert_ne!(first[0].url, other[0].url);
        let stale = OpenRequest {
            revision: project.revision + 1,
            ..request(&project, &[scene_id])
        };
        assert_eq!(previews.open(&project, &stale).unwrap_err(), CHANGED);
    }

    #[test]
    fn changes_and_earlier_versions_open_without_saving_anything() {
        let (mut project, scene_id) = project();
        let previews = ScenePreviews::default();
        let edit = |name: Option<&str>, text: &str| FreeSceneEdit {
            scene_id: name.is_none().then_some(scene_id),
            version: name.is_none().then_some(1),
            new: name.map(|name| NewFreeScene {
                name: name.into(),
                objective: String::new(),
                reference: None,
                after: Some("start".into()),
            }),
            seconds: name.map(|_| 2.5),
            note: String::new(),
            code: page(text, None),
        };
        let changes = vec![edit(None, "Second"), edit(Some("Before"), "New one")];
        let saved = project.clone();
        let pages = previews
            .open(
                &project,
                &OpenRequest {
                    changes: changes.clone(),
                    ..request(&project, &[])
                },
            )
            .unwrap();
        assert_eq!(project, saved);
        assert_eq!(
            pages
                .iter()
                .map(|page| (page.name.as_str(), page.start_seconds, page.seconds))
                .collect::<Vec<_>>(),
            [("Before", 0.0, 2.5), ("Opening", 2.5, 4.0)]
        );
        let touched = |page: &Page| page.touched.clone().unwrap();
        assert_eq!(
            (touched(&pages[0]).index, touched(&pages[0]).is_new),
            (1, true)
        );
        assert_eq!(
            (touched(&pages[1]).index, touched(&pages[1]).is_new),
            (0, false)
        );
        assert!(html(&previews, &pages[0]).contains(">New one</h1>"));

        project
            .apply_change(&Change::EditFreeScenes {
                author: FreeSceneAuthor::Agent,
                scenes: vec![changes[0].clone()],
            })
            .unwrap();
        let earlier = previews
            .open(
                &project,
                &OpenRequest {
                    version: Some(1),
                    ..request(&project, &[scene_id])
                },
            )
            .unwrap();
        assert!(html(&previews, &earlier[0]).contains(">First</h1>"));
        assert_eq!(project.free_scene(scene_id).unwrap().current.number, 2);
    }

    #[test]
    fn media_is_read_in_parts_and_nothing_else_is_served() {
        let (project, scene_id) = project();
        let previews = ScenePreviews::default();
        let pages = previews
            .open(&project, &request(&project, &[scene_id]))
            .unwrap();
        let page = pages[0].url.clone().unwrap();
        let clip = page.replace("index.html", "media/clip.mp4");
        let whole = get(&previews, &clip, None);
        assert_eq!((whole.status().as_u16(), whole.body().len()), (200, 100));
        assert_eq!(whole.headers()[header::CONTENT_TYPE], "video/mp4");
        let some = get(&previews, &clip, Some("bytes=90-"));
        assert_eq!((some.status().as_u16(), some.body().len()), (206, 10));
        assert_eq!(some.headers()[header::CONTENT_RANGE], "bytes 90-99/100");
        let rest = |from: u64| get(&previews, &format!("{clip}?from={from}"), None);
        assert_eq!((rest(60).body().len(), rest(100).body().len()), (40, 0));

        let policy = whole.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap();
        assert!(policy.ends_with("; sandbox allow-scripts"));
        assert!(!policy.contains("'self'") && !policy.contains("https:"));
        for (url, status) in [
            (clip.replace("clip", "other"), 404),
            (page.replace("index.html", "../index.html"), 404),
            (page.replace("index.html", "%2e%2e%2findex.html"), 404),
            (address(Uuid::new_v4()), 410),
            ("https://example.com/index.html".into(), 400),
        ] {
            assert_eq!(
                get(&previews, &url, None).status().as_u16(),
                status,
                "{url}"
            );
        }
        assert_eq!(
            get(&previews, &clip, Some("bytes=100-")).status().as_u16(),
            416
        );
    }

    #[test]
    fn a_page_answers_to_both_of_its_names() {
        let (project, scene_id) = project();
        let previews = ScenePreviews::default();
        let page = previews
            .open(&project, &request(&project, &[scene_id]))
            .unwrap()
            .remove(0);
        let url = page.url.unwrap();
        let path = &url[url.rfind("localhost/").unwrap() + "localhost".len()..];
        // Windows opens the second and is asked for the first.
        for name in [
            format!("motionwright-scene://localhost{path}"),
            format!("http://motionwright-scene.localhost{path}"),
        ] {
            assert_eq!(get(&previews, &name, None).status().as_u16(), 200, "{name}");
        }
        for name in [
            format!("https://motionwright-scene.localhost{path}"),
            format!("http://motionwright-scene.localhost:81{path}"),
            format!("motionwright-scene://elsewhere{path}"),
        ] {
            assert_eq!(get(&previews, &name, None).status().as_u16(), 400, "{name}");
        }
    }

    #[test]
    fn only_scene_pages_count_as_scene_addresses() {
        assert!(is_scene_address(
            &Url::parse(&address(Uuid::new_v4())).unwrap()
        ));
        for other in [
            "https://motionwright-scene.localhost/a",
            "http://motionwright-scene.localhost.example.com/a",
            "motionwright-scene://elsewhere/a",
            "motionwright-asset://localhost/a",
            "tauri://localhost/",
        ] {
            assert!(!is_scene_address(&Url::parse(other).unwrap()), "{other}");
        }
    }
}

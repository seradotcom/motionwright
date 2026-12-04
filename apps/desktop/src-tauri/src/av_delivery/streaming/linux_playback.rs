//! Linux playback on the already verified and retained original descriptor.
use super::{
    MAX_BROWSER_REVIEW_BYTES, MAX_RANGE_BYTES, NativeMasterDeliveryRegistry,
    PreparedPlaybackRequest, ReadPermit, ReviewStream, ReviewStreams, UNAVAILABLE,
};
use crate::{
    asset_preview::{AssetPreviews, PlaybackRequest, RangeRequest},
    desktop_owner::{DesktopOwner, OwnerPhase},
};
use gstreamer::{self as gst, prelude::*};
use gstreamer_app as gst_app;
use gtk::{glib, prelude::*};
use motionwright_service::StudioService;
use std::{
    cell::Cell,
    rc::Rc,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{self, Receiver, TryRecvError},
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, async_runtime};
use uuid::Uuid;

const OWNER_WINDOW: &str = "main";
const PLAYBACK_ERROR: &str = "The original media could not be played in the native window.";
const PLAYER_BUSY: &str = "Close the current native playback window before opening another.";
const PIPELINE: &str = concat!(
    "appsrc name=source format=bytes stream-type=random-access block=true max-bytes=4194304 ",
    "! qtdemux name=demux ",
    "demux.video_0 ! queue max-size-bytes=4194304 ! h264parse ! avdec_h264 ",
    "! videoconvert ! gtksink name=picture ",
    "demux.audio_0 ! queue max-size-bytes=4194304 ! aacparse ! avdec_aac ",
    "! audioconvert ! audioresample ! autoaudiosink",
);

struct PlaybackSource {
    owner: DesktopOwner,
    service: StudioService,
    streams: ReviewStreams,
    media: PlaybackMedia,
    stopped: AtomicBool,
    #[cfg(test)]
    highest_read_offset: AtomicU64,
}

enum PlaybackMedia {
    Master {
        deliveries: NativeMasterDeliveryRegistry,
        stream: Arc<ReviewStream>,
    },
    Asset {
        previews: AssetPreviews,
        request: PlaybackRequest,
        size: u64,
        video: bool,
    },
}

impl PlaybackSource {
    fn size(&self) -> u64 {
        match &self.media {
            PlaybackMedia::Master { stream, .. } => stream.size,
            PlaybackMedia::Asset { size, .. } => *size,
        }
    }

    fn check_live(&self) -> Result<OwnerPhase, String> {
        let phase = self.owner.phase()?;
        if self.stopped.load(Ordering::Acquire) {
            return Err(UNAVAILABLE.into());
        }
        let live = match &self.media {
            PlaybackMedia::Master { stream, .. } => self
                .streams
                .find(stream.token)
                .is_ok_and(|current| Arc::ptr_eq(&current, stream)),
            PlaybackMedia::Asset {
                previews, request, ..
            } => previews.has_stream(request.stream_token),
        };
        if !live {
            return Err(UNAVAILABLE.into());
        }
        Ok(phase)
    }

    fn check_scope(&self) -> Result<OwnerPhase, String> {
        let phase = self.check_live()?;
        match &self.media {
            PlaybackMedia::Master { deliveries, stream } => {
                let project = self
                    .service
                    .project(stream.selection.project_id)
                    .map_err(|_| UNAVAILABLE)?;
                let current = self
                    .streams
                    .resolve_stream(stream.token, &project, deliveries)
                    .map_err(|_| UNAVAILABLE)?;
                if !Arc::ptr_eq(&current, stream) {
                    return Err(UNAVAILABLE.into());
                }
            }
            PlaybackMedia::Asset {
                previews, request, ..
            } => {
                previews.native_playback_descriptor(&self.service, request)?;
            }
        }
        Ok(phase)
    }

    fn read(&self, start: u64, requested: u32) -> Result<Vec<u8>, String> {
        let _phase = self.check_scope()?;
        let _read = self.streams.admit_read().ok_or(UNAVAILABLE)?;
        let size = self.size();
        if start > size || requested == 0 || u64::from(requested) > MAX_RANGE_BYTES {
            return Err(UNAVAILABLE.into());
        }
        if start == size {
            return Ok(Vec::new());
        }
        let end = start + u64::from(requested).min(size - start) - 1;
        let bytes = match &self.media {
            PlaybackMedia::Master { stream, .. } => {
                stream.read_range(start, end).map_err(|_| UNAVAILABLE)?
            }
            PlaybackMedia::Asset {
                previews, request, ..
            } => {
                let response = previews
                    .read(
                        &self.service,
                        &RangeRequest {
                            stream_token: request.stream_token,
                            method: "GET".into(),
                            range: Some(format!("bytes={start}-{end}")),
                        },
                    )
                    .map_err(|_| UNAVAILABLE)?;
                if response.status != 206 || response.body.len() as u64 != end - start + 1 {
                    return Err(UNAVAILABLE.into());
                }
                response.body
            }
        };
        let _published = self.check_scope()?;
        #[cfg(test)]
        self.highest_read_offset.fetch_max(start, Ordering::Relaxed);
        Ok(bytes)
    }
}

#[derive(Clone, Copy, Default)]
struct PlayerControls {
    toggle_play: bool,
    seek_to: Option<gst::ClockTime>,
}

impl PlayerControls {
    fn pending(self) -> bool {
        self.toggle_play || self.seek_to.is_some()
    }

    fn apply(self, pipeline: &gst::Pipeline, playing: &Cell<bool>) -> Result<(), ()> {
        if let Some(time) = self.seek_to {
            pipeline
                .seek_simple(gst::SeekFlags::FLUSH | gst::SeekFlags::ACCURATE, time)
                .map_err(|_| ())?;
        }
        if self.toggle_play {
            let next = !playing.get();
            let state = if next {
                gst::State::Playing
            } else {
                gst::State::Paused
            };
            pipeline.set_state(state).map_err(|_| ())?;
            playing.set(next);
        }
        Ok(())
    }
}

fn observe_scope(source: Arc<PlaybackSource>) -> Receiver<bool> {
    let (send, receive) = mpsc::sync_channel(1);
    tauri::async_runtime::spawn_blocking(move || {
        let _ = send.send(source.check_scope().is_ok());
    });
    receive
}

/// Cancel this prepared large-original stream. Normal player closure keeps the
/// stream available for an explicit reopen while the review is still current.
pub(crate) fn revoke(streams: &ReviewStreams, token: Uuid) -> Result<(), String> {
    streams
        .streams
        .lock()
        .map_err(|_| UNAVAILABLE)?
        .retain(|entry| entry.token != token || entry.size <= MAX_BROWSER_REVIEW_BYTES);
    Ok(())
}

pub(crate) async fn open(
    owner: DesktopOwner,
    app: AppHandle,
    service: StudioService,
    streams: ReviewStreams,
    deliveries: NativeMasterDeliveryRegistry,
    request: PreparedPlaybackRequest,
) -> Result<(), String> {
    let window = reserve_player(&streams)?;
    let source = crate::desktop_owner::spawn_blocking(owner.clone(), move || {
        let project = service
            .project(request.project_id)
            .map_err(|_| UNAVAILABLE)?;
        let stream = streams
            .resolve_stream(request.stream_token, &project, &deliveries)
            .map_err(|_| UNAVAILABLE)?;
        if project.generation != request.generation
            || project.revision != request.revision
            || stream.sha256 != request.expected_master_sha256
            || stream.size <= MAX_BROWSER_REVIEW_BYTES
        {
            return Err(UNAVAILABLE);
        }
        Ok(Arc::new(PlaybackSource {
            owner,
            service,
            streams,
            media: PlaybackMedia::Master { deliveries, stream },
            stopped: AtomicBool::new(false),
            #[cfg(test)]
            highest_read_offset: AtomicU64::new(0),
        }))
    })
    .await
    .map_err(|_| UNAVAILABLE)??;
    open_window(app, source, window).await
}

pub(crate) async fn open_asset(
    owner: DesktopOwner,
    app: AppHandle,
    service: StudioService,
    streams: ReviewStreams,
    previews: AssetPreviews,
    request: PlaybackRequest,
) -> Result<(), String> {
    let window = reserve_player(&streams)?;
    let source = crate::desktop_owner::spawn_blocking(owner.clone(), move || {
        let descriptor = previews.native_playback_descriptor(&service, &request)?;
        Ok::<_, String>(Arc::new(PlaybackSource {
            owner,
            service,
            streams,
            media: PlaybackMedia::Asset {
                previews,
                request,
                size: descriptor.size_bytes,
                video: descriptor.media_type == "video/mp4",
            },
            stopped: AtomicBool::new(false),
            #[cfg(test)]
            highest_read_offset: AtomicU64::new(0),
        }))
    })
    .await
    .map_err(|_| UNAVAILABLE)??;
    open_window(app, source, window).await
}

fn reserve_player(streams: &ReviewStreams) -> Result<ReadPermit, String> {
    streams
        .active_native_window
        .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire)
        .map(|_| ReadPermit(streams.active_native_window.clone()))
        .map_err(|_| PLAYER_BUSY.into())
}

async fn open_window(
    app: AppHandle,
    source: Arc<PlaybackSource>,
    window: ReadPermit,
) -> Result<(), String> {
    // The first GStreamer initialization can scan the bundled plugin registry.
    // Keep that work off the GUI thread and authorize the window again in show.
    crate::desktop_owner::spawn_blocking(source.owner.clone(), || {
        gst::init().map_err(|_| PLAYBACK_ERROR)
    })
    .await
    .map_err(|_| PLAYBACK_ERROR)??;
    let app_on_main = app.clone();
    let (completion, mut result) = async_runtime::channel(1);
    app.run_on_main_thread(move || {
        if let Err(error) = show(&app_on_main, source, window, completion.clone()) {
            let _ = completion.try_send(Err(error));
        }
    })
    .map_err(|_| PLAYBACK_ERROR)?;
    result.recv().await.ok_or(PLAYBACK_ERROR)?
}

fn show(
    app: &AppHandle,
    source: Arc<PlaybackSource>,
    window: ReadPermit,
    completion: async_runtime::Sender<Result<(), String>>,
) -> Result<(), String> {
    source.owner.authorize_protocol(app, OWNER_WINDOW)?;
    let _phase = source.check_live()?;
    let parent = app
        .get_webview_window(OWNER_WINDOW)
        .ok_or(PLAYBACK_ERROR)?
        .gtk_window()
        .map_err(|_| PLAYBACK_ERROR)?;
    let (pipeline, picture, failed) = create_pipeline(source.clone())?;
    let bus = pipeline.bus().ok_or(PLAYBACK_ERROR)?;

    let title = match &source.media {
        PlaybackMedia::Master { .. } => "Original MP4 playback",
        PlaybackMedia::Asset { video: true, .. } => "Original imported video",
        PlaybackMedia::Asset { video: false, .. } => "Original imported audio",
    };
    let dialog = gtk::Dialog::builder()
        .title(title)
        .transient_for(&parent)
        .modal(true)
        .destroy_with_parent(true)
        .default_width(720)
        .default_height(if picture.is_some() { 480 } else { 80 })
        .build();
    let box_content = dialog.content_area();
    if let Some(picture) = picture {
        box_content.pack_start(&picture, true, true, 0);
    }
    let controls = gtk::Box::new(gtk::Orientation::Horizontal, 8);
    let play = gtk::Button::with_label("Play");
    let close = gtk::Button::with_label("Close");
    let seek = gtk::Scale::with_range(gtk::Orientation::Horizontal, 0.0, 1.0, 0.01);
    seek.set_draw_value(false);
    if let Some(accessible) = seek.accessible() {
        accessible.set_name("Playback position");
    }
    play.set_sensitive(false);
    seek.set_sensitive(false);
    controls.pack_start(&play, false, false, 0);
    controls.pack_start(&seek, true, true, 0);
    controls.pack_start(&close, false, false, 0);
    box_content.pack_start(&controls, false, false, 8);

    let playing = Cell::new(false);
    let requested_controls = Rc::new(Cell::new(PlayerControls::default()));
    let updating_position = Rc::new(Cell::new(false));
    let closed = Rc::new(Cell::new(false));
    let error = Rc::new(Cell::new(false));
    let dialog_for_close = dialog.downgrade();
    close.connect_clicked(move |_| {
        if let Some(dialog) = dialog_for_close.upgrade() {
            dialog.close();
        }
    });

    {
        let controls = requested_controls.clone();
        play.connect_clicked(move |_| {
            let mut requested = controls.get();
            requested.toggle_play = !requested.toggle_play;
            controls.set(requested);
        });
    }
    {
        let controls = requested_controls.clone();
        let updating_position = updating_position.clone();
        seek.connect_value_changed(move |seek| {
            if !updating_position.get() {
                let mut requested = controls.get();
                requested.seek_to = Some(gst::ClockTime::from_mseconds(
                    (seek.value() * 1_000.0).round() as u64,
                ));
                controls.set(requested);
            }
        });
    }
    {
        let pipeline = pipeline.clone();
        let closed = closed.clone();
        let error = error.clone();
        let source = source.clone();
        let window = Cell::new(Some(window));
        dialog.connect_destroy(move |_| {
            closed.set(true);
            source.stopped.store(true, Ordering::Release);
            let pipeline = pipeline.clone();
            let window = window.take();
            let completion = completion.clone();
            let failed = error.get();
            tauri::async_runtime::spawn_blocking(move || {
                let failed = pipeline.set_state(gst::State::Null).is_err() || failed;
                drop(window);
                let disposition = if failed {
                    Err(PLAYBACK_ERROR.into())
                } else {
                    Ok(())
                };
                let _ = completion.try_send(disposition);
            });
        });
    }

    let app = app.clone();
    let dialog_for_tick = dialog.downgrade();
    let opened = Instant::now();
    let mut last_scope_check = opened;
    let mut scope_check = Some((PlayerControls::default(), observe_scope(source.clone())));
    let mut preroll_started = None::<Instant>;
    glib::timeout_add_local(Duration::from_millis(50), move || {
        let Some(dialog) = dialog_for_tick.upgrade().filter(|_| !closed.get()) else {
            return glib::ControlFlow::Break;
        };
        if source.owner.authorize_protocol(&app, OWNER_WINDOW).is_err()
            || source.check_live().is_err()
        {
            error.set(preroll_started.is_none());
            dialog.close();
            return glib::ControlFlow::Break;
        }
        // Only the worker waits for SQLite or decodes the saved Project.
        // A gesture travels with the check that began after that gesture.
        if let Some((controls, receive)) = scope_check.as_ref() {
            match receive.try_recv() {
                Ok(true) => {
                    let controls = *controls;
                    scope_check = None;
                    last_scope_check = Instant::now();
                    if preroll_started.is_none() {
                        if pipeline.set_state(gst::State::Paused).is_err() {
                            failed.store(true, Ordering::Release);
                        }
                        preroll_started = Some(Instant::now());
                    }
                    if controls.apply(&pipeline, &playing).is_err() {
                        failed.store(true, Ordering::Release);
                    }
                }
                Err(TryRecvError::Empty) => {}
                Ok(false) | Err(TryRecvError::Disconnected) => {
                    error.set(preroll_started.is_none());
                    dialog.close();
                    return glib::ControlFlow::Break;
                }
            }
        }
        if scope_check.is_none()
            && (requested_controls.get().pending()
                || last_scope_check.elapsed() >= Duration::from_millis(200))
        {
            scope_check = Some((requested_controls.take(), observe_scope(source.clone())));
        }
        let mut ended = false;
        while let Some(message) = bus.pop() {
            match message.view() {
                gst::MessageView::Error(_) => failed.store(true, Ordering::Release),
                gst::MessageView::Eos(_) => ended = true,
                _ => {}
            }
        }
        if failed.load(Ordering::Acquire)
            || (scope_check.is_some() && last_scope_check.elapsed() >= Duration::from_secs(15))
            || (!play.is_sensitive()
                && preroll_started.unwrap_or(opened).elapsed() >= Duration::from_secs(15))
        {
            error.set(true);
            dialog.close();
            return glib::ControlFlow::Break;
        }
        if ended {
            playing.set(false);
            let _ = pipeline.set_state(gst::State::Paused);
            let _ = pipeline.seek_simple(gst::SeekFlags::FLUSH, gst::ClockTime::ZERO);
        }
        if let Some(duration) = pipeline.query_duration::<gst::ClockTime>() {
            let duration_secs = duration.mseconds() as f64 / 1_000.0;
            if duration_secs > 0.0 {
                play.set_sensitive(true);
                seek.set_sensitive(true);
                updating_position.set(true);
                seek.set_range(0.0, duration_secs);
                // Playbin may report a duration during preroll before it
                // exposes a position. Keep the seek control usable then.
                if let Some(position) = pipeline.query_position::<gst::ClockTime>() {
                    seek.set_value(position.mseconds() as f64 / 1_000.0);
                }
                updating_position.set(false);
            }
        }
        play.set_label(if playing.get() { "Pause" } else { "Play" });
        glib::ControlFlow::Continue
    });
    dialog.show_all();
    Ok(())
}

fn create_pipeline(
    source: Arc<PlaybackSource>,
) -> Result<(gst::Pipeline, Option<gtk::Widget>, Arc<AtomicBool>), String> {
    if let PlaybackMedia::Asset { video, .. } = &source.media {
        return create_asset_pipeline(source.clone(), *video);
    }
    let pipeline = gst::parse::launch(PIPELINE)
        .map_err(|_| PLAYBACK_ERROR)?
        .downcast::<gst::Pipeline>()
        .map_err(|_| PLAYBACK_ERROR)?;
    let input = pipeline
        .by_name("source")
        .and_then(|element| element.downcast::<gst_app::AppSrc>().ok())
        .ok_or(PLAYBACK_ERROR)?;
    let picture = pipeline
        .by_name("picture")
        .ok_or(PLAYBACK_ERROR)?
        .property::<Option<gtk::Widget>>("widget")
        .ok_or(PLAYBACK_ERROR)?;
    let failed = Arc::new(AtomicBool::new(false));
    connect_source(&input, source, failed.clone());
    Ok((pipeline, Some(picture), failed))
}

fn create_asset_pipeline(
    source: Arc<PlaybackSource>,
    video: bool,
) -> Result<(gst::Pipeline, Option<gtk::Widget>, Arc<AtomicBool>), String> {
    let pipeline = gst::ElementFactory::make("playbin")
        .property("uri", "appsrc://")
        .build()
        .map_err(|_| PLAYBACK_ERROR)?
        .downcast::<gst::Pipeline>()
        .map_err(|_| PLAYBACK_ERROR)?;
    // Install both sinks explicitly so an audio-only window never opens a
    // second picture window, even if the container describes cover art.
    let sink = gst::ElementFactory::make(if video { "gtksink" } else { "fakesink" })
        .build()
        .map_err(|_| PLAYBACK_ERROR)?;
    let picture = if video {
        Some(
            sink.property::<Option<gtk::Widget>>("widget")
                .ok_or(PLAYBACK_ERROR)?,
        )
    } else {
        None
    };
    pipeline.set_property("video-sink", sink);
    let failed = Arc::new(AtomicBool::new(false));
    let source_failed = failed.clone();
    pipeline.connect("source-setup", false, move |values| {
        match values
            .get(1)
            .and_then(|value| value.get::<gst::Element>().ok())
            .and_then(|element| element.downcast::<gst_app::AppSrc>().ok())
        {
            Some(input) => connect_source(&input, source.clone(), source_failed.clone()),
            None => source_failed.store(true, Ordering::Release),
        }
        None
    });
    Ok((pipeline, picture, failed))
}

fn connect_source(input: &gst_app::AppSrc, source: Arc<PlaybackSource>, failed: Arc<AtomicBool>) {
    input.set_format(gst::Format::Bytes);
    input.set_stream_type(gst_app::AppStreamType::RandomAccess);
    input.set_max_bytes(MAX_RANGE_BYTES);
    input.set_property("block", true);
    let size = source.size();
    input.set_size(size as i64);
    let position = Arc::new(AtomicU64::new(0));
    let seek_position = position.clone();
    input.set_callbacks(
        gst_app::AppSrcCallbacks::builder()
            .seek_data(move |_, offset| {
                if offset > size {
                    return false;
                }
                seek_position.store(offset, Ordering::Release);
                true
            })
            .need_data(move |input, requested| {
                let start = position.load(Ordering::Acquire);
                match source.read(start, requested) {
                    Ok(bytes) if !bytes.is_empty() => {
                        let end = start + bytes.len() as u64;
                        if position
                            .compare_exchange(start, end, Ordering::AcqRel, Ordering::Acquire)
                            .is_err()
                        {
                            return;
                        }
                        let mut buffer = gst::Buffer::from_mut_slice(bytes);
                        if let Some(buffer) = buffer.get_mut() {
                            buffer.set_offset(start);
                            buffer.set_offset_end(end);
                        }
                        if input
                            .push_buffer(buffer)
                            .is_err_and(|error| error != gst::FlowError::Flushing)
                        {
                            failed.store(true, Ordering::Release);
                        }
                    }
                    Ok(_) => {
                        let _ = input.end_of_stream();
                    }
                    Err(_) => {
                        failed.store(true, Ordering::Release);
                        let _ = input.end_of_stream();
                    }
                }
            })
            .build(),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::av_delivery::{DeliveryHandle, DeliverySource};
    use sha2::{Digest, Sha256};
    use std::{fs, thread};

    #[test]
    #[ignore = "requires X11 and large synthetic H.264/AAC and PCM WAV fixtures"]
    fn large_original_uses_retained_ranges_in_the_gtk_player() {
        gtk::init().unwrap();
        let path = std::env::var_os("MOTIONWRIGHT_GTK_TEST_MP4").expect("synthetic test MP4");
        let wav = std::env::var_os("MOTIONWRIGHT_GTK_TEST_WAV").expect("synthetic test WAV");
        let bytes = fs::read(&path).unwrap();
        let wav_size = fs::metadata(&wav).unwrap().len();
        assert!(wav_size > MAX_BROWSER_REVIEW_BYTES && wav_size <= 24 * 1024 * 1024);
        assert!(bytes.len() as u64 > MAX_BROWSER_REVIEW_BYTES);
        assert!(bytes.len() <= 24 * 1024 * 1024);
        let root = tempfile::tempdir().unwrap();
        let service = StudioService::open(root.path().join("project.sqlite")).unwrap();
        let project = service.create_project("GTK media fixture").unwrap();
        let profile = project.deliverables[0].id;
        let sha256 = hex::encode(Sha256::digest(&bytes));
        let original = DeliverySource {
            owner_root: root.path().to_path_buf(),
            relative_path: "fixture.mp4".into(),
            sha256: sha256.clone(),
            revision: project.revision,
            deliverable_id: profile,
            project_id: project.id,
            generation: project.generation,
            frame_rate_num: 30,
            frame_rate_den: 1,
            frame_count: 30,
            review_only: true,
            audio_analysis: None,
        };
        fs::write(root.path().join(&original.relative_path), &bytes).unwrap();
        drop(bytes);
        let token = Uuid::new_v4();
        let deliveries = NativeMasterDeliveryRegistry::default();
        deliveries
            .entries
            .lock()
            .unwrap()
            .push_back(DeliveryHandle {
                token,
                project_id: original.project_id,
                generation: original.generation,
                revision: original.revision,
                deliverable_id: original.deliverable_id,
                frame_rate_num: original.frame_rate_num,
                frame_rate_den: original.frame_rate_den,
                frame_count: original.frame_count,
                owner_root: original.owner_root.clone(),
                relative_path: original.relative_path.clone(),
                sha256,
                review_only: true,
                historical_source: false,
                audio_analysis: None,
            });
        let streams = ReviewStreams::default();
        let descriptor = streams.prepare(&original, token).unwrap();
        let stream = streams
            .resolve_stream(descriptor.stream_token, &project, &deliveries)
            .unwrap();
        let source = Arc::new(PlaybackSource {
            owner: crate::desktop_owner::source_test_owner(),
            service: service.clone(),
            streams: streams.clone(),
            media: PlaybackMedia::Master { deliveries, stream },
            stopped: AtomicBool::new(false),
            highest_read_offset: AtomicU64::new(0),
        });
        assert_preroll_seek_and_play(source.clone(), true);
        revoke(&source.streams, descriptor.stream_token).unwrap();
        assert!(source.read(0, 16).is_err());
        assert_eq!(
            observe_scope(source).recv_timeout(Duration::from_secs(2)),
            Ok(false)
        );

        assert_asset_playback(
            &service,
            &streams,
            project,
            std::path::Path::new(&path),
            "video/mp4",
        );
        let latest = service.project(original.project_id).unwrap();
        assert_asset_playback(
            &service,
            &streams,
            latest,
            std::path::Path::new(&wav),
            "audio/wav",
        );
    }

    fn assert_asset_playback(
        service: &StudioService,
        streams: &ReviewStreams,
        project: motionwright_domain::Project,
        input: &std::path::Path,
        media_type: &str,
    ) {
        let project = service
            .import_asset_file(
                project.id,
                &project.stamp(),
                &format!("gtk-import-{media_type}"),
                input,
                "Imported GTK original".into(),
                media_type.into(),
            )
            .unwrap()
            .project;
        let asset = project.assets.last().unwrap();
        let sha256 = asset.content_sha256.clone().unwrap();
        let previews = AssetPreviews::default();
        let descriptor = previews
            .prepare(
                service,
                &crate::asset_preview::OpenRequest {
                    project_id: project.id,
                    generation: project.generation,
                    revision: project.revision,
                    asset_id: asset.id,
                    sha256: sha256.clone(),
                },
            )
            .unwrap();
        assert_eq!(descriptor.playback_transport, Some("native_window"));
        let request = PlaybackRequest {
            project_id: project.id,
            generation: project.generation,
            revision: project.revision,
            stream_token: descriptor.stream_token,
            asset_id: asset.id,
            sha256,
        };
        assert!(previews.playback_bytes(service, &request).is_err());
        assert!(
            previews
                .native_playback_descriptor(
                    service,
                    &PlaybackRequest {
                        asset_id: Uuid::new_v4(),
                        ..request.clone()
                    }
                )
                .is_err()
        );
        let video = media_type == "video/mp4";
        let source = Arc::new(PlaybackSource {
            owner: crate::desktop_owner::source_test_owner(),
            service: service.clone(),
            streams: streams.clone(),
            media: PlaybackMedia::Asset {
                previews: previews.clone(),
                request: request.clone(),
                size: descriptor.size_bytes,
                video,
            },
            stopped: AtomicBool::new(false),
            highest_read_offset: AtomicU64::new(0),
        });
        assert_eq!(source.read(0, 64).unwrap(), fs::read(input).unwrap()[..64]);
        assert_preroll_seek_and_play(source.clone(), video);
        service
            .apply(
                project.id,
                &project.stamp(),
                &format!("gtk-advance-{media_type}"),
                &motionwright_domain::Change::RenameProject {
                    title: "Later revision".into(),
                },
            )
            .unwrap();
        assert!(source.check_scope().is_err());
        previews.close(request.stream_token);
        assert!(source.check_live().is_err());
    }

    fn assert_preroll_seek_and_play(source: Arc<PlaybackSource>, video: bool) {
        gst::init().unwrap();
        let (pipeline, picture, failed) = create_pipeline(source.clone()).unwrap();
        let view = gtk::Window::builder()
            .default_width(360)
            .default_height(240)
            .build();
        assert_eq!(picture.is_some(), video);
        if let Some(picture) = picture {
            view.add(&picture);
        }
        view.show_all();

        // The WAV has 192,000 PCM bytes per second. A seek to 90 s
        // exercises samples beyond the inline playback byte ceiling.
        let seek_ms = if video { 350 } else { 90_000 };
        let seek_time = gst::ClockTime::from_mseconds(seek_ms);
        let playing = Cell::new(false);
        let playback_completed = (|| {
            let initial = observe_scope(source.clone());
            wait_until(&failed, || initial.try_recv() == Ok(true))?;
            pipeline.set_state(gst::State::Paused).ok()?;
            wait_until(&failed, || {
                pipeline.state(gst::ClockTime::ZERO).1 == gst::State::Paused
            })?;
            if !video {
                source.highest_read_offset.store(0, Ordering::Relaxed);
            }
            let seek_scope = observe_scope(source.clone());
            wait_until(&failed, || seek_scope.try_recv() == Ok(true))?;
            PlayerControls {
                seek_to: Some(seek_time),
                ..Default::default()
            }
            .apply(&pipeline, &playing)
            .ok()?;
            if matches!(&source.media, PlaybackMedia::Master { .. }) {
                wait_until(&failed, || {
                    pipeline
                        .query_position::<gst::ClockTime>()
                        .is_some_and(|position| (315..=385).contains(&position.mseconds()))
                })?;
            }
            let play_scope = observe_scope(source.clone());
            wait_until(&failed, || play_scope.try_recv() == Ok(true))?;
            PlayerControls {
                toggle_play: true,
                ..Default::default()
            }
            .apply(&pipeline, &playing)
            .ok()?;
            if matches!(&source.media, PlaybackMedia::Asset { .. }) {
                wait_until(&failed, || {
                    pipeline
                        .query_position::<gst::ClockTime>()
                        .is_some_and(|position| {
                            ((seek_ms - 35)..=(seek_ms + 135)).contains(&position.mseconds())
                        })
                })?;
            }
            wait_until(&failed, || {
                pipeline
                    .query_position::<gst::ClockTime>()
                    .is_some_and(|position| {
                        position >= gst::ClockTime::from_mseconds(seek_ms + 150)
                    })
            })?;
            Some(())
        })();
        pipeline.set_state(gst::State::Null).unwrap();
        view.close();
        assert!(
            playback_completed.is_some(),
            "GTK reader did not preroll, seek and advance"
        );
        assert!(
            source.highest_read_offset.load(Ordering::Relaxed) >= MAX_BROWSER_REVIEW_BYTES,
            "GTK reader did not read retained bytes beyond the inline playback limit"
        );
    }

    fn wait_until(failed: &AtomicBool, mut condition: impl FnMut() -> bool) -> Option<()> {
        let context = glib::MainContext::default();
        let started = Instant::now();
        while !failed.load(Ordering::Acquire) && started.elapsed() < Duration::from_secs(12) {
            context.iteration(false);
            if condition() {
                return Some(());
            }
            thread::sleep(Duration::from_millis(5));
        }
        None
    }
}

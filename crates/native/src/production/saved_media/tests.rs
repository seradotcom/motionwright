//! Synthetic receipt custody in real SQLite; no Native execution or codec proof.
use super::*;
use semwright_native_sdk::types::InvocationProvenance;
use std::sync::atomic::Ordering;

struct Fixture {
    root: tempfile::TempDir,
    service: StudioService,
    project: Project,
    coordinator: ProductionCoordinator,
    context: SavedMasterReceiptContext,
    data: Value,
    bytes: Vec<u8>,
}

impl Fixture {
    fn new() -> Self {
        Self::configured(false, false)
    }

    fn configured(captioned: bool, targeted: bool) -> Self {
        Self::configured_kind(captioned, targeted, None, None)
    }

    fn hybrid() -> Self {
        Self::configured_kind(false, false, Some(3), None)
    }

    fn configured_kind(
        captioned: bool,
        targeted: bool,
        hybrid_seconds_per_scene: Option<u32>,
        ordinary_size: Option<(u32, u32)>,
    ) -> Self {
        let hybrid = hybrid_seconds_per_scene.is_some();
        let root = tempfile::tempdir().unwrap();
        let service = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        let mut project = service
            .create_project("Synthetic original media; no Native effect")
            .unwrap();
        if let Some(seconds) = hybrid_seconds_per_scene {
            use motionwright_domain::{Change, RendererKind};
            for index in 0..2 {
                project = service
                    .apply(
                        project.id,
                        &project.stamp(),
                        &format!("hybrid-scene-{index}"),
                        &Change::AddScene {
                            name: format!("Contribution {index}"),
                            objective: "Hybrid source custody fixture".into(),
                            duration_seconds: i64::from(seconds),
                        },
                    )
                    .unwrap()
                    .project;
            }
            project = service
                .apply(
                    project.id,
                    &project.stamp(),
                    "hybrid-scene-renderer",
                    &Change::SetSceneRenderer {
                        scene_id: project.scenes[0].id,
                        renderer: RendererKind::ManimCommunity,
                    },
                )
                .unwrap()
                .project;
        }
        if captioned || ordinary_size.is_some() {
            let mut profile = project.deliverables[0].clone();
            profile.burn_in_captions = captioned;
            if let Some((width, height)) = ordinary_size {
                profile.width = width;
                profile.height = height;
            }
            project = service
                .apply(
                    project.id,
                    &project.stamp(),
                    "caption-profile",
                    &motionwright_domain::Change::UpsertDeliverable { profile },
                )
                .unwrap()
                .project;
        }
        if targeted {
            let recipe = motionwright_domain::DeliveryRecipe {
                audio_targets: Some(motionwright_domain::DeliveryAudioTargets {
                    target_lufs: Some(-23.0),
                    target_true_peak_dbtp: Some(-1.0),
                }),
                ..Default::default()
            };
            project = service
                .apply(
                    project.id,
                    &project.stamp(),
                    "target-profile",
                    &motionwright_domain::Change::SetDeliveryRecipe {
                        deliverable_profile_id: project.deliverables[0].id,
                        recipe: Some(recipe),
                    },
                )
                .unwrap()
                .project;
        }
        let executable = root.path().join("never-executed-client");
        let session_file = root.path().join("synthetic-session");
        let socket = root.path().join("synthetic-socket");
        let output_root = root.path().join("owner-output");
        fs::write(&executable, b"Not executable; never dispatch").unwrap();
        fs::write(&session_file, b"Synthetic; no credentials").unwrap();
        fs::write(&socket, b"No Broker").unwrap();
        fs::create_dir(&output_root).unwrap();
        let connection = ProductionConnection {
            voice_alignment: None,
            schema: CONNECTION_SCHEMA.into(),
            executable_sha256: hex::encode(Sha256::digest(fs::read(&executable).unwrap())),
            executable,
            session_file,
            socket,
            output_root,
            resource: project.resource_key(),
        };
        let coordinator = ProductionCoordinator::new(service.clone(), connection).unwrap();
        let profile = &project.deliverables[0];
        assert_eq!((profile.frame_rate.num, profile.frame_rate.den), (30, 1));
        let bytes = b"\0\0\0\x18ftypisomSYNTHETIC-CUSTODY-NOT-DECODABLE".to_vec();
        fs::write(
            coordinator
                .client
                .connection()
                .output_root
                .join("original.mp4"),
            &bytes,
        )
        .unwrap();
        let video = b"SYNTHETIC-VIDEO-NOT-DECODABLE";
        let frame_count = hybrid_seconds_per_scene.map_or(60, |seconds| seconds * 60);
        let samples = frame_count * 1_600;
        let audio = synthetic_stereo(samples, true);
        let decoded = synthetic_stereo(samples + 128, true);
        let video_sha = hex::encode(Sha256::digest(video));
        let audio_sha = hex::encode(Sha256::digest(&audio));
        let decoded_sha = hex::encode(Sha256::digest(&decoded));
        let output = &coordinator.client.connection().output_root;
        fs::write(output.join("original.mkv"), video).unwrap();
        fs::write(output.join("original.wav"), audio).unwrap();
        fs::write(output.join("decoded.wav"), &decoded).unwrap();
        let args = json!({
            "video_root":"output","video_path":"original.mkv","video_sha256":video_sha,
            "audio_root":"output","audio_path":"original.wav","audio_sha256":audio_sha,
            "width":profile.width,"height":profile.height,"fps_num":30,"fps_den":1,"frame_count":frame_count,
            "sample_rate":48000,"channels":2,"profile":"h264-aac-mp4","output_path":"original.mp4",
            "max_bytes":if hybrid { super::super::hybrid_mlt::MASTER_MAX_BYTES } else { MLT_MASTER_MAX_BYTES },
        });
        let context = if hybrid {
            SavedMasterReceiptContext::for_source(
                &coordinator,
                &project,
                profile.id,
                &args,
                HYBRID_CONTEXT_SCHEMA,
            )
            .unwrap()
        } else {
            SavedMasterReceiptContext::new(&coordinator, &project, profile.id, &args).unwrap()
        };
        let data = json!({
            "profile":"h264-aac-mp4","frame_count":frame_count,"fps_num":30,"fps_den":1,"sample_rate":48000,"channels":2,
            "audio_sample_frames":samples+128,"decoded_audio_sample_frames":samples+128,
            "media":{"video":true,"audio":true,"width":profile.width,"height":profile.height,
                "frames":frame_count,"duration_num":frame_count/30*1000,"duration_den":1000,"codecs":["h264","aac"]},
            "decoded_audio_media":{"video":false,"audio":true,"codecs":["pcm_s16le"]},
            "artifact":{"root":"output","path":"original.mp4","sha256":hex::encode(Sha256::digest(&bytes)),"bytes":bytes.len()},
            "decoded_audio":{"root":"output","path":"decoded.wav","sha256":decoded_sha,"bytes":decoded.len()},
            "video_sha256":video_sha,"audio_sha256":audio_sha,
        });
        Self {
            root,
            service,
            project,
            coordinator,
            context,
            data,
            bytes,
        }
    }

    fn seed(&self, alter: impl FnOnce(&mut Value, &mut Value)) -> ProductionReceipt {
        let execution = Execution {
            backend: "driver:mlt-video".into(),
            duration_ms: 1,
            policy_decision: "allow".into(),
            fallbacks_attempted: vec![],
            dry_run: false,
            provenance: Some(InvocationProvenance {
                provider: "driver:mlt-video".into(),
                source: SourceKind::Driver,
                provider_version: "synthetic-no-native-execution".into(),
                capability_version: "1".into(),
                descriptor_sha256: "a1".repeat(32),
                untrusted_metadata: true,
                catalog_revision: 1,
                execution_provider: Some("driver:mlt-video".into()),
                provider_generation: Some(2),
            }),
        };
        let mut intent = json!({
            "mutation":true,"connection":self.coordinator.client.connection().identity().unwrap(),
            "job_ref":null, "original_media_reopen":self.context.payload(),
        });
        let mut result = json!({
            "result":{"data":self.data,"execution":execution,"warnings":[],"provenance_checked":true},
            "broker_request_id":"synthetic-mux","job_ref":null,
            "original_media_reopen":self.context.payload(),
        });
        alter(&mut intent, &mut result);
        self.append("dispatching", intent);
        self.append("completed", result)
    }

    fn append(&self, stage: &str, payload: Value) -> ProductionReceipt {
        self.append_for("synthetic-original-mux", stage, payload)
    }

    fn append_for(&self, request_id: &str, stage: &str, payload: Value) -> ProductionReceipt {
        self.service
            .append_production_receipt(ProductionReceiptInput {
                project_id: self.project.id,
                generation: self.project.generation,
                revision: self.project.revision,
                request_id: request_id.into(),
                request_sha256: request_digest(COMMAND, &self.context.args).unwrap(),
                command: COMMAND.into(),
                stage: stage.into(),
                payload,
            })
            .unwrap()
    }

    fn recover(&self, receipt: Uuid) -> NativeResult<VerifiedOriginalMasterReview> {
        self.coordinator.recover_saved_master_review(
            self.project.id,
            &self.project.stamp(),
            receipt,
            self.project.deliverables[0].id,
            self.data["artifact"]["sha256"].as_str().unwrap(),
        )
    }
}

#[test]
fn saved_master_reopens_real_sqlite_without_audio_measurements_or_new_effects() {
    let fixture = Fixture::new();
    let selected = fixture.seed(|_, _| {});
    let prior = fixture
        .service
        .production_receipts(fixture.project.id, 256)
        .unwrap();
    assert_eq!(prior.len(), 2);
    assert!(prior.iter().all(|r| r.command == COMMAND));
    let inventory = fixture
        .coordinator
        .saved_master_receipt_inventory(
            fixture.project.id,
            &fixture.project.stamp(),
            fixture.project.deliverables[0].id,
        )
        .unwrap();
    assert_eq!(inventory.items.len(), 1);
    assert_eq!(inventory.items[0].mux_receipt_id, selected.id);
    let public = serde_json::to_string(&inventory).unwrap();
    assert!(
        !public.contains("original.mp4")
            && !public.contains("owner-output")
            && !public.contains("connection")
    );
    let connection = fixture.coordinator.client.connection().clone();
    let Fixture {
        root,
        service,
        project,
        coordinator,
        bytes,
        ..
    } = fixture;
    drop(coordinator);
    drop(service);
    let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
    let current = ProductionCoordinator::new(reopened.clone(), connection).unwrap();
    let proof = current
        .recover_saved_master_review(
            project.id,
            &project.stamp(),
            selected.id,
            project.deliverables[0].id,
            &hex::encode(Sha256::digest(&bytes)),
        )
        .unwrap();
    assert_eq!(proof.project_id(), project.id);
    assert_eq!(proof.stamp(), &project.stamp());
    assert_eq!(proof.clock(), (30, 1, 60));
    let (root, path, sha, len) = proof.artifact();
    assert_eq!(fs::read(root.join(path)).unwrap(), bytes);
    assert_eq!(sha, hex::encode(Sha256::digest(&bytes)));
    assert_eq!(len, bytes.len() as u64);
    assert_eq!(
        reopened.production_receipts(project.id, 256).unwrap(),
        prior
    );
    assert_eq!(reopened.project(project.id).unwrap(), project);
    assert_eq!(current.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_master_historical_readback_uses_the_committed_source_after_project_edit() {
    let fixture = Fixture::hybrid();
    let selected = fixture.seed(|_, _| {});
    let mut foreign = selected.payload.clone();
    let other_connection = "ef".repeat(32);
    foreign["original_media_reopen"]["connection_identity"] = json!(other_connection);
    fixture.append_for(
        "another-connection-mux",
        "dispatching",
        json!({"mutation":true,"connection":other_connection,"job_ref":null,
            "original_media_reopen":foreign["original_media_reopen"]}),
    );
    let generation = fixture.project.generation;
    let source_revision = fixture.project.revision;
    let id = fixture.project.id;
    let profile = fixture.project.deliverables[0].id;
    let sha256 = fixture.data["artifact"]["sha256"].as_str().unwrap();
    let head = fixture
        .service
        .apply(
            id,
            &fixture.project.stamp(),
            "new-editorial-revision",
            &motionwright_domain::Change::RenameProject {
                title: "Revised claim and editorial cut".into(),
            },
        )
        .unwrap()
        .project;
    let reopened = StudioService::open(fixture.root.path().join("studio.sqlite3")).unwrap();
    let durable = reopened.production_receipts(id, 256).unwrap();
    let coordinator = ProductionCoordinator::new(
        reopened.clone(),
        fixture.coordinator.client.connection().clone(),
    )
    .unwrap();

    assert!(
        coordinator
            .saved_master_receipt_inventory(id, &head.stamp(), profile)
            .unwrap()
            .items
            .is_empty()
    );
    let originals = coordinator
        .saved_master_inventory_at_revision(id, &head.stamp(), profile, source_revision)
        .unwrap();
    assert_eq!(originals.generation, generation);
    assert_eq!(originals.revision, source_revision);
    assert_eq!(originals.items.len(), 1);
    assert_eq!(originals.items[0].mux_receipt_id, selected.id);

    let proof = coordinator
        .recover_saved_master_at_revision(
            id,
            &head.stamp(),
            selected.id,
            profile,
            sha256,
            source_revision,
        )
        .unwrap();
    assert_eq!(proof.stamp(), &fixture.project.stamp());
    let (root, relative, sha, length) = proof.artifact();
    assert_eq!(sha, sha256);
    assert_eq!(length, fixture.bytes.len() as u64);
    assert_eq!(fs::read(root.join(relative)).unwrap(), fixture.bytes);
    assert!(
        coordinator
            .qualify_saved_master_delivery(id, &head.stamp(), selected.id, profile, sha256)
            .is_err()
    );
    assert!(
        coordinator
            .recover_saved_master_at_revision(
                id,
                &fixture.project.stamp(),
                selected.id,
                profile,
                sha256,
                source_revision,
            )
            .is_err()
    );
    assert_eq!(reopened.project(id).unwrap(), head);
    assert_eq!(reopened.production_receipts(id, 256).unwrap(), durable);
    let foreign = fixture.append_for("another-connection-mux", "completed", foreign);
    let durable = reopened.production_receipts(id, 256).unwrap();
    let mut replacement = fixture.project.deliverables[0].clone();
    replacement.id = Uuid::new_v4();
    replacement.name = "Current variant".into();
    let next = reopened
        .apply(
            id,
            &head.stamp(),
            "add-current-variant",
            &motionwright_domain::Change::UpsertDeliverable {
                profile: replacement,
            },
        )
        .unwrap()
        .project;
    let head = reopened
        .apply(
            id,
            &next.stamp(),
            "remove-original-profile",
            &motionwright_domain::Change::RemoveDeliverable {
                profile_id: profile,
            },
        )
        .unwrap()
        .project;
    assert!(head.deliverables.iter().all(|item| item.id != profile));
    let historical = coordinator
        .historical_saved_master_inventory(id, &head.stamp(), source_revision)
        .unwrap();
    assert_eq!(historical.revision, source_revision);
    assert_eq!(historical.items.len(), 1);
    assert_eq!(historical.items[0].deliverable_id, profile);
    assert_eq!(
        historical.items[0].profile_name,
        fixture.project.deliverables[0].name
    );
    assert_eq!(historical.items[0].master.mux_receipt_id, selected.id);
    assert!(
        coordinator
            .recover_saved_master_at_revision(
                id,
                &head.stamp(),
                foreign.id,
                profile,
                sha256,
                source_revision,
            )
            .is_err()
    );
    assert!(
        coordinator
            .historical_saved_master_inventory(id, &head.stamp(), head.revision)
            .is_err()
    );
    let recovered = coordinator
        .recover_saved_master_at_revision(
            id,
            &head.stamp(),
            selected.id,
            profile,
            sha256,
            source_revision,
        )
        .unwrap();
    assert_eq!(recovered.stamp(), &fixture.project.stamp());
    assert_eq!(recovered.artifact().2, sha256);
    assert!(
        coordinator
            .qualify_saved_master_delivery(id, &head.stamp(), selected.id, profile, sha256)
            .is_err()
    );
    assert_eq!(reopened.project(id).unwrap(), head);
    assert_eq!(reopened.production_receipts(id, 256).unwrap(), durable);
    assert_eq!(coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_master_refuses_foreign_identity_source_owner_and_changed_original_bytes() {
    let f = Fixture::new();
    let selected = f.seed(|_, _| {});
    let prior = f.service.production_receipts(f.project.id, 256).unwrap();
    for variant in 0..5 {
        let mut stamp = f.project.stamp();
        let mut receipt = selected.id;
        let mut profile = f.project.deliverables[0].id;
        let mut hash = f.data["artifact"]["sha256"].as_str().unwrap().to_owned();
        match variant {
            0 => stamp.revision += 1,
            1 => stamp.generation = Uuid::new_v4(),
            2 => receipt = Uuid::new_v4(),
            3 => profile = Uuid::new_v4(),
            _ => hash = "0".repeat(64),
        }
        assert!(
            f.coordinator
                .recover_saved_master_review(f.project.id, &stamp, receipt, profile, &hash)
                .is_err()
        );
    }
    let mut changed = f.project.clone();
    changed.title.push_str(" changed without source authority");
    assert!(f.context.check_current(&f.coordinator, &changed).is_err());
    let mut connection = f.coordinator.client.connection().clone();
    connection.output_root = f.root.path().join("different-owner");
    fs::create_dir(&connection.output_root).unwrap();
    let foreign = ProductionCoordinator::new(f.service.clone(), connection).unwrap();
    assert!(f.context.check_current(&foreign, &f.project).is_err());
    let path = f
        .coordinator
        .client
        .connection()
        .output_root
        .join("original.mp4");
    let mut tampered = f.bytes.clone();
    tampered[16] ^= 1;
    fs::write(path, tampered).unwrap();
    assert!(f.recover(selected.id).is_err());
    assert_eq!(
        f.service.production_receipts(f.project.id, 256).unwrap(),
        prior
    );
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_master_unknown_is_not_settled_by_a_later_claimed_completion() {
    let f = Fixture::new();
    let selected = f.seed(|_, _| {});
    f.append(
        "outcome_unknown",
        json!({"error":"synthetic unresolved original"}),
    );
    let later = f.append("completed", selected.payload);
    let prior = f.service.production_receipts(f.project.id, 256).unwrap();
    let inventory = f
        .coordinator
        .saved_master_receipt_inventory(
            f.project.id,
            &f.project.stamp(),
            f.project.deliverables[0].id,
        )
        .unwrap();
    assert!(inventory.items.is_empty());
    let error = f.recover(later.id).err().unwrap();
    assert!(!error.outcome_known);
    assert_eq!(
        f.service.production_receipts(f.project.id, 256).unwrap(),
        prior
    );
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_master_refuses_legacy_missing_contradictory_and_unverified_context() {
    for variant in 0..8 {
        let f = Fixture::new();
        let selected = f.seed(|intent, result| match variant {
            0 => {
                intent.as_object_mut().unwrap().remove(CONTEXT_KEY);
                result.as_object_mut().unwrap().remove(CONTEXT_KEY);
            }
            1 => {
                result[CONTEXT_KEY]["connection_identity"] = json!("0".repeat(64));
            }
            2 => {
                result[CONTEXT_KEY]["args"]["video_sha256"] = json!("0".repeat(64));
            }
            3 => {
                result["result"]["provenance_checked"] = json!(false);
            }
            4 => {
                result["result"]["execution"]["dry_run"] = json!(true);
            }
            5 => {
                result["result"]["data"]["artifact"]["path"] = json!("../outside.mp4");
            }
            6 => {
                result["result"]["execution"]["provenance"]["untrusted_metadata"] = json!(false);
            }
            _ => {
                intent["connection"] = json!("0".repeat(64));
            }
        });
        let prior = f.service.production_receipts(f.project.id, 256).unwrap();
        assert!(f.recover(selected.id).is_err(), "variant {variant}");
        assert_eq!(
            f.service.production_receipts(f.project.id, 256).unwrap(),
            prior
        );
        assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    }
}

#[test]
fn saved_master_discovery_is_empty_before_production_and_stops_at_latest_unknown() {
    let f = Fixture::new();
    let discover = || {
        f.coordinator
            .saved_master_receipt_inventory(
                f.project.id,
                &f.project.stamp(),
                f.project.deliverables[0].id,
            )
            .unwrap()
    };
    assert!(discover().items.is_empty());
    let selected = f.seed(|_, _| {});
    assert_eq!(discover().items[0].mux_receipt_id, selected.id);
    let dispatched = f
        .service
        .production_receipts(f.project.id, 256)
        .unwrap()
        .into_iter()
        .find(|receipt| receipt.stage == "dispatching")
        .unwrap();
    let orphan = f.append_for("orphan", "completed", selected.payload.clone());
    let mut foreign = dispatched.payload.clone();
    foreign[CONTEXT_KEY]["project_sha256"] = json!("0".repeat(64));
    f.append_for("foreign-intent", "dispatching", foreign);
    let foreign = f.append_for("foreign-intent", "completed", selected.payload.clone());

    f.append_for("valid-newer", "dispatching", dispatched.payload);
    let newer = f.append_for("valid-newer", "completed", selected.payload.clone());

    let prior = f.service.production_receipts(f.project.id, 256).unwrap();
    let discovered: Vec<_> = discover()
        .items
        .iter()
        .map(|item| item.mux_receipt_id)
        .collect();
    assert_eq!(discovered, [newer.id, selected.id]);
    assert!(f.recover(orphan.id).is_err());
    assert!(f.recover(foreign.id).is_err());
    assert_eq!(
        f.service.production_receipts(f.project.id, 256).unwrap(),
        prior
    );
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);

    f.append(
        "outcome_unknown",
        json!({"error":"synthetic original unknown"}),
    );
    assert_eq!(discover().items[0].mux_receipt_id, newer.id);
    f.append_for("valid-newer", "outcome_unknown", json!({}));
    assert!(discover().items.is_empty());
}

fn synthetic_stereo(frames: u32, right: bool) -> Vec<u8> {
    let data_bytes = frames * 4;
    let mut bytes = Vec::with_capacity(data_bytes as usize + 44);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(data_bytes + 36).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16_u32.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes());
    bytes.extend_from_slice(&2_u16.to_le_bytes());
    bytes.extend_from_slice(&48_000_u32.to_le_bytes());
    bytes.extend_from_slice(&192_000_u32.to_le_bytes());
    bytes.extend_from_slice(&4_u16.to_le_bytes());
    bytes.extend_from_slice(&16_u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_bytes.to_le_bytes());
    for frame in 0..frames {
        let sample = if frame % 32 < 16 { 4_000_i16 } else { -4_000 };
        bytes.extend_from_slice(&sample.to_le_bytes());
        bytes.extend_from_slice(&(if right { sample } else { 0 }).to_le_bytes());
    }
    bytes
}

impl Fixture {
    fn qualify(&self, receipt: Uuid) -> NativeResult<VerifiedSavedMasterDelivery> {
        self.coordinator.qualify_saved_master_delivery(
            self.project.id,
            &self.project.stamp(),
            receipt,
            self.project.deliverables[0].id,
            self.data["artifact"]["sha256"].as_str().unwrap(),
        )
    }
}

#[test]
fn saved_delivery_qualifies_after_every_original_store_is_closed_without_effects() {
    let f = Fixture::new();
    let selected = f.seed(|_, _| {});
    let before = f.service.production_receipts(f.project.id, 256).unwrap();
    let connection = f.coordinator.client.connection().clone();
    let Fixture {
        root,
        service,
        coordinator,
        project,
        bytes,
        ..
    } = f;
    drop(coordinator);
    drop(service);
    let service = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
    let coordinator = ProductionCoordinator::new(service.clone(), connection).unwrap();
    let proof = coordinator
        .qualify_saved_master_delivery(
            project.id,
            &project.stamp(),
            selected.id,
            project.deliverables[0].id,
            &hex::encode(Sha256::digest(&bytes)),
        )
        .unwrap();
    assert_eq!(proof.original().clock(), (30, 1, 60));
    assert_eq!(
        proof.original().artifact().2,
        hex::encode(Sha256::digest(&bytes))
    );
    assert_eq!(
        service.production_receipts(project.id, 256).unwrap(),
        before
    );
    assert_eq!(service.project(project.id).unwrap(), project);
    assert_eq!(coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_delivery_requires_original_video_source_audio_and_decoded_pcm() {
    for name in ["original.mkv", "original.wav", "decoded.wav"] {
        let f = Fixture::new();
        let selected = f.seed(|_, _| {});
        let before = f.service.production_receipts(f.project.id, 256).unwrap();
        let path = f.coordinator.client.connection().output_root.join(name);
        let mut bytes = fs::read(&path).unwrap();
        bytes[0] ^= 1;
        fs::write(path, bytes).unwrap();
        // Read-only viewing of the preserved master remains available.
        assert!(f.recover(selected.id).is_ok());
        assert!(f.qualify(selected.id).is_err(), "{name}");
        assert_eq!(
            f.service.production_receipts(f.project.id, 256).unwrap(),
            before
        );
        assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    }
}

#[test]
fn saved_delivery_refuses_captioned_and_unmeasured_targeted_originals() {
    for (captions, targets) in [(true, false), (false, true)] {
        let f = Fixture::configured(captions, targets);
        let selected = f.seed(|_, _| {});
        let before = f.service.production_receipts(f.project.id, 256).unwrap();
        assert!(f.recover(selected.id).is_ok());
        assert!(f.qualify(selected.id).is_err());
        assert_eq!(
            f.service.production_receipts(f.project.id, 256).unwrap(),
            before
        );
        assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    }
}

#[test]
fn saved_delivery_refuses_recorded_lost_right_channel_and_keeps_unknown_unresolved() {
    let mut f = Fixture::new();
    let decoded = synthetic_stereo(96_128, false);
    fs::write(
        f.coordinator
            .client
            .connection()
            .output_root
            .join("decoded.wav"),
        &decoded,
    )
    .unwrap();
    f.data["decoded_audio"]["sha256"] = json!(hex::encode(Sha256::digest(&decoded)));
    let selected = f.seed(|_, _| {});
    assert!(f.recover(selected.id).is_ok());
    assert!(f.qualify(selected.id).is_err());
    f.append("outcome_unknown", json!({"error":"original unresolved"}));
    let before = f.service.production_receipts(f.project.id, 256).unwrap();
    assert!(!f.qualify(selected.id).err().unwrap().outcome_known);
    assert_eq!(
        f.service.production_receipts(f.project.id, 256).unwrap(),
        before
    );
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_hybrid_master_reopens_and_qualifies_without_restoring_native_authority() {
    let f = Fixture::hybrid();
    assert_eq!(f.context.maximum_bytes().unwrap(), 32 * 1024 * 1024);
    let selected = f.seed(|_, _| {});
    let before = f.service.production_receipts(f.project.id, 256).unwrap();
    let connection = f.coordinator.client.connection().clone();
    let Fixture {
        root,
        service,
        coordinator,
        project,
        bytes,
        ..
    } = f;
    drop(coordinator);
    drop(service);
    let service = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
    let coordinator = ProductionCoordinator::new(service.clone(), connection).unwrap();
    let inventory = coordinator
        .saved_master_receipt_inventory(project.id, &project.stamp(), project.deliverables[0].id)
        .unwrap();
    assert_eq!(inventory.items.len(), 1);
    assert_eq!(inventory.items[0].mux_receipt_id, selected.id);
    assert_eq!(inventory.items[0].frame_count, 180);
    let public = serde_json::to_string(&inventory).unwrap();
    for private in [
        "original.mp4",
        "owner-output",
        "connection",
        "grant",
        "budget",
    ] {
        assert!(!public.contains(private), "{private}");
    }
    let master_sha = hex::encode(Sha256::digest(&bytes));
    let review = coordinator
        .recover_saved_master_review(
            project.id,
            &project.stamp(),
            selected.id,
            project.deliverables[0].id,
            &master_sha,
        )
        .unwrap();
    let delivery = coordinator
        .qualify_saved_master_delivery(
            project.id,
            &project.stamp(),
            selected.id,
            project.deliverables[0].id,
            &master_sha,
        )
        .unwrap();
    assert_eq!(review.clock(), (30, 1, 180));
    assert_eq!(delivery.original().clock(), review.clock());
    assert_eq!(delivery.original().artifact(), review.artifact());
    assert_eq!(
        service.production_receipts(project.id, 256).unwrap(),
        before
    );
    assert_eq!(service.project(project.id).unwrap(), project);
    let roots: i64 = rusqlite::Connection::open(root.path().join("studio.sqlite3"))
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM production_operation_roots",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(roots, 0);
    assert!(coordinator.active_hybrid_budget.is_none());
    assert!(coordinator.hybrid_project_grant.is_none());
    assert_eq!(coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_hybrid_master_inventory_reopens_the_exact_shorter_source_clock() {
    let f = Fixture::configured_kind(false, false, Some(2), None);
    let mut foreign = f.context.clone();
    foreign.args["frame_count"] = json!(180);
    assert!(foreign.check_current(&f.coordinator, &f.project).is_err());
    let selected = f.seed(|_, _| {});
    let connection = f.coordinator.client.connection().clone();
    let Fixture {
        root,
        service,
        coordinator,
        project,
        ..
    } = f;
    drop(coordinator);
    drop(service);
    let service = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
    let coordinator = ProductionCoordinator::new(service, connection).unwrap();
    let profile = project.deliverables[0].id;
    let inventory = coordinator
        .saved_master_receipt_inventory(project.id, &project.stamp(), profile)
        .unwrap();
    assert_eq!(inventory.items.len(), 1);
    assert_eq!(inventory.items[0].mux_receipt_id, selected.id);
    assert_eq!(inventory.items[0].frame_count, 120);
    assert!(coordinator.active_hybrid_budget.is_none());
    assert!(coordinator.hybrid_project_grant.is_none());
    assert_eq!(coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_hybrid_master_keeps_closed_budget_clock_source_and_original_history() {
    let f = Fixture::hybrid();
    for (key, value) in [
        ("max_bytes", json!(MLT_MASTER_MAX_BYTES)),
        ("frame_count", json!(181)),
        ("fps_num", json!(60)),
        ("fps_den", json!(2)),
        ("width", json!(1280)),
        ("height", json!(720)),
        ("video_root", json!("project")),
    ] {
        let mut context = f.context.clone();
        context.args[key] = value;
        assert!(
            context.check_current(&f.coordinator, &f.project).is_err(),
            "{key}"
        );
    }
    let mut missing = f.context.clone();
    let args = missing.args.as_object_mut().unwrap();
    args.remove("frame_count");
    args.insert("foreign_key".into(), json!(180));
    assert!(missing.check_current(&f.coordinator, &f.project).is_err());
    let mut ordinary = f.context.clone();
    ordinary.schema = CONTEXT_SCHEMA.into();
    assert!(ordinary.check_current(&f.coordinator, &f.project).is_err());
    for variant in 0..7 {
        let f = Fixture::hybrid();
        let selected = f.seed(|intent, result| match variant {
            0 => {
                intent.as_object_mut().unwrap().remove(CONTEXT_KEY);
                result.as_object_mut().unwrap().remove(CONTEXT_KEY);
            }
            1 => {
                intent[CONTEXT_KEY]["schema"] = json!(CONTEXT_SCHEMA);
                result[CONTEXT_KEY]["schema"] = json!(CONTEXT_SCHEMA);
            }
            2 => {
                result["result"]["data"]["artifact"]["bytes"] = json!(32 * 1024 * 1024 + 1_u64);
            }
            3 => {
                result["result"]["data"]["decoded_audio"]["bytes"] =
                    json!(32 * 1024 * 1024 + 1_u64);
            }
            4 => {
                result[CONTEXT_KEY]["project_sha256"] = json!("f".repeat(64));
            }
            5 => {
                result["result"]["provenance_checked"] = json!(false);
            }
            _ => {}
        });
        if variant == 6 {
            f.append(
                "outcome_unknown",
                json!({"error":"original hybrid outcome unresolved"}),
            );
        }
        let before = f.service.production_receipts(f.project.id, 256).unwrap();
        let error = f.recover(selected.id).err().unwrap();
        if variant == 6 {
            assert!(!error.outcome_known);
        }
        assert!(f.qualify(selected.id).is_err(), "variant {variant}");
        assert_eq!(
            f.service.production_receipts(f.project.id, 256).unwrap(),
            before
        );
        assert_eq!(f.service.project(f.project.id).unwrap(), f.project);
        assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    }
}

/// Construct metadata for the synthetic custody bytes above. The pinned parser
/// validates this wire report. No decoder is run and no pixel claim is made.
fn synthetic_decode_report(fixture: &Fixture) -> Value {
    use semwright_video_domain::native_observation::{
        DecodedPng, MLT_DIRECT_AV_RECIPE, MLT_DIRECT_AV_SOURCE_POLICY, ObservationProfile,
        READBACK_FILTER_LEFT, rgba_roster_digest,
    };

    let output = &fixture.coordinator.client.connection().output_root;
    let pin = |path: &str, sha: &Value| {
        let bytes = fs::metadata(output.join(path)).unwrap().len();
        json!({"root":"output","path":path,"sha256":sha,"bytes":bytes})
    };
    let video_pin = pin("original.mkv", &fixture.data["video_sha256"]);
    let audio_pin = pin("original.wav", &fixture.data["audio_sha256"]);
    let mut binding = video_pin.clone();
    binding["source_kind"] = json!("verified_ffv1_video_source_bytes");
    binding["source_first_frame"] = json!(0);

    let count = fixture.context.args["frame_count"].as_u64().unwrap();
    let width = fixture.context.args["width"].as_u64().unwrap();
    let height = fixture.context.args["height"].as_u64().unwrap();
    let color = json!({"matrix":1,"range":1,"primaries":1,"transfer":1});
    let pngs = (0..count)
        .map(|index| DecodedPng {
            file: format!("decoded-{index:06}.png"),
            bytes: 100,
            sha256: "a".repeat(64),
            rgba_sha256: "b".repeat(64),
            alpha_min: 255,
            alpha_max: 255,
        })
        .collect::<Vec<_>>();
    let frames = pngs.iter().enumerate().map(|(index, png)| {
        json!({
            "index":index,"pts":index,"duration":1,"time_base_num":1,"time_base_den":30,
            "canonical_residual_num":"0","canonical_residual_den":"900",
            "presentation":{"sample_aspect_ratio":"1:1","interlaced_frame":0,"top_field_first":0,
                "repeat_pict":0,"crop_top":0,"crop_bottom":0,"crop_left":0,"crop_right":0},
            "width":width,"height":height,"pixel_format":"yuv420p","chroma_location":"left",
            "color":color,"side_data_types":[],"file":png.file,"png_sha256":png.sha256,
            "png_bytes":png.bytes,"rgba_sha256":png.rgba_sha256,"alpha_min":255,"alpha_max":255
        })
    }).collect::<Vec<_>>();
    let samples = count * 1_600;
    let audio_frame_count = samples.div_ceil(1024);
    let audio_frames = (0..audio_frame_count)
        .map(|index| {
            json!({
                "index":index,"pts":index*1024,"duration":1024,"nb_samples":1024,
                "sample_format":"fltp","channels":2,"channel_layout":"stereo"
            })
        })
        .collect::<Vec<_>>();

    json!({
        "schema":"semwright.mlt-complete-frame-observation/2",
        "observation_profile":ObservationProfile::MltH264AacMaster.wire_name(),
        "source_binding":binding,"native_input_sources":[video_pin,audio_pin],
        "artifact":fixture.data["artifact"],
        "source_policy":MLT_DIRECT_AV_SOURCE_POLICY,"color_recipe":MLT_DIRECT_AV_RECIPE,"encoder_filter":null,
        "decoder":{"name":"FFmpeg","version":"ffmpeg version synthetic","executable_sha256":"c".repeat(64)},
        "probe":{"name":"ffprobe","version":"synthetic","executable_sha256":"d".repeat(64),
            "libraries":[{"name":"libavcodec","major":60,"minor":31,"micro":102}]},
        "stream":{"index":0,"codec":"h264","width":width,"height":height,
            "pixel_format":"yuv420p","chroma_location":"left","side_data_types":[],
            "time_base_num":1,"time_base_den":30,"fps_num":30,"fps_den":1,
            "r_frame_rate_num":30,"r_frame_rate_den":1,
            "color":color,"start_pts":0,"duration_ts":count,
            "presentation":{"sample_aspect_ratio":"1:1","field_order":"progressive"}},
        "audio_stream":{"index":1,"codec":"aac","sample_format":"fltp","sample_rate":48000,
            "channels":2,"channel_layout":"stereo","time_base_num":1,"time_base_den":48000,
            "start_pts":0,"duration_ts":samples-1,"frame_count":audio_frame_count,
            "decoded_sample_count":audio_frame_count*1024,"frames":audio_frames},
        "video_streams":1,"audio_streams":1,"canonical_fps_num":30,"canonical_fps_den":1,
        "frame_count":count,"first_frame":0,"end_frame_exclusive":count,"exact_clock":true,
        "clock_scope":"decoded-video-frames",
        "clock_observation":{"exact_pts":true,"exact_durations":true,"exact_endpoint":true,
            "endpoint_pts":count,"endpoint_basis":"max-observed-frame-pts-plus-duration",
            "canonical_endpoint_residual_num":"0","canonical_endpoint_residual_den":"900"},
        "frames":frames,"frame_path_prefix":"original.mp4.",
        "rgba_conversion":"ffmpeg-explicit-bt709-limited-to-bt709-rgb-full-no-transfer-change",
        "rgba_filter":READBACK_FILTER_LEFT,"rgba_transfer":"bt709-nonlinear","rgba_bytes_per_frame":width*height*4,
        "rgba_sequence_sha256":rgba_roster_digest(&pngs).unwrap(),
        "rgba_sequence_algorithm":"motionwright.native-rgba-sequence/1-nul+index-u64be+rgba-sha256-bytes",
        "retained_png_bytes":count*100,"alpha_min":255,"alpha_max":255,"all_pixels_opaque":true,
        "authority_scope":"observed data only; original Host/Store/provider-generation/job/source closure is required externally"
    })
}

#[test]
fn saved_hybrid_technical_readback_uses_the_original_closed_report_and_rejects_changed_bytes() {
    let fixture = Fixture::hybrid();
    let output = &fixture.coordinator.client.connection().output_root;
    let report_name = "original.mp4.color-observation.json";
    let report_path = output.join(report_name);
    let report = synthetic_decode_report(&fixture);
    let bytes = serde_json::to_vec(&report).unwrap();
    let sha256 = hex::encode(Sha256::digest(&bytes));
    fs::write(&report_path, &bytes).unwrap();
    let receipt = fixture.seed(|_, result| {
        let data = &mut result["result"]["data"];
        data["native_input_sources"] = report["native_input_sources"].clone();
        data["color_observation"] = json!({
            "root": "output", "path": report_name, "sha256": sha256, "bytes": bytes.len()
        });
    });
    let receipts = fixture
        .service
        .production_receipts(fixture.project.id, 256)
        .unwrap();
    let review = fixture.recover(receipt.id).unwrap();
    let readback = serde_json::to_value(review.technical_readback()).unwrap();
    assert_eq!(
        readback["schema"],
        "motionwright.saved-master-technical-readback/2"
    );
    assert_eq!(readback["mux_receipt_id"], json!(receipt.id));
    assert_eq!(
        readback["artifact_sha256"],
        fixture.data["artifact"]["sha256"]
    );
    assert_eq!(
        readback["observation"],
        json!({
            "status":"observed","method":"mlt-h264-aac-master-rec709-v1","method_version":1,
            "observation_sha256":sha256,
            "video":{"width":1920,"height":1080,"fps_num":30,"fps_den":1,
                "first_frame":0,"end_frame_exclusive":180,"exact_clock":true},
            "audio":{"sample_rate":48000,"channels":2,"start_sample":0,
                "presented_samples":287_999,"authored_samples":288_000},
            "encoding":{"video_codec":"h264","pixel_format":"yuv420p",
                "color":{"matrix":1,"range":1,"primaries":1,"transfer":1},
                "decoded_all_pixels_opaque":true,"audio_codec":"aac","channel_layout":"stereo"}
        })
    );

    // A same-length byte change must invalidate the readback without consuming
    // or disqualifying the separately authenticated original review selection.
    let mut changed = report;
    changed["audio_stream"]["duration_ts"] = json!(288_000);
    let changed = serde_json::to_vec(&changed).unwrap();
    assert_eq!(bytes.len(), changed.len());
    fs::write(&report_path, changed).unwrap();
    let reopened = fixture.recover(receipt.id).unwrap();
    assert_eq!(
        serde_json::to_value(reopened.technical_readback()).unwrap()["observation"],
        json!({"status":"unknown"})
    );
    assert!(matches!(
        reopened.saved_hybrid_timing(),
        Some(SavedHybridTiming::Unavailable)
    ));
    assert_eq!(
        fixture
            .service
            .production_receipts(fixture.project.id, 256)
            .unwrap(),
        receipts
    );
    assert_eq!(
        fixture
            .coordinator
            .client
            .execute_calls
            .load(Ordering::SeqCst),
        0
    );
}

#[test]
fn saved_ordinary_master_reopens_with_its_authenticated_decode() {
    let fixture = Fixture::configured_kind(false, false, None, Some((1280, 720)));
    let output = &fixture.coordinator.client.connection().output_root;
    let report_name = "original.mp4.color-observation.json";
    let report_path = output.join(report_name);
    let report = synthetic_decode_report(&fixture);
    let bytes = serde_json::to_vec(&report).unwrap();
    let sha256 = hex::encode(Sha256::digest(&bytes));
    fs::write(&report_path, &bytes).unwrap();
    let receipt = fixture.seed(|_, result| {
        result["broker_request_id"] = json!("a".repeat(32));
        let data = &mut result["result"]["data"];
        data["native_input_sources"] = report["native_input_sources"].clone();
        data["color_observation"] = json!({
            "root": "output", "path": report_name, "sha256": sha256, "bytes": bytes.len()
        });
    });
    let before = fixture
        .service
        .production_receipts(fixture.project.id, 256)
        .unwrap();
    let connection = fixture.coordinator.client.connection().clone();
    let Fixture {
        root,
        service,
        coordinator,
        project,
        bytes: master_bytes,
        ..
    } = fixture;
    drop(coordinator);
    drop(service);
    let service = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
    let coordinator = ProductionCoordinator::new(service.clone(), connection).unwrap();
    let master_sha = hex::encode(Sha256::digest(&master_bytes));
    let graph_target = |revision, receipt_id, digest: &str| {
        coordinator.saved_master_graph_target(
            &project,
            project.deliverables[0].id,
            revision,
            receipt_id,
            digest,
        )
    };
    let qualified = graph_target(project.revision, receipt.id, &master_sha).unwrap();
    assert_eq!(qualified.receipt_id, receipt.id);
    assert_eq!(qualified.source_revision, project.revision);
    assert_eq!(qualified.sha256.as_str(), master_sha);
    let captured = observe_saved_master_origin(&service, &project, receipt.id).unwrap();
    let candidate = SavedMasterReceiptContext::from_receipt(&receipt)
        .unwrap()
        .unwrap();
    assert_eq!(captured["stable_id"], json!(receipt.id));
    assert_eq!(captured["source_revision"], project.revision.to_string());
    assert_eq!(captured["artifact_sha256"], master_sha);
    assert_eq!(captured["mux_request_id"], "a".repeat(32));
    let digest = semwright_project_graph::composition::canonical_digest;
    assert_eq!(
        captured["mux_args_sha256"],
        json!(digest(&candidate.args).unwrap())
    );
    assert_eq!(
        captured["mux_result_sha256"],
        json!(digest(&receipt.payload["result"]["data"]).unwrap())
    );
    let encoded = captured.to_string();
    assert!(!encoded.contains("original.mp4") && !encoded.contains("output_path"));
    assert!(observe_saved_master_origin(&service, &project, Uuid::new_v4()).is_err());
    assert!(graph_target(project.revision, receipt.id, &"f".repeat(64)).is_err());
    assert!(graph_target(project.revision, Uuid::new_v4(), &master_sha).is_err());
    assert!(graph_target(project.revision + 1, receipt.id, &master_sha).is_err());
    let recover = || {
        coordinator.recover_saved_master_review(
            project.id,
            &project.stamp(),
            receipt.id,
            project.deliverables[0].id,
            &master_sha,
        )
    };
    let review = recover().unwrap();
    let technical = serde_json::to_value(review.technical_readback()).unwrap();
    assert_eq!(technical["mux_receipt_id"], json!(receipt.id));
    assert_eq!(technical["observation"]["status"], "observed");
    assert_eq!(technical["observation"]["observation_sha256"], sha256);
    assert_eq!(technical["observation"]["video"]["width"], 1280);
    assert_eq!(technical["observation"]["video"]["height"], 720);
    assert_eq!(technical["observation"]["video"]["end_frame_exclusive"], 60);
    assert_eq!(
        technical["observation"]["audio"]["authored_samples"],
        96_000
    );
    assert_eq!(
        technical["observation"]["audio"]["presented_samples"],
        95_999
    );
    assert!(review.saved_hybrid_timing().is_none());

    let mut tampered = bytes;
    let last = tampered.last_mut().unwrap();
    *last = b' ';
    fs::write(report_path, tampered).unwrap();
    let reopened = recover().unwrap();
    assert_eq!(
        serde_json::to_value(reopened.technical_readback()).unwrap()["observation"],
        json!({"status":"unknown"})
    );
    assert!(reopened.saved_hybrid_timing().is_none());
    assert_eq!(
        service.production_receipts(project.id, 256).unwrap(),
        before
    );
    assert_eq!(coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn saved_ordinary_delivery_requires_exact_mp4_presentation_when_reported() {
    for presented_samples in [95_999, 96_000] {
        let fixture = Fixture::new();
        let root = &fixture.coordinator.client.connection().output_root;
        let report_name = "original.mp4.color-observation.json";
        let mut report = synthetic_decode_report(&fixture);
        report["audio_stream"]["duration_ts"] = json!(presented_samples);
        let bytes = serde_json::to_vec(&report).unwrap();
        fs::write(root.join(report_name), &bytes).unwrap();
        let receipt = fixture.seed(|_, result| {
            let data = &mut result["result"]["data"];
            data["native_input_sources"] = report["native_input_sources"].clone();
            data["color_observation"] = json!({
                "root": "output", "path": report_name,
                "sha256": hex::encode(Sha256::digest(&bytes)), "bytes": bytes.len()
            });
        });

        let before = fixture
            .service
            .production_receipts(fixture.project.id, 256)
            .unwrap();
        assert!(fixture.recover(receipt.id).is_ok());
        let delivery = fixture.qualify(receipt.id);
        if presented_samples == 96_000 {
            assert!(delivery.is_ok());
        } else {
            assert!(
                delivery
                    .err()
                    .unwrap()
                    .to_string()
                    .contains("MP4 stream presentation")
            );
        }
        assert_eq!(
            fixture
                .service
                .production_receipts(fixture.project.id, 256)
                .unwrap(),
            before
        );
        assert_eq!(
            fixture
                .coordinator
                .client
                .execute_calls
                .load(Ordering::SeqCst),
            0
        );
    }
}

#[test]
fn saved_hybrid_master_requires_its_retained_clock_report_only_for_delivery() {
    let fixture = Fixture::hybrid();
    let output = &fixture.coordinator.client.connection().output_root;
    let report_path = "original.mp4.color-observation.json";
    let report = br#"{"exact_clock":true}"#;
    fs::write(output.join(report_path), report).unwrap();
    let selected = fixture.seed(|_, result| {
        result["result"]["data"]["color_observation"] = json!({
            "root": "output", "path": report_path,
            "sha256": hex::encode(Sha256::digest(report)), "bytes": report.len(),
        });
    });
    let before = fixture
        .service
        .production_receipts(fixture.project.id, 256)
        .unwrap();

    let review = fixture.recover(selected.id).unwrap();
    assert!(matches!(
        review.saved_hybrid_timing(),
        Some(SavedHybridTiming::Unavailable)
    ));
    assert_eq!(
        serde_json::to_value(review.saved_hybrid_timing()).unwrap(),
        json!({"status":"unavailable"})
    );
    let technical = serde_json::to_value(review.technical_readback()).unwrap();
    assert_eq!(
        technical,
        json!({
            "schema":"motionwright.saved-master-technical-readback/2",
            "project_id":fixture.project.id,
            "generation":fixture.project.generation,
            "revision":fixture.project.revision,
            "deliverable_id":fixture.project.deliverables[0].id,
            "mux_receipt_id":selected.id,
            "artifact_sha256":hex::encode(Sha256::digest(&fixture.bytes)),
            "artifact_bytes":fixture.bytes.len(),
            "observation":{"status":"unknown"}
        })
    );
    let error = fixture.qualify(selected.id).err().unwrap();
    assert!(
        error
            .to_string()
            .contains("pinned canonical observation parser")
    );
    assert_eq!(
        fixture
            .service
            .production_receipts(fixture.project.id, 256)
            .unwrap(),
        before
    );
    assert_eq!(
        fixture
            .coordinator
            .client
            .execute_calls
            .load(Ordering::SeqCst),
        0
    );
}

#[test]
fn saved_hybrid_master_checks_actual_file_sizes_and_preserves_read_only_review() {
    let f = Fixture::hybrid();
    let selected = f.seed(|_, _| {});
    let before = f.service.production_receipts(f.project.id, 256).unwrap();
    let root = &f.coordinator.client.connection().output_root;
    let audio = root.join("original.wav");
    let bytes = fs::metadata(&audio).unwrap().len();
    let sha = f.context.args["audio_sha256"].as_str().unwrap();
    let bounded =
        super::super::mlt_multisegment_av::open_verified_mux_wav_with_limit(&audio, sha, bytes - 1);
    assert!(bounded.err().unwrap().to_string().contains("file budget"));
    assert!(
        super::super::mlt_multisegment_av::open_verified_mux_wav_with_limit(&audio, sha, bytes,)
            .is_ok()
    );
    let mut changed = fs::read(&audio).unwrap();
    changed[44] ^= 1;
    fs::write(&audio, changed).unwrap();
    assert!(
        f.recover(selected.id)
            .unwrap()
            .saved_hybrid_timing()
            .is_none()
    );
    assert!(f.qualify(selected.id).is_err());
    fs::OpenOptions::new()
        .write(true)
        .open(root.join("original.mp4"))
        .unwrap()
        .set_len(32 * 1024 * 1024 + 1)
        .unwrap();
    assert!(f.recover(selected.id).is_err());
    assert_eq!(
        f.service.production_receipts(f.project.id, 256).unwrap(),
        before
    );
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

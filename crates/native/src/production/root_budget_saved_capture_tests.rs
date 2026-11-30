// Synthetic CLI and file bytes with real SQLite. These test cold recovery,
// integrity and accounting only; they are not physical Native render evidence.

fn saved_capture_connection(temp: &tempfile::TempDir, resource: String) -> ProductionConnection {
    let mut connection = fake_render_connection(temp, resource);
    let directory = connection.output_root.join("render-native-1");
    fs::create_dir_all(directory.join("frames")).unwrap();
    let mut frames = Vec::new();
    for index in 0..60_u64 {
        let bytes = format!("synthetic original frame {index:06}").into_bytes();
        let file = format!("frames/{index:06}.png");
        fs::write(directory.join(&file), &bytes).unwrap();
        frames.push(json!({"index":index,"file":file,"bytes":bytes.len(),
            "sha256":hex::encode(Sha256::digest(&bytes))}));
    }
    let manifest =
        json!({"plan":{"first_frame":0,"end_frame_exclusive":60,"frame_count":60},"frames":frames});
    let manifest_path = directory.join("artifact-manifest.json");
    fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
    let digest = sha256_file(&manifest_path).unwrap();
    let script = fs::read_to_string(&connection.executable).unwrap();
    // The runtime labels every Driver registration as third-party metadata.
    let driver_metadata = r#""untrusted_metadata":false"#;
    assert_eq!(script.matches(driver_metadata).count(), 1);
    let script = script
        .replace(driver_metadata, r#""untrusted_metadata":true"#)
        .replace(&format!("\"manifest_sha256\":\"{}\"","b".repeat(64)),
            &format!("\"manifest\":\"render-native-1/artifact-manifest.json\",\"manifest_sha256\":\"{digest}\""))
        .replace("case \"$command\" in\n",
            "case \"$command\" in\n  driver.mlt-video.frames.encode)\n    printf '{not-json'; exit 0\n    ;;\n");
    fs::write(&connection.executable, script).unwrap();
    connection.executable_sha256 = sha256_file(&connection.executable).unwrap();
    connection
}

#[tokio::test]
async fn saved_capture_rejects_foreign_generations_during_render_and_recovery() {
    for command in [
        "driver.motion-canvas.render.status",
        "driver.motion-canvas.render.result",
        "driver.motion-canvas.composition.verify",
    ] {
        let (service, initial, temp) = fixture_service();
        let project = motion_canvas_fixture(&service, initial);
        let mut connection = saved_capture_connection(&temp, project.resource_key());
        let script = fs::read_to_string(&connection.executable).unwrap();
        let marker = r#""provider_generation":2"#;
        assert_eq!(script.matches(marker).count(), 1);
        let foreign = script.replace(marker, r#""provider_generation":3"#);
        fs::write(
            &connection.executable,
            format!(
                "#!/bin/sh\nif [ \"$7\" = '{command}' ]; then\n{foreign}\nexit $?\nfi\n{script}"
            ),
        )
        .unwrap();
        connection.executable_sha256 = sha256_file(&connection.executable).unwrap();

        let owner = ProductionCoordinator::new(service.clone(), connection.clone()).unwrap();
        let profile = project.deliverables[0].id;
        let result = owner
            .render_motion_canvas_segments(
                project.id,
                &project.stamp(),
                "foreign-generation",
                profile,
                &original_options(&project),
            )
            .await;
        let error = result.expect_err(command);
        assert!(!error.outcome_known, "{command}");
        assert_eq!(error.code, ErrorCode::StaleReference, "{command}");
        let receipts = service.production_receipts(project.id, 20).unwrap();
        assert_eq!(
            receipts
                .iter()
                .filter(|row| row.command == "driver.motion-canvas.render.start"
                    && row.stage == "dispatching")
                .count(),
            1
        );

        let observation = receipts.iter().find(|row| row.command == command).unwrap();
        assert_eq!(observation.stage, "outcome_unknown");
        assert_eq!(
            observation
                .payload
                .pointer("/result/execution/provenance/provider_generation")
                .and_then(Value::as_u64),
            Some(3)
        );

        drop(owner);
        drop(service);
        let store = StudioService::open(temp.path().join("motionwright.sqlite3")).unwrap();
        let reader = ProductionCoordinator::new(store, connection).unwrap();
        assert!(
            reader
                .saved_motion_capture_inventory(project.id, &project.stamp(), profile)
                .unwrap()
                .capture
                .is_none()
        );
        assert_eq!(reader.client.execute_calls.load(Ordering::SeqCst), 0);
    }
}

#[tokio::test]
async fn cue_render_start_retains_unknown_and_blocks_historical_recovery() {
    check_cue_render_generation(false).await;
    check_cue_render_generation(true).await;
}

fn saved_cue_project(
    service: &StudioService,
    initial: motionwright_domain::Project,
) -> (motionwright_domain::Project, Uuid) {
    use motionwright_domain::{
        AudioCue, CueEvidence, DeliveryRecipe, MotionCanvasAudioCuePolicy, RationalTime,
    };

    let project = motion_canvas_fixture(service, initial);
    let cue_id = Uuid::now_v7();
    let profile = project.deliverables[0].id;
    let project = service
        .apply(
            project.id,
            &project.stamp(),
            "cue-fixture-anchor",
            &Change::UpsertAudioCue {
                cue: AudioCue {
                    id: cue_id,
                    label: "Synthetic cue".into(),
                    at: RationalTime::new(1, 10).unwrap(),
                    source_segment_id: None,
                    evidence: CueEvidence::Manual,
                },
            },
        )
        .unwrap()
        .project;
    let project = service
        .apply(
            project.id,
            &project.stamp(),
            "cue-fixture-profile",
            &Change::SetDeliveryRecipe {
                deliverable_profile_id: profile,
                recipe: Some(DeliveryRecipe {
                    motion_canvas_audio_cues: Some(
                        MotionCanvasAudioCuePolicy::PreserveAuthoredTime,
                    ),
                    ..Default::default()
                }),
            },
        )
        .unwrap()
        .project;
    (project, cue_id)
}

fn bind_saved_cue_plan(
    script: &str,
    segment: &crate::film::MotionCanvasSegment,
) -> (String, String) {
    let film = &segment.film;
    let digest = segment.film_sha256().unwrap();
    let body = json!({
        "profile":{"id":"semwright-motion-authoring","version":film.version},
        "intent":film,"intent_digest":digest
    });
    let plan = semwright_semantic_composition::canonical_digest(&body)
        .unwrap()
        .as_str()
        .to_owned();
    let planned = json!({"plan_ref":plan,"repair":false,"resulting_fingerprint":"aa".repeat(32),
                     "plan":{"digest":plan,"body":body}});
    let applied = json!({"applied":true,"execution_status":"completed","plan_ref":plan,
                     "intent_digest":digest,"fingerprint":"aa".repeat(32)});

    let script = script
    .replace(
        r#"{"plan_ref":"plan-native-1","repair":false}"#,
        &planned.to_string(),
    )
    .replace(
        r#"{"applied":true,"execution_status":"completed","fingerprint":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}"#,
        &applied.to_string(),
    );
    (script, plan)
}

async fn check_cue_render_generation(historically_completed: bool) {
    let (service, initial, temp) = fixture_service();
    let (project, _) = saved_cue_project(&service, initial);
    let profile = project.deliverables[0].id;
    let options = original_options(&project);
    let segments = plan_motion_canvas_segments(&project, profile, &options).unwrap();
    let film = &segments[0].film;
    let mut connection = saved_capture_connection(&temp, project.resource_key());
    let script = fs::read_to_string(&connection.executable).unwrap();
    let (script, plan) = bind_saved_cue_plan(&script, &segments[0]);
    let marker = r#""provider_generation":2"#;
    assert_eq!(script.matches(marker).count(), 1);
    let foreign = script.replace(marker, r#""provider_generation":3"#);
    let predicate = if historically_completed {
        "case \"$7\" in *.render.start|*.render.result|*.composition.verify) true;; *) false;; esac"
    } else {
        "[ \"$7\" = 'driver.motion-canvas.render.start' ]"
    };

    fs::write(
        &connection.executable,
        format!("#!/bin/sh\nif {predicate}; then\n{foreign}\nexit $?\nfi\n{script}"),
    )
    .unwrap();
    connection.executable_sha256 = sha256_file(&connection.executable).unwrap();
    let owner = ProductionCoordinator::new(service.clone(), connection.clone()).unwrap();

    let stamp = project.stamp();
    if historically_completed {
        // This is the old coordinator's receipt sequence before the start
        // needed the applied generation, including the completed verification.
        let scoped = owner
            .with_motion_scene_boundary_scope(&project, profile, &options, &segments[0].scene_ids)
            .unwrap();
        let base = saved_motion::SavedMotionBase::for_full(
            &scoped,
            &project,
            "cue-generation",
            profile,
            &options,
            &segments,
        )
        .unwrap()
        .unwrap();
        for (suffix, command, mutation, args) in [
            (
                "plan",
                "driver.motion-canvas.composition.plan",
                false,
                json!({
                    "film":film,"budget":{"max_iterations":8,"max_operations":MOTION_PLAN_MAX_OPERATIONS,
                        "max_findings":1024,"max_observations":128,"max_elapsed_ms":120000}
                }),
            ),
            (
                "apply",
                "driver.motion-canvas.composition.apply",
                true,
                json!({"plan_ref":plan,"dry_run":false}),
            ),
            (
                "render-start",
                "driver.motion-canvas.render.start",
                true,
                original_render_request(),
            ),
            (
                "render-result",
                "driver.motion-canvas.render.result",
                false,
                json!({"job_ref":"job-native-1"}),
            ),
            (
                "verify",
                "driver.motion-canvas.composition.verify",
                false,
                json!({"plan_ref":plan,"job_ref":"job-native-1"}),
            ),
        ] {
            let context = match suffix {
                "render-result" | "verify" => Some(ReceiptDispatchContext::MotionObservation {
                    generation: 3,
                    saved: (suffix == "verify")
                        .then(|| saved_motion::SavedMotionReceiptContext::new(&base, 0)),
                }),
                _ => None,
            };
            scoped
                .execute_with_receipt_origin_context(
                    project.id,
                    &stamp,
                    &format!("cue-generation:motion:0:{suffix}"),
                    (command, mutation),
                    args,
                    context,
                )
                .await
                .unwrap();
        }
    } else {
        let error = owner
            .render_motion_canvas_segments(
                project.id,
                &project.stamp(),
                "cue-generation",
                profile,
                &options,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::StaleReference);
        assert!(!error.outcome_known);
        let rows = service.production_receipts(project.id, 32).unwrap();
        let start = rows
            .iter()
            .find(|row| row.stage == "outcome_unknown")
            .unwrap();
        assert_eq!(start.command, "driver.motion-canvas.render.start");
        assert_eq!(
            motion_render_generation(start.payload.get("result")).unwrap(),
            3
        );
        assert!(rows.iter().all(|row| !matches!(
            row.command.as_str(),
            "driver.motion-canvas.render.status"
                | "driver.motion-canvas.render.result"
                | "driver.motion-canvas.composition.verify"
        )));
    }
    drop(owner);
    drop(service);
    let store = StudioService::open(temp.path().join("motionwright.sqlite3")).unwrap();
    let reader = ProductionCoordinator::new(store, connection).unwrap();
    let inventory = reader.saved_motion_capture_inventory(project.id, &stamp, profile);
    if historically_completed {
        let rejected = inventory.expect_err("legacy completion must not conceal the foreign start");
        assert_eq!(rejected.code, ErrorCode::StaleReference);
        assert!(!rejected.outcome_known);
        let progress = rejected
            .progress
            .expect("original start must remain unconfirmed");
        assert_eq!(progress.completed_steps, 1);
        assert_eq!(progress.failed_step, "driver.motion-canvas.render.start");
    } else {
        assert!(inventory.unwrap().capture.is_none());
        let blocked = reader
            .require_no_unresolved_scene_requests(
                project.id,
                "cue-generation",
                SceneRequestFamily::Motion,
            )
            .unwrap_err();
        assert_eq!(blocked.code, ErrorCode::Conflict);
        assert!(!blocked.outcome_known);
    }
    assert_eq!(reader.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn saved_capture_reopens_observed_point_cue_without_redispatch() {
    use motionwright_domain::RationalTime;

    let (service, initial, temp) = fixture_service();
    let (project, cue_id) = saved_cue_project(&service, initial);
    let profile = project.deliverables[0].id;
    let stamp = project.stamp();
    let options = original_options(&project);
    let segments = plan_motion_canvas_segments(&project, profile, &options).unwrap();
    let segment = &segments[0];
    let mut connection = saved_capture_connection(&temp, project.resource_key());
    let script = fs::read_to_string(&connection.executable).unwrap();
    let (script, plan) = bind_saved_cue_plan(&script, segment);
    let manifest = connection
        .output_root
        .join("render-native-1/artifact-manifest.json");
    let artifact_digest = sha256_file(&manifest).unwrap();
    let observation_digest = "c3".repeat(32);
    let base = json!([{
        "key":{"provider":"driver:motion-canvas","resource":"project"},
        "document_id":"synthetic-native-project","provider_session":"synthetic-unit-session",
        "generation":project.generation,
        "revision":{"kind":"fingerprint","value":"aa".repeat(32)},
        "concurrency":"best_effort_revalidate"
    }]);
    let observation = json!({
        "id":format!("render-{}", &observation_digest[..16]), "base":base,
        "source":"renderer_state", "method":"motion-canvas-3.17.2-native-frame-probe-v1",
        "method_version":1, "artifact":artifact_digest, "exhaustive":true,
        "scope":[{"resource":base[0]["key"],"logical_id":segment.film.id,"property":"native-frame-state"}]
    });
    let rules = ["native-frame-coverage", "resolved-cues"];
    let validation = json!({
        "plan_digest":plan,"base":base,"required_rules":rules,
        "checks":rules.map(|rule| json!({
            "rule":rule,"version":1,"verdict":"PASS","evidence_class":"DETERMINISTIC",
            "evidence":[observation],"reason":null
        }))
    });
    let event = json!({"cue_id":crate::film::native_audio_cue_id(cue_id),"frame":2});
    let verification = json!({
        "measurement":{
            "version":1,"intent_digest":segment.film_sha256().unwrap(),
            "coverage":{"first_frame":0,"end_frame_exclusive":segment.frame_count,
                "observed_frames":segment.frame_count,"exhaustive":true,"fps":options.frame_rate,
                "method":"motion-canvas-3.17.2-native-frame-probe-v1",
                "observation_digest":observation_digest,"render_input_digest":"d4".repeat(32),
                "font_resources_digest":"e5".repeat(32),"artifact_digest":artifact_digest},
            "metrics":[],"findings":[],"validation":validation,"point_cue_events":[event]
        },
        "report":{"execution_status":"completed","support_level":"native","validation":validation,
            "effects_observed":[],"effects_unobservable":[]}
    });
    let stub = r#"data='{"report":{"execution_status":"completed","support_level":"native"},"measurement":{"findings":[],"validation":{"checks":[{"id":"native-frame-evidence","verdict":"PASS"}]}}}'"#;
    assert_eq!(script.matches(stub).count(), 1);
    assert!(!verification.to_string().contains('\''));
    fs::write(
        &connection.executable,
        script.replace(stub, &format!("data='{verification}'")),
    )
    .unwrap();
    connection.executable_sha256 = sha256_file(&connection.executable).unwrap();
    let owner = ProductionCoordinator::new(service.clone(), connection.clone()).unwrap();
    let evidence = owner
        .render_motion_canvas_segments(project.id, &stamp, "saved-cue", profile, &options)
        .await
        .unwrap();
    let coverage = evidence.segments[0]
        .audio_cue_frame_coverage
        .as_ref()
        .unwrap();
    assert_eq!(
        coverage.frames,
        vec![MotionCanvasCoveredAudioCueFrame { cue_id, frame: 3 }]
    );
    assert_eq!(
        coverage.point_cue_observations,
        Some(vec![MotionCanvasObservedAudioCue {
            cue_id,
            frame: 2,
            expected_at: RationalTime::new(1, 10).unwrap(),
            observed_at: RationalTime::new(1, 15).unwrap(),
            error: RationalTime::new(-1, 30).unwrap(),
        }])
    );
    let watermark = service.production_receipt_watermark(project.id).unwrap();
    drop(owner);
    drop(service);
    let store = StudioService::open(temp.path().join("motionwright.sqlite3")).unwrap();
    let receipt = store
        .latest_production_receipt(project.id, "saved-cue:motion:0:verify")
        .unwrap()
        .unwrap();
    assert_eq!(
        receipt
            .payload
            .pointer("/result/data/measurement/point_cue_events"),
        Some(&json!([event]))
    );
    let reader = ProductionCoordinator::new(store.clone(), connection).unwrap();
    let hint = reader
        .saved_motion_capture_inventory(project.id, &stamp, profile)
        .unwrap()
        .capture
        .unwrap();
    assert_eq!(hint.receipt_id, receipt.id);
    let original = reader
        .recover_saved_motion_capture(project.id, &stamp, profile, hint.receipt_id)
        .unwrap();
    assert_eq!(json!(original.evidence()), json!(evidence));
    assert_eq!(original.capture_sha256(), hint.capture_sha256);
    assert_eq!(reader.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        store.production_receipt_watermark(project.id).unwrap(),
        watermark
    );
}

async fn completed_saved_capture_fixture() -> (
    StudioService,
    motionwright_domain::Project,
    tempfile::TempDir,
    ProductionConnection,
    MotionCanvasRenderEvidence,
    RootOperationBudget,
) {
    let (service, initial, temp) = fixture_service();
    let project = motion_canvas_fixture(&service, initial);
    let options = original_options(&project);
    let connection = saved_capture_connection(&temp, project.resource_key());
    let owner = ProductionCoordinator::new(service.clone(), connection.clone()).unwrap();
    let evidence = owner
        .render_motion_canvas_segments(
            project.id,
            &project.stamp(),
            "saved-full",
            project.deliverables[0].id,
            &options,
        )
        .await
        .unwrap();
    let root_id = owner
        .retained_motion_continuation(
            &project,
            project.deliverables[0].id,
            Some(&options),
            &evidence,
        )
        .unwrap()
        .root_id;
    let root = service.root_operation_budget(project.id, root_id).unwrap();
    assert_eq!(root.spent.render_frames, 60);
    (service, project, temp, connection, evidence, root)
}

#[tokio::test]
async fn saved_capture_reopens_closed_store_without_redispatch_or_new_budget() {
    let (service, project, temp, connection, evidence, original_root) =
        completed_saved_capture_fixture().await;
    let watermark = service.production_receipt_watermark(project.id).unwrap();
    let profile = project.deliverables[0].id;
    drop(service); // All original Coordinators and Store Arcs are now dropped.
    let reopened = StudioService::open(temp.path().join("motionwright.sqlite3")).unwrap();
    let custody = ProductionReceiptCustody::default();
    let reader =
        ProductionCoordinator::with_receipt_custody(reopened.clone(), connection.clone(), &custody)
            .unwrap();
    assert!(
        reader
            .retained_motion_continuation(&project, profile, None, &evidence)
            .is_err()
    );
    let hint = reader
        .saved_motion_capture_inventory(project.id, &project.stamp(), profile)
        .unwrap()
        .capture
        .unwrap();
    assert_eq!(hint.segment_count, 1);
    assert_eq!(hint.frame_count, 60);
    let retained = reopened
        .latest_production_receipt(project.id, "saved-full:motion:0:verify")
        .unwrap()
        .unwrap();
    assert_eq!(retained.id, hint.receipt_id);
    assert_eq!(
        retained
            .payload
            .pointer("/result/execution/provenance/untrusted_metadata"),
        Some(&json!(true))
    );
    assert_eq!(
        retained.payload.pointer("/result/provenance_checked"),
        Some(&json!(true))
    );
    let original = reader
        .recover_saved_motion_capture(project.id, &project.stamp(), profile, hint.receipt_id)
        .unwrap();
    assert_eq!(json!(original.evidence()), json!(evidence));
    assert_eq!(original.options(), &original_options(&project));
    assert_eq!(original.capture_sha256(), hint.capture_sha256);
    assert_eq!(reader.client.execute_calls.load(Ordering::SeqCst), 0);
    drop(original);
    drop(reader);
    let delivery =
        ProductionCoordinator::with_receipt_custody(reopened.clone(), connection.clone(), &custody)
            .unwrap();
    let continuation = delivery
        .retained_motion_continuation(&project, profile, None, &evidence)
        .unwrap();
    assert_eq!(continuation.root_id, original_root.root_id);
    assert_eq!(continuation.mlt_route, Some(MltBudgetRoute::Direct));
    // Reopening again neither writes nor spends, and a different unverified
    // coordinator still cannot adopt caller-supplied evidence on its own.
    delivery
        .recover_saved_motion_capture(project.id, &project.stamp(), profile, hint.receipt_id)
        .unwrap();
    let fresh = ProductionCoordinator::new(reopened.clone(), connection).unwrap();
    assert!(
        fresh
            .retained_motion_continuation(&project, profile, None, &evidence)
            .is_err()
    );
    assert_eq!(fresh.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(delivery.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        reopened
            .root_operation_budget(project.id, original_root.root_id)
            .unwrap(),
        original_root
    );
    assert_eq!(
        reopened.production_receipt_watermark(project.id).unwrap(),
        watermark
    );
    assert_eq!(reopened.project(project.id).unwrap(), project);
}

#[tokio::test]
async fn saved_capture_recovery_rejects_changed_files_owner_and_source() {
    let (service, project, temp, connection, _, root) = completed_saved_capture_fixture().await;
    let profile = project.deliverables[0].id;
    let reader = ProductionCoordinator::new(service.clone(), connection.clone()).unwrap();
    let hint = reader
        .saved_motion_capture_inventory(project.id, &project.stamp(), profile)
        .unwrap()
        .capture
        .unwrap();
    let watermark = service.production_receipt_watermark(project.id).unwrap();
    // The LAST frame must be read, not just the manifest or first preview.
    let frame = connection
        .output_root
        .join("render-native-1/frames/000059.png");
    let bytes = fs::read(&frame).unwrap();
    let mut changed = bytes.clone();
    changed[0] ^= 1;
    fs::write(&frame, &changed).unwrap();
    assert!(
        reader
            .recover_saved_motion_capture(project.id, &project.stamp(), profile, hint.receipt_id)
            .is_err()
    );
    assert!(reader.motion_budget_roots.lock().unwrap().is_empty());
    fs::write(&frame, &bytes).unwrap();
    let manifest = connection
        .output_root
        .join("render-native-1/artifact-manifest.json");
    let original_manifest = fs::read(&manifest).unwrap();
    fs::write(&manifest, b"{}").unwrap();
    assert!(
        reader
            .recover_saved_motion_capture(project.id, &project.stamp(), profile, hint.receipt_id)
            .is_err()
    );
    fs::write(&manifest, &original_manifest).unwrap();
    assert!(
        reader
            .recover_saved_motion_capture(project.id, &project.stamp(), profile, Uuid::new_v4())
            .is_err()
    );
    let mut foreign = connection;
    foreign.output_root = temp.path().join("another-owner-output");
    fs::create_dir(&foreign.output_root).unwrap();
    let other = ProductionCoordinator::new(service.clone(), foreign).unwrap();
    assert!(
        other
            .saved_motion_capture_inventory(project.id, &project.stamp(), profile)
            .is_err()
    );
    assert!(
        other
            .recover_saved_motion_capture(project.id, &project.stamp(), profile, hint.receipt_id)
            .is_err()
    );
    let changed = service
        .apply(
            project.id,
            &project.stamp(),
            "edit-after-saved-capture",
            &Change::SetSceneDuration {
                scene_id: project.scenes[0].id,
                duration: motionwright_domain::RationalTime::new(3, 1).unwrap(),
            },
        )
        .unwrap()
        .project;
    assert!(
        reader
            .recover_saved_motion_capture(project.id, &project.stamp(), profile, hint.receipt_id)
            .is_err()
    );
    assert!(
        reader
            .saved_motion_capture_inventory(project.id, &changed.stamp(), profile)
            .unwrap()
            .capture
            .is_none()
    );
    assert!(reader.motion_budget_roots.lock().unwrap().is_empty());
    assert_eq!(reader.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(other.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        service
            .root_operation_budget(project.id, root.root_id)
            .unwrap(),
        root
    );
    assert_eq!(
        service.production_receipt_watermark(project.id).unwrap(),
        watermark
    );
}

#[tokio::test]
async fn saved_capture_recovery_preserves_unknown_delivery_and_spent_capacity() {
    let (service, project, temp, connection, evidence, _) = completed_saved_capture_fixture().await;
    let profile = project.deliverables[0].id;
    let owner = ProductionCoordinator::new(service.clone(), connection.clone()).unwrap();
    let hint = owner
        .saved_motion_capture_inventory(project.id, &project.stamp(), profile)
        .unwrap()
        .capture
        .unwrap();
    owner
        .recover_saved_motion_capture(project.id, &project.stamp(), profile, hint.receipt_id)
        .unwrap();
    let audio_path = connection.output_root.join("synthetic-original.wav");
    fs::write(&audio_path, b"transport-only original audio").unwrap();
    let audio = MltAudioArtifact {
        relative_path: "synthetic-original.wav".into(),
        sha256: sha256_file(&audio_path).unwrap(),
        sample_rate: 48_000,
        channels: 2,
    };
    let error = owner
        .assemble_mlt_av_master(
            project.id,
            &project.stamp(),
            MltAvMasterRequest {
                request_id: "saved-capture-original-master",
                deliverable_id: profile,
                motion: &evidence,
                audio: &audio,
                sync: None,
            },
        )
        .await
        .unwrap_err();
    assert!(!error.outcome_known);
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 1);
    let root_id = owner
        .retained_motion_continuation(&project, profile, None, &evidence)
        .unwrap()
        .root_id;
    let spent = service.root_operation_budget(project.id, root_id).unwrap();
    assert_eq!(spent.spent.render_frames, 120);
    let watermark = service.production_receipt_watermark(project.id).unwrap();
    drop(owner);
    drop(service);
    let reopened = StudioService::open(temp.path().join("motionwright.sqlite3")).unwrap();
    let reader = ProductionCoordinator::new(reopened.clone(), connection).unwrap();
    let original = reader
        .recover_saved_motion_capture(project.id, &project.stamp(), profile, hint.receipt_id)
        .unwrap();
    assert_eq!(json!(original.evidence()), json!(evidence));
    assert!(
        reader
            .assemble_mlt_av_master(
                project.id,
                &project.stamp(),
                MltAvMasterRequest {
                    request_id: "renamed-after-restart",
                    deliverable_id: profile,
                    motion: original.evidence(),
                    audio: &audio,
                    sync: None,
                }
            )
            .await
            .is_err()
    );
    assert_eq!(reader.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        reopened.root_operation_budget(project.id, root_id).unwrap(),
        spent
    );
    assert_eq!(
        reopened.production_receipt_watermark(project.id).unwrap(),
        watermark
    );
    assert_eq!(
        reopened
            .latest_production_receipt(
                project.id,
                "saved-capture-original-master:mlt:frames-encode"
            )
            .unwrap()
            .unwrap()
            .stage,
        "outcome_unknown"
    );
}

#[tokio::test]
async fn saved_capture_legacy_full_receipts_are_not_backfilled() {
    let (service, initial, temp) = fixture_service();
    let project = motion_canvas_fixture(&service, initial);
    let profile = project.deliverables[0].id;
    let options = original_options(&project);
    let connection = saved_capture_connection(&temp, project.resource_key());
    let owner = ProductionCoordinator::new(service.clone(), connection.clone()).unwrap();
    let scoped = owner
        .with_motion_scene_boundary_scope(&project, profile, &options, &[project.scenes[0].id])
        .unwrap();
    let segments = plan_motion_canvas_segments(&project, profile, &options).unwrap();
    // Use the original producer without the new full-capture context. This
    // represents existing history; recovery must never add metadata to it.
    scoped
        .capture_motion_canvas_segment(
            project.id,
            &project.stamp(),
            "legacy-full:motion:0",
            0,
            &segments[0],
            motion_canvas_window::MotionCanvasCaptureSpec {
                end: segments[0].frame_count,
                scale: MotionCanvasWindowScale::Full,
                blend_admission: None,
            },
        )
        .await
        .unwrap();
    let watermark = service.production_receipt_watermark(project.id).unwrap();
    let selected = service
        .latest_production_receipt(project.id, "legacy-full:motion:0:verify")
        .unwrap()
        .unwrap();
    assert!(selected.payload.get("original_motion_reopen").is_none());
    drop(scoped);
    drop(owner);
    drop(service);
    let reopened = StudioService::open(temp.path().join("motionwright.sqlite3")).unwrap();
    let reader = ProductionCoordinator::new(reopened.clone(), connection).unwrap();
    assert!(
        reader
            .saved_motion_capture_inventory(project.id, &project.stamp(), profile)
            .unwrap()
            .capture
            .is_none()
    );
    assert!(
        reader
            .recover_saved_motion_capture(project.id, &project.stamp(), profile, selected.id)
            .is_err()
    );
    assert_eq!(reader.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        reopened.production_receipt_watermark(project.id).unwrap(),
        watermark
    );
    assert_eq!(
        reopened
            .latest_production_receipt(project.id, "legacy-full:motion:0:verify")
            .unwrap()
            .unwrap(),
        selected
    );
}

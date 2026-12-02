use motionwright_domain::{Change, Project};
use motionwright_service::{
    NativeProductionAdmissionScope, NativeProductionBlocker, OriginalMotionRenderScope,
    ProductionJobState, ProductionReceiptInput, RootBudgetUnits, RootDispatchBudgetInput,
    RootOperationBudgetInput, StudioService,
};
use rusqlite::params;
use serde_json::json;
use uuid::Uuid;

#[path = "support/legacy_v5_fixture.rs"]
mod legacy_v5_fixture;

fn add_observation(
    service: &StudioService,
    project: &Project,
    request_id: &str,
    command: &str,
    state: &str,
) {
    let payload = json!({
        "job_ref": "mc:durable-original",
        "result": {
            "data": {"job_ref": "mc:durable-original", "state": state},
            "execution": {"provenance": {"provider_generation": 13}}
        }
    });
    for (stage, data) in [
        ("dispatching", json!({"job_ref": "mc:durable-original"})),
        ("completed", payload),
    ] {
        service
            .append_production_receipt(ProductionReceiptInput {
                project_id: project.id,
                generation: project.generation,
                revision: project.revision,
                request_id: request_id.into(),
                request_sha256: "c1".repeat(32),
                command: command.into(),
                stage: stage.into(),
                payload: data,
            })
            .unwrap();
    }
}

#[test]
fn original_job_survives_status_history_beyond_recent_256_rows_after_reopen() {
    let directory = tempfile::tempdir().unwrap();
    let database = directory.path().join("job-history.sqlite3");
    let service = StudioService::open(&database).unwrap();
    let project = service.create_project("Long lived render history").unwrap();

    add_observation(
        &service,
        &project,
        "original-start",
        "driver.motion-canvas.render.start",
        "running",
    );
    // Exactly the shape persisted by the coordinator: each status command
    // claims one dispatch and appends the acknowledged read-only result.
    for index in 0..130 {
        add_observation(
            &service,
            &project,
            &format!("original-status-{index}"),
            "driver.motion-canvas.render.status",
            "rendering",
        );
    }
    add_observation(
        &service,
        &project,
        "original-result",
        "driver.motion-canvas.render.result",
        "succeeded",
    );

    let watermark = service.production_receipt_watermark(project.id).unwrap();
    assert_eq!(watermark.count, 264);
    let complete = service
        .production_jobs_snapshot(project.id, &watermark)
        .unwrap();
    assert_eq!(complete.len(), 1);
    assert_eq!(complete[0].state, ProductionJobState::Succeeded);
    assert_eq!(complete[0].root_request_id, "original-start");
    assert_eq!(complete[0].local_observations, 132);
    assert!(complete[0].result_available);

    // The UI must not silently project an incomplete suffix as authoritative
    // merely because the 256-row read discarded the acknowledged start.
    let visible = service.production_jobs(project.id, 16).unwrap();
    assert_eq!(
        visible, complete,
        "Studio must use the same original job identity as the complete Native SDK snapshot"
    );
    drop(service);

    let reopened = StudioService::open(&database).unwrap();
    assert_eq!(
        reopened.production_receipt_watermark(project.id).unwrap(),
        watermark
    );
    assert_eq!(
        reopened.production_jobs(project.id, 16).unwrap(),
        reopened
            .production_jobs_snapshot(project.id, &watermark)
            .unwrap()
    );
    assert_eq!(
        reopened.production_receipt_watermark(project.id).unwrap(),
        watermark
    );
}

#[test]
fn original_render_reopens_after_the_full_job_history_reaches_its_limit() {
    let directory = tempfile::tempdir().unwrap();
    let seed = directory.path().join("seed.sqlite3");
    let database = directory
        .path()
        .join("retained")
        .join("job-history.sqlite3");
    let service = StudioService::open(&seed).unwrap();
    let original = service
        .create_project("Render with retained job history")
        .unwrap();
    drop(service);

    // Populate the unadmitted legacy fixture, then use the normal Store
    // migration and writer for every current-revision receipt.
    legacy_v5_fixture::from_closed_seed(&seed, &database, |db| {
        let count = db.execute(
            "WITH RECURSIVE history(n) AS (
                 SELECT 1 UNION ALL SELECT n+1 FROM history WHERE n < 20001
             )
             INSERT INTO production_receipts(
                 receipt_id,project_id,generation,revision,request_id,request_sha256,
                 command,stage,payload_json,created_at
             )
             SELECT printf('00000000-0000-4000-8000-%012x', n),?1,?2,?3,
                    printf('old-observation-%d',n),?4,
                    'driver.motion-canvas.render.status','completed',?5,'2025-01-01T00:00:00Z'
             FROM history",
            params![
                original.id.to_string(),
                original.generation.to_string(),
                original.revision as i64,
                "c1".repeat(32),
                json!({"job_ref":"mc:durable-original","result":{"data":{"job_ref":"mc:durable-original","state":"failed"}}}).to_string(),
            ],
        ).unwrap();
        assert_eq!(count, 20_001);
    });

    let service = StudioService::open(&database).unwrap();
    let project = service
        .apply(
            original.id,
            &original.stamp(),
            "new-render-revision",
            &Change::RenameProject {
                title: "Current render".into(),
            },
        )
        .unwrap()
        .project;
    let profile = project.deliverables[0].id;
    let request_id = Uuid::new_v4();
    let start_request = format!("{request_id}:motion:0:render-start");
    let attempt = RootBudgetUnits {
        attempts: 1,
        ..RootBudgetUnits::default()
    };
    let root = service
        .create_root_operation_budget(RootOperationBudgetInput {
            project_id: project.id,
            generation: project.generation,
            revision: project.revision,
            operation_key: format!(
                "motion-canvas/{}/{}/{}/{}",
                project.id, project.generation, project.revision, profile
            ),
            limits: RootBudgetUnits {
                attempts: 3,
                ..attempt
            },
        })
        .unwrap();
    let record = |service: &StudioService, receipt: ProductionReceiptInput, payload| {
        service
            .admit_root_operation_dispatch(RootDispatchBudgetInput {
                root_id: root.root_id,
                receipt: receipt.clone(),
                units: attempt,
            })
            .unwrap();
        service
            .append_production_receipt(ProductionReceiptInput {
                stage: "completed".into(),
                payload,
                ..receipt
            })
            .unwrap();
    };
    let context = json!({"index":0,"source":{"segment_count":1}});
    let dispatch = ProductionReceiptInput {
        project_id: project.id,
        generation: project.generation,
        revision: project.revision,
        request_id: start_request.clone(),
        request_sha256: "c1".repeat(32),
        command: "driver.motion-canvas.render.start".into(),
        stage: "dispatching".into(),
        payload: json!({"mutation":true,"original_motion_reopen":context}),
    };
    record(
        &service,
        dispatch.clone(),
        json!({
            "full_motion_start":true, "job_ref":"mc:durable-original", "original_motion_reopen":context,
            "result":{
                "provenance_checked":true, "data":{"job_ref":"mc:durable-original","state":"queued"},
                "execution":{"provenance":{"provider_generation":13}}
            }
        }),
    );
    record(
        &service,
        ProductionReceiptInput {
            request_id: format!("{request_id}:motion:0:render-status:0"),
            command: "driver.motion-canvas.render.status".into(),
            payload: json!({"job_ref":"mc:durable-original","mutation":false}),
            ..dispatch.clone()
        },
        json!({
            "job_ref":"mc:durable-original",
            "result":{
                "provenance_checked":true, "data":{"job_ref":"mc:durable-original","state":"rendering"},
                "execution":{"provenance":{"provider_generation":13}}
            }
        }),
    );
    let watermark = service.production_receipt_watermark(project.id).unwrap();
    drop(service);

    let reopened = StudioService::open(&database).unwrap();
    let scope = OriginalMotionRenderScope {
        generation: project.generation,
        branch_id: project.active_branch,
        revision: project.revision,
        deliverable_id: profile,
        request_id,
    };
    let admission = NativeProductionAdmissionScope {
        project_id: project.id,
        generation: project.generation,
        branch_id: project.active_branch,
        revision: project.revision,
    };
    assert!(
        reopened
            .production_jobs_snapshot(project.id, &watermark)
            .unwrap_err()
            .to_string()
            .contains("bounded 20,000-receipt safety budget")
    );
    let jobs = reopened
        .production_jobs_for_motion_render(project.id, scope)
        .unwrap();
    let [job] = jobs.as_slice() else {
        panic!("expected the original current render");
    };
    assert_eq!(job.root_request_id, start_request);
    assert_eq!(job.state, ProductionJobState::Running);
    assert_eq!(job.source_profile_id, Some(profile));
    assert_eq!(
        reopened
            .native_production_admission(admission)
            .unwrap()
            .blocked,
        Some(NativeProductionBlocker {
            deliverable_id: Some(profile),
            original_motion_request_id: Some(request_id)
        })
    );
    assert_eq!(
        reopened.production_receipt_watermark(project.id).unwrap(),
        watermark
    );
    assert_eq!(reopened.project(project.id).unwrap(), project);

    // Another acknowledgement at this exact stamp makes the provider reference
    // ambiguous even if it is outside the requested render's request prefix.
    record(
        &reopened,
        ProductionReceiptInput {
            request_id: "other-start-with-same-job-ref".into(),
            payload: json!({"mutation":true}),
            ..dispatch
        },
        json!({
            "job_ref":"mc:durable-original",
            "result":{
                "data":{"job_ref":"mc:durable-original","state":"queued"},
                "execution":{"provenance":{"provider_generation":13}}
            }
        }),
    );
    assert!(
        reopened
            .production_jobs_for_motion_render(project.id, scope)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        reopened
            .native_production_admission(admission)
            .unwrap()
            .blocked,
        Some(NativeProductionBlocker {
            deliverable_id: Some(profile),
            original_motion_request_id: None
        })
    );
}

#[test]
fn job_window_preserves_limit_and_does_not_write_a_new_receipt() {
    let directory = tempfile::tempdir().unwrap();
    let service = StudioService::open(directory.path().join("job-limit.sqlite3")).unwrap();
    let project = service.create_project("Two native jobs").unwrap();
    for (reference, identity) in [("mc:first", "first"), ("mc:second", "second")] {
        for (stage, data) in [
            ("dispatching", json!({"job_ref": reference})),
            (
                "completed",
                json!({
                    "result": {
                        "data": {"job_ref": reference, "state": "queued"},
                        "execution": {"provenance": {"provider_generation": 3}}
                    }
                }),
            ),
        ] {
            service
                .append_production_receipt(ProductionReceiptInput {
                    project_id: project.id,
                    generation: project.generation,
                    revision: project.revision,
                    request_id: identity.into(),
                    request_sha256: "ab".repeat(32),
                    command: "driver.motion-canvas.render.start".into(),
                    stage: stage.into(),
                    payload: data,
                })
                .unwrap();
        }
    }
    let before = service.production_receipt_watermark(project.id).unwrap();
    assert_eq!(before.count, 4);
    let all = service
        .production_jobs_snapshot(project.id, &before)
        .unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(service.production_jobs(project.id, 1).unwrap(), all[..1]);
    assert_eq!(
        service.production_receipt_watermark(project.id).unwrap(),
        before
    );
}

#[test]
fn snapshot_rejects_changed_receipt_stream_instead_of_inventing_a_stable_window() {
    let directory = tempfile::tempdir().unwrap();
    let database = directory.path().join("job-receipt-race.sqlite3");
    let service = StudioService::open(&database).unwrap();
    let project = service
        .create_project("Receipt watermark conflict")
        .unwrap();

    add_observation(
        &service,
        &project,
        "original-start",
        "driver.motion-canvas.render.start",
        "running",
    );
    let before = service.production_receipt_watermark(project.id).unwrap();
    assert_eq!(before.count, 2);

    // Another persisted read-only observation advanced the stream after the
    // caller selected its watermark. An old snapshot cannot claim completeness.
    add_observation(
        &service,
        &project,
        "later-status",
        "driver.motion-canvas.render.status",
        "rendering",
    );
    let error = service
        .production_jobs_snapshot(project.id, &before)
        .unwrap_err();
    assert!(matches!(
        error,
        motionwright_storage::StorageError::ReceiptStreamChanged
    ));
    let current = service.production_receipt_watermark(project.id).unwrap();
    assert_eq!(current.count, 4);
    let jobs = service.production_jobs(project.id, 10).unwrap();
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].root_request_id, "original-start");
    assert_eq!(jobs[0].state, ProductionJobState::Running);
    assert_eq!(
        service.production_receipt_watermark(project.id).unwrap(),
        current
    );
}

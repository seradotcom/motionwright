//! Explicit reopening of a completed full capture from the original SQLite
//! history. This restores private accounting custody, never an effect grant.
//! No receipt, root, debit, UNKNOWN state or provider result is rewritten.
use super::*;
use motionwright_domain::Project;
use semwright_native_sdk::types::Execution;
use std::collections::BTreeMap;

pub(super) const RECEIPT_SOURCE: &str = "original_motion_reopen";
const ORIGINAL_SCHEMA: &str = "motionwright.original-motion-reopen/1";
const PARTITIONED_SCHEMA: &str = "motionwright.original-motion-reopen/2";
const BOUNDED_PLAN_SCHEMA: &str = "motionwright.original-motion-reopen/3";
const RETAINED_MEDIA_SCHEMA: &str = "motionwright.original-motion-reopen/4";
const SCHEMA: &str = "motionwright.original-motion-reopen/5";
const LEGACY_PLAN_MAX_ELAPSED_MS: u64 = 120_000;
const VERIFY: &str = "driver.motion-canvas.composition.verify";
const MAX_SEGMENTS: usize = 64;
const MAX_FRAMES: u64 = 36_000;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SavedMotionBase {
    schema: String,
    project_sha256: String,
    connection_identity: String,
    root_id: Uuid,
    deliverable_id: Uuid,
    request_id: String,
    options: FilmBuildOptions,
    segment_count: usize,
    total_frames: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SavedMotionReceiptContext {
    source: SavedMotionBase,
    index: usize,
}

fn project_digest(project: &Project) -> NativeResult<String> {
    request_digest("motionwright.original-motion.project", &json!(project))
}

fn saved_plan_budget(schema: &str) -> Value {
    let max_elapsed_ms = if matches!(schema, BOUNDED_PLAN_SCHEMA | RETAINED_MEDIA_SCHEMA | SCHEMA) {
        MOTION_PLAN_MAX_ELAPSED_MS
    } else {
        LEGACY_PLAN_MAX_ELAPSED_MS
    };
    motion_plan_budget(max_elapsed_ms)
}

fn saved_segment_planning(schema: &str) -> MotionSegmentPlanning {
    match schema {
        ORIGINAL_SCHEMA => MotionSegmentPlanning::OriginalRuns,
        RETAINED_MEDIA_SCHEMA => MotionSegmentPlanning::RetainLaterAssets,
        SCHEMA => MotionSegmentPlanning::ScopeCaptureLabels,
        _ => MotionSegmentPlanning::ObservationPartitions,
    }
}

fn operation_key(project: &Project, deliverable_id: Uuid) -> String {
    format!(
        "motion-canvas/{}/{}/{}/{}",
        project.id, project.generation, project.revision, deliverable_id
    )
}

fn require_current(
    coordinator: &ProductionCoordinator,
    project_id: Uuid,
    expected: &RevisionStamp,
) -> NativeResult<Project> {
    let project = coordinator
        .service
        .project(project_id)
        .map_err(storage_error)?;
    if project.resource_key() != expected.resource
        || project.generation != expected.generation
        || project.revision != expected.revision
        || coordinator.client.connection().resource != project.resource_key()
    {
        return Err(Error::new(
            ErrorCode::StaleReference,
            "Saved capture source or owner changed",
        ));
    }
    Ok(project)
}

impl SavedMotionBase {
    pub(super) fn for_full(
        coordinator: &ProductionCoordinator,
        project: &Project,
        request_id: &str,
        deliverable_id: Uuid,
        options: &FilmBuildOptions,
        segments: &[crate::film::MotionCanvasSegment],
    ) -> NativeResult<Option<std::sync::Arc<Self>>> {
        // The experimental hybrid and larger legacy captures keep their own
        // admission. This bounded reopen route cannot change their behavior.
        if coordinator.active_hybrid_budget.is_some()
            || segments.is_empty()
            || segments.len() > MAX_SEGMENTS
            || options.scene_intents.len() > 1024
            || options.font_family.len() > 256
            || options.mono_font_family.len() > 256
        {
            return Ok(None);
        }
        let total_frames = segments.iter().try_fold(0_u64, |total, segment| {
            total
                .checked_add(segment.frame_count)
                .ok_or_else(|| invalid("Saved capture frame overflow"))
        })?;
        if total_frames == 0 || total_frames > MAX_FRAMES {
            return Ok(None);
        }
        let root = coordinator
            .active_motion_budget
            .as_ref()
            .ok_or_else(|| invalid("Full capture has no original accounting root"))?;
        Ok(Some(std::sync::Arc::new(Self {
            schema: SCHEMA.into(),
            project_sha256: project_digest(project)?,
            connection_identity: coordinator.client.connection().identity()?,
            root_id: root.root_id,
            deliverable_id,
            request_id: request_id.into(),
            options: options.clone(),
            segment_count: segments.len(),
            total_frames,
        })))
    }

    pub(super) fn preparation_anchor(
        &self,
        request_id: &str,
        command: &str,
    ) -> Option<SavedMotionReceiptContext> {
        let phase = match command {
            "driver.motion-canvas.composition.plan" => "plan",
            "driver.motion-canvas.composition.inspect" => "font-project-inspect",
            _ => return None,
        };
        (request_id == format!("{}:motion:0:{phase}", self.request_id))
            .then(|| SavedMotionReceiptContext::new(self, 0))
    }

    fn check(&self, coordinator: &ProductionCoordinator, project: &Project) -> NativeResult<()> {
        if !matches!(
            self.schema.as_str(),
            ORIGINAL_SCHEMA
                | PARTITIONED_SCHEMA
                | BOUNDED_PLAN_SCHEMA
                | RETAINED_MEDIA_SCHEMA
                | SCHEMA
        ) || self.project_sha256 != project_digest(project)?
            || self.connection_identity != coordinator.client.connection().identity()?
            || self.root_id.is_nil()
            || self.deliverable_id.is_nil()
            || !project
                .deliverables
                .iter()
                .any(|profile| profile.id == self.deliverable_id)
            || self.request_id.trim().is_empty()
            || self.request_id.len() > 96
            || self.request_id.chars().any(char::is_control)
            || !(1..=MAX_SEGMENTS).contains(&self.segment_count)
            || !(1..=MAX_FRAMES).contains(&self.total_frames)
            || self.options.scene_intents.len() > 1024
            || self.options.font_family.len() > 256
            || self.options.mono_font_family.len() > 256
        {
            return Err(invalid(
                "Saved capture no longer matches its complete source and owner",
            ));
        }
        Ok(())
    }
}

impl SavedMotionReceiptContext {
    pub(super) fn new(source: &SavedMotionBase, index: usize) -> Self {
        Self {
            source: source.clone(),
            index,
        }
    }
    pub(super) fn payload(&self) -> Value {
        json!(self)
    }
    fn from_receipt(receipt: &ProductionReceipt) -> NativeResult<Option<Self>> {
        let Some(value) = receipt.payload.get(RECEIPT_SOURCE) else {
            return Ok(None);
        };
        // Bound the closed context before deserializing another copy of it.
        let object = value
            .as_object()
            .ok_or_else(|| invalid("Saved capture context is malformed"))?;
        let source = object
            .get("source")
            .and_then(Value::as_object)
            .ok_or_else(|| invalid("Saved capture source is absent"))?;
        let options = source
            .get("options")
            .and_then(Value::as_object)
            .ok_or_else(|| invalid("Saved capture Film options are absent"))?;
        if object.len() != 2
            || source.len() != 9
            || options.len() != 4
            || options
                .get("scene_intents")
                .and_then(Value::as_array)
                .is_none_or(|a| a.len() > 1024)
            || serde_json::to_vec(value)
                .map_err(|_| invalid("Saved capture context cannot be read"))?
                .len()
                > 196_608
        {
            return Err(invalid(
                "Saved capture context exceeds its closed read bounds",
            ));
        }
        let context: Self = serde_json::from_value(value.clone())
            .map_err(|_| invalid("Saved capture context fields are invalid"))?;
        if context.index >= context.source.segment_count
            || context.source.segment_count > MAX_SEGMENTS
        {
            return Err(invalid("Saved capture segment selector is invalid"));
        }
        Ok(Some(context))
    }
    pub(super) fn check_dispatch(
        &self,
        coordinator: &ProductionCoordinator,
        project: &Project,
        request_id: &str,
        command: &str,
        mutation: bool,
    ) -> NativeResult<()> {
        let stage = match (command, mutation) {
            ("driver.motion-canvas.render.start", true) => "render-start",
            (VERIFY, false) => "verify",
            ("driver.motion-canvas.composition.plan", false) if self.index == 0 => "plan",
            ("driver.motion-canvas.composition.inspect", false) if self.index == 0 => {
                "font-project-inspect"
            }
            _ => {
                return Err(invalid(
                    "Saved capture context requires an original Film operation",
                ));
            }
        };
        self.source.check(coordinator, project)?;
        if request_id != format!("{}:motion:{}:{stage}", self.source.request_id, self.index)
            || self.index >= self.source.segment_count
            || coordinator.active_hybrid_budget.is_some()
            || coordinator
                .active_motion_budget
                .as_ref()
                .map(|root| root.root_id)
                != Some(self.source.root_id)
        {
            return Err(invalid(
                "Saved capture metadata is outside its original full invocation",
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct SavedMotionCaptureHint {
    pub receipt_id: Uuid,
    pub capture_sha256: String,
    pub segment_count: usize,
    pub frame_count: u64,
    pub fps_num: u32,
    pub fps_den: u32,
}

#[derive(Clone, Debug, Serialize)]
pub struct SavedMotionContinuationHint {
    pub receipt_id: Uuid,
    pub request_id: Uuid,
    pub completed_segments: usize,
    pub segment_count: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub enum SavedMotionWaitResult {
    Complete(SavedMotionCaptureHint),
    Continuation(SavedMotionContinuationHint),
}

#[derive(Clone, Debug, Serialize)]
pub struct SavedMotionCaptureInventory {
    pub schema: &'static str,
    pub project_id: Uuid,
    pub generation: Uuid,
    pub revision: u64,
    pub deliverable_id: Uuid,
    pub capture: Option<SavedMotionCaptureHint>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub continuation: Option<SavedMotionContinuationHint>,
}

/// Backend-only proof. Caller JSON cannot construct it or supply root/limits.
pub struct RecoveredMotionCapture {
    receipt_id: Uuid,
    capture_sha256: String,
    evidence: MotionCanvasRenderEvidence,
    options: FilmBuildOptions,
    owner_root: PathBuf,
}

impl RecoveredMotionCapture {
    pub fn receipt_id(&self) -> Uuid {
        self.receipt_id
    }
    pub fn capture_sha256(&self) -> &str {
        &self.capture_sha256
    }
    pub fn evidence(&self) -> &MotionCanvasRenderEvidence {
        &self.evidence
    }
    pub fn options(&self) -> &FilmBuildOptions {
        &self.options
    }
    pub fn owner_root(&self) -> &Path {
        &self.owner_root
    }
}

struct CaptureSource {
    base: SavedMotionBase,
    evidence: MotionCanvasRenderEvidence,
    receipt_id: Uuid,
    preparation: Option<SavedMotionPreparation>,
}

struct SavedMotionPreparation {
    generation: u64,
    fingerprint: Option<String>,
    fonts: bool,
}

impl CaptureSource {
    fn continuation_hint(&self) -> NativeResult<SavedMotionContinuationHint> {
        let request_id = Uuid::parse_str(&self.base.request_id)
            .ok()
            .filter(|id| !id.is_nil() && id.to_string() == self.base.request_id)
            .ok_or_else(|| invalid("Saved render does not have its original Desktop request"))?;
        Ok(SavedMotionContinuationHint {
            receipt_id: self.receipt_id,
            request_id,
            completed_segments: self.evidence.segments.len(),
            segment_count: self.base.segment_count,
        })
    }

    fn hint(&self) -> NativeResult<SavedMotionCaptureHint> {
        Ok(SavedMotionCaptureHint {
            receipt_id: self.receipt_id,
            capture_sha256: request_digest("motion-canvas.original-render", &json!(self.evidence))?,
            segment_count: self.base.segment_count,
            frame_count: self.base.total_frames,
            fps_num: self.base.options.frame_rate.num,
            fps_den: self.base.options.frame_rate.den,
        })
    }
}

// Each admitted atomic call has exactly its original intent and terminal.
// Neither a later completed row nor a new request label reconciles UNKNOWN.
fn original<'a>(
    rows: &'a BTreeMap<String, Vec<ProductionReceipt>>,
    base: &SavedMotionBase,
    project: &Project,
    request: &str,
    command: &str,
    args: Value,
    mutation: bool,
) -> NativeResult<(&'a ProductionReceipt, &'a Value)> {
    let pair = rows
        .get(request)
        .ok_or_else(|| invalid("Saved capture atomic history is incomplete"))?;
    if pair.iter().any(|row| row.stage == "outcome_unknown") {
        return Err(Error::new(
            ErrorCode::Conflict,
            "Saved capture retains an UNKNOWN atomic result",
        )
        .uncertain());
    }
    if pair.len() != 2 || pair[0].stage != "completed" || pair[1].stage != "dispatching" {
        return Err(invalid(
            "Saved capture needs exactly its original intent and completion",
        ));
    }
    let digest = request_digest(command, &args)?;
    for row in pair {
        if row.project_id != project.id
            || row.generation != project.generation
            || row.revision != project.revision
            || row.command != command
            || row.request_sha256 != digest
        {
            return Err(invalid("Saved capture atomic source identity changed"));
        }
    }
    if pair[1].payload.get("connection").and_then(Value::as_str)
        != Some(base.connection_identity.as_str())
        || pair[1].payload.get("mutation").and_then(Value::as_bool) != Some(mutation)
    {
        return Err(invalid("Saved capture dispatch owner or operation changed"));
    }
    let result = pair[0]
        .payload
        .get("result")
        .ok_or_else(|| invalid("Saved capture native result is absent"))?;
    if result.get("provenance_checked").and_then(Value::as_bool) != Some(true) {
        return Err(invalid("Saved capture has no original checked provenance"));
    }
    let execution: Execution = serde_json::from_value(
        result
            .get("execution")
            .cloned()
            .ok_or_else(|| invalid("Saved capture native execution is absent"))?,
    )
    .map_err(|_| invalid("Saved capture native execution is malformed"))?;
    let provenance = execution
        .provenance
        .as_ref()
        .ok_or_else(|| invalid("Saved capture provider is absent"))?;
    // Semwright labels external driver catalog metadata untrusted. The original
    // Broker execution is bound by the checked receipt, route and provider below.
    if execution.dry_run
        || execution.backend != "driver:motion-canvas"
        || execution.policy_decision != "allow"
        || provenance.provider != "driver:motion-canvas"
        || provenance.source != SourceKind::Driver
        || provenance.execution_provider.as_deref() != Some("driver:motion-canvas")
        || provenance.provider_generation.is_none()
        || !is_sha256(&provenance.descriptor_sha256)
        || pair[0]
            .payload
            .get("broker_request_id")
            .and_then(Value::as_str)
            .is_none_or(|s| s.is_empty() || s.len() > 256 || s.chars().any(char::is_control))
    {
        return Err(invalid(
            "Saved capture is not the original native driver execution",
        ));
    }
    Ok((
        &pair[0],
        result
            .get("data")
            .ok_or_else(|| invalid("Saved capture data is absent"))?,
    ))
}

fn reference(value: &Value, pointer: &str) -> NativeResult<String> {
    let text = required_string(value, pointer, "Saved capture native reference is absent")?;
    if text.len() > 256 || text.chars().any(char::is_control) {
        return Err(invalid("Saved capture native reference exceeds its bound"));
    }
    Ok(text)
}

fn font_preparation(phase: &str) -> Option<(&'static str, bool)> {
    match phase.split(':').next()? {
        "font-project-inspect" => Some(("driver.motion-canvas.composition.inspect", false)),
        "font-project-create" => Some(("driver.motion-canvas.project.create", true)),
        "font-list" | "font-readback" => Some(("driver.motion-canvas.asset.list", false)),
        "font-import" => Some(("driver.motion-canvas.asset.import", true)),
        _ => None,
    }
}

fn saved_motion_preparation(
    rows: &BTreeMap<String, Vec<ProductionReceipt>>,
    project: &Project,
    base: &SavedMotionBase,
    segment_index: usize,
    film: &semwright_motion_authoring::Film,
) -> NativeResult<Option<SavedMotionPreparation>> {
    let prefix = format!("{}:motion:{segment_index}", base.request_id);
    let plan_key = format!("{prefix}:plan");
    let apply_key = format!("{prefix}:apply");
    let mut generation = None;
    let mut fingerprint = None;
    let mut fonts = false;
    let mut note_generation = |value| {
        if generation.is_some_and(|saved| saved != value) {
            return Err(invalid(
                "Saved preparation spans different Motion Canvas instances",
            ));
        }
        generation = Some(value);
        Ok(())
    };
    for (request, pair) in rows.range(format!("{prefix}:")..) {
        let Some(phase) = request
            .strip_prefix(&prefix)
            .and_then(|suffix| suffix.strip_prefix(':'))
        else {
            break;
        };
        let Some((command, mutation)) = font_preparation(phase) else {
            continue;
        };
        let [done, intent] = pair.as_slice() else {
            return Err(invalid(
                "Saved font preparation is missing its original completion",
            ));
        };
        let binding = &intent.payload["provider_bound_font"];
        if done.stage != "completed"
            || intent.stage != "dispatching"
            || done.payload["font_qualification"] != "admitted"
            || done.payload["provider_bound_font"] != *binding
            || done.payload[RECEIPT_SOURCE] != intent.payload[RECEIPT_SOURCE]
            || done.payload.get("result").is_none()
            || binding["connection_identity"] != base.connection_identity
            || binding["provider"] != "driver:motion-canvas"
            || intent.payload["connection"] != base.connection_identity
            || intent.payload["mutation"] != mutation
            || done.request_sha256 != intent.request_sha256
            || !is_sha256(&intent.request_sha256)
            || [done, intent].iter().any(|row| {
                row.command != command
                    || row.project_id != project.id
                    || row.generation != project.generation
                    || row.revision != project.revision
            })
        {
            return Err(invalid(
                "Saved font preparation differs from its original admitted operation",
            ));
        }
        note_generation(binding["provider_generation"].as_u64().ok_or_else(|| {
            invalid("Saved font preparation has no original provider generation")
        })?)?;
        fonts = true;
    }
    let has_plan = !rows[&plan_key].is_empty();
    let has_apply = !rows[&apply_key].is_empty();
    if has_apply && !has_plan {
        return Err(invalid("Saved Film application has no original plan"));
    }
    if has_plan {
        let (plan, planned) = original(
            rows,
            base,
            project,
            &plan_key,
            "driver.motion-canvas.composition.plan",
            json!({"film":film, "budget":saved_plan_budget(&base.schema)}),
            false,
        )?;
        if plan.payload[RECEIPT_SOURCE] != rows[&plan_key][1].payload[RECEIPT_SOURCE] {
            return Err(invalid("Saved plan differs from its original preparation"));
        }
        note_generation(motion_render_generation(plan.payload.get("result"))?)?;
        if has_apply {
            let plan_ref = reference(planned, "/plan_ref")?;
            let (applied, data) = original(
                rows,
                base,
                project,
                &apply_key,
                "driver.motion-canvas.composition.apply",
                json!({"plan_ref":plan_ref, "dry_run":false}),
                true,
            )?;
            if data["applied"] != true || data["execution_status"] != "completed" {
                return Err(invalid("Saved Film application did not complete"));
            }
            note_generation(motion_render_generation(applied.payload.get("result"))?)?;
            fingerprint = Some(reference(data, "/fingerprint")?);
        }
    }
    Ok(generation.map(|generation| SavedMotionPreparation {
        generation,
        fingerprint,
        fonts,
    }))
}

impl ProductionCoordinator {
    fn read_saved_motion_source(
        &self,
        project: &Project,
        deliverable_id: Uuid,
        selected_id: Option<Uuid>,
    ) -> NativeResult<Option<CaptureSource>> {
        self.read_saved_motion_source_with_wait(project, deliverable_id, selected_id, None, false)
    }

    fn read_saved_motion_source_with_wait(
        &self,
        project: &Project,
        deliverable_id: Uuid,
        selected_id: Option<Uuid>,
        verifying_wait: Option<&ProductionReceipt>,
        allow_partial: bool,
    ) -> NativeResult<Option<CaptureSource>> {
        let mut selected: Option<(Uuid, SavedMotionReceiptContext, u8)> = None;
        let mut anchors = [false; 3];
        audio_analysis::receipt_history::visit_history(&self.service, project.id, true, |row| {
            if row.generation != project.generation
                || row.revision != project.revision
                || row.stage != "completed"
            {
                return Ok(());
            }
            let (phase, rank) = match row.command.as_str() {
                VERIFY => ("verify", 2_u8),
                "driver.motion-canvas.composition.plan" if allow_partial => ("plan", 1),
                "driver.motion-canvas.composition.inspect" if allow_partial => {
                    ("font-project-inspect", 0)
                }
                _ => return Ok(()),
            };
            let Some(context) = SavedMotionReceiptContext::from_receipt(row)? else {
                return Ok(());
            };
            if context.source.deliverable_id != deliverable_id || context.index != 0 {
                return Ok(());
            }
            context.source.check(self, project)?;
            if row.request_id != format!("{}:motion:0:{phase}", context.source.request_id)
                || anchors[usize::from(rank)]
                || selected
                    .as_ref()
                    .is_some_and(|(_, prior, _)| prior != &context)
            {
                return Err(invalid("Saved capture has conflicting original receipts"));
            }
            anchors[usize::from(rank)] = true;
            if selected
                .as_ref()
                .is_none_or(|(_, _, old_rank)| rank > *old_rank)
            {
                selected = Some((row.id, context, rank));
            }
            Ok(())
        })?;
        let Some((receipt_id, context, _)) = selected else {
            if selected_id.is_some() {
                return Err(invalid("Selected saved capture is unavailable"));
            }
            return Ok(None);
        };
        if selected_id.is_some_and(|id| id != receipt_id) {
            return Err(invalid(
                "Saved capture selector belongs to another original",
            ));
        }
        let base = context.source;
        let segments = plan_motion_canvas_segments_with(
            project,
            deliverable_id,
            &base.options,
            saved_segment_planning(&base.schema),
        )?;
        let total = segments.iter().try_fold(0_u64, |total, segment| {
            total
                .checked_add(segment.frame_count)
                .ok_or_else(|| invalid("Saved capture frame overflow"))
        })?;
        if segments.len() != base.segment_count || total != base.total_frames {
            return Err(invalid("Saved capture no longer matches the complete Film"));
        }
        if let Some(wait) = verifying_wait {
            let watermark = self
                .service
                .production_receipt_watermark(project.id)
                .map_err(storage_error)?;
            if has_unresolved_production_history(
                |receipt| {
                    receipt.request_id != wait.request_id
                        && SceneRequestFamily::Motion
                            .contains(&base.request_id, &receipt.request_id)
                },
                &watermark,
                |before| {
                    self.service
                        .production_receipts_snapshot_page(project.id, &watermark, before, 256)
                },
                || self.service.production_receipt_watermark(project.id),
            )? {
                return Err(unresolved_production_receipt());
            }
        } else {
            self.require_no_unresolved_scene_requests(
                project.id,
                &base.request_id,
                SceneRequestFamily::Motion,
            )?;
        }
        let mut rows: BTreeMap<String, Vec<ProductionReceipt>> = BTreeMap::new();
        for index in 0..segments.len() {
            for suffix in ["plan", "apply", "render-start", "render-result", "verify"] {
                rows.insert(
                    format!("{}:motion:{index}:{suffix}", base.request_id),
                    Vec::new(),
                );
            }
        }
        let mut last_render = None;
        let mut last_prepared = None;
        let run_prefix = format!("{}:motion:", base.request_id);
        audio_analysis::receipt_history::visit_history(&self.service, project.id, false, |row| {
            if allow_partial
                && SceneRequestFamily::Motion.contains(&base.request_id, &row.request_id)
                && let Some((index, phase)) = row
                    .request_id
                    .strip_prefix(&run_prefix)
                    .and_then(|rest| rest.split_once(':'))
                && let Ok(index) = index.parse::<usize>()
            {
                if index >= segments.len() {
                    return Err(invalid(
                        "Saved render history extends beyond its original Film",
                    ));
                }
                if matches!(phase, "plan" | "apply") || font_preparation(phase).is_some() {
                    last_prepared =
                        Some(last_prepared.map_or(index, |last: usize| last.max(index)));
                    if font_preparation(phase).is_some() {
                        rows.entry(row.request_id.clone()).or_default();
                    }
                } else {
                    last_render = Some(last_render.map_or(index, |last: usize| last.max(index)));
                }
            }
            if let Some(pair) = rows.get_mut(&row.request_id) {
                if pair.len() >= 3 {
                    return Err(invalid("Saved capture atomic history is ambiguous"));
                }
                pair.push(row.clone());
            }
            Ok(())
        })?;
        let completed = if allow_partial {
            last_render.map_or(0, |index| index + 1)
        } else {
            segments.len()
        };
        if last_prepared.is_some_and(|index| index > completed) {
            return Err(invalid("Saved render preparation is out of sequence"));
        }
        let preparation = if last_prepared == Some(completed) {
            saved_motion_preparation(&rows, project, &base, completed, &segments[completed].film)?
        } else {
            None
        };
        let mut evidence = Vec::with_capacity(completed);
        for (index, segment) in segments.into_iter().take(completed).enumerate() {
            let prefix = format!("{}:motion:{index}", base.request_id);
            let (_, planned) = original(
                &rows,
                &base,
                project,
                &format!("{prefix}:plan"),
                "driver.motion-canvas.composition.plan",
                json!({
                    "film": segment.film,
                    "budget": saved_plan_budget(&base.schema),
                }),
                false,
            )?;
            let plan_ref = reference(planned, "/plan_ref")?;
            let (_, applied) = original(
                &rows,
                &base,
                project,
                &format!("{prefix}:apply"),
                "driver.motion-canvas.composition.apply",
                json!({"plan_ref":plan_ref,"dry_run":false}),
                true,
            )?;
            if applied.get("applied").and_then(Value::as_bool) != Some(true)
                || applied.get("execution_status").and_then(Value::as_str) != Some("completed")
            {
                return Err(invalid(
                    "Saved capture has no completed original Film application",
                ));
            }
            let fingerprint = reference(applied, "/fingerprint")?;
            let (start_row, started) = original(
                &rows,
                &base,
                project,
                &format!("{prefix}:render-start"),
                "driver.motion-canvas.render.start",
                json!({
                    "expected_fingerprint":fingerprint,
                    "profile":{"first_frame":0,"end_frame_exclusive":segment.frame_count,
                        "scale":"full","transparent":false,"timeout_ms":MOTION_RENDER_TIMEOUT_MS}
                }),
                true,
            )?;
            let job_ref = reference(started, "/job_ref")?;
            let original_generation = motion_render_generation(start_row.payload.get("result"))?;
            let (result_row, rendered) = original(
                &rows,
                &base,
                project,
                &format!("{prefix}:render-result"),
                "driver.motion-canvas.render.result",
                json!({"job_ref":job_ref}),
                false,
            )?;
            require_motion_render_generation(
                result_row.payload.get("result"),
                original_generation,
            )?;
            require_acknowledged_motion_job(rendered, &job_ref, "saved result")?;
            if rendered.get("state").and_then(Value::as_str) != Some("succeeded") {
                return Err(invalid("Saved capture original render did not succeed"));
            }
            let artifact = rendered
                .get("artifact")
                .ok_or_else(|| invalid("Saved capture artifact is absent"))?;
            if artifact.get("frame_count").and_then(Value::as_u64) != Some(segment.frame_count)
                || artifact
                    .get("manifest_sha256")
                    .and_then(Value::as_str)
                    .is_none_or(|s| !is_sha256(s))
            {
                return Err(invalid(
                    "Saved capture needs its original native manifest digest and full frame range",
                ));
            }
            let (verified_row, verification) = original(
                &rows,
                &base,
                project,
                &format!("{prefix}:verify"),
                VERIFY,
                json!({"plan_ref":plan_ref,"job_ref":job_ref}),
                false,
            )?;
            require_motion_render_generation(
                verified_row.payload.get("result"),
                original_generation,
            )?;
            let expected_context = SavedMotionReceiptContext::new(&base, index);
            for row in &rows[&format!("{prefix}:verify")] {
                if SavedMotionReceiptContext::from_receipt(row)?.as_ref() != Some(&expected_context)
                {
                    return Err(invalid(
                        "Saved capture context differs from its original intent",
                    ));
                }
            }
            if index == 0 && verified_row.id != receipt_id {
                return Err(invalid("Saved capture selected completion changed"));
            }
            ensure_native_motion_verification(verification)?;
            if segment.film.version == semwright_motion_authoring::AUTHORING_BLEND_VERSION {
                let digest = semwright_semantic_composition::canonical_digest(&segment.film)
                    .map_err(|_| invalid("Saved Film intent cannot be hashed"))?;
                if verification
                    .pointer("/measurement/intent_digest")
                    .and_then(Value::as_str)
                    != Some(digest.as_str())
                    || verification
                        .pointer("/measurement/validation/plan_digest")
                        .and_then(Value::as_str)
                        != Some(plan_ref.as_str())
                {
                    return Err(invalid(
                        "Saved Film v2 verification is detached from its original plan",
                    ));
                }
            }
            evidence.push(MotionCanvasSegmentEvidence {
                segment_id: segment.id,
                scene_ids: segment.scene_ids,
                frame_count: segment.frame_count,
                plan_ref,
                fingerprint,
                job_ref,
                artifact: artifact.clone(),
                verification: verification.clone(),
            });
        }
        Ok(Some(CaptureSource {
            evidence: MotionCanvasRenderEvidence {
                project_resource: project.resource_key(),
                generation: project.generation,
                revision: project.revision,
                deliverable_id,
                frame_rate: base.options.frame_rate,
                segments: evidence,
            },
            base,
            receipt_id,
            preparation,
        }))
    }

    /// Verify the successful result of the original acknowledged job. All
    /// provider calls on this path are reads against the existing budget.
    pub async fn verify_completed_motion_wait(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        start_request_id: &str,
        requested_job: &str,
    ) -> NativeResult<Option<SavedMotionWaitResult>> {
        let _lease = FullMotionRenderLease::claim(&self.active_motion_projects, project_id)?;
        let project = require_current(self, project_id, expected)?;
        let (request, suffix) = start_request_id
            .rsplit_once(":motion:")
            .ok_or_else(|| invalid("Original render start is missing"))?;
        let index = suffix
            .strip_suffix(":render-start")
            .and_then(|value| value.parse::<usize>().ok())
            .filter(|index| {
                *index < MAX_SEGMENTS
                    && start_request_id == format!("{request}:motion:{index}:render-start")
            })
            .ok_or_else(|| invalid("Original render start is invalid"))?;
        let prefix = format!("{request}:motion:{index}");
        let stamp = motionwright_service::NativeProductionAdmissionScope {
            project_id,
            generation: project.generation,
            revision: project.revision,
            branch_id: project.active_branch,
        };
        let Some(wait) = self
            .service
            .pending_native_receipt(stamp)
            .map_err(storage_error)?
        else {
            return self
                .saved_motion_capture_for_job(project_id, expected, start_request_id, requested_job)
                .map(|inventory| inventory.capture.map(SavedMotionWaitResult::Complete));
        };
        let status_prefix = format!("{prefix}:render-status:");
        let local_wait = wait.command == "driver.motion-canvas.render.status"
            && wait.stage == "outcome_unknown"
            && wait.payload["observation"] == MOTION_RENDER_WAIT_RECEIPT
            && wait
                .request_id
                .strip_prefix(&status_prefix)
                .is_some_and(|poll| {
                    poll.parse::<u32>()
                        .is_ok_and(|value| value.to_string() == poll)
                });
        let acknowledged_start = wait.command == "driver.motion-canvas.render.start"
            && wait.stage == "completed"
            && wait.payload["full_motion_start"] == true
            && wait.request_id == start_request_id;
        if (!local_wait && !acknowledged_start)
            || wait.payload["job_ref"].as_str() != Some(requested_job)
        {
            return Err(invalid(
                "The saved wait does not belong to this original job",
            ));
        }
        let first = self
            .service
            .original_production_receipt_pair(
                project_id,
                &format!("{request}:motion:0:render-start"),
            )
            .map_err(storage_error)?;
        let [first_dispatch, first_ack] = first.as_slice() else {
            return Err(invalid("The original full capture start is missing"));
        };
        let context = SavedMotionReceiptContext::from_receipt(first_ack)?
            .ok_or_else(|| invalid("The original render has no retained Film"))?;
        if SavedMotionReceiptContext::from_receipt(first_dispatch)?.as_ref() != Some(&context)
            || context.index != 0
            || context.source.request_id != request
            || index >= context.source.segment_count
            || (index + 1 != context.source.segment_count && context.source.schema != SCHEMA)
        {
            return Err(invalid(
                "The saved attempt does not belong to the retained render",
            ));
        }
        let base = context.source;
        base.check(self, &project)?;
        let segments = plan_motion_canvas_segments_with(
            &project,
            base.deliverable_id,
            &base.options,
            saved_segment_planning(&base.schema),
        )?;
        let total = segments.iter().try_fold(0_u64, |total, segment| {
            total
                .checked_add(segment.frame_count)
                .ok_or_else(|| invalid("Original frame count exceeds its bound"))
        })?;
        if segments.len() != base.segment_count || total != base.total_frames {
            return Err(invalid(
                "The saved Film no longer matches the original frame range",
            ));
        }

        let mut rows = BTreeMap::new();
        for step in ["plan", "apply", "render-start"] {
            let key = format!("{prefix}:{step}");
            let mut pair = self
                .service
                .original_production_receipt_pair(project_id, &key)
                .map_err(storage_error)?;
            pair.reverse();
            rows.insert(key, pair);
        }
        let segment = &segments[index];
        let (_, planned) = original(
            &rows,
            &base,
            &project,
            &format!("{prefix}:plan"),
            "driver.motion-canvas.composition.plan",
            json!({"film":segment.film,"budget":saved_plan_budget(&base.schema)}),
            false,
        )?;
        let plan_ref = reference(planned, "/plan_ref")?;
        let (_, applied) = original(
            &rows,
            &base,
            &project,
            &format!("{prefix}:apply"),
            "driver.motion-canvas.composition.apply",
            json!({"plan_ref":plan_ref,"dry_run":false}),
            true,
        )?;
        if applied["applied"] != true || applied["execution_status"] != "completed" {
            return Err(invalid("The original Film application is unconfirmed"));
        }
        let fingerprint = reference(applied, "/fingerprint")?;
        let (start, job) = original(
            &rows,
            &base,
            &project,
            start_request_id,
            "driver.motion-canvas.render.start",
            json!({"expected_fingerprint":fingerprint,
                "profile":{"first_frame":0,"end_frame_exclusive":segment.frame_count,
                "scale":"full","transparent":false,"timeout_ms":MOTION_RENDER_TIMEOUT_MS}}),
            true,
        )?;
        let provider_generation = motion_render_generation(start.payload.get("result"))?;
        require_acknowledged_motion_job(job, requested_job, "recovery start")?;
        let status_command = "driver.motion-canvas.render.status";
        let matches_wait = if local_wait {
            wait.payload["start_receipt_id"] == json!(start.id)
                && wait.payload["provider_generation"].as_u64() == Some(provider_generation)
                && wait.request_sha256
                    == request_digest(status_command, &json!({"job_ref":requested_job}))?
        } else {
            wait == *start
        };
        if !matches_wait {
            return Err(invalid(
                "The saved wait has different original render provenance",
            ));
        }
        let root = self
            .service
            .root_operation_budget(project_id, base.root_id)
            .map_err(storage_error)?;
        let key = operation_key(&project, base.deliverable_id);
        if root.operation_key != key
            || root.generation != project.generation
            || root.revision != project.revision
        {
            return Err(invalid(
                "The saved wait has a different original accounting root",
            ));
        }
        let scene_ids = segments
            .iter()
            .flat_map(|segment| segment.scene_ids.iter().copied())
            .collect::<Vec<_>>();
        let scoped = self.scope_saved_motion_root(&project, &base, root, &scene_ids)?;

        let status = scoped
            .client
            .execute(status_command, json!({"job_ref":requested_job}), false)
            .await?
            .value;
        require_motion_render_generation(Some(&status), provider_generation)?;
        let data = &status["data"];
        require_acknowledged_motion_job(data, requested_job, "recovery status")?;
        match data["state"].as_str() {
            Some("queued" | "starting" | "rendering") => return Ok(None),
            Some("succeeded")
                if data["artifact"]["frame_count"].as_u64() == Some(segment.frame_count) => {}
            _ => {
                return Err(invalid(
                    "The provider did not report matching complete frames for this original job",
                ));
            }
        }
        if self
            .service
            .pending_native_receipt(stamp)
            .map_err(storage_error)?
            .as_ref()
            != Some(&wait)
        {
            return Err(unresolved_production_receipt());
        }
        let result = scoped
            .execute_with_receipt_origin_context(
                project_id,
                expected,
                &format!("{prefix}:render-result"),
                ("driver.motion-canvas.render.result", false),
                json!({"job_ref":requested_job}),
                Some(ReceiptDispatchContext::MotionObservation {
                    generation: provider_generation,
                    saved: None,
                }),
            )
            .await?
            .into_legacy_value();
        let data = response_data(&result)?;
        require_acknowledged_motion_job(data, requested_job, "recovery result")?;
        if data["state"] != "succeeded"
            || data["artifact"]["frame_count"].as_u64() != Some(segment.frame_count)
            || data["artifact"]["manifest_sha256"]
                .as_str()
                .is_none_or(|digest| !is_sha256(digest))
        {
            return Err(invalid(
                "The original result lacks its complete frame manifest",
            ));
        }
        let context = SavedMotionReceiptContext::new(&base, index);
        let verify_key = format!("{prefix}:verify");
        scoped
            .execute_with_receipt_origin_context(
                project_id,
                expected,
                &verify_key,
                (VERIFY, false),
                json!({"plan_ref":plan_ref,"job_ref":requested_job}),
                Some(ReceiptDispatchContext::MotionObservation {
                    generation: provider_generation,
                    saved: Some(context),
                }),
            )
            .await?;
        let watermark = self
            .service
            .production_receipt_watermark(project_id)
            .map_err(storage_error)?;
        let saved = self
            .read_saved_motion_source_with_wait(
                &project,
                base.deliverable_id,
                None,
                Some(&wait),
                true,
            )?
            .ok_or_else(|| invalid("The original Film capture is incomplete"))?;
        let proof = self
            .service
            .latest_production_receipt(project_id, &verify_key)
            .map_err(storage_error)?
            .ok_or_else(|| invalid("The new original verification receipt is missing"))?;
        recovery::validate_saved_motion_proof(
            &self.client.connection().output_root,
            &saved.evidence,
        )?;
        self.check_saved_motion_snapshot(&project, expected, &watermark)?;
        if local_wait {
            self.service
                .close_verified_motion_wait(&wait, proof.id, &watermark)
                .map_err(storage_error)?;
        }
        let output = if saved.evidence.segments.len() == saved.base.segment_count {
            SavedMotionWaitResult::Complete(saved.hint()?)
        } else {
            self.saved_motion_continuation_root(&project, &saved)?;
            SavedMotionWaitResult::Continuation(saved.continuation_hint()?)
        };
        Ok(Some(output))
    }

    pub fn saved_motion_capture_for_job(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        start_request_id: &str,
        job_ref: &str,
    ) -> NativeResult<SavedMotionCaptureInventory> {
        let unavailable = || invalid("The job has no complete original capture for this revision");
        if start_request_id.len() > 128
            || job_ref.is_empty()
            || job_ref.len() > 256
            || start_request_id.chars().any(char::is_control)
            || job_ref.chars().any(char::is_control)
        {
            return Err(unavailable());
        }
        let (request_id, suffix) = start_request_id
            .rsplit_once(":motion:")
            .ok_or_else(unavailable)?;
        let index = suffix
            .strip_suffix(":render-start")
            .and_then(|value| value.parse::<usize>().ok())
            .filter(|index| *index < MAX_SEGMENTS)
            .ok_or_else(unavailable)?;
        if request_id.is_empty()
            || request_id.len() > 96
            || start_request_id != format!("{request_id}:motion:{index}:render-start")
        {
            return Err(unavailable());
        }

        let project = require_current(self, project_id, expected)?;
        let watermark = self
            .service
            .production_receipt_watermark(project_id)
            .map_err(storage_error)?;
        let receipt = self
            .service
            .latest_production_receipt(project_id, &format!("{request_id}:motion:0:verify"))
            .map_err(storage_error)?
            .filter(|row| {
                row.command == VERIFY
                    && row.stage == "completed"
                    && row.generation == project.generation
                    && row.revision == project.revision
            })
            .ok_or_else(unavailable)?;
        let context = SavedMotionReceiptContext::from_receipt(&receipt)?.ok_or_else(unavailable)?;
        if context.index != 0
            || context.source.request_id != request_id
            || index >= context.source.segment_count
        {
            return Err(unavailable());
        }
        let deliverable_id = context.source.deliverable_id;
        let source = self
            .read_saved_motion_source(&project, deliverable_id, Some(receipt.id))?
            .ok_or_else(unavailable)?;
        if source.base != context.source
            || source
                .evidence
                .segments
                .get(index)
                .is_none_or(|segment| segment.job_ref != job_ref)
        {
            return Err(unavailable());
        }
        let capture = source.hint()?;
        self.check_saved_motion_snapshot(&project, expected, &watermark)?;
        Ok(SavedMotionCaptureInventory {
            schema: "motionwright.saved-motion-inventory/1",
            project_id,
            generation: project.generation,
            revision: project.revision,
            deliverable_id,
            capture: Some(capture),
            continuation: None,
        })
    }

    pub fn saved_motion_capture_inventory(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        deliverable_id: Uuid,
    ) -> NativeResult<SavedMotionCaptureInventory> {
        let project = require_current(self, project_id, expected)?;
        if !project.deliverables.iter().any(|p| p.id == deliverable_id) {
            return Err(invalid("Saved capture profile is unavailable"));
        }
        let watermark = self
            .service
            .production_receipt_watermark(project_id)
            .map_err(storage_error)?;
        let source =
            self.read_saved_motion_source_with_wait(&project, deliverable_id, None, None, true)?;
        let (capture, continuation) = match source {
            Some(source) if source.evidence.segments.len() == source.base.segment_count => {
                (Some(source.hint()?), None)
            }
            Some(source) if source.base.schema == SCHEMA => {
                self.saved_motion_continuation_root(&project, &source)?;
                (None, source.continuation_hint().ok())
            }
            _ => (None, None),
        };
        self.check_saved_motion_snapshot(&project, expected, &watermark)?;
        Ok(SavedMotionCaptureInventory {
            schema: "motionwright.saved-motion-inventory/1",
            project_id,
            generation: project.generation,
            revision: project.revision,
            deliverable_id,
            capture,
            continuation,
        })
    }

    fn saved_motion_continuation_root(
        &self,
        project: &Project,
        source: &CaptureSource,
    ) -> NativeResult<motionwright_storage::RootOperationBudget> {
        let root = self
            .service
            .root_operation_budget(project.id, source.base.root_id)
            .map_err(storage_error)?;
        let completed_frames = source
            .evidence
            .segments
            .iter()
            .map(|segment| segment.frame_count)
            .sum::<u64>();
        if root.operation_key != operation_key(project, source.base.deliverable_id)
            || root.generation != project.generation
            || root.revision != project.revision
            || root.spent.render_frames != completed_frames
        {
            return Err(invalid(
                "The original render budget differs from its verified segments",
            ));
        }
        Ok(root)
    }

    /// Continue a saved cut from the first segment with no original dispatch.
    /// The Desktop command admits a new render grant before calling this method.
    /// Retained font custody is accepted when the future is constructed, before
    /// any read or dispatch can observe the saved preparation.
    pub fn continue_saved_motion_capture<'a>(
        &'a self,
        project_id: Uuid,
        expected: &'a RevisionStamp,
        deliverable_id: Uuid,
        request_id: &'a str,
        receipt_id: Uuid,
    ) -> impl std::future::Future<Output = NativeResult<RecoveredMotionCapture>> + Send + 'a {
        let accepted = self.accept_retained_font_render(
            project_id,
            expected,
            request_id,
            ProductionFontInvocationKind::Full,
        );
        async move {
            let mut work = accepted?;
            let _lease = FullMotionRenderLease::claim(&self.active_motion_projects, project_id)?;
            if let Some(work) = work.as_mut() {
                work.start_native()?;
            }
            let result = self
                .continue_saved_motion_capture_inner(
                    project_id,
                    expected,
                    deliverable_id,
                    request_id,
                    receipt_id,
                )
                .await;
            if let Some(work) = work {
                work.finish_native(&result);
            }
            result
        }
    }

    async fn continue_saved_motion_capture_inner(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        deliverable_id: Uuid,
        request_id: &str,
        receipt_id: Uuid,
    ) -> NativeResult<RecoveredMotionCapture> {
        let project = require_current(self, project_id, expected)?;
        let watermark = self
            .service
            .production_receipt_watermark(project_id)
            .map_err(storage_error)?;
        let source = self
            .read_saved_motion_source_with_wait(
                &project,
                deliverable_id,
                Some(receipt_id),
                None,
                true,
            )?
            .ok_or_else(|| invalid("The selected render has no saved segment to continue"))?;
        if source.base.schema != SCHEMA
            || source.base.request_id != request_id
            || source.evidence.segments.len() >= source.base.segment_count
        {
            return Err(invalid(
                "The selected original render has no unstarted segments",
            ));
        }
        let root = self.saved_motion_continuation_root(&project, &source)?;
        let admission = motionwright_service::NativeProductionAdmissionScope {
            project_id,
            generation: project.generation,
            revision: project.revision,
            branch_id: project.active_branch,
        };
        if self
            .service
            .pending_native_receipt(admission)
            .map_err(storage_error)?
            .is_some()
        {
            return Err(unresolved_production_receipt());
        }
        if !source.evidence.segments.is_empty() {
            recovery::validate_saved_motion_proof(
                &self.client.connection().output_root,
                &source.evidence,
            )?;
        }
        if let Some(preparation) = &source.preparation {
            let inspected = self
                .client
                .execute("driver.motion-canvas.composition.inspect", json!({}), false)
                .await
                .map_err(|error| {
                    Error::new(error.code, "Motion Canvas preparation could not be checked")
                })?;
            if inspected
                .value
                .pointer("/execution/provenance/provider_generation")
                .and_then(Value::as_u64)
                != Some(preparation.generation)
            {
                return Err(Error::new(
                    ErrorCode::StaleReference,
                    "The prepared Film belongs to an earlier Motion Canvas instance",
                ));
            }
            if let Some(fingerprint) = &preparation.fingerprint
                && inspected
                    .value
                    .pointer("/data/fingerprint")
                    .and_then(Value::as_str)
                    != Some(fingerprint.as_str())
            {
                return Err(Error::new(
                    ErrorCode::StaleReference,
                    "The provider no longer has the original prepared Film",
                ));
            }
        }
        let base = &source.base;
        let segments = plan_motion_canvas_segments_with(
            &project,
            deliverable_id,
            &base.options,
            saved_segment_planning(&base.schema),
        )?;
        let scene_ids = segments
            .iter()
            .flat_map(|segment| segment.scene_ids.iter().copied())
            .collect::<Vec<_>>();
        let first_unstarted = source.evidence.segments.len();
        let blend = if segments[first_unstarted..].iter().any(|segment| {
            segment.film.version == semwright_motion_authoring::AUTHORING_BLEND_VERSION
        }) {
            Some(self.negotiate_motion_blend(project_id, expected).await?)
        } else {
            None
        };

        let mut scoped = self.scope_saved_motion_root(&project, base, root, &scene_ids)?;
        scoped.saved_motion_capture = Some(std::sync::Arc::new(base.clone()));
        if source
            .preparation
            .as_ref()
            .is_some_and(|preparation| preparation.fonts)
        {
            scoped.resumed_motion_fonts = Some(first_unstarted);
        }
        self.check_saved_motion_snapshot(&project, expected, &watermark)?;
        let captions = project
            .deliverables
            .iter()
            .any(|profile| profile.id == deliverable_id && profile.burn_in_captions);
        for (index, segment) in segments.into_iter().enumerate().skip(first_unstarted) {
            scoped
                .capture_motion_segment_for_cut(
                    expected,
                    request_id,
                    index,
                    segment,
                    blend.as_ref(),
                    captions,
                    project_id,
                )
                .await?;
        }
        let verified = self
            .service
            .latest_production_receipt(project_id, &format!("{request_id}:motion:0:verify"))
            .map_err(storage_error)?
            .ok_or_else(|| invalid("The continued render has no original verification"))?;
        self.recover_saved_motion_capture(project_id, expected, deliverable_id, verified.id)
    }

    fn scope_saved_motion_root(
        &self,
        project: &Project,
        base: &SavedMotionBase,
        root: motionwright_storage::RootOperationBudget,
        scene_ids: &[Uuid],
    ) -> NativeResult<Self> {
        let mut isolated = self.clone();
        isolated.motion_budget_roots = Default::default();
        isolated
            .motion_budget_roots
            .lock()
            .map_err(|_| backend("Original accounting custody is unavailable"))?
            .insert(
                operation_key(project, base.deliverable_id),
                RetainedMotionRoot {
                    root,
                    store_session: store_session_identity(&self.service),
                    connection_identity: base.connection_identity.clone(),
                    source_digest: request_digest(
                        "motion-canvas.original-film-options",
                        &json!(base.options),
                    )?,
                    scope: MotionRootBudgetScope {
                        root_id: base.root_id,
                        max_render_frames: 0,
                        max_frame_bytes: 0,
                        mlt_route: None,
                        mlt: None,
                        audio_analysis: false,
                    },
                    render_digest: None,
                    direct_mlt_scene_scope: None,
                },
            );
        isolated.with_motion_scene_boundary_plan(
            project,
            base.deliverable_id,
            &base.options,
            scene_ids,
            saved_segment_planning(&base.schema),
        )
    }

    fn check_saved_motion_snapshot(
        &self,
        project: &Project,
        expected: &RevisionStamp,
        watermark: &motionwright_storage::ProductionReceiptWatermark,
    ) -> NativeResult<()> {
        let current = require_current(self, project.id, expected)?;
        if project_digest(&current)? != project_digest(project)?
            || self
                .service
                .production_receipt_watermark(project.id)
                .map_err(storage_error)?
                != *watermark
        {
            return Err(Error::new(
                ErrorCode::StaleReference,
                "Saved capture source or receipt snapshot changed",
            ));
        }
        Ok(())
    }

    pub fn recover_saved_motion_capture(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        deliverable_id: Uuid,
        receipt_id: Uuid,
    ) -> NativeResult<RecoveredMotionCapture> {
        if self.active_hybrid_budget.is_some() {
            return Err(invalid(
                "Saved full capture cannot attach to an experimental hybrid operation",
            ));
        }
        let project = require_current(self, project_id, expected)?;
        let watermark = self
            .service
            .production_receipt_watermark(project_id)
            .map_err(storage_error)?;
        let source = self
            .read_saved_motion_source(&project, deliverable_id, Some(receipt_id))?
            .ok_or_else(|| invalid("Selected saved capture is unavailable"))?;
        let root = self
            .service
            .root_operation_budget(project_id, source.base.root_id)
            .map_err(storage_error)?;
        let key = operation_key(&project, deliverable_id);
        if root.operation_key != key
            || root.generation != project.generation
            || root.revision != project.revision
        {
            return Err(invalid(
                "Saved capture no longer owns its original durable budget",
            ));
        }
        // Reuse the existing complete planner in an ISOLATED cache. A
        // provisional record is never visible to another Desktop invocation.
        // The hit path loads SQLite and checks exact limits; it cannot create a
        // root. The placeholder scope cannot authorize any provider effect.
        let digest = source.hint()?.capture_sha256;
        let source_digest = request_digest(
            "motion-canvas.original-film-options",
            &json!(source.base.options),
        )?;
        let mut isolated = self.clone();
        isolated.motion_budget_roots = Default::default();
        isolated
            .motion_budget_roots
            .lock()
            .map_err(|_| backend("Saved capture validation custody is unavailable"))?
            .insert(
                key.clone(),
                RetainedMotionRoot {
                    root: root.clone(),
                    store_session: store_session_identity(&self.service),
                    connection_identity: source.base.connection_identity.clone(),
                    source_digest: source_digest.clone(),
                    scope: MotionRootBudgetScope {
                        root_id: root.root_id,
                        max_render_frames: 0,
                        max_frame_bytes: 0,
                        mlt_route: None,
                        mlt: None,
                        audio_analysis: false,
                    },
                    render_digest: Some(digest.clone()),
                    direct_mlt_scene_scope: None,
                },
            );
        let scene_ids = source
            .evidence
            .segments
            .iter()
            .flat_map(|s| s.scene_ids.iter().copied())
            .collect::<Vec<_>>();
        let scoped = isolated.with_motion_scene_boundary_plan(
            &project,
            deliverable_id,
            &source.base.options,
            &scene_ids,
            saved_segment_planning(&source.base.schema),
        )?;
        let scope = scoped
            .active_motion_budget
            .clone()
            .ok_or_else(|| invalid("Saved capture has no derived budget"))?;
        let direct_mlt_scene_scope = (scope.mlt_route == Some(MltBudgetRoute::Direct)).then(|| {
            std::sync::Arc::new(crate::native_scene_boundary::ExecutionScope::mlt_motion(
                &project,
                deliverable_id,
                &source.base.options,
                &scene_ids,
            ))
        });
        recovery::validate_saved_motion_proof(
            &self.client.connection().output_root,
            &source.evidence,
        )?;
        self.check_saved_motion_snapshot(&project, expected, &watermark)?;
        source.base.check(self, &project)?;
        if self
            .service
            .root_operation_budget(project_id, root.root_id)
            .map_err(storage_error)?
            != root
        {
            return Err(Error::new(
                ErrorCode::StaleReference,
                "Original accounting changed during capture recovery",
            ));
        }
        let mut cache = self
            .motion_budget_roots
            .lock()
            .map_err(|_| backend("Original accounting custody is unavailable"))?;
        if let Some(prior) = cache.get_mut(&key) {
            prior.require_original_owner(&self.service, self.client.connection())?;
            if prior.root.root_id != root.root_id
                || prior.source_digest != source_digest
                || prior
                    .render_digest
                    .as_ref()
                    .is_some_and(|previous| previous != &digest)
            {
                return Err(invalid(
                    "Saved capture cannot replace another retained original",
                ));
            }
            prior.render_digest = Some(digest.clone());
            prior.scope = scope;
            prior.direct_mlt_scene_scope = direct_mlt_scene_scope;
        } else {
            if cache.len() >= MAX_RETAINED_MOTION_ROOTS {
                return Err(invalid(
                    "Original accounting custody has reached its retained operation limit",
                ));
            }
            cache.insert(
                key,
                RetainedMotionRoot {
                    root,
                    store_session: store_session_identity(&self.service),
                    connection_identity: source.base.connection_identity,
                    source_digest,
                    scope,
                    render_digest: Some(digest.clone()),
                    direct_mlt_scene_scope,
                },
            );
        }
        Ok(RecoveredMotionCapture {
            receipt_id: source.receipt_id,
            capture_sha256: digest,
            evidence: source.evidence,
            options: source.base.options,
            owner_root: self.client.connection().output_root.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_budget_preserves_original_capture_inputs() {
        let historic_budget = json!({
            "max_iterations": 8,
            "max_operations": 4_096,
            "max_findings": 1024,
            "max_observations": 128,
            "max_elapsed_ms": 120_000,
        });
        assert_eq!(saved_plan_budget(ORIGINAL_SCHEMA), historic_budget);
        assert_eq!(saved_plan_budget(PARTITIONED_SCHEMA), historic_budget);

        let expected = json!(MOTION_PLAN_MAX_ELAPSED_MS);
        assert_eq!(
            saved_plan_budget(BOUNDED_PLAN_SCHEMA)["max_elapsed_ms"],
            expected
        );
        assert_eq!(
            saved_segment_planning(ORIGINAL_SCHEMA),
            MotionSegmentPlanning::OriginalRuns
        );
        assert_eq!(
            saved_segment_planning(PARTITIONED_SCHEMA),
            MotionSegmentPlanning::ObservationPartitions
        );
        assert_eq!(
            saved_segment_planning(BOUNDED_PLAN_SCHEMA),
            MotionSegmentPlanning::ObservationPartitions
        );
        assert_eq!(
            saved_segment_planning(RETAINED_MEDIA_SCHEMA),
            MotionSegmentPlanning::RetainLaterAssets
        );
        assert_eq!(
            saved_segment_planning(SCHEMA),
            MotionSegmentPlanning::ScopeCaptureLabels
        );
        let mut current = saved_plan_budget(SCHEMA);
        assert_eq!(current["max_elapsed_ms"], expected);
        const {
            assert!(MOTION_PLAN_MAX_ELAPSED_MS > MOTION_RENDER_POLL_DEADLINE_SECS * 1_000);
            assert!(MOTION_PLAN_MAX_ELAPSED_MS > MOTION_RENDER_TIMEOUT_MS);
        }
        current["max_elapsed_ms"] = json!(120_000);
        assert_eq!(current, historic_budget);
    }
}

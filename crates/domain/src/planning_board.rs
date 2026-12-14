//! Planning board: a freeform view over a project that lives beside it.
//! A scene frame may link a project scene and a media card may link a project
//! asset, but board edits never create project revisions or `Change`s. Only
//! `board_revision` advances.
use crate::*;
use std::collections::HashMap;

pub const PLANNING_BOARD_SCHEMA: &str = "motionwright.planning-board/1";
pub const PLANNING_BOARD_MAX_ITEMS: usize = 2000;
pub const PLANNING_BOARD_MAX_ARROWS: usize = 1000;
pub const PLANNING_BOARD_MAX_TEXT_CHARS: usize = 4000;
pub const PLANNING_BOARD_MAX_COORDINATE: f64 = 10_000_000.0;
pub const PLANNING_BOARD_MIN_SIZE: f64 = 8.0;
pub const PLANNING_BOARD_MAX_SIZE: f64 = 20_000.0;
pub const PLANNING_BOARD_MAX_OPS_PER_APPLY: usize = 500;
pub const PLANNING_BOARD_MAX_TONE: u8 = 6;
/// How far, in board units, an arrow's middle may be dragged from the straight line.
pub const PLANNING_BOARD_MAX_BEND: u32 = 20_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardItemKind {
    Image,
    Video,
    Audio,
    Note,
    Text,
    Shape,
    SceneFrame,
    Beat,
}

impl BoardItemKind {
    pub fn is_media(self) -> bool {
        matches!(self, Self::Image | Self::Video | Self::Audio)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardShape {
    Rect,
    Ellipse,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardLayoutMode {
    Freeform,
    Structured,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardStructuredView {
    ByScene,
    ByKind,
    AllMedia,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BoardRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BoardItem {
    pub id: Uuid,
    pub kind: BoardItemKind,
    /// Freeform position. Structured views compute their own positions.
    pub rect: BoardRect,
    pub z: i64,
    /// Scene frame that contains this item. Scene frames have no parent.
    pub parent: Option<Uuid>,
    pub text: String,
    /// Beat objective; empty for every other kind.
    pub detail: String,
    /// Required for media kinds, null otherwise.
    pub asset_id: Option<Uuid>,
    /// Optional link from a scene frame to a project scene; null otherwise.
    pub scene_id: Option<Uuid>,
    /// Required for shapes, null otherwise.
    pub shape: Option<BoardShape>,
    /// Note colour 0 to 6 (0 is the neutral sheet); 0 for every other kind.
    pub tone: u8,
    /// Monotonic creation order, used for stable sorting.
    pub seq: u64,
    /// Place among its kind inside a scene frame in Structured, set by
    /// reordering. Absent means creation order, after the ordered ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order: Option<u32>,
    /// A note's text size. Absent means the text shrinks to fit the note.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_size: Option<BoardTextSize>,
    /// Who placed the item, when it was not the person. A person's edit
    /// clears it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub made_by: Option<BoardMadeBy>,
}

/// Marks an item a connected agent placed on the board.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardMadeBy {
    Agent,
}

/// A note's chosen text size; absent fits the text to the note.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardTextSize {
    S,
    M,
    L,
    Xl,
}

/// Where a bent arrow passes: the offset, in board units, of its middle from
/// the straight line between the two frames.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BoardBend {
    pub x: i32,
    pub y: i32,
}

/// What an arrow says about two scene frames.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardArrowKind {
    /// Different scenes; `to` follows `from` and the label is the transition.
    #[default]
    Then,
    /// Two parts of one scene, `from` first.
    SameScene,
    /// `to` is another version of `from`.
    Alternative,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BoardArrow {
    pub id: Uuid,
    /// Both ends are scene frames.
    pub from: Uuid,
    pub to: Uuid,
    /// Documents saved before relations read as `then`.
    #[serde(default)]
    pub kind: BoardArrowKind,
    pub label: String,
    /// Absent: the arrow finds its own way. Set when it is dragged into a curve.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bend: Option<BoardBend>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanningBoard {
    pub schema: String,
    pub project_id: Uuid,
    pub board_revision: u64,
    pub next_seq: u64,
    pub layout_mode: BoardLayoutMode,
    pub structured_view: BoardStructuredView,
    pub items: Vec<BoardItem>,
    pub arrows: Vec<BoardArrow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum BoardOp {
    PutItem {
        item: BoardItem,
    },
    RemoveItem {
        id: Uuid,
    },
    PutArrow {
        arrow: BoardArrow,
    },
    RemoveArrow {
        id: Uuid,
    },
    SetLayout {
        layout_mode: BoardLayoutMode,
        structured_view: BoardStructuredView,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanningBoardApplyRequest {
    pub project_id: Uuid,
    pub expected_board_revision: u64,
    pub ops: Vec<BoardOp>,
}

/// Apply failures. A stale revision is distinct from an invalid request so
/// callers can ask the user to reload instead of reporting a broken edit.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum PlanningBoardError {
    #[error(
        "Board changed elsewhere: expected board revision {expected}, current board revision {actual}"
    )]
    Conflict { expected: u64, actual: u64 },
    #[error(transparent)]
    Domain(#[from] DomainError),
}

fn invalid(message: &str) -> DomainError {
    DomainError::Invalid(format!("Planning board: {message}"))
}

fn text_fits(value: &str) -> bool {
    value.chars().count() <= PLANNING_BOARD_MAX_TEXT_CHARS
}

impl BoardRect {
    fn validate(&self) -> Result<()> {
        let coordinate =
            |value: f64| value.is_finite() && value.abs() <= PLANNING_BOARD_MAX_COORDINATE;
        let size = |value: f64| {
            value.is_finite()
                && (PLANNING_BOARD_MIN_SIZE..=PLANNING_BOARD_MAX_SIZE).contains(&value)
        };
        if !coordinate(self.x) || !coordinate(self.y) {
            return Err(invalid("item position is outside the board"));
        }
        if !size(self.w) || !size(self.h) {
            return Err(invalid("item size is outside the supported range"));
        }
        Ok(())
    }
}

impl BoardItem {
    fn validate_fields(&self) -> Result<()> {
        if self.id.is_nil() {
            return Err(invalid("item id must not be nil"));
        }
        self.rect.validate()?;
        if !text_fits(&self.text) || !text_fits(&self.detail) {
            return Err(invalid("item text is too long"));
        }
        if self.kind.is_media() != self.asset_id.is_some() {
            return Err(invalid(
                "media cards need an asset and other items must not have one",
            ));
        }
        if self.asset_id.is_some_and(|id| id.is_nil())
            || self.scene_id.is_some_and(|id| id.is_nil())
        {
            return Err(invalid("linked ids must not be nil"));
        }
        if self.scene_id.is_some() && self.kind != BoardItemKind::SceneFrame {
            return Err(invalid("only scene frames can link a scene"));
        }
        if (self.kind == BoardItemKind::Shape) != self.shape.is_some() {
            return Err(invalid(
                "shapes need a shape and other items must not have one",
            ));
        }
        if self.tone > PLANNING_BOARD_MAX_TONE
            || (self.tone != 0 && self.kind != BoardItemKind::Note)
        {
            return Err(invalid("only notes have a tone, from 0 to 6"));
        }
        if !self.detail.is_empty() && self.kind != BoardItemKind::Beat {
            return Err(invalid("only beats have detail"));
        }
        if self.kind == BoardItemKind::SceneFrame && self.parent.is_some() {
            return Err(invalid("scene frames cannot have a parent"));
        }
        if let Some(order) = self.order
            && (self.kind == BoardItemKind::SceneFrame
                || order as usize >= PLANNING_BOARD_MAX_ITEMS)
        {
            return Err(invalid(
                "an order is a place among the cards of a scene frame",
            ));
        }
        if self.text_size.is_some() && self.kind != BoardItemKind::Note {
            return Err(invalid("only notes have a text size"));
        }
        if self.made_by.is_some()
            && !(matches!(
                self.kind,
                BoardItemKind::Note | BoardItemKind::Text | BoardItemKind::Beat
            ) || (self.kind == BoardItemKind::SceneFrame && self.scene_id.is_none()))
        {
            return Err(invalid(
                "only notes, text, beats and draft frames can be marked as placed by an agent",
            ));
        }
        Ok(())
    }
}

impl PlanningBoard {
    /// The board of a project that has never been edited.
    pub fn empty(project_id: Uuid) -> Self {
        Self {
            schema: PLANNING_BOARD_SCHEMA.into(),
            project_id,
            board_revision: 0,
            next_seq: 1,
            layout_mode: BoardLayoutMode::Freeform,
            structured_view: BoardStructuredView::ByScene,
            items: Vec::new(),
            arrows: Vec::new(),
        }
    }

    pub fn validate(&self) -> Result<()> {
        if self.schema != PLANNING_BOARD_SCHEMA {
            return Err(invalid("unsupported schema"));
        }
        if self.project_id.is_nil() {
            return Err(invalid("project id must not be nil"));
        }
        if self.items.len() > PLANNING_BOARD_MAX_ITEMS {
            return Err(invalid("too many items"));
        }
        if self.arrows.len() > PLANNING_BOARD_MAX_ARROWS {
            return Err(invalid("too many arrows"));
        }
        let mut ids = HashSet::with_capacity(self.items.len() + self.arrows.len());
        let mut seqs = HashSet::with_capacity(self.items.len());
        let mut frames = HashMap::new();
        for item in &self.items {
            item.validate_fields()?;
            if !ids.insert(item.id) {
                return Err(invalid("item and arrow ids must be unique"));
            }
            if item.seq >= self.next_seq || !seqs.insert(item.seq) {
                return Err(invalid(
                    "item sequence numbers must be unique and below next_seq",
                ));
            }
            if item.kind == BoardItemKind::SceneFrame {
                frames.insert(item.id, item.scene_id);
            }
        }
        for item in &self.items {
            if let Some(parent) = item.parent
                && !frames.contains_key(&parent)
            {
                return Err(invalid(
                    "an item parent must be a scene frame on this board",
                ));
            }
        }
        let mut pairs = HashSet::with_capacity(self.arrows.len());
        let mut relations: HashMap<(Uuid, Uuid), BoardArrowKind> = HashMap::new();
        let mut parts = PartGroups::default();
        for arrow in &self.arrows {
            if arrow.id.is_nil() || !ids.insert(arrow.id) {
                return Err(invalid("item and arrow ids must be unique"));
            }
            if !text_fits(&arrow.label) {
                return Err(invalid("arrow label is too long"));
            }
            if let Some(bend) = arrow.bend
                && (bend.x.unsigned_abs() > PLANNING_BOARD_MAX_BEND
                    || bend.y.unsigned_abs() > PLANNING_BOARD_MAX_BEND)
            {
                return Err(invalid("an arrow bends too far"));
            }
            if arrow.from == arrow.to
                || !frames.contains_key(&arrow.from)
                || !frames.contains_key(&arrow.to)
            {
                return Err(invalid("arrows connect two different scene frames"));
            }
            if !pairs.insert((arrow.from, arrow.to)) {
                return Err(invalid(
                    "two scene frames can have only one arrow per direction",
                ));
            }
            // One relation per pair of frames; only `then` may go both ways.
            let unordered = if arrow.from < arrow.to {
                (arrow.from, arrow.to)
            } else {
                (arrow.to, arrow.from)
            };
            if let Some(known) = relations.insert(unordered, arrow.kind)
                && (known != arrow.kind || arrow.kind != BoardArrowKind::Then)
            {
                return Err(invalid("two scene frames can have only one relation"));
            }
            if arrow.kind == BoardArrowKind::SameScene {
                parts.join(arrow.from, arrow.to);
            }
        }
        // The parts of one scene belong to at most one project scene.
        let mut group_scene: HashMap<Uuid, Uuid> = HashMap::new();
        for id in parts.members() {
            let Some(Some(scene)) = frames.get(&id) else {
                continue;
            };
            let top = parts.root(id);
            if let Some(other) = group_scene.insert(top, *scene)
                && other != *scene
            {
                return Err(invalid(
                    "two project scenes cannot be parts of the same scene",
                ));
            }
        }
        Ok(())
    }

    /// Run the request's operations in order on a copy. Nothing changes unless
    /// every operation applies and the result validates as a whole.
    pub fn apply(
        &self,
        request: &PlanningBoardApplyRequest,
    ) -> std::result::Result<PlanningBoard, PlanningBoardError> {
        if request.project_id != self.project_id {
            return Err(invalid("the request belongs to another project").into());
        }
        if request.expected_board_revision != self.board_revision {
            return Err(PlanningBoardError::Conflict {
                expected: request.expected_board_revision,
                actual: self.board_revision,
            });
        }
        if request.ops.is_empty() {
            return Err(invalid("an edit needs at least one operation").into());
        }
        if request.ops.len() > PLANNING_BOARD_MAX_OPS_PER_APPLY {
            return Err(invalid("too many operations in one edit").into());
        }
        self.validate()?;
        let mut next = self.clone();
        for op in &request.ops {
            next.apply_op(op)?;
        }
        next.board_revision = next
            .board_revision
            .checked_add(1)
            .ok_or_else(|| invalid("board revision overflowed"))?;
        next.validate()?;
        Ok(next)
    }

    fn apply_op(&mut self, op: &BoardOp) -> Result<()> {
        match op {
            BoardOp::PutItem { item } => {
                if let Some(existing) = self.items.iter_mut().find(|e| e.id == item.id) {
                    *existing = item.clone();
                } else {
                    if item.seq < self.next_seq {
                        return Err(invalid(
                            "a new item needs a sequence number of at least next_seq",
                        ));
                    }
                    self.next_seq = item
                        .seq
                        .checked_add(1)
                        .ok_or_else(|| invalid("item sequence number overflowed"))?;
                    self.items.push(item.clone());
                }
            }
            BoardOp::RemoveItem { id } => {
                let index = self
                    .items
                    .iter()
                    .position(|item| item.id == *id)
                    .ok_or_else(|| invalid("the item to remove is not on the board"))?;
                let removed = self.items.remove(index);
                if removed.kind == BoardItemKind::SceneFrame {
                    self.arrows
                        .retain(|arrow| arrow.from != removed.id && arrow.to != removed.id);
                    for item in &mut self.items {
                        if item.parent == Some(removed.id) {
                            item.parent = None;
                        }
                    }
                }
            }
            BoardOp::PutArrow { arrow } => {
                if let Some(existing) = self.arrows.iter_mut().find(|e| e.id == arrow.id) {
                    *existing = arrow.clone();
                } else {
                    self.arrows.push(arrow.clone());
                }
            }
            BoardOp::RemoveArrow { id } => {
                let index = self
                    .arrows
                    .iter()
                    .position(|arrow| arrow.id == *id)
                    .ok_or_else(|| invalid("the arrow to remove is not on the board"))?;
                self.arrows.remove(index);
            }
            BoardOp::SetLayout {
                layout_mode,
                structured_view,
            } => {
                self.layout_mode = *layout_mode;
                self.structured_view = *structured_view;
            }
        }
        Ok(())
    }
}

/// Union-find over frames joined by `same_scene` arrows.
#[derive(Default)]
struct PartGroups {
    parent: HashMap<Uuid, Uuid>,
}

impl PartGroups {
    fn root(&self, id: Uuid) -> Uuid {
        let mut at = id;
        while let Some(&next) = self.parent.get(&at) {
            if next == at {
                break;
            }
            at = next;
        }
        at
    }

    fn join(&mut self, a: Uuid, b: Uuid) {
        let (ra, rb) = (self.root(a), self.root(b));
        self.parent.entry(ra).or_insert(ra);
        self.parent.entry(rb).or_insert(rb);
        if ra != rb {
            self.parent.insert(rb, ra);
        }
    }

    fn members(&self) -> Vec<Uuid> {
        let mut ids: Vec<Uuid> = self.parent.keys().copied().collect();
        ids.sort();
        ids
    }
}

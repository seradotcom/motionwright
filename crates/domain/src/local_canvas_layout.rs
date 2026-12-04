use crate::{
    CanvasTransform, CoordinateSpace, CreativeEdit, CreativePatch, DomainError, Project,
    ProposalScope, ProposalSet, RendererKind, Result, ScopedCanvasEdit,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CanvasLayoutTemplate {
    Comparison,
    Sequence,
    Focus,
}

impl CanvasLayoutTemplate {
    fn slots(self) -> [[f64; 4]; 3] {
        match self {
            Self::Comparison => [
                [100., 100., 780., 640.],
                [1040., 100., 780., 640.],
                [630., 800., 660., 180.],
            ],
            Self::Sequence => [
                [100., 280., 480., 500.],
                [720., 280., 480., 500.],
                [1340., 280., 480., 500.],
            ],
            Self::Focus => [
                [100., 120., 1100., 840.],
                [1300., 120., 500., 360.],
                [1300., 600., 500., 360.],
            ],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CanvasLayout {
    pub scene_id: Uuid,
    pub beat_id: Uuid,
    pub node_ids: [Uuid; 3],
    pub template: CanvasLayoutTemplate,
}

impl CanvasLayout {
    fn patch(&self, project: &Project, rationale: &str) -> Result<CreativePatch> {
        let scene = project
            .scenes
            .iter()
            .find(|scene| scene.id == self.scene_id)
            .ok_or_else(|| DomainError::NotFound(format!("scene:{}", self.scene_id)))?;
        if scene.renderer != RendererKind::MotionCanvas
            || !scene.beats.iter().any(|beat| beat.id == self.beat_id)
            || scene.nodes.iter().any(|node| {
                node.relations
                    .iter()
                    .any(|relation| self.node_ids.contains(&relation.target_id))
            })
        {
            return Err(DomainError::Invalid(
                "a visual alternative needs an authored Motion Canvas beat and independent objects"
                    .into(),
            ));
        }
        let mut edits = Vec::with_capacity(self.node_ids.len());
        for (id, [x, y, width, height]) in self.node_ids.iter().zip(self.template.slots()) {
            let node = scene
                .nodes
                .iter()
                .find(|node| node.id == *id)
                .ok_or_else(|| DomainError::NotFound(format!("node:{id}")))?;
            if node.parent_id.is_some()
                || node.coordinate_space != CoordinateSpace::ProjectPixels
                || !matches!(node.kind.as_str(), "shape" | "rectangle" | "circle")
                || !node.keyframes.is_empty()
                || !node.relations.is_empty()
                || node.rotation_deg != 0.0
                || node.opacity <= 0.0
                || node.width < 1.0
                || node.height < 1.0
            {
                return Err(DomainError::Invalid(
                    "visual alternatives need independent visible static shapes".into(),
                ));
            }
            let scale = (width / node.width).min(height / node.height);
            let fitted_width = node.width * scale;
            let fitted_height = node.height * scale;
            edits.push(ScopedCanvasEdit::Transform {
                node_id: *id,
                transform: CanvasTransform {
                    x: x + (width - fitted_width) / 2.0,
                    y: y + (height - fitted_height) / 2.0,
                    width: fitted_width,
                    height: fitted_height,
                    rotation_deg: node.rotation_deg,
                    opacity: node.opacity,
                },
            });
        }
        Ok(CreativePatch {
            scene_id: self.scene_id,
            base_revision: project.revision,
            rationale: rationale.into(),
            edits,
        })
    }
}

impl ProposalSet {
    pub(crate) fn canvas_layout(&self) -> Option<&CanvasLayout> {
        if let [CreativeEdit::CanvasLayout { layout }] = self.proposals.first()?.edits.as_slice() {
            Some(layout)
        } else {
            None
        }
    }

    pub(crate) fn validate_canvas_layout_round(&self) -> Result<()> {
        if !self.proposals.iter().any(|proposal| {
            proposal
                .edits
                .iter()
                .any(|edit| matches!(edit, CreativeEdit::CanvasLayout { .. }))
        }) {
            return Ok(());
        }
        let invalid =
            || DomainError::Invalid("invalid visual layout round, source or budget".into());
        let base = self.canvas_layout().ok_or_else(invalid)?;
        if self.story_order_source.is_some()
            || self.scope
                != (ProposalScope::Scene {
                    scene_id: base.scene_id,
                })
            || !matches!(self.search_budget.candidates, 2 | 3)
            || self.search_budget.model_calls != 0
            || self.search_budget.max_tokens != 0
            || self.proposals.len() > usize::from(self.search_budget.candidates)
            || base.scene_id.is_nil()
            || base.beat_id.is_nil()
            || base.node_ids.iter().any(Uuid::is_nil)
            || HashSet::from(base.node_ids).len() != 3
        {
            return Err(invalid());
        }
        let mut templates = HashSet::new();
        for proposal in &self.proposals {
            let [CreativeEdit::CanvasLayout { layout }] = proposal.edits.as_slice() else {
                return Err(invalid());
            };
            if layout.scene_id != base.scene_id
                || layout.beat_id != base.beat_id
                || layout.node_ids != base.node_ids
                || !templates.insert(layout.template)
            {
                return Err(invalid());
            }
        }
        Ok(())
    }
}

impl Project {
    pub(crate) fn admit_canvas_layouts(&self, set: &ProposalSet) -> Result<()> {
        if set.canvas_layout().is_none() {
            return Ok(());
        }
        for proposal in &set.proposals {
            if let [CreativeEdit::CanvasLayout { layout }] = proposal.edits.as_slice() {
                let preview =
                    self.preview_creative_patch(&layout.patch(self, &proposal.rationale)?)?;
                if preview.before == preview.after {
                    return Err(DomainError::Invalid(
                        "the visual layout already matches the saved objects".into(),
                    ));
                }
            }
        }
        Ok(())
    }

    pub(crate) fn materialize_canvas_layout(
        &mut self,
        set_id: Uuid,
        proposal_id: Uuid,
        branch_id: Uuid,
        name: &str,
    ) -> Result<()> {
        let set = self
            .proposal_sets
            .iter()
            .find(|set| set.id == set_id)
            .ok_or_else(|| DomainError::NotFound(format!("proposal-set:{set_id}")))?;
        if set.base_revision.checked_add(2) != Some(self.revision)
            || set.selected != Some(proposal_id)
        {
            return Err(DomainError::Invalid(
                "choose the current visual alternative before creating a branch".into(),
            ));
        }
        let proposal = set
            .proposals
            .iter()
            .find(|proposal| proposal.id == proposal_id)
            .ok_or_else(|| DomainError::NotFound(format!("proposal:{proposal_id}")))?;
        let [CreativeEdit::CanvasLayout { layout }] = proposal.edits.as_slice() else {
            return Err(DomainError::Invalid(
                "the chosen proposal does not contain a visual layout".into(),
            ));
        };
        self.validate_proposal_branch_identity(branch_id, name)?;
        let patch = layout.patch(self, &proposal.rationale)?;
        let mut derived = self.clone();
        derived.apply_creative_patch(&patch)?;
        self.save_inactive_proposal_branch(&derived, branch_id, name, set_id, proposal_id)
    }
}

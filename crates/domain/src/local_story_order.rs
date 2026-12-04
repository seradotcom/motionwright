use crate::{
    Branch, BranchWorkspace, Change, CreativeBranchOrigin, CreativeDecision, CreativeEdit,
    DomainError, LocalStoryOrderSource, Project, ProposalSet, Result, StoryOrderChoice,
    UtcTimestamp,
};
use uuid::Uuid;

impl Project {
    fn proposed_story_move(
        &self,
        source: &LocalStoryOrderSource,
        order: &[Uuid],
    ) -> Result<Change> {
        let invalid = || {
            DomainError::Invalid("story order does not match its authored scene and beat".into())
        };
        let from = self
            .scenes
            .iter()
            .position(|scene| {
                scene.id == source.scene_id
                    && scene.beats.iter().any(|beat| beat.id == source.beat_id)
            })
            .ok_or_else(invalid)?;
        let remaining: Vec<_> = self
            .scenes
            .iter()
            .map(|scene| scene.id)
            .filter(|id| *id != source.scene_id)
            .collect();
        let context = remaining
            .iter()
            .position(|id| *id == source.context_scene_id)
            .ok_or_else(invalid)?;
        let evidence = remaining
            .iter()
            .position(|id| *id == source.evidence_scene_id)
            .ok_or_else(invalid)?;
        let to = order
            .iter()
            .position(|id| *id == source.scene_id)
            .ok_or_else(invalid)?;
        if context >= evidence
            || to == from
            || ![context, evidence, evidence + 1].contains(&to)
            || order.len() != self.scenes.len()
            || order
                .iter()
                .copied()
                .filter(|id| *id != source.scene_id)
                .ne(remaining)
        {
            return Err(invalid());
        }
        Ok(Change::MoveScene {
            scene_id: source.scene_id,
            to_index: to,
        })
    }

    pub(crate) fn admit_local_story_orders(&self, offer: &ProposalSet) -> Result<()> {
        let Some(source) = offer.story_order_source.as_ref() else {
            return Ok(());
        };
        for proposal in &offer.proposals {
            let [CreativeEdit::SceneOrder { scene_ids }] = proposal.edits.as_slice() else {
                return Err(DomainError::Invalid(
                    "a local story candidate must contain one scene order".into(),
                ));
            };
            let movement = self.proposed_story_move(source, scene_ids)?;
            let mut projected = self.clone();
            projected.apply_change(&movement)?;
        }
        Ok(())
    }

    pub(crate) fn select_local_proposal_with_reason(
        &mut self,
        visual: bool,
        choice: StoryOrderChoice,
        decision_id: Uuid,
        author: &str,
        rationale: &str,
    ) -> Result<()> {
        let StoryOrderChoice {
            proposal_set_id: set_id,
            proposal_id,
            ..
        } = choice;
        let offer = self
            .proposal_sets
            .iter()
            .find(|offer| offer.id == set_id)
            .ok_or_else(|| DomainError::NotFound(format!("proposal-set:{set_id}")))?;
        let (scene_id, label) = if visual {
            offer
                .canvas_layout()
                .map(|layout| (layout.scene_id, "visual layout"))
        } else {
            offer
                .story_order_source
                .as_ref()
                .map(|source| (source.scene_id, "story order"))
        }
        .ok_or_else(|| {
            DomainError::Invalid("the offer has no matching local proposal source".into())
        })?;
        if offer.selected.is_some() {
            return Err(DomainError::Invalid(
                "the local proposal is already selected".into(),
            ));
        }
        if choice.rejected.len() > 2
            || choice.rejected.iter().any(|rejection| {
                !offer
                    .proposals
                    .iter()
                    .any(|proposal| proposal.id == rejection.proposal_id)
            })
        {
            return Err(DomainError::Invalid(
                "a rejected proposal does not belong to this offer".into(),
            ));
        }
        let picked = offer
            .proposals
            .iter()
            .find(|proposal| proposal.id == proposal_id)
            .ok_or_else(|| DomainError::NotFound(format!("proposal:{proposal_id}")))?;
        let decision = CreativeDecision {
            id: decision_id,
            scene_id,
            author: author.to_owned(),
            decision: format!("Selected {label}: {}", picked.title),
            rationale: rationale.to_owned(),
            story_order_choice: (!visual).then(|| choice.clone()),
            canvas_layout_choice: visual.then_some(choice),
        };
        let mut candidate = self.clone();
        candidate.select_saved_proposal(set_id, proposal_id)?;
        candidate.append_creative_decision(&decision)?;
        candidate.validate()?;
        *self = candidate;
        Ok(())
    }

    pub(crate) fn materialize_story_order(
        &mut self,
        set_id: Uuid,
        proposal_id: Uuid,
        branch_id: Uuid,
        name: &str,
    ) -> Result<()> {
        let offer = self
            .proposal_sets
            .iter()
            .find(|offer| offer.id == set_id)
            .ok_or_else(|| DomainError::NotFound(format!("proposal-set:{set_id}")))?;
        if offer.base_revision.checked_add(2) != Some(self.revision)
            || offer.selected != Some(proposal_id)
        {
            return Err(DomainError::Invalid(
                "choose the current local story order before creating a branch".into(),
            ));
        }
        let source = offer.story_order_source.as_ref().ok_or_else(|| {
            DomainError::Invalid("the selected proposal has no local story order source".into())
        })?;
        let proposal = offer
            .proposals
            .iter()
            .find(|proposal| proposal.id == proposal_id)
            .ok_or_else(|| DomainError::NotFound(format!("proposal:{proposal_id}")))?;
        let [CreativeEdit::SceneOrder { scene_ids }] = proposal.edits.as_slice() else {
            return Err(DomainError::Invalid(
                "a local story candidate must contain one scene order".into(),
            ));
        };
        self.validate_proposal_branch_identity(branch_id, name)?;
        let change = self.proposed_story_move(source, scene_ids)?;
        let mut derived = self.clone();
        derived.apply_change(&change)?;
        self.save_inactive_proposal_branch(&derived, branch_id, name, set_id, proposal_id)
    }

    pub(crate) fn validate_proposal_branch_identity(
        &self,
        branch_id: Uuid,
        name: &str,
    ) -> Result<()> {
        if branch_id.is_nil()
            || name.trim().is_empty()
            || name.len() > 120
            || name.chars().any(char::is_control)
            || self.branches.len() >= 256
            || self.branch_workspaces.len() >= 256
            || self
                .branches
                .iter()
                .any(|branch| branch.id == branch_id || branch.name.eq_ignore_ascii_case(name))
        {
            return Err(DomainError::Invalid(
                "candidate branch identity or name is invalid or already used".into(),
            ));
        }
        Ok(())
    }

    pub(crate) fn save_inactive_proposal_branch(
        &mut self,
        derived: &Project,
        branch_id: Uuid,
        name: &str,
        proposal_set_id: Uuid,
        proposal_id: Uuid,
    ) -> Result<()> {
        let mut result = self.clone();
        result.branches.push(Branch {
            id: branch_id,
            name: name.into(),
            parent_branch: Some(self.active_branch),
            base_revision: self.revision,
            head_revision: self.revision,
            protected: false,
            created_at: UtcTimestamp::now(),
            creative_origin: Some(CreativeBranchOrigin::SelectedProposal {
                proposal_set_id,
                proposal_id,
            }),
        });
        result.branch_workspaces.push(BranchWorkspace {
            branch_id,
            base_revision: self.revision,
            base_state: self.capture_branch_state(),
            current_state: derived.capture_branch_state(),
        });
        result.validate()?;
        *self = result;
        Ok(())
    }
}

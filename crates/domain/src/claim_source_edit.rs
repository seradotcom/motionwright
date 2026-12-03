//! In-place claim identity with an exact reviewed preimage.
//! The existing Project/Store revision and receipt remain the write authority.
use crate::{
    BranchState, Brief, Claim, CreativeReview, DomainError, GraphCausalBasis, GraphContent,
    GraphSubjectRef, GraphTargetBinding, LockKind, Narrative, ProductionDesign, Project, Result,
    RetiredClaim, ReviewKind, ReviewStatus, SourceReference,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClaimEditableFields {
    pub text: String,
    #[serde(deserialize_with = "required_option")]
    pub source: Option<SourceReference>,
    pub context: String,
    #[serde(deserialize_with = "required_option")]
    pub source_revision: Option<String>,
}

// Replacement and preimage are complete records: null is an explicit value,
// while an omitted nullable field must never silently remove source provenance.
fn required_option<'de, D, T>(deserializer: D) -> std::result::Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

impl From<&Claim> for ClaimEditableFields {
    fn from(claim: &Claim) -> Self {
        Self {
            text: claim.text.clone(),
            source: claim.source.clone(),
            context: claim.context.clone(),
            source_revision: claim.source_revision.clone(),
        }
    }
}

impl Project {
    fn ensure_claim_retirement_scopes_unlocked(&self, claim_id: Uuid) -> Result<()> {
        self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
        self.ensure_unlocked(&format!("claim:{claim_id}"), &[LockKind::Content])?;
        for beat in self
            .narrative
            .beats
            .iter()
            .filter(|beat| beat.claim_ids.contains(&claim_id))
        {
            let beat_id = beat.id;
            self.ensure_unlocked(&format!("narrative-beat:{beat_id}"), &[LockKind::Content])?;
            self.ensure_unlocked(&format!("beat:{beat_id}"), &[LockKind::Content])?;
            if self
                .narrative
                .protected_sections
                .iter()
                .any(|section| section.beat_id == beat_id)
            {
                return Err(DomainError::Locked(format!(
                    "protected-section:narrative-beat:{beat_id} must be explicitly released before retiring its claim"
                )));
            }
        }
        if let Some(plan) = &self.production_design.plan {
            for shot in plan
                .shots
                .iter()
                .filter(|shot| shot.claim_ids.contains(&claim_id))
            {
                self.ensure_unlocked(&format!("scene:{}", shot.scene_id), &[LockKind::Content])?;
            }
        }
        Ok(())
    }

    pub(crate) fn retire_claim(
        &mut self,
        claim_id: Uuid,
        expected: &ClaimEditableFields,
        reason: &str,
    ) -> Result<()> {
        self.ensure_claim_retirement_scopes_unlocked(claim_id)?;
        let index = self
            .brief
            .claims
            .iter()
            .position(|claim| claim.id == claim_id)
            .ok_or_else(|| DomainError::NotFound(format!("active claim:{claim_id}")))?;
        if ClaimEditableFields::from(&self.brief.claims[index]) != *expected {
            return Err(DomainError::Invalid(
                "claim retirement preimage differs from the current claim".into(),
            ));
        }
        let mut candidate = self.clone();
        let claim = candidate.brief.claims.remove(index);
        candidate.brief.retired_claims.push(RetiredClaim {
            claim,
            reason: reason.to_owned(),
        });
        for beat in &mut candidate.narrative.beats {
            beat.claim_ids.retain(|id| *id != claim_id);
        }
        if let Some(plan) = &mut candidate.production_design.plan {
            let mut affected = false;
            for shot in &mut plan.shots {
                let original_count = shot.claim_ids.len();
                shot.claim_ids.retain(|id| *id != claim_id);
                affected |= shot.claim_ids.len() != original_count;
            }
            if affected {
                plan.approval = None;
            }
        }
        self.ensure_claim_reviews_can_retire(claim_id, |review| {
            candidate.review_of_archived_unreferenced_claim(review)
        })?;
        candidate.validate()?;
        *self = candidate;
        Ok(())
    }

    pub(crate) fn ensure_claim_retirement_merge(
        &self,
        before: &Brief,
        merged: &BranchState,
    ) -> Result<()> {
        let after = &merged.brief;
        if before
            .retired_claims
            .iter()
            .any(|retired| !after.retired_claims.contains(retired))
        {
            return Err(DomainError::Invalid(
                "a branch merge cannot erase or rewrite a retired claim".into(),
            ));
        }
        for retired in &after.retired_claims {
            if let Some(active) = before
                .claims
                .iter()
                .find(|claim| claim.id == retired.claim.id)
            {
                if active != &retired.claim {
                    return Err(DomainError::Invalid(
                        "review the current claim before merging its retirement".into(),
                    ));
                }
                self.ensure_claim_retirement_scopes_unlocked(active.id)?;
                self.ensure_claim_reviews_can_retire(active.id, |review| {
                    self.review_of_archived_claim_in(
                        review,
                        after,
                        &merged.narrative,
                        &merged.production_design,
                    )
                })?;
            }
        }
        Ok(())
    }

    fn ensure_claim_reviews_can_retire(
        &self,
        claim_id: Uuid,
        remains_historical: impl Fn(&CreativeReview) -> bool,
    ) -> Result<()> {
        let resource = format!("claim:{claim_id}");
        let mut reviews = self
            .reviews
            .iter()
            .filter(|review| {
                review.anchor.resource == resource
                    && review.anchor.branch_id == self.active_branch
                    && review.anchor.claim_binding_sha256.is_some()
                    && matches!(
                        review.status,
                        ReviewStatus::Open | ReviewStatus::NeedsRecheck
                    )
                    && !remains_historical(review)
            })
            .peekable();
        if reviews.peek().is_some() {
            let binding = self.claim_review_binding(&resource)?;
            if reviews.any(|review| review.anchor.claim_binding_sha256 == binding) {
                return Err(DomainError::Invalid(
                    "Resolve the pending claim review before retiring its claim".into(),
                ));
            }
        }
        Ok(())
    }

    pub(crate) fn review_of_archived_unreferenced_claim(&self, review: &CreativeReview) -> bool {
        self.review_of_archived_claim_in(
            review,
            &self.brief,
            &self.narrative,
            &self.production_design,
        )
    }

    fn review_of_archived_claim_in(
        &self,
        review: &CreativeReview,
        brief: &Brief,
        narrative: &Narrative,
        design: &ProductionDesign,
    ) -> bool {
        let anchor = &review.anchor;
        if review.kind != ReviewKind::Editorial
            || anchor.branch_id != self.active_branch
            || anchor.start.is_some()
            || anchor.end.is_some()
            || anchor.locale.is_some()
            || anchor.profile_id.is_some()
            || !anchor.claim_binding_sha256.as_ref().is_some_and(|digest| {
                digest.len() == 64
                    && digest
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            })
        {
            return false;
        }
        let Some(claim_id) = anchor
            .resource
            .strip_prefix("claim:")
            .and_then(|id| Uuid::parse_str(id).ok())
        else {
            return false;
        };
        if anchor.resource != format!("claim:{claim_id}")
            || !brief
                .retired_claims
                .iter()
                .any(|entry| entry.claim.id == claim_id)
            || brief.claims.iter().any(|claim| claim.id == claim_id)
            || narrative
                .beats
                .iter()
                .any(|beat| beat.claim_ids.contains(&claim_id))
            || design.plan.as_ref().is_some_and(|plan| {
                plan.shots
                    .iter()
                    .any(|shot| shot.claim_ids.contains(&claim_id))
            })
            || design
                .captures
                .iter()
                .any(|capture| capture.claim_id == claim_id)
        {
            return false;
        }
        !design.semantic_graphs.iter().any(|graph| {
            matches!(&graph.subject_ref, GraphSubjectRef::Claim { claim_id: linked, .. } if *linked == claim_id)
                || graph.content.vertices().iter().any(|vertex| {
                    matches!(&vertex.target, Some(GraphTargetBinding::Claim { claim_id: linked, .. }) if *linked == claim_id)
                })
                || matches!(&graph.content, GraphContent::CausalDiagram { edges, .. }
                    if edges.iter().any(|edge| {
                        matches!(&edge.basis, GraphCausalBasis::ClaimReference { claim_id: linked, .. } if *linked == claim_id)
                    }))
        })
    }

    pub(crate) fn update_claim_source(
        &mut self,
        claim_id: Uuid,
        expected: &ClaimEditableFields,
        replacement: &ClaimEditableFields,
    ) -> Result<()> {
        self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
        self.ensure_unlocked(&format!("claim:{claim_id}"), &[LockKind::Content])?;
        let index = self
            .brief
            .claims
            .iter()
            .position(|claim| claim.id == claim_id)
            .ok_or_else(|| DomainError::NotFound(format!("claim:{claim_id}")))?;
        if ClaimEditableFields::from(&self.brief.claims[index]) != *expected {
            return Err(DomainError::Invalid(
                "claim source edit preimage differs from the current claim".into(),
            ));
        }
        if expected == replacement {
            return Err(DomainError::Invalid(
                "claim source edit has no changes".into(),
            ));
        }
        // Asset references need this project's context; the general claim
        // validator only checks the source's wire shape.
        if let Some(SourceReference::Asset { asset_id }) = &replacement.source
            && !self.assets.iter().any(|asset| asset.id == *asset_id)
        {
            return Err(DomainError::NotFound(format!("asset:{asset_id}")));
        }
        if let Some(SourceReference::ProjectRevision { revision }) = &replacement.source
            && *revision > self.revision
        {
            return Err(DomainError::Invalid(
                "claim source revision must exist in the authored project".into(),
            ));
        }
        let mut candidate = self.clone();
        candidate
            .production_design
            .retain_capture_claim_preimage(&self.brief.claims[index]);
        candidate.brief.claims[index] = Claim {
            id: claim_id,
            text: replacement.text.clone(),
            source: replacement.source.clone(),
            context: replacement.context.clone(),
            source_revision: replacement.source_revision.clone(),
        };
        // Validate before publishing any field. This includes existing asset
        // references, branch invariants and immutable capture-to-claim links.
        candidate.validate()?;
        *self = candidate;
        Ok(())
    }
}

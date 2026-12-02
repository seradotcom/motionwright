use crate::{DomainError, LockKind, Project, Result, Scene};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};
use uuid::Uuid;

const MAX_RECORDS: usize = 10_000;
const MAX_APPEARANCES_PER_SCENE: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Concept {
    pub id: Uuid,
    pub meaning: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConceptRepresentation {
    pub id: Uuid,
    pub concept_id: Uuid,
    pub label: String,
}

/// The saved editorial association of a Canvas object in one scene.
/// It makes no assertion about topology, pixels or a renderer transition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConceptAppearance {
    pub id: Uuid,
    pub concept_id: Uuid,
    pub representation_id: Uuid,
    pub scene_id: Uuid,
    pub node_id: Uuid,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConceptContinuity {
    pub concepts: Vec<Concept>,
    pub representations: Vec<ConceptRepresentation>,
    pub appearances: Vec<ConceptAppearance>,
}

fn require(condition: bool, message: &str) -> Result<()> {
    if !condition {
        return Err(DomainError::Invalid(message.into()));
    }
    Ok(())
}

fn text_is_bounded(value: &str, bytes: usize) -> bool {
    !value.trim().is_empty() && value.len() <= bytes && !value.chars().any(char::is_control)
}

impl ConceptContinuity {
    pub(crate) fn is_empty(&self) -> bool {
        self.concepts.is_empty() && self.representations.is_empty() && self.appearances.is_empty()
    }

    pub(crate) fn validate(&self) -> Result<()> {
        require(
            self.concepts.len() <= MAX_RECORDS
                && self.representations.len() <= MAX_RECORDS
                && self.appearances.len() <= MAX_RECORDS,
            "concept continuity record budget exceeded",
        )?;
        let mut ids = HashSet::new();
        let mut concept_ids = HashSet::new();
        for concept in &self.concepts {
            require(
                !concept.id.is_nil()
                    && ids.insert(concept.id)
                    && text_is_bounded(&concept.meaning, 1024),
                "invalid or duplicate concept",
            )?;
            concept_ids.insert(concept.id);
        }

        let mut representation_owners = HashMap::new();
        for representation in &self.representations {
            require(
                !representation.id.is_nil()
                    && ids.insert(representation.id)
                    && concept_ids.contains(&representation.concept_id)
                    && text_is_bounded(&representation.label, 256),
                "invalid, duplicate or unbound concept representation",
            )?;
            representation_owners.insert(representation.id, representation.concept_id);
        }

        let mut scene_counts = HashMap::new();
        let mut nodes = HashSet::new();
        for appearance in &self.appearances {
            let count = scene_counts.entry(appearance.scene_id).or_insert(0);
            *count += 1;
            require(
                !appearance.id.is_nil()
                    && ids.insert(appearance.id)
                    && !appearance.scene_id.is_nil()
                    && !appearance.node_id.is_nil()
                    && nodes.insert((appearance.scene_id, appearance.node_id))
                    && *count <= MAX_APPEARANCES_PER_SCENE
                    && representation_owners.get(&appearance.representation_id)
                        == Some(&appearance.concept_id),
                "invalid, duplicate or unbound concept appearance",
            )?;
        }
        Ok(())
    }

    pub(crate) fn validate_nodes(&self, scenes: &[Scene]) -> Result<()> {
        let mut missing: HashSet<_> = self
            .appearances
            .iter()
            .map(|appearance| (appearance.scene_id, appearance.node_id))
            .collect();
        let required_scenes: HashSet<_> = missing.iter().map(|(scene, _)| *scene).collect();
        for scene in scenes
            .iter()
            .filter(|scene| required_scenes.contains(&scene.id))
        {
            for node in &scene.nodes {
                missing.remove(&(scene.id, node.id));
            }
        }
        require(
            missing.is_empty(),
            "a concept appearance needs an existing Canvas object in its own scene",
        )
    }
}

impl Project {
    pub(crate) fn ensure_concept_continuity_unlocked(
        &self,
        before: Option<&ConceptContinuity>,
        after: Option<&ConceptContinuity>,
    ) -> Result<()> {
        if before == after {
            return Ok(());
        }
        self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
        let empty = ConceptContinuity::default();
        let before = before.unwrap_or(&empty);
        let after = after.unwrap_or(&empty);
        let old_concepts: HashMap<_, _> =
            before.concepts.iter().map(|item| (item.id, item)).collect();
        let new_concepts: HashMap<_, _> =
            after.concepts.iter().map(|item| (item.id, item)).collect();
        let old_representations: HashMap<_, _> = before
            .representations
            .iter()
            .map(|item| (item.id, item))
            .collect();
        let new_representations: HashMap<_, _> = after
            .representations
            .iter()
            .map(|item| (item.id, item))
            .collect();
        let old_appearances: HashMap<_, _> = before
            .appearances
            .iter()
            .map(|item| (item.id, item))
            .collect();
        let new_appearances: HashMap<_, _> = after
            .appearances
            .iter()
            .map(|item| (item.id, item))
            .collect();

        for representation in &after.representations {
            if let Some(old) = old_representations.get(&representation.id) {
                require(
                    old.concept_id == representation.concept_id,
                    "a representation cannot change its concept identity",
                )?;
            }
        }
        for appearance in &after.appearances {
            if let Some(old) = old_appearances.get(&appearance.id) {
                require(
                    old.concept_id == appearance.concept_id && old.scene_id == appearance.scene_id,
                    "an appearance cannot change its scene or concept identity",
                )?;
            }
        }
        let mut changed_scenes = BTreeSet::new();
        for appearance in &before.appearances {
            if new_appearances.get(&appearance.id) != Some(&appearance)
                || old_concepts.get(&appearance.concept_id)
                    != new_concepts.get(&appearance.concept_id)
                || old_representations.get(&appearance.representation_id)
                    != new_representations.get(&appearance.representation_id)
            {
                changed_scenes.insert(appearance.scene_id);
            }
        }
        for appearance in &after.appearances {
            if !old_appearances.contains_key(&appearance.id) {
                changed_scenes.insert(appearance.scene_id);
            }
        }
        for scene_id in changed_scenes {
            self.ensure_unlocked(&format!("scene:{scene_id}"), &[LockKind::Content])?;
        }
        Ok(())
    }
}

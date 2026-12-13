//! Planning board reads and edits. The board lives beside the project and
//! never creates a project revision, receipt or journal event.
use super::{StorageResult, StudioService};
use motionwright_domain::{PlanningBoard, PlanningBoardApplyRequest};
use uuid::Uuid;

impl StudioService {
    /// The project's board, or its empty board if it was never edited.
    pub fn planning_board(&self, project_id: Uuid) -> StorageResult<PlanningBoard> {
        self.store.lock().planning_board(project_id)
    }

    /// Apply board operations atomically. A stale expected revision returns
    /// `StorageError::BoardConflict` and changes nothing.
    pub fn apply_planning_board(
        &self,
        request: &PlanningBoardApplyRequest,
    ) -> StorageResult<PlanningBoard> {
        self.store.lock().apply_planning_board(request)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::StorageError;
    use motionwright_domain::{BoardLayoutMode, BoardOp, BoardStructuredView, RevisionStamp};

    fn layout(project_id: Uuid, expected: u64) -> PlanningBoardApplyRequest {
        PlanningBoardApplyRequest {
            project_id,
            expected_board_revision: expected,
            ops: vec![BoardOp::SetLayout {
                layout_mode: BoardLayoutMode::Structured,
                structured_view: BoardStructuredView::AllMedia,
            }],
        }
    }

    #[test]
    fn board_edits_leave_the_project_revision_alone() {
        let folder = tempfile::tempdir().unwrap();
        let service = StudioService::open(folder.path().join("motionwright.sqlite3")).unwrap();
        let project = service.create_project("Board").unwrap();
        assert_eq!(
            service.planning_board(project.id).unwrap(),
            PlanningBoard::empty(project.id)
        );
        let board = service
            .apply_planning_board(&layout(project.id, 0))
            .unwrap();
        assert_eq!(board.board_revision, 1);
        assert_eq!(board.layout_mode, BoardLayoutMode::Structured);
        assert_eq!(service.planning_board(project.id).unwrap(), board);
        let after = service.project(project.id).unwrap();
        assert_eq!(RevisionStamp::from(&after), RevisionStamp::from(&project));
        assert_eq!(after, project);

        let stale = service
            .apply_planning_board(&layout(project.id, 0))
            .unwrap_err();
        assert!(matches!(
            stale,
            StorageError::BoardConflict {
                expected: 0,
                actual: 1
            }
        ));
        assert!(stale.to_string().starts_with("Board changed elsewhere"));
        assert_eq!(service.planning_board(project.id).unwrap(), board);
        assert!(matches!(
            service.planning_board(Uuid::new_v4()),
            Err(StorageError::NotFound)
        ));
    }
}

use super::effect_grants::{EffectGrantRegistry, EffectKind, EffectScope};
use super::project_library::{OpenProjectRequest, open_project};
use motionwright_domain::{CaptionFormat, caption_sidecar};
use motionwright_service::StudioService;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{self, Read, Seek, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExportCaptionRequest {
    pub project_id: Uuid,
    pub generation: Uuid,
    pub revision: u64,
    pub profile_id: Uuid,
    pub path: String,
    pub effect_grant: Uuid,
}

#[derive(Debug, Serialize)]
pub struct CaptionExportResponse {
    pub path: String,
    pub cue_count: usize,
    pub project_id: Uuid,
    pub generation: Uuid,
    pub revision: String,
    pub profile_id: Uuid,
    pub sidecar_sha256: String,
    /// Observed after writing; false also covers an unavailable source read.
    pub source_current: bool,
}

/// One desktop effect boundary shared with the opt-in service test transport.
/// Derive the sidecar from the same immutable Project whose stamp was checked.
/// No second project load may substitute a newer caption decision after consent.
pub fn export_caption_sidecar<P>(
    service: &StudioService,
    grants: &EffectGrantRegistry,
    request: ExportCaptionRequest,
    admit_publication: impl FnOnce() -> Result<P, String>,
) -> Result<CaptionExportResponse, String> {
    let project = open_project(service, OpenProjectRequest::latest(request.project_id))?;
    if project.generation != request.generation || project.revision != request.revision {
        return Err(
            "Caption export belongs to a previous creative revision. Reopen the project before exporting."
                .into(),
        );
    }
    grants.consume(
        request.effect_grant,
        EffectKind::DeliverLocal,
        EffectScope::project(request.project_id, request.generation, request.revision),
        request.path.trim(),
    )?;
    let sidecar =
        caption_sidecar(&project, request.profile_id).map_err(|error| error.to_string())?;
    let destination = absolute_caption_path(&request.path, sidecar.format)?;
    let sidecar_sha256 = publish_caption_with(&destination, admit_publication, |file| {
        file.write_all(sidecar.body.as_bytes())
            .map_err(|_| "The caption sidecar could not be fully written.".to_string())?;
        file.sync_all()
            .map_err(|_| "The caption sidecar could not be finalized.".to_string())?;
        // Verify the opened staging file before its final name is published.
        read_written_sidecar(file, sidecar.body.as_bytes())
            .map_err(|_| "The caption sidecar could not be verified.".to_string())
    })?;
    // A later edit cannot invalidate an already written historical sidecar or
    // justify deleting it. Return its exact source even if rechecking fails.
    let source_current = open_project(service, OpenProjectRequest::latest(request.project_id))
        .is_ok_and(|current| {
            current.generation == request.generation && current.revision == request.revision
        });
    Ok(CaptionExportResponse {
        path: destination.display().to_string(),
        cue_count: sidecar.cue_count,
        project_id: project.id,
        generation: project.generation,
        revision: project.revision.to_string(),
        profile_id: request.profile_id,
        sidecar_sha256,
        source_current,
    })
}

fn publish_caption_with<P>(
    destination: &Path,
    admit_publication: impl FnOnce() -> Result<P, String>,
    write_and_verify: impl FnOnce(&mut File) -> Result<String, String>,
) -> Result<String, String> {
    let parent = destination
        .parent()
        .ok_or("Caption export destination has no parent directory.")?;
    if !parent.is_dir() {
        return Err("Caption export directory must already exist.".into());
    }
    let mut staged = tempfile::Builder::new()
        .prefix(".motionwright-caption-")
        .tempfile_in(parent)
        .map_err(|_| "Motionwright could not prepare the caption sidecar.")?;
    let digest = write_and_verify(staged.as_file_mut())?;
    let _permit = admit_publication()?;
    staged.persist_noclobber(destination).map_err(|error| {
        if error.error.kind() == io::ErrorKind::AlreadyExists {
            "Caption export destination already exists; Motionwright will not overwrite it."
        } else {
            "Motionwright could not publish the caption sidecar."
        }
        .to_string()
    })?;
    Ok(digest)
}

fn read_written_sidecar(file: &mut File, expected: &[u8]) -> io::Result<String> {
    file.rewind()?;
    let mut bytes = [0; 16 * 1024];
    let mut sha = Sha256::new();
    for expected_chunk in expected.chunks(bytes.len()) {
        let observed = &mut bytes[..expected_chunk.len()];
        file.read_exact(observed)?;
        if observed != expected_chunk {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "caption bytes changed",
            ));
        }
        sha.update(observed);
    }
    if file.read(&mut [0])? != 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "caption file grew",
        ));
    }
    Ok(format!("{:x}", sha.finalize()))
}

fn absolute_caption_path(value: &str, format: CaptionFormat) -> Result<PathBuf, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("Choose an absolute caption sidecar path.".into());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("Caption sidecar paths must be absolute.".into());
    }
    let expected = match format {
        CaptionFormat::WebVtt => "vtt",
        CaptionFormat::SubRip => "srt",
    };
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if extension != expected {
        return Err(format!(
            "Caption sidecar must use the .{expected} extension."
        ));
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_caption_write_leaves_no_final_sidecar() {
        let root = tempfile::tempdir().unwrap();
        let destination = root.path().join("captions.vtt");
        let failure = publish_caption_with(
            &destination,
            || Ok(()),
            |file| {
                file.write_all(b"WEBVTT\n\npartial cue").unwrap();
                Err("Controlled write failure".to_owned())
            },
        );
        assert_eq!(failure.unwrap_err(), "Controlled write failure");
        assert!(!destination.exists(), "Partial captions were published");
        assert_eq!(root.path().read_dir().unwrap().count(), 0);
    }

    #[test]
    fn revoked_owner_cannot_publish_a_verified_caption_sidecar() {
        let root = tempfile::tempdir().unwrap();
        let destination = root.path().join("captions.vtt");
        let expected = b"WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nExample\n";
        let verified = std::cell::Cell::new(false);
        let failure = publish_caption_with(
            &destination,
            || {
                assert!(verified.get());
                assert!(!destination.exists());
                Err::<(), _>("The desktop owner is unavailable.".into())
            },
            |file| {
                file.write_all(expected).unwrap();
                file.sync_all().unwrap();
                let digest = read_written_sidecar(file, expected).unwrap();
                verified.set(true);
                Ok(digest)
            },
        );
        assert_eq!(failure.unwrap_err(), "The desktop owner is unavailable.");
        assert!(!destination.exists());
        assert_eq!(root.path().read_dir().unwrap().count(), 0);
    }

    #[test]
    fn verified_caption_publication_preserves_an_occupied_destination() {
        let root = tempfile::tempdir().unwrap();
        let destination = root.path().join("captions.srt");
        let expected = b"1\n00:00:00,000 --> 00:00:01,000\nExample\n";
        let digest = publish_caption_with(
            &destination,
            || Ok(()),
            |file| {
                assert!(!destination.exists());
                file.write_all(expected).unwrap();
                file.sync_all().unwrap();
                Ok(read_written_sidecar(file, expected).unwrap())
            },
        )
        .unwrap();
        assert_eq!(std::fs::read(&destination).unwrap(), expected);
        assert_eq!(digest, format!("{:x}", Sha256::digest(expected)));

        let result = publish_caption_with(
            &destination,
            || Ok(()),
            |file| {
                file.write_all(b"replacement").unwrap();
                Ok(read_written_sidecar(file, b"replacement").unwrap())
            },
        );
        assert!(result.unwrap_err().contains("will not overwrite"));
        assert_eq!(std::fs::read(&destination).unwrap(), expected);
        assert_eq!(root.path().read_dir().unwrap().count(), 1);
    }

    #[test]
    fn reads_the_written_caption_sidecar_before_confirming_its_digest() {
        let expected = b"WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nExample\n";
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(expected).unwrap();

        assert_eq!(
            read_written_sidecar(&mut file, expected).unwrap(),
            format!("{:x}", Sha256::digest(expected))
        );
    }

    #[test]
    fn refuses_changed_caption_sidecar_bytes_after_write() {
        let expected = b"WEBVTT\n\n";
        for actual in [b"WEBVTT\nX".as_slice(), b"WEBVTT\n", b"WEBVTT\n\nX"] {
            let mut file = tempfile::tempfile().unwrap();
            file.write_all(actual).unwrap();
            assert!(read_written_sidecar(&mut file, expected).is_err());
        }
    }
}

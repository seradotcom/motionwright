//! What an engine is made of and where each piece comes from.
//!
//! The description of a pack travels inside the application, so the application
//! decides exactly which bytes it accepts: every part is pinned by its digest,
//! wherever it is downloaded from. One pack is one engine on one platform.
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, path::Path};

pub const SCHEMA: &str = "motionwright.engine-pack/1";
const MAX_PARTS: usize = 16;
const MAX_PART_BYTES: u64 = 512 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pack {
    pub schema: String,
    /// The folder of the engine, such as `scenes`.
    pub engine: String,
    pub version: String,
    /// `windows-x86_64` or `linux-x86_64`.
    pub platform: String,
    pub parts: Vec<Part>,
}

/// One archive and the files it leaves in the engine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Part {
    pub name: String,
    /// Where it is downloaded from. Without an address, the part comes with the
    /// application.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    pub format: Format,
    pub sha256: String,
    pub bytes: u64,
    /// What its files take once unpacked, so nothing larger is ever written.
    pub unpacked_bytes: u64,
    pub take: Vec<Take>,
    /// Files that must be able to run.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub programs: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Format {
    Zip,
    TarGz,
}

/// A file, or a whole folder when both names end in `/`. An empty `from` is the
/// whole archive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Take {
    pub from: String,
    pub to: String,
}

impl Take {
    fn is_folder(&self) -> bool {
        self.from.is_empty() || self.from.ends_with('/')
    }

    fn place(&self, name: &str) -> Option<String> {
        if self.is_folder() {
            let rest = name.strip_prefix(&self.from)?;
            (!rest.is_empty()).then(|| format!("{}{rest}", self.to))
        } else {
            (name == self.from).then(|| self.to.clone())
        }
    }
}

impl Part {
    /// Where a file of the archive goes, or nothing when the engine does not use it.
    pub fn destination(&self, name: &str) -> Option<String> {
        self.take.iter().find_map(|take| take.place(name))
    }

    /// Two parts with the same identity leave the same files, even if they are
    /// downloaded from another address.
    pub fn identity(&self) -> String {
        let same = Self {
            url: None,
            ..self.clone()
        };
        let bytes = serde_json::to_vec(&same).unwrap_or_default();
        hex::encode(Sha256::digest(bytes))
    }

    fn is_valid(&self) -> bool {
        name(&self.name)
            && digest(&self.sha256)
            && (1..=MAX_PART_BYTES).contains(&self.bytes)
            && (1..=MAX_UNPACKED_BYTES).contains(&self.unpacked_bytes)
            && self.url.as_deref().is_none_or(address)
            && !self.take.is_empty()
            && self.take.iter().all(|take| {
                let to = take.to.strip_suffix('/').unwrap_or(&take.to);
                take.is_folder() == take.to.ends_with('/')
                    && (take.from.is_empty()
                        || is_inside(take.from.strip_suffix('/').unwrap_or(&take.from)))
                    && is_inside(to)
                    && matches!(to.split('/').next(), Some("runtime" | "tools"))
            })
            && self.programs.iter().all(|program| is_inside(program))
    }
}

impl Pack {
    pub fn read(bytes: &[u8]) -> Result<Self> {
        let pack = serde_json::from_slice::<Self>(bytes).map_err(|_| Error::Changed)?;
        let names = pack
            .parts
            .iter()
            .map(|part| &part.name)
            .collect::<BTreeSet<_>>();
        if pack.schema != SCHEMA
            || !name(&pack.engine)
            || !name(&pack.version)
            || !(1..=MAX_PARTS).contains(&pack.parts.len())
            || names.len() != pack.parts.len()
            || !pack.parts.iter().all(Part::is_valid)
        {
            return Err(Error::Changed);
        }
        if pack.platform != format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH) {
            return Err(Error::Unsupported);
        }
        Ok(pack)
    }

    /// Bytes of every part, for showing how large the download is.
    pub fn bytes(&self) -> u64 {
        self.parts.iter().map(|part| part.bytes).sum()
    }
}

fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn name(value: &str) -> bool {
    value.len() <= 64 && !value.contains('/') && is_inside(value)
}

fn address(value: &str) -> bool {
    value.len() <= 1024
        && value.starts_with("https://")
        && value.bytes().all(|byte| byte.is_ascii_graphic())
}

/// A relative name that means the same file on every system and never leaves its
/// folder.
pub(crate) fn is_inside(value: &str) -> bool {
    value.len() <= 1024
        && value.split('/').count() <= 24
        && value.split('/').all(|part| {
            let stem = part.split('.').next().unwrap_or("").to_ascii_lowercase();
            (1..=255).contains(&part.len())
                && !matches!(part, "." | "..")
                && !part.ends_with('.')
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._@+-".contains(&byte))
                && !matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
                && !(stem.len() == 4
                    && (stem.starts_with("com") || stem.starts_with("lpt"))
                    && stem.as_bytes()[3].is_ascii_digit())
        })
}

pub(crate) fn sha256(path: &Path) -> std::io::Result<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path)?;
    let (mut hash, mut buffer) = (Sha256::new(), vec![0; 1 << 20]);
    loop {
        match file.read(&mut buffer)? {
            0 => return Ok(hex::encode(hash.finalize())),
            read => hash.update(&buffer[..read]),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part() -> Part {
        Part {
            name: "browser".into(),
            url: Some("https://example.test/browser.zip".into()),
            format: Format::Zip,
            sha256: "a".repeat(64),
            bytes: 10,
            unpacked_bytes: 20,
            take: vec![Take {
                from: "browser/".into(),
                to: "runtime/browser/".into(),
            }],
            programs: vec!["runtime/browser/run".into()],
        }
    }

    fn pack(part: Part) -> Vec<u8> {
        serde_json::to_vec(&Pack {
            schema: SCHEMA.into(),
            engine: "scenes".into(),
            version: "1".into(),
            platform: format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
            parts: vec![part],
        })
        .unwrap()
    }

    #[test]
    fn a_part_says_where_each_file_goes() {
        let part = part();
        assert_eq!(
            part.destination("browser/locales/en.pak").as_deref(),
            Some("runtime/browser/locales/en.pak")
        );
        assert_eq!(part.destination("other/file"), None);
        assert!(Pack::read(&pack(part)).is_ok());
    }

    #[test]
    fn the_address_is_not_part_of_what_a_part_is() {
        let moved = Part {
            url: None,
            ..part()
        };
        assert_eq!(part().identity(), moved.identity());
        let changed = Part {
            sha256: "b".repeat(64),
            ..part()
        };
        assert_ne!(part().identity(), changed.identity());
    }

    #[test]
    fn a_description_that_could_write_outside_is_refused() {
        let refused = [
            Part {
                url: Some("http://example.test/browser.zip".into()),
                ..part()
            },
            Part {
                take: vec![Take {
                    from: String::new(),
                    to: "../".into(),
                }],
                ..part()
            },
            Part {
                take: vec![Take {
                    from: String::new(),
                    to: "elsewhere/".into(),
                }],
                ..part()
            },
            Part {
                programs: vec!["runtime/../../run".into()],
                ..part()
            },
            Part {
                sha256: "A".repeat(64),
                ..part()
            },
        ];
        for part in refused {
            assert!(Pack::read(&pack(part.clone())).is_err(), "{part:?}");
        }
        for name in [
            "a/../b", "/a", "a//b", "a\\b", "C:a", "nul", "com1.txt", "a.",
        ] {
            assert!(!is_inside(name), "{name}");
        }
    }
}

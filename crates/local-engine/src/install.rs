//! Puts an engine together in the private folder, part by part. Each finished
//! part is written down, so an update only brings the parts that changed and an
//! interrupted one goes on from the last finished part.
use crate::{
    Engine, Error, Home, Result, download,
    pack::{self, Format, Pack, Part},
    private, write_private,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

const RECORD: &str = "installed.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Downloading,
    Preparing,
}

/// How far the engine is, counting only what this computer did not have.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Progress {
    pub stage: Stage,
    pub done: u64,
    pub total: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Record {
    parts: BTreeMap<String, Installed>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Installed {
    identity: String,
    files: Vec<String>,
}

impl Record {
    fn read(folder: &Path) -> Self {
        fs::read(folder.join(RECORD))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn write(&self, folder: &Path) -> Result<()> {
        let next = folder.join("installed.next");
        let _ = fs::remove_file(&next);
        write_private(
            &next,
            &serde_json::to_vec(self).map_err(|_| Error::Changed)?,
        )?;
        Ok(fs::rename(next, folder.join(RECORD))?)
    }

    fn has(&self, part: &Part) -> bool {
        self.parts
            .get(&part.name)
            .is_some_and(|installed| installed.identity == part.identity())
    }
}

impl Home {
    fn engine_folder(&self, pack: &Pack) -> PathBuf {
        self.root.join("engines").join(&pack.engine)
    }

    fn missing<'a>(&self, pack: &'a Pack) -> Vec<&'a Part> {
        let record = Record::read(&self.engine_folder(pack));
        pack.parts.iter().filter(|part| !record.has(part)).collect()
    }

    /// The engine, when every part of it is already here.
    pub fn installed(&self, pack: &Pack) -> Option<Engine> {
        self.missing(pack)
            .is_empty()
            .then(|| Engine::in_folder(&self.engine_folder(pack)).ok())
            .flatten()
    }

    /// What is left to download, for telling the person before it starts.
    pub fn left_to_download(&self, pack: &Pack, beside: &Path) -> u64 {
        self.missing(pack)
            .iter()
            .filter(|part| !beside.join(&part.sha256).is_file())
            .map(|part| part.bytes)
            .sum()
    }

    /// Brings the missing parts and puts them in place. `beside` is a folder of
    /// the application that may already hold parts, each named by its digest.
    pub fn install(
        &self,
        pack: &Pack,
        beside: &Path,
        stop: &AtomicBool,
        report: &mut dyn FnMut(Progress),
    ) -> Result<Engine> {
        let (folder, downloads) = (self.engine_folder(pack), self.root.join("downloads"));
        private(&folder)?;
        private(&downloads)?;
        // Two windows of the application must not write the same engine.
        let guard = fs::File::create(folder.join("installing.lock"))?;
        guard.try_lock().map_err(|_| Error::Busy)?;

        let missing = self.missing(pack);
        let total = self.left_to_download(pack, beside);
        let mut archives = Vec::new();
        let mut before = 0;
        for part in &missing {
            let shipped = beside.join(&part.sha256);
            let archive = if shipped.is_file() {
                if pack::sha256(&shipped)? != part.sha256 {
                    return Err(Error::Changed);
                }
                shipped
            } else {
                let file = downloads.join(&part.sha256);
                let address = part.url.as_deref().ok_or(Error::Missing("a part"))?;
                download::fetch(
                    address,
                    part.bytes,
                    &part.sha256,
                    &file,
                    stop,
                    &mut |here| {
                        report(Progress {
                            stage: Stage::Downloading,
                            done: before + here,
                            total,
                        });
                    },
                )?;
                before += part.bytes;
                file
            };
            archives.push(archive);
        }

        let size = missing.iter().map(|part| part.unpacked_bytes).sum();
        let mut unpacked = 0;
        for (part, archive) in missing.iter().zip(&archives) {
            self.put_in_place(&folder, part, archive, stop, &mut |more| {
                unpacked += more;
                report(Progress {
                    stage: Stage::Preparing,
                    done: unpacked,
                    total: size,
                });
            })?;
            let _ = fs::remove_file(downloads.join(&part.sha256));
        }
        self.installed(pack).ok_or(Error::Changed)
    }

    /// Forgets an engine that turned out to be damaged; the next installation
    /// brings it again.
    pub fn forget(&self, pack: &Pack) -> Result<()> {
        match fs::remove_dir_all(self.engine_folder(pack)) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error.into()),
            _ => Ok(()),
        }
    }

    fn put_in_place(
        &self,
        folder: &Path,
        part: &Part,
        archive: &Path,
        stop: &AtomicBool,
        report: &mut dyn FnMut(u64),
    ) -> Result<()> {
        let mut record = Record::read(folder);
        // An older copy of the part, or one that stopped halfway, goes first.
        let old = record.parts.remove(&part.name);
        record.write(folder)?;
        let unfinished = folder.join(format!("{}.files", part.name));
        let halfway = fs::read_to_string(&unfinished).unwrap_or_default();
        for file in old
            .iter()
            .flat_map(|installed| installed.files.iter().map(String::as_str))
            .chain(halfway.lines())
            .filter(|file| pack::is_inside(file))
        {
            match fs::remove_file(folder.join(file)) {
                Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error.into()),
                _ => {}
            }
        }

        let files = destinations(part, archive)?;
        fs::write(&unfinished, files.join("\n"))?;
        let mut left = part.unpacked_bytes;
        each_file(part.format, archive, &mut |name, content| {
            if stop.load(Ordering::Relaxed) {
                return Err(Error::Stopped);
            }
            let Some(place) = part.destination(name) else {
                return Ok(());
            };
            let path = folder.join(&place);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut options = fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(
                &mut options,
                if part.programs.contains(&place) {
                    0o700
                } else {
                    0o600
                },
            );
            let written = io::copy(&mut content.take(left + 1), &mut options.open(&path)?)?;
            left = left.checked_sub(written).ok_or(Error::Changed)?;
            report(written);
            Ok(())
        })?;
        if left != 0 {
            return Err(Error::Changed);
        }
        record.parts.insert(
            part.name.clone(),
            Installed {
                identity: part.identity(),
                files,
            },
        );
        record.write(folder)?;
        Ok(fs::remove_file(unfinished)?)
    }
}

fn destinations(part: &Part, archive: &Path) -> Result<Vec<String>> {
    let mut files = Vec::new();
    each_file(part.format, archive, &mut |name, _| {
        files.extend(part.destination(name));
        Ok(())
    })?;
    if files.is_empty() || !files.iter().all(|file| pack::is_inside(file)) {
        return Err(Error::Changed);
    }
    Ok(files)
}

type Visit<'a> = dyn FnMut(&str, &mut dyn Read) -> Result<()> + 'a;

/// Only plain files count. A link is never followed or written.
fn each_file(format: Format, archive: &Path, visit: &mut Visit) -> Result<()> {
    let file = io::BufReader::new(fs::File::open(archive)?);
    match format {
        Format::Zip => {
            let mut zip = zip::ZipArchive::new(file).map_err(|_| Error::Changed)?;
            for index in 0..zip.len() {
                let mut entry = zip.by_index(index).map_err(|_| Error::Changed)?;
                if entry.is_file() {
                    let name = entry.name().map_err(|_| Error::Changed)?.into_owned();
                    visit(&name, &mut entry)?;
                }
            }
        }
        Format::TarGz => {
            let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
            for entry in tar.entries()? {
                let mut entry = entry?;
                if entry.header().entry_type().is_file() {
                    let name = String::from_utf8(entry.path_bytes().into_owned())
                        .map_err(|_| Error::Changed)?;
                    visit(name.strip_prefix("./").unwrap_or(&name), &mut entry)?;
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pack::Take;
    use std::io::Write;

    struct Shop {
        _folder: tempfile::TempDir,
        home: Home,
        beside: PathBuf,
    }

    fn shop() -> Shop {
        let folder = tempfile::tempdir().unwrap();
        let home = Home::open(&folder.path().join("home")).unwrap();
        let beside = folder.path().join("beside");
        fs::create_dir(&beside).unwrap();
        Shop {
            _folder: folder,
            home,
            beside,
        }
    }

    fn zipped(files: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        for (name, content) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn tarred(files: &[(&str, &str)]) -> Vec<u8> {
        let mut tar = tar::Builder::new(flate2::write::GzEncoder::new(
            Vec::new(),
            flate2::Compression::fast(),
        ));
        for (name, content) in files {
            let mut header = tar::Header::new_ustar();
            header.set_size(content.len() as u64);
            header.set_mode(0o644);
            tar.append_data(&mut header, name, content.as_bytes())
                .unwrap();
        }
        tar.into_inner().unwrap().finish().unwrap()
    }

    fn part(shop: &Shop, name: &str, format: Format, archive: &[u8], size: u64) -> Part {
        use sha2::{Digest, Sha256};
        let sha256 = hex::encode(Sha256::digest(archive));
        fs::write(shop.beside.join(&sha256), archive).unwrap();
        Part {
            name: name.into(),
            url: None,
            format,
            sha256,
            bytes: archive.len() as u64,
            unpacked_bytes: size,
            take: vec![Take {
                from: "used/".into(),
                to: format!("runtime/{name}/"),
            }],
            programs: vec![],
        }
    }

    fn pack(shop: &Shop, parts: Vec<Part>) -> Pack {
        let lock = zipped(&[("used/lock", "{}"), ("used/node", "node")]);
        let node = format!("tools/node{}", std::env::consts::EXE_SUFFIX);
        let base = Part {
            take: vec![
                Take {
                    from: "used/lock".into(),
                    to: "runtime/runtime-lock.json".into(),
                },
                Take {
                    from: "used/node".into(),
                    to: node.clone(),
                },
            ],
            programs: vec![node],
            ..part(shop, "base", Format::Zip, &lock, 6)
        };
        Pack {
            schema: pack::SCHEMA.into(),
            engine: "scenes".into(),
            version: "1".into(),
            platform: "any".into(),
            parts: std::iter::once(base).chain(parts).collect(),
        }
    }

    fn install(shop: &Shop, pack: &Pack) -> (Result<Engine>, Vec<Progress>) {
        let mut seen = Vec::new();
        let result = shop
            .home
            .install(pack, &shop.beside, &AtomicBool::new(false), &mut |now| {
                seen.push(now);
            });
        (result, seen)
    }

    #[test]
    fn an_update_only_touches_the_parts_that_changed() {
        let shop = shop();
        let same = part(
            &shop,
            "same",
            Format::TarGz,
            &tarred(&[("used/a", "same"), ("other", "no")]),
            4,
        );
        let first = zipped(&[("used/old", "old"), ("used/both", "1")]);
        let first = pack(
            &shop,
            vec![same.clone(), part(&shop, "part", Format::Zip, &first, 4)],
        );
        assert!(shop.home.installed(&first).is_none());
        install(&shop, &first).0.unwrap();
        assert!(shop.home.installed(&first).is_some());
        let runtime = shop.home.engine_folder(&first).join("runtime");
        assert!(!runtime.join("same/other").exists());

        let second = zipped(&[("used/new", "new"), ("used/both", "22")]);
        let second = pack(
            &shop,
            vec![same, part(&shop, "part", Format::Zip, &second, 5)],
        );
        assert!(shop.home.installed(&second).is_none());
        let (result, seen) = install(&shop, &second);
        result.unwrap();
        assert_eq!(seen.last().unwrap().total, 5);
        assert!(seen.iter().all(|now| now.stage == Stage::Preparing));
        assert!(!runtime.join("part/old").exists());
        assert_eq!(fs::read(runtime.join("part/both")).unwrap(), b"22");
        assert_eq!(fs::read(runtime.join("same/a")).unwrap(), b"same");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: PathBuf| fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(runtime.join("same/a")), 0o600);
            assert_eq!(mode(runtime.join("../tools/node")), 0o700);
        }
    }

    #[test]
    fn a_part_that_stopped_halfway_is_put_again() {
        let shop = shop();
        let archive = zipped(&[("used/a", "a"), ("used/b", "bb")]);
        let good = part(&shop, "part", Format::Zip, &archive, 3);
        let short = pack(
            &shop,
            vec![Part {
                unpacked_bytes: 2,
                ..good.clone()
            }],
        );
        assert!(matches!(install(&shop, &short).0, Err(Error::Changed)));
        assert!(shop.home.installed(&short).is_none());
        let whole = pack(&shop, vec![good]);
        install(&shop, &whole).0.unwrap();
        let folder = shop.home.engine_folder(&whole);
        assert_eq!(fs::read(folder.join("runtime/part/b")).unwrap(), b"bb");
    }

    #[test]
    fn an_archive_cannot_write_outside_its_engine() {
        let shop = shop();
        let archive = zipped(&[("used/../../../outside", "x")]);
        let pack = pack(&shop, vec![part(&shop, "part", Format::Zip, &archive, 1)]);
        assert!(matches!(install(&shop, &pack).0, Err(Error::Changed)));
        assert!(!shop.home.root.join("outside").exists());
    }

    #[test]
    fn a_shipped_part_with_other_bytes_is_refused() {
        let shop = shop();
        let archive = zipped(&[("used/a", "a")]);
        let part = part(&shop, "part", Format::Zip, &archive, 1);
        fs::write(shop.beside.join(&part.sha256), b"other").unwrap();
        let pack = pack(&shop, vec![part]);
        assert!(matches!(install(&shop, &pack).0, Err(Error::Changed)));
    }

    #[test]
    fn a_second_window_waits_for_the_first() {
        let shop = shop();
        let pack = pack(&shop, vec![]);
        let folder = shop.home.engine_folder(&pack);
        private(&folder).unwrap();
        let first = fs::File::create(folder.join("installing.lock")).unwrap();
        first.lock().unwrap();
        assert!(matches!(install(&shop, &pack).0, Err(Error::Busy)));
        drop(first);
        install(&shop, &pack).0.unwrap();
        shop.home.forget(&pack).unwrap();
        assert!(shop.home.installed(&pack).is_none());
    }
}

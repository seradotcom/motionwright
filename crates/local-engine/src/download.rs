//! Brings one part to this computer. A download that stops halfway continues
//! where it was, also after closing the application.
use crate::{Error, Result, pack};
use std::{
    fs,
    io::{self, Read, Write},
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

/// A connection that goes silent is dropped and opened again, so nothing waits
/// forever. What already arrived is kept.
const CONNECTION: Duration = Duration::from_secs(60);
/// Attempts in a row that bring nothing new before giving up.
const ATTEMPTS: u32 = 5;

/// The system decides which certificates and proxy to trust, as in a browser.
///
/// `ring` lacks post-quantum key exchange, which keeps secrets from being read
/// years later. These are public files that are checked by digest.
#[expect(deprecated)]
fn agent() -> Result<ureq::Agent> {
    let tls = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::Rustls)
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .unversioned_rustls_crypto_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .build();
    Ok(ureq::Agent::config_builder()
        .tls_config(tls)
        .https_only(true)
        .max_redirects(5)
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_recv_body(Some(CONNECTION))
        .build()
        .into())
}

/// Leaves the complete, checked file in `file`. `report` receives how many bytes
/// of it are here.
pub fn fetch(
    address: &str,
    bytes: u64,
    sha256: &str,
    file: &Path,
    stop: &AtomicBool,
    report: &mut dyn FnMut(u64),
) -> Result<()> {
    let agent = agent()?;
    fetch_with(bytes, sha256, file, stop, report, &mut |from| {
        request(&agent, address, from, bytes)
    })
}

/// The rest of the file, and the byte it starts at.
type Answer = (u64, Box<dyn Read>);

fn request(agent: &ureq::Agent, address: &str, from: u64, bytes: u64) -> io::Result<Answer> {
    let mut request = agent.get(address);
    if from > 0 {
        request = request.header("range", format!("bytes={from}-"));
    }
    let answer = request.call().map_err(ureq::Error::into_io)?;
    let start = match answer.status().as_u16() {
        200 => 0,
        206 => {
            let range = answer
                .headers()
                .get("content-range")
                .and_then(|value| value.to_str().ok())
                .unwrap_or("");
            if range != format!("bytes {from}-{}/{bytes}", bytes - 1) {
                return Err(io::Error::other("another range"));
            }
            from
        }
        status => return Err(io::Error::other(format!("status {status}"))),
    };
    Ok((
        start,
        Box::new(
            answer
                .into_body()
                .into_with_config()
                .limit(bytes + 1)
                .reader(),
        ),
    ))
}

fn fetch_with(
    bytes: u64,
    sha256: &str,
    file: &Path,
    stop: &AtomicBool,
    report: &mut dyn FnMut(u64),
    ask: &mut dyn FnMut(u64) -> io::Result<Answer>,
) -> Result<()> {
    let mut here = fs::metadata(file).map_or(0, |found| found.len());
    let (mut furthest, mut failures, mut restarted) = (here, 0, false);
    loop {
        if here >= bytes {
            if here == bytes && pack::sha256(file)? == sha256 {
                report(bytes);
                return Ok(());
            }
            // Something else is behind that address, or the file was damaged on
            // the way. A second full copy tells which.
            fs::remove_file(file)?;
            if std::mem::replace(&mut restarted, true) {
                return Err(Error::Changed);
            }
            (here, furthest) = (0, 0);
        }
        report(here);
        match ask(here) {
            Ok((start, body)) => {
                let mut written = if start == here {
                    fs::OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open(file)?
                } else {
                    // Windows does not shorten a file that is open to append.
                    here = 0;
                    fs::File::create(file)?
                };
                here = receive(body, &mut written, here, bytes, stop, report)?;
            }
            Err(_) if stop.load(Ordering::Relaxed) => return Err(Error::Stopped),
            Err(_) => {}
        }
        if here > furthest {
            (furthest, failures) = (here, 0);
        } else {
            failures += 1;
            if failures == ATTEMPTS {
                return Err(Error::Offline);
            }
            wait(Duration::from_millis(500 << failures), stop)?;
        }
    }
}

/// Writes what arrives until the connection ends, and returns how much is here.
/// Losing the connection is not a failure: the caller asks for the rest.
fn receive(
    mut body: Box<dyn Read>,
    file: &mut fs::File,
    mut here: u64,
    bytes: u64,
    stop: &AtomicBool,
    report: &mut dyn FnMut(u64),
) -> Result<u64> {
    let mut buffer = vec![0; 256 * 1024];
    while here <= bytes {
        if stop.load(Ordering::Relaxed) {
            return Err(Error::Stopped);
        }
        match body.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                file.write_all(&buffer[..read])?;
                here += read as u64;
                report(here.min(bytes));
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
    Ok(here)
}

fn wait(time: Duration, stop: &AtomicBool) -> Result<()> {
    let step = Duration::from_millis(100);
    for _ in 0..time.as_millis() / step.as_millis() {
        if stop.load(Ordering::Relaxed) {
            return Err(Error::Stopped);
        }
        std::thread::sleep(step);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    const CONTENT: &[u8] = b"an engine that arrives in pieces";

    fn digest(bytes: &[u8]) -> String {
        hex::encode(Sha256::digest(bytes))
    }

    fn bring(
        file: &Path,
        ask: &mut dyn FnMut(u64) -> io::Result<Answer>,
    ) -> (Result<()>, Vec<u64>) {
        let mut seen = Vec::new();
        let result = fetch_with(
            CONTENT.len() as u64,
            &digest(CONTENT),
            file,
            &AtomicBool::new(false),
            &mut |here| seen.push(here),
            ask,
        );
        (result, seen)
    }

    #[test]
    fn a_cut_download_continues_where_it_was() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("part");
        let mut asked = Vec::new();
        let (result, _) = bring(&file, &mut |from| {
            asked.push(from);
            let start = from as usize;
            let end = (start + 10).min(CONTENT.len());
            Ok((from, Box::new(&CONTENT[start..end])))
        });
        result.unwrap();
        assert_eq!(asked, [0, 10, 20, 30]);
        assert_eq!(fs::read(&file).unwrap(), CONTENT);

        // What is already here is not asked for again.
        let (result, seen) = bring(&file, &mut |_| panic!("asked again"));
        result.unwrap();
        assert_eq!(seen, [CONTENT.len() as u64]);
    }

    #[test]
    fn a_place_that_cannot_continue_sends_everything_again() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("part");
        fs::write(&file, &CONTENT[..7]).unwrap();
        let (result, _) = bring(&file, &mut |_| Ok((0, Box::new(CONTENT))));
        result.unwrap();
        assert_eq!(fs::read(&file).unwrap(), CONTENT);
    }

    #[test]
    fn other_bytes_are_never_accepted() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("part");
        let other = [b'x'; CONTENT.len()];
        let mut asked = 0;
        let (result, _) = bring(&file, &mut |_| {
            asked += 1;
            Ok((0, Box::new(io::Cursor::new(other.to_vec()))))
        });
        assert!(matches!(result, Err(Error::Changed)));
        assert_eq!(asked, 2);
        assert!(!file.exists());
    }

    #[test]
    fn stopping_keeps_what_arrived() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("part");
        let stop = AtomicBool::new(false);
        let result = fetch_with(
            CONTENT.len() as u64,
            &digest(CONTENT),
            &file,
            &stop,
            &mut |here| stop.store(here > 0, Ordering::Relaxed),
            &mut |from| {
                assert_eq!(from, 0);
                Ok((0, Box::new(&CONTENT[..12])))
            },
        );
        assert!(matches!(result, Err(Error::Stopped)));
        assert_eq!(fs::read(&file).unwrap(), &CONTENT[..12]);
    }
}

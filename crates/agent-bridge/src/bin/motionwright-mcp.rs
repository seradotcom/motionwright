//! `motionwright-mcp`: the Studio's MCP server for agents on this computer.
//!
//! Register it in an agent as a stdio server with the connection key in the
//! `MOTIONWRIGHT_CONNECTION` environment variable. It reads what the Studio
//! shares and leaves proposals for review; it never changes a project.

use motionwright_agent_bridge::mcp::Server;
use motionwright_agent_bridge::store::default_root;
use motionwright_agent_bridge::{Bridge, CONNECTION_ENV, MAX_SCENE_CODE_BYTES};
use std::io::{BufRead, Write};

/// A proposal can arrive as escaped text inside the message, which doubles it at most.
const MAX_LINE_BYTES: usize = 2 * MAX_SCENE_CODE_BYTES + 64 * 1024;

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("motionwright-mcp {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    let Some(root) = default_root() else {
        eprintln!("motionwright-mcp: no app data folder found (set HOME or APPDATA).");
        std::process::exit(2);
    };
    let key = std::env::var(CONNECTION_ENV).ok();
    let mut server = Server::new(Bridge::new(root), key);
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout().lock();
    let mut reader = stdin.lock();
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let reply = if line.len() > MAX_LINE_BYTES {
            Some(r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Message too large"}}"#.to_owned())
        } else if line.trim().is_empty() {
            None
        } else {
            server.handle_line(line.trim_end())
        };
        if let Some(reply) = reply
            && writeln!(stdout, "{reply}")
                .and_then(|()| stdout.flush())
                .is_err()
        {
            break;
        }
    }
}

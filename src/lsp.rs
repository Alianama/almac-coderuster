// Language servers: Rust only spawns the server and frames messages (Content-Length over stdio).
// The JSON-RPC itself (initialize, completion, hover...) is handled in ui/lsp.js.
use crate::{Ev, Proxy, Wid};
use serde_json::json;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};

// key -> command. ui/lsp.js maps Monaco languages to these keys.
const SERVERS: [(&str, &[&str]); 9] = [
    ("rust", &["rust-analyzer"]),
    ("ts", &["typescript-language-server", "--stdio"]),
    ("python", &["pyright-langserver", "--stdio"]),
    ("go", &["gopls"]),
    ("c", &["clangd"]),
    ("terraform", &["terraform-ls", "serve"]),
    ("yaml", &["yaml-language-server", "--stdio"]),
    // linters that speak LSP
    ("ruff", &["ruff", "server"]),
    ("tflint", &["tflint", "--langserver"]),
];

pub struct Server {
    stdin: ChildStdin,
    child: Child,
}

impl Server {
    pub fn start(p: Proxy, w: Wid, key: &str, root: &str) -> Result<Server, String> {
        let cmd = SERVERS.iter().find(|(k, _)| *k == key).ok_or("no language server for this language")?.1;
        let mut child = Command::new(cmd[0]).args(&cmd[1..]).current_dir(root)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|e| format!("{} not available: {e}", cmd[0]))?;
        let stdin = child.stdin.take().unwrap();
        let mut out = BufReader::new(child.stdout.take().unwrap());
        let key = key.to_string();
        std::thread::spawn(move || {
            while let Ok(Some(msg)) = read_msg(&mut out) {
                if p.send_event(Ev::Emit(w, "lsp", json!({ "key": key, "msg": msg }))).is_err() {
                    return;
                }
            }
            let _ = p.send_event(Ev::Emit(w, "lsp-exit", json!(key)));
        });
        Ok(Server { stdin, child })
    }

    pub fn send(&mut self, msg: &str) -> std::io::Result<()> {
        write!(self.stdin, "Content-Length: {}\r\n\r\n{msg}", msg.len())?;
        self.stdin.flush()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

// one message: headers up to an empty line, then Content-Length bytes. Ok(None) = the server closed its output.
pub fn read_msg(r: &mut impl BufRead) -> std::io::Result<Option<String>> {
    let mut len = None;
    let mut line = String::new();
    loop {
        line.clear();
        if r.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        let l = line.trim_end();
        if l.is_empty() {
            break;
        }
        if let Some((name, v)) = l.split_once(':') && name.eq_ignore_ascii_case("content-length") {
            len = v.trim().parse().ok();
        }
    }
    let n = len.ok_or_else(|| std::io::Error::other("message without Content-Length"))?;
    let mut body = vec![0; n];
    r.read_exact(&mut body)?;
    Ok(Some(String::from_utf8_lossy(&body).into_owned()))
}

#[cfg(test)]
mod tests {
    use super::read_msg;

    #[test]
    fn reads_framed_messages() {
        let body = r#"{"jsonrpc":"2.0","id":1,"result":"é"}"#;
        let raw = format!("Content-Length: {}\r\nContent-Type: x\r\n\r\n{body}content-length: 2\r\n\r\n{{}}", body.len());
        let mut r = std::io::Cursor::new(raw.into_bytes());
        assert_eq!(read_msg(&mut r).unwrap().as_deref(), Some(body));
        assert_eq!(read_msg(&mut r).unwrap().as_deref(), Some("{}"));
        assert_eq!(read_msg(&mut r).unwrap(), None);
    }
}

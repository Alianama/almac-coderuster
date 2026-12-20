// Live view of Claude Code (and other agents with the same hooks) working in a project folder.
// Claude runs `almac-coderuster --agent-hook` for each event (docs: code.claude.com/docs/en/hooks) with the event as JSON on stdin;
// that process passes it over a Unix socket to the running app and waits for the "ok", so a file is snapshotted before Claude edits it.
use crate::{Ev, Proxy};
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const FLAG: &str = "--agent-hook";
const EVENTS: [&str; 5] = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"];
const MAX_EVENT: u64 = 16 << 20;
const MAX_SNAPSHOT: u64 = 4 << 20;

fn socket() -> PathBuf {
    crate::store::data_dir().join("agent.sock")
}

// The hook side. Always exits 0: a hook that fails must never block Claude (exit 2 would cancel its tool call).
pub fn hook_main() -> ! {
    let mut input = Vec::new();
    let _ = std::io::stdin().take(MAX_EVENT).read_to_end(&mut input);
    if let Ok(mut s) = UnixStream::connect(socket()) {
        let _ = s.set_write_timeout(Some(Duration::from_secs(2)));
        let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
        if s.write_all(&input).is_ok() && s.shutdown(std::net::Shutdown::Write).is_ok() {
            let _ = s.read(&mut [0u8; 8]);
        }
    }
    std::process::exit(0)
}

// The app side: one thread accepting events. The socket file is only reachable by this user (data dir is in ~/Library).
pub fn listen(proxy: Proxy) {
    let path = socket();
    let _ = std::fs::remove_file(&path); // left over from a crash, or taken over from an older instance
    let Ok(listener) = UnixListener::bind(&path) else { return };
    std::thread::spawn(move || {
        for mut s in listener.incoming().flatten() {
            let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
            let mut buf = Vec::new();
            let _ = (&mut s).take(MAX_EVENT).read_to_end(&mut buf);
            if let Ok(ev) = serde_json::from_slice::<Value>(&buf) {
                let _ = proxy.send_event(Ev::Agent(slim(ev)));
            }
            let _ = s.write_all(b"ok");
        }
    });
}

// What the UI needs, without the big parts (file contents, tool output); before an edit, the file as it is now.
fn slim(mut ev: Value) -> Value {
    let input = ev["tool_input"].take();
    let file = input["file_path"].as_str().or(input["notebook_path"].as_str()).map(String::from);
    let mut out = json!({
        "event": ev["hook_event_name"], "session": ev["session_id"], "cwd": ev["cwd"], "tool": ev["tool_name"], "id": ev["tool_use_id"],
        "file": file, "command": input["command"], "pattern": input["pattern"], "path": input["path"],
        "prompt": ev["prompt"].as_str().map(|p| p.chars().take(400).collect::<String>()),
        "failed": ev["tool_response"].is_string(),
    });
    if ev["hook_event_name"] == "PreToolUse" && is_edit(ev["tool_name"].as_str().unwrap_or("")) && let Some(f) = &file {
        let small = std::fs::metadata(f).map(|m| m.len() <= MAX_SNAPSHOT).unwrap_or(true);
        out["before"] = match std::fs::read_to_string(f) {
            Ok(t) if small => json!(t),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => json!(""), // a new file
            _ => Value::Null,                                                 // too big or not text: no diff
        };
    }
    out
}

pub fn is_edit(tool: &str) -> bool {
    matches!(tool, "Edit" | "Write" | "MultiEdit" | "NotebookEdit")
}

// is `path` the folder or inside it
pub fn under(path: &str, folder: &str) -> bool {
    Path::new(path).starts_with(folder)
}

// ---- connecting Claude Code: our entries in ~/.claude/settings.json, next to whatever hooks are there ----

fn claude_settings() -> PathBuf {
    dirs::home_dir().unwrap_or_default().join(".claude/settings.json")
}

fn ours(handler: &Value) -> bool {
    handler["command"].as_str().is_some_and(|c| c.ends_with(FLAG))
}

// removes our entries, then (connect) adds them for this copy of the app; every other key and hook is kept as it is
pub fn set_hooks(settings: &mut Value, command: Option<&str>) {
    if !settings.is_object() {
        *settings = json!({});
    }
    if !settings["hooks"].is_object() {
        settings["hooks"] = json!({});
    }
    let hooks = settings["hooks"].as_object_mut().unwrap();
    for groups in hooks.values_mut().filter_map(Value::as_array_mut) {
        for g in groups.iter_mut() {
            if let Some(hs) = g["hooks"].as_array_mut() {
                hs.retain(|h| !ours(h));
            }
        }
        groups.retain(|g| g["hooks"].as_array().is_none_or(|hs| !hs.is_empty()));
    }
    hooks.retain(|_, groups| groups.as_array().is_none_or(|a| !a.is_empty()));
    if let Some(cmd) = command {
        for e in EVENTS {
            let handler = json!({ "type": "command", "command": cmd, "timeout": 5 });
            let group = if e.ends_with("ToolUse") { json!({ "matcher": "*", "hooks": [handler] }) } else { json!({ "hooks": [handler] }) };
            let list = hooks.entry(e).or_insert_with(|| json!([]));
            if let Some(a) = list.as_array_mut() {
                a.push(group);
            }
        }
    }
}

pub fn connected() -> bool {
    let s = crate::store::read_json(&claude_settings()).unwrap_or(Value::Null);
    EVENTS.iter().all(|e| s["hooks"][e].as_array().is_some_and(|gs| gs.iter().any(|g| g["hooks"].as_array().is_some_and(|hs| hs.iter().any(ours)))))
}

// connect = true adds the hooks, false removes them. The old file is copied to backups first; a file that isn't valid JSON is left alone.
pub fn connect(connect: bool, backups: &Path) -> Result<Value, String> {
    let file = claude_settings();
    let mut settings = match std::fs::read_to_string(&file) {
        Ok(t) => serde_json::from_str(&t).map_err(|e| format!("{} is not valid JSON ({e}); fix it first", file.display()))?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => json!({}),
        Err(e) => return Err(e.to_string()),
    };
    if file.exists() {
        crate::files::backup(&file, backups)?;
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let command = format!("'{}' {FLAG}", exe.display().to_string().replace('\'', r"'\''"));
    set_hooks(&mut settings, connect.then_some(command.as_str()));
    std::fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&settings).unwrap() + "\n";
    crate::store::write_atomic(&file, text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(json!(connect))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hooks_go_next_to_existing_ones_and_come_out_cleanly() {
        let other = json!({ "type": "command", "command": "node other.js", "timeout": 5 });
        let start = json!({ "model": "x", "hooks": { "Stop": [{ "matcher": "", "hooks": [other.clone()] }] }, "theme": "dark" });
        let mut s = start.clone();
        set_hooks(&mut s, Some("'/A/almac' --agent-hook"));
        set_hooks(&mut s, Some("'/B/almac' --agent-hook")); // reconnecting from a moved app replaces, never duplicates
        assert_eq!(s["hooks"]["Stop"].as_array().unwrap().len(), 2);
        assert_eq!(s["hooks"]["Stop"][0]["hooks"][0], other);
        assert_eq!(s["hooks"]["PreToolUse"][0]["matcher"], "*");
        assert_eq!(s["hooks"]["PreToolUse"].as_array().unwrap().len(), 1);
        assert!(s["hooks"]["UserPromptSubmit"][0].get("matcher").is_none());
        assert_eq!(s["hooks"]["PostToolUse"][0]["hooks"][0]["command"], "'/B/almac' --agent-hook");
        set_hooks(&mut s, None);
        assert_eq!(s, start, "disconnecting restores the settings exactly, key order included");
    }

    #[test]
    fn snapshots_a_file_before_an_edit() {
        let dir = std::env::temp_dir().join(format!("almac-agent-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.rs");
        std::fs::write(&f, "old").unwrap();
        let ev = |tool: &str, path: &Path| json!({ "hook_event_name": "PreToolUse", "tool_name": tool, "cwd": "/p", "tool_input": { "file_path": path, "content": "huge" } });
        let out = slim(ev("Edit", &f));
        assert_eq!(out["before"], "old");
        assert_eq!(out["file"], f.to_str().unwrap());
        assert!(out.get("tool_input").is_none());
        assert_eq!(slim(ev("Write", &dir.join("new.rs")))["before"], "", "a new file starts empty");
        assert!(slim(ev("Read", &f)).get("before").is_none());
        std::fs::remove_dir_all(dir).unwrap();
        assert!(under("/p/src/a.rs", "/p") && under("/p", "/p") && !under("/pq/a", "/p"));
    }
}

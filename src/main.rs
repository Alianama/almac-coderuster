// Almac Coderuster: windows of a system WebView (WKWebView) running Monaco (ui/), Rust for files, search, terminals and language servers.
// UI <-> Rust messages work like Almac Browruster: ask(type, arg) -> __reply(id, ok, value); Rust -> UI: __emit(channel, payload).
// Each window owns its terminals and language servers; the folders of the open windows are saved as the session and reopened at launch.
mod agent;
mod files;
mod git;
mod lsp;
mod search;
mod store;
mod term;

use rust_embed::RustEmbed;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::Path;
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget};
use tao::window::{Window, WindowBuilder, WindowId};
use wry::{NewWindowResponse, WebView, WebViewBuilder};

#[derive(RustEmbed)]
#[folder = "ui/"]
struct Assets;

pub type Wid = u32;
pub enum Ev {
    Ipc(Wid, String),
    Reply(Wid, u64, Result<Value, String>),
    Emit(Wid, &'static str, Value),
    Menu(String),
    Agent(Value), // a hook event from Claude Code (agent.rs)
}
pub type Proxy = EventLoopProxy<Ev>;

const RECENT_MAX: usize = 12;

struct Win {
    window: Window,
    view: WebView,
    folder: Option<String>,
    mode: &'static str, // "editor", or "terminal" for a terminal-only window
    cwd: String,
    terms: HashMap<u64, term::Term>,
    lsps: HashMap<String, lsp::Server>,
}

struct App {
    wins: HashMap<Wid, Win>,
    by_tao: HashMap<WindowId, Wid>,
    next_win: Wid,
    focused: Wid,
    proxy: Proxy,
    state: Value,
    next_term: u64,
    quitting: bool,
    pending: Vec<(Option<String>, &'static str, String)>, // windows to open: folder, mode, cwd
    _menu: muda::Menu,
}

fn main() {
    // started by Claude Code as a hook: pass the event on and exit, before anything slow
    if std::env::args().any(|a| a == agent::FLAG) {
        agent::hook_main();
    }
    use_login_path();
    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let menu = build_menu();
    #[cfg(target_os = "macos")]
    menu.init_for_nsapp();
    agent::listen(proxy.clone());
    let p = proxy.clone();
    muda::MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |e: muda::MenuEvent| { let _ = p.send_event(Ev::Menu(e.id.0)); })));

    let mut state = store::read_json(&store::data_dir().join("state.json")).unwrap_or_else(|| json!({}));
    let session = last_session(&state);
    let pending = if session.is_empty() { vec![(None, "editor", String::new())] } else { session.into_iter().map(|f| (Some(f), "editor", String::new())).collect() };
    state.as_object_mut().map(|o| o.remove("folder"));
    let mut app = App { wins: HashMap::new(), by_tao: HashMap::new(), next_win: 1, focused: 0, proxy, state, next_term: 1, quitting: false, pending, _menu: menu };

    event_loop.run(move |event, target, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::NewEvents(StartCause::Init) => {}
            Event::UserEvent(Ev::Ipc(w, body)) => app.ipc(w, &body),
            Event::UserEvent(Ev::Reply(w, id, r)) => app.reply(w, id, r),
            Event::UserEvent(Ev::Emit(w, ch, v)) => app.emit(w, ch, &v),
            Event::UserEvent(Ev::Menu(id)) => app.menu(&id),
            // to the windows with that project open (Claude's folder, or the file it touches)
            Event::UserEvent(Ev::Agent(v)) => {
                let inside = |f: &str| [&v["cwd"], &v["file"]].iter().any(|p| p.as_str().is_some_and(|p| agent::under(p, f)));
                for (&w, _) in app.wins.iter().filter(|(_, win)| win.folder.as_deref().is_some_and(inside)) {
                    app.emit(w, "agent", &v);
                }
            }
            Event::WindowEvent { window_id, event, .. } => {
                let Some(&w) = app.by_tao.get(&window_id) else { return };
                match event {
                    // the UI asks about unsaved files first, then sends "closeWindow"
                    WindowEvent::CloseRequested => app.emit(w, "close-request", &Value::Null),
                    WindowEvent::Focused(true) => app.focused = w,
                    _ => {}
                }
            }
            _ => {}
        }
        for (folder, mode, cwd) in std::mem::take(&mut app.pending) {
            app.open_window(target, folder, mode, cwd);
        }
        if app.wins.is_empty() {
            *flow = ControlFlow::Exit;
        }
    });
}

impl App {
    fn open_window(&mut self, target: &EventLoopWindowTarget<Ev>, folder: Option<String>, mode: &'static str, cwd: String) {
        let wid = self.next_win;
        self.next_win += 1;
        // new windows step down and right from the focused one, like macOS document windows
        let at = self.wins.get(&self.focused).and_then(|w| w.window.outer_position().ok()).map(|p| p.to_logical::<f64>(1.0));
        #[cfg(target_os = "macos")]
        let wb = {
            use tao::platform::macos::WindowBuilderExtMacOS;
            WindowBuilder::new().with_titlebar_transparent(true).with_title_hidden(true).with_fullsize_content_view(true)
                .with_traffic_light_inset(LogicalPosition::new(14.0, 14.0))
        };
        #[cfg(not(target_os = "macos"))]
        let wb = WindowBuilder::new();
        let size = if mode == "terminal" { LogicalSize::new(900.0, 560.0) } else { LogicalSize::new(1360.0, 860.0) };
        let mut wb = wb.with_title("Almac Coderuster").with_inner_size(size).with_min_inner_size(LogicalSize::new(560.0, 360.0));
        if let Some(p) = at {
            wb = wb.with_position(LogicalPosition::new(p.x + 28.0, p.y + 28.0));
        }
        let window = wb.build(target).expect("window");

        let p = self.proxy.clone();
        let view = WebViewBuilder::new()
            .with_custom_protocol("almac".into(), |_, req| {
                let path = req.uri().path().trim_start_matches('/');
                match Assets::get(if path.is_empty() { "index.html" } else { path }) {
                    Some(f) => wry::http::Response::builder().header("Content-Type", f.metadata.mimetype()).body(f.data),
                    None => wry::http::Response::builder().status(404).body(std::borrow::Cow::Borrowed(&b""[..])),
                }
                .unwrap()
            })
            .with_url("almac://localhost/index.html")
            .with_ipc_handler(move |req| { let _ = p.send_event(Ev::Ipc(wid, req.into_body())); })
            // the UI can read and write any file: never let an outside page load in it.
            // about:srcdoc is the sandboxed, script-less Markdown preview frame (js/viewers.js)
            .with_navigation_handler(|url| url.starts_with("almac://") || url == "about:srcdoc")
            .with_new_window_req_handler(|url, _| { let _ = std::process::Command::new("open").arg(url).spawn(); NewWindowResponse::Deny })
            .with_devtools(cfg!(debug_assertions))
            .with_accept_first_mouse(true)
            .build(&window).expect("webview");
        self.by_tao.insert(window.id(), wid);
        self.focused = wid;
        self.wins.insert(wid, Win { window, view, folder, mode, cwd, terms: HashMap::new(), lsps: HashMap::new() });
    }

    fn emit(&self, w: Wid, ch: &str, v: &Value) {
        if let Some(win) = self.wins.get(&w) {
            let _ = win.view.evaluate_script(&format!("window.__emit && __emit({},{})", json!(ch), v));
        }
    }
    fn reply(&self, w: Wid, id: u64, r: Result<Value, String>) {
        let (ok, v) = match r { Ok(v) => (true, v), Err(e) => (false, json!(e)) };
        if let Some(win) = self.wins.get(&w) {
            let _ = win.view.evaluate_script(&format!("__reply({id},{ok},{v})"));
        }
    }

    fn menu(&mut self, id: &str) {
        match id {
            "newWindow" => self.pending.push((None, "editor", String::new())),
            // every window gets the chance to keep its unsaved files; the app ends when the last one has closed
            "quit" => {
                self.quitting = true;
                for &w in self.wins.keys() {
                    self.emit(w, "close-request", &json!({ "quit": true }));
                }
            }
            _ => self.emit(self.focused, "menu", &json!(id)),
        }
    }

    fn save_state(&self) -> Result<Value, String> {
        store::write_atomic(&store::data_dir().join("state.json"), self.state.to_string().as_bytes()).map(|_| Value::Null).map_err(|e| e.to_string())
    }
    fn save_session(&mut self) {
        let mut ids: Vec<&Wid> = self.wins.keys().collect();
        ids.sort();
        self.state["session"] = json!(ids.iter().filter_map(|w| self.wins[w].folder.clone()).collect::<Vec<_>>());
        let _ = self.save_state();
    }

    fn ipc(&mut self, w: Wid, body: &str) {
        let Ok(m) = serde_json::from_str::<Value>(body) else { return };
        let Some(win) = self.wins.get(&w) else { return };
        match m["k"].as_str() {
            Some("drag") => { let _ = win.window.drag_window(); }
            Some("zoom") => win.window.set_maximized(!win.window.is_maximized()),
            Some("ask") => {
                let id = m["id"].as_u64().unwrap_or(0);
                if let Some(r) = self.ask(w, id, m["type"].as_str().unwrap_or(""), &m["arg"]) {
                    self.reply(w, id, r);
                }
            }
            _ => {}
        }
    }

    // None = the answer comes later from a thread (Ev::Reply), or the window is gone
    fn ask(&mut self, w: Wid, id: u64, ty: &str, a: &Value) -> Option<Result<Value, String>> {
        let s = |k: &str| a[k].as_str().unwrap_or("").to_string();
        let n = |k: &str| a[k].as_u64().unwrap_or(0);
        let err = |e: std::io::Error| e.to_string();
        let proxy = self.proxy.clone();
        if !self.wins.contains_key(&w) {
            return None;
        }
        // each arm borrows the window only for as long as it needs it
        macro_rules! win { () => { self.wins.get_mut(&w).unwrap() } }
        Some(match ty {
            "init" => { let win = win!(); Ok(json!({ "folder": win.folder, "mode": win.mode, "cwd": win.cwd, "theme": self.state["theme"], "recent": self.state["recent"] })) }
            "setTheme" => { self.state["theme"] = json!(s("theme")); self.save_state() }
            "setFolder" => {
                let f = s("path");
                win!().folder = Some(f.clone());
                let mut recent: Vec<Value> = self.state["recent"].as_array().cloned().unwrap_or_default();
                recent.retain(|r| r.as_str() != Some(&f));
                recent.insert(0, json!(f));
                recent.truncate(RECENT_MAX);
                self.state["recent"] = json!(recent);
                self.save_session();
                Ok(Value::Null)
            }
            "newWindow" => { self.pending.push((a["folder"].as_str().map(String::from), if a["terminal"] == true { "terminal" } else { "editor" }, s("cwd"))); Ok(Value::Null) }
            "closeWindow" => {
                let win = self.wins.remove(&w)?; // drops its terminals and language servers
                self.by_tao.remove(&win.window.id());
                // a window closed on its own leaves the session; quitting (or closing the last window) keeps it for next launch
                if !self.quitting && !self.wins.is_empty() {
                    self.save_session();
                }
                return None;
            }
            "quitCancelled" => { self.quitting = false; Ok(Value::Null) }
            "pickFolder" => Ok(rfd::FileDialog::new().pick_folder().map_or(Value::Null, |p| json!(p))),
            "confirm" => Ok(json!(rfd::MessageDialog::new().set_title("Almac Coderuster").set_description(s("text"))
                .set_buttons(rfd::MessageButtons::OkCancel).show() == rfd::MessageDialogResult::Ok)),
            "readDir" => files::list_dir(Path::new(&s("path"))),
            "readFile" => files::read_text(Path::new(&s("path"))),
            "readBase64" => files::read_base64(Path::new(&s("path"))),
            "readSheets" => files::read_sheets(Path::new(&s("path"))),
            "listFiles" => {
                let root = s("root");
                std::thread::spawn(move || { let _ = proxy.send_event(Ev::Reply(w, id, search::list(&root))); });
                return None;
            }
            // runs in this window's folder; push / pull can take a while, so off the UI thread
            "git" | "gitStatus" => {
                let Some(dir) = win!().folder.clone() else { return Some(Err("Open a folder first".into())) };
                let args: Vec<String> = a["args"].as_array().map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                let status = ty == "gitStatus";
                std::thread::spawn(move || {
                    let r = if status { git::status(&dir) } else { git::run(&dir, &args).map(Value::from) };
                    let _ = proxy.send_event(Ev::Reply(w, id, r));
                });
                return None;
            }
            "writeBase64" => files::write_base64(Path::new(&s("path")), &s("data")),
            "agentStatus" => Ok(json!(agent::connected())),
            "agentConnect" => agent::connect(a["on"] == true, &store::data_dir().join("backups")),
            "backup" => files::backup(Path::new(&s("path")), &store::data_dir().join("backups")),
            "clipCopy" => files::clip_copy(&a["paths"].as_array().map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect::<Vec<_>>()).unwrap_or_default()),
            "clipPaste" => {
                let dir = s("dir");
                std::thread::spawn(move || { let _ = proxy.send_event(Ev::Reply(w, id, files::clip_paste(Path::new(&dir)))); });
                return None;
            }
            "createFile" => files::create_file(Path::new(&s("path"))),
            "createDir" => files::create_dir(Path::new(&s("path"))),
            "rename" => files::rename(Path::new(&s("from")), Path::new(&s("to"))),
            "trash" => files::trash(Path::new(&s("path"))),
            "reveal" => std::process::Command::new("open").arg("-R").arg(s("path")).spawn().map(|_| Value::Null).map_err(err),
            "copyText" => copy_text(&s("text")).map(|_| Value::Null).map_err(err),
            // plain write, not write-and-rename: keeps the file's permissions, owner and symlinks
            "writeFile" => std::fs::write(s("path"), s("text")).map(|_| Value::Null).map_err(err),
            "search" | "replace" => {
                let ty = ty.to_string();
                let q = search::Query { root: s("root"), query: s("query"), regex: a["regex"] == true, case: a["case"] == true, word: a["word"] == true };
                let rep = s("replacement");
                std::thread::spawn(move || {
                    let r = if ty == "search" { search::find(&q) } else { search::replace(&q, &rep) };
                    let _ = proxy.send_event(Ev::Reply(w, id, r));
                });
                return None;
            }
            "termStart" => {
                let tid = self.next_term;
                self.next_term += 1;
                term::Term::start(proxy, w, tid, &s("cwd"), n("cols") as u16, n("rows") as u16).map(|t| {
                    win!().terms.insert(tid, t);
                    json!(tid)
                })
            }
            "termWrite" => win!().terms.get_mut(&n("id")).map_or(Ok(()), |t| t.write(&s("data"))).map(|_| Value::Null).map_err(err),
            "termResize" => { win!().terms.get(&n("id")).map(|t| t.resize(n("cols") as u16, n("rows") as u16)); Ok(Value::Null) }
            "termKill" => { win!().terms.remove(&n("id")); Ok(Value::Null) }
            "lspStart" => lsp::Server::start(proxy, w, &s("key"), &s("root")).map(|srv| {
                win!().lsps.insert(s("key"), srv); // replaces (and stops) this window's old server for the key
                Value::Null
            }),
            "lspSend" => match win!().lsps.get_mut(&s("key")) {
                Some(srv) => srv.send(&s("msg")).map(|_| Value::Null).map_err(err),
                None => Err("language server not running".into()),
            },
            "lspStop" => { win!().lsps.remove(&s("key")); Ok(Value::Null) }
            _ => Err(format!("unknown request: {ty}")),
        })
    }
}

// last session's folders, one window each; older versions kept a single "folder". Folders that are gone are skipped.
fn last_session(state: &Value) -> Vec<String> {
    let mut session: Vec<String> = state["session"].as_array().map(|a| a.iter().filter_map(|f| f.as_str().map(String::from)).collect()).unwrap_or_default();
    if session.is_empty() && let Some(f) = state["folder"].as_str() {
        session.push(f.to_string());
    }
    session.retain(|f| Path::new(f).is_dir());
    session
}

fn copy_text(text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut c = std::process::Command::new("pbcopy").stdin(std::process::Stdio::piped()).spawn()?;
    c.stdin.take().unwrap().write_all(text.as_bytes())?;
    c.wait().map(|_| ())
}

// Apps started from Finder get a bare PATH (no Homebrew, no ~/.cargo/bin): take the one the user's shell sets up,
// so rust-analyzer, gopls etc. are found. Gives up after 3 s if the shell profile hangs.
fn use_login_path() {
    use std::io::Read;
    use std::process::{Command, Stdio};
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let Ok(mut c) = Command::new(shell).args(["-ilc", "printf '\\n__PATH__%s__PATH__' \"$PATH\""])
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() else { return };
    for _ in 0..30 {
        if let Ok(Some(_)) = c.try_wait() {
            let mut out = String::new();
            let _ = c.stdout.take().map(|mut o| o.read_to_string(&mut out));
            if let Some(path) = out.split("__PATH__").nth(1).filter(|p| !p.is_empty()) {
                // SAFETY: called first thing in main, before any other thread exists
                unsafe { std::env::set_var("PATH", path) };
            }
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let _ = c.kill();
}

fn build_menu() -> muda::Menu {
    use muda::{Menu, MenuItem, PredefinedMenuItem, Submenu};
    let item = |id: &str, label: &str, acc: &str| MenuItem::with_id(id, label, true, acc.parse::<muda::accelerator::Accelerator>().ok());
    let sep = PredefinedMenuItem::separator;
    let menu = Menu::new();
    let app = Submenu::with_items("Almac Coderuster", true, &[
        &PredefinedMenuItem::about(None, None), &sep(), &item("palette", "Command Palette…", "CmdOrCtrl+Shift+P"), &sep(),
        &PredefinedMenuItem::hide(None), &PredefinedMenuItem::hide_others(None), &PredefinedMenuItem::show_all(None),
        &sep(), &item("quit", "Quit Almac Coderuster", "CmdOrCtrl+Q"),
    ]).unwrap();
    let file = Submenu::with_items("File", true, &[
        &item("newFile", "New File…", ""), &item("newFolder", "New Folder…", ""), &item("newWindow", "New Window", "CmdOrCtrl+Shift+N"), &sep(),
        &item("open", "Open Folder…", "CmdOrCtrl+O"), &item("recent", "Open Recent…", "Ctrl+R"), &sep(),
        &item("save", "Save", "CmdOrCtrl+S"), &item("saveAll", "Save All", "CmdOrCtrl+Alt+S"), &sep(),
        &item("close", "Close Tab", "CmdOrCtrl+W"), &item("closeWindow", "Close Window", "CmdOrCtrl+Shift+W"),
    ]).unwrap();
    // the Edit menu is what makes ⌘C / ⌘V work inside WKWebView
    let edit = Submenu::with_items("Edit", true, &[
        &PredefinedMenuItem::undo(None), &PredefinedMenuItem::redo(None), &sep(),
        &PredefinedMenuItem::cut(None), &PredefinedMenuItem::copy(None), &PredefinedMenuItem::paste(None), &PredefinedMenuItem::select_all(None), &sep(),
        &item("format", "Format Document", "Shift+Alt+F"),
    ]).unwrap();
    let view = Submenu::with_items("View", true, &[
        &item("quickOpen", "Go to File…", "CmdOrCtrl+P"), &sep(),
        &item("sidebar", "Toggle Sidebar", "CmdOrCtrl+B"), &item("files", "Files", "CmdOrCtrl+Shift+E"), &item("search", "Search", "CmdOrCtrl+Shift+F"),
        &item("replace", "Replace in Files", "CmdOrCtrl+Shift+H"), &item("problems", "Problems", "CmdOrCtrl+Shift+M"), &sep(),
        &item("terminal", "Terminal", "CmdOrCtrl+J"), &item("newTerminal", "New Terminal", ""), &item("split", "Split Terminal", ""),
        &item("maxPanel", "Maximize Panel", ""), &item("termWindow", "Terminal in New Window", ""),
    ]).unwrap();
    let window = Submenu::with_items("Window", true, &[&PredefinedMenuItem::minimize(None), &PredefinedMenuItem::fullscreen(None)]).unwrap();
    menu.append_items(&[&app, &file, &edit, &view, &window]).unwrap();
    menu
}

#[cfg(test)]
mod tests {
    use super::last_session;
    use serde_json::json;

    #[test]
    fn reopens_last_session() {
        let here = env!("CARGO_MANIFEST_DIR");
        let src = format!("{here}/src");
        assert_eq!(last_session(&json!({ "session": [here, "/no/such/dir", src] })), vec![here.to_string(), src.clone()]);
        assert_eq!(last_session(&json!({ "folder": here })), vec![here.to_string()], "older single-folder state");
        assert!(last_session(&json!({})).is_empty());
    }
}

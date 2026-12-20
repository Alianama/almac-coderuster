// Reading files for the UI: folder listings, text for the editor, images, spreadsheets.
use base64::Engine;
use serde_json::{Value, json};
use std::path::Path;

const MAX_TEXT: u64 = 20 * 1024 * 1024;
const MAX_ROWS: usize = 5000;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn list_dir(dir: &Path) -> Result<Value, String> {
    let mut items: Vec<(bool, String)> = std::fs::read_dir(dir).map_err(err)?.flatten()
        .map(|e| (e.path().is_dir(), e.file_name().to_string_lossy().into_owned()))
        .filter(|(_, name)| name != ".DS_Store" && name != ".git")
        .collect();
    items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase())));
    Ok(json!(items.into_iter().map(|(dir, name)| json!({ "name": name, "dir": dir })).collect::<Vec<_>>()))
}

pub fn read_text(path: &Path) -> Result<Value, String> {
    if std::fs::metadata(path).map_err(err)?.len() > MAX_TEXT {
        return Err("File is larger than 20 MB: not opened".into());
    }
    String::from_utf8(std::fs::read(path).map_err(err)?).map(Value::from).map_err(|_| "Binary or non-UTF-8 file: not opened".into())
}

// images are shown as data: URLs, so the UI never needs a file:// origin
pub fn read_base64(path: &Path) -> Result<Value, String> {
    Ok(json!(base64::engine::general_purpose::STANDARD.encode(std::fs::read(path).map_err(err)?)))
}

// xlsx / xlsm / xls / ods, read-only: [{ name, rows: [[cell text]], cut }] with the first 5000 rows of each sheet
/// Saves an edited document (xlsx, docx). Plain write like text files: keeps permissions and symlinks.
pub fn write_base64(path: &Path, data: &str) -> Result<Value, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(err)?;
    std::fs::write(path, bytes).map(|_| Value::Null).map_err(err)
}

/// Keeps a copy of a document before Coderuster first rewrites it; returns where.
pub fn backup(path: &Path, backups: &Path) -> Result<Value, String> {
    std::fs::create_dir_all(backups).map_err(err)?;
    Ok(json!(copy_into(path, backups)?))
}

pub fn read_sheets(path: &Path) -> Result<Value, String> {
    use calamine::Reader;
    let mut wb = calamine::open_workbook_auto(path).map_err(err)?;
    let mut sheets = vec![];
    for name in wb.sheet_names() {
        let range = wb.worksheet_range(&name).map_err(err)?;
        let rows: Vec<Vec<String>> = range.rows().take(MAX_ROWS).map(|r| r.iter().map(|c| c.to_string()).collect()).collect();
        sheets.push(json!({ "name": name, "rows": rows, "cut": range.height() > MAX_ROWS }));
    }
    Ok(json!(sheets))
}

// ---- file operations from the tree. None of them overwrite: an existing target is an error. ----
pub fn create_file(path: &Path) -> Result<Value, String> {
    std::fs::OpenOptions::new().write(true).create_new(true).open(path).map(|_| Value::Null).map_err(err)
}

pub fn create_dir(path: &Path) -> Result<Value, String> {
    std::fs::create_dir(path).map(|_| Value::Null).map_err(err)
}

// rename or move; fs::rename alone would silently replace an existing file
pub fn rename(from: &Path, to: &Path) -> Result<Value, String> {
    // a case-only rename (a.txt -> A.txt) finds "itself" on the case-insensitive macOS disk
    let case_only = from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase();
    if to.symlink_metadata().is_ok() && !case_only {
        return Err(format!("{} already exists", to.display()));
    }
    if to.starts_with(from) {
        return Err("Can't move a folder into itself".into());
    }
    std::fs::rename(from, to).map(|_| Value::Null).map_err(err)
}

// to the macOS Trash, so a mistaken delete can be put back from Finder
pub fn trash(path: &Path) -> Result<Value, String> {
    trash::delete(path).map(|_| Value::Null).map_err(err)
}

// Files on the macOS clipboard, as Finder puts them there: paste into Finder, WhatsApp, Mail... and copy from them.
// JavaScript for Automation reaches NSPasteboard without a native binding; paths go in as arguments, never into the script.
const CLIP_WRITE: &str = "function run(p){ObjC.import('AppKit');const b=$.NSPasteboard.generalPasteboard;b.clearContents;b.writeObjects($(p.map(x=>$.NSURL.fileURLWithPath(x))))}";
const CLIP_READ: &str = "function run(){ObjC.import('AppKit');const u=$.NSPasteboard.generalPasteboard.readObjectsForClassesOptions($([$.NSURL]),$({}));return JSON.stringify(u.js.filter(x=>x.isFileURL).map(x=>x.path.js))}";

fn osascript(script: &str, args: &[String]) -> Result<String, String> {
    let o = std::process::Command::new("osascript").args(["-l", "JavaScript", "-e", script]).args(args).output().map_err(err)?;
    if o.status.success() { Ok(String::from_utf8_lossy(&o.stdout).trim().to_string()) } else { Err(String::from_utf8_lossy(&o.stderr).trim().to_string()) }
}

pub fn clip_copy(paths: &[String]) -> Result<Value, String> {
    osascript(CLIP_WRITE, paths).map(|_| Value::Null)
}

/// Copies the files on the clipboard into `dir`; returns the new paths.
pub fn clip_paste(dir: &Path) -> Result<Value, String> {
    let out = osascript(CLIP_READ, &[])?;
    let paths: Vec<String> = serde_json::from_str(if out.is_empty() { "[]" } else { &out }).map_err(err)?;
    if paths.is_empty() {
        return Err("No files on the clipboard".into());
    }
    let mut made = vec![];
    for p in paths {
        made.push(copy_into(Path::new(&p), dir)?.to_string_lossy().into_owned());
    }
    Ok(serde_json::json!(made))
}

/// Copies a file or folder into `dir` like Finder: never replaces anything, a taken name becomes "name copy", "name copy 2"...
pub fn copy_into(src: &Path, dir: &Path) -> Result<std::path::PathBuf, String> {
    if dir.starts_with(src) && src.is_dir() {
        return Err("Can't copy a folder into itself".into());
    }
    let name = src.file_name().ok_or("Nothing to copy")?.to_string_lossy().into_owned();
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !src.is_dir() => (s.to_string(), format!(".{e}")),
        _ => (name.clone(), String::new()),
    };
    let mut to = dir.join(&name);
    for n in 1.. {
        if to.symlink_metadata().is_err() {
            break;
        }
        to = dir.join(if n == 1 { format!("{stem} copy{ext}") } else { format!("{stem} copy {n}{ext}") });
    }
    copy_tree(src, &to).map_err(err)?;
    Ok(to)
}

fn copy_tree(src: &Path, to: &Path) -> std::io::Result<()> {
    let meta = src.symlink_metadata()?;
    if meta.is_symlink() {
        std::os::unix::fs::symlink(std::fs::read_link(src)?, to)
    } else if meta.is_dir() {
        std::fs::create_dir(to)?;
        for e in std::fs::read_dir(src)? {
            let e = e?;
            copy_tree(&e.path(), &to.join(e.file_name()))?;
        }
        Ok(())
    } else {
        std::fs::copy(src, to).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_never_overwrites() {
        let d = std::env::temp_dir().join(format!("coderuster-copy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("src/inner")).unwrap();
        std::fs::write(d.join("a.txt"), "A").unwrap();
        std::fs::write(d.join("src/inner/x.rs"), "X").unwrap();
        let out = d.join("out");
        std::fs::create_dir(&out).unwrap();
        assert_eq!(copy_into(&d.join("a.txt"), &out).unwrap(), out.join("a.txt"));
        assert_eq!(copy_into(&d.join("a.txt"), &out).unwrap(), out.join("a copy.txt"));
        assert_eq!(copy_into(&d.join("a.txt"), &out).unwrap(), out.join("a copy 2.txt"));
        assert_eq!(copy_into(&d.join("src"), &out).unwrap(), out.join("src"));
        assert_eq!(copy_into(&d.join("src"), &out).unwrap(), out.join("src copy"));
        assert_eq!(std::fs::read_to_string(out.join("src copy/inner/x.rs")).unwrap(), "X");
        assert!(copy_into(&d.join("src"), &d.join("src/inner")).is_err(), "folder into itself");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn file_ops_never_overwrite() {
        let dir = std::env::temp_dir().join(format!("coderuster-files-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        create_dir(&dir).unwrap();
        let (a, b) = (dir.join("a.txt"), dir.join("b.txt"));
        create_file(&a).unwrap();
        assert!(create_file(&a).is_err(), "create_file must not truncate an existing file");
        std::fs::write(&b, "keep").unwrap();
        assert!(rename(&a, &b).is_err(), "rename must not replace b.txt");
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "keep");
        create_dir(&dir.join("sub")).unwrap();
        assert!(rename(&dir.join("sub"), &dir.join("sub/inner")).is_err());
        rename(&a, &dir.join("sub/a.txt")).unwrap();
        assert!(dir.join("sub/a.txt").exists() && !a.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

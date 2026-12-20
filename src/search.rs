// Search and replace across the open folder. Walks like ripgrep: .gitignore respected, hidden files skipped.
use regex::{NoExpand, Regex, RegexBuilder};
use serde_json::{Value, json};
use std::path::PathBuf;

const MAX_HITS: usize = 2000;
const MAX_SIZE: u64 = 2 * 1024 * 1024;

pub struct Query {
    pub root: String,
    pub query: String,
    pub regex: bool,
    pub case: bool,
    pub word: bool,
}

fn matcher(q: &Query) -> Result<Regex, String> {
    let pat = if q.regex { q.query.clone() } else { regex::escape(&q.query) };
    let pat = if q.word { format!(r"\b(?:{pat})\b") } else { pat };
    RegexBuilder::new(&pat).case_insensitive(!q.case).build().map_err(|e| e.to_string())
}

// text files under root, up to 2 MB; binary and non-UTF-8 files are skipped
fn files(root: &str) -> impl Iterator<Item = (PathBuf, String)> {
    ignore::WalkBuilder::new(root).build().flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()) && e.metadata().is_ok_and(|m| m.len() <= MAX_SIZE))
        .filter_map(|e| std::fs::read_to_string(e.path()).ok().map(|t| (e.into_path(), t)))
}

const MAX_LIST: usize = 50_000;

// every file under root for Go to File (⌘P), same walk rules as search
pub fn list(root: &str) -> Result<Value, String> {
    let files: Vec<PathBuf> = ignore::WalkBuilder::new(root).build().flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file())).take(MAX_LIST).map(|e| e.into_path()).collect();
    Ok(json!(files))
}

pub fn find(q: &Query) -> Result<Value, String> {
    if q.query.is_empty() {
        return Ok(json!([]));
    }
    let re = matcher(q)?;
    let mut hits = vec![];
    for (path, text) in files(&q.root) {
        for (i, line) in text.lines().enumerate() {
            if let Some(m) = re.find(line) {
                let col = line[..m.start()].encode_utf16().count() + 1; // Monaco columns count UTF-16 units
                hits.push(json!({ "path": path, "line": i + 1, "col": col, "len": line[m.range()].encode_utf16().count(), "text": line.chars().take(240).collect::<String>() }));
                if hits.len() >= MAX_HITS {
                    return Ok(json!(hits));
                }
            }
        }
    }
    Ok(json!(hits))
}

// Replaces every match on disk. Returns the changed paths. With regex on, $1 / ${name} in the replacement refer to groups.
pub fn replace(q: &Query, with: &str) -> Result<Value, String> {
    if q.query.is_empty() {
        return Ok(json!([]));
    }
    let re = matcher(q)?;
    let mut changed = vec![];
    for (path, text) in files(&q.root) {
        let new = if q.regex { re.replace_all(&text, with) } else { re.replace_all(&text, NoExpand(with)) };
        if new != text {
            std::fs::write(&path, new.as_bytes()).map_err(|e| format!("{}: {e}", path.display()))?;
            changed.push(path);
        }
    }
    Ok(json!(changed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_and_replaces() {
        let dir = std::env::temp_dir().join(format!("coderuster-search-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/a.rs"), "fn main() {\n    let x = 1; // Foo\n}\n").unwrap();
        std::fs::write(dir.join("b.bin"), [0xff, 0xfe, b'f', b'o', b'o']).unwrap();
        let q = |query: &str, regex, case| Query { root: dir.to_string_lossy().into(), query: query.into(), regex, case, word: false };

        let hits = find(&q("foo", false, false)).unwrap();
        assert_eq!(hits.as_array().unwrap().len(), 1, "non-UTF-8 file skipped, case-insensitive match found");
        assert_eq!((hits[0]["line"].as_u64(), hits[0]["col"].as_u64()), (Some(2), Some(19)));
        assert_eq!(find(&q("foo", false, true)).unwrap().as_array().unwrap().len(), 0);
        assert!(find(&q("(", true, false)).is_err());
        let word = |query: &str| find(&Query { word: true, ..q(query, false, false) }).unwrap().as_array().unwrap().len();
        assert_eq!((word("mai"), word("main")), (0, 1));

        replace(&q("$x", false, false), "nope").unwrap(); // literal: no match, nothing written
        replace(&q(r"let (\w+)", true, true), "let mut $1").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("src/a.rs")).unwrap(), "fn main() {\n    let mut x = 1; // Foo\n}\n");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

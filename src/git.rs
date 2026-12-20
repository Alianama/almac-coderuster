// Source control through the git command line: the user's own git, config, credential helper and ssh keys.
use serde_json::{Value, json};
use std::process::{Command, Stdio};

/// Runs git in `dir`. Never waits for a prompt: no terminal for passwords, no editor for merge messages.
pub fn run(dir: &str, args: &[String]) -> Result<String, String> {
    let o = Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("git: {e}"))?;
    let (out, err) = (String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr).into_owned());
    if o.status.success() { Ok(out) } else { Err(if err.trim().is_empty() { out } else { err }.trim().to_string()) }
}

/// Branch, upstream, ahead/behind and the changed files (paths relative to the repository root).
pub fn status(dir: &str) -> Result<Value, String> {
    let Ok(prefix) = run(dir, &["rev-parse".into(), "--show-prefix".into()]) else { return Ok(json!({ "repo": false })) };
    let out = run(dir, &["status", "--porcelain=v1", "-b", "-z", "--untracked-files=all"].map(String::from))?;
    let mut parts = out.split('\0').filter(|p| !p.is_empty());
    let head = parts.next().unwrap_or("## ").trim_start_matches("## ");
    let (branch, upstream, ahead, behind) = parse_branch(head);
    let (mut staged, mut changes) = (vec![], vec![]);
    while let Some(e) = parts.next() {
        let (x, y, path) = (&e[0..1], &e[1..2], &e[3..]);
        if x == "R" || x == "C" {
            parts.next(); // the old name of a rename
        }
        if x == "U" || y == "U" || (x == y && (x == "A" || x == "D")) {
            changes.push(json!({ "path": path, "code": "!" })); // merge conflict
            continue;
        }
        if x != " " && x != "?" {
            staged.push(json!({ "path": path, "code": x }));
        }
        if y != " " {
            changes.push(json!({ "path": path, "code": if y == "?" { "U" } else { y } }));
        }
    }
    Ok(json!({ "repo": true, "prefix": prefix.trim(), "branch": branch, "upstream": upstream, "ahead": ahead, "behind": behind, "staged": staged, "changes": changes }))
}

// "main...origin/main [ahead 1, behind 2]", "No commits yet on main", "HEAD (no branch)"
fn parse_branch(head: &str) -> (String, Option<String>, u32, u32) {
    if let Some(b) = head.strip_prefix("No commits yet on ") {
        return (b.to_string(), None, 0, 0);
    }
    let (local, rest) = head.split_once("...").unwrap_or((head, ""));
    let (up, counts) = rest.split_once(" [").unwrap_or((rest, ""));
    let count = |k: &str| counts.split(", ").find_map(|c| c.trim_end_matches(']').strip_prefix(k)?.trim().parse().ok()).unwrap_or(0);
    (local.to_string(), (!up.is_empty()).then(|| up.to_string()), count("ahead"), count("behind"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_branch_line() {
        assert_eq!(parse_branch("main...origin/main [ahead 1, behind 2]"), ("main".into(), Some("origin/main".into()), 1, 2));
        assert_eq!(parse_branch("dev"), ("dev".into(), None, 0, 0));
        assert_eq!(parse_branch("No commits yet on main"), ("main".into(), None, 0, 0));
    }

    #[test]
    fn reports_staged_and_changed_files() {
        let d = std::env::temp_dir().join(format!("almac-git-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("sub")).unwrap();
        let dir = d.to_str().unwrap();
        let git = |a: &[&str]| run(dir, &a.iter().map(|s| s.to_string()).collect::<Vec<_>>()).unwrap();
        assert_eq!(status(dir).unwrap()["repo"], false);
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "t@t"]);
        git(&["config", "user.name", "t"]);
        std::fs::write(d.join("a.txt"), "1").unwrap();
        std::fs::write(d.join("old.txt"), "same content here").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-qm", "first"]);
        std::fs::write(d.join("a.txt"), "2").unwrap();
        std::fs::write(d.join("sub/new file.txt"), "n").unwrap();
        git(&["mv", "old.txt", "renamed.txt"]);
        let s = status(dir).unwrap();
        assert_eq!(s["branch"], "main");
        assert_eq!(s["staged"], json!([{ "path": "renamed.txt", "code": "R" }]));
        assert_eq!(s["changes"], json!([{ "path": "a.txt", "code": "M" }, { "path": "sub/new file.txt", "code": "U" }]));
        assert_eq!(status(d.join("sub").to_str().unwrap()).unwrap()["prefix"], "sub/");
        assert!(run(dir, &["no-such-command".into()]).is_err());
        std::fs::remove_dir_all(&d).unwrap();
    }
}

//! End-to-end tests for the folder rules: `max-folder-files` and `max-folder-dirs` through the
//! real binary, over scratch directory trees.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::Value;

const FILES: &str = "carburetor/max-folder-files";
const DIRS: &str = "carburetor/max-folder-dirs";

fn run_in(cwd: &Path, arguments: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_carburetor-lint"))
        .current_dir(cwd)
        .args(arguments)
        .output()
        .expect("the binary runs")
}

/// A fresh scratch tree. An entry ending in `/` is a directory, any other a file with the given
/// text; parents are created as needed.
fn tree(entries: &[(&str, &str)]) -> PathBuf {
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let id = COUNTER.fetch_add(1, Ordering::Relaxed);
    let root = std::env::temp_dir().join(format!(
        "carburetor-folders-cli-{}-{id}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();

    for (name, text) in entries {
        let path = root.join(name.trim_end_matches('/'));
        if name.ends_with('/') {
            std::fs::create_dir_all(&path).unwrap();
        } else {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, text).unwrap();
        }
    }

    root
}

/// `count` empty files `prefix0.txt` … in `dir` (relative to the tree root; "" for the root).
fn files(dir: &str, prefix: &str, count: usize) -> Vec<(String, String)> {
    (0..count)
        .map(|index| {
            let name = if dir.is_empty() {
                format!("{prefix}{index}.txt")
            } else {
                format!("{dir}/{prefix}{index}.txt")
            };
            (name, String::new())
        })
        .collect()
}

/// `count` directories `prefix0/` … in `dir`, each holding one file so they are not empty.
fn dirs(dir: &str, prefix: &str, count: usize) -> Vec<(String, String)> {
    (0..count)
        .map(|index| {
            let base = if dir.is_empty() {
                format!("{prefix}{index}")
            } else {
                format!("{dir}/{prefix}{index}")
            };
            (format!("{base}/keep.txt"), String::new())
        })
        .collect()
}

fn build(parts: &[Vec<(String, String)>], extra: &[(&str, &str)]) -> PathBuf {
    let mut entries: Vec<(&str, &str)> = extra.to_vec();
    for part in parts {
        for (name, text) in part {
            entries.push((name.as_str(), text.as_str()));
        }
    }

    tree(&entries)
}

fn json(cwd: &Path, arguments: &[&str]) -> Vec<Value> {
    let mut full = vec!["--format=json"];
    full.extend_from_slice(arguments);
    let output = run_in(cwd, &full);
    let text = String::from_utf8_lossy(&output.stdout).to_string();

    serde_json::from_str::<Value>(&text)
        .unwrap_or_else(|error| panic!("output is not JSON ({error}): {text}"))
        .as_array()
        .expect("the top level is an array")
        .clone()
}

fn code(output: &Output) -> i32 {
    output.status.code().expect("the process exited normally")
}

fn rules_of(found: &[Value]) -> Vec<String> {
    found
        .iter()
        .map(|item| item["rule"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn both_rules_are_off_by_default() {
    let root = build(&[files("", "f", 30), dirs("", "d", 30)], &[]);

    assert!(json(&root, &["."]).is_empty());
    assert_eq!(code(&run_in(&root, &["."])), 0);
}

#[test]
fn too_many_files_fail_the_run_at_error() {
    let root = build(&[files("", "f", 11)], &[]);
    let rule = format!("{FILES}=error");
    let output = run_in(&root, &["--rule", &rule, "."]);
    let text = String::from_utf8_lossy(&output.stdout).to_string();

    assert_eq!(code(&output), 1, "{text}");
    assert!(text.contains(FILES), "{text}");
    assert!(text.contains("11 files"), "{text}");
}

#[test]
fn the_diagnostic_sits_on_the_folder_at_line_one() {
    let root = build(&[files("big", "f", 12)], &[]);
    let rule = format!("{FILES}=error");

    let found = json(&root, &["--rule", &rule, "."]);

    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["rule"], FILES);
    assert_eq!(found[0]["severity"], "error");
    assert_eq!(found[0]["file"], "./big");
    assert_eq!(found[0]["line"], 1);
    assert_eq!(found[0]["column"], 1);
}

#[test]
fn exactly_ten_files_are_fine_and_a_warning_does_not_fail_the_run() {
    let ten = build(&[files("", "f", 10)], &[]);
    let eleven = build(&[files("", "f", 11)], &[]);
    let error = format!("{FILES}=error");
    let warn = format!("{FILES}=warn");

    assert!(json(&ten, &["--rule", &error, "."]).is_empty());
    assert_eq!(code(&run_in(&eleven, &["--rule", &warn, "."])), 0);
    assert_eq!(
        code(&run_in(&eleven, &["--rule", &warn, "--deny-warnings", "."])),
        1
    );
}

#[test]
fn too_many_subfolders_are_reported_by_the_dirs_rule_alone() {
    let root = build(&[dirs("", "d", 11)], &[]);
    let files_rule = format!("{FILES}=error");
    let dirs_rule = format!("{DIRS}=error");

    let found = json(&root, &["--rule", &files_rule, "--rule", &dirs_rule, "."]);

    assert_eq!(rules_of(&found), [DIRS]);
    assert!(found[0]["message"]
        .as_str()
        .unwrap()
        .contains("11 subfolders"));
}

#[test]
fn files_and_subfolders_are_counted_separately() {
    // Eleven entries in all, but ten files and one folder: neither limit is crossed.
    let root = build(&[files("", "f", 10), dirs("", "d", 1)], &[]);
    let files_rule = format!("{FILES}=error");
    let dirs_rule = format!("{DIRS}=error");

    assert!(json(&root, &["--rule", &files_rule, "--rule", &dirs_rule, "."]).is_empty());
}

#[test]
fn every_crowded_folder_in_the_tree_is_reported() {
    let root = build(
        &[
            files("a", "f", 11),
            files("b/inner", "f", 11),
            files("c", "f", 3),
        ],
        &[],
    );
    let rule = format!("{FILES}=error");

    let found = json(&root, &["--rule", &rule, "."]);
    let mut where_: Vec<&str> = found
        .iter()
        .map(|item| item["file"].as_str().unwrap())
        .collect();
    where_.sort();

    assert_eq!(where_, ["./a", "./b/inner"]);
}

#[test]
fn the_config_max_moves_the_limit() {
    let root = build(
        &[files("", "f", 3)],
        &[(
            "limits.json",
            r#"{"rules": {"carburetor/max-folder-files": ["error", {"max": 2}]}}"#,
        )],
    );

    // limits.json itself is a fourth file in the folder.
    let found = json(&root, &["--config=limits.json", "."]);

    assert_eq!(rules_of(&found), [FILES]);
    assert!(found[0]["message"].as_str().unwrap().contains("4 files"));
    assert!(found[0]["message"].as_str().unwrap().contains("2 allowed"));
}

#[test]
fn an_override_exempts_one_folder() {
    let root = build(
        &[files("legacy", "f", 20), files("fresh", "f", 20)],
        &[(
            "exempt.json",
            r#"{
                "rules": {"carburetor/max-folder-files": "error"},
                "overrides": [{"files": ["legacy"], "rules": {"carburetor/max-folder-files": "off"}}]
            }"#,
        )],
    );

    let found = json(&root, &["--config=exempt.json", "."]);

    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["file"], "./fresh");
}

#[test]
fn ignored_and_never_walked_folders_do_not_count() {
    let root = build(
        &[
            files("node_modules/pkg", "f", 40),
            files("generated", "f", 40),
            files("src", "f", 2),
        ],
        &[(
            "ignoring.json",
            r#"{"rules": {"carburetor/max-folder-files": "error"}, "ignore": ["generated"]}"#,
        )],
    );

    assert!(json(&root, &["--config=ignoring.json", "."]).is_empty());
}

#[test]
fn an_invalid_max_is_a_broken_config() {
    let root = build(
        &[],
        &[(
            "bad.json",
            r#"{"rules": {"carburetor/max-folder-dirs": ["error", {"max": 0}]}}"#,
        )],
    );

    assert_eq!(code(&run_in(&root, &["--config=bad.json", "."])), 2);
}

#[test]
fn the_folder_rules_are_known_to_the_command_line() {
    let root = build(&[], &[("a.txt", "")]);

    for rule in [FILES, DIRS] {
        let setting = format!("{rule}=off");

        assert_eq!(
            code(&run_in(&root, &["--rule", &setting, "."])),
            0,
            "{rule}"
        );
    }
}

#[test]
fn folder_findings_sort_with_the_file_findings() {
    let offender = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/offender.tsx"
    ))
    .unwrap();
    let root = build(
        &[files("src", "f", 12)],
        &[("src/offender.tsx", offender.as_str())],
    );
    let rule = format!("{FILES}=error");

    let found = json(&root, &["--rule", &rule, "."]);

    // The folder sorts before the file inside it.
    assert_eq!(
        rules_of(&found),
        [FILES, "carburetor/no-lifecycle-class-property"]
    );
    assert_eq!(found[0]["file"], "./src");
    assert_eq!(found[1]["file"], "./src/offender.tsx");
}

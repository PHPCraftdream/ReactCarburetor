//! End-to-end tests for `require-blank-line-before-tsdoc` through the real binary: severity,
//! `--fix`, `--stdin`, suppression and config, over scratch files.

use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::Value;

const RULE: &str = "carburetor/require-blank-line-before-tsdoc";

const TOUCHING: &str = "const before = 1;\n/** Adds one. */\nexport function addOne(value: number): number {\n    return value + 1;\n}\n";
const SPACED: &str = "const before = 1;\n\n/** Adds one. */\nexport function addOne(value: number): number {\n    return value + 1;\n}\n";

fn run_in(cwd: &Path, arguments: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_carburetor-lint"))
        .current_dir(cwd)
        .args(arguments)
        .output()
        .expect("the binary runs")
}

/// A fresh scratch directory holding `files`; unique per call so parallel tests never collide.
fn workspace(files: &[(&str, &str)]) -> PathBuf {
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let id = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "carburetor-tsdoc-spacing-{}-{id}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    for (name, text) in files {
        std::fs::write(dir.join(name), text).unwrap();
    }

    dir
}

fn code(output: &Output) -> i32 {
    output.status.code().expect("the process exited normally")
}

fn diagnostics(cwd: &Path, arguments: &[&str]) -> Vec<Value> {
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

fn enable() -> String {
    format!("{RULE}=error")
}

#[test]
fn the_rule_is_off_by_default() {
    let dir = workspace(&[("touching.ts", TOUCHING)]);

    assert!(diagnostics(&dir, &["touching.ts"]).is_empty());
    assert_eq!(code(&run_in(&dir, &["touching.ts"])), 0);
}

#[test]
fn a_touching_doc_fails_the_run_and_reports_at_the_comment() {
    let dir = workspace(&[("touching.ts", TOUCHING)]);
    let rule = enable();

    let output = run_in(&dir, &["--rule", &rule, "touching.ts"]);
    let found = diagnostics(&dir, &["--rule", &rule, "touching.ts"]);

    assert_eq!(code(&output), 1);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["rule"], RULE);
    assert_eq!(found[0]["severity"], "error");
    assert_eq!(found[0]["line"], 2);
    assert_eq!(found[0]["column"], 1);
    assert!(found[0]["message"].as_str().unwrap().contains("'addOne'"));
    assert_eq!(found[0]["fix"]["text"], "\n");
}

#[test]
fn a_spaced_doc_is_clean() {
    let dir = workspace(&[("spaced.ts", SPACED)]);
    let rule = enable();

    assert!(diagnostics(&dir, &["--rule", &rule, "spaced.ts"]).is_empty());
}

#[test]
fn fix_adds_the_blank_line_and_the_next_run_is_clean() {
    let dir = workspace(&[("touching.ts", TOUCHING)]);
    let rule = enable();

    let fixed = run_in(&dir, &["--fix", "--rule", &rule, "touching.ts"]);

    assert_eq!(
        code(&fixed),
        0,
        "{}",
        String::from_utf8_lossy(&fixed.stdout)
    );
    assert_eq!(
        std::fs::read_to_string(dir.join("touching.ts")).unwrap(),
        SPACED
    );
    assert!(diagnostics(&dir, &["--rule", &rule, "touching.ts"]).is_empty());
}

#[test]
fn fix_dry_run_previews_without_writing() {
    let dir = workspace(&[("touching.ts", TOUCHING)]);
    let rule = enable();

    let output = run_in(&dir, &["--fix-dry-run", "--rule", &rule, "touching.ts"]);

    assert_eq!(
        std::fs::read_to_string(dir.join("touching.ts")).unwrap(),
        TOUCHING
    );
    let printed = String::from_utf8_lossy(&output.stdout).to_string();

    assert_eq!(code(&output), 0, "{printed}");
    assert!(printed.contains("--- "), "{printed}");
    assert!(printed.contains("no problems found"), "{printed}");
}

#[test]
fn a_disable_directive_above_the_doc_silences_it() {
    let source = format!(
        "const before = 1;\n// carburetor-disable-next-line {RULE}\n/** Adds one. */\nexport const one = 1;\n"
    );
    let dir = workspace(&[("silenced.ts", &source)]);
    let rule = enable();

    assert!(diagnostics(&dir, &["--rule", &rule, "silenced.ts"]).is_empty());
}

#[test]
fn the_config_file_switches_the_rule_on_per_directory() {
    let dir = workspace(&[
        ("touching.ts", TOUCHING),
        (
            "on.json",
            r#"{"rules": {"carburetor/require-blank-line-before-tsdoc": "warn"}}"#,
        ),
    ]);

    let found = diagnostics(&dir, &["--config=on.json", "touching.ts"]);

    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["severity"], "warn");
    assert_eq!(code(&run_in(&dir, &["--config=on.json", "touching.ts"])), 0);
}

#[test]
fn stdin_checks_an_unsaved_buffer() {
    use std::io::Write;

    let dir = workspace(&[]);
    let rule = enable();
    let mut child = Command::new(env!("CARGO_BIN_EXE_carburetor-lint"))
        .current_dir(&dir)
        .args(["--format=json", "--rule", &rule, "--stdin", "buffer.ts"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("the binary runs");

    child
        .stdin
        .as_mut()
        .expect("stdin is piped")
        .write_all(TOUCHING.as_bytes())
        .expect("the buffer is written");

    let output = child.wait_with_output().expect("the binary finishes");
    let found: Value = serde_json::from_slice(&output.stdout).expect("JSON output");

    assert_eq!(found.as_array().unwrap().len(), 1);
    assert_eq!(found[0]["file"], "buffer.ts");
    assert_eq!(found[0]["rule"], RULE);
}

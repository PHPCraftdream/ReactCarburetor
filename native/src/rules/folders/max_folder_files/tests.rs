use super::*;
use std::path::PathBuf;

fn folder(files: usize, dirs: usize) -> Folder {
    Folder {
        path: PathBuf::from("src/widgets"),
        files,
        dirs,
    }
}

fn config(json: &str) -> Config {
    Config::from_json(json).unwrap()
}

#[test]
fn the_rule_id_is_prefixed() {
    assert_eq!(RULE, "carburetor/max-folder-files");
}

#[test]
fn ten_files_pass_and_eleven_are_reported_by_default() {
    let config = config("{}");

    assert!(check(&folder(10, 0), &config).is_none());
    assert!(check(&folder(11, 0), &config).is_some());
}

#[test]
fn the_report_sits_on_the_folder_and_names_the_count_and_the_limit() {
    let found = check(&folder(14, 0), &config("{}")).unwrap();

    assert_eq!(found.rule, RULE);
    assert_eq!(found.file, "src/widgets");
    assert_eq!((found.line, found.column), (1, 1));
    assert!(found.message.contains("14 files"), "{}", found.message);
    assert!(found.message.contains("10"), "{}", found.message);
}

#[test]
fn subfolders_are_not_counted_as_files() {
    assert!(check(&folder(3, 50), &config("{}")).is_none());
}

#[test]
fn the_max_option_moves_the_limit_both_ways() {
    let strict = config(r#"{"rules": {"max-folder-files": ["error", {"max": 2}]}}"#);
    let loose = config(r#"{"rules": {"max-folder-files": ["error", {"max": 50}]}}"#);

    assert!(check(&folder(2, 0), &strict).is_none());
    assert!(check(&folder(3, 0), &strict).is_some());
    assert!(check(&folder(50, 0), &loose).is_none());
    assert!(check(&folder(51, 0), &loose).is_some());
}

#[test]
fn the_dirs_option_does_not_leak_into_this_rule() {
    let config = config(r#"{"rules": {"max-folder-dirs": ["error", {"max": 1}]}}"#);

    assert!(check(&folder(10, 0), &config).is_none());
}

#[test]
fn an_invalid_max_is_a_config_error() {
    for bad in [
        r#"{"max": 0}"#,
        r#"{"max": -3}"#,
        r#"{"max": "ten"}"#,
        r#"{"limit": 5}"#,
    ] {
        let json = format!(r#"{{"rules": {{"max-folder-files": ["error", {bad}]}}}}"#);

        assert!(Config::from_json(&json).is_err(), "{bad}");
    }
}

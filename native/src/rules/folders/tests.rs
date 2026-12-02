use super::*;
use crate::config::Config;

fn folder(path: &str, files: usize, dirs: usize) -> Folder {
    Folder {
        path: PathBuf::from(path),
        files,
        dirs,
    }
}

fn run(json: &str, folders: &[Folder]) -> Vec<Diagnostic> {
    check(folders, &Config::from_json(json).unwrap(), &[]).unwrap()
}

#[test]
fn both_rules_are_off_by_default() {
    assert!(run("{}", &[folder("src", 500, 500)]).is_empty());
}

#[test]
fn a_rule_that_is_on_reports_at_its_severity_on_the_folder_itself() {
    let found = run(
        r#"{"rules": {"max-folder-files": "warn"}}"#,
        &[folder("src", 11, 3)],
    );

    assert_eq!(found.len(), 1);
    assert_eq!(found[0].rule, "carburetor/max-folder-files");
    assert_eq!(found[0].severity, Severity::Warn);
    assert_eq!(found[0].file, "src");
    assert_eq!((found[0].line, found[0].column), (1, 1));
    assert!(found[0].fix.is_none());
}

#[test]
fn a_folder_at_exactly_the_limit_passes() {
    let found = run(
        r#"{"rules": {"max-folder-files": "error", "max-folder-dirs": "error"}}"#,
        &[folder("src", 10, 10)],
    );

    assert!(found.is_empty());
}

#[test]
fn the_two_rules_count_independently() {
    let both = r#"{"rules": {"max-folder-files": "error", "max-folder-dirs": "error"}}"#;

    let rules = |folders: &[Folder]| -> Vec<String> {
        run(both, folders)
            .into_iter()
            .map(|diagnostic| diagnostic.rule)
            .collect()
    };

    assert_eq!(
        rules(&[folder("a", 11, 2)]),
        ["carburetor/max-folder-files"]
    );
    assert_eq!(rules(&[folder("a", 2, 11)]), ["carburetor/max-folder-dirs"]);
    assert_eq!(
        rules(&[folder("a", 11, 11)]),
        ["carburetor/max-folder-files", "carburetor/max-folder-dirs"]
    );
}

#[test]
fn each_rule_has_its_own_max() {
    let found = run(
        r#"{"rules": {
            "max-folder-files": ["error", {"max": 20}],
            "max-folder-dirs": ["error", {"max": 2}]
        }}"#,
        &[folder("src", 15, 3)],
    );

    assert_eq!(found.len(), 1);
    assert_eq!(found[0].rule, "carburetor/max-folder-dirs");
    assert!(found[0].message.contains("3 subfolders"));
}

#[test]
fn an_override_can_switch_a_rule_off_for_one_folder() {
    let json = r#"{
        "rules": {"max-folder-files": "error"},
        "overrides": [{"files": ["src/legacy"], "rules": {"max-folder-files": "off"}}]
    }"#;
    let found = run(
        json,
        &[folder("src/legacy", 30, 0), folder("src/new", 30, 0)],
    );

    assert_eq!(found.len(), 1);
    assert_eq!(found[0].file, "src/new");
}

#[test]
fn an_override_can_switch_a_rule_on_for_one_folder_only() {
    let json = r#"{
        "overrides": [{"files": ["src/big"], "rules": {"max-folder-files": ["warn", {"max": 4}]}}]
    }"#;
    let config = Config::from_json(json).unwrap();

    assert!(config.may_report("carburetor/max-folder-files"));
    assert!(!config.may_report("carburetor/max-folder-dirs"));

    let found = check(
        &[folder("src/big", 5, 0), folder("src/other", 5, 0)],
        &config,
        &[],
    )
    .unwrap();

    assert_eq!(found.len(), 1);
    assert_eq!(found[0].file, "src/big");
    assert_eq!(found[0].severity, Severity::Warn);
}

#[test]
fn a_command_line_severity_overrides_the_config() {
    let config = Config::from_json("{}").unwrap();
    let overrides = vec![("carburetor/max-folder-dirs".to_string(), Severity::Error)];

    let found = check(&[folder("src", 0, 11)], &config, &overrides).unwrap();

    assert_eq!(found.len(), 1);
    assert_eq!(found[0].severity, Severity::Error);
}

#[test]
fn the_reported_path_uses_forward_slashes() {
    let found = run(
        r#"{"rules": {"max-folder-files": "error"}}"#,
        &[Folder {
            path: PathBuf::from("src").join("deep"),
            files: 11,
            dirs: 0,
        }],
    );

    assert_eq!(found[0].file, "src/deep");
}

#[test]
fn may_report_is_false_when_nothing_could_turn_a_rule_on() {
    let config = Config::from_json(r#"{"rules": {"max-folder-files": "off"}}"#).unwrap();

    assert!(!config.may_report("carburetor/max-folder-files"));
    assert!(!config.may_report("max-folder-dirs"));
}

#[test]
fn every_folder_rule_is_a_known_rule_that_starts_off() {
    let config = Config::from_json("{}").unwrap();

    for (rule, _) in FOLDER_REGISTRY {
        assert!(
            crate::config::DEFAULT_SEVERITIES
                .iter()
                .any(|(known, _)| format!("carburetor/{known}") == rule),
            "{rule} must be a known rule"
        );
        assert_eq!(config.severity(rule), Severity::Off, "{rule}");
    }
}

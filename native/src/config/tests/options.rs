//! The per-rule options tests, split out of `tests.rs` for size.

use super::{json, parse};
use crate::config::{ModuleFunctionScope, Severity};

#[test]
fn module_function_scope_defaults_to_all_and_parses_both_spellings() {
    assert_eq!(
        parse("{}").unwrap().module_function_scope(),
        ModuleFunctionScope::All
    );

    let classes =
        parse(r#"{"rules": {"require-module-function": ["warn", {"scope": "classes"}]}}"#).unwrap();

    assert_eq!(
        classes.module_function_scope(),
        ModuleFunctionScope::Classes
    );
    assert_eq!(classes.severity("require-module-function"), Severity::Warn);
}

#[test]
fn module_function_scope_rejects_unknown_values_and_keys() {
    assert!(
        parse(r#"{"rules": {"require-module-function": ["warn", {"scope": "bogus"}]}}"#).is_err()
    );
    assert!(parse(r#"{"rules": {"require-module-function": ["warn", {"unknown": 1}]}}"#).is_err());
    assert!(parse(r#"{"rules": {"require-module-function": ["warn", "classes"]}}"#).is_err());
}

#[test]
fn another_rules_options_stay_verbatim() {
    let config =
        parse(r#"{"rules": {"require-effect-deps": ["warn", {"any": {"nested": 1}}]}}"#).unwrap();

    assert_eq!(
        config.rules["require-effect-deps"].options,
        Some(json!({"any": {"nested": 1}}))
    );
}

#[test]
fn command_line_overrides_win_and_validate() {
    let mut config = parse("{}").unwrap();

    config
        .override_rule("require-effect-deps", Severity::Error)
        .unwrap();
    assert_eq!(config.severity("require-effect-deps"), Severity::Error);

    config
        .override_rule("carburetor/no-module-level-store", Severity::Warn)
        .unwrap();
    assert_eq!(config.severity("no-module-level-store"), Severity::Warn);

    assert!(config
        .override_rule("no-such-rule", Severity::Error)
        .is_err());
}

#[test]
fn folder_limits_default_to_ten_each_and_read_their_own_max() {
    let defaults = parse("{}").unwrap();

    assert_eq!(defaults.max_folder_files(), 10);
    assert_eq!(defaults.max_folder_dirs(), 10);

    let tuned = parse(
        r#"{"rules": {"max-folder-files": ["warn", {"max": 25}], "max-folder-dirs": ["error", {"max": 4}]}}"#,
    )
    .unwrap();

    assert_eq!(tuned.max_folder_files(), 25);
    assert_eq!(tuned.max_folder_dirs(), 4);
    assert_eq!(tuned.severity("max-folder-files"), Severity::Warn);
    assert_eq!(
        tuned.severity("carburetor/max-folder-dirs"),
        Severity::Error
    );
}

#[test]
fn folder_limits_reject_a_zero_a_wrong_type_and_unknown_keys() {
    for rule in ["max-folder-files", "max-folder-dirs"] {
        for bad in [r#"{"max": 0}"#, r#"{"max": "ten"}"#, r#"{"files": 3}"#] {
            let text = format!(r#"{{"rules": {{"{rule}": ["warn", {bad}]}}}}"#);

            assert!(parse(&text).is_err(), "{rule} {bad}");
        }
    }
}

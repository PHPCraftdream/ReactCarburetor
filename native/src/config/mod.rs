//! Configuration for the linter — severities per rule, per-rule options, and extra ignore
//! patterns; defaults mirror the JavaScript preset.
//!
//! A config file is optional. It may override how hard each rule reports and add glob patterns
//! for the file walk; every rule it does not mention reports at its recommended severity, the
//! same values the ESLint preset ships.

use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use globset::GlobSet;
use ignore::overrides::OverrideBuilder;
use serde::Serialize;

/// The "carburetor/" prefix rule ids wear in config files and diagnostics. Keys are stored and
/// matched by bare name everywhere in this module: the prefix is presentation, the bare name is
/// identity.
const PREFIX: &str = "carburetor/";

/// The config file looked up in the current directory when no explicit path is given. The name
/// mirrors `.oxlintrc.json`, the config this project already ships, so the two sit side by side
/// recognisably at a consumer's project root. JSON because serde_json is already a pinned
/// dependency and the whole toolchain — oxlint, the ESLint host, this crate — shares the format:
/// one format, no second parser. Parent directories are not searched: the bridge that invokes
/// this binary knows the project root and passes `--config` explicitly.
const CONFIG_FILE: &str = ".carburetorrc.json";

/// How hard a rule reports. Serialized lowercase, the spelling both config files and the JSON
/// output use, so a diagnostic's severity reads back as a valid config value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warn,
    Off,
}

impl Severity {
    /// The word this severity is written as, for human output and messages.
    pub fn label(self) -> &'static str {
        match self {
            Severity::Error => "error",
            Severity::Warn => "warn",
            Severity::Off => "off",
        }
    }
}

/// Parses "error"/"warn"/"off" (for the command line); anything else -> `None`.
pub fn parse_severity(text: &str) -> Option<Severity> {
    match text {
        "error" => Some(Severity::Error),
        "warn" => Some(Severity::Warn),
        "off" => Some(Severity::Off),
        _ => None,
    }
}

/// One rule's setting: how hard it reports, plus options it may consume.
#[derive(Debug, Clone, PartialEq)]
pub struct RuleSetting {
    pub severity: Severity,
    pub options: Option<serde_json::Value>,
}

/// The recommended severities, mirroring `plugin/src/recommended.mts`, which is the single source
/// of truth for strictness — this table exists so the native binary agrees with it by default, and
/// the conformance corpus is what keeps the two from drifting apart.
pub const DEFAULT_SEVERITIES: &[(&str, Severity)] = &[
    ("max-folder-dirs", Severity::Off),
    ("max-folder-files", Severity::Off),
    ("max-line-length", Severity::Off),
    ("max-render-depth", Severity::Warn),
    ("max-render-lines", Severity::Warn),
    ("no-async-effect", Severity::Error),
    ("no-async-transaction", Severity::Error),
    ("no-blank-line-after-tsdoc", Severity::Off),
    ("no-closure-in-update", Severity::Warn),
    ("no-capturing-hook-selector", Severity::Warn),
    ("no-computed-get-in-computed", Severity::Error),
    ("no-computed-get-in-render", Severity::Error),
    ("no-computed-in-render", Severity::Error),
    ("no-props-in-computed", Severity::Error),
    ("no-direct-data-write", Severity::Warn),
    ("no-duplicate-effect-name", Severity::Error),
    ("no-escaping-tracked-data", Severity::Warn),
    ("no-external-data-mutation", Severity::Error),
    ("no-function-in-render", Severity::Warn),
    ("no-get-data-in-render", Severity::Error),
    ("no-handler-created-in-render", Severity::Warn),
    ("no-lifecycle-class-property", Severity::Error),
    ("no-memo-over-store-read", Severity::Warn),
    ("no-module-level-store", Severity::Off),
    ("no-unrecognized-base", Severity::Warn),
    ("no-store-read-in-effect-deps", Severity::Warn),
    ("no-inline-store-effect", Severity::Error),
    ("prefer-store-effect", Severity::Warn),
    ("require-hoisted-constant", Severity::Warn),
    ("no-parent-import", Severity::Off),
    ("prefer-function-component", Severity::Warn),
    ("prefer-readonly-array-param", Severity::Off),
    ("no-react-hooks-in-components", Severity::Error),
    ("no-store-write-in-render", Severity::Error),
    ("no-tracked-data-mutation", Severity::Error),
    ("no-untrackable-draft-mutation", Severity::Warn),
    ("no-untrackable-store-data", Severity::Warn),
    ("no-use-carburetor-outside-render", Severity::Error),
    ("one-export-per-file", Severity::Off),
    ("require-bind-for-passed-method", Severity::Error),
    ("require-effect-deps", Severity::Warn),
    ("require-emit-after-draft-write", Severity::Error),
    ("require-method-for-closure", Severity::Warn),
    ("require-module-function", Severity::Warn),
    ("require-subscription-disposal", Severity::Warn),
    ("require-super-in-lifecycle", Severity::Error),
    ("require-blank-line-before-tsdoc", Severity::Off),
    ("require-tsdoc", Severity::Off),
    ("tsdoc-blank-line-before-tags", Severity::Off),
    // The functional-class rules: off here and in the preset; a `classes` section turns every one
    // of them on at `error` (see `Config::severity`).
    ("valid-palette-token", Severity::Off),
    ("valid-color-role", Severity::Off),
    ("valid-tone-class", Severity::Off),
    ("valid-trait-class", Severity::Off),
    ("valid-pattern-class", Severity::Off),
    ("valid-function-class", Severity::Off),
    ("no-unknown-class-reference", Severity::Off),
    ("no-duplicate-class", Severity::Off),
    ("require-function-class", Severity::Off),
    ("no-conflicting-classes", Severity::Off),
    ("no-unused-class", Severity::Off),
];

/// The parsed configuration: per-rule overrides, extra ignore patterns, and extra base classes
/// the rules recognise components and stores by. An empty `Config` is pure defaults — `severity`
/// falls back to `DEFAULT_SEVERITIES` for any rule not overridden, and the base lists stay the
/// built-in ones.
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    // Overrides read from the config file / command line, keyed by BARE rule name (no
    // "carburetor/" prefix); rules absent from here fall back to DEFAULT_SEVERITIES.
    rules: BTreeMap<String, RuleSetting>,
    ignore: Vec<String>,
    // Extra base class names from "componentBases" / "storeBases", added to the built-ins.
    component_bases: Vec<String>,
    store_bases: Vec<String>,
    overrides: Vec<FileOverride>,
    root: PathBuf,
    // The `classes` section, and the class index the run builds from its CSS before any file is
    // checked. Shared, not copied, by every per-file config.
    classes: Option<Arc<ClassesConfig>>,
    class_index: Option<Arc<ClassIndex>>,
    // The `root` key as written, resolved against the config file's directory by `load`. The
    // bridge sets it: its generated config lives in a temp directory, not in the project.
    root_setting: Option<PathBuf>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            rules: BTreeMap::new(),
            ignore: Vec::new(),
            component_bases: Vec::new(),
            store_bases: Vec::new(),
            overrides: Vec::new(),
            root: absolute_from_cwd(Path::new(".")),
            classes: None,
            class_index: None,
            root_setting: None,
        }
    }
}

#[derive(Debug, Clone)]
struct FileOverride {
    patterns: Vec<String>,
    matcher: Arc<GlobSet>,
    rules: BTreeMap<String, RuleSetting>,
}

impl PartialEq for FileOverride {
    fn eq(&self, other: &Self) -> bool {
        self.patterns == other.patterns && self.rules == other.rules
    }
}

impl Config {
    /// Reads the configuration. `None` means: look for `./.carburetorrc.json`; a missing file is
    /// not an error — the defaults apply. An explicit path is taken literally: a missing file
    /// there is `Unreadable`, because the caller asked for that exact file and silently falling
    /// back to defaults would hide the typo. Either way, a file that exists but cannot be read,
    /// parsed or validated is an error.
    pub fn load(path: Option<&Path>) -> Result<Config, ConfigError> {
        let Some(path) = path else {
            return match fs::read_to_string(CONFIG_FILE) {
                Ok(text) => parse(&text)
                    .map(|mut config| {
                        config.resolve_root(Path::new("."));
                        config
                    })
                    .map_err(|error| error.with_path(Path::new(CONFIG_FILE))),
                Err(error) if error.kind() == ErrorKind::NotFound => Ok(Config {
                    root: absolute_from_cwd(Path::new(".")),
                    ..Config::default()
                }),
                Err(error) => Err(ConfigError::Unreadable {
                    path: PathBuf::from(CONFIG_FILE),
                    source: error,
                }),
            };
        };

        let text = fs::read_to_string(path).map_err(|source| ConfigError::Unreadable {
            path: path.to_path_buf(),
            source,
        })?;

        parse(&text)
            .map(|mut config| {
                let base = path
                    .parent()
                    .filter(|parent| !parent.as_os_str().is_empty())
                    .unwrap_or(Path::new("."));
                config.resolve_root(base);
                config
            })
            .map_err(|error| error.with_path(path))
    }

    /// Resolve file-specific overrides once before the rule walk.
    pub fn overrides_for(&self, path: &Path) -> Config {
        let absolute = absolute_from_cwd(path);
        let Ok(relative) = absolute.strip_prefix(&self.root) else {
            return self.clone_without_overrides();
        };
        let normalized = relative.to_string_lossy().replace('\\', "/");
        let mut effective = self.clone_without_overrides();
        for item in &self.overrides {
            #[cfg(test)]
            count_override_match();
            if item.matcher.is_match(&normalized) {
                effective.rules.extend(
                    item.rules
                        .iter()
                        .map(|(key, value)| (key.clone(), value.clone())),
                );
            }
        }
        effective
    }

    fn clone_without_overrides(&self) -> Config {
        Config {
            rules: self.rules.clone(),
            ignore: self.ignore.clone(),
            component_bases: self.component_bases.clone(),
            store_bases: self.store_bases.clone(),
            overrides: Vec::new(),
            root: self.root.clone(),
            classes: self.classes.clone(),
            class_index: self.class_index.clone(),
            root_setting: self.root_setting.clone(),
        }
    }

    /// Severity a rule reports at, given its id with or without the "carburetor/" prefix.
    pub fn severity(&self, rule: &str) -> Severity {
        let name = bare_name(rule);

        if let Some(setting) = self.rules.get(name) {
            return setting.severity;
        }

        if let Some(severity) = self.class_rule_default(name) {
            return severity;
        }

        // A name outside DEFAULT_SEVERITIES is not one of our rules, so there is nothing to
        // report: Off rather than a guess.
        DEFAULT_SEVERITIES
            .iter()
            .find(|(known, _)| *known == name)
            .map_or(Severity::Off, |(_, severity)| *severity)
    }

    /// Whether `rule` could report anywhere: on by default or by a file override. The run uses it
    /// to skip a whole pass — the folder walk — that no setting could make report.
    pub fn may_report(&self, rule: &str) -> bool {
        let name = bare_name(rule);

        self.severity(name) != Severity::Off
            || self.overrides.iter().any(|item| {
                item.rules
                    .get(name)
                    .is_some_and(|setting| setting.severity != Severity::Off)
            })
    }

    /// Command-line override; error on a rule that is not in DEFAULT_SEVERITIES. Options from the
    /// config file survive: the command line argues about strictness, not about options.
    pub fn override_rule(&mut self, rule: &str, severity: Severity) -> Result<(), ConfigError> {
        let name = bare_name(rule);

        if !DEFAULT_SEVERITIES.iter().any(|(known, _)| *known == name) {
            return Err(malformed(format!("unknown rule {rule:?}")));
        }

        let options = self
            .rules
            .get(name)
            .and_then(|setting| setting.options.clone());
        self.rules
            .insert(name.to_string(), RuleSetting { severity, options });

        Ok(())
    }

    /// Glob patterns for the walker (from the config's "ignore" key).
    pub fn ignores(&self) -> &[String] {
        &self.ignore
    }

    /// Component base names the config adds to the built-in list.
    pub fn extra_component_bases(&self) -> &[String] {
        &self.component_bases
    }

    /// Store base names the config adds to the built-in list.
    pub fn extra_store_bases(&self) -> &[String] {
        &self.store_bases
    }

    /// `require-module-function`'s one option. `parse` validates the option for this rule, so a
    /// stored value is always well-formed; the `All` fallback is unreachable outside tests that
    /// build a `Config` by hand.
    pub fn module_function_scope(&self) -> ModuleFunctionScope {
        self.rules
            .get("require-module-function")
            .and_then(|setting| setting.options.as_ref())
            .and_then(|options| options.get("scope"))
            .and_then(|scope| scope.as_str())
            .and_then(ModuleFunctionScope::parse)
            .unwrap_or(ModuleFunctionScope::All)
    }

    /// Test hook: narrow the scope without going through a config file.
    #[cfg(test)]
    pub fn set_module_function_scope(&mut self, scope: ModuleFunctionScope) {
        let severity = self.severity("require-module-function");
        self.rules.insert(
            "require-module-function".to_string(),
            RuleSetting {
                severity,
                options: Some(serde_json::json!({
                    "scope": match scope {
                        ModuleFunctionScope::All => "all",
                        ModuleFunctionScope::Classes => "classes",
                    }
                })),
            },
        );
    }
}

/// The rule id a config entry or command line names, with the presentation prefix stripped.
fn bare_name(rule: &str) -> &str {
    rule.strip_prefix(PREFIX).unwrap_or(rule)
}

/// Reads one severity string, carrying a user-readable message on failure.
fn required_severity(text: &str) -> Result<Severity, ConfigError> {
    parse_severity(text).ok_or_else(|| {
        malformed(format!(
            "unknown severity {text:?}: expected \"error\", \"warn\" or \"off\""
        ))
    })
}

/// Reads one rule's value: a severity string, or `[severity, options]` ESLint-style. The options
/// are stored verbatim; no rule consumes them yet, but the schema has to carry them.
fn parse_setting(rule: &str, value: &serde_json::Value) -> Result<RuleSetting, ConfigError> {
    let setting = parse_setting_unchecked(rule, value)?;

    // A rule that needs options to check anything must not be switched on without them: it would
    // report nothing, which reads as a clean result.
    if rule == "no-parent-import" && setting.severity != Severity::Off {
        let has_roots = setting
            .options
            .as_ref()
            .and_then(|options| options.get("roots"))
            .and_then(|roots| roots.as_array())
            .is_some_and(|roots| !roots.is_empty());

        if !has_roots {
            return Err(malformed(
                "no-parent-import is on but names no roots, so it would check nothing: give it                  [\"error\", {\"roots\": [{\"path\": \"src\", \"prefix\": \"@/\"}]}]",
            ));
        }
    }

    Ok(setting)
}

/// [`parse_setting`] without the check that a switched-on rule has the options it needs.
fn parse_setting_unchecked(
    rule: &str,
    value: &serde_json::Value,
) -> Result<RuleSetting, ConfigError> {
    match value {
        serde_json::Value::String(text) => Ok(RuleSetting {
            severity: required_severity(text)?,
            options: None,
        }),
        serde_json::Value::Array(pair) => {
            let [severity, options] = pair.as_slice() else {
                return Err(malformed(
                    "a rule's array form must be exactly [severity, options]",
                ));
            };

            let serde_json::Value::String(text) = severity else {
                return Err(malformed(
                    "the severity in a rule's array form must be a string",
                ));
            };

            let serde_json::Value::Object(map) = options else {
                return Err(malformed("a rule's options must be a JSON object"));
            };

            // Rules that consume options validate theirs; the rest keep them verbatim, so a
            // rule can grow a schema without every other rule's config changing meaning.
            if rule == "require-module-function" {
                validate_module_function_options(map)?;
            }
            if rule == "no-react-hooks-in-components" {
                validate_hook_options(map)?;
            }
            if matches!(
                rule,
                "max-render-depth" | "max-render-lines" | "max-folder-files" | "max-folder-dirs"
            ) {
                validate_max_options(rule, map)?;
            }
            if rule == "max-line-length" {
                validate_max_line_length_options(map)?;
            }
            if rule == "no-parent-import" {
                validate_no_parent_import_options(map)?;
            }
            if rule == "require-tsdoc" {
                validate_require_tsdoc_options(map)?;
            }

            Ok(RuleSetting {
                severity: required_severity(text)?,
                options: Some(options.clone()),
            })
        }
        _ => Err(malformed(
            "a rule's value must be a severity string or a [severity, options] array",
        )),
    }
}

/// Checks that a pattern parses as a glob the walker will accept. The built override is thrown
/// away on purpose: the walk step builds its own from the same patterns later, so this is
/// validation only — better to reject a typo'd pattern here than to silently ignore files.
fn is_valid_glob(pattern: &str) -> bool {
    OverrideBuilder::new(Path::new("."))
        .add(&format!("!{pattern}"))
        .and_then(|builder| builder.build())
        .is_ok()
}

/// Parses config text. Factored out of [`Config::load`] so tests need no disk.
pub(crate) fn parse(text: &str) -> Result<Config, ConfigError> {
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|error| malformed(format!("invalid JSON: {error}")))?;

    let Some(object) = value.as_object() else {
        return Err(malformed("the top level must be a JSON object"));
    };

    for key in object.keys() {
        if !matches!(
            key.as_str(),
            "rules" | "ignore" | "componentBases" | "storeBases" | "overrides" | "classes" | "root"
        ) {
            return Err(malformed(format!(
                "unknown key {key:?}: expected \"rules\", \"ignore\", \"componentBases\", \"storeBases\", \"overrides\", \"classes\" or \"root\""
            )));
        }
    }

    let mut config = Config {
        root: absolute_from_cwd(Path::new(".")),
        ..Config::default()
    };

    if let Some(rules) = object.get("rules") {
        let Some(rules) = rules.as_object() else {
            return Err(malformed("\"rules\" must be an object"));
        };

        for (key, value) in rules {
            let name = bare_name(key);

            if !DEFAULT_SEVERITIES.iter().any(|(known, _)| *known == name) {
                return Err(malformed(format!("unknown rule {key:?}")));
            }

            config
                .rules
                .insert(name.to_string(), parse_setting(name, value)?);
        }
    }

    if let Some(ignore) = object.get("ignore") {
        let Some(patterns) = ignore.as_array() else {
            return Err(malformed("\"ignore\" must be an array of glob patterns"));
        };

        for pattern in patterns {
            let Some(pattern) = pattern.as_str() else {
                return Err(malformed("\"ignore\" entries must be strings"));
            };

            if pattern.is_empty() {
                return Err(malformed("\"ignore\" entries must not be empty"));
            }

            if !is_valid_glob(pattern) {
                return Err(malformed(format!("not a valid glob pattern: {pattern:?}")));
            }

            config.ignore.push(pattern.to_string());
        }
    }

    config.overrides = parse_overrides(object.get("overrides"))?;

    if let Some(component) = object.get("componentBases") {
        config.component_bases = parse_bases("componentBases", component)?;
    }

    if let Some(store) = object.get("storeBases") {
        config.store_bases = parse_bases("storeBases", store)?;
    }

    parse_project(object, &mut config)?;

    Ok(config)
}

mod bases;
mod classes;
mod error;
mod options;
mod style;

pub(crate) use bases::absolute_from_cwd;
use bases::parse_bases;
use bases::parse_overrides;
#[cfg(test)]
use bases::{count_override_match, override_match_count, reset_override_match_count};
use options::{validate_hook_options, validate_max_options, validate_module_function_options};
pub(crate) use options::{DEFAULT_MAX, DEFAULT_RENDER_LINES};

use crate::rules::classes::css::index::ClassIndex;
pub use crate::rules::classes::css::settings::{is_kebab, relative_to, ClassesConfig, SURFACE};
use classes::parse_project;
pub(crate) use error::malformed;
pub use error::ConfigError;

pub use options::ModuleFunctionScope;
pub(crate) use options::{HookPolicy, SAME_FILE};
use style::{
    validate_max_line_length_options, validate_no_parent_import_options,
    validate_require_tsdoc_options,
};
pub(crate) use style::{ImportRoot, MaxLineLengthOptions, RequireTsdocOptions};

#[cfg(test)]
mod tests;

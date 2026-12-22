//! The options of `max-render-depth`, `max-render-lines`, `max-folder-files`, `max-folder-dirs`,
//! `no-react-hooks-in-components` and `require-module-function`: how deep one render's component tree may grow, how many lines one
//! render may hold, how many files and subfolders one folder may hold, whose
//! hooks a component may not call, and where the module-function rule looks for its finding.

use super::{malformed, ConfigError};

/// The depth a render may reach when the config file says nothing; the rule reads it from here.
pub(crate) const DEFAULT_MAX: u32 = 3;

/// The lines one render may hold when the config file says nothing.
pub(crate) const DEFAULT_RENDER_LINES: u32 = 30;

/// The files, and separately the subfolders, one folder may hold when the config file says nothing.
pub(crate) const DEFAULT_FOLDER_ENTRIES: u32 = 10;

impl super::Config {
    /// `max-render-depth`'s one option. `parse` validates the option for this rule, so a stored
    /// value is always an integer the `u32` depth counter can hold; the default fallback is
    /// unreachable outside tests that build a `Config` by hand.
    pub fn max_render_depth(&self) -> u32 {
        self.max_option("max-render-depth", DEFAULT_MAX)
    }

    /// `max-render-lines`' one option, validated the same way.
    pub fn max_render_lines(&self) -> u32 {
        self.max_option("max-render-lines", DEFAULT_RENDER_LINES)
    }

    /// `max-folder-files`' one option, validated the same way.
    pub fn max_folder_files(&self) -> u32 {
        self.max_option("max-folder-files", DEFAULT_FOLDER_ENTRIES)
    }

    /// `max-folder-dirs`' one option, validated the same way.
    pub fn max_folder_dirs(&self) -> u32 {
        self.max_option("max-folder-dirs", DEFAULT_FOLDER_ENTRIES)
    }

    fn max_option(&self, rule: &str, default: u32) -> u32 {
        match self
            .rules
            .get(rule)
            .and_then(|setting| setting.options.as_ref())
            .and_then(|options| options.get("max"))
            .and_then(|max| max.as_u64())
        {
            // Checked, not `as u32`: a wider value would otherwise wrap to a small limit.
            Some(limit) if limit <= u32::MAX as u64 => limit as u32,
            _ => default,
        }
    }
}

/// The one option `max-render-depth`, `max-render-lines`, `max-folder-files` and `max-folder-dirs` take: `max`, an integer from 1 to
/// `u32::MAX`. An unknown key or an invalid value is a config error, not a silently ignored one — a
/// typo'd limit would otherwise read as the default and change what the rule reports.
pub(super) fn validate_max_options(
    rule: &str,
    map: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), ConfigError> {
    for key in map.keys() {
        if key != "max" {
            return Err(malformed(format!(
                "unknown option {key:?} for {rule}: expected \"max\""
            )));
        }
    }

    let invalid = || {
        malformed(format!(
            "the max option of {rule} must be an integer from 1 to 4294967295"
        ))
    };
    match map.get("max") {
        None => Ok(()),
        Some(value @ serde_json::Value::Number(_)) => match value.as_u64() {
            Some(limit) if (1..=u32::MAX as u64).contains(&limit) => Ok(()),
            _ => Err(invalid()),
        },
        Some(_) => Err(invalid()),
    }
}

#[cfg(test)]
mod tests {
    use super::super::parse;

    #[test]
    fn a_valid_max_is_accepted() {
        let config = parse(r#"{"rules": {"max-render-depth": ["warn", {"max": 5}]}}"#).unwrap();
        assert_eq!(config.max_render_depth(), 5);
    }

    #[test]
    fn the_default_max_is_three() {
        let config = parse("{}").unwrap();
        assert_eq!(config.max_render_depth(), 3);
    }

    #[test]
    fn invalid_max_values_are_rejected() {
        assert!(parse(r#"{"rules": {"max-render-depth": ["warn", {"max": 0}]}}"#).is_err());
        assert!(parse(r#"{"rules": {"max-render-depth": ["warn", {"max": -1}]}}"#).is_err());
        assert!(parse(r#"{"rules": {"max-render-depth": ["warn", {"max": "many"}]}}"#).is_err());
        assert!(parse(r#"{"rules": {"max-render-depth": ["warn", {"depth": 3}]}}"#).is_err());
    }

    #[test]
    fn max_render_lines_reads_its_own_max_and_defaults_to_thirty() {
        assert_eq!(parse("{}").unwrap().max_render_lines(), 30);
        let config = parse(
            r#"{"rules": {"max-render-lines": ["warn", {"max": 40}], "max-render-depth": ["warn", {"max": 5}]}}"#,
        )
        .unwrap();
        assert_eq!(config.max_render_lines(), 40);
        assert_eq!(config.max_render_depth(), 5);
        assert!(parse(r#"{"rules": {"max-render-lines": ["warn", {"max": 0}]}}"#).is_err());
        assert!(parse(r#"{"rules": {"max-render-lines": ["warn", {"lines": 40}]}}"#).is_err());
    }

    #[test]
    fn the_largest_u32_max_is_accepted() {
        let config =
            parse(r#"{"rules": {"max-render-depth": ["warn", {"max": 4294967295}]}}"#).unwrap();
        assert_eq!(config.max_render_depth(), 4294967295);
    }

    #[test]
    fn a_max_beyond_u32_is_rejected() {
        assert!(
            parse(r#"{"rules": {"max-render-depth": ["warn", {"max": 4294967296}]}}"#).is_err()
        );
    }
}

/// Where `carburetor/require-module-function` looks for its finding. `All` — the default —
/// covers every nested function in every file; `Classes` narrows the rule to class members,
/// the behavior the rule had before the option existed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModuleFunctionScope {
    All,
    Classes,
}

impl ModuleFunctionScope {
    /// The spelling a config file writes, and the diagnostics JSON repeats.
    pub fn parse(text: &str) -> Option<ModuleFunctionScope> {
        match text {
            "all" => Some(ModuleFunctionScope::All),
            "classes" => Some(ModuleFunctionScope::Classes),
            _ => None,
        }
    }
}

/// The one option `require-module-function` takes: `scope`, spelled "all" or "classes". An
/// unknown key or value is a config error, not a silently ignored one — a typo'd scope would
/// otherwise read as the default and change what the rule reports.
pub(super) fn validate_module_function_options(
    map: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), ConfigError> {
    for key in map.keys() {
        if key != "scope" {
            return Err(malformed(format!(
                "unknown option {key:?} for require-module-function: expected \"scope\""
            )));
        }
    }

    match map.get("scope") {
        None => Ok(()),
        Some(serde_json::Value::String(text)) => ModuleFunctionScope::parse(text).map(|_| ()).ok_or_else(|| {
            malformed(format!(
                "unknown scope {text:?} for require-module-function: expected \"all\" or \"classes\""
            ))
        }),
        Some(_) => Err(malformed(
            "the scope option of require-module-function must be a string",
        )),
    }
}

/// The module name masks see for a hook declared in the linted file itself.
pub(crate) const SAME_FILE: &str = ".";

/// The modules whose hooks have a counterpart in `AntiHookComponent`.
const DEFAULT_HOOK_MODULES: [&str; 2] = ["react", "@react-carburetor/core/interop"];

/// Whose hooks `no-react-hooks-in-components` reports: those of a module one of `modules` matches,
/// except what one of `allow` matches.
pub(crate) struct HookPolicy<'c> {
    modules: Vec<&'c str>,
    /// Module mask and hook mask.
    allow: Vec<(&'c str, &'c str)>,
}

impl Default for HookPolicy<'_> {
    fn default() -> Self {
        HookPolicy {
            modules: DEFAULT_HOOK_MODULES.to_vec(),
            allow: Vec::new(),
        }
    }
}

impl HookPolicy<'_> {
    /// Whether the hooks of a module are reported at all, before the exceptions.
    pub(crate) fn reports_module(&self, module: &str) -> bool {
        self.modules.iter().any(|mask| mask_matches(mask, module))
    }

    /// Whether this hook of this module is reported.
    pub(crate) fn reports(&self, module: &str, hook: &str) -> bool {
        self.reports_module(module)
            && !self
                .allow
                .iter()
                .any(|(modules, hooks)| mask_matches(modules, module) && mask_matches(hooks, hook))
    }
}

/// Whether a mask, where `*` stands for any run of characters, matches the whole text.
fn mask_matches(mask: &str, text: &str) -> bool {
    let Some((head, rest)) = mask.split_once('*') else {
        return mask == text;
    };
    let Some(mut left) = text.strip_prefix(head) else {
        return false;
    };
    let mut parts = rest.split('*').peekable();
    while let Some(part) = parts.next() {
        if parts.peek().is_none() {
            return left.ends_with(part);
        }
        let Some(at) = left.find(part) else {
            return false;
        };
        left = &left[at + part.len()..];
    }
    true
}

/// Splits `module#hook`; without a hook part every hook of the module is meant. A leading `#` belongs
/// to the module: package-internal imports are spelled `#hooks/useTheme`.
fn split_hook_mask(mask: &str) -> (&str, &str) {
    match mask.rsplit_once('#') {
        Some((module, hook)) if !module.is_empty() => (module, hook),
        _ => (mask, "*"),
    }
}

/// The strings of one array option; `None` when the option is absent.
fn masks<'c>(options: Option<&'c serde_json::Value>, key: &str) -> Option<Vec<&'c str>> {
    options?
        .get(key)?
        .as_array()
        .map(|masks| masks.iter().filter_map(|mask| mask.as_str()).collect())
}

impl super::Config {
    /// `no-react-hooks-in-components`' options; `parse` validated them.
    pub(crate) fn hook_policy(&self) -> HookPolicy<'_> {
        let options = self
            .rules
            .get("no-react-hooks-in-components")
            .and_then(|setting| setting.options.as_ref());

        HookPolicy {
            modules: masks(options, "modules").unwrap_or_else(|| DEFAULT_HOOK_MODULES.to_vec()),
            allow: masks(options, "allow")
                .unwrap_or_default()
                .into_iter()
                .map(split_hook_mask)
                .collect(),
        }
    }
}

/// `modules` and `allow`, both arrays of non-empty masks. An unknown key or another shape is a config
/// error: a typo'd exception would otherwise read as no exception.
pub(super) fn validate_hook_options(
    map: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), ConfigError> {
    for (key, value) in map {
        if key != "modules" && key != "allow" {
            return Err(malformed(format!(
                "unknown option {key:?} for no-react-hooks-in-components: expected \"modules\" or \"allow\""
            )));
        }

        let is_mask = |mask: &serde_json::Value| {
            mask.as_str()
                .is_some_and(|mask| !mask.is_empty() && !split_hook_mask(mask).1.is_empty())
        };

        if !value.as_array().is_some_and(|masks| masks.iter().all(is_mask)) {
            return Err(malformed(format!(
                "the {key} option of no-react-hooks-in-components must be an array of masks such as {}",
                if key == "allow" {
                    "\"react-router-dom#useNavigate\""
                } else {
                    "\"@tanstack/*\""
                }
            )));
        }
    }

    Ok(())
}

#[cfg(test)]
mod hook_tests {
    use super::super::parse;
    use super::mask_matches;

    #[test]
    fn a_mask_matches_the_whole_text() {
        for (mask, text) in [
            ("react", "react"),
            ("*", ""),
            ("*", "@scope/name/deep"),
            ("react*", "react-router-dom"),
            ("*router*", "react-router-dom"),
            ("use*Query", "useQuery"),
            ("use*Query", "useInfiniteQuery"),
            ("a*b*b", "a-b-b"),
        ] {
            assert!(mask_matches(mask, text), "{mask} / {text}");
        }
        for (mask, text) in [
            ("react", "react-dom"),
            ("*react", "react-dom"),
            ("use*Query", "useQueryClient"),
            ("a*b*b", "a-b"),
        ] {
            assert!(!mask_matches(mask, text), "{mask} / {text}");
        }
    }

    #[test]
    fn a_leading_hash_belongs_to_the_module() {
        let config = parse(
            r##"{"rules": {"no-react-hooks-in-components":
                ["error", {"modules": ["*"], "allow": ["#hooks/*", "#lib/x#useOne"]}]}}"##,
        )
        .unwrap();
        let policy = config.hook_policy();

        assert!(!policy.reports("#hooks/useTheme", "useTheme"));
        assert!(!policy.reports("#lib/x", "useOne"));
        assert!(policy.reports("#lib/x", "useTwo"));
    }

    #[test]
    fn malformed_options_are_rejected() {
        for options in [
            r#"{"module": ["*"]}"#,
            r#"{"modules": "*"}"#,
            r#"{"allow": [1]}"#,
            r#"{"allow": [""]}"#,
            r#"{"allow": ["react#"]}"#,
        ] {
            let config =
                format!(r#"{{"rules": {{"no-react-hooks-in-components": ["error", {options}]}}}}"#);

            assert!(parse(&config).is_err(), "{options}");
        }
    }
}

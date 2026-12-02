//! The folder rules: how many files, and how many subfolders, one directory holds.
//!
//! They run outside the oxc registry — their input is a listing of the walked tree, not a
//! `Program` — through [`check`]. A folder is reported at line 1, column 1 of its own path, and
//! only config can silence it (a rule setting in `overrides`, or `ignore`): a directory has no
//! comments to carry a directive.

pub mod max_folder_dirs;
pub mod max_folder_files;
pub mod walk;

use std::path::PathBuf;

use crate::config::{Config, Severity};
use crate::{effective_config, Diagnostic};

/// One walked directory and what it holds directly: files and subfolders it counts one each,
/// hidden ones included, ignored ones (the ignore files, `ignore`, the never-walked folders) not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folder {
    pub path: PathBuf,
    pub files: usize,
    pub dirs: usize,
}

impl Folder {
    /// A diagnostic on the folder itself. The severity is stamped by [`check`], the way `run`
    /// stamps the file rules'.
    pub fn report(&self, rule: &str, message: String) -> Diagnostic {
        Diagnostic {
            file: self.path.to_string_lossy().replace('\\', "/"),
            line: 1,
            column: 1,
            rule: rule.to_string(),
            message,
            severity: Severity::Error,
            fix: None,
            scope: None,
        }
    }
}

type FolderCheck = fn(&Folder, &Config) -> Option<Diagnostic>;

/// Every folder rule, by the id it reports under.
pub const FOLDER_REGISTRY: [(&str, FolderCheck); 2] = [
    (max_folder_files::RULE, max_folder_files::check),
    (max_folder_dirs::RULE, max_folder_dirs::check),
];

/// Runs the folder rules a folder's own config leaves on. The config is resolved per folder, so a
/// file override that names a directory path can raise, lower or switch a limit for that folder.
pub fn check(
    folders: &[Folder],
    config: &Config,
    overrides: &[(String, Severity)],
) -> Result<Vec<Diagnostic>, String> {
    let mut diagnostics = Vec::new();

    for folder in folders {
        let effective = effective_config(config, &folder.path, overrides)?;

        for (rule, rule_check) in FOLDER_REGISTRY {
            let severity = effective.severity(rule);
            if severity == Severity::Off {
                continue;
            }
            if let Some(mut diagnostic) = rule_check(folder, &effective) {
                diagnostic.severity = severity;
                diagnostics.push(diagnostic);
            }
        }
    }

    Ok(diagnostics)
}

#[cfg(test)]
mod tests;

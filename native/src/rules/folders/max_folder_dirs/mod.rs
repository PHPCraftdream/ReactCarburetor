//! A folder that holds more than `max` subfolders (10 by default) is reported on the folder.
//!
//! Only the subfolders directly inside count; files have their own rule, `max-folder-files`. The
//! fix is structural — nest related folders one level deeper — so nothing here is auto-fixable.

use crate::config::Config;
use crate::rules::folders::Folder;
use crate::Diagnostic;

/// The id this rule reports under.
pub const RULE: &str = "carburetor/max-folder-dirs";

pub fn check(folder: &Folder, config: &Config) -> Option<Diagnostic> {
    let max = config.max_folder_dirs() as usize;

    (folder.dirs > max).then(|| {
        folder.report(
            RULE,
            format!(
                "this folder holds {} subfolders, more than the {max} allowed; nest related \
                 folders one level deeper",
                folder.dirs
            ),
        )
    })
}

#[cfg(test)]
mod tests;

//! A folder that holds more than `max` files (10 by default) is reported on the folder.
//!
//! Only the files directly inside count; subfolders have their own rule, `max-folder-dirs`, and
//! their own contents are their own folder's business. The fix is structural — group related
//! files into subfolders — so nothing here is auto-fixable.

use crate::config::Config;
use crate::rules::folders::Folder;
use crate::Diagnostic;

/// The id this rule reports under.
pub const RULE: &str = "carburetor/max-folder-files";

pub fn check(folder: &Folder, config: &Config) -> Option<Diagnostic> {
    let max = config.max_folder_files() as usize;

    (folder.files > max).then(|| {
        folder.report(
            RULE,
            format!(
                "this folder holds {} files, more than the {max} allowed; group related files \
                 into subfolders",
                folder.files
            ),
        )
    })
}

#[cfg(test)]
mod tests;

//! The folder listing: every directory under the given roots with the files and subfolders it
//! holds directly.
//!
//! It is a walk of its own beside `crate::walk`, which keeps only sources: a folder's size counts
//! every file in it, whatever its extension. The exclusions are the same, though — the ignore
//! files, the config's `ignore` and the never-walked folders — plus `.git`, which holds no
//! project files and which a hidden-files-included walk would otherwise descend into.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::PathBuf;

use ignore::{DirEntry, WalkBuilder};

use crate::rules::folders::Folder;
use crate::walk::exclusions;

/// The folder that is never listed nor counted, whatever the ignore files say.
const VERSION_CONTROL: &str = ".git";

/// What one entry is, for counting: a symlink counts as what it points at, and a link that points
/// nowhere counts as a file rather than failing the run — the folder is still that big.
fn is_directory(entry: &DirEntry) -> bool {
    match entry.file_type() {
        Some(kind) if kind.is_symlink() => {
            fs::metadata(entry.path()).is_ok_and(|metadata| metadata.is_dir())
        }
        Some(kind) => kind.is_dir(),
        None => fs::metadata(entry.path()).is_ok_and(|metadata| metadata.is_dir()),
    }
}

/// The directories under `paths`, root folders included, sorted by path. A root that is a file
/// lists nothing. An entry reached through two overlapping roots is counted once.
pub fn collect_folders(paths: &[PathBuf], ignores: &[String]) -> Result<Vec<Folder>, String> {
    let mut counts: BTreeMap<PathBuf, (usize, usize)> = BTreeMap::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();

    for root in paths {
        fs::metadata(root)
            .map_err(|error| format!("could not access {}: {error}", root.display()))?;

        let walk = WalkBuilder::new(root)
            .hidden(false)
            .overrides(exclusions(root, ignores)?)
            .filter_entry(|entry| entry.file_name() != VERSION_CONTROL)
            .build();

        for result in walk {
            let entry = result
                .map_err(|error| format!("could not traverse {}: {error}", root.display()))?;
            if let Some(error) = entry.error() {
                return Err(format!("could not traverse {}: {error}", root.display()));
            }

            let path = entry.path();
            let directory = is_directory(&entry);

            // Only a directory the walk enters is a folder of its own; a link to one is just an
            // item of its parent.
            if entry.file_type().is_some_and(|kind| kind.is_dir()) {
                counts.entry(path.to_path_buf()).or_default();
            }
            // The root is the folder being listed, not an item of its parent.
            if entry.depth() == 0 || !seen.insert(path.to_path_buf()) {
                continue;
            }

            let Some(parent) = path.parent() else {
                continue;
            };
            let slot = counts.entry(parent.to_path_buf()).or_default();
            if directory {
                slot.1 += 1;
            } else {
                slot.0 += 1;
            }
        }
    }

    Ok(counts
        .into_iter()
        .map(|(path, (files, dirs))| Folder { path, files, dirs })
        .collect())
}

#[cfg(test)]
mod tests;

use super::*;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};

/// A fresh scratch tree under the OS temp directory. An entry ending in `/` is a directory, any
/// other a file; parents are created as needed. Unique per call, so parallel tests never collide.
fn tree(entries: &[&str]) -> PathBuf {
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let id = COUNTER.fetch_add(1, Ordering::Relaxed);
    let root = std::env::temp_dir().join(format!("carburetor-folders-{}-{id}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();

    for entry in entries {
        let path = root.join(entry.trim_end_matches('/'));
        if entry.ends_with('/') {
            fs::create_dir_all(&path).unwrap();
        } else {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "x").unwrap();
        }
    }

    root
}

fn listing(root: &PathBuf, ignores: &[&str]) -> Vec<Folder> {
    let ignores: Vec<String> = ignores.iter().map(|pattern| pattern.to_string()).collect();

    collect_folders(std::slice::from_ref(root), &ignores).unwrap()
}

fn counts(folders: &[Folder], path: &Path) -> Option<(usize, usize)> {
    folders
        .iter()
        .find(|folder| folder.path == path)
        .map(|folder| (folder.files, folder.dirs))
}

#[test]
fn files_and_subfolders_are_counted_per_folder() {
    let root = tree(&[
        "a.ts",
        "b.css",
        "c.json",
        "x/y.ts",
        "x/z.ts",
        "empty/",
        "x/deep/w.ts",
    ]);
    let folders = listing(&root, &[]);

    assert_eq!(counts(&folders, &root), Some((3, 2)));
    assert_eq!(counts(&folders, &root.join("x")), Some((2, 1)));
    assert_eq!(counts(&folders, &root.join("x/deep")), Some((1, 0)));
    assert_eq!(counts(&folders, &root.join("empty")), Some((0, 0)));
    assert_eq!(folders.len(), 4);
}

#[test]
fn every_extension_and_hidden_files_count() {
    let root = tree(&["a.ts", "b.png", "c", ".env", ".gitkeep", "README.md"]);

    assert_eq!(counts(&listing(&root, &[]), &root), Some((6, 0)));
}

#[test]
fn the_never_walked_folders_and_git_are_neither_listed_nor_counted() {
    let root = tree(&[
        "a.ts",
        "node_modules/pkg/index.js",
        "dist/out.js",
        "target/debug/bin",
        "worktrees/branch/a.ts",
        ".git/config",
        ".git/objects/ab/cd",
        "src/b.ts",
    ]);
    let folders = listing(&root, &[]);

    assert_eq!(counts(&folders, &root), Some((1, 1)));
    assert_eq!(counts(&folders, &root.join("src")), Some((1, 0)));
    assert_eq!(folders.len(), 2);
}

#[test]
fn ignore_patterns_remove_files_and_folders_from_the_count() {
    let root = tree(&["a.ts", "a.snap", "b.snap", "generated/g.ts", "kept/k.ts"]);
    let folders = listing(&root, &["*.snap", "generated"]);

    assert_eq!(counts(&folders, &root), Some((1, 1)));
    assert_eq!(counts(&folders, &root.join("kept")), Some((1, 0)));
    assert!(counts(&folders, &root.join("generated")).is_none());
}

#[test]
fn a_root_that_is_a_file_lists_nothing() {
    let root = tree(&["a.ts"]);

    assert!(collect_folders(&[root.join("a.ts")], &[])
        .unwrap()
        .is_empty());
}

#[test]
fn a_missing_root_is_an_error_naming_it() {
    let root = tree(&[]);
    let missing = root.join("nope");

    let error = collect_folders(std::slice::from_ref(&missing), &[]).unwrap_err();

    assert!(error.contains("could not access"), "{error}");
    assert!(error.contains("nope"), "{error}");
}

#[test]
fn a_subfolder_given_as_its_own_root_lists_only_what_it_holds() {
    let root = tree(&["a.ts", "x/y.ts", "x/z.ts", "x/deep/w.ts"]);
    let folders = collect_folders(&[root.join("x")], &[]).unwrap();

    assert_eq!(counts(&folders, &root.join("x")), Some((2, 1)));
    assert!(counts(&folders, &root).is_none());
}

#[test]
fn overlapping_roots_count_each_entry_once() {
    let root = tree(&["a.ts", "x/y.ts", "x/z.ts"]);
    let once = collect_folders(std::slice::from_ref(&root), &[]).unwrap();
    let twice = collect_folders(&[root.clone(), root.join("x"), root.clone()], &[]).unwrap();

    assert_eq!(once, twice);
    assert_eq!(counts(&twice, &root.join("x")), Some((2, 0)));
}

#[test]
fn folders_come_back_sorted_by_path() {
    let root = tree(&["b/f.ts", "a/f.ts", "c/f.ts"]);
    let folders = listing(&root, &[]);
    let paths: Vec<&PathBuf> = folders.iter().map(|folder| &folder.path).collect();
    let mut sorted = paths.clone();
    sorted.sort();

    assert_eq!(paths, sorted);
}

#[cfg(unix)]
#[test]
fn a_symlink_counts_as_what_it_points_at_and_a_broken_one_as_a_file() {
    use std::os::unix::fs::symlink;

    let root = tree(&["real/inner.ts", "target.ts"]);
    symlink(root.join("real"), root.join("link-dir")).unwrap();
    symlink(root.join("target.ts"), root.join("link-file")).unwrap();
    symlink(root.join("missing"), root.join("link-broken")).unwrap();
    let folders = listing(&root, &[]);

    // real, link-dir | target.ts, link-file, link-broken; the linked directory is not entered.
    assert_eq!(counts(&folders, &root), Some((3, 2)));
    assert!(counts(&folders, &root.join("link-dir")).is_none());
}

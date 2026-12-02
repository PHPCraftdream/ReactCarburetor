import {nativeRule} from "#src/Utils/Native/nativeRule.mts";
import type {IRule} from "#src/Models.mts";

/**
 * Keep a folder small: past the configured number of files directly inside it (10 by default),
 * group them into subfolders.
 *
 * Detection lives in the native crate: native/src/rules/folders/max_folder_files/. It reads the
 * directory tree, which only the `carburetor-lint` CLI walks, so a host that lints one file at a
 * time never reports it; it is off until switched on. The `max` option
 * (`["warn", {"max": 15}]`) reaches the native run the way the CLI's config file gives it.
 */
export const maxFolderFiles: IRule = nativeRule(
    'carburetor/max-folder-files',
    'Keep a folder to ten files by default; group the rest into subfolders.',
    {schema: [{type: 'object'}], forwardOptions: true}
);

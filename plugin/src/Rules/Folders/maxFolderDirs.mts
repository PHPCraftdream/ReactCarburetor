import {nativeRule} from "#src/Utils/Native/nativeRule.mts";
import type {IRule} from "#src/Models.mts";

/**
 * Keep a folder shallow-and-narrow: past the configured number of subfolders directly inside it
 * (10 by default), nest related folders one level deeper.
 *
 * Detection lives in the native crate: native/src/rules/folders/max_folder_dirs/. It reads the
 * directory tree, which only the `carburetor-lint` CLI walks, so a host that lints one file at a
 * time never reports it; it is off until switched on. The `max` option
 * (`["warn", {"max": 15}]`) reaches the native run the way the CLI's config file gives it.
 */
export const maxFolderDirs: IRule = nativeRule(
    'carburetor/max-folder-dirs',
    'Keep a folder to ten subfolders by default; nest related folders deeper.',
    {schema: [{type: 'object'}], forwardOptions: true}
);

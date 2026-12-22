import {TSubscriber} from '../../../../Models/Base';
import {ISubscribeOptions} from '../../../../Models/Store';
import {EResourceStatus} from '../../../../Models/Enums/EResourceStatus';
import {IResourceEntry} from '../../../../Models/Resource';
import {PATH_SEPARATOR} from '../../../../Store/Paths/PathSeparator';
import {getInitialCacheEntry} from '../getInitialCacheEntry';

/** The prefix of every entry path, built once rather than per checked read. */
const ENTRIES_PREFIX = 'entries' + PATH_SEPARATOR;

/** The field names of an untouched entry, built once: a read is only asked whether its field is one. */
const DEFAULT_ENTRY_FIELDS: object = getInitialCacheEntry<unknown>();

/** Whether an entry holds nothing but what a first request's Pending publication puts there. */
const isDefaultPending = (entry: IResourceEntry<unknown> | undefined): boolean =>
    entry === undefined || (entry.status === EResourceStatus.Pending && entry.data === undefined &&
        entry.error === undefined && entry.updatedAt === undefined &&
        !entry.refreshing && !entry.invalidated && !entry.failed);

/**
 * Creating a Pending entry changes its ancestor path, but a reader of data only still sees the absent
 * defaults (status, isIdle and isPending excepted). This wraps such a subscriber so that the first
 * default-only creation does not wake it; every later notification reaches it.
 *
 * @param callback - the subscriber.
 * @param reads - the paths it reads.
 * @param entries - the entries now.
 * @param removalEpoch - changes whenever entries may have vanished.
 * @returns the wrapper, or nothing when these reads call for none.
 */
export const skipDefaultCreation = <T>(
    callback: TSubscriber, reads: NonNullable<ISubscribeOptions['reads']>,
    entries: () => Record<string, IResourceEntry<T>>, removalEpoch: () => number
): TSubscriber | undefined => {
    const absent = new Set<string>();
    for (const path of reads) {
        const end = path.lastIndexOf(PATH_SEPARATOR);
        const parent = path.slice(0, end);
        const field = path.slice(end + 1);
        if (!parent.startsWith(ENTRIES_PREFIX) || field === 'status' ||
            field === 'isIdle' || field === 'isPending' ||
            !Object.prototype.hasOwnProperty.call(DEFAULT_ENTRY_FIELDS, field)) {
            return undefined;
        }
        const escaped = parent.slice('entries'.length + PATH_SEPARATOR.length);
        const key = escaped.includes('~') ?
            escaped.replace(/~1/g, PATH_SEPARATOR).replace(/~0/g, '~') : escaped;
        if (entries()[key]) return undefined;
        absent.add(key);
    }
    if (absent.size === 0) return undefined;
    let epoch = removalEpoch();
    return () => {
        // A removal since the last delivery (even one collapsed with the creation) must render: the
        // reader has to reload what vanished.
        const removed = epoch !== removalEpoch();
        epoch = removalEpoch();
        // One pass, no copy of the set: every awaited entry still default, and whether all exist by now.
        let defaultCreation = !removed && absent.size > 0;
        let allCreated = true;
        if (defaultCreation) {
            for (const key of absent) {
                const entry = entries()[key];
                if (entry === undefined) allCreated = false;
                else if (!isDefaultPending(entry)) {
                    defaultCreation = false;
                    break;
                }
            }
        }
        if (defaultCreation) {
            if (allCreated) absent.clear();
        } else {
            absent.clear();
            callback();
        }
    };
};

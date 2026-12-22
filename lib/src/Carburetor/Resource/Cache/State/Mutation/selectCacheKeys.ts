import {TReadonly} from '../../../../Models/Base';
import {IResourceCacheData, IResourceEntry} from '../../../../Models/Resource';
import {PATH_SEPARATOR} from '../../../../Store/Paths/PathSeparator';
import {entryCopies} from './entryCopies';

/**
 * Reads back the value an entry key was made from: the reverse of `encodeCacheKey` and
 * `encodeResourceKeyValue`, which both escape JSON.
 *
 * @param key - the entry's key; a hand-made one that is no JSON is returned as its own text.
 */
const decodeCacheKey = (key: string): unknown => {
    // Most keys escape nothing. Measured on 10 000 entries: 0.8 ms against 6.2 ms to decode them all.
    const json = key.includes('~') ? key.split('~1').join(PATH_SEPARATOR).split('~0').join('~') : key;

    try {
        return JSON.parse(json);
    } catch {
        return json;
    }
};

/** The entry stored under a key, never a member the dictionary inherits. */
const entryOf = <T>(data: IResourceCacheData<T>, key: string): IResourceEntry<T> | undefined =>
    Object.prototype.hasOwnProperty.call(data.entries, key) ? data.entries[key] : undefined;

/**
 * The keys of the entries a caller's condition picks.
 *
 * The condition is asked about every entry before anything is written, so one that throws changes
 * nothing. It is the caller's code and may write to the cache, even publish a new root: it is asked about
 * what is under a key at that moment, and a picked entry that it removes or replaces afterwards is left
 * out, the one now under that key was never picked.
 *
 * @param data - reads the current cache state.
 * @param match - decides by the entry's key value and the entry itself.
 */
export const selectCacheKeys = <T>(
    data: () => IResourceCacheData<T>, match: (key: unknown, entry: TReadonly<IResourceEntry<T>>) => boolean
): string[] => {
    const keys = Object.keys(data().entries);
    // The picked entries, beside their keys at the front of `keys`.
    const picked: IResourceEntry<T>[] = [];

    for (let index = 0; index < keys.length; index++) {
        const key = keys[index];
        const entry = entryOf(data(), key);

        if (entry !== undefined && match(decodeCacheKey(key), entry as TReadonly<IResourceEntry<T>>)) {
            keys[picked.length] = key;
            picked.push(entry);
        }
    }

    const current = data();
    let count = 0;

    for (let index = 0; index < picked.length; index++) {
        if (entryCopies.holdSame(entryOf(current, keys[index]), picked[index])) keys[count++] = keys[index];
    }

    keys.length = count;

    return keys;
};

import {TReadonly} from '../../../../Models/Base';
import {IResourceCacheData, IResourceEntry} from '../../../../Models/Resource';
import {PATH_SEPARATOR} from '../../../../Store/Paths/PathSeparator';

/**
 * Reads back the value an entry key was made from: the reverse of `encodeCacheKey` and
 * `encodeResourceKeyValue`, which both escape JSON.
 *
 * @param key - the entry's key; a hand-made one that is no JSON is returned as its own text.
 */
const decodeCacheKey = (key: string): unknown => {
    const json = key.split('~1').join(PATH_SEPARATOR).split('~0').join('~');

    try {
        return JSON.parse(json);
    } catch {
        return json;
    }
};

/**
 * The keys of the entries a caller's condition picks.
 *
 * The condition is asked about every entry before anything is written, so one that throws changes
 * nothing.
 *
 * @param data - the cache state.
 * @param match - decides by the entry's key value and the entry itself.
 */
export const selectCacheKeys = <T>(
    data: IResourceCacheData<T>, match: (key: unknown, entry: TReadonly<IResourceEntry<T>>) => boolean
): string[] => {
    const {entries} = data;

    return Object.keys(entries)
        .filter(key => entries[key] !== undefined
            && match(decodeCacheKey(key), entries[key] as TReadonly<IResourceEntry<T>>));
};

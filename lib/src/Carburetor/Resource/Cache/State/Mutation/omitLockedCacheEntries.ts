import {IResourceCacheData} from '../../../../Models/Resource';
import {cloneOwnedGraph} from '../../../../Store/Utils/Graph/cloneOwnedGraph';
import {entryCopies} from './entryCopies';

/** Prepare a replacement only when a selected slot cannot be deleted in place.
 *
 * @param data - current graph.
 * @param keys - entries omitted from the replacement.
 */
export const omitLockedCacheEntries = <T>(
    data: IResourceCacheData<T>, keys: string[]
): IResourceCacheData<T> | undefined => {
    const entries = data.entries;
    if (!entryCopies.isRootLocked(data) && !keys.some(
        (key) => Object.getOwnPropertyDescriptor(entries, key)?.configurable === false
    )) {
        return undefined;
    }
    const omitted = new Set(keys);
    const copy = cloneOwnedGraph(data, undefined, (source, key, descriptor) => {
        if (source === entries && typeof key === 'string' && omitted.has(key)) return undefined;
        entryCopies.openRootSlot(data, source, key, descriptor);
        return descriptor;
    }, 'operational');
    entryCopies.link(data, copy);
    return copy;
};

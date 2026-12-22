import {EResourceStatus} from '../../../Models/Enums/EResourceStatus';
import {IResourceCacheData, IResourceEntry} from '../../../Models/Resource';
import {cloneOwnedGraph} from '../../../Store/Utils/Graph/cloneOwnedGraph';
import {applyResourceStatus} from '../../Status/applyResourceStatus';
import {getInitialCacheEntry} from './getInitialCacheEntry';
import {entryCopies} from './Mutation/entryCopies';

/** Reserve publication and settlement capabilities without modifying a live endpoint.
 *
 * @param data - current root.
 * @param key - encoded request key.
 * @param entry - prior answer requiring capability checks; none when the key is new.
 */
export const prepareCacheRequest = <T>(
    data: IResourceCacheData<T>, key: string, entry: IResourceEntry<T> | undefined
): IResourceCacheData<T> | undefined => {
    const entries = data.entries;
    if (!entry) {
        // A frozen, sealed or non-extensible dictionary takes no new key; a copy of it does.
        if (Object.isExtensible(entries) && !entryCopies.isRootLocked(data)) return undefined;
        const copy = cloneOwnedGraph(data, undefined, (source, field, descriptor) => {
            entryCopies.openRootSlot(data, source, field, descriptor);
            return descriptor;
        }, 'operational');
        entryCopies.link(data, copy);
        const pending = getInitialCacheEntry<T>();
        applyResourceStatus(pending, EResourceStatus.Pending);
        copy.entries[key] = pending;
        return copy;
    }
    const prepared = entryCopies.forWrite(data, key, entry);
    if (!prepared) return undefined;
    const next = prepared.entries[key];
    if (entry.status === EResourceStatus.Success) next.refreshing = true;
    else {
        applyResourceStatus(next, EResourceStatus.Pending);
        next.error = undefined;
    }
    return prepared;
};

import {EResourceStatus} from '../../../Models/Enums/EResourceStatus';
import {IResourceCacheData, IResourceEntry} from '../../../Models/Resource';
import {cloneOwnedGraph} from '../../../Store/Utils/Graph/cloneOwnedGraph';
import {applyResourceStatus} from '../../Status/applyResourceStatus';
import {getInitialCacheEntry} from './getInitialCacheEntry';
import {entryCopies} from './Mutation/entryCopies';

const requestFields: Readonly<Record<string, true>> = {
    status: true, data: true, error: true, updatedAt: true,
    refreshing: true, invalidated: true, failed: true,
    isIdle: true, isPending: true, isSuccess: true, isError: true,
};
const requestFieldNames = Object.keys(requestFields);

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
        if (Object.isExtensible(entries)) return undefined;
        const copy = cloneOwnedGraph(data, undefined, undefined, 'operational');
        entryCopies.link(data, copy);
        const pending = getInitialCacheEntry<T>();
        applyResourceStatus(pending, EResourceStatus.Pending);
        copy.entries[key] = pending;
        return copy;
    }
    const slot = Object.getOwnPropertyDescriptor(entries, key);
    let restricted = slot?.writable === false || slot?.configurable === false;
    for (const field of requestFieldNames) {
        const descriptor = Object.getOwnPropertyDescriptor(entry, field);
        if (descriptor?.writable === false) restricted = true;
    }
    if (!restricted) return undefined;

    const prepared = cloneOwnedGraph(data, undefined, (source, field, descriptor) => {
        if (source === entries && field === key) {
            descriptor.writable = true;
            descriptor.configurable = true;
        } else if (source === entry && typeof field === 'string' && requestFields[field]) {
            descriptor.writable = true;
            descriptor.configurable = true;
        }
        return descriptor;
    }, 'operational');
    entryCopies.link(data, prepared);
    const next = prepared.entries[key];
    if (entry.status === EResourceStatus.Success) next.refreshing = true;
    else {
        applyResourceStatus(next, EResourceStatus.Pending);
        next.error = undefined;
    }
    return prepared;
};

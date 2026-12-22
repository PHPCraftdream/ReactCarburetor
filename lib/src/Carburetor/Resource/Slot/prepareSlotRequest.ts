import {EResourceStatus} from '../../Models/Enums/EResourceStatus';
import {IResourceData} from '../../Models/Resource';
import {cloneOwnedGraph} from '../../Store/Utils/Graph/cloneOwnedGraph';
import {resourceStatusFlags} from '../Status/resourceStatusFlags';

/** The slot owns these fields through request publication and eventual settlement. */
const isRequestField = (field: PropertyKey): boolean =>
    field === 'status' || field === 'data' || field === 'error' || field === 'updatedAt'
    || field === 'isIdle' || field === 'isPending' || field === 'isSuccess' || field === 'isError';

/** Whether a descriptor permits writing, or is absent from a state that can still take the field. */
const isWritableFlag = (flag: PropertyDescriptor | undefined, extensible: boolean): boolean =>
    flag === undefined ? extensible : flag.writable !== false;

/** Prepare a writable operational graph without changing a captured endpoint.
 *
 * @param state - current resource state.
 */
export const prepareSlotRequest = <T>(state: IResourceData<T>): IResourceData<T> | undefined => {
    const status = Object.getOwnPropertyDescriptor(state, 'status');
    const data = Object.getOwnPropertyDescriptor(state, 'data');
    const error = Object.getOwnPropertyDescriptor(state, 'error');
    const updatedAt = Object.getOwnPropertyDescriptor(state, 'updatedAt');
    const flagDescriptors = ['isIdle', 'isPending', 'isSuccess', 'isError'].map(
        (field) => Object.getOwnPropertyDescriptor(state, field)
    );
    const extensible = Object.isExtensible(state);
    if ([status, data, error, updatedAt, ...flagDescriptors].every(flag => isWritableFlag(flag, extensible)) &&
        (!status || 'value' in status) && (!data || 'value' in data) &&
        (!error || 'value' in error) && (!updatedAt || 'value' in updatedAt)) {
        return undefined;
    }
    const flags = resourceStatusFlags(EResourceStatus.Pending);
    const copy = cloneOwnedGraph(state, undefined, (source, field, descriptor) => {
        if (source === state && isRequestField(field)) {
            descriptor.writable = true;
            if (field === 'status') descriptor.value = EResourceStatus.Pending;
            else if (field === 'isIdle') descriptor.value = flags.isIdle;
            else if (field === 'isPending') descriptor.value = flags.isPending;
            else if (field === 'isSuccess') descriptor.value = flags.isSuccess;
            else if (field === 'isError') descriptor.value = flags.isError;
            if (field === 'error') descriptor.value = undefined;
        }
        return descriptor;
    }, 'operational');
    // Fields the state could not take have no descriptor to bake into; its copy takes them.
    return Object.assign(copy, {status: EResourceStatus.Pending, error: undefined}, flags);
};

// carburetor-disable no-react-hooks-in-components
import type {Carburetor, Computed} from '@react-carburetor/core';

declare const profileCarburetor: Carburetor<{name: string}>;
declare const unreadCount: Computed<number>;

// #region nameBadge
import {useCarburetorValue, useComputedValue} from '@react-carburetor/core/interop';

const selectProfileName = (data: {name: string}) => data.name;

const NameBadge = () => {
    const name = useCarburetorValue(profileCarburetor, selectProfileName);
    const unread = useComputedValue(unreadCount);

    return <span>{name} ({unread})</span>;
};
// #endregion nameBadge

void NameBadge;

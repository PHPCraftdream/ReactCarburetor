import {memo} from 'react';

// #region doc
export const Badge = memo(function Badge({label}: {label: string}) {
    return <span className="badge">{label}</span>;
});
// #endregion doc

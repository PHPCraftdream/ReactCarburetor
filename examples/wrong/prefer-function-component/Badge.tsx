import {AntiHookComponent} from '@react-carburetor/core';

// #region doc
export class Badge extends AntiHookComponent<{label: string}> {
    render() {
        return <span className="badge">{this.props.label}</span>;
    }
}
// #endregion doc

import {memo} from 'react';
import {AntiHookComponent, bind} from '@react-carburetor/core';

const TodoRow = memo(function TodoRow({onToggle}: {onToggle: () => void}) {
    return <button onClick={onToggle}>toggle</button>;
});

// #region doc
class Parent extends AntiHookComponent {
    @bind
    protected onToggle(): void { /* ... */ }

    public render() {
        return <TodoRow onToggle={this.onToggle}/>;
    }
}
// #endregion doc

void Parent;

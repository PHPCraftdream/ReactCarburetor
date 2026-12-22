import {memo} from 'react';
import {AntiHookComponent, Carburetor} from '@react-carburetor/core';

class Todos extends Carburetor<{ids: string[]}> {}

const TodoItem = memo(function TodoItem(_props: {carburetor: Todos; id: string}) {
    return null;
});

export class WrongClosure extends AntiHookComponent<{orderIds: string[]; carburetor: Todos}> {
    public render() {
        // #region doc
        const {orderIds, carburetor} = this.props;

        return <ul>{orderIds.map((id: string) =>
            <TodoItem key={id} carburetor={carburetor} id={id}/>)}
        </ul>;
        // #endregion doc
    }
}

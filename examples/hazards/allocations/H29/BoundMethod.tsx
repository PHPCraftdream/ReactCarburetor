import {memo} from 'react';
import {AntiHookComponent, Carburetor, bind} from '@react-carburetor/core';

class Todos extends Carburetor<{ids: string[]}> {}

const TodoItem = memo(function TodoItem(_props: {carburetor: Todos; id: string}) {
    return null;
});

export class GoodList extends AntiHookComponent<{orderIds: string[]; carburetor: Todos}> {
    // #region doc
    @bind
    private renderTodoItem(id: string) {
        return <TodoItem key={id} carburetor={this.props.carburetor} id={id}/>;
    }

    public render() {
        return <ul>{this.props.orderIds.map(this.renderTodoItem)}</ul>;
    }
    // #endregion doc
}

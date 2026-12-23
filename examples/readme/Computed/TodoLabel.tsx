import {AntiHookComponent, Carburetor, keyedComputed} from '@react-carburetor/core';

interface ITodos {items: Record<string, {title: string; done: boolean}>}

export const todos = new Carburetor<ITodos>({items: {a1: {title: 'Buy milk', done: false}}});

// #region keyed
export const todoLabel = keyedComputed((read, id: string) => {
    const {title, done} = read(todos).items[id];

    return `${done ? '[x]' : '[ ]'} ${title}`;
});

export class TodoLabel extends AntiHookComponent<{id: string}> {
    public render() {
        return <span>{this.useComputed(todoLabel(this.props.id))}</span>;
    }
}
// #endregion keyed

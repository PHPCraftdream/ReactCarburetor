import {AntiHookComponent, Carburetor, keyedComputed} from '@react-carburetor/core';

interface ITodos {
    items: Record<string, {title: string}>;
}

const todos = new Carburetor<ITodos>({items: {a1: {title: 'Buy milk'}}});

// #region doc
const title = keyedComputed((read, id: string) => read(todos).items[id].title);

export class Title extends AntiHookComponent<{id: string}> {
    render() {
        return <b>{this.useComputed(title(this.props.id))}</b>;
    }
}
// #endregion doc

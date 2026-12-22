import {AntiHookComponent, Carburetor, computed} from '@react-carburetor/core';

interface ITodos {
    items: Record<string, {title: string}>;
}

const todos = new Carburetor<ITodos>({items: {a1: {title: 'Buy milk'}}});

// #region doc
export class Title extends AntiHookComponent<{id: string}> {
    private readonly title = computed((read) => read(todos).items[this.props.id].title);

    render() {
        return <b>{this.useComputed(this.title)}</b>;
    }
}
// #endregion doc

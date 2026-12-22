import {AntiHookComponent, Carburetor, computed} from '@react-carburetor/core';

interface ITodos {
    items: Record<string, {title: string}>;
}

const todos = new Carburetor<ITodos>({items: {a1: {title: 'Buy milk'}}});

// #region doc
const count = computed((read) => Object.keys(read(todos).items).length);

export class Count extends AntiHookComponent {
    render() {
        return <b>{this.useComputed(count)}</b>;
    }
}
// #endregion doc

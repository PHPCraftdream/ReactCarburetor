import {AntiHookComponent, Carburetor, computed} from '@react-carburetor/core';

interface ITodos {
    items: Record<string, {title: string}>;
}

const todos = new Carburetor<ITodos>({items: {a1: {title: 'Buy milk'}}});

// #region doc
export class Count extends AntiHookComponent {
    render() {
        const count = computed((read) => Object.keys(read(todos).items).length);

        return <b>{this.useComputed(count)}</b>;
    }
}
// #endregion doc

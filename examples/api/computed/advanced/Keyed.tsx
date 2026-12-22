import {AntiHookComponent, Carburetor, keyedComputed} from '@react-carburetor/core';

interface ITodos {
    items: Record<string, {title: string; done: boolean}>;
}

const todos = new Carburetor<ITodos>({items: {a1: {title: 'Buy milk', done: false}}});

const todoLabel = keyedComputed((read, id: string) => {
    const {title, done} = read(todos).items[id];

    return `${done ? '[x]' : '[ ]'} ${title}`;
});

console.log(todoLabel('a1').get());                  // '[ ] Buy milk'
console.log(todoLabel('a1') === todoLabel('a1'));    // true: one value per id

export class TodoLabel extends AntiHookComponent<{id: string}> {
    render() {
        return <span>{this.useComputed(todoLabel(this.props.id))}</span>;
    }
}

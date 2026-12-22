import {memo, type JSX} from 'react';
import {AntiHookComponent, bind} from '@react-carburetor/core';

interface Item {id: string; name: string}

declare const items: Item[];

const ItemRow = memo(function ItemRow({item}: {item: Item; onPick(id: string): void}) {
    return <span>{item.name}</span>;
});

export class GoodRows extends AntiHookComponent<{onPick(id: string): void}> {
    // #region doc
    @bind
    private pick(id: string): void {
        this.props.onPick(id);
    }

    @bind
    private renderRow(item: Item): JSX.Element {
        return <ItemRow item={item} onPick={this.pick}/>;
    }

    public render() {
        return <ul>{items.map(this.renderRow)}</ul>;
    }
    // #endregion doc
}

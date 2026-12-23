import {AntiHookComponent, bind, Carburetor} from '@react-carburetor/core';
import type {TDisposer} from '@react-carburetor/core';

const addTitle = (draft: {titles: string[]}, title: string): void => {
    draft.titles.push(title);
};

const setText = (draft: {text: string}, text: string): void => {
    draft.text = text;
};

// #region notices
class TodoStore extends Carburetor<{titles: string[]}, {added: {title: string}}> {
    public add(title: string): void {
        this.update(addTitle, title);
        this.emit('added', {title});   // heard once, never stored
    }
}

class NoticeStore extends Carburetor<{text: string}> {
    private cancelHide: TDisposer | undefined;

    public show(text: string): void {
        this.update(setText, text);
        this.cancelHide?.();
        this.cancelHide = this.after(4000, this.hide);   // cancelled when the store is disposed
    }

    @bind
    public hide(): void {
        this.update(setText, '');
    }
}

export const todoStore = new TodoStore({titles: []});
export const noticeStore = new NoticeStore({text: ''});

export class Toast extends AntiHookComponent {
    protected useEffects(): void {
        this.useEvent(todoStore, 'added', this.announce);
    }

    @bind
    private announce({title}: {title: string}): void {
        noticeStore.show(`Added ${title}`);
    }

    public render() {
        return <p role="status">{this.useCarburetor(noticeStore).text}</p>;
    }
}
// #endregion notices

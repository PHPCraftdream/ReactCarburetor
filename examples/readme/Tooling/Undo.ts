import {Carburetor, CarburetorHistory} from '@react-carburetor/core';

const setTitle = (draft: {title: string}, title: string): void => {
    draft.title = title;
};

class NoteStore extends Carburetor<{title: string}> {
    public rename(title: string): void {
        this.update(setTitle, title);
    }
}

export const note = new NoteStore({title: 'Buy milk'});

// #region undo
export const history = new CarburetorHistory(note, {limit: 50});

note.rename('Buy bread');
history.undo();   // 'Buy milk' again
history.redo();   // 'Buy bread'
// #endregion undo

import {Carburetor, IStorageLike, persist} from "../../../Carburetor/index";
import {IDraftData} from "./Models";

const applyTitle = (draft: IDraftData, title: string): void => {
    draft.title = title;
};

const applyNotes = (draft: IDraftData, notes: string): void => {
    draft.notes = notes;
};

const applyEmpty = (draft: IDraftData): void => {
    draft.title = '';
    draft.notes = '';
};

/**
 * The todo being typed in the dialog. It lives in a child scope, so closing the dialog disposes it;
 * with a storage, what was typed survives that, one stored key per field.
 */
export class DraftCarburetor extends Carburetor<IDraftData> {
    /**
     * Starts empty, or with what was left in the storage.
     *
     * @param storage - where the draft survives; left out, nothing is kept
     */
    constructor(storage?: IStorageLike) {
        super({title: '', notes: ''});

        if (storage) {
            // Disposing the store ends the mirroring, so the disposer is not needed.
            persist(this, {key: 'todo-demo:draft', storage, partitions: ['title', 'notes']});
        }
    }

    /**
     * Writes the title being typed.
     *
     * @param title - the field's text
     */
    public setTitle = (title: string): void => {
        this.update(applyTitle, title);
    };

    /**
     * Writes the notes being typed.
     *
     * @param notes - the field's text
     */
    public setNotes = (notes: string): void => {
        this.update(applyNotes, notes);
    };

    /** Empties both fields once the todo was created. */
    public reset = (): void => {
        this.update(applyEmpty);
    };
}

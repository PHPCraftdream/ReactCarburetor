import {Carburetor} from "../../../Carburetor/index";
import {getUid} from "../../../Carburetor/Store/Utils/getUid";
import {INotice, INoticeData} from "./Models";

/** More notices than this and the oldest one goes. */
const LIMIT = 4;

const addNotice = (draft: INoticeData, notice: INotice): void => {
    draft.items[notice.id] = notice;
    draft.order.push(notice.id);

    while (draft.order.length > LIMIT) {
        delete draft.items[draft.order.shift() as string];
    }
};

const removeNotice = (draft: INoticeData, id: string): void => {
    delete draft.items[id];
    draft.order.splice(draft.order.indexOf(id), 1);
};

/**
 * Short messages that expire on their own. The timers are the store's (`after`), so disposing the
 * store cancels them and a test clock drives them.
 */
export class NotificationCarburetor extends Carburetor<INoticeData> {
    /**
     * Starts empty.
     *
     * @param lifetime - milliseconds a notice stays on screen
     */
    constructor(protected lifetime: number = 4000) {
        super({items: {}, order: []});
    }

    /**
     * Shows a message and schedules its removal.
     *
     * @param text - what to show
     */
    public push = (text: string): string => {
        const id = getUid();

        this.update(addNotice, {id, text});
        this.after(this.lifetime, () => this.dismiss(id));

        return id;
    };

    /**
     * Removes a message before its time, if it is still there.
     *
     * @param id - the notice to remove
     */
    public dismiss = (id: string): void => {
        if (id in this.data.items) {
            this.update(removeNotice, id);
        }
    };
}

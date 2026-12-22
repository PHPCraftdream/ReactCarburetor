import {Carburetor, IUpdateTrace} from "../../../Carburetor/index";
import {ITraceData} from "./Models";

/** How many deliveries the panel keeps. */
const LIMIT = 8;

/** The last subscriber wake-ups, newest first, for the trace panel. */
export class TraceCarburetor extends Carburetor<ITraceData> {
    /** Starts empty. */
    constructor() {
        super({entries: []});
    }

    /**
     * Records one delivery. It runs inside that delivery, so it publishes with emitSoon(), and it
     * skips this store's own readers, which would otherwise trace themselves for ever.
     *
     * @param trace - who woke and which of the written paths it had read
     */
    public record = (trace: IUpdateTrace): void => {
        if (trace.store === this.getUID()) {
            return;
        }

        const entries = this.draft.entries;
        entries.unshift(trace.subscriber + ' ← ' + trace.paths.join(', '));
        entries.splice(LIMIT);
        this.emitSoon();
    };
}

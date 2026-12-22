import {Carburetor} from "../../../Carburetor/index";
import {IServerControls} from "../../API/Models";
import {IServerData} from "./Models";

const applyLatency = (draft: IServerData, latency: number): void => {
    draft.latency = latency;
};

const applyFailNext = (draft: IServerData, failNext: boolean): void => {
    draft.failNext = failNext;
};

const addAnswer = (draft: IServerData): void => {
    draft.answered++;
};

const addAbort = (draft: IServerData): void => {
    draft.aborted++;
};

/** The fake server's control panel: how slow it is and whether the next request fails. */
export class ServerCarburetor extends Carburetor<IServerData> implements IServerControls {
    /**
     * Starts on the given latency.
     *
     * @param latency - milliseconds each answer takes
     */
    constructor(latency: number = 0) {
        super({latency, failNext: false, answered: 0, aborted: 0});
    }

    /** The latency the API applies to the request it is starting. */
    public latency = (): number => this.data.latency;

    /**
     * Changes the latency of the requests that start from now on.
     *
     * @param latency - milliseconds each answer takes
     */
    public setLatency = (latency: number): void => {
        this.update(applyLatency, latency);
    };

    /**
     * Arms or disarms the failure of the next answer.
     *
     * @param failNext - whether the next answer is refused
     */
    public setFailNext = (failNext: boolean): void => {
        this.update(applyFailNext, failNext);
    };

    /** Whether this answer has to fail; the switch turns itself off once used. */
    public takeFailure = (): boolean => {
        if (!this.data.failNext) {
            return false;
        }

        this.update(applyFailNext, false);

        return true;
    };

    /** Counts one answer that was delivered. */
    public countAnswer = (): void => {
        this.update(addAnswer);
    };

    /** Counts one request the client cancelled. */
    public countAbort = (): void => {
        this.update(addAbort);
    };
}

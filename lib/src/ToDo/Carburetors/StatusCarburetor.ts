import {Carburetor} from "../../Carburetor/index";
import {IStatusData} from "./Models";

const applyEmittedMessage = (draft: IStatusData, emittedMessage: string): void => {
    draft.emittedMessage = emittedMessage;
};

export class StatusCarburetor extends Carburetor<IStatusData> {
    /** Records when the last update went out, which the demo displays. */
    public setEmittedMessage = (emittedMessage: string): IStatusData => {
        this.update(applyEmittedMessage, emittedMessage);

        return this.data;
    };
}

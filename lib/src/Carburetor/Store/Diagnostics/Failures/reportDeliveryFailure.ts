import {diagnostics} from "../DiagnosticsInstance";
import {describeFailure} from "./describeFailure";
import {reportIsolated} from "./reportIsolated";

declare const process: {env: {NODE_ENV?: string}};

/** Reports a subscriber that threw during delivery; the write had already landed.
 *
 * @param error - the thrown value.
 */
export const reportDeliveryFailure = (error: unknown): void => {
    diagnostics.reportFailure(error, 'delivery');
    if (process.env.NODE_ENV !== 'production') {
        reportIsolated(
            'a subscriber threw while a write was delivered: '
            + describeFailure(error)
            + '. The write had already landed, so the remaining subscribers were notified anyway.'
        );
    }
};

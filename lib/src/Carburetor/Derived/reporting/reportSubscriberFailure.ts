import {diagnostics} from "../../Store/Diagnostics/DiagnosticsInstance";
import {describeFailure} from "../../Store/Diagnostics/Failures/describeFailure";
import {reportIsolated} from "../../Store/Diagnostics/Failures/reportIsolated";

// See DevelopmentFlag.ts: the literal member expression is what bundlers substitute.
declare const process: {env: {NODE_ENV?: string}};

/**
 * Reports one isolated subscriber failure outside production builds.
 *
 * @param error - the thrown subscriber error
 */
export const reportSubscriberFailure = (error: unknown): void => {
    diagnostics.reportFailure(error, 'computed');
    if (process.env.NODE_ENV !== 'production') {
        reportIsolated(
            'a subscriber threw while a computed value was delivered: ' +
            describeFailure(error) +
            '. The remaining subscribers were notified anyway.'
        );
    }
};

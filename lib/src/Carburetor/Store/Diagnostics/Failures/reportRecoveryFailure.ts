import {diagnostics} from "../DiagnosticsInstance";
import {describeFailure} from "./describeFailure";
import {reportIsolated} from "./reportIsolated";

declare const process: {env: {NODE_ENV?: string}};

/** Reports that recovering from a failure failed too; the first failure keeps its own report.
 *
 * @param error - what the recovery threw.
 * @param source - where it was isolated; see `setFailureHandler`.
 */
export const reportRecoveryFailure = (error: unknown, source: string): void => {
    diagnostics.reportFailure(error, source);
    if (process.env.NODE_ENV !== 'production') {
        reportIsolated(
            'recovering from a failure failed too: ' + describeFailure(error)
            + '. The first failure is the one reported; what was being undone may still be in place.'
        );
    }
};

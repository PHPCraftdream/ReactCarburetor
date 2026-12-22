import {diagnostics} from "../DiagnosticsInstance";

/**
 * Reports a failure the engine isolated, as text; never throws, even when the console does.
 *
 * Call it inside a `process.env.NODE_ENV !== 'production'` guard, so the message is stripped.
 *
 * @param message - what failed and what happened to the rest of the work
 */
export const reportIsolated = (message: string): void => {
    try {
        diagnostics.report(message);
    } catch {
        // The report is about work that goes on; a broken console must not end it.
    }
};

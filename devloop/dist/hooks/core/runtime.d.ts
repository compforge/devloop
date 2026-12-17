import { type CodingSession, type SessionIdentity } from "../../domain/context/session.js";
import { BoardRuntime } from "../../domain/board/runtime.js";
import type { Change, Decision } from "./domain.js";
/** A single projected invocation shared by policy, checkout tracking and the ledger. */
export interface ToolCall {
    readonly session: SessionIdentity;
    readonly change: Change;
    readonly callId: string;
    readonly paths?: readonly string[];
}
/** Refresh discoverable workspace facts and construct the shared Board for session startup. */
export declare function initializeBoard(session: CodingSession): Promise<{
    readonly runtime?: BoardRuntime;
    readonly watchPaths: readonly string[];
}>;
export declare function afterCwdChanged(session: CodingSession): void;
export declare function afterFileChanged(path: string): void;
/**
 * @spec Recording failures cannot bypass admission. Only completed successful operations refresh checkout state.
 * @see {@link component://devloop/docs/harness-adapters.md}
 */
export declare function beginTool(call: ToolCall): Promise<Decision>;
export declare function finishTool(call: ToolCall, outcome: "succeeded" | "failed"): void;
export declare function endSession(session: CodingSession): Promise<void>;
export declare function releaseSessionOwners(session: CodingSession, { locations, ending }?: {
    locations?: readonly string[];
    ending?: boolean;
}): void;
//# sourceMappingURL=runtime.d.ts.map
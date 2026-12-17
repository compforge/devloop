import { type Change, type CodingSession, type Decision, type ToolCall } from "../core.js";
export interface HarnessToolInput {
    readonly toolName: string;
    readonly toolInput: Record<string, unknown>;
    readonly cwd: string;
    readonly harness: string;
}
/** Map each harness payload into the same policy Change. */
export declare function projectTool(input: HarnessToolInput): Change;
export declare function toolCall(session: CodingSession, toolName: string, raw: unknown, callId?: string): ToolCall;
/** Compatibility entrypoint for npm callers that submit raw tool inputs. */
export declare function evaluateTool(input: HarnessToolInput): Promise<Decision>;
export declare function deniedReason(input: HarnessToolInput): Promise<string | undefined>;
//# sourceMappingURL=tools.d.ts.map
import { type CodingSession } from "../core.js";
import type { HookPayload, ProcessHookAdapter } from "./hook-payload.js";
export declare function sessionStartOutput(session: CodingSession, adapter: ProcessHookAdapter): Promise<Record<string, unknown>>;
export declare function userPromptOutput(session: CodingSession): Promise<Record<string, unknown>>;
export declare function afterCompact(session: CodingSession): Promise<void>;
/** Translate the shared command-hook protocol at the process boundary. */
export declare function runProcessHook(payload: HookPayload, adapter: ProcessHookAdapter): Promise<Record<string, unknown>>;
//# sourceMappingURL=process-hooks.d.ts.map
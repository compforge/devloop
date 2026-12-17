import { BoardRuntime as CoreBoardRuntime, type BoardSession } from "../core.js";
/** Ambient shell defaults for callers without a hook payload. */
export declare function identityFromEnvironment(env?: NodeJS.ProcessEnv): BoardSession;
/** Preserve the original npm defaults without exposing ambient shell identity to core. */
export declare class BoardRuntime extends CoreBoardRuntime {
    static resolve(cwd: string, sessionId?: string, harness?: string): Promise<BoardRuntime | undefined>;
}
//# sourceMappingURL=npm.d.ts.map
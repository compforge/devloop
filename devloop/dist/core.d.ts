/** Host-independent operations consumed by the coding CLI entrypoints. */
export type { BoardSession } from "./domain/board/store.js";
export { BoardRuntime } from "./domain/board/runtime.js";
export { findGitRoot, findWriteRoot } from "./domain/repo-layout.js";
export { releaseOwner, type CodingSession, type SessionIdentity } from "./domain/context/session.js";
export * from "./hooks/core/domain.js";
export { evaluateChange } from "./hooks/core/policy.js";
export { commandTargets, patchFileChanges } from "./hooks/core/project.js";
export { afterCwdChanged, afterFileChanged, beginTool, endSession, finishTool, initializeBoard, releaseSessionOwners, type ToolCall, } from "./hooks/core/runtime.js";
//# sourceMappingURL=core.d.ts.map
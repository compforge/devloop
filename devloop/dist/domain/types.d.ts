/** @deprecated Use CodingSession for session lifecycle operations. */
export interface SessionIdentity {
    readonly id: string;
    readonly cwd: string;
    readonly harness: string;
}
/** A model-facing context item produced by the shared Board. */
export interface ContextItem {
    readonly id: string;
    readonly kind: string;
    readonly content: string;
    readonly priority: number;
}
/** @deprecated Use Change and its typed targets for policy evaluation. */
export type ToolOperation = {
    readonly kind: "shell";
    readonly command: string;
    readonly cwd: string;
} | {
    readonly kind: "write";
    readonly path: string;
    readonly cwd: string;
} | {
    readonly kind: "other";
    readonly name: string;
    readonly cwd: string;
};
/** @deprecated Use Decision, which also represents warnings. */
export type ToolDecision = {
    readonly kind: "allow";
} | {
    readonly kind: "deny";
    readonly reason: string;
};
/** @deprecated Adapters call the core lifecycle functions directly. */
export interface RuntimePort {
    readonly session: SessionIdentity;
    log(level: "debug" | "info" | "warn" | "error", message: string): void;
}
//# sourceMappingURL=types.d.ts.map
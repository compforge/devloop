import { type JsonObject } from "../../lib/config.js";
import { type ComponentCatalog } from "../../domain/repo-layout.js";
import { type GateView } from "../../domain/context/gate.js";
import type { SessionIdentity } from "../../domain/context/session.js";
import type { Target } from "./domain.js";
/** Read-only facts exposed to policy rules. */
export declare class PolicyContext {
    private readonly cache;
    readonly cwd: string;
    readonly identity: SessionIdentity;
    readonly anchorPath: string;
    readonly anchorDirectory: string;
    constructor(cwd: string, identity: SessionIdentity, anchorPath?: string, cache?: {
        inspections: Map<string, Promise<ComponentCatalog>>;
        gates: Map<string, Promise<GateView>>;
    });
    forTarget(target: Target): PolicyContext;
    catalog(repo: string): Promise<ComponentCatalog>;
    gate(repo: string): Promise<GateView>;
    get sessionId(): string;
    get harness(): string;
    get gitRoot(): string | undefined;
    get architecture(): JsonObject;
}
//# sourceMappingURL=context.d.ts.map
import { type JsonObject } from "../../lib/config.js";
import { type ComponentCatalog } from "../../domain/repo-layout.js";
import { type GateView } from "../../domain/context/gate.js";
import type { SessionIdentity } from "../../domain/context/session.js";
import type { FileChangeTarget, Target } from "./domain.js";
/** Read-only facts exposed to policy rules. */
export declare class PolicyContext {
    private readonly file?;
    private readonly cache;
    readonly cwd: string;
    readonly identity: SessionIdentity;
    constructor(cwd: string, identity: SessionIdentity, file?: FileChangeTarget | undefined, cache?: {
        writes: Map<FileChangeTarget, {
            root: string | undefined;
            path: string;
        }>;
        inspections: Map<string, Promise<ComponentCatalog>>;
        gates: Map<string, Promise<GateView>>;
    });
    forTarget(target: Target): PolicyContext;
    catalog(repo: string): Promise<ComponentCatalog>;
    gate(repo: string): Promise<GateView>;
    get sessionId(): string;
    get harness(): string;
    private get write();
    get anchorPath(): string;
    get gitRoot(): string | undefined;
    get architecture(): JsonObject;
}
//# sourceMappingURL=context.d.ts.map
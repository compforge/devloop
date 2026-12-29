import { dirname, isAbsolute, resolve } from "node:path";
import { architectureConfig } from "../../lib/config.js";
import { findGitRoot, findWriteRoot, inspectCatalog } from "../../domain/repo-layout.js";
import { evaluateGate } from "../../domain/context/gate.js";
/** Read-only facts exposed to policy rules. */
export class PolicyContext {
    cache;
    cwd;
    identity;
    anchorPath;
    anchorDirectory;
    constructor(cwd, identity, anchorPath = "", cache = {
        inspections: new Map(),
        gates: new Map(),
    }) {
        this.cache = cache;
        this.cwd = cwd;
        this.identity = identity;
        this.anchorPath = anchorPath ? (isAbsolute(anchorPath) ? anchorPath : resolve(cwd, anchorPath)) : "";
        this.anchorDirectory = this.anchorPath ? dirname(this.anchorPath) : cwd;
    }
    forTarget(target) {
        if (target.kind === "file_change")
            return new PolicyContext(this.cwd, this.identity, target.path, this.cache);
        return target.kind === "command" && target.workingDirectory.path ? new PolicyContext(target.workingDirectory.path, this.identity, "", this.cache) : this;
    }
    catalog(repo) {
        const key = resolve(repo);
        // Store before awaiting: sibling targets share in-flight work and the same failure.
        const { inspections } = this.cache;
        if (!inspections.has(key))
            inspections.set(key, inspectCatalog(key));
        return inspections.get(key);
    }
    // +spec=Share one live branch decision, including failures, per checkout and tool invocation.
    // +link=component://devloop/docs/harness-adapters.md
    gate(repo) {
        const key = resolve(repo);
        const { gates } = this.cache;
        if (!gates.has(key)) {
            const gate = evaluateGate(key).catch((error) => {
                // Forge errors may include request data. Log only the category once per checkout.
                console.warn("devloop branch gate failed", this.harness, this.sessionId, key, error instanceof Error ? error.name : "unknown");
                throw error;
            });
            gates.set(key, gate);
        }
        return gates.get(key);
    }
    get sessionId() { return this.identity.sessionId; }
    get harness() { return this.identity.harness; }
    get gitRoot() { return this.anchorPath ? findWriteRoot(this.anchorDirectory) : this.cwd ? findGitRoot(this.cwd) : undefined; }
    get architecture() { return architectureConfig(this.gitRoot); }
}
//# sourceMappingURL=context.js.map
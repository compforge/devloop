import { dirname, isAbsolute, resolve } from "node:path";
import { architectureConfig, type JsonObject } from "../../lib/config.js";
import { findGitRoot, findWriteRoot, inspectCatalog, type ComponentCatalog } from "../../domain/repo-layout.js";
import { evaluateGate, type GateView } from "../../domain/context/gate.js";
import type { SessionIdentity } from "../../domain/context/session.js";
import type { Target } from "./domain.js";

/** Read-only facts exposed to policy rules. */
export class PolicyContext {
  readonly cwd: string;
  readonly identity: SessionIdentity;
  readonly anchorPath: string;
  readonly anchorDirectory: string;

  constructor(cwd: string, identity: SessionIdentity, anchorPath = "", private readonly cache = {
    inspections: new Map<string, Promise<ComponentCatalog>>(),
    gates: new Map<string, Promise<GateView>>(),
  }) {
    this.cwd = cwd;
    this.identity = identity;
    this.anchorPath = anchorPath ? (isAbsolute(anchorPath) ? anchorPath : resolve(cwd, anchorPath)) : "";
    this.anchorDirectory = this.anchorPath ? dirname(this.anchorPath) : cwd;
  }

  forTarget(target: Target): PolicyContext {
    if (target.kind === "file_change") return new PolicyContext(this.cwd, this.identity, target.path, this.cache);
    return target.kind === "command" && target.workingDirectory.path ? new PolicyContext(target.workingDirectory.path, this.identity, "", this.cache) : this;
  }

  catalog(repo: string): Promise<ComponentCatalog> {
    const key = resolve(repo);
    // Store before awaiting: sibling targets share in-flight work and the same failure.
    const { inspections } = this.cache;
    if (!inspections.has(key)) inspections.set(key, inspectCatalog(key));
    return inspections.get(key)!;
  }

  // +spec=Share one live branch decision, including failures, per checkout and tool invocation.
  // +link=component://devloop/docs/harness-adapters.md
  gate(repo: string): Promise<GateView> {
    const key = resolve(repo);
    const { gates } = this.cache;
    if (!gates.has(key)) {
      const gate = evaluateGate(key).catch((error: unknown) => {
        // Forge errors may include request data. Log only the category once per checkout.
        console.warn("devloop branch gate failed", this.harness, this.sessionId, key, error instanceof Error ? error.name : "unknown");
        throw error;
      });
      gates.set(key, gate);
    }
    return gates.get(key)!;
  }

  get sessionId(): string { return this.identity.sessionId; }
  get harness(): string { return this.identity.harness; }
  get gitRoot(): string | undefined { return this.anchorPath ? findWriteRoot(this.anchorDirectory) : this.cwd ? findGitRoot(this.cwd) : undefined; }
  get architecture(): JsonObject { return architectureConfig(this.gitRoot); }
}

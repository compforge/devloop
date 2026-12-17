import type { Change, Decision } from "./domain.js";
import type { SessionIdentity } from "../../domain/context/session.js";
/** Evaluate normalized changes independently of host event and tool schemas. */
export declare function evaluateChange(change: Change, identity: SessionIdentity): Promise<Decision>;
//# sourceMappingURL=policy.d.ts.map
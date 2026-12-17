import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { expandPath } from "./config.js";
export function isHostHome(path) {
    const root = resolve(path);
    return [
        process.env.CODEX_HOME ?? join(homedir(), ".codex"),
        process.env.CLAUDE_HOME ?? join(homedir(), ".claude"),
    ].some((candidate) => resolve(expandPath(candidate)) === root);
}
//# sourceMappingURL=host.js.map
import { isProtectedBranch } from "../../lib/git-state.js";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { acquireOwner, foreignOwner, repositoryName } from "../../domain/context/session.js";
import { pullRequestLabel } from "../../domain/forge.js";
import { enclosingComponent, findGitRoot } from "../../domain/repo-layout.js";
import { workspaces } from "../../lib/config.js";
import {} from "../../lib/config.js";
import { currentBranch, listCheckouts } from "../../lib/git-state.js";
import { refExists, isIgnored } from "@compforge/repokit";
import { WorkspaceContext } from "../../domain/context/workspace.js";
function command(target) { return target; }
function file(target) { return target; }
function finding(rule, message, locator = "") { return [{ rule, severity: "deny", message, ...(locator ? { locator } : {}) }]; }
function commandLine(target) { return target.argv.join(" "); }
const addAll = {
    name: "add-all", targetKind: "command",
    applies: (target) => command(target).subcommand === "add",
    check: (target) => command(target).args.some((arg) => ["-A", "--all", ".", "./"].includes(arg))
        ? finding("add-all", "Refusing broad `git add`. Stage explicit paths or use the devloop commit flow so unrelated and sensitive files cannot be captured.", commandLine(command(target))) : [],
};
const worktreeAdd = {
    name: "worktree-add", targetKind: "command",
    applies: (target) => command(target).subcommand === "worktree" && command(target).args[0] === "add",
    check: (target) => {
        const runDirectory = command(target).workingDirectory.path;
        const repo = runDirectory ? findGitRoot(runDirectory) : undefined;
        let primary = repo ?? "<repo>";
        // Topology only improves the suggested command; lookup failure cannot waive the rule.
        try {
            if (repo)
                primary = listCheckouts(repo).find(entry => entry.primary)?.path ?? repo;
        }
        catch { /* Use the known invocation repository in the guidance. */ }
        return finding("worktree-add", `Direct \`git worktree add\` bypasses devloop lifecycle policy. Use \`"<PLUGIN_ROOT>/scripts/python" "<PLUGIN_ROOT>/scripts/checkout.py" ${basename(primary)} --worktree <tag>\`.`, commandLine(command(target)));
    },
};
function tagOnlyPush(args, repo) {
    if (args.some((arg) => ["--all", "--branches", "--mirror", "--follow-tags", "--delete", "-d"].includes(arg)))
        return false;
    if (args.includes("--tags"))
        return true;
    const positional = args.filter((arg) => !arg.startsWith("-"));
    const refspecs = positional.slice(1);
    return refspecs.length > 0 && refspecs.every((raw) => {
        const spec = raw.replace(/^\+/, "");
        if (spec.includes(":")) {
            const [source, destination] = spec.split(":");
            return Boolean(source) && destination?.startsWith("refs/tags/") === true;
        }
        if (spec.startsWith("refs/tags/"))
            return true;
        return refExists(repo, `refs/tags/${spec}`)
            && !refExists(repo, `refs/heads/${spec}`);
    });
}
const protectBranch = {
    name: "protect-branch", failurePolicy: "fail_closed", targetKind: "command",
    applies: (target) => ["commit", "push"].includes(command(target).subcommand ?? ""),
    check: (target) => {
        const value = command(target);
        const runDirectory = value.workingDirectory.path;
        if (!runDirectory && (value.workingDirectory.source === "dynamic cd" || value.dashC !== undefined)) {
            return finding("protect-branch", "Cannot check the branch for a dynamic directory. Use an absolute cd or git -C.", commandLine(value));
        }
        const repo = runDirectory ? findGitRoot(runDirectory) : undefined;
        if (!repo)
            return [];
        const branch = currentBranch(repo);
        const gate = { protected: isProtectedBranch(branch), branch };
        if (!gate.protected || value.subcommand === "push" && tagOnlyPush(value.args, repo))
            return [];
        return finding("protect-branch", `Refusing \`git commit/push\` on protected branch '${gate.branch ?? "?"}'. Create a feature branch with the devloop branch command first.`, commandLine(value));
    },
};
const GIT_WRITES = new Set([
    "add", "am", "apply", "checkout", "cherry-pick", "clean", "commit", "merge", "mv", "pull",
    "rebase", "reset", "restore", "revert", "rm", "switch", "update-index", "read-tree", "checkout-index",
]);
function writesCheckout(target) {
    if (target.subcommand === "stash")
        return !["list", "show"].includes(target.args[0] ?? "");
    if (target.subcommand)
        return GIT_WRITES.has(target.subcommand);
    if (basename(target.argv[0] ?? "") !== "repocli")
        return false;
    const args = target.args;
    if (args.includes("--help") || args.includes("--dry-run") || args.includes("--plan"))
        return false;
    const git = args.indexOf("git");
    if (git >= 0) {
        const operation = args[git + 1];
        const action = args[git + 2];
        return (operation === "branch" || operation === "commit") && action === "create"
            || operation === "rebase" && ["start", "continue", "abort", "finish"].includes(action ?? "");
    }
    const worktree = args.indexOf("worktree");
    if (worktree >= 0)
        return args[worktree + 1] === "merge";
    if (args.includes("validate")) {
        return args.some((arg, index) => {
            const checks = arg === "--check" ? args[index + 1] : arg.startsWith("--check=") ? arg.slice(8) : undefined;
            return checks?.split(",").includes("format");
        });
    }
    return args[0] === "format";
}
function writeDirectory(target) {
    const cwd = target.workingDirectory.path;
    if (basename(target.argv[0] ?? "") !== "repocli")
        return cwd;
    const index = target.args.findIndex(arg => arg === "--repo" || arg.startsWith("--repo="));
    if (index < 0)
        return cwd;
    const path = target.args[index] === "--repo" ? target.args[index + 1] : target.args[index].slice(7);
    return path && isAbsolute(path) ? path : cwd && path ? resolve(cwd, path) : undefined;
}
// +spec=Resolve all declared write destinations before dispatch. A post-tool event cannot authorize a write.
// +link=component://devloop/CONCEPTS.md
export const checkoutOwner = {
    name: "checkout-owner", failurePolicy: "fail_closed", targetKind: "change", applies: () => true,
    check: (change, context) => {
        const destinations = new Map();
        for (const target of change.targets) {
            if (target.kind === "file_change") {
                const fileContext = context.forTarget(target);
                const repo = fileContext.gitRoot;
                if (repo && !isIgnored(repo, fileContext.anchorPath))
                    destinations.set(repo, target.path);
            }
            else if (target.kind === "command" && writesCheckout(target)) {
                const directory = writeDirectory(target);
                if (!directory)
                    return finding("checkout-owner", "Unknown write destination. Use an absolute cd, git -C or repocli --repo.", commandLine(target));
                const repo = findGitRoot(directory);
                if (repo)
                    destinations.set(repo, commandLine(target));
            }
        }
        const conflict = (repo, locator) => finding("checkout-owner", `Checkout '${repositoryName(repo)}' is owned by another session. Start the task with the devloop branch command.`, locator);
        // Check known conflicts before claiming any part of a multi-checkout invocation.
        if (destinations.size > 1) {
            for (const [repo, locator] of destinations) {
                if (foreignOwner(repo, context.sessionId, context.harness))
                    return conflict(repo, locator);
            }
        }
        for (const [repo, locator] of destinations) {
            if (!acquireOwner(repo, context.identity))
                return conflict(repo, locator);
        }
        return [];
    },
};
function pipInstallArgs(argv) {
    const base = basename(argv[0] ?? "");
    const index = argv.indexOf("install");
    if ((base === "pip" || base === "pip3") && index > 0)
        return argv.slice(index + 1);
    if (base.startsWith("python") && argv[1] === "-m" && argv[2] === "pip" && index >= 3)
        return argv.slice(index + 1);
    return undefined;
}
const pipInstall = {
    name: "pip-install", targetKind: "command", applies: () => true,
    check: async (target, context) => {
        const value = command(target);
        const args = pipInstallArgs(value.argv);
        if (!args || args.includes("-e") && args.includes("."))
            return [];
        const runDirectory = value.workingDirectory.path;
        const repo = runDirectory ? findGitRoot(runDirectory) : undefined;
        if (!repo)
            return [];
        const catalog = await context.catalog(repo);
        if (catalog.components.length === 0)
            return [];
        const component = enclosingComponent(runDirectory, catalog).path;
        if (!existsSync(join(component, "pyproject.toml")) || !existsSync(join(component, "uv.lock")))
            return [];
        return finding("pip-install", "This component is uv-managed. Use `uv add` or `uv sync`; direct `pip install` bypasses pyproject.toml and uv.lock.", commandLine(value));
    },
};
const PROJECT_COMMANDS = {
    npm: new Set(["ci", "install", "run", "start", "test", "publish"]),
    pnpm: new Set(["add", "build", "check", "install", "lint", "run", "test"]),
    yarn: new Set(["add", "build", "install", "lint", "run", "test"]),
    uv: new Set(["add", "build", "lock", "run", "sync", "tree", "venv"]),
    go: new Set(["build", "fmt", "generate", "get", "list", "mod", "run", "test", "vet", "work"]),
    cargo: new Set(["bench", "build", "check", "clippy", "fmt", "run", "test"]),
};
function projectLocal(value) {
    const base = basename(value.argv[0] ?? "");
    if (base === "pytest")
        return true;
    if (base === "make")
        return !value.args.every((arg) => ["-h", "--help", "-v", "--version", "help"].includes(arg));
    if (["npm", "pnpm"].includes(base) && value.argv.some((arg) => arg === "-g" || arg === "--global"))
        return false;
    const subcommand = value.argv.slice(1).find((arg) => !arg.startsWith("-"));
    return subcommand !== undefined && PROJECT_COMMANDS[base]?.has(subcommand) === true;
}
function workspaceRoot(path) { return workspaces().some((root) => resolve(root) === resolve(path)) || WorkspaceContext.load(path) !== undefined && !findGitRoot(path); }
const workspaceCwd = {
    name: "workspace-cwd", targetKind: "command", applies: (target) => projectLocal(command(target)),
    check: (target) => {
        const path = command(target).workingDirectory.path;
        if (!path || !workspaceRoot(path))
            return [];
        const names = WorkspaceContext.load(path)?.subprojects.slice(0, 10).map((item) => item.name).join(", ");
        return finding("workspace-cwd", `You're at aggregate workspace '${resolve(path)}', not a subproject. Enter a repository or pass --repo explicitly.${names ? ` Subprojects: ${names}` : ""}`, commandLine(command(target)));
    },
};
const branchMerged = {
    name: "branch-merged", failurePolicy: "fail_closed", targetKind: "file_change", applies: () => true,
    check: async (target, context) => {
        const repo = context.gitRoot;
        if (!repo)
            return [];
        const gate = await context.gate(repo);
        const pr = gate.activePullRequest;
        return gate.inactive
            ? finding("branch-merged", `Branch '${gate.branch ?? "?"}' is inactive (${pr ? `${pullRequestLabel(gate.provider, pr.number)} ${pr.state}` : "PR/MR finished"}). Cut a new branch from origin/${gate.target} before editing.`, file(target).path) : [];
    },
};
const requirementsEdit = {
    name: "requirements-edit", targetKind: "file_change", applies: () => true,
    check: (target, context) => {
        const path = context.anchorPath || file(target).path;
        if (basename(path) !== "requirements.txt")
            return [];
        const parent = dirname(path);
        return existsSync(join(parent, "pyproject.toml")) || existsSync(join(dirname(parent), "pyproject.toml"))
            ? finding("requirements-edit", `\`${path}\` is generated dependency output. Edit pyproject.toml, then regenerate it with uv.`, file(target).path) : [];
    },
};
function stringArray(value) {
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}
function resultingText(target) {
    if (target.content !== undefined)
        return target.content;
    if (!target.edits)
        return undefined;
    let current;
    try {
        current = readFileSync(target.path, "utf8");
    }
    catch {
        current = "";
    }
    for (const edit of target.edits) {
        current = edit.all ? current.split(edit.before).join(edit.after) : current.replace(edit.before, edit.after);
    }
    return current;
}
function layerOf(value, layers) {
    for (const [fragment, layer] of Object.entries(layers))
        if (typeof layer === "string" && value.includes(fragment))
            return layer;
    return undefined;
}
function importedModules(source, extension) {
    const patterns = extension === ".py"
        ? [/^\s*import\s+([\w.]+)/gm, /^\s*from\s+([\w.]+)\s+import\s+/gm]
        : [/(?:import|export)\s+(?:[^"']+?\s+from\s+)?["']([^"']+)["']/g, /require\(\s*["']([^"']+)["']\s*\)/g];
    return patterns.flatMap((pattern) => [...source.matchAll(pattern)].map((match) => match[1] ?? "")).filter(Boolean);
}
function importLayer(module, order) {
    const segments = new Set(module.split(/[./\\]/));
    return order.find((layer) => segments.has(layer));
}
const layerDeps = {
    name: "layer-deps", targetKind: "file_change",
    applies: (_target, context) => context.architecture.enabled === true && stringArray(context.architecture.order).length > 0,
    check: (target, context) => {
        const value = file(target);
        const config = context.architecture;
        const layers = config.layers !== null && typeof config.layers === "object" && !Array.isArray(config.layers) ? config.layers : {};
        const order = stringArray(config.order);
        const ownLayer = layerOf(value.path, layers);
        const text = resultingText(value);
        if (!ownLayer || text === undefined || !order.includes(ownLayer))
            return [];
        const rank = new Map(order.map((layer, index) => [layer, index]));
        return importedModules(text, extname(value.path).toLowerCase()).flatMap((module) => {
            const dependency = importLayer(module, order);
            return dependency && dependency !== ownLayer && rank.get(dependency) < rank.get(ownLayer)
                ? [{ rule: "layer-deps", severity: "deny", message: `Layer violation: ${ownLayer} file ${value.path} must not depend on higher layer ${dependency} (import: ${module}). Move cross-layer orchestration to ${dependency}.`, locator: value.path }]
                : [];
        });
    },
};
const unresolvedWrite = {
    name: "write-destination", targetKind: "unresolved_write", applies: () => true,
    // +spec=Unresolved redirects are advisory. An explicit patch still needs a verifiable destination.
    // +link=component://devloop/CONCEPTS.md
    check: target => {
        if ("kind" in target && target.kind === "unresolved_write" && target.source === "patch") {
            return finding("write-destination", "Cannot locate the patch destination. Use a literal directory and a quoted heredoc.");
        }
        return [{
                rule: "write-destination", severity: "warn",
                message: "A shell redirect depends on runtime expansion. Devloop could not check its branch or checkout owner. Use a literal path to enable these checks.",
            }];
    },
};
export const RULES = [protectBranch, worktreeAdd, addAll, workspaceCwd, pipInstall, unresolvedWrite, branchMerged, requirementsEdit, layerDeps];
//# sourceMappingURL=index.js.map
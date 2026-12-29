import { basename, isAbsolute, join } from "node:path";
import { forEachChild, parse } from "unbash";
// +spec=Only use a dequoted word as a path when no shell expansion is required.
// +link=component://devloop/docs/harness-adapters.md
function isLiteral(word) {
    // unbash represents an unquoted tilde prefix as plain text.
    return !word.text.startsWith("~") && (word.parts ?? []).every(part => part.type === "Literal" || part.type === "SingleQuoted" || part.type === "AnsiCQuoted"
        || part.type === "DoubleQuoted" && part.parts.every(child => child.type === "Literal"));
}
function destination(cwd, path) {
    if (isAbsolute(path))
        return path;
    if (!cwd)
        return undefined;
    return cwd.path ? join(cwd.path, path) : path;
}
function changeDirectory(args, cwd) {
    let index = 0;
    while (/^-[LPe@]+$/.test(args[index]?.value ?? ""))
        index++;
    if (args[index]?.value === "--")
        index++;
    const dir = args[index];
    if (!dir || !isLiteral(dir) || dir.value === "-" || !dir.value || index + 1 !== args.length)
        return undefined;
    const path = destination(cwd, dir.value);
    return path ? { path, source: "command cd" } : undefined;
}
function redirectTarget({ operator, target }, cwd) {
    if (operator === "<" || operator === "<&")
        return;
    if (!target || !isLiteral(target))
        return { kind: "unresolved_write", source: "redirect" };
    if (operator === ">&" && /^(?:\d+-?|-)$/.test(target.value))
        return;
    if (target.value.startsWith("/dev/"))
        return;
    const path = destination(cwd, target.value);
    return path ? { kind: "file_change", mode: "write", path, followSymlink: true } : { kind: "unresolved_write", source: "redirect" };
}
// A substitution is visited separately. Keep its result as one opaque expansion
// so a nested shell never sees the substitution body (including heredocs) as argv.
function argumentPart(part) {
    switch (part.type) {
        case "Literal":
        case "SingleQuoted":
        case "AnsiCQuoted": return part.value;
        case "DoubleQuoted": return part.parts.map(argumentPart).join("");
        case "CommandExpansion":
        case "ProcessSubstitution":
        case "ArithmeticExpansion": return "$@";
        default: return part.text;
    }
}
function commandTarget(words, environment, cwd) {
    let argv = words.map(word => word.parts?.map(argumentPart).join("") ?? word.value);
    let workingDirectory = cwd ?? { source: "dynamic cd" };
    if (cwd?.path && !isAbsolute(cwd.path))
        workingDirectory = { source: cwd.source };
    let dashC;
    if (["git", "go", "make"].includes(basename(argv[0]))) {
        const index = argv.indexOf("-C");
        const dir = index >= 0 ? words[index + 1] : undefined;
        if (dir) {
            dashC = dir.value;
            const path = isLiteral(dir) ? destination(cwd, dir.value) : undefined;
            workingDirectory = { ...(path && isAbsolute(path) ? { path } : {}), source: "git -C" };
            if (basename(argv[0]) === "git")
                argv = [...argv.slice(0, index), ...argv.slice(index + 2)];
        }
    }
    let subcommand;
    let args = argv.slice(1);
    if (basename(argv[0]) === "git") {
        let index = 1;
        while (index < argv.length && argv[index].startsWith("-")) {
            if (["-c", "--git-dir", "--work-tree", "--namespace", "--config-env"].includes(argv[index]))
                index += 2;
            else
                index += 1;
        }
        subcommand = argv[index];
        args = argv.slice(index + 1);
    }
    return { kind: "command", argv, workingDirectory, environment, ...(subcommand ? { subcommand } : {}), args, ...(dashC ? { dashC } : {}) };
}
/** Unwrap common launchers without losing the quote information on their arguments. */
function commandWords(command) {
    if (!command.name)
        return [];
    const words = [command.name, ...command.args.filter(arg => arg.type === "Word")];
    let index = 0;
    while (index < words.length) {
        const name = basename(words[index].value);
        if (name === "env") {
            index++;
            while (index < words.length && /^(?:-|[A-Za-z_][A-Za-z0-9_]*=)/.test(words[index].value))
                index++;
        }
        else if (["command", "builtin", "exec"].includes(name))
            index++;
        else
            break;
    }
    return words.slice(index);
}
function hereInput(command, patch) {
    const doc = command.redirects.findLast(item => item.descriptor
        ? item.descriptor.type === "FileDescriptor" && item.descriptor.value === 0
        : item.operator.startsWith("<"));
    if (doc?.type !== "HereDoc")
        return;
    // The outer shell has already projected these substitutions. Keep their
    // results opaque when the receiving shell parses its stdin a second time.
    // A NUL cannot occur in a filesystem path, so expanded patch headers remain distinguishable from literal text.
    const text = doc.body.parts?.map(part => part.type === "Literal" ? part.value : patch ? "\0" : "$@").join("") ?? doc.body.text;
    return doc.operator === "<<-" ? text.replace(/^\t+/gm, "") : text;
}
// +spec=Project syntactic writes before dispatch, without executing shell code. Subshells,
// pipelines and command substitutions inherit the current directory but cannot change the caller's.
// +link=component://devloop/docs/harness-adapters.md
export function commandTargets(command, base) {
    const targets = [];
    function visit(node, cwd) {
        switch (node.type) {
            case "Script":
            case "CompoundList":
                for (const child of node.commands)
                    cwd = visit(child, cwd);
                return cwd;
            case "AndOr": {
                // An || fallback runs when the preceding command failed, including a failed cd.
                let before = cwd;
                for (const [index, child] of node.commands.entries()) {
                    const start = node.operators[index - 1] === "||" ? before : cwd;
                    before = start;
                    const next = visit(child, start);
                    if (node.operators[index - 1] !== "||" || next !== start)
                        cwd = next;
                }
                return cwd;
            }
            case "Statement": {
                const next = visit(node.command, cwd);
                return node.background ? cwd : next;
            }
            case "BraceGroup": return visit(node.body, cwd);
            case "Redirected":
                for (const redirect of node.redirects)
                    visit(redirect, cwd);
                return visit(node.command, cwd);
            case "Redirect": {
                if (node.target)
                    visit(node.target, cwd);
                const target = redirectTarget(node, cwd);
                if (target)
                    targets.push(target);
                return cwd;
            }
            case "Command": {
                forEachChild(node, child => visit(child, cwd));
                const words = commandWords(node);
                if (!words.length)
                    return cwd;
                if (words[0].value === "cd")
                    return changeDirectory(words.slice(1), cwd);
                const environment = node.prefix.filter(item => item.type === "Assignment").map(item => item.text);
                const target = commandTarget(words, environment, cwd);
                const executable = basename(target.argv[0]);
                const input = hereInput(node, executable === "apply_patch");
                if (["bash", "sh", "zsh"].includes(executable)) {
                    const option = target.args.findIndex(arg => /^-[^-]*c/.test(arg));
                    const script = option >= 0 ? target.args[option + 1] : undefined;
                    if (script) {
                        visit(parse(script), cwd);
                        return cwd;
                    }
                    if (input && (target.args.every(arg => arg.startsWith("-")) || target.args.includes("-s")))
                        visit(parse(input), cwd);
                }
                else if (executable === "apply_patch" && input) {
                    for (const file of patchFileChanges(input)) {
                        const path = file.path.includes("\0") ? undefined : destination(cwd, file.path);
                        targets.push(path ? { ...file, path } : { kind: "unresolved_write", source: "patch" });
                    }
                }
                targets.push(target);
                return cwd;
            }
            default:
                forEachChild(node, child => visit(child, cwd));
                return cwd;
        }
    }
    visit(parse(command), base);
    return targets;
}
export function patchFileChanges(value) {
    if (typeof value !== "string")
        return [];
    return value.split("\n").flatMap((line) => {
        for (const [prefix, mode] of [["*** Add File: ", "write"], ["*** Move to: ", "write"], ["*** Update File: ", "edit"], ["*** Delete File: ", "edit"]]) {
            if (line.startsWith(prefix))
                return [{ kind: "file_change", path: line.slice(prefix.length).trim(), mode }];
        }
        return [];
    });
}
//# sourceMappingURL=project.js.map
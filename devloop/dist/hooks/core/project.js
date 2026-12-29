import { basename, isAbsolute, resolve } from "node:path";
function hereDocument(command, index) {
    if (!command.startsWith("<<", index) || command[index - 1] === "<" || command[index + 2] === "<")
        return;
    const stripTabs = command[index + 2] === "-";
    let end = index + (stripTabs ? 3 : 2);
    while (command[end] === " " || command[end] === "\t")
        end++;
    const start = end;
    let delimiter = "";
    let quote = "";
    for (; end < command.length; end++) {
        const char = command[end];
        if (!quote && /[\s<>|;&()]/.test(char))
            break;
        if (char === quote) {
            quote = "";
        }
        else if (!quote && (char === "'" || char === '"')) {
            quote = char;
        }
        else if (char === "\\" && quote !== "'" && end + 1 < command.length) {
            const next = command[++end];
            if (quote && !'$"`\\'.includes(next))
                delimiter += "\\";
            delimiter += next;
        }
        else {
            delimiter += char;
        }
    }
    if (end === start || quote)
        return;
    const quoted = end - start !== delimiter.length;
    return { document: { delimiter, stripTabs, quoted, body: "" }, end };
}
function readBodies(command, start, documents) {
    for (const document of documents) {
        const lines = [];
        while (start < command.length) {
            const newline = command.indexOf("\n", start);
            const end = newline < 0 ? command.length : newline;
            const line = command.slice(start, end);
            const text = document.stripTabs ? line.replace(/^\t+/, "") : line;
            start = end + 1;
            if (text === document.delimiter)
                break;
            lines.push(text);
        }
        document.body = lines.join("\n");
    }
    return start;
}
// +spec=Bind heredocs to their command, consuming the bodies in declaration order after the whole line.
// +link=component://devloop/docs/harness-adapters.md
function splitShell(command) {
    const parts = [];
    const pending = [];
    let documents = [];
    let current = "";
    let quote = "";
    let escaped = false;
    function finishPart() {
        const text = current.trim();
        if (text || documents.length)
            parts.push({ text, documents });
        current = "";
        documents = [];
    }
    for (let index = 0; index < command.length; index += 1) {
        const char = command[index];
        if (escaped) {
            current += char;
            escaped = false;
            continue;
        }
        if (char === "\\" && quote !== "'") {
            current += char;
            escaped = true;
            continue;
        }
        if (quote) {
            current += char;
            if (char === quote)
                quote = "";
            continue;
        }
        if (char === "'" || char === '"') {
            quote = char;
            current += char;
            continue;
        }
        if (char === "(") {
            const end = matchingParen(command, index);
            if (end < 0) {
                current += command.slice(index);
                break;
            }
            current += command.slice(index, end + 1);
            index = end;
            continue;
        }
        const pair = command.slice(index, index + 2);
        if (char === "#" && (!current || /\s$/.test(current))) {
            const newline = command.indexOf("\n", index);
            if (newline < 0)
                break;
            index = newline - 1;
            continue;
        }
        if (pair === "<<") {
            const header = hereDocument(command, index);
            if (header) {
                documents.push(header.document);
                pending.push(header.document);
                current += " ";
                index = header.end - 1;
                continue;
            }
        }
        if (pair === "&&" || pair === "||") {
            finishPart();
            index++;
            continue;
        }
        if (char === ";" || char === "\n" || char === "|") {
            finishPart();
            if (char === "\n" && pending.length) {
                index = readBodies(command, index + 1, pending) - 1;
                pending.length = 0;
            }
            continue;
        }
        current += char;
    }
    finishPart();
    return parts;
}
function shellWords(command, outputs) {
    const words = [];
    let expands = false;
    let current = "";
    let quote = "";
    let escaped = false;
    let redirect = false;
    function finishWord() {
        if (!current)
            return;
        (redirect ? outputs : words).push({ value: current, expands });
        current = "";
        expands = false;
        redirect = false;
    }
    for (let i = 0; i < command.length; i++) {
        const char = command[i];
        if (escaped) {
            current += char;
            escaped = false;
            continue;
        }
        if (char === "\\" && quote !== "'") {
            escaped = true;
            continue;
        }
        // Record expansion before removing quotes; escaped and single-quoted metacharacters are literal.
        if (quote !== "'" && (char === "$" || char === "`" || !quote && ("*?[{".includes(char) || char === "~" && !current)))
            expands = true;
        if (quote) {
            if (char === quote)
                quote = "";
            else
                current += char;
            continue;
        }
        if (char === "'" || char === '"') {
            quote = char;
            continue;
        }
        if (char === ">") {
            if (/^\d+$/.test(current))
                current = "";
            finishWord();
            if (command[i + 1] === ">")
                i++;
            redirect = command[i + 1] !== "&";
            continue;
        }
        if (/\s/.test(char) || "(){}".includes(char)) {
            finishWord();
            continue;
        }
        current += char;
    }
    if (!quote)
        finishWord();
    return quote ? [] : words;
}
function commandTarget(words, base) {
    const environment = [];
    let offset = 0;
    while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[offset] ?? ""))
        environment.push(words[offset++]);
    let argv = words.slice(offset);
    if (argv.length === 0)
        return undefined;
    let workingDirectory = base;
    let dashC;
    if (["git", "go", "make"].includes(basename(argv[0]))) {
        const index = argv.indexOf("-C");
        if (index >= 0 && argv[index + 1]) {
            const configuredPath = argv[index + 1];
            dashC = configuredPath;
            const path = isAbsolute(configuredPath) ? configuredPath : base.path ? resolve(base.path, configuredPath) : undefined;
            workingDirectory = { ...(path ? { path } : {}), source: "git -C" };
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
export function commandTargets(command, base) {
    const targets = [];
    let current = base;
    for (const { text, documents } of splitShell(command)) {
        if (text.startsWith("(") && matchingParen(text, 0) === text.length - 1) {
            targets.push(...commandTargets(text.slice(1, -1), current));
            continue;
        }
        const projectNested = (nested) => targets.push(...commandTargets(nested, current));
        const commandLine = projectSubstitutions(text, "command", projectNested);
        const inputs = documents.map(doc => doc.quoted ? doc.body : projectSubstitutions(doc.body, "heredoc", projectNested));
        const outputs = [];
        const tokens = shellWords(commandLine, outputs);
        const words = tokens.map(word => word.value);
        const dependsOnCd = (path) => current.source === "dynamic cd" && !isAbsolute(path);
        for (const { value: path, expands } of outputs) {
            if (expands || dependsOnCd(path))
                targets.push({ kind: "unresolved_write" });
            else if (!path.startsWith("/dev/"))
                targets.push({ kind: "file_change", mode: "write", path: current.path ? resolve(current.path, path) : path });
        }
        if (words[0] === "cd" && words[1]) {
            const path = isAbsolute(words[1]) ? words[1] : current.path ? resolve(current.path, words[1]) : undefined;
            const dynamic = tokens[1].expands || words[1] === "-" || dependsOnCd(words[1]);
            current = { ...(path ? { path } : {}), source: dynamic ? "dynamic cd" : "command cd" };
            continue;
        }
        const target = commandTarget(unwrapLauncher(words), current);
        if (!target)
            continue;
        const executable = basename(target.argv[0]);
        const input = inputs.at(-1);
        if (["bash", "sh", "zsh"].includes(executable)) {
            const option = target.args.findIndex(arg => /^-[^-]*c/.test(arg));
            const script = option >= 0 ? target.args[option + 1] : undefined;
            if (script) {
                targets.push(...commandTargets(script, current));
                continue;
            }
            if (input && (target.args.every(arg => arg.startsWith("-")) || target.args.includes("-s"))) {
                targets.push(...commandTargets(input, current));
            }
        }
        else if (executable === "apply_patch" && input) {
            for (const file of patchFileChanges(input)) {
                targets.push(dependsOnCd(file.path) ? { kind: "unresolved_write" } : { ...file, path: current.path ? resolve(current.path, file.path) : file.path });
            }
        }
        targets.push(target);
    }
    return targets;
}
/** Unwrap the common launchers agents use around a shell command so policy sees the actual mutation. */
function unwrapLauncher(words) {
    const executable = basename(words[0] ?? "");
    if (executable === "env") {
        let index = 1;
        while (index < words.length && (words[index].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index])))
            index += 1;
        if (index < words.length)
            return unwrapLauncher(words.slice(index));
    }
    if (["command", "builtin", "exec"].includes(executable)) {
        let index = 1;
        while (index < words.length && words[index].startsWith("-"))
            index += 1;
        if (index < words.length)
            return unwrapLauncher(words.slice(index));
    }
    return words;
}
function matchingParen(source, start) {
    const pending = [];
    let quote = "";
    let escaped = false;
    let depth = 0;
    for (let index = start; index < source.length; index += 1) {
        const char = source[index];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (char === "\\" && quote !== "'") {
            escaped = true;
            continue;
        }
        if (quote) {
            if (char === quote)
                quote = "";
            continue;
        }
        if (char === "'" || char === '"') {
            quote = char;
            continue;
        }
        if (char === "<") {
            const header = hereDocument(source, index);
            if (header) {
                pending.push(header.document);
                index = header.end - 1;
            }
        }
        if (char === "\n" && pending.length) {
            index = readBodies(source, index + 1, pending) - 1;
            pending.length = 0;
        }
        if (char === "(")
            depth += 1;
        else if (char === ")" && --depth === 0)
            return index;
    }
    return -1;
}
function projectSubstitutions(source, mode, project) {
    let result = "";
    let start = 0;
    let quote = "";
    let escaped = false;
    for (let index = 0; index < source.length - 1; index += 1) {
        const char = source[index];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (char === "\\" && quote !== "'") {
            escaped = true;
            continue;
        }
        if (quote) {
            if (char === quote)
                quote = "";
            continue;
        }
        // Quotes in an expanding heredoc are data and cannot suppress shell expansion.
        if (mode === "command" && (char === "'" || char === '"')) {
            quote = char;
            continue;
        }
        const backtick = mode === "heredoc" && char === "`";
        if (!backtick && !(char === "$" && source[index + 1] === "("))
            continue;
        const end = backtick ? source.indexOf("`", index + 1) : matchingParen(source, index + 1);
        if (end < 0)
            continue;
        const nested = source.slice(index + (backtick ? 1 : 2), end);
        if (!backtick && nested.startsWith("(") && nested.endsWith(")")) {
            // Arithmetic expansions can themselves contain a command substitution.
            projectSubstitutions(nested, mode, project);
        }
        else {
            project(nested);
        }
        // A nested heredoc belongs to its consumer. Keep its text out of the outer
        // argv and avoid evaluating outer expansions again when stdin is a script.
        if (mode === "heredoc" || nested.includes("<<")) {
            result += source.slice(start, index) + "$";
            start = end + 1;
        }
        index = end;
    }
    return result + source.slice(start);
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
import { describe, expect, it } from "vitest";
import { projectTool } from "../adapters/tools.js";

describe("projectTool", () => {
  function shell(command: string) {
    return projectTool({ harness: "codex", toolName: "Bash", cwd: "/workspace", toolInput: { command } }).targets;
  }

  // @case Script text must not create checkout writes or trigger branch checks.
  it.each([
    ["node - <<'JS'", "rows.map(x => x.name).filter(x => x.length >= 1)", "JS"],
    ['python3 - <<"PY"', "if n > 0: print(n)", "PY"],
    ["cat <<\\END", "$(git push)\ncd other\napply_patch <<PATCH\n*** Add File: fake\nPATCH", "END"],
  ])("keeps the literal input of %s out of shell policy", (header, body, end) => {
    expect(shell([header, body, end, "git status"].join("\n"))).toMatchObject([
      { kind: "command", argv: header.split(" ").slice(0, -1) },
      { kind: "command", subcommand: "status" },
    ]);
  });

  it("preserves redirects, unquoted substitutions and the commands after multiple heredocs", () => {
    const command = [
      "cat <<A <<-'B' > config.yaml | cat", "a > b '$(git status)' $((n > 0))", "A",
      "\t$(git push)", "\tB", "echo done >> log",
    ].join("\n");
    const targets = shell(command);
    expect(targets.filter(t => t.kind === "file_change").map(t => t.path)).toEqual(["config.yaml", "log"]);
    expect(targets.filter(t => t.kind === "command").map(t => t.argv[0])).toEqual(["git", "cat", "cat", "echo"]);
  });

  // +case=Only active shell expansion makes a redirect destination unknown before dispatch.
  it.each(['"$DIR/log"', '${DIR}/log', '$(mktemp -d)/log', '"`pwd`/log"'])("marks %s as unresolved", operand => {
    expect(shell(`printf ok > ${operand}`).filter(target => target.kind !== "command")).toEqual([{ kind: "unresolved_write", source: "redirect" }]);
  });

  it.each(["'$DIR/log'", '\\$DIR/log', '"\\$DIR/log"'])("preserves literal %s", operand => {
    expect(shell(`printf ok > ${operand}`)[0]).toMatchObject({ kind: "file_change", path: "$DIR/log" });
  });

  it("propagates an expanding cd to relative redirects but not absolute ones", () => {
    const writes = shell('cd "$DIR" && (printf ok > log); printf ok > /tmp/log').filter(t => t.kind !== "command");
    expect(writes).toMatchObject([{ kind: "unresolved_write" }, { kind: "file_change", mode: "write", path: "/tmp/log" }]);
  });

  it.each(['"cost$.txt"', "'cost$.txt'", 'cost$.txt', 'cost\\$.txt'])("keeps the literal dollar in %s", operand => {
    expect(shell(`echo > ${operand}`)[0]).toMatchObject({ kind: "file_change", path: "cost$.txt" });
  });

  it("distinguishes output files from descriptors, comparisons and quoted data", () => {
    const writes = shell('[[ a > b ]]; echo "a > b" 2>&1 >&- >| log; echo done &>> trace; cat < input <> state');
    expect(writes.filter(t => t.kind !== "command")).toMatchObject(["log", "trace", "state"].map(path => ({
      kind: "file_change", mode: "write", path,
    })));
  });

  // +case=An option terminator is never the directory. Only an absolute cd restores a lost anchor.
  it("tracks cd operands through options, dynamic directories and nested shells", () => {
    const command = 'cd -P -- /repo && (cd -- sub && echo > local); echo > log; cd -- "$DIR"; cd sub; echo > relative; cd /known; echo > final';
    expect(shell(command).filter(t => t.kind !== "command")).toMatchObject([
      { kind: "file_change", mode: "write", path: "/repo/sub/local" },
      { kind: "file_change", mode: "write", path: "/repo/log" },
      { kind: "unresolved_write" },
      { kind: "file_change", mode: "write", path: "/known/final" },
    ]);
  });

  it("checks a failed cd fallback in the original directory", () => {
    const targets = shell('cd /repo; cd -- other || echo > failed');
    expect(targets[0]).toMatchObject({ kind: "file_change", path: "/repo/failed" });
  });

  it("isolates nested substitutions, pipelines and background commands", () => {
    const targets = shell('cd /repo; cd /other | cat; cd /else & echo "$(cd sub && git status)" > log');
    expect(targets).toContainEqual(expect.objectContaining({ subcommand: "status", workingDirectory: expect.objectContaining({ path: "/repo/sub" }) }));
    expect(targets.filter(t => t.kind !== "command")).toMatchObject([{ kind: "file_change", mode: "write", path: "/repo/log" }]);
  });

  it("projects patch and shell input at the directory of each command", () => {
    const command = [
      "cd /a && apply_patch <<-'PATCH'", "\t*** Begin Patch", "\t*** Update File: one.ts",
      "\t+items.map(x => x.id)", "\t*** Add File: two.ts", "\t*** End Patch", "\tPATCH",
      "cd /b && bash -s <<'SH'", "git add .", "echo value > out", "SH", "cd /c",
    ].join("\n");
    const targets = shell(command);
    expect(targets.filter(t => t.kind === "file_change").map(t => t.path)).toEqual(["/a/one.ts", "/a/two.ts", "/b/out"]);
    expect(targets).toContainEqual(expect.objectContaining({ subcommand: "add" }));
  });

  it("keeps nested heredoc delimiters and parentheses local to the substitution", () => {
    const command = ["echo $(node - <<'JS'", "// )", "rows.map(x => x.id)", "JS", ") > result"].join("\n");
    expect(shell(command)).toMatchObject([
      { kind: "command", argv: ["node", "-"] },
      { kind: "file_change", path: "result" },
      { kind: "command", argv: ["echo", "$@"] },
    ]);
  });

  it("projects a substitution once when it feeds a nested shell", () => {
    const targets = shell('bash -c "echo $(git status) > $(mktemp)"');
    expect(targets.filter(t => t.kind === "command").map(t => t.argv[0])).toEqual(["git", "mktemp", "echo"]);
    expect(targets).toContainEqual({ kind: "unresolved_write", source: "redirect" });
  });

  it("projects expansions once before passing a script to a shell", () => {
    const targets = shell("env sh <<END\necho $(git status) `git diff`\nEND");
    expect(targets.filter(t => t.kind === "command" && t.subcommand)).toMatchObject([
      { subcommand: "status" }, { subcommand: "diff" },
    ]);
  });

  it("distinguishes heredocs from comments, quoted text, here strings and arithmetic", () => {
    expect(shell("echo '<<END' # <<END\ncat <<<data\necho $((1 << 2))\ngit push").at(-1))
      .toMatchObject({ subcommand: "push" });
  });

  it("projects commands with scoped cd and git -C", () => {
    const change = projectTool({
      harness: "claude", toolName: "Bash", cwd: "/workspace",
      toolInput: { command: "cd a && git -C nested commit -m x; make test" },
    });
    expect(change.targets).toMatchObject([
      { kind: "command", subcommand: "commit", args: ["-m", "x"], workingDirectory: { path: "/workspace/a/nested" } },
      { kind: "command", argv: ["make", "test"], args: ["test"], workingDirectory: { path: "/workspace/a" } },
    ]);
  });

  it("projects every apply_patch target", () => {
    const change = projectTool({
      harness: "codex", toolName: "apply_patch", cwd: "/workspace",
      toolInput: { patch: "*** Begin Patch\n*** Add File: a.ts\n*** Update File: b.ts\n*** End Patch" },
    });
    expect(change.targets).toEqual([
      { kind: "file_change", path: "a.ts", mode: "write" },
      { kind: "file_change", path: "b.ts", mode: "edit" },
    ]);
  });

  it("projects native DSH bash and editor tools", () => {
    expect(projectTool({
      harness: "dsh", toolName: "bash", cwd: "/workspace", toolInput: { command: "git add ." },
    }).targets[0]).toMatchObject({ kind: "command", subcommand: "add" });
    expect(projectTool({
      harness: "dsh", toolName: "str_replace_editor", cwd: "/workspace",
      toolInput: { command: "str_replace", path: "/workspace/a.ts" },
    }).targets[0]).toMatchObject({ kind: "file_change", path: "/workspace/a.ts", mode: "edit" });
  });

  it("translates native edits into the same typed changes", () => {
    const before = "import old";
    const after = "import updated";
    const inputs = [
      { harness: "claude", toolName: "MultiEdit", toolInput: { file_path: "a.ts", edits: [{ old_string: before, new_string: after }] } },
      { harness: "dsh", toolName: "str_replace_editor", toolInput: { path: "a.ts", old_str: before, new_str: after } },
    ];
    for (const input of inputs) {
      expect(projectTool({ ...input, cwd: "/workspace" }).targets).toEqual([
        { kind: "file_change", path: "a.ts", mode: "edit", edits: [{ before, after, all: false }] },
      ]);
    }
  });

  it("unwraps shell launchers before applying command policy", () => {
    for (const command of ['bash -lc "git add -A"', "env FOO=1 git add --all", "command git add ."]) {
      const change = projectTool({ harness: "codex", toolName: "Bash", cwd: "/workspace", toolInput: { command } });
      expect(change.targets[0]).toMatchObject({ kind: "command", subcommand: "add" });
    }
  });

  it("preserves shell scope for subshells, substitutions, pipes, and generic -C", () => {
    const targets = projectTool({
      harness: "claude", toolName: "Bash", cwd: "/workspace",
      toolInput: { command: "(cd child && git push); git status | echo $(git commit -m x); go -C /repo test ./..." },
    }).targets;
    expect(targets).toMatchObject([
      { kind: "command", subcommand: "push", workingDirectory: { path: "/workspace/child" } },
      { kind: "command", subcommand: "status", workingDirectory: { path: "/workspace" } },
      { kind: "command", subcommand: "commit", workingDirectory: { path: "/workspace" } },
      { kind: "command", argv: ["echo", "$@"] },
      { kind: "command", argv: ["go", "-C", "/repo", "test", "./..."], workingDirectory: { path: "/repo" } },
    ]);
  });
});

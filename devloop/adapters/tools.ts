import { isAbsolute, resolve } from "node:path";
import {
  commandTargets, decisionMessage, evaluateChange, patchFileChanges,
  type Change, type CodingSession, type Decision, type FileChangeTarget, type ToolCall,
} from "../core.js";

export interface HarnessToolInput {
  readonly toolName: string;
  readonly toolInput: Record<string, unknown>;
  readonly cwd: string;
  readonly harness: string;
}

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit", "write", "edit", "str_replace_editor"]);

function fileContents(input: Record<string, unknown>): Pick<FileChangeTarget, "content" | "edits"> {
  if (typeof input.content === "string") return { content: input.content };
  if (typeof input.file_text === "string") return { content: input.file_text };
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  return {
    edits: edits.flatMap((edit: unknown) => {
      if (!edit || typeof edit !== "object") return [];
      const fields = edit as Record<string, unknown>;
      const before = fields.old_string ?? fields.old_str;
      const after = fields.new_string ?? fields.new_str;
      if (typeof before !== "string") return [];
      return [{ before, after: typeof after === "string" ? after : "", all: fields.replace_all === true }];
    }),
  };
}

/** Map each harness payload into the same policy Change. */
export function projectTool(input: HarnessToolInput): Change {
  const { toolName, toolInput, cwd } = input;
  if (toolName === "Bash" || toolName === "bash" || toolName === "shell" || toolName === "exec_command") {
    const command = typeof toolInput.command === "string" ? toolInput.command : typeof toolInput.cmd === "string" ? toolInput.cmd : "";
    const configured = typeof toolInput.workdir === "string" && toolInput.workdir.trim() ? toolInput.workdir : undefined;
    const path = configured ? (isAbsolute(configured) ? configured : resolve(cwd, configured)) : input.harness === "codex" && toolName === "Bash" ? undefined : cwd;
    return { targets: commandTargets(command, { ...(path ? { path } : {}), source: configured ? "tool workdir" : "hook cwd" }), cwd, tool: toolName, command };
  }
  if (toolName === "apply_patch" || input.harness === "opencode" && toolName === "patch") {
    const patch = toolInput.patchText ?? toolInput.patch ?? toolInput.input ?? toolInput.command;
    return { targets: patchFileChanges(patch), cwd, tool: toolName, command: "" };
  }
  if (FILE_TOOLS.has(toolName)) {
    if (toolName === "str_replace_editor" && toolInput.command === "view") return { targets: [], cwd, tool: toolName, command: "" };
    const path = typeof toolInput.file_path === "string" ? toolInput.file_path
      : typeof toolInput.notebook_path === "string" ? toolInput.notebook_path
      : typeof toolInput.path === "string" ? toolInput.path : "";
    const writing = toolName === "Write" || toolName === "write" || toolName === "str_replace_editor" && toolInput.command === "create";
    return { targets: path ? [{ kind: "file_change", path, mode: writing ? "write" : "edit", ...fileContents(toolInput) }] : [], cwd, tool: toolName, command: "" };
  }
  return { targets: [], cwd, tool: toolName, command: "" };
}

export function toolCall(session: CodingSession, toolName: string, raw: unknown, callId = ""): ToolCall {
  const toolInput = raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown> : { input: String(raw ?? "") };
  const change = projectTool({ harness: session.harness, cwd: session.cwd, toolName, toolInput });
  const paths = [toolInput.file_path, toolInput.notebook_path, toolInput.path]
    .filter((path): path is string => typeof path === "string" && !!path.trim());
  return { session, change, callId, paths };
}

/** Compatibility entrypoint for npm callers that submit raw tool inputs. */
export function evaluateTool(input: HarnessToolInput): Promise<Decision> {
  const sessionId = typeof input.toolInput.session_id === "string" ? input.toolInput.session_id : "";
  const writerPid = input.harness === "antigravity" ? 0 : input.harness === "opencode" ? process.pid : process.ppid;
  return evaluateChange(projectTool(input), { harness: input.harness, sessionId, writerPid });
}

export async function deniedReason(input: HarnessToolInput): Promise<string | undefined> {
  const result = await evaluateTool(input);
  return result.action === "deny" ? decisionMessage(result) : undefined;
}

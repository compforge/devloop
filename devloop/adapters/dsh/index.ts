import type { Context } from "@deepseek-ai/cordis";
import type { Agent, PreStepDecision } from "@deepseek-ai/dsh-agent";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import type { PostToolDecision, PreToolDecision } from "@deepseek-ai/dsh-tools";
import Schema from "@deepseek-ai/schemastery";
import { beginTool, BoardRuntime, decisionMessage, endSession, finishTool, initializeBoard } from "../../core.js";
import { toolCall } from "../tools.js";

// @why DSH Session v4 rejects the legacy generic plugin source at message admission.
declare module "@deepseek-ai/dsh-llm" {
  interface MessageSourceMap {
    devloop: { kind: "devloop" };
  }
}

export const name = "devloop";
// The adapter only registers listeners, but those listeners belong to the agent/tool
// runtimes. Declaring both owners keeps Cordis from activating this plugin while the
// DSH profile loader is still replacing their service fibers.
export const inject: readonly string[] = ["agents", "tools"];

export interface Config {
  /** Fallback cwd for tool executions that have no owning agent. */
  readonly cwd?: string;
}

/** DSH validates bundle configuration before mounting the plugin. */
export const Config: Schema<Config> = Schema.object({
  cwd: Schema.string(),
});

/**
 * Native Cordis adapter. Domain and policy behavior remains in the shared core.
 * @spec Board context preserves downstream step admission and request-series boundaries.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const sessionFor = (agent?: Agent) => ({
    cwd: agent?.session.header.cwd ?? config.cwd ?? process.cwd(),
    sessionId: agent ? String(agent.id) : "",
    harness: "dsh",
  });
  const boardFor = (agent: Agent): Promise<BoardRuntime | undefined> =>
    BoardRuntime.forSession(sessionFor(agent));
  const contextMessage = (content: string) => createUserMessage({
    content: [{ type: "text", text: content }],
    source: { kind: name },
  });

  ctx.on("agent/created", async ({ agent, source }) => {
    const board = (await initializeBoard(sessionFor(agent))).runtime ?? await boardFor(agent);
    if (!board) return;
    if (source === "compact") await board.afterCompact();
    const content = await board.deliverPrompt("session_start");
    if (content) agent.inject(contextMessage(content));
  });

  ctx.on("agent/pre-step", async ({ agent }, next): Promise<PreStepDecision> => {
    const downstream = await next();
    if (downstream.kind !== "enter") return downstream;
    const content = await (await boardFor(agent))?.deliverPrompt("user_prompt");
    // Goal rounds can start a fresh request series even when Board adds context.
    return content
      ? { ...downstream, messages: [...downstream.messages, contextMessage(content)] }
      : downstream;
  });

  ctx.on("tools/pre-execute", async (exec, next): Promise<PreToolDecision> => {
    const result = await beginTool(toolCall(sessionFor(exec.agent), exec.name, exec.arguments));
    if (result.action === "deny") return { kind: "deny", reason: decisionMessage(result) };
    if (result.action === "warn") ctx.logger("devloop").warn(decisionMessage(result));
    return next();
  });

  ctx.on("tools/post-execute", async (exec, result, next): Promise<PostToolDecision> => {
    const downstream = await next();
    finishTool(toolCall(sessionFor(exec.agent), exec.name, exec.arguments), result.isError ? "failed" : "succeeded");
    return downstream;
  });

  ctx.on("agent/disposed", async ({ agent }) => {
    await endSession(sessionFor(agent));
  });
}

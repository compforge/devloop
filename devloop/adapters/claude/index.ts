import type { ProcessHookAdapter } from "../hook-payload.js";

export const claudeProcessAdapter: ProcessHookAdapter = {
  harness: "claude",
  watchPaths: true,
};

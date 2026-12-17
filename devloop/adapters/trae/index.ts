import type { ProcessHookAdapter } from "../hook-payload.js";

/**
 * @spec TRAE uses native failure events even when installed through the Codex manifest.
 * @see {@link component://devloop/docs/harness-adapters.md#trae-cli}
 */
export const traeProcessAdapter: ProcessHookAdapter = { harness: "trae" };

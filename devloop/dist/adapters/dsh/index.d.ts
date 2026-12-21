import type { Context } from "@deepseek-ai/cordis";
import Schema from "@deepseek-ai/schemastery";
declare module "@deepseek-ai/dsh-llm" {
    interface MessageSourceMap {
        devloop: {
            kind: "devloop";
        };
    }
}
export declare const name = "devloop";
export declare const inject: readonly string[];
export interface Config {
    /** Fallback cwd for tool executions that have no owning agent. */
    readonly cwd?: string;
}
/** DSH validates bundle configuration before mounting the plugin. */
export declare const Config: Schema<Config>;
/**
 * Native Cordis adapter. Domain and policy behavior remains in the shared core.
 * @spec Board context preserves downstream step admission and request-series boundaries.
 */
export declare function apply(ctx: Context, config?: Config): void;
//# sourceMappingURL=index.d.ts.map
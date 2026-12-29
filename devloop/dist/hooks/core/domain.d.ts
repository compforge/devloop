export type Severity = "warn" | "deny";
export type TargetKind = Target["kind"] | "change";
export interface WorkingDirectory {
    readonly path?: string;
    readonly source: string;
}
export interface CommandTarget {
    readonly kind: "command";
    readonly argv: readonly string[];
    readonly workingDirectory: WorkingDirectory;
    readonly environment: readonly string[];
    readonly subcommand?: string;
    readonly args: readonly string[];
    readonly dashC?: string;
}
export interface FileChangeTarget {
    readonly kind: "file_change";
    readonly path: string;
    readonly mode: "write" | "edit";
    readonly followSymlink?: boolean;
    readonly content?: string;
    readonly edits?: readonly {
        readonly before: string;
        readonly after: string;
        readonly all: boolean;
    }[];
}
export type Target = CommandTarget | FileChangeTarget | {
    readonly kind: "unresolved_write";
    readonly source: "redirect" | "patch";
};
export interface Change {
    readonly targets: readonly Target[];
    readonly cwd: string;
    readonly tool: string;
    readonly command: string;
}
export interface Finding {
    readonly rule: string;
    readonly severity: Severity;
    readonly message: string;
    readonly locator?: string;
}
export interface Decision {
    readonly action: "allow" | "warn" | "deny";
    readonly findings: readonly Finding[];
}
export declare function decision(findings: readonly Finding[]): Decision;
export declare function decisionMessage(value: Decision): string;
//# sourceMappingURL=domain.d.ts.map
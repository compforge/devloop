import { type ComponentBinding, type InspectReport, type Tool, type Depot } from "@compforge/repokit";
/** Repository directory used as the granularity for engineering operations. */
export declare class Component {
    readonly name: string;
    readonly tools: readonly Tool[];
    readonly depot?: Depot | undefined;
    readonly toolEvidence: Readonly<Record<string, readonly string[]>>;
    readonly path: string;
    readonly id: string;
    readonly language: string | undefined;
    private constructor();
    static at(pathValue: string, gitRoot: string): Component;
    static fromInfo(root: string, info: ComponentBinding): Component;
}
export declare function findGitRoot(path: string): string | undefined;
export declare function locateWrite(cwd: string, file: {
    path: string;
    followSymlink?: boolean;
}): {
    root: string | undefined;
    path: string;
};
export declare function isGitRepository(path: string): boolean;
/** One operation's catalog; file ownership is a projection of discovered roots. */
export declare class ComponentCatalog {
    readonly root: string;
    private readonly report;
    readonly components: readonly Component[];
    constructor(root: string, report: InspectReport);
    owner(target: string): Component | undefined;
    default(): Component;
}
export declare function inspectCatalog(root: string): Promise<ComponentCatalog>;
export declare function defaultComponent(root: string): Promise<Component>;
export declare function findRepoCodeDirectory(root: string): Promise<string>;
export declare function owningComponent(target: string, catalog: ComponentCatalog): Component | undefined;
export declare function enclosingComponent(target: string, catalog: ComponentCatalog): Component;
export declare function discoverComponents(root: string): Promise<readonly Component[]>;
export declare function findAgentsDocument(repo: string, component?: string): string | undefined;
/** Repository identity independent of the caller's current directory. */
export interface Repo {
    readonly name: string;
    readonly root: string;
    readonly components: readonly Component[];
}
export declare function resolveRepo(path: string): Promise<Repo | undefined>;
export declare function containsPath(repo: Repo, path: string): boolean;
//# sourceMappingURL=repo-layout.d.ts.map
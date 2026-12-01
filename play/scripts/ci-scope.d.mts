export type CiScopeFile = { status: string; path: string; previous?: string };
export type CiScope = { play: boolean; back: boolean; tests: "full" | "changed" | "none" };
export const FULL_SUITE_SHARDS: number;
export const TOUCHED_TESTS_SHARDS: number;
export function computeScope(files: CiScopeFile[]): CiScope;

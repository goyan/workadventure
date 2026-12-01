throw new Error("essai");
import { appendFileSync } from "node:fs";
import { argv, env, stdin } from "node:process";
import { pathToFileURL } from "node:url";

// Decides which `pr-checks` jobs a pull request needs, from the files it changes.
// Usage: git diff --name-status … | node play/scripts/ci-scope.mjs      (or the GitHub files API as "status<TAB>path")
// Prints, and appends to $GITHUB_OUTPUT: `play` (types, lint and tests of the front), `back` (types, lint and tests of
// the back and the shared contracts), `tests` (`full`, `changed` or `none`) and `shards` (the matrix of the test job:
// parallel slices of `vitest --shard`: FULL_SUITE_SHARDS for the whole suite, TOUCHED_TESTS_SHARDS for the touched tests).
//
// The rule is "skip only what is known to be unrelated": a path that is not listed below runs everything. A listed
// path never hides a dependency: the front imports `libs/` and `messages/` (never `back/` or `map-storage/`), the
// back imports `libs/messages` and `libs/shared-utils` (never `play/`).

// Measured on ubuntu-latest (2026-12-01, 834 files, jobs from start to end, ~40 s of which are the setup of the job):
// 4 slices ~2m10, 6 slices 65 to 89 s, 8 slices 64 to 104 s (the slices are balanced by file, not by duration: more of
// them stop paying). The touched tests of a change to a central module (a hundred and more files, the slowest to
// import) take ~1m30 in two slices.
export const FULL_SUITE_SHARDS = 6;
export const TOUCHED_TESTS_SHARDS = 2;

const DOCS = /^(docs\/|[^/]+\.md$|.*\.md$)/;
const UNRELATED_TO_PLAY = [DOCS, /^back\//, /^map-storage\//];
const UNRELATED_TO_BACK = [DOCS, /^play\//, /^map-storage\//];

// Source modules whose importers `vitest --changed` can find through the module graph. Everything else (data read by
// a test, configuration, setup files, translations, generated or shared files) makes the whole suite run.
const GRAPH_SOURCE = /^(play\/(src|tests)|libs\/[^/]+\/src)\/.+\.(ts|svelte|js|mjs)$/;
const GRAPH_EXCEPTIONS = [/^play\/tests\/setup\//, /^play\/src\/i18n\//, /^libs\/messages\//];

const matches = (patterns, path) => patterns.some((pattern) => pattern.test(path));

/**
 * @param {{status: string, path: string, previous?: string}[]} files
 * @returns {{play: boolean, back: boolean, tests: "full" | "changed" | "none"}}
 */
export function computeScope(files) {
    const paths = files.flatMap((file) => (file.previous ? [file.path, file.previous] : [file.path]));
    const play = paths.some((path) => !matches(UNRELATED_TO_PLAY, path));
    const back = paths.some((path) => !matches(UNRELATED_TO_BACK, path));
    if (!play) {
        return { play, back, tests: "none" };
    }

    // A file moved from or to an unrelated place (src -> back, src -> docs) still touches the front.
    const relevant = files.filter((file) =>
        [file.path, file.previous].some((path) => path !== undefined && !matches(UNRELATED_TO_PLAY, path)),
    );
    // A deleted or renamed module breaks its importers, which the graph of the new tree cannot see.
    const structural = relevant.some((file) => file.status === "removed" || file.status === "renamed");
    const onlyGraphSources = relevant.every(
        (file) => matches([GRAPH_SOURCE], file.path) && !matches(GRAPH_EXCEPTIONS, file.path),
    );
    return { play, back, tests: structural || !onlyGraphSources ? "full" : "changed" };
}

async function main() {
    if (env.GITHUB_EVENT_NAME !== undefined && env.GITHUB_EVENT_NAME !== "pull_request") {
        return { play: true, back: true, tests: "full" };
    }
    let input = "";
    for await (const chunk of stdin) {
        input += chunk;
    }
    const files = input
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => {
            const [status, path, previous] = line.split("\t");
            return { status, path, previous: previous || undefined };
        });
    // No file listed (an API failure, for example): run everything rather than nothing.
    return files.length === 0 ? { play: true, back: true, tests: "full" } : computeScope(files);
}

if (argv[1] !== undefined && import.meta.url === pathToFileURL(argv[1]).href) {
    const scope = await main();
    const shardCount = scope.tests === "full" ? FULL_SUITE_SHARDS : TOUCHED_TESTS_SHARDS;
    const shards = Array.from({ length: shardCount }, (_, index) => index + 1);
    const lines = Object.entries({ ...scope, shards: JSON.stringify(shards), shard_count: shards.length }).map(
        ([key, value]) => `${key}=${value}`,
    );
    console.log(lines.join("\n"));
    if (env.GITHUB_OUTPUT) {
        appendFileSync(env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
    }
}

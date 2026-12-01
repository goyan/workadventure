import { describe, expect, it } from "vitest";
import { computeScope } from "../../scripts/ci-scope.mjs";
import type { CiScope, CiScopeFile } from "../../scripts/ci-scope.mjs";

function scope(...files: CiScopeFile[]): CiScope {
    return computeScope(files);
}

function modified(path: string): CiScopeFile {
    return { status: "modified", path };
}

describe("ci-scope", () => {
    it("runs only the touched tests for a front source and its test", () => {
        expect(
            scope(
                modified("play/src/front/Phaser/Game/Floors/FloorRailingsView.ts"),
                modified("play/tests/front/Phaser/Game/Floors/FloorRailingsView.test.ts"),
            ),
        ).toEqual({ play: true, back: false, tests: "changed" });
    });

    it("skips the front for a back-only pull request", () => {
        expect(scope(modified("back/src/Model/GameRoom.ts"))).toEqual({ play: false, back: true, tests: "none" });
    });

    it("skips the back when only play changes", () => {
        // The back never imports play: nothing of play can break the back jobs.
        expect(scope(modified("play/src/front/Components/Foo.svelte"))).toMatchObject({ play: true, back: false });
    });

    it("skips everything but the notes for documentation only", () => {
        expect(scope(modified("docs/guide.md"), modified("README.md"))).toEqual({
            play: false,
            back: false,
            tests: "none",
        });
    });

    it.each([
        ["a Vitest configuration", "play/vite.config.ts"],
        ["a test setup file", "play/tests/setup/vitest.setup.ts"],
        ["the front dependencies", "play/package.json"],
        ["the lockfile", "package-lock.json"],
        ["a translation", "play/src/i18n/fr-FR/index.ts"],
        ["a protocol message", "messages/protos/messages.proto"],
        ["a shared message type", "libs/messages/src/index.ts"],
        ["a data file a test may read", "play/tests/front/fixtures/map.json"],
        ["the workflow itself", ".github/workflows/pr-checks.yml"],
        ["a stylesheet", "play/src/front/style/index.scss"],
        ["an unknown top-level file", "tsconfig.base.json"],
    ])("runs the whole suite for %s", (_label, path) => {
        expect(scope(modified("play/src/front/Foo.ts"), modified(path))).toMatchObject({ play: true, tests: "full" });
    });

    it("keeps the graph for a library source", () => {
        expect(scope(modified("libs/map-editor/src/Terrain/Water.ts"))).toEqual({
            play: true,
            back: true,
            tests: "changed",
        });
    });

    it("runs the whole suite when a front module is moved to the back or to the docs", () => {
        expect(scope({ status: "renamed", path: "back/src/Old.ts", previous: "play/src/front/Old.ts" }).tests).toBe(
            "full",
        );
        expect(scope({ status: "renamed", path: "docs/old.md", previous: "play/src/front/Old.ts" })).toMatchObject({
            play: true,
            tests: "full",
        });
    });

    it("runs the whole suite when a module is removed or renamed", () => {
        expect(scope({ status: "removed", path: "play/src/front/Old.ts" }).tests).toBe("full");
        expect(
            scope({ status: "renamed", path: "play/src/front/New.ts", previous: "play/src/front/Old.ts" }).tests,
        ).toBe("full");
    });
});

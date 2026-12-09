// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { get, writable } from "svelte/store";
import type { GameScene } from "../../../../src/front/Phaser/Game/GameScene";

vi.mock("../../../../src/front/Stores/GameSceneStore", () => ({
    gameSceneStore: writable<GameScene | undefined>(undefined),
}));

// Every text is its own path ("LL.menu.settings.graphicsQuality.frameRate.unlimited"): the test reads no translation.
vi.mock("../../../../src/i18n/i18n-svelte", async () => {
    const { readable } = await import("svelte/store");
    const labels = (path: string): unknown =>
        new Proxy(() => path, {
            get: (_target, key) => (typeof key === "string" ? labels(`${path}.${key}`) : undefined),
        });
    return { LL: readable(labels("LL")) };
});

import GraphicsQualitySettings from "../../../../src/front/Components/Menu/GraphicsQualitySettings.svelte";
import { frameRateLimitStore, slowWhenUnfocusedStore } from "../../../../src/front/Stores/GraphicsSettingsStore";

describe("GraphicsQualitySettings", () => {
    afterEach(() => {
        frameRateLimitStore.set("60");
        slowWhenUnfocusedStore.set(false);
    });

    it("offers 30, 60 and no limit of frames a second, 60 chosen, and applies a choice at once", async () => {
        const target = document.createElement("div");
        const component = mount(GraphicsQualitySettings, { target });
        const button = (limit: string): HTMLButtonElement | null =>
            target.querySelector(`[data-testid="frame-rate-${limit}"]`);
        expect(button("30")).not.toBeNull();
        expect(button("unlimited")).not.toBeNull();
        expect(button("60")?.getAttribute("aria-pressed")).toBe("true");
        button("unlimited")?.click();
        flushSync();
        expect(get(frameRateLimitStore)).toBe("unlimited");
        expect(button("unlimited")?.getAttribute("aria-pressed")).toBe("true");
        expect(button("60")?.getAttribute("aria-pressed")).toBe("false");
        await unmount(component);
    });

    it("offers to turn on slowing down without the focus, off at first, applied at once", async () => {
        // In the page: a checkbox out of the document does not change on a click.
        const target = document.body.appendChild(document.createElement("div"));
        const component = mount(GraphicsQualitySettings, { target });
        const box = target.querySelector<HTMLInputElement>("#slow-when-unfocused");
        expect(box).not.toBeNull();
        expect(box?.checked).toBe(false);
        box?.click();
        flushSync();
        expect(get(slowWhenUnfocusedStore)).toBe(true);
        await unmount(component);
        target.remove();
    });
});

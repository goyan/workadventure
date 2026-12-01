// @vitest-environment jsdom
import { CatastropheKind } from "@workadventure/messages";
import type { CatastropheMessage } from "@workadventure/messages";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SleighView } from "../../../../../src/front/Phaser/Game/Catastrophe/SleighView";
import type { SleighViewOptions } from "../../../../../src/front/Phaser/Game/Catastrophe/SleighView";

interface FakeImage {
    visible: boolean;
    x: number;
    y: number;
    flipX: boolean;
    frame: unknown;
}

/** An image that takes any call and keeps where it is, whether it is shown and which way it faces. */
function fakeImage(): FakeImage {
    const state: FakeImage = { visible: true, x: 0, y: 0, flipX: false, frame: 0 };
    const proxy: unknown = new Proxy(state, {
        get: (target, name: string) => {
            if (name === "setVisible") return (visible: boolean) => ((target.visible = visible), proxy);
            if (name === "setPosition") return (x: number, y: number) => ((target.x = x), (target.y = y), proxy);
            if (name === "setFlipX") return (flip: boolean) => ((target.flipX = flip), proxy);
            if (name === "setFrame") return (frame: unknown) => ((target.frame = frame), proxy);
            if (name in target) return target[name as keyof FakeImage];
            return () => proxy;
        },
    });
    return proxy as FakeImage;
}

function createView(options: Partial<SleighViewOptions> = {}) {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const images: FakeImage[] = [];
    const played: { volume: number; pan: number }[] = [];
    let volume = 0;
    let pan = 0;
    let playing = false;
    const sound = {
        get isPlaying() {
            return playing;
        },
        setVolume: (value: number) => (volume = value),
        setPan: (value: number) => (pan = value),
        play: () => {
            playing = true;
            played.push({ volume, pan });
        },
        stop: () => (playing = false),
        destroy: () => (playing = false),
    };
    const scene = {
        markDirty: vi.fn(),
        add: {
            image: () => {
                const image = fakeImage();
                images.push(image);
                return image;
            },
        },
        textures: { exists: () => true },
        sound: {
            locked: false,
            context: {
                sampleRate: 8000,
                createBuffer: () => ({ getChannelData: () => new Float32Array(12_800) }),
            },
            add: () => sound,
        },
        cache: { audio: { exists: () => false, add: vi.fn() } },
    };
    const secondsLeft: (number | undefined)[] = [];
    const view = new SleighView(scene as never, {
        listener: () => ({ x: 1600, y: 400 }),
        bellsVolume: () => 0.5,
        shown: () => true,
        reducedMotion: () => false,
        tellSecondsLeft: (seconds) => secondsLeft.push(seconds),
        ...options,
    });
    return { view, images, played, secondsLeft, sound: () => ({ volume, pan, playing }) };
}

/** The server tells its sleigh, flying west over y = 400, 20 s across, `impactInMs` left. */
function told(impactInMs: number): CatastropheMessage {
    return {
        id: 7,
        kind: CatastropheKind.CATASTROPHE_SLEIGH,
        x: 3520,
        y: 400,
        impactInMs,
        radiusTiles: 0,
        wholeMap: true,
        sleigh: { startedAt: 0, durationMs: 20_000, fromX: 3520, fromY: 400, toX: -320, toY: 400, seed: 9 },
    };
}

afterEach(() => {
    vi.useRealTimers();
});

describe("SleighView", () => {
    it("draws the team high over its shadow, facing the way it flies, and rings its bells overhead", () => {
        const { view, images, played, secondsLeft, sound } = createView();
        // Half way: right over the avatar.
        view.report(told(10_000));
        view.update(0);
        const [team, shadow] = images;
        expect(shadow.x).toBe(1600);
        expect(shadow.y).toBe(400);
        expect(team.x).toBe(1600);
        expect(team.y).toBeLessThan(300);
        // Flying west: the drawing, made facing east, is turned round.
        expect(team.flipX).toBe(true);
        expect(team.visible && shadow.visible).toBe(true);
        // Played once, then as loud as the weather volume lets it overhead, in the middle.
        expect(played).toHaveLength(1);
        expect(sound().volume).toBeCloseTo(0.5);
        expect(sound().pan).toBe(0);
        expect(secondsLeft).toEqual([10]);
    });

    it("leaves a trail of a bounded number of sparkles", () => {
        const { view, images } = createView();
        view.report(told(15_000));
        for (let time = 0; time < 5000; time += 16) view.update(time);
        // The team, its shadow, and sparkles that are used again once they faded.
        expect(images.length).toBeLessThanOrEqual(2 + 40);
        expect(images.length).toBeGreaterThan(10);
    });

    it("draws nothing where it is not shown (Basique, the map editor, its switch), its bells still heard", () => {
        const { view, images, sound } = createView({ shown: () => false });
        view.report(told(10_000));
        view.update(0);
        expect(images).toHaveLength(0);
        expect(sound().playing).toBe(true);
    });

    it("is silent when the sounds are cut, and hides once it left", () => {
        const { view, images, sound, secondsLeft } = createView({ bellsVolume: () => 0 });
        view.report(told(10_000));
        view.update(0);
        expect(sound().playing).toBe(false);
        view.report(told(0));
        view.update(16);
        expect(images.every((image) => !image.visible)).toBe(true);
        expect(secondsLeft.at(-1)).toBeUndefined();
        view.destroy();
    });
});

import { describe, expect, it, vi } from "vitest";
import { SleighBells } from "../../../../../src/front/Phaser/Game/Catastrophe/SleighBells";

interface FakeSound {
    key: string;
    playing: boolean;
    volume: number;
    pan: number;
    seeks: number[];
    duration: number;
}

/** A Web Audio manager of Phaser that keeps what is played, how loud, where, and from when. */
function fakeManager() {
    const sounds: FakeSound[] = [];
    const cache = new Map<string, unknown>();
    const manager = {
        locked: false,
        context: {
            sampleRate: 8000,
            createBuffer: () => ({ getChannelData: () => new Float32Array(12_800) }),
            decodeAudioData: vi.fn(() => Promise.resolve({ duration: 21.5 })),
        },
        add: (key: string) => {
            const state: FakeSound = { key, playing: false, volume: 0, pan: 0, seeks: [], duration: 21.5 };
            sounds.push(state);
            return {
                get isPlaying() {
                    return state.playing;
                },
                get duration() {
                    return state.duration;
                },
                play: (config?: { seek?: number }) => {
                    state.playing = true;
                    state.seeks.push(config?.seek ?? 0);
                },
                stop: () => (state.playing = false),
                setVolume: (value: number) => (state.volume = value),
                setPan: (value: number) => (state.pan = value),
                destroy: () => (state.playing = false),
            };
        },
    };
    const audioCache = {
        exists: (key: string) => cache.has(key),
        add: (key: string, value: unknown) => cache.set(key, value),
    };
    return { manager, audioCache, sounds };
}

describe("SleighBells", () => {
    it("makes its bells while no recording is configured, and stops them once the sleigh left", () => {
        const { manager, audioCache, sounds } = fakeManager();
        const bells = new SleighBells(manager as never, audioCache as never);
        bells.update(0.4, -0.3, { id: 1, elapsedMs: 0 });
        expect(sounds).toHaveLength(1);
        expect(sounds[0]).toMatchObject({ key: "sleigh-bells", playing: true, volume: 0.4, pan: -0.3 });
        bells.update(0, 0);
        expect(sounds[0].playing).toBe(false);
    });

    it("plays the recording once read, from where the passage is, once a passage, silent when far", async () => {
        const { manager, audioCache, sounds } = fakeManager();
        const fetchAudio = vi.fn(() => Promise.resolve(new ArrayBuffer(8)));
        const bells = new SleighBells(
            manager as never,
            audioCache as never,
            "https://sounds.test/sleigh.mp3",
            fetchAudio,
        );
        // While it is read, the made bells.
        bells.update(0.5, 0, { id: 1, elapsedMs: 1000 });
        expect(sounds[0].key).toBe("sleigh-bells");
        await vi.waitFor(() => expect(audioCache.exists("sleigh-recording")).toBe(true));
        bells.update(0.5, 0.2, { id: 1, elapsedMs: 3000 });
        expect(sounds[0].playing).toBe(false);
        const recording = sounds[1];
        expect(recording).toMatchObject({ key: "sleigh-recording", playing: true, volume: 0.5, pan: 0.2 });
        expect(recording.seeks).toEqual([3]);
        // Far from the avatar: silent, still going, heard again as it comes closer.
        bells.update(0, 0, { id: 1, elapsedMs: 4000 });
        expect(recording).toMatchObject({ playing: true, volume: 0 });
        bells.update(0.3, 0, { id: 1, elapsedMs: 5000 });
        expect(recording.seeks).toEqual([3]);
        // The next passage starts it again, from its beginning.
        bells.update(0, 0);
        bells.update(0.3, 0, { id: 2, elapsedMs: 0 });
        expect(recording.seeks).toEqual([3, 0]);
        expect(fetchAudio).toHaveBeenCalledTimes(1);
    });

    it("keeps its made bells when the recording cannot be read", async () => {
        const { manager, audioCache, sounds } = fakeManager();
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const bells = new SleighBells(manager as never, audioCache as never, "https://sounds.test/missing.mp3", () =>
            Promise.reject(new Error("HTTP 404")),
        );
        bells.update(0.5, 0, { id: 1, elapsedMs: 0 });
        await vi.waitFor(() => expect(warn).toHaveBeenCalled());
        bells.update(0.5, 0, { id: 1, elapsedMs: 100 });
        expect(sounds.map((sound) => sound.key)).toEqual(["sleigh-bells"]);
        expect(sounds[0].playing).toBe(true);
        warn.mockRestore();
    });

    it("is silent, without an error, without Web Audio", () => {
        const bells = new SleighBells({ locked: false, add: vi.fn() } as never, { exists: () => false } as never);
        expect(() => bells.update(0.5, 0, { id: 1, elapsedMs: 0 })).not.toThrow();
    });
});

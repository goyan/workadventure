// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import { WeatherType } from "@workadventure/map-editor";
import { weatherVolumeStore } from "../../../../../src/front/Stores/SoundEffectsStore";

const { blockedAudio } = vi.hoisted(() => ({ blockedAudio: vi.fn(() => false) }));
vi.mock("../../../../../src/front/Connection/LocalUserStore", () => ({
    localUserStore: { getBlockAudio: blockedAudio },
}));
const { WeatherSounds } = await import("../../../../../src/front/Phaser/Game/Weather/WeatherSounds");
const { lastStrike } = await import("../../../../../src/front/Phaser/Game/Weather/WeatherFrame");

afterEach(() => {
    vi.unstubAllGlobals();
    weatherVolumeStore.set(1);
    blockedAudio.mockReturnValue(false);
});

function fixture(): {
    sounds: InstanceType<typeof WeatherSounds>;
    audio: ReturnType<typeof mockDeep<Phaser.Sound.BaseSoundManager>>;
    rain: ReturnType<typeof mockDeep<HTMLAudioElement>>;
    thunder: ReturnType<typeof mockDeep<Phaser.Sound.WebAudioSound>>;
} {
    const audio = mockDeep<Phaser.Sound.BaseSoundManager>();
    Object.defineProperty(audio, "locked", { value: false, writable: true });
    const rain = mockDeep<HTMLAudioElement>();
    Object.defineProperty(rain, "paused", { value: true });
    rain.play.mockResolvedValue(undefined);
    vi.stubGlobal(
        "Audio",
        vi.fn(function (url: string): HTMLAudioElement {
            rain.src = url;
            return rain;
        }),
    );
    const thunder = mockDeep<Phaser.Sound.WebAudioSound>();
    audio.add.mockReturnValue(thunder);
    return { sounds: new WeatherSounds(audio), audio, rain, thunder };
}

describe("weather audio", () => {
    it("uses the night recording only during clear nights and switches back to sunny by day", () => {
        const { sounds, rain } = fixture();
        sounds.update(WeatherType.Clear, undefined, false, true);
        expect(rain.src).toContain("/night.mp3");
        sounds.update(WeatherType.Rain, undefined, false, true);
        expect(rain.src).toContain("/night_rain.mp3");
        sounds.update(WeatherType.Clear, undefined, false, false);
        expect(rain.src).toContain("/sunny.mp3");
        expect(rain.removeAttribute.mock.calls).toHaveLength(2);
        sounds.destroy();
    });
    it("gives the fog the fine-weather ambience, the night one after dark", () => {
        const { sounds, rain } = fixture();
        sounds.update(WeatherType.Fog, undefined, false, false);
        expect(rain.src).toContain("/sunny.mp3");
        sounds.update(WeatherType.Fog, undefined, false, true);
        expect(rain.src).toContain("/night.mp3");
        sounds.destroy();
    });
    it("updates the personal volume live and silences ambience for editing and mute", () => {
        const { sounds, rain } = fixture();
        sounds.update(WeatherType.Rain, undefined, false);
        expect(rain.play.mock.calls).toHaveLength(1);
        weatherVolumeStore.set(0.5);
        sounds.update(WeatherType.Rain, undefined, false);
        expect(rain.volume).toBe(0.07);
        sounds.update(WeatherType.Rain, undefined, true);
        weatherVolumeStore.set(0);
        sounds.update(WeatherType.Rain, undefined, false);
        expect(rain.pause.mock.calls).toHaveLength(2);
        weatherVolumeStore.set(1);
        blockedAudio.mockReturnValue(true);
        sounds.update(WeatherType.Rain, undefined, false);
        expect(rain.pause.mock.calls).toHaveLength(3);
        sounds.destroy();
        expect(rain.removeAttribute.mock.calls).toHaveLength(1);
    });

    it("loops sunny by default, switches snow and rain without stacking ambience, and reuses rain during storms", () => {
        const { sounds, audio, rain } = fixture();
        sounds.update(WeatherType.Clear, undefined, false);
        expect(rain.src).toContain("/sunny.mp3");
        // A rain that falls mostly as snow has the hush of the snow, as quiet whatever its rate.
        sounds.update(WeatherType.Rain, undefined, false, false, 1, 1);
        expect(rain.src).toContain("/snow.mp3");
        const hush = rain.volume;
        sounds.update(WeatherType.Rain, undefined, false, false, 0.2, 0.8);
        expect(rain.volume).toBe(hush);
        sounds.update(WeatherType.Rain, undefined, false);
        expect(rain.src).toContain("/rain.mp3");
        const loud = rain.volume;
        // A sleet still sounds like rain, quieter by its share of snow.
        sounds.update(WeatherType.Rain, undefined, false, false, undefined, 0.4);
        expect(rain.src).toContain("/rain.mp3");
        expect(rain.volume).toBeLessThan(loud);
        expect(rain.removeAttribute.mock.calls).toHaveLength(2);
        const count = audio.add.mock.calls.length;
        sounds.update(WeatherType.Storm, undefined, false);
        expect(audio.add.mock.calls).toHaveLength(count);
        sounds.destroy();
    });

    it("plays thunder once per shared strike and stops it immediately when leaving the storm", () => {
        const { sounds, rain, thunder } = fixture();
        // Thunder comes 1.8 s after the shared strike.
        const strike = lastStrike(100_000).at;
        sounds.update(WeatherType.Storm, new Date(strike + 1000), false);
        expect(thunder.play.mock.calls).toHaveLength(0);
        sounds.update(WeatherType.Storm, new Date(strike + 2000), false);
        sounds.update(WeatherType.Storm, new Date(strike + 2040), false);
        expect(thunder.play.mock.calls).toHaveLength(1);
        weatherVolumeStore.set(0.5);
        sounds.update(WeatherType.Storm, new Date(strike + 2100), false);
        expect(thunder.setVolume.mock.lastCall).toEqual([0.15]);
        sounds.update(WeatherType.Rain, new Date(strike + 2140), false);
        expect(thunder.stop.mock.calls).toHaveLength(1);
        sounds.destroy();
        expect(rain.removeAttribute.mock.calls).toHaveLength(1);
        expect(thunder.destroy.mock.calls).toHaveLength(1);
    });

    it("waits for the browser audio unlock without creating sound instances", () => {
        const { sounds, audio, rain } = fixture();
        Object.defineProperty(audio, "locked", { value: true });
        sounds.update(WeatherType.Rain, undefined, false);
        expect(audio.add.mock.calls).toHaveLength(0);
        expect(rain.play.mock.calls).toHaveLength(0);
        sounds.destroy();
    });
});

import { describe, expect, it } from "vitest";
import {
    SLEIGH_MARGIN_PX,
    SLEIGH_MAX_MS,
    SLEIGH_MIN_MS,
    SLEIGH_MOST_SLANT_DEGREES,
    sleighAt,
    sleighCrossing,
    sleighDurationMs,
    sleighOf,
    snowyNightAt,
} from "../src/Catastrophe/Sleigh";
import { WeatherType } from "../src/types";
import type { Sleigh } from "../src/Catastrophe/Sleigh";

/** A luck that gives these numbers in turn, then the last one again. */
function luck(...values: number[]): () => number {
    let index = 0;
    return () => values[Math.min(index++, values.length - 1)];
}

describe("Sleigh", () => {
    it("crosses the map from past an edge to past the other, east or west, through its middle", () => {
        // Eastwards, level, over the very middle of a 3 200 × 1 600 map.
        const east = sleighCrossing(3200, 1600, luck(0.25, 0.5, 0.5, 0.5, 0.5));
        expect(east.fromX).toBeCloseTo(-SLEIGH_MARGIN_PX);
        expect(east.toX).toBeCloseTo(3200 + SLEIGH_MARGIN_PX);
        expect(east.fromY).toBeCloseTo(800);
        expect(east.toY).toBeCloseTo(800);
        // 3 840 px at 360 px/s: 10.7 s, kept to the shortest crossing.
        expect(east.durationMs).toBe(SLEIGH_MIN_MS);

        const west = sleighCrossing(3200, 1600, luck(0.75, 0.5, 0.5, 0.5, 0.5));
        expect(west.fromX).toBeCloseTo(3200 + SLEIGH_MARGIN_PX);
        expect(west.toX).toBeCloseTo(-SLEIGH_MARGIN_PX);
    });

    it("flies over the point asked for when it is on the map, over the middle of the map otherwise", () => {
        // Eastwards and level: its line is the height of the point it flies over.
        const over = sleighCrossing(3200, 1600, luck(0.25, 0.5, 0.5, 0.5, 0.5), { x: 100, y: 1500 });
        expect(over.fromY).toBeCloseTo(1500);
        expect(over.toY).toBeCloseTo(1500);
        expect(over.fromX).toBeCloseTo(-SLEIGH_MARGIN_PX);
        for (const off of [
            { x: -1, y: -1 },
            { x: 3201, y: 10 },
            { x: Number.NaN, y: 10 },
        ]) {
            const middle = sleighCrossing(3200, 1600, luck(0.25, 0.5, 0.5, 0.5, 0.5), off);
            expect(middle.fromY).toBeCloseTo(800);
        }
    });

    it("never flies steeper than its slant, and leaves past the edges whichever way it goes", () => {
        for (let i = 0; i < 200; i++) {
            let state = i * 7919 + 1;
            const random = (): number => {
                state = (state * 48271) % 2147483647;
                return state / 2147483647;
            };
            const crossing = sleighCrossing(7680, 5120, random);
            const dx = crossing.toX - crossing.fromX;
            const dy = crossing.toY - crossing.fromY;
            const slant = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
            expect(slant).toBeLessThanOrEqual(SLEIGH_MOST_SLANT_DEGREES + 1e-9);
            for (const [x, y] of [
                [crossing.fromX, crossing.fromY],
                [crossing.toX, crossing.toY],
            ]) {
                const outside = x <= -SLEIGH_MARGIN_PX + 1e-6 || x >= 7680 + SLEIGH_MARGIN_PX - 1e-6;
                const outsideY = y <= -SLEIGH_MARGIN_PX + 1e-6 || y >= 5120 + SLEIGH_MARGIN_PX - 1e-6;
                expect(outside || outsideY).toBe(true);
            }
            expect(crossing.durationMs).toBeGreaterThanOrEqual(SLEIGH_MIN_MS);
            expect(crossing.durationMs).toBeLessThanOrEqual(SLEIGH_MAX_MS);
            expect(Number.isInteger(crossing.seed)).toBe(true);
        }
    });

    it("takes 15 to 25 s, by the length of its flight", () => {
        expect(sleighDurationMs(0)).toBe(SLEIGH_MIN_MS);
        expect(sleighDurationMs(7200)).toBe(20_000);
        expect(sleighDurationMs(100_000)).toBe(SLEIGH_MAX_MS);
        expect(sleighDurationMs(Number.NaN)).toBe(SLEIGH_MAX_MS);
    });

    it("is where its flight says at the time of the server, nowhere before nor after", () => {
        const sleigh: Sleigh = {
            id: 1,
            startedAt: 1000,
            durationMs: 20_000,
            fromX: -320,
            fromY: 100,
            toX: 3520,
            toY: 100,
            seed: 7,
        };
        expect(sleighAt(sleigh, 999)).toBeUndefined();
        expect(sleighAt(sleigh, 1000)).toMatchObject({ x: -320, y: 100, progress: 0, dirX: 1, dirY: 0 });
        expect(sleighAt(sleigh, 11_000)).toMatchObject({ x: 1600, y: 100, progress: 0.5 });
        expect(sleighAt(sleigh, 21_000)).toMatchObject({ x: 3520, progress: 1 });
        expect(sleighAt(sleigh, 21_001)).toBeUndefined();
    });

    it("reads what the server told, refusing what is missing or absurd", () => {
        const told = { startedAt: 5, durationMs: 18_000, fromX: 0, fromY: 1, toX: 2, toY: 3, seed: -1 };
        expect(sleighOf(4, told)).toStrictEqual({ id: 4, ...told, seed: 0xffffffff });
        expect(sleighOf(4, { ...told, durationMs: 0 })).toBeUndefined();
        expect(sleighOf(4, { ...told, fromX: Number.NaN })).toBeUndefined();
        expect(sleighOf(4, { ...told, durationMs: 3_600_000 })?.durationMs).toBe(SLEIGH_MAX_MS);
    });

    it("tells a snowy night: something falls, mostly as snow, with the sun under the horizon at the place of the map", () => {
        const paris = { name: "Paris", latitude: 48.86, longitude: 2.35 };
        const snowing = { weather: WeatherType.Rain, weatherLocation: paris };
        // Paris, 30 November 2026: 22:00 UTC is night, 12:00 UTC is day.
        const night = Date.UTC(2026, 10, 30, 22);
        const day = Date.UTC(2026, 10, 30, 12);
        const cold = { temperature: -3, humidity: 90 };
        const mild = { temperature: 8, humidity: 80 };
        expect(snowyNightAt(snowing, night, undefined, cold)).toBe(true);
        expect(snowyNightAt(snowing, day, undefined, cold)).toBe(false);
        expect(snowyNightAt(snowing, night, undefined, mild)).toBe(false);
        expect(snowyNightAt(snowing, night, undefined, undefined)).toBe(false);
        expect(snowyNightAt({ ...snowing, weather: WeatherType.Clear }, night, undefined, cold)).toBe(false);
        expect(snowyNightAt(snowing, Number.NaN, undefined, cold)).toBe(false);
    });
});

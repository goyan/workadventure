import { describe, expect, it } from "vitest";
import {
    SLEIGH_FRAME_HEIGHT,
    SLEIGH_FRAME_WIDTH,
    SLEIGH_FRAMES,
    SLEIGH_SHADOW_RGB,
    SPARKLE_SIZE,
    sleighFramePixels,
    sparklePixels,
} from "../../../../../src/front/Phaser/Game/Catastrophe/SleighArtwork";
import {
    sleighBellSamples,
    sleighBellsFade,
    sleighBellsHearing,
    sleighBellsPan,
    SLEIGH_BELLS_FAR_PX,
    SLEIGH_BELLS_NEAR_PX,
} from "../../../../../src/front/Phaser/Game/Catastrophe/SleighBells";

function opaque(pixels: Uint8ClampedArray): number[] {
    const drawn: number[] = [];
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] === 255) drawn.push((i - 3) / 4);
    return drawn;
}

describe("the artwork of the sleigh", () => {
    it("draws each image of the gallop whole in its frame, legs moving from one to the next", () => {
        const images = Array.from({ length: SLEIGH_FRAMES }, (_, frame) => sleighFramePixels(frame));
        for (const pixels of images) {
            expect(pixels).toHaveLength(SLEIGH_FRAME_WIDTH * SLEIGH_FRAME_HEIGHT * 4);
            // Only fully opaque or fully transparent pixels: pixel art.
            for (let i = 3; i < pixels.length; i += 4) expect([0, 255]).toContain(pixels[i]);
            // A team, not a speck.
            expect(opaque(pixels).length).toBeGreaterThan(1500);
        }
        for (let frame = 1; frame < SLEIGH_FRAMES; frame++) expect(images[frame]).not.toEqual(images[frame - 1]);
        // The frame wraps round.
        expect(sleighFramePixels(SLEIGH_FRAMES)).toEqual(images[0]);
    });

    it("gives the silhouette of each image as its shadow, in the colour of the shadow", () => {
        for (let frame = 0; frame < SLEIGH_FRAMES; frame++) {
            const shadow = sleighFramePixels(frame, true);
            expect(opaque(shadow)).toEqual(opaque(sleighFramePixels(frame)));
            for (const index of opaque(shadow))
                expect([...shadow.slice(index * 4, index * 4 + 3)]).toEqual([...SLEIGH_SHADOW_RGB]);
        }
    });

    it("draws a sparkle as a small star", () => {
        expect(opaque(sparklePixels())).toHaveLength(9);
        expect(sparklePixels()).toHaveLength(SPARKLE_SIZE * SPARKLE_SIZE * 4);
    });
});

describe("the bells of the sleigh", () => {
    it("makes a loop of bells, the same at each run, loud enough and never clipping", () => {
        const samples = sleighBellSamples(48_000);
        expect(samples).toHaveLength(76_800);
        let peak = 0;
        for (const sample of samples) {
            expect(Number.isFinite(sample)).toBe(true);
            peak = Math.max(peak, Math.abs(sample));
        }
        expect(peak).toBeCloseTo(0.8, 5);
        expect(sleighBellSamples(48_000)).toEqual(samples);
        // Its end joins its start: the step between them is no larger than the steps inside.
        let largest = 0;
        for (let i = 1; i < samples.length; i++) largest = Math.max(largest, Math.abs(samples[i] - samples[i - 1]));
        expect(Math.abs(samples[0] - samples[samples.length - 1])).toBeLessThanOrEqual(largest);
    });

    it("is heard louder as the sleigh passes closer, on its side, softly as it comes in and leaves", () => {
        expect(sleighBellsHearing(0)).toBe(1);
        expect(sleighBellsHearing(SLEIGH_BELLS_NEAR_PX)).toBe(1);
        expect(sleighBellsHearing(800)).toBeGreaterThan(sleighBellsHearing(1200));
        expect(sleighBellsHearing(SLEIGH_BELLS_FAR_PX)).toBe(0);
        expect(sleighBellsHearing(Number.NaN)).toBe(0);
        expect(sleighBellsPan(-2000)).toBe(-0.85);
        expect(sleighBellsPan(0)).toBe(0);
        expect(sleighBellsPan(320)).toBe(0.5);
        expect(sleighBellsFade(0)).toBe(0);
        expect(sleighBellsFade(0.5)).toBe(1);
        expect(sleighBellsFade(1)).toBe(0);
        expect(sleighBellsFade(1.2)).toBe(0);
    });
});

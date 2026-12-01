// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
    drawingStages,
    RowDrawing,
    ROWS_PER_STEP,
    SMOOTHED_CHANNELS,
    texel,
    waterLevels,
    writeFetch,
    writeFlow,
    writeFoam,
    writeGround,
    writeMoisture,
    writeSlopes,
    writeWater,
} from "@wa/front/Phaser/Game/Terrain/GroundSplat";
import type { GroundWeights, WaterValues } from "@wa/front/Phaser/Game/Terrain/GroundSplat";
import { writeHeights } from "@wa/front/Phaser/Game/Terrain/ObliqueView";

/** A sequence of numbers from 0 to 1, the same at each run. */
function sequence(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state / 2147483648;
    };
}

/** Bytes, mostly 0 or 255 as weights mostly are, some between; `empty` of them 0. */
function bytes(size: number, next: () => number, empty = 0.4): Uint8Array {
    return Uint8Array.from({ length: size }, () => {
        const draw = next();
        return draw < empty ? 0 : draw < 0.8 ? 255 : Math.floor(draw * 1000) % 256;
    });
}

function groundOf(size: number, next: () => number): GroundWeights {
    const soil = (share: number) => Uint8Array.from({ length: size }, () => (next() < share ? 1 : 0));
    return {
        // Soil 7 is a pool (see Terrain/Pools.ts): it spreads its colours around it.
        soils: new Map([
            [1, soil(0.3)],
            [3, soil(0.2)],
            [7, soil(0.1)],
        ]),
        grass: bytes(size, next),
        snow: bytes(size, next, 0.7),
        ice: bytes(size, next, 0.8),
        moisture: bytes(size, next),
        autumn: 0,
        dug: bytes(size, next, 0.6),
        raised: bytes(size, next, 0.7),
        heights: Float32Array.from({ length: size }, () => next() * 80 - 20),
        straw: bytes(size, next, 0.7),
        ash: bytes(size, next, 0.8),
        fire: bytes(size, next, 0.9),
        outdoor: Uint8Array.from({ length: size }, () => (next() < 0.7 ? 1 : 0)),
        poolStyles: undefined,
        imagePools: Uint8Array.from({ length: size }, () => (next() < 0.05 ? 2 : 0)),
    };
}

function waterOf(size: number, next: () => number): WaterValues {
    return {
        wet: bytes(size, next, 0.5),
        foam: bytes(size, next),
        flow: Float32Array.from({ length: size * 2 }, () => next() * 6 - 3),
        depths: Float32Array.from({ length: size }, () => (next() < 0.5 ? 0 : next() * 40)),
        fetch: bytes(size, next),
        exact: Float32Array.from({ length: size }, () => (next() < 0.4 ? 0 : next() * 30)),
    };
}

/** The colours of the pools spread as spreadPoolColours first did it, from a copy of the weights. */
function spreadFromACopy(data: Uint8ClampedArray, columns: number, rows: number): void {
    const source = data.slice();
    const isPool = (column: number, row: number) => (source[texel(5, row * columns + column, columns, rows)] ?? 0) > 0;
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            if (isPool(column, row)) continue;
            let from: number | undefined;
            for (let dy = -1; dy <= 1 && from === undefined; dy++) {
                for (let dx = -1; dx <= 1 && from === undefined; dx++) {
                    const x = column + dx;
                    const y = row + dy;
                    if (x >= 0 && y >= 0 && x < columns && y < rows && isPool(x, y)) from = y * columns + x;
                }
            }
            if (from === undefined) continue;
            const cell = row * columns + column;
            for (const pack of [5, 6, 7]) {
                for (let channel = pack === 5 ? 1 : 0; channel < 3; channel++) {
                    data[texel(pack, cell, columns, rows) + channel] =
                        source[texel(pack, from, columns, rows) + channel];
                }
            }
        }
    }
}

/** The blur as it was first written: the nine cells around each one read for each, from a copy of the weights. */
function blurFromACopy(data: Uint8ClampedArray, columns: number, rows: number): void {
    const source = data.slice();
    SMOOTHED_CHANNELS.forEach((channels, pack) => {
        for (const channel of channels) {
            for (let row = 0; row < rows; row++) {
                for (let column = 0; column < columns; column++) {
                    let total = 0;
                    for (let dy = -1; dy <= 1; dy++) {
                        const y = Math.max(0, Math.min(rows - 1, row + dy));
                        for (let dx = -1; dx <= 1; dx++) {
                            const x = Math.max(0, Math.min(columns - 1, column + dx));
                            total +=
                                (dx === 0 ? 2 : 1) *
                                (dy === 0 ? 2 : 1) *
                                source[texel(pack, y * columns + x, columns, rows) + channel];
                        }
                    }
                    data[texel(pack, row * columns + column, columns, rows) + channel] = Math.round(total / 16);
                }
            }
        }
    });
}

/** The ground then the water drawn at once over the whole area, as setGround then setWater drew them before. */
function drawnAtOnce(
    columns: number,
    rows: number,
    ground: GroundWeights,
    water: WaterValues,
): { data: Uint8ClampedArray; heights: Uint8ClampedArray } {
    const size = columns * rows;
    const data = new Uint8ClampedArray(columns * 4 * rows * 3 * 4).fill(255);
    const heights = new Uint8ClampedArray(columns * 2 * rows * 4);
    const pools = new Uint8Array(size);
    const any = writeGround(data, ground, pools, columns, rows);
    writeMoisture(data, ground.moisture, columns, rows);
    if (pools.some((value) => value > 0) || ground.imagePools?.some((value) => value > 0)) {
        spreadFromACopy(data, columns, rows);
    }
    if (any) blurFromACopy(data, columns, rows);
    const groundHeights = ground.heights ?? new Float32Array(size);
    writeHeights(heights, 0, groundHeights, columns, rows);
    writeHeights(heights, 1, groundHeights, columns, rows);
    const surface = Float32Array.from(groundHeights, (height, cell) => height + Math.max(0, water.depths?.[cell] ?? 0));
    writeHeights(heights, 1, surface, columns, rows);
    writeWater(data, water.wet, columns, rows);
    writeFoam(data, water.wet, water.foam, columns, rows);
    writeFlow(data, water.flow, columns, rows);
    writeFetch(data, water.fetch, columns, rows);
    const levels = new Float32Array(size);
    if (water.exact) waterLevels(data, water.exact, levels, columns, rows);
    writeSlopes(data, water.exact ? levels : undefined, columns, rows);
    return { data, heights };
}

/** The same drawing made a few rows at a time, a step of ROWS_PER_STEP rows at each image. */
function drawnRowsAtATime(columns: number, rows: number, ground: GroundWeights, water: WaterValues) {
    const size = columns * rows;
    const data = new Uint8ClampedArray(columns * 4 * rows * 3 * 4).fill(255);
    const heights = new Uint8ClampedArray(columns * 2 * rows * 4);
    const asked: [number, number][] = [];
    const { stages, found } = drawingStages({
        data,
        columns,
        rows,
        ground,
        water: {
            strength: 1,
            rows: (fromRow, toRow) => {
                asked.push([fromRow, toRow]);
                return water;
            },
        },
        heights,
        groundHeights: ground.heights,
        levels: new Float32Array(size),
        surface: new Float32Array(size),
    });
    const commit = vi.fn();
    const drawing = new RowDrawing(stages, commit);
    let images = 0;
    let done = false;
    while (!done) {
        expect(commit).not.toHaveBeenCalled();
        done = drawing.work(() => false);
        images++;
    }
    return { data, heights, found, commit, images, asked };
}

describe("a drawing of the ground and the water made a few rows at a time", () => {
    // 29 rows: steps of 8 rows, and a last step of 5, so that rows are drawn on each side of the edge of a step.
    const columns = 13;
    const rows = 29;
    const next = sequence(7);
    const ground = groundOf(columns * rows, next);
    const water = waterOf(columns * rows, next);

    it("gives the bytes the ground then the water drawn at once gave", () => {
        const once = drawnAtOnce(columns, rows, ground, water);
        const steps = drawnRowsAtATime(columns, rows, ground, water);
        expect(steps.data).toEqual(once.data);
        expect(steps.heights).toEqual(once.heights);
        expect(steps.found).toEqual({ anyGround: true, anyPool: true, anyWater: true });
    });

    it("is shown once, when its last row is drawn, after one step of rows at each image", () => {
        const steps = drawnRowsAtATime(columns, rows, ground, water);
        expect(steps.commit).toHaveBeenCalledTimes(1);
        // Four steps for each of the five stages of the ground (soils, pools, blur across and down, heights) and the
        // two of the water.
        expect(steps.images).toBe(Math.ceil(rows / ROWS_PER_STEP) * 7);
        // Each row of the water read once, in order, every row of the canvas.
        expect(steps.asked).toEqual([
            [0, 8],
            [8, 16],
            [16, 24],
            [24, 29],
        ]);
    });

    it("draws in a single image what the time of the image allows", () => {
        const size = columns * rows;
        const { stages } = drawingStages({
            data: new Uint8ClampedArray(columns * 4 * rows * 3 * 4),
            columns,
            rows,
            ground,
            water: { strength: 1, rows: () => water },
            heights: undefined,
            groundHeights: undefined,
            levels: new Float32Array(size),
            surface: new Float32Array(size),
        });
        const commit = vi.fn();
        expect(new RowDrawing(stages, commit).work(() => true)).toBe(true);
        expect(commit).toHaveBeenCalledTimes(1);
    });

    it("leaves the bytes of the ground alone when only the water is drawn", () => {
        const size = columns * rows;
        const data = drawnAtOnce(columns, rows, ground, water).data;
        const before = data.slice();
        const { stages, found } = drawingStages({
            data,
            columns,
            rows,
            ground: undefined,
            water: { strength: 1, rows: () => water },
            heights: undefined,
            groundHeights: undefined,
            levels: new Float32Array(size),
            surface: new Float32Array(size),
        });
        new RowDrawing(stages, () => undefined).work(() => true);
        // The same water over the same ground: the same bytes, and nothing of the ground found again.
        expect(data).toEqual(before);
        expect(found).toEqual({ anyGround: false, anyPool: false, anyWater: true });
    });
});

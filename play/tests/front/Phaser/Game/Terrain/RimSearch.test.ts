import { describe, expect, it } from "vitest";
import { cellKey, TERRAIN_CELL, withHeights } from "@workadventure/map-editor";
import type { TerrainData } from "@workadventure/map-editor";
import {
    heightAtPoint,
    hiddenBehindRim,
    riseOf,
    shiftOfHeight,
} from "../../../../../src/front/Phaser/Game/Terrain/ReliefProjection";
import { waterDepthAtPoint } from "../../../../../src/front/Phaser/Game/Terrain/AvatarDrop";

/** hiddenBehindRim as it was first written: every pixel south of the point, as far as the highest ground of the map. */
function hiddenLookingAsFarAsTheMapRises(
    terrain: TerrainData | undefined,
    x: number,
    y: number,
    dropOf: (x: number, y: number) => number,
    deepestWater = 0,
): boolean {
    if (!terrain) return false;
    const drawn = y + dropOf(x, y);
    const end = drawn + riseOf(terrain, deepestWater);
    for (let south = Math.floor(y) + 1; south < end; south++) {
        if (south + dropOf(x, south) < drawn - 0.5) return true;
    }
    return false;
}

/** A sequence of numbers from 0 to 1, the same at each run. */
function sequence(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state / 2147483648;
    };
}

/**
 * A map of 40 × 30 cells: hollows, mounts and a high mount far off (the highest ground of the map), each cell its
 * height; and water in the hollows and on some mounts, at most `deepest` px.
 */
function mapOf(seed: number, deepest: number) {
    const next = sequence(seed);
    const heights = new Map<string, number>();
    const depths = new Map<string, number>();
    for (let column = 0; column < 40; column++) {
        for (let row = 0; row < 30; row++) {
            const draw = next();
            const height =
                draw < 0.35 ? -Math.round(next() * 160) : draw < 0.5 ? Math.round(next() * 120) : draw < 0.52 ? 250 : 0;
            if (height !== 0) heights.set(cellKey(column, row), height);
            if (height < 0 || next() < 0.05) depths.set(cellKey(column, row), Math.round(next() * deepest));
        }
    }
    const terrain = withHeights(undefined, heights);
    const depthAt = (x: number, y: number): number =>
        depths.get(cellKey(Math.floor(x / TERRAIN_CELL), Math.floor(y / TERRAIN_CELL))) ?? 0;
    // As the game draws the surface of the water in 3/4 (GameScene.surfaceDropIn34, AvatarDrop.surfaceDropAt).
    const dropOf = (x: number, y: number): number =>
        shiftOfHeight(heightAtPoint(terrain, x, y) + Math.max(0, waterDepthAtPoint(depthAt, x, y)));
    const waterOfCell = (column: number, row: number): number => depths.get(cellKey(column, row)) ?? 0;
    return { terrain, dropOf, next, waterOfCell };
}

describe("hiddenBehindRim", () => {
    it("tells every point hidden or not as when it looked as far as the highest ground of the map", () => {
        let hidden = 0;
        let points = 0;
        for (const seed of [1, 2, 3, 4]) {
            const deepest = 48;
            const { terrain, dropOf, next, waterOfCell } = mapOf(seed, deepest);
            for (let index = 0; index < 1500; index++) {
                const x = next() * 40 * TERRAIN_CELL;
                const y = next() * 30 * TERRAIN_CELL;
                const before = hiddenLookingAsFarAsTheMapRises(terrain, x, y, dropOf, deepest);
                expect(hiddenBehindRim(terrain, x, y, dropOf, deepest), `${seed}: ${x}, ${y}`).toBe(before);
                // Reading the water of the cells around instead of the deepest of the map: the same answer.
                expect(hiddenBehindRim(terrain, x, y, dropOf, deepest, waterOfCell), `${seed}: ${x}, ${y}`).toBe(
                    before,
                );
                points++;
                if (before) hidden++;
            }
        }
        // Both answers met many times.
        expect(hidden).toBeGreaterThan(points / 20);
        expect(points - hidden).toBeGreaterThan(points / 20);
    });

    it("looks at the few pixels the ground and the water around a lake can rise to, not as far as the map", () => {
        const heights = new Map<string, number>();
        // A lake in a hollow, and the highest mount of the map, far off.
        for (let column = 10; column <= 13; column++)
            for (let row = 10; row <= 21; row++) heights.set(cellKey(column, row), -64);
        heights.set(cellKey(35, 5), 256);
        const terrain = withHeights(undefined, heights);
        let asked = 0;
        // The lake fills its hollow 60 px deep; the deepest water of the map, 200 px, is elsewhere.
        const lake = (column: number, row: number): number =>
            column >= 10 && column <= 13 && row >= 10 && row <= 21 ? 60 : 0;
        const dropOf = (x: number, y: number): number => {
            asked++;
            return shiftOfHeight(
                heightAtPoint(terrain, x, y) +
                    waterDepthAtPoint(
                        (px, py) => lake(Math.floor(px / TERRAIN_CELL), Math.floor(py / TERRAIN_CELL)),
                        x,
                        y,
                    ),
            );
        };
        const before = hiddenLookingAsFarAsTheMapRises(terrain, 192, 250, dropOf, 200);
        const askedBefore = asked;
        asked = 0;
        expect(hiddenBehindRim(terrain, 192, 250, dropOf, 200, lake)).toBe(before);
        expect(asked).toBeLessThan(askedBefore / 4);
    });
});

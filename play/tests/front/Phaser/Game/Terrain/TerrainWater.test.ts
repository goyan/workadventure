import { cellKey, DEFAULT_POOL_STYLE, heightAt, poolSoilCode, withHeights, withSoils } from "@workadventure/map-editor";
import { describe, expect, it } from "vitest";
import { TerrainWater } from "../../../../../src/front/Phaser/Game/Terrain/TerrainWater";
import type { WaterState } from "../../../../../src/front/Phaser/Game/Terrain/TerrainWater";
import { isDeepTerrainWater, SWIM_DEPTH_PX } from "../../../../../src/front/Phaser/Game/Water/WaterZones";

const pit = withHeights(undefined, new Map([[cellKey(0, 0), -32]]));
// A grid of 4 × 3 cells whose corner is the cell (-1, -1).
const bounds = { x: -1, y: -1, width: 4, height: 3 };
/** The bytes of a state: pixels of water for some cells of the grid, the others dry. */
function bytesOf(depths: Record<string, number>): Uint8Array {
    const bytes = new Uint8Array(bounds.width * bounds.height * 2);
    for (const [key, depth] of Object.entries(depths)) {
        const [x, y] = key.split(",").map(Number);
        const index = (y - bounds.y) * bounds.width + (x - bounds.x);
        const eighths = Math.round(depth * 8);
        bytes[index * 2] = eighths & 255;
        bytes[index * 2 + 1] = eighths >> 8;
    }
    return bytes;
}
const full = (seq: number, depths: Record<string, number>): WaterState => ({
    ...bounds,
    seq,
    full: true,
    depths: bytesOf(depths),
});
/** What changed between two states, as the server sends it. */
const change = (seq: number, before: Record<string, number>, after: Record<string, number>): WaterState => {
    const from = bytesOf(before);
    return { ...bounds, seq, full: false, depths: bytesOf(after).map((byte, index) => byte ^ from[index]) };
};

describe("TerrainWater", () => {
    it("is dry until the server says otherwise, then gives the depth of the water at a point", () => {
        const water = new TerrainWater();
        expect(water.hasAnything()).toBe(false);
        water.setTerrain(pit);
        expect(water.hasAnything()).toBe(true);
        expect(water.depthAt(8, 8, 0)).toBe(0);
        // The first state is shown at once: a player who joins does not see the lakes fill from nothing.
        water.receive(full(1, { "0,0": 20, "1,0": 3 }), 5000);
        expect(water.depthAt(8, 8, 5000)).toBe(20);
        expect(water.depthAt(15, 15, 5000)).toBe(20);
        expect(water.depthAt(24, 8, 5000)).toBe(3);
        expect(water.depthAt(-8, 8, 5000)).toBe(0);
        // Outside the grid.
        expect(water.depthAt(900, 900, 5000)).toBe(0);
        expect(water.depthAt(-900, 8, 5000)).toBe(0);
    });

    it("has nothing to draw on a relief filled in again, and follows each relief it is given", () => {
        const water = new TerrainWater();
        // A chunk of level ground, as a map may hold one.
        water.setTerrain({ chunks: { "0,0": new Array<number>(256).fill(0) } });
        expect(water.hasAnything()).toBe(false);
        water.setTerrain(withHeights(pit, new Map([[cellKey(40, 40), 12]])));
        expect(water.hasAnything()).toBe(true);
        water.setTerrain(withHeights(pit, new Map([[cellKey(0, 0), 0]])));
        expect(water.hasAnything()).toBe(false);
        water.setTerrain(withSoils(undefined, new Map([[cellKey(3, 3), 1]])));
        expect(water.hasAnything()).toBe(true);
    });

    it("shows the water of a source on a map without relief", () => {
        const water = new TerrainWater();
        water.receive(full(1, { "1,1": 2 }), 0);
        expect(water.hasAnything()).toBe(true);
        expect(water.depthAt(24, 24, 0)).toBe(2);
    });

    it("glides from one state to the next over a second, without a jump", () => {
        const water = new TerrainWater();
        water.receive(full(1, { "0,0": 10 }), 0);
        water.receive(change(2, { "0,0": 10 }, { "0,0": 20, "1,0": 4 }), 1000);
        expect(water.depthAt(8, 8, 1000)).toBe(10);
        expect(water.depthAt(8, 8, 1500)).toBeCloseTo(15);
        expect(water.depthAt(24, 8, 1500)).toBeCloseTo(2);
        expect(water.depthAt(8, 8, 2000)).toBe(20);
        expect(water.depthAt(8, 8, 9000)).toBe(20);
        // A new state while gliding starts from where the water is shown.
        water.receive(change(3, { "0,0": 20, "1,0": 4 }, { "0,0": 0, "1,0": 4 }), 10_000);
        water.receive(change(4, { "0,0": 0, "1,0": 4 }, { "0,0": 20, "1,0": 4 }), 10_500);
        expect(water.depthAt(8, 8, 10_500)).toBeCloseTo(10);
    });

    it("waits for the next whole state when it missed a change", () => {
        const water = new TerrainWater();
        water.receive(full(1, { "0,0": 10 }), 0);
        // The change 2 never came: the change 3 cannot be applied.
        water.receive(change(3, { "0,0": 12 }, { "0,0": 14 }), 2000);
        expect(water.depthAt(8, 8, 9000)).toBe(10);
        water.receive(change(4, { "0,0": 14 }, { "0,0": 16 }), 3000);
        expect(water.depthAt(8, 8, 9000)).toBe(10);
        water.receive(full(5, { "0,0": 18 }), 4000);
        expect(water.depthAt(8, 8, 9000)).toBe(18);
        water.receive(change(6, { "0,0": 18 }, { "0,0": 19 }), 10_000);
        expect(water.depthAt(8, 8, 20_000)).toBe(19);
    });

    it("ignores a state of the wrong size, and follows a grid that changed", () => {
        const water = new TerrainWater();
        water.receive(full(1, { "0,0": 10 }), 0);
        water.receive({ ...bounds, seq: 2, full: true, depths: new Uint8Array(5) }, 1000);
        expect(water.depthAt(8, 8, 5000)).toBe(10);
        // The relief was edited: the grid of the server moved by one cell.
        const moved = { x: 0, y: -1, width: 4, height: 3 };
        const bytes = new Uint8Array(24);
        bytes[(1 * 4 + 0) * 2] = 80;
        water.receive({ ...moved, seq: 3, full: true, depths: bytes }, 6000);
        expect(water.depthAt(8, 8, 6000)).toBe(10);
        expect(water.depthAt(24, 8, 9000)).toBe(0);
    });

    it("gives the levels to draw over a canvas, down to the thinnest water the server tells", () => {
        const water = new TerrainWater();
        water.setTerrain(pit);
        water.receive(full(1, { "0,0": 12, "1,0": 0.125, "2,1": 300 }), 0);
        // A canvas of 3 × 2 cells whose corner is the cell (0, 0). The thinnest water the server tells (1/8 px,
        // 4 mm) is water: drawn, at the lowest level.
        const levels = new Uint8Array(6);
        expect(water.levelsOver(0, 0, 3, 2, 5000, levels)).toBe(true);
        expect([...levels]).toEqual([12, 1, 0, 0, 0, 255]);
    });

    it("rounds the water it shows, and truncates it for the relief in 3/4 (drawn as the walk reads it)", () => {
        const water = new TerrainWater();
        water.setTerrain(pit);
        water.receive(full(1, { "0,0": 15.75 }), 0);
        const levels = new Uint8Array(1);
        // The flat engine: as it always showed it.
        water.levelsOver(0, 0, 1, 1, 5000, levels);
        expect(levels[0]).toBe(16);
        // The relief in 3/4: 15.75 px is water one wades in (one swims from 16 on), drawn so.
        water.levelsOver(0, 0, 1, 1, 5000, levels, true);
        expect(levels[0]).toBe(15);
    });

    it("gives the depth of the water over the cells of an area as it is, however deep, gliding between two states", () => {
        const water = new TerrainWater();
        water.setTerrain(pit);
        water.receive(full(1, { "0,0": 300, "1,0": 0.125 }), 0);
        // An area of 3 × 2 cells whose corner is the cell (0, 0); the cell (2, 1) is out of the grid of the water.
        const depths = new Float32Array(6).fill(9);
        water.depthsOver(0, 0, 3, 2, 5000, depths);
        expect([...depths]).toEqual([300, 0.125, 0, 0, 0, 0]);
        // Where the levels drawn flat stop at 255.
        const levels = new Uint8Array(6);
        water.levelsOver(0, 0, 3, 2, 5000, levels);
        expect(levels[0]).toBe(255);
        // Gliding to the next state.
        water.receive(full(2, { "0,0": 100, "1,0": 0.125 }), 10_000);
        water.depthsOver(0, 0, 3, 2, 10_000, depths);
        expect(depths[0]).toBe(300);
        water.depthsOver(0, 0, 3, 2, 20_000, depths);
        expect(depths[0]).toBe(100);
    });

    it("shows a sheet of water a few millimetres thin, running or still", () => {
        // A sheet of 0.25 px (9 mm) over a slope of meadow, as the server tells it with its speed: the flows of the
        // water show an arrow there. Whether its block runs or not, the water is drawn.
        const levels = new Uint8Array(6);
        const still = new TerrainWater();
        still.setTerrain(pit);
        still.receive({ ...full(1, { "0,0": 0.25, "1,0": 0.125 }), speeds: Uint8Array.from([0, 0]) }, 0);
        // Lying still, it is water too: the flows of the water show it as well, whether it runs or not.
        expect(still.levelsOver(0, 0, 3, 2, 5000, levels)).toBe(true);
        expect([...levels]).toEqual([1, 1, 0, 0, 0, 0]);

        const running = new TerrainWater();
        running.setTerrain(pit);
        // One block of speeds for this grid: a cell a second towards the south (SPEED_UNITS units).
        running.receive({ ...full(1, { "0,0": 0.25, "1,0": 0.125, "2,0": 0.0 }), speeds: Uint8Array.from([0, 4]) }, 0);
        expect(running.levelsOver(0, 0, 3, 2, 5000, levels)).toBe(true);
        expect([...levels]).toEqual([1, 1, 0, 0, 0, 0]);
    });

    it("says when what it shows changed: the relief, a state, or the water gliding", () => {
        const water = new TerrainWater();
        const empty = water.drawKey(0);
        water.setTerrain(pit);
        const dug = water.drawKey(0);
        expect(dug).not.toBe(empty);
        water.setTerrain(pit);
        expect(water.drawKey(0)).toBe(dug);
        water.receive(full(1, { "0,0": 10 }), 0);
        const first = water.drawKey(0);
        expect(first).not.toBe(dug);
        // A whole state shown at once does not glide.
        expect(water.drawKey(500)).toBe(first);
        water.receive(change(2, { "0,0": 10 }, { "0,0": 20 }), 1000);
        expect(water.drawKey(1100)).not.toBe(water.drawKey(1300));
        // Once the water is where the server said, the key no longer changes with the time.
        expect(water.drawKey(5000)).toBe(water.drawKey(90_000));
    });
});

describe("swimming in the water of the relief", () => {
    const depth = (value: number) => ({ depthAt: () => value });
    it("swims over half a tile of water, walks under", () => {
        expect(SWIM_DEPTH_PX).toBe(16);
        expect(isDeepTerrainWater(depth(16), { x: 0, y: 0 }, 0)).toBe(true);
        expect(isDeepTerrainWater(depth(40), { x: 0, y: 0 }, 0)).toBe(true);
        expect(isDeepTerrainWater(depth(15.9), { x: 0, y: 0 }, 0)).toBe(false);
        expect(isDeepTerrainWater(depth(0), { x: 0, y: 0 }, 0)).toBe(false);
        expect(isDeepTerrainWater(undefined, { x: 0, y: 0 }, 0)).toBe(false);
    });

    it("reads the water as it is drawn, between the centres of the cells, not by squares of 16 px", () => {
        // 20 px of water on the cell 0,0, none east of it: at x 15 the water drawn is about 11 px deep, one wades.
        const water = { depthAt: (x: number) => (Math.floor(x / 16) === 0 ? 20 : 0) };
        expect(isDeepTerrainWater(water, { x: 8, y: 8 }, 0)).toBe(true);
        expect(isDeepTerrainWater(water, { x: 15, y: 8 }, 0)).toBe(false);
    });

    it("reads the water of the cell under the point where the water is not drawn smooth (the other engine)", () => {
        const water = { depthAt: (x: number) => (Math.floor(x / 16) === 0 ? 20 : 0) };
        expect(isDeepTerrainWater(water, { x: 15, y: 8 }, 0, false)).toBe(true);
        expect(isDeepTerrainWater(water, { x: 17, y: 8 }, 0, false)).toBe(false);
    });
});

describe("the bridges over the water of the relief", () => {
    const flooded = (): TerrainWater => {
        const water = new TerrainWater();
        water.setTerrain(pit);
        water.receive(full(1, { "0,0": 40, "1,0": 40, "2,0": 40 }), 0);
        return water;
    };

    it("what walks reads no water on the tile of a bridge, and the water beside it", () => {
        const water = flooded();
        // The tile (0, 0) holds the cells (0, 0) and (1, 0); the cell (2, 0) is on the tile (1, 0).
        water.setBridges(new Set(["0,0"]));
        expect(water.isBridgeAt(20, 5)).toBe(true);
        expect(water.isBridgeAt(40, 5)).toBe(false);
        expect(water.walkerSettledDepthAt(20, 5)).toBe(0);
        expect(water.walkerSettledDepthAt(40, 5)).toBe(40);
        // The water itself is still there under the deck: it is drawn, the fish swim in it, and so does an avatar
        // on the ground there (one on the deck stands on a raised floor, which reads no water).
        expect(water.settledDepthAt(20, 5)).toBe(40);
        expect(isDeepTerrainWater(water, { x: 20, y: 5 }, 10_000)).toBe(true);
        expect(isDeepTerrainWater(water, { x: 40, y: 5 }, 10_000)).toBe(true);
    });

    it("the water is back as soon as the bridge is taken away, and what reads it is told", () => {
        const water = flooded();
        water.setBridges(new Set(["0,0"]));
        const version = water.version();
        water.setBridges(new Set());
        expect(water.version()).not.toBe(version);
        expect(isDeepTerrainWater(water, { x: 20, y: 5 }, 10_000)).toBe(true);
        // The same bridges told again change nothing.
        const same = water.version();
        water.setBridges(new Set());
        expect(water.version()).toBe(same);
    });
});

describe("the basins of the pools, for the water", () => {
    it("reads the pools of the map as dug in its relief, which is left as it is drawn", () => {
        const painted = withSoils(undefined, new Map([[cellKey(5, 5), poolSoilCode(0)]]));
        const water = new TerrainWater();
        water.setTerrain(painted);
        expect(water.relief()).toBe(painted);
        expect(heightAt(water.relief(), 5, 5)).toBe(0);
        expect(heightAt(water.basin(), 5, 5)).toBe(-DEFAULT_POOL_STYLE.depthPx);
        const before = water.version();
        water.setPools([{ ...DEFAULT_POOL_STYLE, depthPx: 20 }]);
        expect(water.version()).toBeGreaterThan(before);
        expect(heightAt(water.basin(), 5, 5)).toBe(-20);
        expect(heightAt(water.basin(), 6, 5)).toBe(0);
    });

    describe("frame", () => {
        it("keeps the water as it is at its time while the next states come", () => {
            const water = new TerrainWater();
            water.setTerrain(pit);
            water.receive(full(1, { "0,0": 20 }), 0);
            water.receive(change(2, { "0,0": 20 }, { "0,0": 4, "1,0": 12 }), 1000);
            // Half way through the glide to the second state.
            const now = 1500;
            const levels = new Uint8Array(12);
            const frame = water.frame(now);
            water.levelsOver(-1, -1, 4, 3, now, levels);
            const depths = new Float32Array(12);
            water.depthsOver(-1, -1, 4, 3, now, depths);
            const speed = water.speedAt(8, 8);
            // A third state, and time going on: what the frame gives does not move.
            water.receive(change(3, { "0,0": 4, "1,0": 12 }, { "0,0": 30, "1,0": 0 }), 1600);
            const kept = new Uint8Array(12);
            expect(frame.levelsOver(-1, -1, 4, 3, kept)).toBe(true);
            expect(kept).toEqual(levels);
            const keptDepths = new Float32Array(12);
            frame.depthsOver(-1, -1, 4, 3, keptDepths);
            expect(keptDepths).toEqual(depths);
            expect(frame.speedAt(8, 8)).toEqual(speed);
            // The water itself has moved on.
            const after = new Uint8Array(12);
            water.levelsOver(-1, -1, 4, 3, 2600, after);
            expect(after).not.toEqual(levels);
        });

        it("gives a part of an area as the whole area gives it, row by row", () => {
            const water = new TerrainWater();
            water.setTerrain(pit);
            water.receive(full(1, { "0,0": 20, "1,1": 3, "2,0": 7 }), 0);
            const frame = water.frame(0);
            const whole = new Uint8Array(12);
            frame.levelsOver(-1, -1, 4, 3, whole);
            const rows = new Uint8Array(12);
            frame.levelsOver(-1, -1, 4, 2, rows.subarray(0, 8));
            frame.levelsOver(-1, 1, 4, 1, rows.subarray(8, 12));
            expect(rows).toEqual(whole);
        });
    });
});

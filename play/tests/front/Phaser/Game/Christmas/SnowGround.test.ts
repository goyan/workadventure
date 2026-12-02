import { describe, expect, it, vi } from "vitest";
import { OutdoorGrid } from "../../../../../src/front/Phaser/Game/Outdoor/OutdoorGrid";

interface Shown {
    area: { x: number; y: number; columns: number; rows: number; cell: number };
    coverage: (index: number) => number;
    alpha: number;
}

const textured = vi.hoisted(() => ({ shown: [] as Shown[], hidden: 0, alpha: [] as number[] }));

vi.mock("../../../../../src/front/Phaser/Game/Terrain/TexturedGround", () => ({
    GROUND_TEXTURES: { snow: "snow" },
    TexturedGround: class {
        show(area: Shown["area"], coverage: Shown["coverage"], _stamp: number, alpha: number): void {
            textured.shown.push({ area, coverage, alpha });
        }
        hide(): void {
            textured.hidden++;
        }
        setAlpha(alpha: number): void {
            textured.alpha.push(alpha);
        }
        destroy(): void {}
    },
}));

import { SnowGround } from "../../../../../src/front/Phaser/Game/Christmas/SnowGround";

function sceneSeeing(view: { x: number; y: number; width: number; height: number }) {
    const worldView = { ...view, right: view.x + view.width, bottom: view.y + view.height };
    return { cameras: { main: { worldView } } } as unknown as Phaser.Scene;
}

/** The snowy cells of the last snow laid, as "column,row" of the map. */
function snowyOf(last: Shown): Set<string> {
    const snowy = new Set<string>();
    const { area } = last;
    for (let index = 0; index < area.columns * area.rows; index++) {
        if (last.coverage(index) > 0) {
            snowy.add(
                `${area.x / area.cell + (index % area.columns)},${area.y / area.cell + Math.floor(index / area.columns)}`,
            );
        }
    }
    return snowy;
}

describe("SnowGround", () => {
    it("covers the edge of a wall that touches the outside, never the room behind it", () => {
        textured.shown = [];
        // 6x6 cells of 8 px: a ring of walls (cells 1..4) around a room (cells 2..3).
        const walls = [
            { x: 8, y: 8, width: 32, height: 8 },
            { x: 8, y: 32, width: 32, height: 8 },
            { x: 8, y: 8, width: 8, height: 32 },
            { x: 32, y: 8, width: 8, height: 32 },
        ];
        new SnowGround(sceneSeeing({ x: 0, y: 0, width: 48, height: 48 })).draw(
            OutdoorGrid.fromWalls(48, 48, 8, walls),
        );
        const snowy = snowyOf(textured.shown[0]);
        expect(snowy.has("0,0")).toBe(true);
        // Walls start mid-cell on the map: the wall cell next to the outside gets snow (the wall image covers it).
        expect(snowy.has("1,1")).toBe(true);
        expect(snowy.has("4,2")).toBe(true);
        expect(snowy.has("2,2")).toBe(false);
        expect(snowy.has("3,3")).toBe(false);
    });

    it("lays the snow around the view only, again once the view left it", () => {
        textured.shown = [];
        const view = { x: 0, y: 0, width: 64, height: 64 };
        const scene = sceneSeeing(view);
        const ground = new SnowGround(scene);
        ground.draw(OutdoorGrid.fromWalls(3200, 3200, 32, []));
        expect(textured.shown).toHaveLength(1);
        expect(ground.follow()).toBe(false);
        const moved = sceneSeeing({ x: 2000, y: 2000, width: 64, height: 64 });
        Object.assign(scene.cameras.main.worldView, moved.cameras.main.worldView);
        expect(ground.follow()).toBe(true);
        expect(textured.shown.at(-1)?.area.x).toBeGreaterThan(1000);
    });

    it("keeps its fading when the snow is laid again, and lays nothing while hidden", () => {
        textured.shown = [];
        textured.hidden = 0;
        const ground = new SnowGround(sceneSeeing({ x: 0, y: 0, width: 64, height: 64 }));
        const grid = OutdoorGrid.fromWalls(64, 64, 32, []);
        ground.setAlpha(0.3);
        ground.draw(grid);
        expect(textured.alpha.at(-1)).toBe(0.3);
        expect(textured.shown.at(-1)?.alpha).toBe(0.3);
        ground.setVisible(false);
        expect(textured.hidden).toBe(1);
        expect(ground.follow()).toBe(false);
    });

    it("lays nothing again while the view reaches past the right or bottom edge of the map without moving", () => {
        // A map of 240 x 160 cells of 32 px, seen whole and beyond when zoomed out the most.
        const grid = OutdoorGrid.fromWalls(7680, 5120, 32, []);
        const scene = sceneSeeing({ x: -770, y: -500, width: 9226, height: 6100 });
        const ground = new SnowGround(scene);
        textured.shown = [];
        ground.draw(grid);
        expect(textured.shown).toHaveLength(1);
        expect(textured.shown[0].area).toEqual({ x: 0, y: 0, columns: 240, rows: 160, cell: 32 });
        expect(ground.follow()).toBe(false);
        expect(ground.follow()).toBe(false);
        expect(textured.shown).toHaveLength(1);
    });

    it("at the right edge of the map, lays again only when the view leaves what was laid", () => {
        const grid = OutdoorGrid.fromWalls(7680, 5120, 32, []);
        const scene = sceneSeeing({ x: 7000, y: 1000, width: 1500, height: 900 });
        const ground = new SnowGround(scene);
        textured.shown = [];
        ground.draw(grid);
        expect(textured.shown).toHaveLength(1);
        // Laid up to the edge of the map, not beyond.
        const laid = textured.shown[0].area;
        expect(laid.x / laid.cell + laid.columns).toBe(240);
        expect(ground.follow()).toBe(false);
        // A short scroll east, then west (less than the margin of 6 cells), stays within what was laid.
        Object.assign(scene.cameras.main.worldView, { x: 7032, right: 8532 });
        expect(ground.follow()).toBe(false);
        Object.assign(scene.cameras.main.worldView, { x: 6900, right: 8400 });
        expect(ground.follow()).toBe(false);
        // Further west than the margin: laid again, around the new view.
        Object.assign(scene.cameras.main.worldView, { x: 6400, right: 7900 });
        expect(ground.follow()).toBe(true);
        expect(textured.shown).toHaveLength(2);
        expect(ground.follow()).toBe(false);
    });

    it("keeps what was laid while the view moves less than the margin to the west or the north", () => {
        // Inside a map of 100 x 100 cells of 32 px, far from its edges.
        const grid = OutdoorGrid.fromWalls(3200, 3200, 32, []);
        const scene = sceneSeeing({ x: 1600, y: 1600, width: 640, height: 480 });
        const ground = new SnowGround(scene);
        textured.shown = [];
        ground.draw(grid);
        expect(textured.shown).toHaveLength(1);
        // Laid 6 cells around the view: from cell 44.
        expect(textured.shown[0].area.x).toBe(44 * 32);
        expect(textured.shown[0].area.y).toBe(44 * 32);
        // Two cells west, then two cells north: still within what was laid.
        Object.assign(scene.cameras.main.worldView, { x: 1536, right: 2176 });
        expect(ground.follow()).toBe(false);
        Object.assign(scene.cameras.main.worldView, { y: 1536, bottom: 2016 });
        expect(ground.follow()).toBe(false);
        // One cell from the edge of what was laid, on both sides: the cells beside the view are still laid.
        Object.assign(scene.cameras.main.worldView, {
            x: 45 * 32,
            right: 45 * 32 + 640,
            y: 45 * 32,
            bottom: 45 * 32 + 480,
        });
        expect(ground.follow()).toBe(false);
        expect(textured.shown).toHaveLength(1);
        // One cell further west, on the edge: laid again, around the new view.
        Object.assign(scene.cameras.main.worldView, { x: 44 * 32, right: 44 * 32 + 640 });
        expect(ground.follow()).toBe(true);
        expect(textured.shown).toHaveLength(2);
        expect(textured.shown[1].area.x).toBe(38 * 32);
    });

    it("keeps one cell laid beside the view on every side inside the map, and lays again past it", () => {
        // Inside a map of 100 x 100 cells of 32 px: laid over the cells 44 to 76 across and 44 to 71 down around a
        // view of 640 x 480 px at (1600, 1600).
        const grid = OutdoorGrid.fromWalls(3200, 3200, 32, []);
        const view = { x: 1600, y: 1600, width: 640, height: 480 };
        // The last view kept, and the first laid again, a cell further on each side.
        const sides = {
            west: [{ x: 45 * 32 }, { x: 44 * 32 }],
            north: [{ y: 45 * 32 }, { y: 44 * 32 }],
            east: [{ x: 76 * 32 - 640 }, { x: 76 * 32 - 640 + 1 }],
            south: [{ y: 71 * 32 - 480 }, { y: 71 * 32 - 480 + 1 }],
        };
        for (const [side, [kept, laidAgain]] of Object.entries(sides)) {
            const scene = sceneSeeing(view);
            const ground = new SnowGround(scene);
            textured.shown = [];
            ground.draw(grid);
            expect(textured.shown[0].area, side).toEqual({ x: 44 * 32, y: 44 * 32, columns: 33, rows: 28, cell: 32 });
            const worldView = scene.cameras.main.worldView;
            const moveTo = (to: { x?: number; y?: number }): void => {
                const x = to.x ?? view.x;
                const y = to.y ?? view.y;
                Object.assign(worldView, { x, y, right: x + view.width, bottom: y + view.height });
            };
            moveTo(kept);
            expect(ground.follow(), side).toBe(false);
            moveTo(laidAgain);
            expect(ground.follow(), side).toBe(true);
        }
    });
});

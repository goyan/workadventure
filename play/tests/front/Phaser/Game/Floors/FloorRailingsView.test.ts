import { describe, expect, it, vi } from "vitest";
import type * as Phaser from "phaser";
import {
    FloorRailingsView,
    packRailings,
    railingGroups,
} from "../../../../../src/front/Phaser/Game/Floors/FloorRailingsView";
import { floorDepth } from "../../../../../src/front/Phaser/Game/MapEditor/MapLayer/FloorDepth";
import type { RailingEdge } from "../../../../../src/front/Phaser/Game/MapEditor/MapLayer/FloorRailings";
import { railingDepthY, railingShapes } from "../../../../../src/front/Phaser/Game/MapEditor/MapLayer/FloorRailings";

const edge = (x: number, y: number, side: RailingEdge["side"], level = 52): RailingEdge => ({ level, x, y, side });

/** A scene that records the textures made, the rectangles filled into them, and the images shown. */
function createScene() {
    const textures = new Map<string, { width: number; height: number; frames: Map<string, number[]> }>();
    const fills: number[][] = [];
    const images: {
        key: string;
        frame: string;
        x: number;
        y: number;
        depth: number;
        alpha: number;
        destroyed: boolean;
    }[] = [];
    const graphics = {
        fillStyle: () => graphics,
        fillRect: (x: number, y: number, width: number, height: number) => {
            fills.push([x, y, width, height]);
            return graphics;
        },
        destroy: vi.fn(),
    };
    const scene = {
        textures: {
            exists: (key: string) => textures.has(key),
            remove: (key: string) => textures.delete(key),
            addDynamicTexture: (key: string, width: number, height: number) => {
                const texture = { width, height, frames: new Map<string, number[]>() };
                textures.set(key, texture);
                const atlas = {
                    draw: () => atlas,
                    render: () => atlas,
                    add: (name: string, _source: number, x: number, y: number, w: number, h: number) =>
                        texture.frames.set(name, [x, y, w, h]),
                };
                return atlas;
            },
        },
        make: { graphics: () => graphics },
        add: {
            graphics: () => graphics,
            image: (x: number, y: number, key: string, frame: string) => {
                const image = {
                    key,
                    frame,
                    x,
                    y,
                    depth: 0,
                    alpha: 1,
                    destroyed: false,
                    setOrigin: () => handle,
                    setDepth: (depth: number) => {
                        image.depth = depth;
                        return handle;
                    },
                    setAlpha: (alpha: number) => {
                        image.alpha = alpha;
                        return handle;
                    },
                    destroy: () => {
                        image.destroyed = true;
                    },
                };
                const handle = image;
                images.push(image);
                return image;
            },
        },
    } as unknown as Phaser.Scene;
    return { scene, textures, fills, images };
}

describe("railingGroups", () => {
    it("groups the railings of a floor by line of the screen, with the rectangle they cover", () => {
        const edges = [edge(2, 3, "n"), edge(3, 3, "n"), edge(2, 3, "s")];
        const groups = railingGroups(edges, () => "upstairs");
        expect(groups).toHaveLength(2);
        const north = groups[0];
        expect(north.depthY).toBe(railingDepthY(edges[0]));
        expect(north.shapes).toEqual([...railingShapes(edges[0]), ...railingShapes(edges[1])]);
        expect([north.x, north.y, north.width, north.height]).toEqual([64, 96 - 52 - 13, 64, 13]);
    });
});

describe("packRailings", () => {
    it("places the drawings side by side, then on a new row, never overlapping", () => {
        const packed = packRailings(
            [
                { width: 60, height: 10 },
                { width: 30, height: 20 },
                { width: 50, height: 5 },
            ],
            100,
        );
        expect(packed?.places).toEqual([
            { x: 2, y: 2 },
            { x: 64, y: 2 },
            { x: 2, y: 24 },
        ]);
        expect(packed?.height).toBe(31);
    });

    it("gives up when a drawing is wider than the texture, or the texture would be too high", () => {
        expect(packRailings([{ width: 120, height: 10 }], 100)).toBeUndefined();
        expect(
            packRailings(
                [
                    { width: 60, height: 50 },
                    { width: 60, height: 50 },
                ],
                100,
                80,
            ),
        ).toBeUndefined();
    });
});

describe("FloorRailingsView", () => {
    const edges = [edge(2, 3, "n"), edge(3, 3, "n"), edge(2, 3, "s"), edge(10, 10, "o", 104)];
    const floorOf = (railing: RailingEdge) => (railing.level === 52 ? "first" : "second");

    it("draws every railing once into one texture and shows each line as an image of it, where and as deep", () => {
        const { scene, textures, fills, images } = createScene();
        new FloorRailingsView(scene).draw(edges, floorOf);
        expect(textures.size).toBe(1);
        expect(fills).toHaveLength(edges.flatMap((railing) => railingShapes(railing)).length);
        const groups = railingGroups(edges, floorOf);
        expect(images.map(({ x, y, depth }) => [x, y, depth])).toEqual(
            groups.map((group) => [group.x, group.y, floorDepth(group.level, group.depthY)]),
        );
        const [texture] = textures.values();
        expect(images.map(({ frame }) => texture.frames.get(frame)?.slice(2))).toEqual(
            groups.map((group) => [group.width, group.height]),
        );
    });

    it("fades the railings of a floor only", () => {
        const { scene, images } = createScene();
        const view = new FloorRailingsView(scene);
        view.draw(edges, floorOf);
        view.setAlpha("first", 0.4);
        expect(images.map(({ alpha }) => alpha)).toEqual([0.4, 0.4, 1]);
    });

    it("takes the former drawing and its texture away when the railings are drawn again", () => {
        const { scene, textures, images } = createScene();
        const view = new FloorRailingsView(scene);
        view.draw(edges, floorOf);
        view.draw(edges.slice(0, 1), floorOf);
        expect(textures.size).toBe(1);
        expect(images.filter(({ destroyed }) => !destroyed)).toHaveLength(1);
        view.destroy();
        expect(textures.size).toBe(0);
        expect(images.every(({ destroyed }) => destroyed)).toBe(true);
    });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type * as Phaser from "phaser";
import {
    FloorRailingsView,
    packRailings,
    railingGroups,
    railingLayers,
} from "../../../../../src/front/Phaser/Game/Floors/FloorRailingsView";
import { floorDepth } from "../../../../../src/front/Phaser/Game/MapEditor/MapLayer/FloorDepth";
import type { RailingEdge, RailingShape } from "../../../../../src/front/Phaser/Game/MapEditor/MapLayer/FloorRailings";
import { railingDepthY, railingShapes } from "../../../../../src/front/Phaser/Game/MapEditor/MapLayer/FloorRailings";

const edge = (x: number, y: number, side: RailingEdge["side"], level = 52): RailingEdge => ({ level, x, y, side });
const overlap = (a: RailingShape, b: RailingShape) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** A scene that records the textures made, the rectangles filled into them, and the images and shapes shown. */
function createScene(textureMade = true) {
    const textures = new Map<string, { width: number; height: number; frames: Map<string, number[]> }>();
    const fills: number[][] = [];
    const shown: { kind: string; depth: number; destroyed: boolean }[] = [];
    const listeners = new Map<string, () => void>();
    const images: {
        key: string;
        frame: string;
        x: number;
        y: number;
        depth: number;
        alpha: number;
        destroyed: boolean;
    }[] = [];
    const graphics = () => {
        const drawing = { kind: "graphics", depth: 0, destroyed: false };
        const handle = {
            fillStyle: () => handle,
            fillRect: (x: number, y: number, width: number, height: number) => {
                fills.push([x, y, width, height]);
                return handle;
            },
            setDepth: (depth: number) => {
                drawing.depth = depth;
                return handle;
            },
            destroy: vi.fn(() => {
                drawing.destroyed = true;
            }),
        };
        shown.push(drawing);
        return handle;
    };
    const scene = {
        textures: {
            exists: (key: string) => textures.has(key),
            remove: (key: string) => textures.delete(key),
            addDynamicTexture: (key: string, width: number, height: number) => {
                if (!textureMade) return null;
                const texture = { width, height, frames: new Map<string, number[]>() };
                textures.set(key, texture);
                const atlas = {
                    clear: () => atlas,
                    draw: () => atlas,
                    render: () => atlas,
                    add: (name: string, _source: number, x: number, y: number, w: number, h: number) =>
                        texture.frames.set(name, [x, y, w, h]),
                };
                return atlas;
            },
        },
        make: { graphics: () => graphics() },
        add: {
            graphics: () => graphics(),
            image: (x: number, y: number, key: string, frame: string) => {
                const image = {
                    key,
                    frame,
                    x,
                    y,
                    depth: 0,
                    alpha: 1,
                    destroyed: false,
                    setOrigin: () => image,
                    setDepth: (depth: number) => {
                        image.depth = depth;
                        return image;
                    },
                    setAlpha: (alpha: number) => {
                        image.alpha = alpha;
                        return image;
                    },
                    destroy: () => {
                        image.destroyed = true;
                    },
                };
                images.push(image);
                return image;
            },
        },
    } as unknown as Phaser.Scene;
    const context = {
        on: (event: string, listener: () => void) => listeners.set(event, listener),
        off: (event: string) => listeners.delete(event),
    };
    return { scene, context, listeners, textures, fills, images, shown };
}

describe("railingLayers", () => {
    it("puts each shape over every shape before it that it overlaps, never two overlapping shapes in a layer", () => {
        // A south railing then a west one on the same tile: the pane of the west one crosses the handrail of the south one.
        const shapes = [...railingShapes(edge(2, 3, "s")), ...railingShapes(edge(2, 3, "o"))];
        const layers = railingLayers(shapes);
        const layerOf = (shape: RailingShape) => layers.findIndex((layer) => layer.includes(shape));
        for (let a = 0; a < shapes.length; a++) {
            for (let b = a + 1; b < shapes.length; b++) {
                if (overlap(shapes[a], shapes[b])) expect(layerOf(shapes[a])).toBeLessThan(layerOf(shapes[b]));
            }
        }
        expect(layers.flat()).toHaveLength(shapes.length);
        expect(layers.length).toBeGreaterThan(2);
    });

    it("keeps the pane under its two handrails", () => {
        const [glass, top, foot] = railingShapes(edge(2, 3, "n"));
        expect(railingLayers([glass, top, foot])).toEqual([[glass], [top, foot]]);
    });
});

describe("railingGroups", () => {
    it("groups the railings of a floor by line of the screen, each in layers with the rectangle it covers", () => {
        const edges = [edge(2, 3, "n"), edge(3, 3, "n"), edge(2, 3, "s")];
        const groups = railingGroups(edges, () => "upstairs");
        expect(groups).toHaveLength(2);
        const north = groups[0];
        expect(north.depthY).toBe(railingDepthY(edges[0]));
        expect(north.shapes).toEqual([...railingShapes(edges[0]), ...railingShapes(edges[1])]);
        const [panes, rails] = north.layers;
        expect([panes.x, panes.y, panes.width, panes.height]).toEqual([64, 96 - 52 - 12, 64, 12]);
        expect([rails.x, rails.y, rails.width, rails.height]).toEqual([64, 96 - 52 - 13, 64, 13]);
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

    it("draws every layer once into one texture at its place, and shows it as an image where and as deep", () => {
        const { scene, textures, fills, images } = createScene();
        new FloorRailingsView(scene).draw(edges, floorOf);
        expect(textures.size).toBe(1);
        const [texture] = textures.values();
        const groups = railingGroups(edges, floorOf);
        const layers = groups.flatMap((group) =>
            group.layers.map((layer) => ({ layer, depth: floorDepth(group.level, group.depthY) })),
        );
        expect(images.map(({ x, y, depth }) => [x, y, depth])).toEqual(
            layers.map(({ layer, depth }) => [layer.x, layer.y, depth]),
        );
        // Each shape filled at its place in the texture: its frame there, shifted as the layer is.
        const expected = layers.flatMap(({ layer }, index) => {
            const [frameX, frameY, width, height] = texture.frames.get(images[index].frame) ?? [];
            expect([width, height]).toEqual([layer.width, layer.height]);
            return layer.shapes.map((shape) => [
                shape.x - layer.x + frameX,
                shape.y - layer.y + frameY,
                shape.width,
                shape.height,
            ]);
        });
        expect(fills).toEqual(expected);
    });

    it("fades the railings of a floor only", () => {
        const { scene, images } = createScene();
        const view = new FloorRailingsView(scene);
        view.draw(edges, floorOf);
        view.setAlpha("first", 0.4);
        const second = railingGroups(edges, floorOf).at(-1)?.layers.length ?? 0;
        expect(images.map(({ alpha }) => alpha)).toEqual([
            ...Array<number>(images.length - second).fill(0.4),
            ...Array<number>(second).fill(1),
        ]);
    });

    it("takes the former drawing and its texture away when the railings are drawn again", () => {
        const { scene, textures, images } = createScene();
        const view = new FloorRailingsView(scene);
        view.draw(edges, floorOf);
        view.draw(edges.slice(0, 1), floorOf);
        expect(textures.size).toBe(1);
        expect(images.filter(({ destroyed }) => !destroyed)).toHaveLength(2);
        view.destroy();
        expect(textures.size).toBe(0);
        expect(images.every(({ destroyed }) => destroyed)).toBe(true);
    });

    it("draws the texture again when the WebGL context is back, and stops listening once destroyed", () => {
        const { scene, context, listeners, fills } = createScene();
        const view = new FloorRailingsView(scene, context);
        view.draw(edges, floorOf);
        const once = fills.length;
        listeners.get("restorewebgl")?.();
        expect(fills).toHaveLength(2 * once);
        view.destroy();
        expect(listeners.size).toBe(0);
    });

    it("draws the railings as shapes, as before, when no texture can be made for them", () => {
        const { scene, images, shown, fills } = createScene(false);
        new FloorRailingsView(scene).draw(edges, floorOf);
        expect(images).toHaveLength(0);
        const groups = railingGroups(edges, floorOf);
        expect(shown.map(({ depth }) => depth)).toEqual(groups.map((group) => floorDepth(group.level, group.depthY)));
        expect(fills).toHaveLength(groups.flatMap((group) => group.shapes).length);
    });
});

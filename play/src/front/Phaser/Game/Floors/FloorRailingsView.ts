import * as Phaser from "phaser";
import { floorDepth } from "../MapEditor/MapLayer/FloorDepth";
import { railingDepthY, railingShapes } from "../MapEditor/MapLayer/FloorRailings";
import type { RailingEdge, RailingShape } from "../MapEditor/MapLayer/FloorRailings";

const GLASS = { color: 0x90d6f1, alpha: 0.35 };
const RAIL = { color: 0x2f3a48, alpha: 0.95 };

/** The width of the texture the railings are drawn in, and the most height it may take. */
const ATLAS_WIDTH = 2048;
const ATLAS_MAX_HEIGHT = 4096;
/** Empty pixels around each drawing in the texture, so that no drawing shows a sliver of its neighbour. */
const ATLAS_GAP = 2;

/** The rectangle of the map some shapes cover, in whole pixels. */
interface Area {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Shapes of a railing drawing that do not overlap one another, with the rectangle they cover. */
export interface RailingLayer extends Area {
    shapes: RailingShape[];
}

/**
 * The railings of one floor sorted at one line of the screen, as layers drawn one over the other (see railingLayers).
 */
export interface RailingGroup {
    floor: string;
    level: number;
    depthY: number;
    shapes: RailingShape[];
    layers: RailingLayer[];
}

function overlap(a: RailingShape, b: RailingShape): boolean {
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function areaOf(shapes: readonly RailingShape[]): Area {
    const x = Math.floor(Math.min(...shapes.map((shape) => shape.x)));
    const y = Math.floor(Math.min(...shapes.map((shape) => shape.y)));
    const right = Math.ceil(Math.max(...shapes.map((shape) => shape.x + shape.width)));
    const bottom = Math.ceil(Math.max(...shapes.map((shape) => shape.y + shape.height)));
    return { x, y, width: right - x, height: bottom - y };
}

/**
 * The shapes of a drawing in layers, each shape over every shape drawn before it that it overlaps. Within a layer no
 * two shapes overlap, so a layer drawn once into a texture and shown with the alpha of its floor gives each pixel what
 * filling its shapes one by one with that alpha gave, whatever the alpha (a handrail over its pane, a pane over the
 * end of a side railing). A whole drawing flattened at once would not: faded, a handrail lets more of the floor
 * through over its pane than it did.
 */
export function railingLayers(shapes: readonly RailingShape[]): RailingShape[][] {
    const layers: RailingShape[][] = [];
    const layerOf: number[] = [];
    shapes.forEach((shape, index) => {
        let layer = 0;
        for (let before = 0; before < index; before++) {
            if (overlap(shapes[before], shape)) layer = Math.max(layer, layerOf[before] + 1);
        }
        layerOf.push(layer);
        (layers[layer] ??= []).push(shape);
    });
    return layers;
}

/**
 * Places the drawings in rows of a texture of width `width`, each with a gap around it. Returns their places and the
 * height the texture needs, or undefined when one is wider than the texture or the texture would be higher than
 * `maxHeight`.
 */
export function packRailings(
    drawings: readonly Pick<Area, "width" | "height">[],
    width = ATLAS_WIDTH,
    maxHeight = ATLAS_MAX_HEIGHT,
): { places: { x: number; y: number }[]; height: number } | undefined {
    const places: { x: number; y: number }[] = [];
    let x = ATLAS_GAP;
    let y = ATLAS_GAP;
    let rowHeight = 0;
    for (const drawing of drawings) {
        if (drawing.width + 2 * ATLAS_GAP > width) return undefined;
        if (x + drawing.width + ATLAS_GAP > width) {
            x = ATLAS_GAP;
            y += rowHeight + ATLAS_GAP;
            rowHeight = 0;
        }
        places.push({ x, y });
        x += drawing.width + ATLAS_GAP;
        rowHeight = Math.max(rowHeight, drawing.height);
    }
    const height = y + rowHeight + ATLAS_GAP;
    return height > maxHeight ? undefined : { places, height };
}

/** The railings to draw, by floor and by line of the screen, each group in layers. */
export function railingGroups(edges: readonly RailingEdge[], floorOf: (edge: RailingEdge) => string): RailingGroup[] {
    const groups = new Map<string, RailingGroup>();
    for (const edge of edges) {
        const depthY = railingDepthY(edge);
        const floor = floorOf(edge);
        const key = `${floor}|${depthY}`;
        let group = groups.get(key);
        if (!group) {
            group = { floor, level: edge.level, depthY, shapes: [], layers: [] };
            groups.set(key, group);
        }
        group.shapes.push(...railingShapes(edge));
    }
    for (const group of groups.values()) {
        group.layers = railingLayers(group.shapes).map((shapes) => ({ shapes, ...areaOf(shapes) }));
    }
    return [...groups.values()];
}

function fillShapes(graphics: Phaser.GameObjects.Graphics, shapes: readonly RailingShape[], dx: number, dy: number) {
    for (const shape of shapes) {
        const style = shape.part === "glass" ? GLASS : RAIL;
        graphics.fillStyle(style.color, style.alpha);
        graphics.fillRect(shape.x + dx, shape.y + dy, shape.width, shape.height);
    }
}

/** What the view needs of its scene: images and shapes to add, and the textures of the game. */
type RailingScene = Pick<Phaser.Scene, "add" | "make" | "textures">;

/** Where the renderer tells that its WebGL context is back (absent from the scenes of some tests). */
interface ContextEvents {
    on(event: string, listener: () => void): unknown;
    off(event: string, listener: () => void): unknown;
}

let atlasCount = 0;

/**
 * The railings of the raised floors, drawn from their edges: nothing is placed on the map for them. One drawing per
 * floor and per line of the screen they are sorted at, so that a railing passes in front of whoever stands behind it
 * and behind whoever stands in front.
 *
 * The drawings are made once, by the graphics card, into one texture, and shown as images of it: drawn as shapes, the
 * thousands of rectangles of the railings of a large map were worked out again at every image, and each drawing made
 * the graphics card start a new batch of the images of the map. They are drawn again when the railings change, and
 * when the WebGL context comes back (a texture drawn into is empty then).
 */
export class FloorRailingsView {
    private drawings: { floor: string; drawing: Phaser.GameObjects.Image | Phaser.GameObjects.Graphics }[] = [];
    private atlas:
        | {
              key: string;
              texture: Phaser.Textures.DynamicTexture;
              layers: RailingLayer[];
              places: { x: number; y: number }[];
          }
        | undefined;
    private readonly context: ContextEvents | undefined;

    constructor(
        private readonly scene: RailingScene,
        context?: ContextEvents,
    ) {
        this.context = context;
        this.context?.on(Phaser.Renderer.Events.RESTORE_WEBGL, this.contextRestored);
    }

    /**
     * Draws the railings again, in place of the ones drawn before. `floorOf` names the floor each one belongs to
     * (the storey of one building): they show through with it.
     */
    public draw(edges: readonly RailingEdge[], floorOf: (edge: RailingEdge) => string): void {
        this.clear();
        const groups = railingGroups(edges, floorOf);
        if (groups.length === 0) return;
        const layers = groups.flatMap((group) => group.layers);
        const packed = packRailings(layers);
        const key = `floor-railings-${++atlasCount}`;
        const texture = packed ? this.scene.textures.addDynamicTexture(key, ATLAS_WIDTH, packed.height, false) : null;
        if (!packed || !texture) {
            // Too many railings for one texture: drawn as shapes, as before.
            for (const group of groups) {
                const graphics = this.scene.add.graphics().setDepth(floorDepth(group.level, group.depthY));
                fillShapes(graphics, group.shapes, 0, 0);
                this.drawings.push({ floor: group.floor, drawing: graphics });
            }
            return;
        }
        this.atlas = { key, texture, layers, places: packed.places };
        this.paintAtlas();
        let index = 0;
        for (const group of groups) {
            // The layers of a group at the same depth, in their order: the sort of the display list keeps it.
            for (const layer of group.layers) {
                const place = packed.places[index];
                texture.add(String(index), 0, place.x, place.y, layer.width, layer.height);
                const image = this.scene.add
                    .image(layer.x, layer.y, key, String(index))
                    .setOrigin(0, 0)
                    .setDepth(floorDepth(group.level, group.depthY));
                this.drawings.push({ floor: group.floor, drawing: image });
                index++;
            }
        }
    }

    /** Fills the shared texture with every layer, each at its place. */
    private paintAtlas(): void {
        if (!this.atlas) return;
        const { texture, layers, places } = this.atlas;
        const graphics = this.scene.make.graphics({}, false);
        layers.forEach((layer, index) => {
            fillShapes(graphics, layer.shapes, places[index].x - layer.x, places[index].y - layer.y);
        });
        texture.clear().draw(graphics, 0, 0).render();
        graphics.destroy();
    }

    private readonly contextRestored = (): void => {
        this.paintAtlas();
    };

    /** The railings of a floor show through with it. */
    public setAlpha(floor: string, alpha: number): void {
        for (const { floor: drawn, drawing } of this.drawings) {
            if (drawn === floor) drawing.setAlpha(alpha);
        }
    }

    public clear(): void {
        for (const { drawing } of this.drawings) drawing.destroy();
        this.drawings = [];
        if (this.atlas && this.scene.textures.exists(this.atlas.key)) this.scene.textures.remove(this.atlas.key);
        this.atlas = undefined;
    }

    public destroy(): void {
        this.clear();
        this.context?.off(Phaser.Renderer.Events.RESTORE_WEBGL, this.contextRestored);
    }
}
// essai CI

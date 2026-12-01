import type * as Phaser from "phaser";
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

/** The railings of one floor sorted at one line of the screen, and the rectangle of the map they cover. */
export interface RailingGroup {
    floor: string;
    level: number;
    depthY: number;
    shapes: RailingShape[];
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Where a group of railings is drawn in the shared texture. */
export interface RailingPlace {
    x: number;
    y: number;
}

/**
 * Places the drawings of the groups in rows of a texture of width `width`, each with a gap around it. Returns their
 * places and the height the texture needs, or undefined when one is wider than the texture or the texture would be
 * higher than `maxHeight`.
 */
export function packRailings(
    groups: readonly Pick<RailingGroup, "width" | "height">[],
    width = ATLAS_WIDTH,
    maxHeight = ATLAS_MAX_HEIGHT,
): { places: RailingPlace[]; height: number } | undefined {
    const places: RailingPlace[] = [];
    let x = ATLAS_GAP;
    let y = ATLAS_GAP;
    let rowHeight = 0;
    for (const group of groups) {
        if (group.width + 2 * ATLAS_GAP > width) return undefined;
        if (x + group.width + ATLAS_GAP > width) {
            x = ATLAS_GAP;
            y += rowHeight + ATLAS_GAP;
            rowHeight = 0;
        }
        places.push({ x, y });
        x += group.width + ATLAS_GAP;
        rowHeight = Math.max(rowHeight, group.height);
    }
    const height = y + rowHeight + ATLAS_GAP;
    return height > maxHeight ? undefined : { places, height };
}

/** The railings to draw, by floor and by line of the screen, with the rectangle of the map each group covers. */
export function railingGroups(
    edges: readonly RailingEdge[],
    floorOf: (edge: RailingEdge) => string,
): RailingGroup[] {
    const groups = new Map<string, RailingGroup>();
    for (const edge of edges) {
        const depthY = railingDepthY(edge);
        const floor = floorOf(edge);
        const key = `${floor}|${depthY}`;
        let group = groups.get(key);
        if (!group) {
            group = { floor, level: edge.level, depthY, shapes: [], x: 0, y: 0, width: 0, height: 0 };
            groups.set(key, group);
        }
        group.shapes.push(...railingShapes(edge));
    }
    for (const group of groups.values()) {
        const left = Math.floor(Math.min(...group.shapes.map((shape) => shape.x)));
        const top = Math.floor(Math.min(...group.shapes.map((shape) => shape.y)));
        const right = Math.ceil(Math.max(...group.shapes.map((shape) => shape.x + shape.width)));
        const bottom = Math.ceil(Math.max(...group.shapes.map((shape) => shape.y + shape.height)));
        group.x = left;
        group.y = top;
        group.width = right - left;
        group.height = bottom - top;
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

let atlasCount = 0;

/**
 * The railings of the raised floors, drawn from their edges: nothing is placed on the map for them. One drawing per
 * floor and per line of the screen they are sorted at, so that a railing passes in front of whoever stands behind it
 * and behind whoever stands in front.
 *
 * The drawings are made once, by the graphics card, into one texture, and shown as images of it: drawn as shapes, the
 * thousands of rectangles of the railings of a large map were worked out again at every image, and each drawing made
 * the graphics card start a new batch of the images of the map. They are drawn again only when the railings change.
 */
export class FloorRailingsView {
    private drawings: { floor: string; drawing: Phaser.GameObjects.Image | Phaser.GameObjects.Graphics }[] = [];
    private atlasKey: string | undefined;

    constructor(private readonly scene: Pick<Phaser.Scene, "add" | "make" | "textures">) {}

    /**
     * Draws the railings again, in place of the ones drawn before. `floorOf` names the floor each one belongs to
     * (the storey of one building): they show through with it.
     */
    public draw(edges: readonly RailingEdge[], floorOf: (edge: RailingEdge) => string): void {
        this.clear();
        const groups = railingGroups(edges, floorOf);
        if (groups.length === 0) return;
        const packed = packRailings(groups);
        const key = `floor-railings-${++atlasCount}`;
        const atlas = packed ? this.scene.textures.addDynamicTexture(key, ATLAS_WIDTH, packed.height, false) : null;
        if (!packed || !atlas) {
            // Too many railings for one texture: drawn as shapes, as before.
            for (const group of groups) {
                const graphics = this.scene.add.graphics().setDepth(floorDepth(group.level, group.depthY));
                fillShapes(graphics, group.shapes, 0, 0);
                this.drawings.push({ floor: group.floor, drawing: graphics });
            }
            return;
        }
        this.atlasKey = key;
        const graphics = this.scene.make.graphics({}, false);
        groups.forEach((group, index) => {
            const place = packed.places[index];
            fillShapes(graphics, group.shapes, place.x - group.x, place.y - group.y);
        });
        atlas.draw(graphics, 0, 0).render();
        graphics.destroy();
        groups.forEach((group, index) => {
            const place = packed.places[index];
            atlas.add(String(index), 0, place.x, place.y, group.width, group.height);
            const image = this.scene.add
                .image(group.x, group.y, key, String(index))
                .setOrigin(0, 0)
                .setDepth(floorDepth(group.level, group.depthY));
            this.drawings.push({ floor: group.floor, drawing: image });
        });
    }

    /** The railings of a floor show through with it. */
    public setAlpha(floor: string, alpha: number): void {
        for (const { floor: drawn, drawing } of this.drawings) {
            if (drawn === floor) drawing.setAlpha(alpha);
        }
    }

    public clear(): void {
        for (const { drawing } of this.drawings) drawing.destroy();
        this.drawings = [];
        if (this.atlasKey !== undefined && this.scene.textures.exists(this.atlasKey)) {
            this.scene.textures.remove(this.atlasKey);
        }
        this.atlasKey = undefined;
    }

    public destroy(): void {
        this.clear();
    }
}

import type { Entity } from "../../ECS/Entity";
import type { GameScene } from "../GameScene";

const ON_COLOUR = 0x4ade80;
const OFF_COLOUR = 0x6b7280;
const RADIUS = 2;
/** The step of the outline of the dot, as a share of a turn: eight sides. */
const DOT_STEP = 1 / 8;
/** From the top-right corner of the image of the switch. */
const INSET = 4;
/** The side of the texture a dot is drawn in, its centre in the middle: room for the dot and its outline. */
const DOT_TEXTURE_SIZE = 8;

/** What drawing a dot needs of the scene: the textures of the game, and a circle and an image to add. */
type DotScene = Pick<GameScene, "textures" | "add">;

/**
 * The texture of a dot of this colour, drawn once for the game. The dot is the circle it always was (eight sides, a
 * dark outline), drawn by the graphics card into a texture rather than on the map: an image is drawn with the images
 * of the map, where a circle between two of them made the graphics card start a new batch of them, twice (its fill,
 * then its outline). Three dozen switches made the map seen from far take about a third longer to draw.
 */
function dotTexture(scene: DotScene, colour: number): string {
    const key = `switch-indicator-dot-${colour.toString(16)}`;
    if (scene.textures.exists(key)) return key;
    const texture = scene.textures.addDynamicTexture(key, DOT_TEXTURE_SIZE, DOT_TEXTURE_SIZE);
    const dot = scene.add.circle(0, 0, RADIUS, colour).setIterations(DOT_STEP).setStrokeStyle(1, 0x111827, 0.8);
    texture?.draw(dot, DOT_TEXTURE_SIZE / 2, DOT_TEXTURE_SIZE / 2).render();
    dot.destroy();
    return key;
}

/** The small light of a switch: green while one of the objects it commands is on, grey otherwise. */
export class SwitchIndicator {
    private readonly dot: Phaser.GameObjects.Image;
    private readonly onKey: string;
    private readonly offKey: string;
    private lit: boolean | undefined;
    private key = "";

    constructor(scene: DotScene) {
        this.onKey = dotTexture(scene, ON_COLOUR);
        this.offKey = dotTexture(scene, OFF_COLOUR);
        this.dot = scene.add.image(0, 0, this.offKey);
    }

    /** Follows the switch and shows whether a target is on. True when something changed on the screen. */
    public update(entity: Entity, lit: boolean): boolean {
        const x = entity.x + entity.displayWidth - INSET;
        // On the switch where it is drawn: lower in a hollow of a relief seen in 3/4, higher on a mount.
        const y = entity.y + INSET + entity.getGroundDrop();
        const key = `${x},${y},${entity.depth},${entity.visible}`;
        if (key === this.key && lit === this.lit) {
            return false;
        }
        this.key = key;
        this.lit = lit;
        this.dot
            .setPosition(x, y)
            .setDepth(entity.depth + 0.1)
            .setVisible(entity.visible)
            .setTexture(lit ? this.onKey : this.offKey);
        return true;
    }

    public destroy(): void {
        this.dot.destroy();
    }
}

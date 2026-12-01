import * as Phaser from "phaser";
import type { Entity } from "../../ECS/Entity";
import type { GameScene } from "../GameScene";

const ON_COLOUR = 0x4ade80;
const OFF_COLOUR = 0x6b7280;
const RADIUS = 2;
/** The step of the outline of the dot, as a share of a turn: eight sides. */
const DOT_STEP = 1 / 8;
/** From the top-right corner of the image of the switch. */
const INSET = 4;
/**
 * The dot is drawn into its texture this many times larger, and its image shown as much smaller: odd, so that the
 * centre of each pixel of the screen falls on the centre of a pixel of the texture at the zoom of the game.
 */
const SUPERSAMPLING = 9;
/** The side of the area a dot is drawn in, in map pixels, its centre in the middle: room for the dot and its outline. */
const DOT_AREA = 8;

/** Where the renderer tells that its WebGL context is back. */
interface ContextEvents {
    on(event: string, listener: () => void): unknown;
    off(event: string, listener: () => void): unknown;
}

/**
 * What drawing a dot needs of the scene: the textures of the game, a circle and an image to add, and the renderer
 * (absent from the scenes of some tests).
 */
type DotScene = Pick<GameScene, "textures" | "add"> & { sys?: { game?: { renderer?: ContextEvents } } };

/**
 * Draws the dot of this colour into its texture: the circle it always was (eight sides, a dark outline), drawn by the
 * graphics card into a texture rather than on the map. An image is drawn with the images of the map, where a circle
 * between two of them made the graphics card start a new batch of them, twice (its fill, then its outline): three
 * dozen switches made the map seen from far take about a third longer to draw.
 *
 * The circle is drawn nine times larger and its image shown nine times smaller: each pixel of the screen then shows
 * what the circle covers at its centre, as when the circle was drawn on the map, at the zoom of the game and close to
 * it zoomed in or out (a texture of the size of the dot, magnified, made a smaller and darker block of it).
 */
function paintDot(scene: DotScene, texture: Phaser.Textures.DynamicTexture, colour: number): void {
    const dot = scene.add
        .circle(0, 0, RADIUS * SUPERSAMPLING, colour)
        .setIterations(DOT_STEP)
        .setStrokeStyle(SUPERSAMPLING, 0x111827, 0.8);
    const centre = (DOT_AREA * SUPERSAMPLING) / 2;
    texture.clear().draw(dot, centre, centre).render();
    dot.destroy();
}

function dotKey(colour: number): string {
    return `switch-indicator-dot-x${SUPERSAMPLING}-${colour.toString(16)}`;
}

/** The texture of the dot of this colour, drawn once for the game. */
function dotTexture(scene: DotScene, colour: number): string {
    const key = dotKey(colour);
    if (scene.textures.exists(key)) return key;
    const side = DOT_AREA * SUPERSAMPLING;
    const texture = scene.textures.addDynamicTexture(key, side, side, false);
    if (texture) paintDot(scene, texture, colour);
    return key;
}

/** The small light of a switch: green while one of the objects it commands is on, grey otherwise. */
export class SwitchIndicator {
    private readonly dot: Phaser.GameObjects.Image;
    private readonly onKey: string;
    private readonly offKey: string;
    private lit: boolean | undefined;
    private key = "";
    private readonly context: ContextEvents | undefined;

    constructor(private readonly scene: DotScene) {
        this.onKey = dotTexture(scene, ON_COLOUR);
        this.offKey = dotTexture(scene, OFF_COLOUR);
        this.dot = scene.add.image(0, 0, this.offKey).setScale(1 / SUPERSAMPLING);
        this.context = scene.sys?.game?.renderer;
        this.context?.on(Phaser.Renderer.Events.RESTORE_WEBGL, this.contextRestored);
    }

    /** A texture drawn into is empty once the WebGL context is back: the dots are drawn again. */
    private readonly contextRestored = (): void => {
        for (const colour of [ON_COLOUR, OFF_COLOUR]) {
            const texture = this.scene.textures.get(dotKey(colour));
            if (texture instanceof Phaser.Textures.DynamicTexture) paintDot(this.scene, texture, colour);
        }
    };

    /** Follows the switch and shows whether a target is on. True when something changed on the screen. */
    public update(
        entity: Pick<Entity, "x" | "y" | "displayWidth" | "depth" | "visible" | "getGroundDrop">,
        lit: boolean,
    ): boolean {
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
        this.context?.off(Phaser.Renderer.Events.RESTORE_WEBGL, this.contextRestored);
    }
}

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
/** The side of the texture a dot is drawn in, its centre in the middle: room for the dot and its outline. */
const DOT_TEXTURE_SIZE = 8;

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
 * dozen switches made the map seen from far take about a third longer to draw. At the zoom of the game the image is
 * the circle to the pixel; seen from far, the texture is scaled down instead of the circle, a pixel of a dot may differ.
 */
function paintDot(scene: DotScene, texture: Phaser.Textures.DynamicTexture, colour: number): void {
    const dot = scene.add.circle(0, 0, RADIUS, colour).setIterations(DOT_STEP).setStrokeStyle(1, 0x111827, 0.8);
    texture
        .clear()
        .draw(dot, DOT_TEXTURE_SIZE / 2, DOT_TEXTURE_SIZE / 2)
        .render();
    dot.destroy();
}

function dotKey(colour: number): string {
    return `switch-indicator-dot-${colour.toString(16)}`;
}

/** The texture of the dot of this colour, drawn once for the game. */
function dotTexture(scene: DotScene, colour: number): string {
    const key = dotKey(colour);
    if (scene.textures.exists(key)) return key;
    const texture = scene.textures.addDynamicTexture(key, DOT_TEXTURE_SIZE, DOT_TEXTURE_SIZE);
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
        this.dot = scene.add.image(0, 0, this.offKey);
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
        this.context?.off(Phaser.Renderer.Events.RESTORE_WEBGL, this.contextRestored);
    }
}

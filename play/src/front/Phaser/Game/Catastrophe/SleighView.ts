import * as Phaser from "phaser";
import * as Sentry from "@sentry/svelte";
import type { CatastropheMessage } from "@workadventure/messages";
import { DEPTH_FAR_FOG_INDEX } from "../DepthIndexes";
import {
    SLEIGH_FRAME_HEIGHT,
    SLEIGH_FRAME_WIDTH,
    SLEIGH_FRAMES,
    SLEIGH_TAIL,
    SPARKLE_SIZE,
    sleighFramePixels,
    sparklePixels,
} from "./SleighArtwork";
import { SleighBells, sleighBellsFade, sleighBellsHearing, sleighBellsPan } from "./SleighBells";
import { SleighReceiver } from "./SleighReceiver";

const TEAM_TEXTURE = "sleigh-team";
const SPARKLE_TEXTURE = "sleigh-sparkle";
/** The team is shown this many times its drawing: a pixel of the drawing is a square of this many map pixels. */
const SCALE = 3;
/** How high over its shadow the team flies (map pixels): over the roofs, and it bobs a little. */
const LIFT_PX = 160;
const BOB_PX = 6;
const BOB_MS = 1600;
/** One image of the gallop lasts this long (ms): the same image for everyone, on the clock of the server. */
const GALLOP_MS = 110;
/**
 * Over the roofs, the night veil, the lights of the lamps and the fog of the buildings seen from far (the team is seen
 * at night, its colours as by day: a show), under the padlocks of the doors and the bubbles of the conversations. The
 * sparkles just under it.
 */
const TEAM_DEPTH = DEPTH_FAR_FOG_INDEX + 5;
const SPARKLE_DEPTH = DEPTH_FAR_FOG_INDEX + 4;
/** The shadow lies on the ground, with the shadows of what walks (SkyMovingShadows, 0.72), under the avatars. */
const SHADOW_DEPTH = 0.73;
const SHADOW_ALPHA = 0.3;
/** Seen on the ground from above at a slant, the shadow is flatter than the team. */
const SHADOW_FLATTEN = 0.6;
/** A sparkle leaves the back of the sleigh every this many ms, and twinkles for this long. */
const SPARKLE_EVERY_MS = 35;
const SPARKLE_LIFE_MS = 1100;
const SPARKLES = Math.ceil(SPARKLE_LIFE_MS / SPARKLE_EVERY_MS) + 2;
/** How fast a sparkle falls (map pixels a second), and how far it drifts aside at most. */
const SPARKLE_FALL = 28;
const SPARKLE_DRIFT = 18;

interface Sparkle {
    image: Phaser.GameObjects.Image;
    bornAt: number;
    x: number;
    y: number;
    drift: number;
}

export interface SleighViewOptions {
    /** Where the avatar of this player is (its feet), to hear the bells; undefined before it is placed. */
    listener: () => { x: number; y: number } | undefined;
    /** How loud the bells may be (the weather volume, 0 when the sounds are cut). */
    bellsVolume: () => number;
    /** A recording of the passing sleigh, served apart from the code (SLEIGH_SOUND_URL); the made bells without. */
    recordingUrl?: string;
    /** Whether the team is drawn: its own switch of the effects, never in Basique nor in the map editor. */
    shown: () => boolean;
    reducedMotion: () => boolean;
    /** How long the sleigh still flies (s), undefined while none flies: for the panel. */
    tellSecondsLeft: (seconds: number | undefined) => void;
}

/**
 * The sleigh of the room, flying over the map: the team (sleigh, driver, six reindeer) in pixel art, high over its
 * shadow on the ground, a trail of sparkles behind it, and its bells, louder as it passes closer to the avatar. All of
 * it from where the sleigh is on the clock of the server: every browser sees and hears it at the same place.
 */
export class SleighView {
    private readonly receiver: SleighReceiver;
    private readonly bells: SleighBells;
    private team: Phaser.GameObjects.Image | undefined;
    private shadow: Phaser.GameObjects.Image | undefined;
    private readonly sparkles: Sparkle[] = [];
    private lastSparkleAt = Number.NEGATIVE_INFINITY;
    private lastSecondsLeft: number | undefined;
    private drawn = false;
    private broken = false;
    private luck = 1;

    constructor(
        private readonly scene: Phaser.Scene & { markDirty(): void },
        private readonly options: SleighViewOptions,
    ) {
        this.receiver = new SleighReceiver((sleigh) => {
            // The twinkles of each flight are the same for everyone.
            this.luck = (sleigh?.seed ?? 1) || 1;
        });
        this.bells = new SleighBells(scene.sound, scene.cache.audio, options.recordingUrl);
    }

    public report(message: CatastropheMessage): void {
        this.receiver.report(message);
    }

    /**
     * At every image. A failure must never escape: it would stop the loop of the game (a blue page). It is reported
     * once, and the sleigh stays unseen and unheard for the scene.
     */
    public update(time: number): void {
        if (this.broken) return;
        try {
            this.refresh(time);
        } catch (error) {
            this.broken = true;
            Sentry.captureException(error);
            console.error("The sleigh cannot be shown", error);
            this.bells.update(0, 0);
            this.hide();
        }
    }

    private refresh(time: number): void {
        const now = this.receiver.current();
        const secondsLeft = now ? this.receiver.secondsLeft() : undefined;
        if (secondsLeft !== this.lastSecondsLeft) {
            this.lastSecondsLeft = secondsLeft;
            this.options.tellSecondsLeft(secondsLeft);
        }
        if (!now) {
            this.bells.update(0, 0);
            this.hide();
            return;
        }
        const { sleigh, place, serverNow } = now;
        // Its bells, from the point of the ground under it.
        const listener = this.options.listener();
        const volume = this.options.bellsVolume();
        const passage = { id: sleigh.id, elapsedMs: serverNow - sleigh.startedAt };
        if (listener && volume > 0) {
            const distance = Math.hypot(place.x - listener.x, place.y - listener.y);
            this.bells.update(
                volume * sleighBellsHearing(distance) * sleighBellsFade(place.progress),
                sleighBellsPan(place.x - listener.x),
                passage,
            );
        } else this.bells.update(0, 0, passage);

        if (!this.options.shown()) {
            this.hide();
            return;
        }
        this.ensureObjects();
        const team = this.team;
        const shadow = this.shadow;
        if (!team || !shadow) return;
        const reduced = this.options.reducedMotion();
        const left = place.dirX < 0;
        const bob = reduced ? 0 : Math.round(Math.sin((serverNow / BOB_MS) * 2 * Math.PI) * BOB_PX);
        const frame = reduced ? 0 : Math.floor(serverNow / GALLOP_MS) % SLEIGH_FRAMES;
        const x = Math.round(place.x);
        const groundY = Math.round(place.y);
        const y = groundY - LIFT_PX + bob;
        team.setPosition(x, y).setFrame(frame).setFlipX(left).setVisible(true);
        shadow
            .setPosition(x, groundY)
            .setFrame(SLEIGH_FRAMES + frame)
            .setFlipX(left)
            .setVisible(true);
        this.stepSparkles(time, reduced, {
            x: x + (SLEIGH_TAIL.x - SLEIGH_FRAME_WIDTH / 2) * SCALE * (left ? -1 : 1),
            y: y + (SLEIGH_TAIL.y - SLEIGH_FRAME_HEIGHT / 2) * SCALE,
        });
        this.drawn = true;
        // The game only renders dirty scenes: it flies at every image.
        this.scene.markDirty();
    }

    private stepSparkles(time: number, reduced: boolean, tail: { x: number; y: number }): void {
        if (!reduced && time - this.lastSparkleAt >= SPARKLE_EVERY_MS) {
            this.lastSparkleAt = time;
            const sparkle = this.sparkles.find((candidate) => !candidate.image.visible) ?? this.newSparkle();
            if (sparkle) {
                sparkle.bornAt = time;
                sparkle.x = tail.x + (this.random() - 0.5) * 10;
                sparkle.y = tail.y + (this.random() - 0.5) * 10;
                sparkle.drift = (this.random() - 0.5) * 2 * SPARKLE_DRIFT;
                sparkle.image.setVisible(true);
            }
        }
        for (const sparkle of this.sparkles) {
            if (!sparkle.image.visible) continue;
            const age = (time - sparkle.bornAt) / SPARKLE_LIFE_MS;
            if (age >= 1 || age < 0) {
                sparkle.image.setVisible(false);
                continue;
            }
            // It twinkles as it fades, and falls a little.
            const twinkle = 0.6 + 0.4 * Math.abs(Math.sin(age * 14 + sparkle.drift));
            sparkle.image
                .setPosition(
                    Math.round(sparkle.x + sparkle.drift * age),
                    Math.round(sparkle.y + (SPARKLE_FALL * age * SPARKLE_LIFE_MS) / 1000),
                )
                .setAlpha((1 - age) * twinkle)
                .setScale(age < 0.5 ? 2 : 1);
        }
    }

    private newSparkle(): Sparkle | undefined {
        if (this.sparkles.length >= SPARKLES) return undefined;
        const image = this.scene.add
            .image(0, 0, SPARKLE_TEXTURE)
            .setDepth(SPARKLE_DEPTH)
            .setBlendMode(Phaser.BlendModes.ADD)
            .setVisible(false);
        const sparkle = { image, bornAt: 0, x: 0, y: 0, drift: 0 };
        this.sparkles.push(sparkle);
        return sparkle;
    }

    /** The luck of the trail of this flight (mulberry32 on its seed). */
    private random(): number {
        this.luck = (this.luck + 0x6d2b79f5) >>> 0;
        let t = this.luck;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    /** The texture of the team (its images, then their shadows) and of a sparkle, painted once for the game. */
    private ensureTextures(): void {
        const textures = this.scene.textures;
        if (!textures.exists(TEAM_TEXTURE)) {
            const texture = textures.createCanvas(
                TEAM_TEXTURE,
                SLEIGH_FRAME_WIDTH * SLEIGH_FRAMES,
                SLEIGH_FRAME_HEIGHT * 2,
            );
            if (!texture) throw new Error("no canvas for the sleigh");
            const context = texture.getContext();
            for (const shadow of [false, true]) {
                for (let frame = 0; frame < SLEIGH_FRAMES; frame++) {
                    const x = frame * SLEIGH_FRAME_WIDTH;
                    const y = shadow ? SLEIGH_FRAME_HEIGHT : 0;
                    const pixels = sleighFramePixels(frame, shadow);
                    context.putImageData(new ImageData(pixels, SLEIGH_FRAME_WIDTH, SLEIGH_FRAME_HEIGHT), x, y);
                    texture.add((shadow ? SLEIGH_FRAMES : 0) + frame, 0, x, y, SLEIGH_FRAME_WIDTH, SLEIGH_FRAME_HEIGHT);
                }
            }
            texture.refresh();
        }
        if (!textures.exists(SPARKLE_TEXTURE)) {
            const texture = textures.createCanvas(SPARKLE_TEXTURE, SPARKLE_SIZE, SPARKLE_SIZE);
            if (!texture) throw new Error("no canvas for the sparkles of the sleigh");
            texture.getContext().putImageData(new ImageData(sparklePixels(), SPARKLE_SIZE, SPARKLE_SIZE), 0, 0);
            texture.refresh();
        }
    }

    private ensureObjects(): void {
        if (this.team && this.shadow) return;
        this.ensureTextures();
        this.team = this.scene.add.image(0, 0, TEAM_TEXTURE, 0).setScale(SCALE).setDepth(TEAM_DEPTH).setVisible(false);
        this.shadow = this.scene.add
            .image(0, 0, TEAM_TEXTURE, SLEIGH_FRAMES)
            .setScale(SCALE, SCALE * SHADOW_FLATTEN)
            .setDepth(SHADOW_DEPTH)
            .setAlpha(SHADOW_ALPHA)
            .setVisible(false);
    }

    private hide(): void {
        if (!this.drawn) return;
        this.drawn = false;
        this.team?.setVisible(false);
        this.shadow?.setVisible(false);
        for (const sparkle of this.sparkles) sparkle.image.setVisible(false);
        this.scene.markDirty();
    }

    public destroy(): void {
        this.receiver.destroy();
        this.bells.destroy();
        this.team?.destroy();
        this.shadow?.destroy();
        for (const sparkle of this.sparkles) sparkle.image.destroy();
        this.sparkles.length = 0;
        this.team = undefined;
        this.shadow = undefined;
    }
}

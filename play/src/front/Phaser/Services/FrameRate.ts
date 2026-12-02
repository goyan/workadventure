import type { Readable } from "svelte/store";

/** The images a second a player may choose: the game is stepped and drawn at most this often. */
export const FRAME_RATE_LIMITS = ["30", "60", "unlimited"] as const;
export type FrameRateLimit = (typeof FRAME_RATE_LIMITS)[number];
export const DEFAULT_FRAME_RATE_LIMIT: FrameRateLimit = "60";

/**
 * How early a frame of the browser may come and still step the game. The frames of the browser come at the rate of the
 * screen, a little early or late: on a 120 Hz screen limited to 60, two of its frames make 16.66 ms, not 16.67.
 */
const EARLY_FRAME_MS = 2;

/** The images a second the game is stepped at (0: as often as the browser draws): the limit chosen. */
export function framesPerSecondOf(limit: FrameRateLimit): number {
    return limit === "unlimited" ? 0 : Number(limit);
}

/**
 * Lets through the frames of the browser that step the game, at most `framesPerSecond` a second. The time of the frames
 * let aside is not lost: the next step is given all the time since the last one, so the game moves as far as before,
 * in fewer steps. A frame late does not make the next ones come early (no catching up).
 */
export class FrameGate {
    private framesPerSecond = 0;
    private nextAt = Number.NEGATIVE_INFINITY;
    private pending = 0;

    /** Changes the rate (0: every frame); the next frame steps the game. */
    public setFramesPerSecond(framesPerSecond: number): void {
        if (framesPerSecond === this.framesPerSecond) return;
        this.framesPerSecond = framesPerSecond;
        this.nextAt = Number.NEGATIVE_INFINITY;
    }

    public getFramesPerSecond(): number {
        return this.framesPerSecond;
    }

    /**
     * Called at each frame of the browser (`time` and `delta` of Phaser's clock): the time to step the game by, or
     * undefined when this frame does not step it.
     */
    public pass(time: number, delta: number): number | undefined {
        this.pending += delta;
        if (this.framesPerSecond > 0) {
            if (time < this.nextAt - EARLY_FRAME_MS) return undefined;
            const interval = 1000 / this.framesPerSecond;
            const next = this.nextAt + interval;
            // Behind (a long frame, or the first one): the next step a whole interval from now.
            this.nextAt = next > time ? next : time + interval;
        }
        const stepped = this.pending;
        this.pending = 0;
        return stepped;
    }
}

/** What is told the rate of the game: the Game (see Game.setFramesPerSecond). */
export interface FrameRateTarget {
    setFramesPerSecond(framesPerSecond: number): void;
}

/**
 * Keeps the rate of the game to the limit chosen. A hidden page is left without a limit, as before: the browser no longer
 * draws it, and the game is paused by Phaser.
 * Returns a function that stops it.
 */
export function startFrameRateControl(
    target: FrameRateTarget,
    limit: Readable<FrameRateLimit>,
    win: Window = window,
): () => void {
    const doc = win.document;
    let chosen: FrameRateLimit = DEFAULT_FRAME_RATE_LIMIT;
    const apply = (): void => {
        // Hidden: no limit, as before (the boot of a window opened in the background is clocked by hand, see
        // BackgroundBootPump).
        const visible = doc.visibilityState === "visible";
        target.setFramesPerSecond(visible ? framesPerSecondOf(chosen) : 0);
    };
    const unsubscribe = limit.subscribe((value) => {
        chosen = value;
        apply();
    });
    doc.addEventListener("visibilitychange", apply);
    return () => {
        unsubscribe();
        doc.removeEventListener("visibilitychange", apply);
    };
}

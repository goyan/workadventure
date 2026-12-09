import type { Readable } from "svelte/store";

/** The images a second a player may choose: the game is stepped and drawn at most this often. */
export const FRAME_RATE_LIMITS = ["30", "60", "unlimited"] as const;
export type FrameRateLimit = (typeof FRAME_RATE_LIMITS)[number];
export const DEFAULT_FRAME_RATE_LIMIT: FrameRateLimit = "60";

/** Images a second while the window is shown but another window (or another application) has the focus. */
export const UNFOCUSED_FRAMES_PER_SECOND = 10;

/**
 * How early a frame of the browser may come and still step the game. The frames of the browser come at the rate of the
 * screen, a little early or late: on a 120 Hz screen limited to 60, two of its frames make 16.66 ms, not 16.67.
 */
const EARLY_FRAME_MS = 2;

/** How often the focus is read again: no event tells the window when the focus goes from another window to an iframe. */
const FOCUS_CHECK_MS = 500;

/**
 * The images a second the game is stepped at (0: as often as the browser draws): the limit chosen, or fewer while the
 * player looks at another window.
 */
export function framesPerSecondOf(limit: FrameRateLimit, unfocused: boolean): number {
    const chosen = limit === "unlimited" ? 0 : Number(limit);
    if (!unfocused) return chosen;
    return chosen === 0 ? UNFOCUSED_FRAMES_PER_SECOND : Math.min(chosen, UNFOCUSED_FRAMES_PER_SECOND);
}

/**
 * Lets through the frames of the browser that step the game, at most `framesPerSecond` a second. The time of the frames
 * let aside is not lost: the next step is given all the time since the last one, so the game moves as far as before,
 * in fewer steps. A frame late does not make the next ones come early (no catching up), and a frame a little early
 * sets the next ones from it (no drift).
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
     * The next frame steps the game, whatever the rate; the following ones are an interval from it. For a canvas
     * resized between two steps: resizing empties its drawing buffer, which the browser shows (black) until the game
     * draws again, a whole interval later at 30 or 10 a second.
     */
    public passNext(): void {
        this.nextAt = Number.NEGATIVE_INFINITY;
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
            // Early (a screen a little faster than the limit): the next step an interval from this frame, or the
            // advance would build up until a frame is let aside (a step of 33 ms at 60). Behind (a long frame, or the
            // first one): an interval from now too, without catching up. On time: the next one an interval later.
            this.nextAt = time < this.nextAt || next <= time ? time + interval : next;
        }
        const stepped = this.pending;
        this.pending = 0;
        return stepped;
    }
}

/** What the rate of the game reads of the page: the window and its document (narrowed, so that a test can give its own). */
export interface FocusDocument extends EventTarget {
    hasFocus(): boolean;
    readonly visibilityState: DocumentVisibilityState;
    readonly activeElement: { readonly tagName: string; readonly isConnected: boolean } | null;
}
export interface FocusWindow extends EventTarget {
    readonly document: FocusDocument;
}

/** What is told the rate of the game: the Game (see Game.setFramesPerSecond). */
export interface FrameRateTarget {
    setFramesPerSecond(framesPerSecond: number): void;
}

/**
 * Keeps the rate of the game to the limit chosen, and to UNFOCUSED_FRAMES_PER_SECOND while the window is shown but
 * not in front (unless `slowWhenUnfocused` is off). `document.hasFocus()` is read: it stays true while the focus is in
 * an iframe of the page (a co-website, a video call), when the window itself gets a `blur`. Not Stores/FocusStore,
 * which follows the `blur` of the window and so turns false in a co-website.
 * When the iframe that held the focus is removed (a co-website closed from inside), the page is left without the focus
 * while its window is still in front: it is taken as focused until the focus comes back to it. A hidden page is left
 * without a limit, as before: the browser no longer draws it, and the game is paused by Phaser.
 * Returns a function that stops it.
 */
export function startFrameRateControl(
    target: FrameRateTarget,
    limit: Readable<FrameRateLimit>,
    slowWhenUnfocused: Readable<boolean>,
    win: FocusWindow = window,
): () => void {
    const doc = win.document;
    let chosen: FrameRateLimit = DEFAULT_FRAME_RATE_LIMIT;
    let slow = true;
    // The iframe that held the focus at the last reading, and whether it was removed while holding it.
    let focusedFrame: FocusDocument["activeElement"] | undefined;
    let orphaned = false;
    const unfocused = (): boolean => {
        if (doc.hasFocus()) {
            orphaned = false;
            const active = doc.activeElement;
            focusedFrame = active?.tagName === "IFRAME" ? active : undefined;
            return false;
        }
        if (focusedFrame && !focusedFrame.isConnected) orphaned = true;
        focusedFrame = undefined;
        return !orphaned;
    };
    const apply = (): void => {
        // Hidden: no limit, as before (the boot of a window opened in the background is clocked by hand, see
        // BackgroundBootPump).
        const visible = doc.visibilityState === "visible";
        // Read even when not slowing down, so that the iframe holding the focus is known when it is turned on.
        const away = unfocused();
        target.setFramesPerSecond(visible ? framesPerSecondOf(chosen, slow && away) : 0);
    };
    const unsubscribe = limit.subscribe((value) => {
        chosen = value;
        apply();
    });
    const unsubscribeSlow = slowWhenUnfocused.subscribe((value) => {
        slow = value;
        apply();
    });
    // The focus moves after the blur of the window (into an iframe, for instance): read once it has.
    let pendingBlur: ReturnType<typeof setTimeout> | undefined;
    const onBlur = (): void => {
        clearTimeout(pendingBlur);
        pendingBlur = setTimeout(apply, 0);
    };
    win.addEventListener("focus", apply);
    win.addEventListener("blur", onBlur);
    doc.addEventListener("visibilitychange", apply);
    const check = setInterval(apply, FOCUS_CHECK_MS);
    return () => {
        unsubscribe();
        unsubscribeSlow();
        clearTimeout(pendingBlur);
        clearInterval(check);
        win.removeEventListener("focus", apply);
        win.removeEventListener("blur", onBlur);
        doc.removeEventListener("visibilitychange", apply);
    };
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readable, writable } from "svelte/store";
import {
    FrameGate,
    framesPerSecondOf,
    startFrameRateControl,
    type FocusDocument,
    type FocusWindow,
    type FrameRateLimit,
} from "../../../../src/front/Phaser/Services/FrameRate";

/** Runs `frames` frames of a screen of `hertz` (with a little jitter) through the gate: the deltas of the steps. */
function stepsOf(gate: FrameGate, hertz: number, frames: number, start = 1000): number[] {
    const steps: number[] = [];
    let last = start;
    for (let frame = 1; frame <= frames; frame++) {
        // The browser gives its frames a little early or late (±0.3 ms), never drifting.
        const time = start + (frame * 1000) / hertz + (frame % 2 === 0 ? 0.3 : -0.3);
        const stepped = gate.pass(time, time - last);
        if (stepped !== undefined) steps.push(stepped);
        last = time;
    }
    return steps;
}

describe("framesPerSecondOf", () => {
    it("is the limit chosen in front, and 10 a second while another window is in front", () => {
        expect(framesPerSecondOf("60", false)).toBe(60);
        expect(framesPerSecondOf("30", false)).toBe(30);
        expect(framesPerSecondOf("unlimited", false)).toBe(0);
        expect(framesPerSecondOf("60", true)).toBe(10);
        expect(framesPerSecondOf("30", true)).toBe(10);
        expect(framesPerSecondOf("unlimited", true)).toBe(10);
    });
});

describe("FrameGate", () => {
    it("steps the game at every other frame of a 120 Hz screen limited to 60, evenly", () => {
        const gate = new FrameGate();
        gate.setFramesPerSecond(60);
        const steps = stepsOf(gate, 120, 1200);
        expect(steps.length).toBeGreaterThanOrEqual(599);
        expect(steps.length).toBeLessThanOrEqual(601);
        // Never one frame (8 ms) nor three (25 ms) between two steps, after the first.
        for (const delta of steps.slice(1)) expect(delta).toBeCloseTo(1000 / 60, 0);
    });

    it("steps at every frame of a screen a little faster than 60 Hz limited to 60, never letting one aside", () => {
        for (const hertz of [60.05, 60.3, 61]) {
            const gate = new FrameGate();
            gate.setFramesPerSecond(60);
            const frames = Math.round(hertz * 60);
            // A minute of frames: none let aside (a step of 33 ms).
            expect(stepsOf(gate, hertz, frames), `${hertz} Hz`).toHaveLength(frames);
        }
    });

    it("steps about 60 times a second on a 144 Hz screen, two or three of its frames apart", () => {
        const gate = new FrameGate();
        gate.setFramesPerSecond(60);
        const steps = stepsOf(gate, 144, 1440);
        expect(steps.length).toBeGreaterThanOrEqual(598);
        expect(steps.length).toBeLessThanOrEqual(625);
        for (const delta of steps.slice(1)) expect(delta).toBeGreaterThan(13);
    });

    it("steps at every frame of a 60 Hz screen limited to 60, and at every frame without a limit", () => {
        const limited = new FrameGate();
        limited.setFramesPerSecond(60);
        expect(stepsOf(limited, 60, 600)).toHaveLength(600);
        const free = new FrameGate();
        expect(stepsOf(free, 120, 1200)).toHaveLength(1200);
    });

    it("steps 30 times a second at 30, and 10 times a second at 10", () => {
        const thirty = new FrameGate();
        thirty.setFramesPerSecond(30);
        expect(stepsOf(thirty, 60, 600)).toHaveLength(300);
        const ten = new FrameGate();
        ten.setFramesPerSecond(10);
        const steps = stepsOf(ten, 120, 1200);
        expect(steps).toHaveLength(100);
        for (const delta of steps.slice(1)) expect(delta).toBeCloseTo(100, 0);
    });

    it("gives the steps all the time of the frames let aside: the game moves as far as without a limit", () => {
        const gate = new FrameGate();
        gate.setFramesPerSecond(10);
        const steps = stepsOf(gate, 120, 1200);
        const last = 1000 + (1200 * 1000) / 120 + 0.3;
        const lastStepped = steps.reduce((sum, delta) => sum + delta, 0);
        // All the time up to the last step, none counted twice.
        expect(lastStepped).toBeGreaterThan(last - 1000 - 100);
        expect(lastStepped).toBeLessThanOrEqual(last - 1000);
    });

    it("steps at once when the rate goes up again (the focus back), with the time since the last step only", () => {
        const gate = new FrameGate();
        gate.setFramesPerSecond(10);
        expect(gate.pass(1000, 8)).toBe(8);
        // Frames of a 120 Hz screen, 50 ms after the last step: let aside at 10 a second.
        for (let frame = 1; frame <= 6; frame++) expect(gate.pass(1000 + frame * 8.33, 8.33)).toBeUndefined();
        gate.setFramesPerSecond(60);
        const stepped = gate.pass(1058.3, 8.33);
        expect(stepped).toBeCloseTo(58.3, 1);
        // No catching up: the next steps are the usual ones.
        expect(gate.pass(1066.6, 8.33)).toBeUndefined();
        expect(gate.pass(1075, 8.33)).toBeCloseTo(16.7, 0);
    });

    it("steps at the next frame when asked (a canvas resized between two steps), then at the usual rate", () => {
        const gate = new FrameGate();
        gate.setFramesPerSecond(10);
        expect(gate.pass(1000, 8)).toBe(8);
        expect(gate.pass(1008.3, 8.3)).toBeUndefined();
        gate.passNext();
        expect(gate.pass(1016.7, 8.4)).toBeCloseTo(16.7, 1);
        expect(gate.pass(1025, 8.3)).toBeUndefined();
        expect(gate.pass(1108.3, 83.3)).toBeUndefined();
        expect(gate.pass(1116.7, 8.4)).toBeCloseTo(100, 0);
    });

    it("does not step again at once after a long frame", () => {
        const gate = new FrameGate();
        gate.setFramesPerSecond(60);
        expect(gate.pass(1000, 16.7)).toBe(16.7);
        // A frame of 200 ms (a long piece of work): stepped once, then the usual rate.
        expect(gate.pass(1200, 200)).toBe(200);
        expect(gate.pass(1208.3, 8.3)).toBeUndefined();
        expect(gate.pass(1216.7, 8.4)).toBeCloseTo(16.7, 1);
    });
});

describe("startFrameRateControl", () => {
    let hasFocus = true;
    let visibility: DocumentVisibilityState = "visible";
    let activeElement: { tagName: string; isConnected: boolean } | null = null;
    let win: FocusWindow;
    let rates: number[];
    const target = { setFramesPerSecond: (framesPerSecond: number) => rates.push(framesPerSecond) };

    beforeEach(() => {
        vi.useFakeTimers();
        hasFocus = true;
        visibility = "visible";
        activeElement = null;
        rates = [];
        // Read at each call, as the browser's.
        class FakeDocument extends EventTarget implements FocusDocument {
            hasFocus(): boolean {
                return hasFocus;
            }
            get visibilityState(): DocumentVisibilityState {
                return visibility;
            }
            get activeElement(): FocusDocument["activeElement"] {
                return activeElement;
            }
        }
        class FakeWindow extends EventTarget implements FocusWindow {
            readonly document = new FakeDocument();
        }
        win = new FakeWindow();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("keeps the limit chosen, and applies a new choice at once", () => {
        const limit = writable<FrameRateLimit>("60");
        const stop = startFrameRateControl(target, limit, readable(true), win);
        expect(rates.at(-1)).toBe(60);
        limit.set("unlimited");
        expect(rates.at(-1)).toBe(0);
        limit.set("30");
        expect(rates.at(-1)).toBe(30);
        stop();
    });

    it("goes to 10 a second when another window has the focus, and back when the window has it again", () => {
        const limit = writable<FrameRateLimit>("60");
        const stop = startFrameRateControl(target, limit, readable(true), win);
        hasFocus = false;
        win.dispatchEvent(new Event("blur"));
        vi.advanceTimersByTime(0);
        expect(rates.at(-1)).toBe(10);
        hasFocus = true;
        win.dispatchEvent(new Event("focus"));
        expect(rates.at(-1)).toBe(60);
        stop();
    });

    it("keeps the limit when the focus goes into an iframe of the page (a co-website): the page still has the focus", () => {
        const limit = writable<FrameRateLimit>("60");
        const stop = startFrameRateControl(target, limit, readable(true), win);
        // The window gets a blur, but the focus is in one of its iframes: document.hasFocus() stays true.
        win.dispatchEvent(new Event("blur"));
        vi.advanceTimersByTime(1000);
        expect(rates.every((rate) => rate === 60)).toBe(true);
        stop();
    });

    it("sees the focus come back without an event (from another window straight into an iframe of the page)", () => {
        const limit = writable<FrameRateLimit>("60");
        const stop = startFrameRateControl(target, limit, readable(true), win);
        hasFocus = false;
        win.dispatchEvent(new Event("blur"));
        vi.advanceTimersByTime(0);
        expect(rates.at(-1)).toBe(10);
        hasFocus = true;
        vi.advanceTimersByTime(500);
        expect(rates.at(-1)).toBe(60);
        stop();
    });

    it("keeps the limit when the iframe that held the focus is removed, until the focus comes back", () => {
        const limit = writable<FrameRateLimit>("60");
        const stop = startFrameRateControl(target, limit, readable(true), win);
        // The focus in a co-website.
        const frame = { tagName: "IFRAME", isConnected: true };
        activeElement = frame;
        win.dispatchEvent(new Event("blur"));
        vi.advanceTimersByTime(0);
        expect(rates.at(-1)).toBe(60);
        // The co-website closed from inside: the page is left without the focus, its window still in front.
        frame.isConnected = false;
        activeElement = null;
        hasFocus = false;
        vi.advanceTimersByTime(1000);
        expect(rates.every((rate) => rate === 60)).toBe(true);
        // A click on the map gives the page the focus; another window in front then slows it down as usual.
        hasFocus = true;
        win.dispatchEvent(new Event("focus"));
        hasFocus = false;
        win.dispatchEvent(new Event("blur"));
        vi.advanceTimersByTime(0);
        expect(rates.at(-1)).toBe(10);
        stop();
    });

    it("slows down when another window is in front while the focus was in an iframe (the iframe still there)", () => {
        const limit = writable<FrameRateLimit>("60");
        const stop = startFrameRateControl(target, limit, readable(true), win);
        activeElement = { tagName: "IFRAME", isConnected: true };
        win.dispatchEvent(new Event("blur"));
        vi.advanceTimersByTime(0);
        expect(rates.at(-1)).toBe(60);
        // Another application in front: no event in the page, read at the next check.
        hasFocus = false;
        vi.advanceTimersByTime(500);
        expect(rates.at(-1)).toBe(10);
        stop();
    });

    it("keeps the limit chosen without the focus when slowing down is turned off, applied at once both ways", () => {
        const limit = writable<FrameRateLimit>("60");
        const slow = writable(false);
        const stop = startFrameRateControl(target, limit, slow, win);
        hasFocus = false;
        win.dispatchEvent(new Event("blur"));
        vi.advanceTimersByTime(1000);
        expect(rates.every((rate) => rate === 60)).toBe(true);
        slow.set(true);
        expect(rates.at(-1)).toBe(10);
        slow.set(false);
        expect(rates.at(-1)).toBe(60);
        stop();
    });

    it("leaves a hidden page without a limit, as before: the browser no longer draws it", () => {
        const limit = writable<FrameRateLimit>("60");
        const stop = startFrameRateControl(target, limit, readable(true), win);
        hasFocus = false;
        visibility = "hidden";
        win.document.dispatchEvent(new Event("visibilitychange"));
        expect(rates.at(-1)).toBe(0);
        visibility = "visible";
        hasFocus = true;
        win.document.dispatchEvent(new Event("visibilitychange"));
        expect(rates.at(-1)).toBe(60);
        stop();
    });

    it("stops reading the focus once stopped", () => {
        const limit = writable<FrameRateLimit>("60");
        const stop = startFrameRateControl(target, limit, readable(true), win);
        stop();
        const count = rates.length;
        hasFocus = false;
        win.dispatchEvent(new Event("blur"));
        vi.advanceTimersByTime(2000);
        limit.set("30");
        expect(rates).toHaveLength(count);
    });
});

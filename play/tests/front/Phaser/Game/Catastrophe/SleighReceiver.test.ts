import { CatastropheKind } from "@workadventure/messages";
import type { CatastropheMessage } from "@workadventure/messages";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SleighReceiver } from "../../../../../src/front/Phaser/Game/Catastrophe/SleighReceiver";

/** The server tells its sleigh: started at 10 000 on its clock, 20 s across, `impactInMs` left. */
function told(impactInMs: number, id = 3): CatastropheMessage {
    return {
        id,
        kind: CatastropheKind.CATASTROPHE_SLEIGH,
        x: -320,
        y: 400,
        impactInMs,
        radiusTiles: 0,
        wholeMap: true,
        sleigh: { startedAt: 10_000, durationMs: 20_000, fromX: -320, fromY: 400, toX: 3520, toY: 400, seed: 5 },
    };
}

afterEach(() => {
    vi.useRealTimers();
});

describe("SleighReceiver", () => {
    it("places the sleigh on the clock of the server, read from its messages", () => {
        vi.useFakeTimers();
        // This browser's clock is far from the server's: what counts is what is left to fly.
        let local = 500_000;
        const tell = vi.fn();
        const receiver = new SleighReceiver(tell, () => local);
        receiver.report(told(15_000));
        expect(tell).toHaveBeenCalledTimes(1);
        // 5 s of its 20 s flown: a quarter of the way.
        expect(receiver.current()?.place).toMatchObject({ x: 640, y: 400, progress: 0.25 });
        expect(receiver.secondsLeft()).toBe(15);
        local += 5_000;
        expect(receiver.current()?.place.progress).toBeCloseTo(0.5);
        // Told again a second later, 80 ms late by the network: the sleigh does not jump.
        local += 1_080;
        receiver.report(told(9_000));
        expect(receiver.current()?.serverNow).toBe(21_080);
        // Late by more than the network explains: the clock is set again.
        receiver.report(told(5_000));
        expect(receiver.current()?.serverNow).toBe(25_000);
        expect(tell).toHaveBeenCalledTimes(1);
    });

    it("forgets it once it left, when the server says so, or when it falls silent", () => {
        vi.useFakeTimers();
        let local = 0;
        const tell = vi.fn();
        const receiver = new SleighReceiver(tell, () => local);
        receiver.report(told(19_000));
        receiver.report(told(0));
        expect(tell).toHaveBeenLastCalledWith(undefined);
        expect(receiver.current()).toBeUndefined();
        expect(receiver.secondsLeft()).toBeUndefined();

        receiver.report(told(19_000, 4));
        local += 19_500;
        expect(receiver.current()).toBeUndefined();
        expect(tell).toHaveBeenLastCalledWith(undefined);

        receiver.report(told(19_000, 5));
        vi.advanceTimersByTime(3_600);
        expect(tell).toHaveBeenLastCalledWith(undefined);
        expect(receiver.secondsLeft()).toBeUndefined();
    });

    it("ignores a sleigh told without its flight", () => {
        const receiver = new SleighReceiver();
        receiver.report({ ...told(10_000), sleigh: undefined });
        expect(receiver.current()).toBeUndefined();
        receiver.destroy();
    });
});

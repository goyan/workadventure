import { describe, expect, it } from "vitest";
import { AvailabilityStatus } from "@workadventure/messages";
import { waveRings } from "../../../../../src/front/Phaser/Game/Wave/WaveRinging";

describe("waveRings", () => {
    it.each([
        AvailabilityStatus.ONLINE,
        AvailabilityStatus.AWAY,
        AvailabilityStatus.BUSY,
        // In a meeting: Jitsi, BBB, LiveKit, a speaker or listener zone, a silent zone such as a Teams room.
        AvailabilityStatus.JITSI,
        AvailabilityStatus.BBB,
        AvailabilityStatus.LIVEKIT,
        AvailabilityStatus.SPEAKER,
        AvailabilityStatus.LISTENER,
        AvailabilityStatus.SILENT,
    ])("rings in status %s", (status) => {
        expect(waveRings(status, null)).toBe(true);
    });

    it.each([AvailabilityStatus.DO_NOT_DISTURB, AvailabilityStatus.BACK_IN_A_MOMENT, AvailabilityStatus.SOUND_BLOCKED])(
        "stays silent in status %s",
        (status) => {
            expect(waveRings(status, null)).toBe(false);
        },
    );

    it("stays silent in a meeting when the player asked not to be disturbed, or to be back in a moment", () => {
        expect(waveRings(AvailabilityStatus.JITSI, AvailabilityStatus.DO_NOT_DISTURB)).toBe(false);
        expect(waveRings(AvailabilityStatus.SILENT, AvailabilityStatus.BACK_IN_A_MOMENT)).toBe(false);
    });

    it("rings in a meeting when the player asked to be busy", () => {
        expect(waveRings(AvailabilityStatus.JITSI, AvailabilityStatus.BUSY)).toBe(true);
    });
});

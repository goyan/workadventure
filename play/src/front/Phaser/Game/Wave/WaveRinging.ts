import { AvailabilityStatus } from "@workadventure/messages";
import type { RequestedStatus } from "../../../Rules/StatusRules/statusRules";

/** The statuses in which a wave does not ring: the player asked not to be called, or the browser blocks the sound. */
const SILENT_STATUSES: ReadonlySet<AvailabilityStatus> = new Set([
    AvailabilityStatus.DO_NOT_DISTURB,
    AvailabilityStatus.BACK_IN_A_MOMENT,
    AvailabilityStatus.SOUND_BLOCKED,
]);

/**
 * Whether a wave received rings. A wave calls the player: it rings in a meeting too (Jitsi, BBB, a speaker zone, a
 * silent zone such as a Teams room), where the other notification sounds are muted. The status asked for counts as
 * well: in a meeting, the status is the meeting's, even for a player who asked not to be disturbed.
 */
export function waveRings(status: AvailabilityStatus, requested: RequestedStatus | null): boolean {
    return !SILENT_STATUSES.has(status) && (requested === null || !SILENT_STATUSES.has(requested));
}

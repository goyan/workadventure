import { sleighAt, sleighOf } from "@workadventure/map-editor";
import type { Sleigh, SleighPlace } from "@workadventure/map-editor";
import type { CatastropheMessage } from "@workadventure/messages";

/**
 * The server tells its sleigh once a second: past this without a word (a lost connection), it is forgotten, so that
 * nobody keeps a sleigh the room no longer has.
 */
const SILENCE_MS = 3500;
/**
 * The time of the server is read from its messages (when it told one, the sleigh had `impactInMs` left to fly): a
 * message that comes later than the last one said by more than this sets the clock again. Less, it is the network,
 * and the sleigh would jump at each message.
 */
const CLOCK_SLACK_MS = 250;

/**
 * The sleigh of the room as this browser knows it, from what the server tells (CatastropheMessage of the kind
 * CATASTROPHE_SLEIGH, once a second), and where it is now: on the clock of the server, read from its messages, so that
 * every browser sees it at the same place, and a player who comes while it flies sees it where it is.
 */
export class SleighReceiver {
    private sleigh: Sleigh | undefined;
    /** The time of the server minus the time of this browser (ms). */
    private offset = 0;
    private silence: ReturnType<typeof setTimeout> | undefined;

    constructor(
        /** Told when a sleigh comes and when it is gone (undefined). */
        private readonly tell: (sleigh: Sleigh | undefined) => void = () => undefined,
        private readonly clock: () => number = Date.now,
    ) {}

    public report(message: CatastropheMessage): void {
        const told = message.sleigh;
        const sleigh = told && message.impactInMs > 0 ? sleighOf(message.id, told) : undefined;
        if (!sleigh) {
            this.forget();
            return;
        }
        // The time of the server when it told it.
        const serverNow = sleigh.startedAt + sleigh.durationMs - message.impactInMs;
        const offset = serverNow - this.clock();
        const known = this.sleigh;
        const same = known?.id === sleigh.id && known.startedAt === sleigh.startedAt;
        if (!same || Math.abs(offset - this.offset) > CLOCK_SLACK_MS) this.offset = offset;
        if (!same) {
            this.sleigh = sleigh;
            this.tell(sleigh);
        }
        if (this.silence) clearTimeout(this.silence);
        this.silence = setTimeout(() => this.forget(), SILENCE_MS);
    }

    /** The sleigh and where it is now; undefined while none flies. */
    public current(): { sleigh: Sleigh; place: SleighPlace; serverNow: number } | undefined {
        const sleigh = this.sleigh;
        if (!sleigh) return undefined;
        const serverNow = this.clock() + this.offset;
        const place = sleighAt(sleigh, serverNow);
        if (!place) {
            // Gone past the far edge: forgotten without waiting for the last word of the server.
            if (serverNow > sleigh.startedAt + sleigh.durationMs) this.forget();
            return undefined;
        }
        return { sleigh, place, serverNow };
    }

    /** How long the sleigh still flies (s), for the panel; undefined while none flies. */
    public secondsLeft(): number | undefined {
        const sleigh = this.sleigh;
        if (!sleigh) return undefined;
        const left = sleigh.startedAt + sleigh.durationMs - (this.clock() + this.offset);
        return Math.max(0, Math.ceil(left / 1000));
    }

    private forget(): void {
        if (this.silence) clearTimeout(this.silence);
        this.silence = undefined;
        if (!this.sleigh) return;
        this.sleigh = undefined;
        this.tell(undefined);
    }

    public destroy(): void {
        this.forget();
    }
}

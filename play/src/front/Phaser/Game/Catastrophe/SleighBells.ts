import type * as Phaser from "phaser";

/**
 * The bells of the sleigh, made by the code below (no recording): a loop of small bells shaken at each stride of the
 * reindeer, played louder as the sleigh passes closer to the avatar, on the side it is on.
 *
 * A small bell rings with partials that are not harmonics of each other: the ratios below are those of a small cast
 * bell (about 1 : 2.76 : 5.40 : 8.93), each dying out faster than the one under it. Several bells of a harness, of
 * slightly different sizes, are shaken together at each stride (a burst of strikes within some 90 ms), a few more
 * ring between two strides.
 */

/** How long the loop lasts (s): four strides of the gallop. */
const LOOP_SECONDS = 1.6;
const STRIDES = 4;
/** The bells of the harness: their lowest partial (Hz). */
const BELLS_HZ = [2350, 2780, 3150, 3620, 4100] as const;
/** The partials of a bell: their ratio to the lowest, their loudness and how fast they die out (s). */
const PARTIALS = [
    { ratio: 1, gain: 1, tau: 0.18 },
    { ratio: 2.76, gain: 0.55, tau: 0.09 },
    { ratio: 5.4, gain: 0.3, tau: 0.05 },
    { ratio: 8.93, gain: 0.15, tau: 0.03 },
] as const;
const STRIKES_A_STRIDE = 7;
const BURST_SECONDS = 0.09;
const STRIKES_BETWEEN = 12;
/** The loudest the loop gets, of the full scale. */
const PEAK = 0.8;

/** A small generator of numbers in [0, 1) (mulberry32): the same bells at each run. */
function luckOf(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The loop of the bells, at that rate (samples a second): a mono signal whose end joins its start without a click. */
export function sleighBellSamples(sampleRate: number, seed = 1): Float32Array {
    const length = Math.round(LOOP_SECONDS * sampleRate);
    const samples = new Float32Array(length);
    const random = luckOf(seed);
    const strikes: { at: number; gain: number }[] = [];
    for (let stride = 0; stride < STRIDES; stride++) {
        const start = (stride / STRIDES) * LOOP_SECONDS + random() * 0.015;
        for (let i = 0; i < STRIKES_A_STRIDE; i++)
            strikes.push({ at: start + random() * BURST_SECONDS, gain: 0.5 + 0.5 * random() });
    }
    for (let i = 0; i < STRIKES_BETWEEN; i++)
        strikes.push({ at: random() * LOOP_SECONDS, gain: 0.15 + 0.2 * random() });
    for (const strike of strikes) {
        const base = BELLS_HZ[Math.floor(random() * BELLS_HZ.length)] * (1 + (random() - 0.5) * 0.03);
        const first = Math.floor(strike.at * sampleRate);
        for (const partial of PARTIALS) {
            const hz = base * partial.ratio;
            if (hz > sampleRate * 0.45) continue;
            const span = Math.min(length, Math.ceil(partial.tau * 5 * sampleRate));
            // A phasor turned by a fixed angle each sample: a sine without a sine at each sample.
            const step = (2 * Math.PI * hz) / sampleRate;
            const cos = Math.cos(step);
            const sin = Math.sin(step);
            const phase = random() * 2 * Math.PI;
            let re = Math.cos(phase);
            let im = Math.sin(phase);
            const fade = Math.exp(-1 / (partial.tau * sampleRate));
            let envelope = strike.gain * partial.gain;
            const attack = Math.max(1, Math.round(0.0015 * sampleRate));
            for (let i = 0; i < span; i++) {
                const ramp = i < attack ? i / attack : 1;
                samples[(first + i) % length] += im * envelope * ramp;
                const nextRe = re * cos - im * sin;
                im = re * sin + im * cos;
                re = nextRe;
                envelope *= fade;
            }
        }
        // The click of the ball in the bell: a few milliseconds of bright noise.
        const clink = Math.round(0.003 * sampleRate);
        let last = 0;
        for (let i = 0; i < clink; i++) {
            const noise = random() * 2 - 1;
            samples[(first + i) % length] += (noise - last) * 0.12 * strike.gain * (1 - i / clink);
            last = noise;
        }
    }
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    if (peak > 0) for (let i = 0; i < length; i++) samples[i] *= PEAK / peak;
    return samples;
}

/** The bells are heard at their loudest within this of the point of the ground under the sleigh (map pixels). */
export const SLEIGH_BELLS_NEAR_PX = 160;
/** And not at all past this: the sleigh flying far over the other end of the map. */
export const SLEIGH_BELLS_FAR_PX = 1800;
/** At the weather volume chosen by the player, the bells right overhead are this loud. */
export const SLEIGH_BELLS_MAX_VOLUME = 0.9;
/** The bells fade in and out over this share of the crossing at its ends, past the edges of the map. */
const FADE_SHARE = 0.04;

/** How loud the bells are heard at that distance, from 1 (overhead) to 0 (out of hearing). */
export function sleighBellsHearing(distancePx: number): number {
    if (!Number.isFinite(distancePx)) return 0;
    if (distancePx <= SLEIGH_BELLS_NEAR_PX) return 1;
    const share = 1 - (distancePx - SLEIGH_BELLS_NEAR_PX) / (SLEIGH_BELLS_FAR_PX - SLEIGH_BELLS_NEAR_PX);
    return share <= 0 ? 0 : share * share;
}

/** On which side the bells are heard, from -1 (left) to 1 (right): never fully in one ear. */
export function sleighBellsPan(dxPx: number): number {
    if (!Number.isFinite(dxPx)) return 0;
    return Math.max(-0.85, Math.min(0.85, dxPx / 640));
}

/** How loud the bells are at that point of the crossing (0 to 1): they come in and leave softly. */
export function sleighBellsFade(progress: number): number {
    if (!(progress >= 0 && progress <= 1)) return 0;
    return Math.min(1, progress / FADE_SHARE, (1 - progress) / FADE_SHARE);
}

const BELLS_KEY = "sleigh-bells";
const RECORDING_KEY = "sleigh-recording";
/** A recording is not started this close to its end: a late joiner hears the made bells instead. */
const RECORDING_TAIL_S = 0.5;

type WebSound = Phaser.Sound.WebAudioSound;

/** The passage of the sleigh the bells are of: which one, and how long it has flown (ms). */
export interface SleighPassage {
    id: number;
    elapsedMs: number;
}

/**
 * Plays the bells with the sound manager of Phaser: a recording of the passing sleigh when one is configured
 * (SLEIGH_SOUND_URL, served apart from the code) and could be read, started where the passage is; otherwise the loop
 * made here. Silent, without an error, where the browser has no Web Audio (the manager of HTML5 audio or none plays
 * no buffer made or decoded here).
 */
export class SleighBells {
    private loop: WebSound | undefined;
    private recording: WebSound | undefined;
    /** The passage the recording was started for: it plays once a passage, then is silent. */
    private recordedPassage: number | undefined;
    private recordingState: "none" | "loading" | "ready" | "failed";
    private unavailable = false;

    constructor(
        private readonly manager: Phaser.Sound.BaseSoundManager,
        private readonly cache: Phaser.Cache.BaseCache,
        private readonly recordingUrl: string | undefined = undefined,
        private readonly fetchAudio: (url: string) => Promise<ArrayBuffer> = async (url) => {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.arrayBuffer();
        },
    ) {
        this.recordingState = recordingUrl ? "none" : "failed";
    }

    /**
     * At each image: how loud (0 for silence) and on which side the bells are heard now, and the passage under way
     * (none once the sleigh left). A failure leaves them silent for the scene: a sound must never stop the game.
     */
    public update(volume: number, pan: number, passage?: SleighPassage): void {
        if (this.unavailable) return;
        try {
            if (!passage || this.manager.locked) {
                this.stopAll();
                return;
            }
            const context = this.context();
            if (!context) return;
            this.loadRecording(context);
            if (this.recordingState === "ready") this.playRecording(volume, pan, passage);
            else this.playLoop(context, volume, pan);
        } catch (error) {
            console.warn("The bells of the sleigh cannot be played", error);
            this.unavailable = true;
            this.destroy();
        }
    }

    /** The recording follows its passage at the volume of the moment, 0 included: heard again when it comes closer. */
    private playRecording(volume: number, pan: number, passage: SleighPassage): void {
        if (this.loop?.isPlaying) this.loop.stop();
        if (this.recordedPassage !== passage.id) {
            this.recordedPassage = passage.id;
            this.recording ??= this.manager.add(RECORDING_KEY, { volume: 0 }) as WebSound;
            const seek = Math.max(0, passage.elapsedMs / 1000);
            if (seek < this.recording.duration - RECORDING_TAIL_S) this.recording.play({ seek });
        }
        if (!this.recording?.isPlaying) return;
        this.recording.setVolume(Math.min(1, Math.max(0, volume)));
        this.recording.setPan(pan);
    }

    private playLoop(context: AudioContext, volume: number, pan: number): void {
        if (!(volume > 0)) {
            if (this.loop?.isPlaying) this.loop.stop();
            return;
        }
        if (!this.cache.exists(BELLS_KEY)) {
            const samples = sleighBellSamples(context.sampleRate);
            const buffer = context.createBuffer(1, samples.length, context.sampleRate);
            buffer.getChannelData(0).set(samples);
            this.cache.add(BELLS_KEY, buffer);
        }
        this.loop ??= this.manager.add(BELLS_KEY, { loop: true, volume: 0 }) as WebSound;
        // Played first: playing applies the volume of its settings, which this one then replaces.
        if (!this.loop.isPlaying) this.loop.play();
        this.loop.setVolume(Math.min(1, volume));
        this.loop.setPan(pan);
    }

    /** Fetches and decodes the recording once, the first time a sleigh flies; the made bells meanwhile. */
    private loadRecording(context: AudioContext): void {
        if (this.recordingState !== "none" || !this.recordingUrl) return;
        if (this.cache.exists(RECORDING_KEY)) {
            this.recordingState = "ready";
            return;
        }
        this.recordingState = "loading";
        this.fetchAudio(this.recordingUrl)
            .then((data) => context.decodeAudioData(data))
            .then((buffer) => {
                if (!this.cache.exists(RECORDING_KEY)) this.cache.add(RECORDING_KEY, buffer);
                this.recordingState = "ready";
            })
            .catch((error: unknown) => {
                console.warn("The recording of the sleigh cannot be read: the game makes its bells", error);
                this.recordingState = "failed";
            });
    }

    private context(): AudioContext | undefined {
        const context = "context" in this.manager ? (this.manager.context as AudioContext | undefined) : undefined;
        if (!context || typeof context.createBuffer !== "function") {
            this.unavailable = true;
            return undefined;
        }
        return context;
    }

    private stopAll(): void {
        if (this.loop?.isPlaying) this.loop.stop();
        if (this.recording?.isPlaying) this.recording.stop();
        this.recordedPassage = undefined;
    }

    public destroy(): void {
        this.loop?.destroy();
        this.recording?.destroy();
        this.loop = undefined;
        this.recording = undefined;
    }
}

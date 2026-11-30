import type { WAMSettings } from "../types";
import { rainRateAt } from "../Weather/RainRate";
import type { RealWeatherSlot } from "../Weather/RealWeather";
import { snowShareOf } from "../Weather/Precipitation";
import type { PrecipitationAir } from "../Weather/Precipitation";
import { isDaylightAt } from "../Weather/SunPosition";

/**
 * A sleigh pulled by reindeer flies over the map, from an edge to the other, high over the roofs: a seasonal show,
 * nothing on the ground moves for it. The server decides it (where it comes in, which way it goes, when) and tells
 * the room; every browser draws the same sleigh at the same place at the same instant, from a few figures, and rings
 * its bells louder as it passes closer to its avatar. It flies by itself on snowy nights (snowyNightAt), and a player
 * may send it whenever they like from the panel of the catastrophes.
 */

/** How fast the sleigh flies over the map, in map pixels a second (some 11 tiles). */
export const SLEIGH_SPEED_PX_PER_S = 360;
/** A crossing lasts at least this long and at most this long (ms), whatever the size of the map. */
export const SLEIGH_MIN_MS = 15_000;
export const SLEIGH_MAX_MS = 25_000;
/**
 * The sleigh comes in and goes out this far past the edges of the map (map pixels): its team is seen whole as it
 * enters, and leaves the map whole.
 */
export const SLEIGH_MARGIN_PX = 320;
/** It flies at most this far from east or west (degrees): seen from the side, its team must not fly up the screen. */
export const SLEIGH_MOST_SLANT_DEGREES = 30;
/** The room is told the sleigh once a second while it flies, as it is told a tsunami. */
export const SLEIGH_TELL_MS = 1000;
/** The server looks at the weather of the map this often, to send the sleigh on a snowy night. */
export const SLEIGH_WEATHER_CHECK_MS = 30_000;
/**
 * On a snowy night, the sleigh flies as soon as the snow begins to fall at night (or the night falls on the snow),
 * then about every half hour as long as it snows at night: after a time drawn between these two (ms of reality),
 * 30 minutes give or take 8 (a choice of the user: "regular, about every half hour, with a little chance").
 */
export const SLEIGH_AGAIN_MIN_MS = 22 * 60_000;
export const SLEIGH_AGAIN_MAX_MS = 38 * 60_000;
/** It snows when at least this share of what falls is snow (snowShareOf): a sleet mostly of rain is not snow. */
export const SLEIGH_SNOW_SHARE = 0.5;

/**
 * Whether it is a snowy night on a map at an instant (ms): something falls from its sky (its weather, rainRateAt),
 * mostly as snow in the air of the room (the real one at the place of the map, or the one set by hand), and the sun
 * is under the horizon at the place of the map. As the players of the room see it, their own weather apart.
 */
export function snowyNightAt(
    settings: Pick<WAMSettings, "weather" | "weatherAuto" | "weatherLocation"> | undefined,
    epoch: number,
    slots: readonly RealWeatherSlot[] | undefined,
    air: PrecipitationAir | undefined,
): boolean {
    if (!Number.isFinite(epoch)) return false;
    if (isDaylightAt(new Date(epoch), settings?.weatherLocation)) return false;
    return rainRateAt(settings, epoch, slots) > 0 && snowShareOf(air) >= SLEIGH_SNOW_SHARE;
}

/** A sleigh crossing a map, as the server keeps it and tells it. */
export interface Sleigh {
    id: number;
    /** When it comes in (ms, the time of the server), and how long it takes to cross (ms). */
    startedAt: number;
    durationMs: number;
    /** Where it comes in and where it goes out (map pixels, past the edges). */
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    /** The luck of its flight (the twinkles of its trail): the same for every browser. */
    seed: number;
}

/** Where a sleigh is: the point of the ground under it (map pixels), how far it has come (0 to 1) and which way. */
export interface SleighPlace {
    x: number;
    y: number;
    progress: number;
    /** The way it flies, a unit vector (east, south). */
    dirX: number;
    dirY: number;
}

/**
 * The way a sleigh crosses a map of that size (pixels): east or west, at most SLEIGH_MOST_SLANT_DEGREES from it, over
 * the point asked for (where the player who sends it looks, so that they see it pass), or over a point in the middle
 * of the map when that one is not on the map; from past an edge to past the other. `random` gives numbers in [0, 1):
 * the luck of the server.
 */
export function sleighCrossing(
    width: number,
    height: number,
    random: () => number,
    over?: { x: number; y: number },
): Pick<Sleigh, "durationMs" | "fromX" | "fromY" | "toX" | "toY" | "seed"> {
    const east = random() < 0.5;
    const slant = ((random() * 2 - 1) * SLEIGH_MOST_SLANT_DEGREES * Math.PI) / 180;
    const dirX = (east ? 1 : -1) * Math.cos(slant);
    const dirY = Math.sin(slant);
    const onMap =
        over !== undefined &&
        Number.isFinite(over.x) &&
        Number.isFinite(over.y) &&
        over.x >= 0 &&
        over.y >= 0 &&
        over.x <= width &&
        over.y <= height;
    // Otherwise over a point of the middle of the map: it is seen from most of it.
    const middleX = width * (0.25 + 0.5 * random());
    const middleY = height * (0.25 + 0.5 * random());
    const anchorX = onMap ? over.x : middleX;
    const anchorY = onMap ? over.y : middleY;
    // How far the line goes each way before it is past the edges of the map, and their margin.
    const reach = (sign: number): number => {
        let best = Number.POSITIVE_INFINITY;
        const ex = sign * dirX;
        const ey = sign * dirY;
        if (ex > 1e-9) best = Math.min(best, (width + SLEIGH_MARGIN_PX - anchorX) / ex);
        if (ex < -1e-9) best = Math.min(best, (-SLEIGH_MARGIN_PX - anchorX) / ex);
        if (ey > 1e-9) best = Math.min(best, (height + SLEIGH_MARGIN_PX - anchorY) / ey);
        if (ey < -1e-9) best = Math.min(best, (-SLEIGH_MARGIN_PX - anchorY) / ey);
        return Number.isFinite(best) ? best : 0;
    };
    const ahead = reach(1);
    const behind = reach(-1);
    return {
        durationMs: sleighDurationMs(ahead + behind),
        fromX: anchorX - dirX * behind,
        fromY: anchorY - dirY * behind,
        toX: anchorX + dirX * ahead,
        toY: anchorY + dirY * ahead,
        seed: Math.floor(random() * 0x1_0000_0000) >>> 0,
    };
}

/** How long a sleigh takes to fly that far (map pixels), within SLEIGH_MIN_MS and SLEIGH_MAX_MS. */
export function sleighDurationMs(lengthPx: number): number {
    const ms = Number.isFinite(lengthPx) ? (lengthPx / SLEIGH_SPEED_PX_PER_S) * 1000 : SLEIGH_MAX_MS;
    return Math.round(Math.min(SLEIGH_MAX_MS, Math.max(SLEIGH_MIN_MS, ms)));
}

/** Where the sleigh is at that time of the server (ms): undefined before it came in and once it went out. */
export function sleighAt(sleigh: Sleigh, now: number): SleighPlace | undefined {
    if (!(sleigh.durationMs > 0)) return undefined;
    const progress = (now - sleigh.startedAt) / sleigh.durationMs;
    if (!(progress >= 0 && progress <= 1)) return undefined;
    const dx = sleigh.toX - sleigh.fromX;
    const dy = sleigh.toY - sleigh.fromY;
    const length = Math.hypot(dx, dy);
    return {
        x: sleigh.fromX + dx * progress,
        y: sleigh.fromY + dy * progress,
        progress,
        dirX: length > 0 ? dx / length : 1,
        dirY: length > 0 ? dy / length : 0,
    };
}

/**
 * A sleigh as told: undefined when a figure is missing or absurd (a message of a newer or broken server); its length
 * kept within what a crossing may last.
 */
export function sleighOf(
    id: number,
    told: {
        startedAt: number;
        durationMs: number;
        fromX: number;
        fromY: number;
        toX: number;
        toY: number;
        seed: number;
    },
): Sleigh | undefined {
    const figures = [told.startedAt, told.durationMs, told.fromX, told.fromY, told.toX, told.toY];
    if (!figures.every(Number.isFinite) || !(told.durationMs > 0)) return undefined;
    return {
        id,
        startedAt: told.startedAt,
        durationMs: Math.min(SLEIGH_MAX_MS, Math.max(SLEIGH_MIN_MS, told.durationMs)),
        fromX: told.fromX,
        fromY: told.fromY,
        toX: told.toX,
        toY: told.toY,
        seed: told.seed >>> 0,
    };
}

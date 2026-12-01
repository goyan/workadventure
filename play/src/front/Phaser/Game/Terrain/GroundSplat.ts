import * as Phaser from "phaser";
import { DEFAULT_POOL_STYLE, poolStyleAt, poolStyleOf, TERRAIN_CELL } from "@workadventure/map-editor";
import type { PoolStyle } from "@workadventure/map-editor";
import { refreshCanvasTexture } from "@wa/front/Phaser/Game/CanvasTextureRefresh";
import { DEEP_ICE_PX, POOL_ICE_DEPTH_PX } from "@wa/front/Phaser/Game/Weather/Frost";
import type { WaterCycle } from "@wa/front/Phaser/Game/Weather/Frost";
import type { WaterRing } from "@wa/front/Phaser/Game/Catastrophe/MeteorFall";
import { MAX_SHOWN_BREAKS } from "../Ice/IceBreaks";
import type { IceBreak } from "../Ice/IceBreaks";
import { groundDrifts, NOISE_GLSL, shaderSeconds } from "../ShaderNoise";
import { SHORE_PX } from "./TerrainShading";
import { WHITECAP_MIN_DEPTH_PX } from "./Whitecaps";
import { MAP_PX_METRES } from "./WindSea";
import {
    FETCH_GLSL_METRES,
    WIND_SEA_FOAM_GLSL,
    WIND_SEA_GLSL,
    WIND_SEA_UNIFORM_VECTORS,
    WIND_SEA_WATER_GLSL,
    windSeaUniforms,
} from "./WindSeaShader";
import type { SeaAir, SeaDrawing } from "./WindSeaShader";
import { WindSeaFoam } from "./WindSeaFoam";
import { HEIGHT_OFFSET, HEIGHT_SCALE, OBLIQUE_HALVINGS, OBLIQUE_STEPS, writeHeights } from "./ObliqueView";
import { DROP_SCALE, MAX_DROP, MAX_RISE } from "./Pixel/ColumnPainter";
import { GROUND_TEXTURES } from "./TexturedGround";
import type { GroundArea } from "./TexturedGround";
import { NO_WATER_REFLECTION } from "./WaterReflection";
import type { WaterReflection } from "./WaterReflection";

/**
 * The grounds of the relief drawn on the graphics card, as a game draws its terrain: one picture of the weights of each
 * ground (a "splat map", a pixel per cell, smooth between cells) and two shaders that read it.
 *
 * - The ground shader blends the six soils by their weight and their height (the bright grains of a texture stand over
 *   the dark ones: a gravel pokes into the sand, the grass grows in tufts before covering), bends every edge with a
 *   noise fixed to the map, then lays the grass as thick as it grows and the snow over them.
 * - The water shader, over the shades of the relief, draws the water from its depth: clear over the shallows, dark
 *   where deep, a moving surface, a line of foam lapping at the shore and the ground darkened by the wet around it.
 *
 * The weights change with the ground only; the depth of the water, a channel of the same picture, at each drawing of
 * the water: one small upload (a few hundred cells a side), the textures of the grounds are never redrawn.
 */

/**
 * The picture of the weights: four packs side by side, each the size of the area (a pixel per cell): six soils, the
 * grass, the snow and the water; the relief (how deep a cell is dug, how high it is raised, in map pixels) and the
 * ash; the straw and the fire of the meadow, and what is outdoors; the pools (whether a cell is one, how deep, whether
 * hot), the colour of their water and of their coping; the ice the server keeps over the water (its thickness, see
 * iceByte), whether a cell is a pool placed as an image and whether it holds water; the moisture of the soil the
 * server keeps (pack 9, green, its red the foam of the waves), and two packs to spare.
 */
const PACKS = 12;
/** The packs are laid in a grid this many wide (and PACKS / PACKS_ACROSS high): a wide view stays within the size a
 * texture may have on a phone. */
const PACKS_ACROSS = 4;
const PACKS_DOWN = PACKS / PACKS_ACROSS;
/** The depth of water (map pixels) the water channel reaches its full value at. */
const WATER_SCALE_PX = 128;
/** The depth (0 to 1 of WATER_SCALE_PX) times this is how far a deep water reaches over the cells around it. */
const SHORE_GAIN = 12;
/** The pack that holds the current of the water of each cell: towards the east (red) and the south (green). */
export const FLOW_PACK = 10;
/** Bytes a cell a second of current, around 128 (still): to four cells (2.2 m) a second. */
export const FLOW_UNITS = 32;
/** A film reaches the colour of the water at this depth (map pixels, SHORE_PX): thinner, it is clearer. */
export const SHORE_FILM_PX = SHORE_PX;
/** The pack that holds the fetch of the wind over the water, in its red (WindSea.fetchByte). */
export const FETCH_PACK = 11;
/** How much the slopes of the wind sea light or shade the water, facing the light or turned from it. */
const SEA_SHADE = 0.45;
/**
 * The light goes down into the water and back up, absorbed along the way (Beer-Lambert): the share of the colour of
 * deep water a water this deep takes is 1 - exp(-depth / this), map pixels: 32 px, 1.1 m. The light goes the depth
 * twice: a diffuse attenuation coefficient of 1 / (2 x 1.1 m) = 0.45 per metre, a choice among those of lakes (from
 * some 0.2 per metre in the clearest to several in turbid ones, Kirk, Light and Photosynthesis in Aquatic Ecosystems).
 * It replaces a straight ramp to 64 px (2.2 m): the shallows a little darker (+0.14 of the way at 16 and 32 px), the
 * water of 2 m a little lighter (-0.14 at 64 px), and no water however deep darker than DEEP.
 */
const WATER_ATTENUATION_PX = 32;
/**
 * The light on a surface of water aslant (WATER_FRAG, waterFacing): from the north-west as the relief, this high over
 * the horizon (degrees): a choice, the sun of the middle of a morning or an afternoon. A face turned 10 % towards the
 * light takes about 10 % more of it (1 + slope / tan of this). The view from straight above sees the sky reflected
 * almost the same over a face tilted less than some 40 degrees (Fresnel: 2 % at the normal, 2.4 % at 40 degrees): the
 * slope of the water is seen by the light it lets in, not by what it reflects.
 */
const WATER_LIGHT_ELEVATION_DEG = 45;
const WATER_LIGHT_ACROSS = Math.cos((WATER_LIGHT_ELEVATION_DEG * Math.PI) / 180) * Math.SQRT1_2;
const WATER_LIGHT_UP = Math.sin((WATER_LIGHT_ELEVATION_DEG * Math.PI) / 180);
/**
 * The steepest a surface of water stands (map px a map px): the crest of the steepest wave, 120 degrees (Stokes), its
 * sides at 30 degrees. Steeper, the water falls down a step: it is not lit as a face (WATER_FRAG).
 */
const WATER_STEEPEST_SLOPE = Math.tan(Math.PI / 6);
/** The slope of the water is worked out where a cell and the four around it hold at least this (map px): a shore is
 * not a slope of the water. */
const SLOPE_WET_PX = 2;
/** The pack the slope of the water is told in: green east, blue south, 128 level, SLOPE_UNITS a slope of 1 (to 1 either
 * way; steeper is told as 1). */
export const SLOPE_PACK = 11;
const SLOPE_UNITS = 127;
/** How far (map pixels) a slope of 1 of the wind sea bends what the water reflects. */
const SEA_RIPPLE_PX = 24;
/** A current this fast (cells a second, 0.27 m/s) reads in full on a thin film: its ripples and its tint. */
const RUNNING_FULL_CELLS = 0.5;
/** How much of the colour of the water a film shows (see filmCover): lying still, and running. */
const STILL_FILM = 0.05;
const RUNNING_FILM = 0.35;
/**
 * The reflectance of a ground soaked, against the same ground dry (linear, visible light). Porous soils lose about
 * half of it: 0.4 to 0.6 for soils (Lobell & Asner 2002, Soil Sci. Soc. Am. J. 66:722), a loam's albedo from about
 * 0.30 dry to 0.14 wet (Idso et al. 1975, J. Appl. Meteorol. 14:109), sand about 0.4 dry and 0.23 wet; 0.45 for a beach sand,
 * the darker end of the soils, so that a wet beach reads at once as it does. Rock, gravel and
 * grass are a choice, not sourced: a stone does not drink (a film only), the blades of grass are not porous.
 */
export const WET_REFLECTANCE = {
    earth: 0.54,
    meadow: 0.54,
    clay: 0.48,
    sand: 0.45,
    rock: 0.8,
    gravel: 0.65,
    grass: 0.9,
} as const;
const SRGB_GAMMA = 2.2;
/** The weights of the red, green and blue in the luminance (Rec. 709, linear). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;
/**
 * How much a wet ground deepens its colour, 0 (a plain darkening) to 1 (each channel darkened as a grey of its own
 * brightness would be): half, a choice; the sources give the darkening, not how much the colour deepens.
 */
const WET_DEEPENING = 0.5;
/** How fast the reflectance falls with the moisture of the soil (0 to 1): most of the darkening by half of it. */
const MOISTURE_CURVE = 6;
/**
 * The moisture of a soil (0 to 1, Meadow.ts) from which its surface is wet. The server keeps the water of the soil, the
 * eye sees its first millimetres, which dry first: under this the water is in the depth and the surface is dry and
 * light, over it the surface is wet and soon as dark as it gets. A clear wet line, as on a beach: a choice, not sourced.
 */
export const SURFACE_WET_MOISTURE = 0.25;
/** How sharp the wet line is: the moisture over which it goes from dry to wet, bent by the noise of the edges, is 1/this. */
const WET_LINE_GAIN = 3;
/** A number as GLSL reads it. */
const glsl = (value: number): string => value.toFixed(4);
/** How strong the dark of the hollows and the light of the mounts are, against the bare relief: the water and the
 * textures already tell the depth. */
const RELIEF_SHADE = 0.6;
/** Texture units the ground shader needs: the weights, six soils, the grass and the snow. */
const UNITS_NEEDED = 9;
/** Compiles in the shaders what draws the relief in 3/4: only where the graphics card can (GroundSplat.create). */
const OBLIQUE_DEFINE = "#define OBLIQUE 1\n";
/** Compiles in the water shader the wind sea: only where the graphics card has the precision and the uniforms. */
const WIND_SEA_DEFINE = "#define WIND_SEA 1\n";
/** The picture of the heights is the last texture of each shader. */
const GROUND_HEIGHTS_UNIT = 9;
const WATER_HEIGHTS_UNIT = 4;

const SOIL_KEYS = [
    GROUND_TEXTURES.earth,
    GROUND_TEXTURES.meadow,
    GROUND_TEXTURES.clay,
    GROUND_TEXTURES.sand,
    GROUND_TEXTURES.rock,
    GROUND_TEXTURES.gravel,
] as const;

const COMMON_GLSL = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying vec2 outTexCoord;

uniform sampler2D uData;
uniform vec4 uArea;   // x, y, width, height of the area, in map pixels
uniform vec2 uCells;  // columns, rows
uniform float uTime;  // seconds
// How far each noise has drifted, in cells of its noise (ShaderNoise.groundDrifts): computed on the processor in 64
// bits, going round where the noise repeats, so that a noise never jumps however long the page stays open.
uniform vec2 uFireDrift;
uniform vec4 uPoolNearA;
uniform vec2 uPoolNearB;
uniform vec4 uPoolFarA;
uniform vec2 uPoolFarB;
uniform vec4 uWaterNearA;
uniform vec2 uWaterNearB;
uniform vec4 uWaterFarA;
uniform vec2 uWaterFarB;
uniform vec4 uIceA;
uniform vec2 uIceB;
uniform vec4 uFrothA;
uniform vec2 uFrothB;
uniform vec4 uBoilA;
uniform vec2 uBoilB;
uniform float uGlint;
uniform float uWavePhase;
#ifdef OBLIQUE
// The relief seen in 3/4 (ObliqueView.ts): 1 when it is, and the exact heights of the cells of the area, on two bytes:
// the ground on the left half of the picture, what is seen (the ground, or the water over it) on the right half. Only
// where the graphics card can (GroundSplat.create): elsewhere none of this is compiled.
uniform float uOblique;
uniform sampler2D uHeights;
#endif
// How many rows of the screen a pixel of the ground seen here takes: 1 on flat ground, more on a face.
float gStretch;
// The row of the screen this pixel is at, in map pixels, and the height of what is seen at it.
float gScreenRow;
float gSeenHeight;

${NOISE_GLSL}


// One pack of the weights at a point of the map, smooth between the centres of the cells.
vec3 packIn(float index, vec2 cell) {
    float across = mod(index, ${PACKS_ACROSS}.0);
    float down = floor(index / ${PACKS_ACROSS}.0);
    vec2 uv = vec2(
        (cell.x + across * uCells.x) / (uCells.x * ${PACKS_ACROSS}.0),
        1.0 - (cell.y + down * uCells.y) / (uCells.y * ${PACKS_DOWN}.0)
    );
    return texture2D(uData, uv).rgb;
}

vec3 pack(float index, vec2 world) {
    return packIn(index, clamp((world - uArea.xy) / uArea.zw * uCells, vec2(0.5), uCells - 0.5));
}

// One pack at the centre of the cell of a point: its exact value, never blended with a neighbour (a colour, a style).
vec3 packNearest(float index, vec2 world) {
    vec2 cell = floor(clamp((world - uArea.xy) / uArea.zw * uCells, vec2(0.0), uCells - 1.0)) + 0.5;
    return packIn(index, cell);
}

#ifdef OBLIQUE
// The height at a point of the map, in map pixels, straight between the centres of the cells: of the ground (0.0), or
// of what is seen there (1.0: the ground, or the water over it).
float heightIn(float which, vec2 world) {
    vec2 cell = clamp((world - uArea.xy) / uArea.zw * uCells, vec2(0.5), uCells - 0.5);
    vec3 bytes = texture2D(uHeights, vec2((cell.x + which * uCells.x) / (uCells.x * 2.0), 1.0 - cell.y / uCells.y)).rgb;
    return (bytes.r * 65280.0 + bytes.g * 255.0) / ${HEIGHT_SCALE}.0 - ${HEIGHT_OFFSET}.0;
}

// The row of the screen a point of the map is drawn at, in 3/4: higher by half the height of what is seen there.
float rowOf(vec2 world) {
    return world.y - clamp(heightIn(1.0, world) * ${DROP_SCALE}, -${MAX_DROP}.0, ${MAX_RISE}.0);
}
#endif

// The point of the map seen at this pixel, snapped to the pixels of the map: the patterns keep the pixel art. Flat, the
// point under the pixel. In 3/4 (the twin of seenPoint in ObliqueView.ts, same steps): the southernmost point drawn at
// this row, found walking north from as far south as anything is drawn that high, a row of cell centres at a time,
// then halved between the last two.
vec2 worldPoint() {
    vec2 screen = floor(uArea.xy + vec2(outTexCoord.x, 1.0 - outTexCoord.y) * uArea.zw) + 0.5;
    gStretch = 1.0;
    gScreenRow = screen.y;
    gSeenHeight = 0.0;
#ifdef OBLIQUE
    if (uOblique > 0.5) {
        float cell = uArea.w / uCells.y;
        vec2 south = vec2(screen.x, screen.y + ${MAX_RISE}.0);
        float rowSouth = rowOf(south);
        if (rowSouth <= screen.y) return floor(south) + 0.5;
        vec2 north = vec2(screen.x, (ceil(south.y / cell - 0.5) - 0.5) * cell);
        for (int walked = 0; walked < ${OBLIQUE_STEPS}; walked++) {
            float rowNorth = rowOf(north);
            if (rowNorth <= screen.y) {
                gStretch = (rowSouth - rowNorth) / max(south.y - north.y, 0.001);
                float low = north.y;
                float high = south.y;
                for (int halving = 0; halving < ${OBLIQUE_HALVINGS}; halving++) {
                    float middle = (low + high) * 0.5;
                    if (rowOf(vec2(screen.x, middle)) <= screen.y) low = middle;
                    else high = middle;
                }
                // Drawn at this row: higher than its place by half its height.
                gSeenHeight = ((low + high) * 0.5 - screen.y) * 2.0;
                return vec2(screen.x, floor((low + high) * 0.5) + 0.5);
            }
            south = north;
            rowSouth = rowNorth;
            north.y -= cell;
        }
        return floor(south) + 0.5;
    }
#endif
    return screen;
}

// A ground texture repeated at its own size, fixed to the map.
vec4 ground(sampler2D tex, vec2 size, vec2 world) {
    return texture2D(tex, fract(world / size));
}

float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
}

// An edge bent by the noise of the map, only where the weight is between 0 and 1.
float bend(float level, float noise, float strength) {
    return clamp(level + noise * strength * 4.0 * level * (1.0 - level), 0.0, 1.0);
}

// How wet the soil is from its moisture as the server keeps it (pack 9, green): fast with the first water, then level
// (groundWetness is the twin of this rule).
float soakedOf(float moisture) {
    return (1.0 - exp(-${MOISTURE_CURVE}.0 * moisture)) / (1.0 - exp(-${MOISTURE_CURVE}.0));
}

float soakedAt(vec2 world) {
    return soakedOf(pack(9.0, world).g);
}
`;

const GROUND_FRAG = `${COMMON_GLSL}
uniform sampler2D uSoil0;
uniform sampler2D uSoil1;
uniform sampler2D uSoil2;
uniform sampler2D uSoil3;
uniform sampler2D uSoil4;
uniform sampler2D uSoil5;
uniform sampler2D uGrass;
uniform sampler2D uSnow;
uniform vec2 uSoilSize;
uniform vec2 uGrassSize;
uniform vec2 uSnowSize;
uniform float uAutumn;
uniform float uReliefShade;
uniform float uFrost;
uniform float uWet;

// The height of the ground at a point, in map pixels: raised over the map, or dug under it.
float heightAt(vec2 world) {
    vec3 relief = pack(3.0, world);
    return (relief.g - relief.r) * 255.0;
}

// How much the height of a texture counts against its weight where two soils meet; rocks stand out most.
const float HEIGHT = 0.35;
const float BLEND = 0.02;

// The score of a soil at a point: its weight, its edge bent, raised by the brightness (height) of its texture.
float score(float weight, vec4 sample, float height, float index, vec2 world) {
    if (weight <= 0.001) return -1.0;
    float wobble = vnoise(world / 22.0 + index * 13.7) - 0.5;
    return bend(weight, wobble, 0.9) + luma(sample.rgb) * height;
}

// The colour of a ground of this reflectance (wet over dry) this wet: darker by the reflectance, its colour deepened
// (wetColor is the twin of this rule).
vec3 wetColour(vec3 colour, float reflectance, float wet) {
    float target = 1.0 - (1.0 - reflectance) * clamp(wet, 0.0, 1.0);
    if (target >= 0.9999) return colour;
    vec3 weights = vec3(${LUMA.map(glsl).join(", ")});
    vec3 linear = pow(max(colour, vec3(0.0)), vec3(${glsl(SRGB_GAMMA)}));
    float lit = clamp(dot(linear, weights), 0.02, 0.98);
    float power = 1.0 + log(target) / log(lit) * ${glsl(WET_DEEPENING)};
    vec3 deep = pow(linear, vec3(power));
    float scale = target * dot(linear, weights) / max(0.0001, dot(deep, weights));
    return pow(min(vec3(1.0), deep * scale), vec3(1.0 / ${glsl(SRGB_GAMMA)}));
}

// Height blending: only the soils close to the best score show, the others fade out over BLEND.
void blend(inout vec4 sum, float score, float best, vec4 sample) {
    float share = max(score - best + BLEND, 0.0);
    sum += vec4(sample.rgb * share, share);
}

void main() {
    vec2 world = worldPoint();
    vec3 a = pack(0.0, world);
    vec3 b = pack(1.0, world);
    vec3 c = pack(2.0, world);

    vec4 t0 = ground(uSoil0, uSoilSize, world);
    vec4 t1 = ground(uSoil1, uSoilSize, world);
    vec4 t2 = ground(uSoil2, uSoilSize, world);
    vec4 t3 = ground(uSoil3, uSoilSize, world);
    vec4 t4 = ground(uSoil4, uSoilSize, world);
    vec4 t5 = ground(uSoil5, uSoilSize, world);
    float s0 = score(a.r, t0, HEIGHT, 0.0, world);
    float s1 = score(a.g, t1, HEIGHT, 1.0, world);
    float s2 = score(a.b, t2, HEIGHT, 2.0, world);
    float s3 = score(b.r, t3, HEIGHT, 3.0, world);
    float s4 = score(b.g, t4, HEIGHT * 2.2, 4.0, world);
    float s5 = score(b.b, t5, HEIGHT * 1.5, 5.0, world);
    float best = max(max(max(s0, s1), max(s2, s3)), max(s4, s5));
    vec4 sum = vec4(0.0);
    blend(sum, s0, best, t0);
    blend(sum, s1, best, t1);
    blend(sum, s2, best, t2);
    blend(sum, s3, best, t3);
    blend(sum, s4, best, t4);
    blend(sum, s5, best, t5);
    float soils = clamp(a.r + a.g + a.b + b.r + b.g + b.b, 0.0, 1.0);
    float edgeNoise = 0.65 * vnoise(world / 26.0) + 0.35 * vnoise(world / 9.0 + 17.3) - 0.5;
    float soilAlpha = step(0.5, bend(soils, edgeNoise, 1.5));
    vec3 color = sum.a > 0.0 ? sum.rgb / sum.a : vec3(0.0);
    // Where two soils meet, a soft groove: the seam reads as a change of ground, not a fade.
    float mixed = sum.a > 0.0 ? 1.0 - clamp((sum.a - BLEND) / BLEND, 0.0, 1.0) : 0.0;
    color *= 1.0 - 0.12 * mixed;
    vec4 outColor = vec4(color * soilAlpha, soilAlpha);
    // The reflectance of the ground soaked against dry (WET_REFLECTANCE): by its soil, earth where none is painted (as
    // the server counts it), then by what lies over it.
    float weights = a.r + a.g + a.b + b.r + b.g + b.b;
    float tone = weights > 0.001
        ? (a.r * ${glsl(WET_REFLECTANCE.earth)} + a.g * ${glsl(WET_REFLECTANCE.meadow)}
            + a.b * ${glsl(WET_REFLECTANCE.clay)} + b.r * ${glsl(WET_REFLECTANCE.sand)}
            + b.g * ${glsl(WET_REFLECTANCE.rock)} + b.b * ${glsl(WET_REFLECTANCE.gravel)}) / weights
        : ${glsl(WET_REFLECTANCE.earth)};

    // In 3/4 a ground dug or raised is drawn away from its place, and the tiles of the map stay where they are: they
    // must not show under it. Where no soil is painted, grass (what a bare ground dug always was, seen in 3/4).
    float groundHeight = 0.0;
#ifdef OBLIQUE
    if (uOblique > 0.5) {
        groundHeight = heightIn(0.0, world);
        if (abs(groundHeight) > 0.5 && outColor.a < 1.0) {
            vec3 turf = ground(uGrass, uGrassSize, world).rgb * 0.82;
            outColor += vec4(turf, 1.0) * (1.0 - outColor.a);
        }
    }
#endif

    // The grass, in tufts: a thin meadow shows its brightest blades first, a full one covers everything.
    float cover = c.r;
    if (cover > 0.002) {
        vec4 grass = ground(uGrass, uGrassSize, world);
        float field = 0.55 * luma(grass.rgb) + 0.45 * fbm(world / 14.0);
        cover = bend(cover, edgeNoise, 1.2);
        float threshold = 1.0 - cover;
        float grassAlpha = step(threshold, field) * step(0.02, cover);
        vec3 blade = grass.rgb;
        if (uAutumn > 0.0) {
            // Autumn: the grass yellows a little, in wide patches; it stays a meadow, not straw. The fallen leaves
            // are the seasonal decor of the map, not drawn here.
            vec3 yellowed = blade * vec3(1.12, 0.98, 0.66) + vec3(0.05, 0.02, 0.0);
            blade = mix(blade, yellowed, (0.3 + 0.35 * vnoise(world / 90.0)) * uAutumn);
        }
        outColor = vec4(blade * grassAlpha, grassAlpha) + outColor * (1.0 - grassAlpha);
        tone = mix(tone, ${glsl(WET_REFLECTANCE.grass)}, grassAlpha);
    }

    // What the weather and the fire did to the meadow: straw where it dried, ash where it burnt, the glow of the fire.
    vec3 burnt = pack(4.0, world);
    float ash = pack(3.0, world).b;
    float straw = burnt.r;
    float fire = burnt.g;
    if (straw > 0.002) {
        float dry = step(1.0 - bend(straw, edgeNoise, 1.2), 0.5 * hash(floor(world)) + 0.5 * fbm(world / 10.0));
        // Cured grass, in wide patches from bleached blond to dry khaki (STRAW_COLOR is their middle), with a grain
        // kept narrow enough that the palest straw stays darker than the sand.
        vec3 strawColor = mix(vec3(0.753, 0.659, 0.439), vec3(0.663, 0.608, 0.4), vnoise(world / 48.0 + 5.1));
        strawColor *= 0.9 + 0.15 * hash(floor(world / 2.0) + 3.0);
        float strawAlpha = dry * 0.92;
        outColor = vec4(strawColor * strawAlpha, strawAlpha) + outColor * (1.0 - strawAlpha);
        tone = mix(tone, ${glsl(WET_REFLECTANCE.grass)}, strawAlpha);
    }
    if (ash > 0.002) {
        // Burnt ground in patches, flecked with grey ash: it goes back patch by patch as the grass grows again.
        float burntField = 0.6 * fbm(world / 12.0) + 0.4 * hash(floor(world / 2.0));
        float ashAlpha = step(1.0 - bend(ash, edgeNoise, 1.2), burntField + 0.15) * 0.85;
        float fleck = step(0.86, hash(floor(world) + 11.0));
        vec3 ashColor = mix(vec3(0.09, 0.075, 0.06), vec3(0.45, 0.43, 0.4), fleck);
        outColor = vec4(ashColor * ashAlpha, ashAlpha) + outColor * (1.0 - ashAlpha);
    }
    if (fire > 0.002) {
        float glow = step(1.0 - fire, 0.5 + 0.5 * vnoise(world / 6.0 + uFireDrift.x)) * 0.85;
        vec3 glowColor = mix(vec3(1.0, 0.48, 0.1), vec3(1.0, 0.8, 0.3), vnoise(world / 4.0 + uFireDrift.y));
        outColor = vec4(glowColor * glow, glow) + outColor * (1.0 - glow);
        tone = mix(tone, 1.0, glow);
    }

    // The snow of the heights, its edge bent like the soils.
    float snow = c.g;
    if (snow > 0.002) {
        vec4 flakes = ground(uSnow, uSnowSize, world);
        float snowAlpha = step(0.45, bend(snow, edgeNoise + (luma(flakes.rgb) - 0.8) * 0.4, 1.4));
        outColor = vec4(flakes.rgb * snowAlpha, snowAlpha) + outColor * (1.0 - snowAlpha);
        tone = mix(tone, 1.0, snowAlpha);
    }

    // The ground wet (groundWetness): by the rain of the air of the player (Frost.ts), by the moisture of its soil the
    // server keeps, under the water of the relief (pack 8, blue): the most of the three, never their sum. Darker as
    // its soil drinks (tone), in clear steps, with a sheen; then white with frost when it freezes.
    float outdoors = step(0.5, pack(4.0, world).b);
    // The rain darkens the grounds the shaders paint, as before; the moisture and the water, those of the server,
    // wet the tiles of the map too.
    float rain = outColor.a > 0.002 ? uWet * outdoors : 0.0;
    // The surface is wet from SURFACE_WET_MOISTURE on (groundWetness): a clear line, smoothed between the tiles the
    // server keeps it by and bent by the same noise as the edges of the soils; past it, soon as dark as it gets.
    float moisture = pack(9.0, world).g;
    float line = clamp((moisture - ${glsl(SURFACE_WET_MOISTURE)}) * ${glsl(WET_LINE_GAIN)} + 0.5, 0.0, 1.0);
    float surface = step(0.5, bend(line, edgeNoise, 1.5));
    float wet = min(1.0, max(max(rain, surface * soakedOf(moisture)), pack(8.0, world).b));
    if (wet > 0.001) {
        // The colour deepens (wetColour), it is not veiled; over a ground the shaders do not paint (the tiles of the
        // map, whose colour the shader does not know), a veil of the darkening of a wet earth.
        if (outColor.a > 0.002) outColor.rgb = wetColour(outColor.rgb / outColor.a, tone, wet) * outColor.a;
        float veil = (1.0 - outColor.a) * (1.0 - ${glsl(Math.pow(WET_REFLECTANCE.earth, 1 / SRGB_GAMMA))}) * wet;
        outColor.a += veil;
        // A soaked ground glints here and there: the white of the sky, no colour of its own.
        float sheen = step(0.9, fbm(world / 5.0)) * smoothstep(0.6, 1.0, wet) * 0.15;
        outColor.rgb += vec3(sheen) * outColor.a;
    }
    // No frost holds where the ground burns, nor on its ash while it is still warm.
    if (uFrost * outdoors > 0.001 && fire + ash < 0.02) {
        float rime = step(1.0 - uFrost * 0.9, 0.55 * fbm(world / 9.0) + 0.45 * hash(floor(world) + 7.0));
        float rimeAlpha = rime * 0.8;
        outColor = vec4(vec3(0.9, 0.95, 1.0) * rimeAlpha, rimeAlpha) + outColor * (1.0 - rimeAlpha);
    }

    // The relief, in clear steps: the dark of a hollow, the light of a mount, the slopes lit from the north-west. The
    // same shades as the bare relief (TerrainShading), cut in bands and bent at their edges like the soils.
    vec3 relief = pack(3.0, world);
    float cellPx = uArea.z / uCells.x;
    float east = heightAt(world + vec2(cellPx, 0.0)) - heightAt(world - vec2(cellPx, 0.0));
    float south = heightAt(world + vec2(0.0, cellPx)) - heightAt(world - vec2(0.0, cellPx));
    float dither = (hash(floor(world / 2.0)) - 0.5) * 0.18 + edgeNoise * 0.25;
    float slope = clamp((east + south) / 64.0, -1.0, 1.0);
    slope = floor(slope * 4.0 + 0.5 + dither) / 4.0;
    float dug = relief.r * 255.0;
    float raised = relief.g * 255.0;
    float hollow = dug > 0.5 ? 0.5 * pow(min(1.0, dug / 96.0), 0.7) : 0.0;
    float mount = raised > 0.5 ? 0.3 * pow(min(1.0, raised / 96.0), 0.7) : 0.0;
    hollow = max(0.0, floor(hollow * 8.0 + 0.5 + dither) / 8.0) * uReliefShade;
    mount = max(0.0, floor(mount * 8.0 + 0.5 + dither) / 8.0) * uReliefShade;
    float dark = clamp(hollow + max(-slope, 0.0) * 0.25, 0.0, 0.85);
    float light = clamp(mount + max(slope, 0.0) * 0.25, 0.0, 0.6);
    outColor = vec4(0.0, 0.0, 0.0, dark) + outColor * (1.0 - dark);
    outColor = vec4(vec3(light), light) + outColor * (1.0 - light);

#ifdef OBLIQUE
    if (uOblique > 0.5 && outColor.a > 0.0) {
        // A face: where the ground falls to the south, seen in 3/4, it is stretched down the screen. Rock, in strata
        // that follow the height, darker than the ground around it.
        float face = clamp((gStretch - 1.6) / 1.5, 0.0, 1.0);
        if (face > 0.0) {
            float seen = gSeenHeight;
            vec3 rock = ground(uSoil4, uSoilSize, vec2(world.x, gScreenRow)).rgb;
            float strata = 0.82 + 0.18 * step(0.5, fract(seen / 12.0 + 0.15 * vnoise(vec2(world.x / 9.0, 3.7))));
            outColor.rgb = mix(outColor.rgb, rock * strata * 0.62 * outColor.a, face);
        } else {
            // The level lines, in relief: one for 32 px of height or of depth, dark on its low side, light on its high
            // side; none between the level of the map and the first of them.
            float level = sign(groundHeight) * floor(abs(groundHeight) / 32.0);
            float west = heightIn(0.0, world - vec2(1.0, 0.0));
            float east = heightIn(0.0, world + vec2(1.0, 0.0));
            float north = heightIn(0.0, world - vec2(0.0, 1.0));
            float south = heightIn(0.0, world + vec2(0.0, 1.0));
            float highest = max(max(west, east), max(north, south));
            float lowest = min(min(west, east), min(north, south));
            float above = sign(highest) * floor(abs(highest) / 32.0);
            float below = sign(lowest) * floor(abs(lowest) / 32.0);
            if (above > level + 0.5) outColor.rgb *= 0.74;
            else if (below < level - 0.5) outColor.rgb += (vec3(outColor.a) - outColor.rgb) * 0.2;
        }
    }
#endif
    if (outColor.a <= 0.002) discard;
    gl_FragColor = outColor;
}
`;

const WATER_FRAG = `${COMMON_GLSL}
uniform float uStrength;
// What the water reflects (WaterReflection.ts): the sky, the clouds (the thickness texture of CloudLayer), the sun,
// the lamps at night (the night veil, where it is pierced).
uniform vec4 uSkyTone;       // colour of the sky, share of it
uniform sampler2D uCloudTexture;
uniform vec4 uCloudArea;     // the part of the map the thickness covers
uniform vec4 uCloudTone;     // colour of the clouds, share of them (0: none)
uniform vec3 uSun;           // towards the sun on the map, strength of its glint
uniform sampler2D uLampTexture;
uniform vec4 uLampArea;      // the part of the map the night veil covers
uniform float uLampOpacity;  // the opacity of the veil where no lamp shines (0: day)
uniform sampler2D uIceTexture;
uniform vec2 uIceSize;
uniform float uIce;
uniform float uSnow;
// 1 for a player who follows the weather of the server: the ice and the snow on it are those the server keeps, cell
// by cell; 0 for one who follows a place of their own: the ice of their own cold (uIce), the snow of their map.
uniform float uServerIce;
// The fronts of the waves of the comets fallen into the water (x, y, radius in map pixels, strength 0 to 1).
uniform vec4 uRing0;
uniform vec4 uRing1;
uniform vec4 uRing2;
uniform vec4 uRing3;

// The water raised by the front of a comet's wave, and lowered just behind it: -1 to 1.
float ringAt(vec4 ring, vec2 world) {
    if (ring.w <= 0.0) return 0.0;
    float d = distance(world, ring.xy) - ring.z;
    return ring.w * (exp(-d * d / 50.0) - 0.6 * exp(-(d + 9.0) * (d + 9.0) / 70.0));
}

float ringsAt(vec2 world) {
    return ringAt(uRing0, world) + ringAt(uRing1, world) + ringAt(uRing2, world) + ringAt(uRing3, world);
}

// The ice cracked or broken under an avatar (Ice/IceBreaks.ts): x, y, radius (map pixels), phase (0 to 1 while it
// cracks, 1 just broken to 2 frozen over again).
uniform vec4 uBreak0;
uniform vec4 uBreak1;
uniform vec4 uBreak2;
uniform vec4 uBreak3;

// The cracks (x) and the open water (y) of one break at a point.
vec2 breakOf(vec4 b, vec2 world) {
    if (b.w <= 0.0) return vec2(0.0);
    vec2 d = world - b.xy;
    float r = length(d);
    float cracking = min(b.w, 1.0);
    float healed = clamp(b.w - 1.0, 0.0, 1.0);
    float reach = b.z * (0.5 + 1.3 * cracking);
    if (r > reach + 6.0) return vec2(0.0);
    float angle = atan(d.y, d.x);
    float seed = hash(floor(b.xy));
    // Cracks running out from the point: seven spokes bent by a noise, and a ring where the ice bends.
    float spoke = abs(fract(angle / 6.28318 * 7.0 + seed * 7.0 + (vnoise(vec2(r / 7.0, seed * 13.0)) - 0.5) * 0.6) - 0.5);
    float line = 1.0 - smoothstep(0.0, 0.9 / max(r, 2.0) + 0.012, spoke);
    float ring = 1.0 - smoothstep(0.0, 1.0, abs(r - b.z * 0.55 * (0.4 + cracking)));
    float crack = max(line, ring * 0.7) * (1.0 - smoothstep(reach - 3.0, reach, r)) * (1.0 - healed);
    // Open water once broken, its edge ragged, the hole closing as it freezes over.
    float openR = b.w >= 1.0 ? b.z * (1.0 - healed) : 0.0;
    float open = 1.0 - step(openR, r + (vnoise(vec2(angle * 3.0, seed * 5.0)) - 0.5) * 6.0);
    return vec2(crack, open);
}

vec2 breaksAt(vec2 world) {
    return max(max(breakOf(uBreak0, world), breakOf(uBreak1, world)), max(breakOf(uBreak2, world), breakOf(uBreak3, world)));
}

// The ice cracked: dark lines of water seen through it, a light edge along them.
vec3 crackedIce(vec3 ice, float crack) {
    return mix(ice, vec3(0.2, 0.31, 0.4), crack * 0.85);
}

// Broken ice floating in an open hole: pale shards.
vec3 withShards(vec3 water, vec2 world, float open) {
    float shard = step(0.8, hash(floor(world / 3.0))) * open;
    return mix(water, vec3(0.86, 0.93, 0.98), shard * 0.9);
}

// The snow lying on the ice, in drifts that grow with the snow of the map.
vec3 snowOnIce(vec3 ice, vec2 world) {
    float snow = mix(uSnow, pack(2.0, world).g, uServerIce);
    if (snow <= 0.001) return ice;
    float drift = 0.6 * fbm(world / 11.0) + 0.4 * hash(floor(world / 2.0));
    float covered = step(1.0 - snow * 0.95, drift);
    return mix(ice, vec3(0.95, 0.97, 1.0) * (0.94 + 0.06 * hash(floor(world))), covered);
}

#ifdef WIND_SEA
${WIND_SEA_GLSL}
${WIND_SEA_WATER_GLSL}
#endif

const vec3 SHALLOW = vec3(0.1, 0.48, 0.52);
const vec3 DEEP = vec3(0.05, 0.17, 0.34);

// The slope of the surface of the water at a point (map px a map px, east and south): worked out on the processor from
// the very depths of the water (writeSlopes, the green and blue of SLOPE_PACK), straight between the cells.
vec2 waterSlopeAt(vec2 world) {
    return (pack(${SLOPE_PACK}.0, world).gb * 255.0 - 128.0) / ${glsl(SLOPE_UNITS)};
}

// How much light a face of water of this slope takes, over a level one: the cosine of the light on its normal
// (Lambert), the light from the north-west as the relief, WATER_LIGHT_ELEVATION_DEG over the horizon. 1 when level.
float waterFacing(vec2 slope) {
    vec3 normal = normalize(vec3(-slope, 1.0));
    vec3 light = vec3(${glsl(-WATER_LIGHT_ACROSS)}, ${glsl(-WATER_LIGHT_ACROSS)}, ${glsl(WATER_LIGHT_UP)});
    return max(0.0, dot(normal, light)) / ${glsl(WATER_LIGHT_UP)};
}

const vec3 FOAM = vec3(0.93, 0.97, 1.0);
// The haze of the spray a hurricane tears off the sea (seaSpray).
const vec3 SPRAY = vec3(0.86, 0.89, 0.91);

// Whether the pool goes on d map pixels around a point, in eight directions: false near its rim (its coping).
float poolAround(vec2 world, float d) {
    float least = 1.0;
    for (int i = 0; i < 8; i++) {
        float angle = float(i) * 0.785398;
        least = min(least, pack(5.0, world + vec2(cos(angle), sin(angle)) * d).r);
    }
    return step(0.5, least);
}

// A pool at a point inside its shape: its coping along the rim, then its tiled floor through its water (or its ice).
vec4 poolColor(vec2 world, float t) {
    vec3 style = packNearest(5.0, world);
    vec3 water = packNearest(6.0, world);
    vec3 coping = packNearest(7.0, world);
    if (poolAround(world, 6.0) < 0.5) {
        // Coping stones, 8 px a side, their joints dark, the inner edge lit.
        vec2 stone = mod(world, 8.0);
        float joint = max(step(7.0, stone.x), step(7.0, stone.y));
        vec3 c = coping * (0.94 + 0.08 * hash(floor(world / 8.0))) * (1.0 - 0.2 * joint);
        c *= mix(1.08, 1.0, poolAround(world, 3.0));
        return vec4(c, 1.0);
    }
    float depthPx = style.g * 255.0;
    float deep = clamp(depthPx / 160.0, 0.0, 1.0);
    bool cold = style.b < 0.5 && step(0.5, pack(4.0, world).b) > 0.5 &&
        uIce >= 0.1 + 0.9 * min(1.0, ${POOL_ICE_DEPTH_PX}.0 / ${DEEP_ICE_PX}.0);
    // A painted pool has the ice the server keeps on it for a player who follows its weather; a pool placed as an
    // image (the green of pack 8), which the server does not know, keeps the rule of the cold.
    vec3 kept = pack(8.0, world);
    bool frozen = uServerIce > 0.5 && kept.g < 0.5 ? kept.r >= 0.0707 : cold;
    vec2 broken = breaksAt(world);
    if (broken.y > 0.5) frozen = false;
    // How full the pool is, 0 to 1: a painted pool holds the water of the relief, which the server fills (it may
    // have been emptied); a pool placed as an image is always full.
    float held = pack(2.0, world).b * ${WATER_SCALE_PX}.0;
    float fill = kept.g > 0.5 ? 1.0 : clamp(held / max(1.0, min(depthPx, ${WATER_SCALE_PX}.0) - 4.0), 0.0, 1.0);
    // Wet as soon as a film of water lies on its floor; how much of the colour of deep water it takes follows its
    // level, so a pool half emptied looks half empty: its tiles show through a thin, pale water.
    float wetness = smoothstep(0.0, 0.06, fill);
    if (frozen && fill > 0.05) {
        vec3 ice = texture2D(uIceTexture, fract(world / uIceSize)).rgb;
        return vec4(crackedIce(snowOnIce(ice * mix(vec3(1.0), water, 0.15), world), broken.x), 1.0);
    }
    // The floor tiles, 16 px, seen through the water: the deeper, the more the water's own colour.
    vec2 tile = mod(world, 16.0);
    float grout = max(step(15.0, tile.x), step(15.0, tile.y));
    vec3 floorColor = mix(vec3(0.9, 0.95, 0.96), vec3(0.72, 0.82, 0.86), grout);
    // Emptied, the dry tiles of its floor show, darker towards its walls; the water comes back over them as it fills.
    vec3 dry = floorColor * 0.86;
    vec3 seen = floorColor * mix(vec3(1.0), water * 0.6 + 0.4, 0.35 + 0.65 * fill);
    vec3 c = mix(seen, water * 0.55, (0.3 + 0.55 * deep) * fill);
    c = mix(dry, c, wetness);
    // The walls shade the water along them.
    c *= mix(0.82, 1.0, poolAround(world, 12.0));
    // Caustics over the floor, and a glint now and then on the surface.
    vec2 p = world / 34.0;
    float n1 = fbmDrift(p, uPoolNearA, uPoolNearB);
    float n2 = fbmDrift(p * 1.7 + 5.0, uPoolFarA, uPoolFarB);
    float lines = 1.0 - smoothstep(0.0, 0.05, abs(n1 - n2));
    c += lines * mix(0.2, 0.08, deep) * wetness;
    float glint = step(0.993, hash(floor(world / 2.0) + uGlint)) * smoothstep(0.55, 0.7, n2);
    c = mix(c, vec3(1.0), glint * 0.7 * wetness);
    return vec4(c, 1.0);
}

// The sky, the clouds, the sun and the lamps mirrored by the water, bent by its waves (ripple, map pixels).
vec3 reflected(vec3 water, vec2 world, vec2 ripple, float waves) {
    water = mix(water, uSkyTone.rgb, uSkyTone.a);
    if (uCloudTone.a > 0.0) {
        vec2 uv = (world + ripple - uCloudArea.xy) / uCloudArea.zw;
        if (uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0) {
            float cloud = smoothstep(0.1, 0.3, texture2D(uCloudTexture, vec2(uv.x, 1.0 - uv.y)).r);
            water = mix(water, uCloudTone.rgb, cloud * uCloudTone.a);
        }
    }
    if (uSun.z > 0.0) {
        // A wave facing the sun throws its light back: bright sparks along the crests, towards the sun.
        float facing = max(0.0, dot(normalize(ripple + vec2(0.0001)), uSun.xy));
        water += vec3(1.0, 0.94, 0.78) * pow(facing, 6.0) * waves * uSun.z * 0.7;
    }
    if (uLampOpacity > 0.0) {
        // The light of a lamp on the shore stretched down over the water, wavering with it.
        vec2 uv = (world + vec2(ripple.x * 0.6, ripple.y * 1.6 - 10.0) - uLampArea.xy) / uLampArea.zw;
        if (uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0) {
            float veil = texture2D(uLampTexture, vec2(uv.x, 1.0 - uv.y)).a;
            float lit = clamp(1.0 - veil / uLampOpacity, 0.0, 1.0);
            water += vec3(1.0, 0.84, 0.58) * lit * (0.25 + 0.35 * waves);
        }
    }
    return water;
}

// How much water is over a point: 0 dry, 1 at the shore line, more inside.
float wetAt(vec2 world) {
    return pack(2.0, world).b;
}

void main() {
    vec2 world = worldPoint();
    float t = uTime;
    float depth = wetAt(world);
    // Next to a pool, the depth smoothed between the cells would spill the water of the pool half a cell over its
    // coping: there the water is that of the cell itself, so a dry terrace stays dry up to the stones. The corner of
    // a cell of the pool left outside its rounded shape shows no water: it is under the coping.
    float poolEdge = pack(5.0, world).r;
    if (poolEdge > 0.02 && poolEdge <= 0.5) {
        depth = packNearest(5.0, world).r > 0.5 ? 0.0 : packNearest(2.0, world).b;
    }
    // The ice (Frost.ts): it takes the shallows first, the deep water last; frozen, nothing moves any more. Its ragged
    // edge never reaches over 1: at the full cold (-15 °C) the deep water freezes whole, as isFrozen says.
    float depthPx = depth * ${WATER_SCALE_PX}.0;
    float frozenAt = min(
        1.0,
        0.1 + 0.9 * min(1.0, depthPx / ${DEEP_ICE_PX}.0) + (vnoise(world / 14.0) - 0.5) * 0.08
    );
    float outdoors = step(0.5, pack(4.0, world).b);
    // The ice of the server: the root of its thickness over a metre, 0.0707 at the 5 mm one slips on.
    float kept = pack(8.0, world).r;
    float keptFrozen = step(0.0707, kept + (vnoise(world / 14.0) - 0.5) * 0.02);
    float frozen = depthPx > 0.0 ? mix(step(frozenAt, uIce) * outdoors, keptFrozen, uServerIce) : 0.0;
    vec2 broken = frozen > 0.5 ? breaksAt(world) : vec2(0.0);
    frozen *= 1.0 - broken.y;
    float still = 1.0 - frozen;
    // The shore: the water of a cell reaches the middle of the next, bent by a noise that drifts slowly (lapping).
    // However thin, water reaches the edge of its cell: whether a cell holds any (pack 8, blue), apart from how
    // deep it is, keeps a film of a few centimetres from vanishing (waterShoreLevel is the twin of this rule).
    float level = max(clamp(depth * ${SHORE_GAIN}.0, 0.0, 1.0), pack(8.0, world).b);
    float drift = fbmDrift(world / 18.0, uIceA * still, uIceB * still) - 0.5;
    float edge = bend(level, drift, 1.3);
    float cover = step(0.5, edge);

    // The ground around the water, darkened by the wet: the mean of the water a cell around.
    float around = 0.0;
    float cellPx = uArea.z / uCells.x;
    for (int i = 0; i < 8; i++) {
        float angle = float(i) * 0.785398;
        around += wetAt(world + vec2(cos(angle), sin(angle)) * cellPx * 0.9);
    }
    float damp = clamp(around * 2.5, 0.0, 1.0) * (1.0 - cover);
    if (damp > 0.001) {
        // The coping of a pool keeps the ground around it dry: no dark ring of wet earth on a terrace.
        float nearPool = 0.0;
        for (int i = 0; i < 8; i++) {
            float angle = float(i) * 0.785398;
            nearPool = max(nearPool, pack(5.0, world + vec2(cos(angle), sin(angle)) * cellPx * 0.9).r);
        }
        damp *= 1.0 - step(0.25, nearPool);
    }
    vec4 outColor = vec4(0.0, 0.0, 0.0, 0.3 * damp);
    // The ground shader darkens the soil by its moisture as the server keeps it: this ring adds only what that left.
    outColor *= 1.0 - soakedAt(world);

    if (cover > 0.001 && frozen > 0.5) {
        // Ice as on the rinks of the map, a little darker over the deep water under it.
        vec3 ice = texture2D(uIceTexture, fract(world / uIceSize)).rgb;
        ice *= 1.0 - 0.12 * clamp(depthPx / 128.0, 0.0, 1.0);
        ice = crackedIce(snowOnIce(ice, world), broken.x);
        // A thin ice of the server lets the water show through; one that bears a walker (50 mm) is whole.
        float thick = clamp(kept * kept * 1000.0 / 50.0, 0.0, 1.0);
        float iceAlpha = mix(0.96, mix(0.6, 0.96, thick), uServerIce) * cover;
        outColor = vec4(ice * iceAlpha, iceAlpha) + outColor * (1.0 - iceAlpha);
    } else if (cover > 0.001) {
        // The water takes its own colour as the light goes down through it and back: it is absorbed along the way
        // (Beer-Lambert), so the colour saturates with the depth instead of going on darkening (WATER_ATTENUATION_PX).
        float deep = 1.0 - exp(-depth * ${WATER_SCALE_PX}.0 / ${glsl(WATER_ATTENUATION_PX)});
        vec3 water = mix(SHALLOW, DEEP, deep);
        // A film thinner than the shore of the water (SHORE_PX) is clear: a few centimetres of water have no colour,
        // the wet ground shows through it, deepened by the ground shader, under the glints of its surface. The colour
        // of the water comes with its depth.
        // A film that runs reads as water (filmCover): a light tint, and ripples drawn out along the current that
        // slide with it, at its own speed (FLOW_PACK: cells a second).
        float film = smoothstep(1.0, ${glsl(SHORE_FILM_PX)}, depthPx);
        vec2 current = (pack(${FLOW_PACK}.0, world).rg * 255.0 - 128.0) / ${FLOW_UNITS}.0;
        float pace = length(current);
        float running = clamp(pace / ${glsl(RUNNING_FULL_CELLS)}, 0.0, 1.0);
        float alpha = mix(0.5, 0.92, deep)
            * mix(mix(${glsl(STILL_FILM)}, ${glsl(RUNNING_FILM)}, running), 1.0, film);

        // The waves of the comets: a bright crest running to the shores, a dark trough behind, the surface pushed.
        float shock = ringsAt(world);
        water += shock * 0.22;
        alpha = clamp(alpha + abs(shock) * 0.15, 0.0, 1.0);

        // The surface: two noises sliding across each other; where they cross, bright lines of light (caustics
        // over the shallows, glints over the deep).
        vec2 p = (world + vec2(shock * 5.0)) / 46.0;
        float n1 = fbmDrift(p, uWaterNearA, uWaterNearB);
        float n2 = fbmDrift(p * 1.6 + 9.0, uWaterFarA, uWaterFarB);
        float lines = 1.0 - smoothstep(0.0, 0.04, abs(n1 - n2));
        water += lines * mix(0.14, 0.07, deep);
        water *= 0.9 + 0.2 * n1;
        // The wind sea (WindSeaShader.ts), on open water outdoors: its waves light and shade the water, bend what it
        // reflects, and their crests break into foam.
        float open = outdoors * step(${WHITECAP_MIN_DEPTH_PX}.0, depthPx);
        // The surface of the water itself aslant (a dome under the low of a hurricane, the water piled up by its
        // wind, a wave of a flood): the light it lets into the water follows the cosine of the light on its face
        // (Lambert), from the north-west as the relief, so the colour the water gives back is lit or shaded as much:
        // the share of it that is the water's own (deep), not the ground seen through a film. A surface steeper than
        // a wave can be (WATER_STEEPEST_SLOPE) is water falling down a step, not a face of water: left as it was. A
        // level water is left exactly as it was.
        vec2 surfaceSlope = waterSlopeAt(world);
        float face = 1.0 - smoothstep(${glsl(WATER_STEEPEST_SLOPE)}, ${glsl(1.25 * WATER_STEEPEST_SLOPE)},
            length(surfaceSlope));
        float facing = waterFacing(surfaceSlope);
        water *= mix(1.0, facing, deep * face);
        vec2 seaRipple = vec2(0.0);
        float seaWhite = 0.0;
        float spray = 0.0;
#ifdef WIND_SEA
        if (uSea.z > 0.5 && open > 0.5) {
            seaWindHere(world);
            gSeaDepthPx = depthPx;
            seaAmplitudes(pack(${FETCH_PACK}.0, world).r * ${FETCH_GLSL_METRES}, depthPx * ${glsl(MAP_PX_METRES)});
            seaWhite = seaFoam(world);
            // In a hurricane the spray hides the waves: less light and shade, less of what the water reflects. Its
            // haze is laid over the foam too, further down.
            spray = seaSpray(world);
            if (spray > 0.0) {
                water *= 1.0 + ${glsl(SEA_SHADE)} * (1.0 - spray) * seaLight(gSeaLight);
                water = mix(water, SPRAY, spray);
                seaRipple = gSeaLight * ${glsl(SEA_RIPPLE_PX)} * (1.0 - spray);
            } else {
                water *= 1.0 + ${glsl(SEA_SHADE)} * seaLight(gSeaLight);
                seaRipple = gSeaLight * ${glsl(SEA_RIPPLE_PX)};
            }
        }
#endif
        water = reflected(
            water,
            world,
            vec2(n1 - 0.5, n2 - 0.5) * 12.0 + seaRipple,
            lines + 0.3 * n2 + min(1.0, length(seaRipple) * ${glsl(1 / SEA_RIPPLE_PX)})
        );
        float glint = step(0.992, hash(floor(world / 2.0) + uGlint)) * smoothstep(0.55, 0.7, n2);
        water = mix(water, FOAM, glint * 0.8);
        water = withShards(water, world, broken.y);
        alpha = max(alpha, glint * 0.8);
        if (running > 0.01 && film < 0.99) {
            vec2 along = current / max(pace, 0.0001);
            float down = dot(world, along) - t * pace * cellPx;
            float across = dot(world, vec2(-along.y, along.x));
            float ripple = smoothstep(0.6, 0.78, vnoise(vec2(down / 12.0, across / 2.5)) * 0.65
                + vnoise(vec2(down / 5.0, across / 1.5) + 7.0) * 0.35);
            float shown = ripple * running * (1.0 - film) * 0.7;
            water = mix(water, FOAM, shown);
            alpha = max(alpha, shown);
        }

        // The foam where the water meets the shore: a band that comes and goes, broken by a fine noise.
        float band = step(0.5, edge) * (1.0 - step(0.66, edge));
        float wave = 0.5 + 0.5 * sin(uWavePhase + drift * 12.0);
        float froth = smoothstep(0.35, 0.6, fbmDrift(world / 5.0, uFrothA, uFrothB) * (0.6 + 0.6 * wave));
        // A film too thin to break does not froth.
        float foam = band * froth * film;

        // The foam of the waves that break and of the floods that advance (BreakingFoam.ts, the red of pack 9):
        // a froth torn by a fine noise that boils, whole where the foam is strong, in flecks where it fades.
        float broken = pack(9.0, world).r;
        float boil = fbmDrift(world / 3.5, uBoilA, uBoilB);
        float surf = smoothstep(0.78 - 0.62 * broken, 0.9 - 0.62 * broken, boil) * step(0.03, broken);
        foam = max(foam, surf * 0.92);

        // The foam of the crests of the wind sea that break, and the foam they left (WindSeaShader.ts).
        foam = max(foam, seaWhite * 0.95);

        // The foam lies on the surface and scatters the light it gets about evenly every way: a diffuse white, some
        // 55 % fresh and dense (Whitlock et al. 1982, Geophys. Res. Lett. 9:719), 22 % on the mean of whitecaps,
        // taken as a Lambertian reflector (Koepke 1984, Appl. Opt. 23:1816). A face of foam aslant is lit by the
        // cosine of the light on it as the water is (waterFacing), all of it, not only a share as the water (the
        // ground is not seen through it). Being white, it shows the slope the more: the dome of a hurricane reads on
        // its white sea. Never over white.
        // A slope under half a step of its pack is level water: its foam is the white itself.
        vec3 foamColor = FOAM;
        if (length(surfaceSlope) >= ${glsl(0.5 / SLOPE_UNITS)}) foamColor = min(FOAM * mix(1.0, facing, face), 1.0);
        water = mix(water, foamColor, foam);
        alpha = max(alpha, foam * 0.9);
        // The spray of a hurricane is in the air, over the water and its foam: a haze, not lit by their slope. It
        // was laid over the water above; the foam laid since covered its share of it: laid back over that share.
        if (spray > 0.0) water += spray * foam * (SPRAY - foamColor);

        float waterAlpha = alpha * cover;
        outColor = vec4(water * waterAlpha, waterAlpha) + outColor * (1.0 - waterAlpha);
    }

    outColor *= uStrength;

    // The pools (Terrain/Pools.ts): drawn whole, over the water of the relief, in their own colours.
    if (pack(5.0, world).r > 0.5) {
        vec4 pool = poolColor(world, t);
        outColor = pool + outColor * (1.0 - pool.a);
    }

    if (outColor.a <= 0.002) discard;
    gl_FragColor = outColor;
}
`;

let splatCount = 0;
/** How many waves of comets the water shader draws at once. */
const MAX_WATER_RINGS = 4;
/** How many cracks and holes of the ice the water shader draws at once (as IceBreaks.MAX_SHOWN_BREAKS). */
const MAX_ICE_BREAKS = MAX_SHOWN_BREAKS;

/** What the ground shader is given: the weight of each soil (by its number in the map), the grass, the snow. */
export interface GroundWeights {
    soils: Map<number, Uint8Array>;
    /** The cover of the grass, 0 to 255; undefined where none grows. */
    grass: Uint8Array | undefined;
    /** The snow, 0 to 255; undefined: none. */
    snow: Uint8Array | undefined;
    /** The ice the server keeps over the water, a byte a cell (iceByte); undefined: none. */
    ice?: Uint8Array;
    /** The moisture of the soil as the server keeps it, 0 (dry) to 255 (sodden); undefined: none known. */
    moisture?: Uint8Array;
    /** 0 in summer, 1 in autumn: the grass yellows. */
    autumn: number;
    /** How deep each cell is dug and how high it is raised, in map pixels (to 255). */
    dug: Uint8Array;
    raised: Uint8Array;
    /** The exact height of the ground of each cell, in map pixels: where it is drawn, seen in 3/4. Not read flat. */
    heights?: Float32Array;
    /** The straw, the ash and the fire of the meadow, 0 to 255; undefined: none. */
    straw: Uint8Array | undefined;
    ash: Uint8Array | undefined;
    fire: Uint8Array | undefined;
    /** 1 on the outdoor cells; undefined: all outdoors. Indoors the ground and the water never freeze nor get wet. */
    outdoor: Uint8Array | undefined;
    /** The styles of the pools of the map (their cells are among `soils`, see Terrain/Pools.ts). */
    poolStyles: readonly PoolStyle[] | undefined;
    /** The pools placed as images, drawn in the default style in their place: 1 cold, 2 heated (ImagePools.ts). */
    imagePools?: Uint8Array;
}

/**
 * The water of a drawing, told a few rows at a time: `rows` fills the rows from `fromRow` to
 * `toRow` (excluded) of the arrays it returns (the whole area each, the same arrays at each call) and returns them.
 */
export interface WaterRows {
    strength: number;
    rows(fromRow: number, toRow: number): WaterValues;
}

/**
 * The water over the cells of the area, a value (or two, for the current) a cell: its depth (TerrainWater.levelsOver),
 * the foam of its waves, its current (cells a second, east then south), its depth as it is (seen in 3/4), the fetch of
 * the wind over it (WindSea.fetchByte) and its depth unrounded (the slope of its surface is lit, writeSlopes).
 */
export interface WaterValues {
    wet: Uint8Array | undefined;
    foam?: Uint8Array;
    flow?: Float32Array;
    depths?: Float32Array;
    fetch?: Uint8Array;
    exact?: Float32Array;
}

/** A part of a drawing: worked out over `rows` rows, a few at a time, in order. */
export interface DrawingStage {
    rows: number;
    run(fromRow: number, toRow: number): void;
}

/** Rows of the weights worked out at a time, between two looks at the time left for the image. */
export const ROWS_PER_STEP = 8;

/**
 * The pass of the foam of the wind sea (WindSeaFoam): the weights of the ground, read as the water shader reads them,
 * tell it where the water is open and deep enough to break (as the water shader, WHITECAP_MIN_DEPTH_PX outdoors) and
 * the fetch of the wind there.
 */
const SEA_FOAM_FRAG = `${COMMON_GLSL}
${WIND_SEA_GLSL}
float seaOpenDepthPx(vec2 world) {
    float depthPx = pack(2.0, world).b * ${WATER_SCALE_PX}.0;
    float outdoors = step(0.5, pack(4.0, world).b);
    return outdoors * step(${WHITECAP_MIN_DEPTH_PX}.0, depthPx) * depthPx;
}
float seaFetchM(vec2 world) {
    return pack(${FETCH_PACK}.0, world).r * ${FETCH_GLSL_METRES};
}
${WIND_SEA_FOAM_GLSL}`;

/**
 * The textured grounds and the water of the relief, drawn by two shaders over an area of the map. Undefined from
 * `create` where the graphics card cannot run them (no WebGL, too few texture units): the masked grounds are drawn then.
 */
export class GroundSplat {
    private readonly key = `ground-splat-${++splatCount}`;
    private readonly groundShader: Phaser.GameObjects.Shader;
    private readonly waterShader: Phaser.GameObjects.Shader;
    private area: GroundArea | undefined;
    private pixels: ImageData | undefined;
    private strength = 1;
    private anyGround = false;
    private anyWater = false;
    /** The surface of the water over each cell, for its slope (waterLevels, writeSlopes). */
    private levels = new Float32Array(0);
    private anyPool = false;

    public static create(scene: Phaser.Scene, groundDepth: number, waterDepth: number): GroundSplat | undefined {
        const renderer = scene.game.renderer;
        if (!(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return undefined;
        const gl = renderer.gl;
        const units = Number(gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS));
        if (!(units >= UNITS_NEEDED)) return undefined;
        // The relief in 3/4 reads one more texture, and heights that only fit in precise numbers.
        const precise = (gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision ?? 0) > 0;
        // The wind sea sums its waves in precise numbers, with some forty uniforms more than the rest of the water.
        const vectors = Number(gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS));
        const sea = precise && vectors >= WIND_SEA_UNIFORM_VECTORS;
        return new GroundSplat(scene, groundDepth, waterDepth, units > UNITS_NEEDED && precise, sea);
    }

    private constructor(
        private readonly scene: Phaser.Scene,
        groundDepth: number,
        waterDepth: number,
        /** Whether these shaders can draw the relief in 3/4 on this graphics card. */
        private readonly canProject: boolean,
        /** Whether the water shader draws the wind sea on this graphics card. */
        private readonly canSea = false,
    ) {
        const time = (): number => shaderSeconds(this.scene.time.now);
        this.groundShader = scene.add
            .shader(
                {
                    name: "GroundSplat",
                    fragmentSource: `${canProject ? OBLIQUE_DEFINE : ""}${GROUND_FRAG}`,
                    setupUniforms: (setUniform: (name: string, value: unknown) => void) => {
                        this.setCommonUniforms(setUniform, time(), GROUND_HEIGHTS_UNIT);
                        SOIL_KEYS.forEach((_, index) => setUniform(`uSoil${index}`, index + 1));
                        setUniform("uGrass", 7);
                        setUniform("uSnow", 8);
                        setUniform("uSoilSize", this.sizeOf(SOIL_KEYS[0]));
                        setUniform("uGrassSize", this.sizeOf(GROUND_TEXTURES.grass));
                        setUniform("uSnowSize", this.sizeOf(GROUND_TEXTURES.snow));
                        setUniform("uAutumn", this.autumn);
                        setUniform("uReliefShade", RELIEF_SHADE);
                        setUniform("uFrost", this.cycle.frost);
                        setUniform("uWet", this.cycle.wet);
                    },
                },
                0,
                0,
                1,
                1,
                [
                    "__DEFAULT",
                    ...SOIL_KEYS,
                    GROUND_TEXTURES.grass,
                    GROUND_TEXTURES.snow,
                    ...(canProject ? ["__DEFAULT"] : []),
                ],
            )
            .setOrigin(0)
            .setDepth(groundDepth)
            .setVisible(false);
        this.waterShader = scene.add
            .shader(
                {
                    name: "WaterSplat",
                    fragmentSource: `${canProject ? OBLIQUE_DEFINE : ""}${canSea ? WIND_SEA_DEFINE : ""}${WATER_FRAG}`,
                    setupUniforms: (setUniform: (name: string, value: unknown) => void) => {
                        this.setCommonUniforms(setUniform, time(), WATER_HEIGHTS_UNIT);
                        setUniform("uStrength", this.strength);
                        setUniform("uIceTexture", 1);
                        setUniform("uIceSize", this.sizeOf(GROUND_TEXTURES.ice));
                        setUniform("uIce", this.cycle.ice);
                        setUniform("uSnow", this.snow);
                        setUniform("uServerIce", this.serverIce ? 1 : 0);
                        if (this.canSea) {
                            for (const [name, value] of windSeaUniforms(this.sea, time())) {
                                setUniform(name, value);
                            }
                            const foam = this.seaFoam?.shown();
                            setUniform("uSeaFoam", this.seaFoamUnit());
                            setUniform("uHurAirTex", this.seaFoamUnit() + 1);
                            setUniform(
                                "uSeaFoamArea",
                                foam
                                    ? [foam.area.x, foam.area.y, 1 / foam.area.width, 1 / foam.area.height]
                                    : [0, 0, 0, 0],
                            );
                        }
                        this.setReflectionUniforms(setUniform);
                        for (let index = 0; index < MAX_ICE_BREAKS; index++) {
                            const shown = this.breaks[index];
                            setUniform(
                                `uBreak${index}`,
                                shown ? [shown.x, shown.y, shown.radius, shown.phase] : [0, 0, 0, 0],
                            );
                        }
                        for (let index = 0; index < MAX_WATER_RINGS; index++) {
                            const ring = this.rings[index];
                            setUniform(
                                `uRing${index}`,
                                ring ? [ring.x, ring.y, ring.radius, ring.strength] : [0, 0, 0, 0],
                            );
                        }
                    },
                },
                0,
                0,
                1,
                1,
                [
                    "__DEFAULT",
                    GROUND_TEXTURES.ice,
                    "__DEFAULT",
                    "__DEFAULT",
                    ...(canProject ? ["__DEFAULT"] : []),
                    // The foam of the wind sea, then the wind of the air of a hurricane.
                    ...(canSea ? ["__DEFAULT", "__DEFAULT"] : []),
                ],
            )
            .setOrigin(0)
            .setDepth(waterDepth)
            .setVisible(false);
        if (canSea) {
            this.seaFoam = new WindSeaFoam(
                scene,
                SEA_FOAM_FRAG,
                () => (this.scene.textures.exists(this.key) ? this.key : "__DEFAULT"),
                () => (this.scene.textures.exists(this.airKey) ? this.airKey : "__DEFAULT"),
                (setUniform) => {
                    const area = this.area;
                    setUniform("uData", 1);
                    setUniform(
                        "uArea",
                        area ? [area.x, area.y, area.columns * area.cell, area.rows * area.cell] : [0, 0, 1, 1],
                    );
                    setUniform("uCells", area ? [area.columns, area.rows] : [1, 1]);
                },
            );
        }
    }

    /** The foam the breaking crests of the wind sea leave (WindSeaFoam), where the water shader draws that sea. */
    private readonly seaFoam: WindSeaFoam | undefined;

    /** The texture unit of the picture of the foam of the wind sea: after the heights, where they are read. */
    private seaFoamUnit(): number {
        return this.canProject ? WATER_HEIGHTS_UNIT + 1 : WATER_HEIGHTS_UNIT;
    }

    private autumn = 0;
    /** The relief seen in 3/4, and the picture of the exact heights it reads (ObliqueView.ts), made at its first use. */
    private oblique = false;
    private readonly heightsKey = `ground-heights-${splatCount}`;
    /** The picture of the wind of the air of a hurricane the sea reads (SeaAir), and the version it holds. */
    private readonly airKey = `ground-air-${splatCount}`;
    private airVersion = -1;
    private heights: ImageData | undefined;
    private groundHeights: Float32Array | undefined;
    private surfaceHeights = new Float32Array(0);

    /** Whether these shaders can draw the relief in 3/4 on this graphics card. */
    public projects(): boolean {
        return this.canProject;
    }

    /** The cycle of the water this player sees (Frost.ts): frost, ice and wet ground. */
    private cycle: WaterCycle = { frost: 0, ice: 0, wet: 0, snowMm: 0 };
    private snow = 0;
    /** Whether the ice drawn is the one the server keeps (GroundSource), not the one of this player's own cold. */
    private serverIce = false;
    private rings: readonly WaterRing[] = [];
    private breaks: readonly IceBreak[] = [];

    /** The cracks and the holes of the ice: the first MAX_ICE_BREAKS are drawn. */
    public setBreaks(breaks: readonly IceBreak[]): void {
        this.breaks = breaks;
    }
    /** The sea the wind raises on the water (WindSeaShader); undefined: none (a light wind, or no wind). */
    private sea: SeaDrawing | undefined;

    /** The drawing under way, a few rows at each image (see draw); undefined: none. */
    private drawing: RowDrawing | undefined;
    /** Whether the drawing under way draws the ground into the pixels shown last (an area of the same size). */
    private drawingOverGround = false;
    /** The ground of the pixels is not the one shown: a drawing of it was let go half done, or the shaders hidden. */
    private groundStale = false;
    /** The sums of the blur of the ground (smoothAcross), kept from one drawing to the next of the same size. */
    private across: Uint16Array[] = [];

    /** Whether a drawing is under way: nothing it draws shows before it is done. */
    public isDrawing(): boolean {
        return this.drawing !== undefined;
    }

    /**
     * The drawing under way is let go: what was drawn before stays shown. A ground half drawn over the pixels shown is
     * drawn again, whole, at the next drawing (needsGround).
     */
    public cancelDrawing(): void {
        if (this.drawing && this.drawingOverGround) this.groundStale = true;
        this.drawing = undefined;
    }

    /**
     * Whether a drawing over `area` must draw the ground with the water: none drawn yet, another size of area, or a
     * ground whose drawing was let go (cancelDrawing) or whose shaders were hidden (hide). Water alone is refused then.
     */
    public needsGround(area: GroundArea): boolean {
        return (
            this.groundStale ||
            this.pixels?.width !== area.columns * PACKS_ACROSS ||
            this.pixels.height !== area.rows * PACKS_DOWN
        );
    }

    /**
     * Works on the drawing under way, a few rows at a time, while `more` says there is time left in the image (one
     * step at least). Returns true when there is no drawing left: it was done, sent to the graphics card and shown.
     */
    public work(more: () => boolean): boolean {
        if (!this.drawing) return true;
        const done = this.drawing.work(more);
        if (done) this.drawing = undefined;
        return done;
    }

    /**
     * Starts a drawing of the ground (`ground`, when it changed) and of the water (`water`) over `area`, made a few
     * rows at a time by `work`, in place of one under way. The same bytes as a drawing of the whole area at once
     * (drawingStages); nothing shows before the drawing is done: a new size of area gets new pictures only then, and the
     * pixels are sent to the graphics card once, at the end. A whole drawing of a large map took up to tens of
     * milliseconds in one image (the hitches of the map seen from far, five times a second while the water moved).
     */
    public draw(
        area: GroundArea,
        ground: GroundWeights | undefined,
        water: WaterRows | undefined,
        /** Whether the relief is seen in 3/4 in this drawing: the shaders project it once the drawing is shown. */
        obliqueAsked = false,
    ): void {
        const { columns, rows } = area;
        const size = columns * rows;
        const width = columns * PACKS_ACROSS;
        const height = rows * PACKS_DOWN;
        const sameSize = this.pixels?.width === width && this.pixels.height === height;
        // Water alone is drawn over the weights it was drawn with: an area of another size, or a ground let go half
        // drawn, is drawn with its ground.
        if (!ground && this.needsGround(area)) return;
        const oblique = obliqueAsked && this.canProject;
        const pixels = sameSize && this.pixels ? this.pixels : opaquePixels(width, height);
        const heightsWanted = oblique && (ground ? ground.heights !== undefined : this.groundHeights !== undefined);
        const heights = heightsWanted
            ? this.heights?.width === columns * 2 && this.heights.height === rows
                ? this.heights
                : new ImageData(columns * 2, rows)
            : undefined;
        const levels = this.levels.length === size ? this.levels : new Float32Array(size);
        const surface = this.surfaceHeights.length === size ? this.surfaceHeights : new Float32Array(size);
        if (ground && (this.across[0]?.length !== size || this.across.length !== smoothedChannelCount())) {
            this.across = Array.from({ length: smoothedChannelCount() }, () => new Uint16Array(size));
        }
        const { stages, found } = drawingStages({
            data: pixels.data,
            columns,
            rows,
            ground,
            water,
            heights: heights?.data,
            groundHeights: ground ? ground.heights : this.groundHeights,
            levels,
            surface,
            across: this.across,
        });
        this.drawingOverGround = ground !== undefined && pixels === this.pixels;
        this.drawing = new RowDrawing(stages, () => {
            const newPixels = pixels !== this.pixels;
            const newHeights = heights !== undefined && heights !== this.heights;
            this.area = area;
            this.pixels = pixels;
            this.levels = levels;
            this.surfaceHeights = surface;
            if (heights) this.heights = heights;
            if (newPixels) this.makeTexture(this.key, width, height);
            if (newHeights) this.makeTexture(this.heightsKey, columns * 2, rows);
            if (newPixels || newHeights) this.setShaderTextures();
            if (newPixels) this.anyWater = false;
            // The relief in 3/4, and the see-through of the water, as this drawing was made for them: shown with it.
            this.oblique = oblique;
            if (water) this.strength = water.strength;
            if (ground) {
                this.groundStale = false;
                this.anyPool = found.anyPool;
                this.autumn = ground.autumn;
                this.anyGround = found.anyGround;
                if (heights && ground.heights) this.groundHeights = ground.heights;
            }
            if (heights && (ground?.heights || (water && this.groundHeights))) this.uploadHeights();
            const waterShown = water !== undefined && (found.anyWater || this.anyWater);
            if (waterShown) {
                // The water is gone from the whole area: nothing of the wind over it is told either.
                if (!found.anyWater) writeFetch(pixels.data, undefined, columns, rows);
                this.anyWater = found.anyWater;
            }
            if (ground || waterShown) {
                this.upload();
                // The ground under the water is wet: the ground shader darkens it, painted or not.
                this.place(this.groundShader, area, this.anyGround || this.anyWater);
                // The pools are drawn by the water shader, over the shades of the relief: it shows with them.
                this.place(this.waterShader, area, this.anyWater || this.anyPool);
            }
        });
    }

    /** A canvas texture of this size for the weights or the heights, in place of the one before (smooth). */
    private makeTexture(key: string, width: number, height: number): void {
        if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
        const canvas = this.scene.textures.createCanvas(key, width, height);
        canvas?.setFilter(Phaser.Textures.FilterMode.LINEAR);
    }

    /** Whether water is drawn: its surface moves, the scene must be drawn again for it. */
    /** The frost, the ice and the wet of now: read by the shaders at their next drawing. */
    public setCycle(cycle: WaterCycle): void {
        this.cycle = cycle;
    }

    /** The wind over the water: which way it blows (length 1) and the share of open water its whitecaps whiten. */
    /** What the water reflects; its textures bound again only when they change. */
    public setReflection(reflection: WaterReflection): void {
        const before = this.reflection;
        this.reflection = reflection;
        // Bound again when a texture changes or is gone: a destroyed texture bound to the shader breaks the drawing
        // of the whole game (the screen stays black).
        const gone = (key: string | undefined): boolean => key !== undefined && !this.scene.textures.exists(key);
        if (
            before.clouds?.key !== reflection.clouds?.key ||
            before.lamps?.key !== reflection.lamps?.key ||
            gone(reflection.clouds?.key) ||
            gone(reflection.lamps?.key)
        ) {
            this.bindWaterTextures();
        }
    }

    private reflection: WaterReflection = NO_WATER_REFLECTION;

    private bindWaterTextures(): void {
        const kept = (key: string | undefined): string =>
            key !== undefined && this.scene.textures.exists(key) ? key : "__DEFAULT";
        this.waterShader.setTextures([
            kept(this.key),
            GROUND_TEXTURES.ice,
            kept(this.reflection.clouds?.key),
            kept(this.reflection.lamps?.key),
            // Where these shaders can draw the relief in 3/4: the picture of the heights.
            ...(this.canProject ? [kept(this.heightsKey)] : []),
            // Last, where the water draws the wind sea: the foam its crests left, and the wind of the air of a hurricane.
            ...(this.canSea ? [kept(this.seaFoam?.shown()?.key), kept(this.airKey)] : []),
        ]);
    }

    private setReflectionUniforms(setUniform: (name: string, value: unknown) => void): void {
        const { sky, clouds, sun, lamps } = this.reflection;
        const rgb = (color: number): number[] => [
            ((color >> 16) & 0xff) / 255,
            ((color >> 8) & 0xff) / 255,
            (color & 0xff) / 255,
        ];
        const area = (rect: { x: number; y: number; width: number; height: number } | undefined): number[] =>
            rect ? [rect.x, rect.y, rect.width, rect.height] : [0, 0, 1, 1];
        setUniform("uSkyTone", [...rgb(sky.color), sky.share]);
        setUniform("uCloudTexture", 2);
        setUniform("uCloudArea", area(clouds?.area));
        setUniform("uCloudTone", clouds ? [...rgb(clouds.color), clouds.share] : [0, 0, 0, 0]);
        setUniform("uSun", [sun.x, sun.y, sun.strength]);
        setUniform("uLampTexture", 3);
        setUniform("uLampArea", area(lamps?.area));
        setUniform("uLampOpacity", lamps?.opacity ?? 0);
    }

    /**
     * The sea the wind raises on the water, read by the water shader at its next drawing; and the foam its crests
     * leave, made again when due around the view of the camera (coarser on a modest graphics card).
     */
    public setSea(
        sea: SeaDrawing | undefined,
        nowMs: number,
        view: { x: number; y: number; width: number; height: number },
        coarse: boolean,
    ): void {
        this.sea = sea;
        this.uploadAir(sea?.hurricane?.air);
        if (this.seaFoam?.update(nowMs, sea, view, coarse)) this.bindWaterTextures();
    }

    /** The picture of the wind of the air of a hurricane, sent again when the server told another field. */
    private uploadAir(air: SeaAir | undefined): void {
        if (!air || !this.canSea || air.version === this.airVersion) return;
        this.airVersion = air.version;
        const width = air.columns * 2;
        const height = air.rows;
        let texture = this.scene.textures.exists(this.airKey) ? this.scene.textures.get(this.airKey) : undefined;
        const source = texture?.source[0];
        if (
            !(texture instanceof Phaser.Textures.CanvasTexture) ||
            source?.width !== width ||
            source.height !== height
        ) {
            if (texture) this.scene.textures.remove(this.airKey);
            texture = this.scene.textures.createCanvas(this.airKey, width, height) ?? undefined;
            // Smooth: the wind is read straight between the points of its grid.
            texture?.setFilter(Phaser.Textures.FilterMode.LINEAR);
            this.bindWaterTextures();
        }
        if (!(texture instanceof Phaser.Textures.CanvasTexture)) return;
        texture.getContext().putImageData(new ImageData(air.pixels, width, height), 0, 0);
        refreshCanvasTexture(texture);
    }

    /** Whether the water shader draws the wind sea on this graphics card. */
    public drawsSea(): boolean {
        return this.canSea;
    }

    /** The fronts of the waves of the comets fallen into the water: the first MAX_WATER_RINGS are drawn. */
    public setRings(rings: readonly WaterRing[]): void {
        this.rings = rings;
    }

    public hasRings(): boolean {
        return this.rings.length > 0;
    }

    /** Whether the ice drawn is the one the server keeps, cell by cell (a player who follows its weather). */
    public setServerIce(serverIce: boolean): void {
        this.serverIce = serverIce;
    }

    /** How much the snow of the map covers the ground, 0 to 1: it lies on the ice too. */
    public setSnow(snow: number): void {
        this.snow = snow;
    }

    public hasWater(): boolean {
        return (this.anyWater || this.anyPool) && this.waterShader.visible;
    }

    public hide(): void {
        this.groundShader.setVisible(false);
        this.waterShader.setVisible(false);
        this.anyWater = false;
        this.anyGround = false;
        this.anyPool = false;
        // What the ground holds is forgotten: shown again, it is to be drawn again before any water over it.
        this.groundStale = true;
    }

    public destroy(): void {
        this.groundShader.destroy();
        this.waterShader.destroy();
        this.seaFoam?.destroy();
        if (this.scene.textures.exists(this.key)) this.scene.textures.remove(this.key);
        if (this.scene.textures.exists(this.heightsKey)) this.scene.textures.remove(this.heightsKey);
        if (this.scene.textures.exists(this.airKey)) this.scene.textures.remove(this.airKey);
    }

    /** The textures of the two shaders: the weights first, the heights last (a blank one until the relief is in 3/4). */
    private setShaderTextures(): void {
        const weights = this.scene.textures.exists(this.key) ? this.key : "__DEFAULT";
        // Without the 3/4, the shaders are the ones they always were: no texture more.
        const heights = !this.canProject
            ? []
            : [this.scene.textures.exists(this.heightsKey) ? this.heightsKey : "__DEFAULT"];
        this.groundShader.setTextures([weights, ...SOIL_KEYS, GROUND_TEXTURES.grass, GROUND_TEXTURES.snow, ...heights]);
        this.bindWaterTextures();
    }

    private uploadHeights(): void {
        const texture = this.scene.textures.get(this.heightsKey);
        if (!(texture instanceof Phaser.Textures.CanvasTexture) || !this.heights) return;
        texture.getContext().putImageData(this.heights, 0, 0);
        refreshCanvasTexture(texture);
    }

    private setCommonUniforms(
        setUniform: (name: string, value: unknown) => void,
        time: number,
        /** The texture unit of the heights (the last texture of the shader). */
        heightsUnit: number,
    ): void {
        const area = this.area;
        setUniform("uData", 0);
        setUniform("uTime", time);
        const drifts = groundDrifts(this.scene.time.now);
        setUniform("uFireDrift", drifts.fire);
        for (const [name, drift] of [
            ["uPoolNear", drifts.poolNear],
            ["uPoolFar", drifts.poolFar],
            ["uWaterNear", drifts.waterNear],
            ["uWaterFar", drifts.waterFar],
            ["uIce", drifts.ice],
            ["uFroth", drifts.froth],
            ["uBoil", drifts.boil],
        ] as const) {
            setUniform(`${name}A`, drift.first);
            setUniform(`${name}B`, drift.third);
        }
        setUniform("uGlint", drifts.glint);
        setUniform("uWavePhase", drifts.wave);
        if (this.canProject) {
            setUniform("uOblique", this.oblique ? 1 : 0);
            setUniform("uHeights", heightsUnit);
        }
        setUniform("uArea", area ? [area.x, area.y, area.columns * area.cell, area.rows * area.cell] : [0, 0, 1, 1]);
        setUniform("uCells", area ? [area.columns, area.rows] : [1, 1]);
    }

    private sizeOf(key: string): number[] {
        const source = this.scene.textures.exists(key) ? this.scene.textures.get(key).source[0] : undefined;
        return source ? [source.width, source.height] : [256, 256];
    }

    private upload(): void {
        const texture = this.scene.textures.get(this.key);
        if (!(texture instanceof Phaser.Textures.CanvasTexture) || !this.pixels) return;
        texture.getContext().putImageData(this.pixels, 0, 0);
        refreshCanvasTexture(texture);
    }

    private place(shader: Phaser.GameObjects.Shader, area: GroundArea, visible: boolean): void {
        shader
            .setPosition(area.x, area.y)
            .setSize(area.columns * area.cell, area.rows * area.cell)
            .setVisible(visible);
    }
}

/** What a drawing found while it was made: whether its ground, its pools and its water hold anything to draw. */
export interface DrawingFound {
    anyGround: boolean;
    anyPool: boolean;
    anyWater: boolean;
}

/**
 * The stages of a drawing of the weights (`data`, an area of `columns` × `rows` cells) and of the heights seen in 3/4
 * (`heights`, when drawn): the ground first (`ground`), then the water (`water`), each a few rows at a time. Run in
 * order over all their rows, they give the bytes of the ground then the water drawn over the whole area at once (as
 * they were drawn before). `levels` and `surface` are worked in (a value a cell); `found` is filled as they are run.
 */
export function drawingStages(options: {
    data: Uint8ClampedArray;
    columns: number;
    rows: number;
    ground: GroundWeights | undefined;
    water: WaterRows | undefined;
    heights: Uint8ClampedArray | undefined;
    groundHeights: ArrayLike<number> | undefined;
    levels: Float32Array;
    surface: Float32Array;
    /** The sums of the blur, smoothedChannelCount arrays of a value a cell; made here when not given. */
    across?: readonly Uint16Array[];
}): { stages: DrawingStage[]; found: DrawingFound } {
    const { data, columns, rows, ground, water, heights, groundHeights, levels, surface } = options;
    const size = columns * rows;
    const found: DrawingFound = { anyGround: false, anyPool: false, anyWater: false };
    const stages: DrawingStage[] = [];
    if (ground) {
        const pools = new Uint8Array(size);
        const across = options.across ?? Array.from({ length: smoothedChannelCount() }, () => new Uint16Array(size));
        stages.push({
            rows,
            run: (from, to) => {
                if (writeGround(data, ground, pools, columns, rows, from, to)) found.anyGround = true;
                writeMoisture(data, ground.moisture, columns, rows, from, to);
                for (let cell = from * columns; cell < to * columns; cell++) {
                    if (pools[cell] > 0 || (ground.imagePools?.[cell] ?? 0) > 0) found.anyPool = true;
                }
            },
        });
        // The colours of the pools around them, then the blur: each reads the rows around its own, all written first.
        stages.push({ rows, run: (from, to) => found.anyPool && spreadPoolColours(data, columns, rows, from, to) });
        stages.push({
            rows,
            run: (from, to) => found.anyGround && smoothAcross(data, columns, rows, across, from, to),
        });
        stages.push({ rows, run: (from, to) => found.anyGround && smoothDown(data, columns, rows, across, from, to) });
        const ownHeights = ground.heights;
        if (heights && ownHeights) {
            // Seen in 3/4: the exact heights of the ground, and of what is seen (the ground, until the water is told).
            stages.push({
                rows,
                run: (from, to) => {
                    writeHeights(heights, 0, ownHeights, columns, rows, from, to);
                    writeHeights(heights, 1, ownHeights, columns, rows, from, to);
                },
            });
        }
    }
    if (water) {
        let values: WaterValues | undefined;
        stages.push({
            rows,
            run: (from, to) => {
                values = water.rows(from, to);
                if (heights && groundHeights) {
                    for (let cell = from * columns; cell < to * columns; cell++) {
                        surface[cell] = (groundHeights[cell] ?? 0) + Math.max(0, values.depths?.[cell] ?? 0);
                    }
                    writeHeights(heights, 1, surface, columns, rows, from, to);
                }
                if (writeWater(data, values.wet, columns, rows, from, to)) found.anyWater = true;
                // The foam of the waves, in the red of pack 9.
                writeFoam(data, values.wet, values.foam, columns, rows, from, to);
                writeFlow(data, values.flow, columns, rows, from, to);
                writeFetch(data, values.fetch, columns, rows, from, to);
                // The surface of the water where it holds enough (its ground and the water over it): its slope is lit.
                if (values.exact) waterLevels(data, values.exact, levels, columns, rows, from, to);
            },
        });
        // The slope of a cell reads the surface of the rows on each side: the levels of every row are known first.
        stages.push({
            rows,
            run: (from, to) => writeSlopes(data, values?.exact ? levels : undefined, columns, rows, from, to),
        });
    }
    return { stages, found };
}

/**
 * A drawing made a few rows at a time (see drawingStages), then committed (sent to the graphics card and shown) once,
 * when all its stages are run.
 */
export class RowDrawing {
    private stage = 0;
    private row = 0;

    constructor(
        private readonly stages: readonly DrawingStage[],
        private readonly commit: () => void,
    ) {}

    /**
     * Runs ROWS_PER_STEP rows of the stage under way, again while `more` says there is time left (one step at least),
     * and commits the drawing once its last row is run. Returns whether it is done.
     */
    public work(more: () => boolean): boolean {
        do {
            const stage = this.stages[this.stage];
            if (!stage) break;
            const to = Math.min(stage.rows, this.row + ROWS_PER_STEP);
            if (this.row < to) stage.run(this.row, to);
            this.row = to;
            if (to >= stage.rows) {
                this.stage++;
                this.row = 0;
            }
        } while (this.stage < this.stages.length && more());
        if (this.stage < this.stages.length) return false;
        this.commit();
        return true;
    }
}

/**
 * The weights of the ground over the rows from `fromRow` to `toRow` (excluded) of an area: its soils, grass, snow,
 * relief, meadow, pools and ice, cell by cell (the moisture apart, writeMoisture). `pools` gets the style of pool of
 * each of these cells plus one (0: none). Returns whether any of them holds anything to draw.
 */
export function writeGround(
    data: Uint8ClampedArray,
    weights: GroundWeights,
    pools: Uint8Array,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): boolean {
    const at = (pack: number, cell: number): number => texel(pack, cell, columns, rows);
    for (const [code, cells] of weights.soils) {
        const style = poolStyleOf(code);
        if (style === undefined) continue;
        for (let cell = fromRow * columns; cell < toRow * columns; cell++) if (cells[cell]) pools[cell] = style + 1;
    }
    let any = false;
    for (let cell = fromRow * columns; cell < toRow * columns; cell++) {
        for (let soil = 0; soil < 6; soil++) {
            const value = weights.soils.get(soil + 1)?.[cell] ? 255 : 0;
            if (value) any = true;
            data[at(Math.floor(soil / 3), cell) + (soil % 3)] = value;
        }
        const grass = weights.grass?.[cell] ?? 0;
        const snow = weights.snow?.[cell] ?? 0;
        data[at(2, cell)] = grass;
        data[at(2, cell) + 1] = snow;
        const relief = at(3, cell);
        data[relief] = weights.dug[cell] ?? 0;
        data[relief + 1] = weights.raised[cell] ?? 0;
        data[relief + 2] = weights.ash?.[cell] ?? 0;
        const meadow = at(4, cell);
        data[meadow] = weights.straw?.[cell] ?? 0;
        data[meadow + 1] = weights.fire?.[cell] ?? 0;
        data[meadow + 2] = weights.outdoor ? (weights.outdoor[cell] ? 255 : 0) : 255;
        const image = weights.imagePools?.[cell] ?? 0;
        const style = pools[cell]
            ? poolStyleAt(weights.poolStyles, pools[cell] - 1)
            : image
              ? { ...DEFAULT_POOL_STYLE, hot: image === 2 }
              : undefined;
        const pool = at(5, cell);
        data[pool] = style ? 255 : 0;
        data[pool + 1] = style ? Math.min(255, Math.round(style.depthPx)) : 0;
        data[pool + 2] = style?.hot ? 255 : 0;
        writeColor(data, at(6, cell), style?.water);
        writeColor(data, at(7, cell), style?.coping);
        data[at(8, cell)] = weights.ice?.[cell] ?? 0;
        data[at(8, cell) + 1] = image ? 255 : 0;
        const moisture = weights.moisture?.[cell] ?? 0;
        if (grass || snow || style || moisture || data[relief] || data[relief + 1] || data[relief + 2]) any = true;
        if (data[meadow] || data[meadow + 1]) any = true;
    }
    return any;
}

/** Pixels for the weights, opaque: a canvas keeps its colours premultiplied, a weight in a transparent pixel is lost. */
function opaquePixels(width: number, height: number): ImageData {
    const pixels = new ImageData(width, height);
    for (let at = 3; at < pixels.data.length; at += 4) pixels.data[at] = 255;
    return pixels;
}

/**
 * The channels of each pack smoothed by smoothWeights. Not the water (it moves on its own), what is outdoors, the depth,
 * the hot water and the colours of the pools: they stay exact.
 */
export const SMOOTHED_CHANNELS: readonly (readonly number[])[] = [
    [0, 1, 2],
    [0, 1, 2],
    [0, 1],
    [0, 1, 2],
    [0, 1],
    [0],
    [],
    [],
    // The ice of the server too (pack 8): its edge follows a curve.
    [0],
    // The moisture (green); the foam of the waves (red) is written with the water, after.
    [1],
];

/**
 * Rounds the weights of the grounds over their neighbours (a 1-2-1 blur, within each pack): an edge between two
 * grounds follows a curve, not the stairs of the cells. Only the channels of SMOOTHED_CHANNELS. The blur is the same
 * across and down: each channel is summed across, in whole numbers, then down, and rounded once, which gives the same
 * bytes as the nine cells around each read one by one, ten times faster (it runs over the whole canvas at each
 * stroke of the relief tool and each change of the meadow: half a second on a map seen whole).
 */
export function smoothWeights(data: Uint8ClampedArray, columns: number, rows: number): void {
    const across = smoothedChannels().map(() => new Uint16Array(columns * rows));
    smoothAcross(data, columns, rows, across);
    smoothDown(data, columns, rows, across);
}

/** The channels smoothWeights blurs, pack by pack (see SMOOTHED_CHANNELS). */
function smoothedChannels(): { pack: number; channel: number }[] {
    const channels: { pack: number; channel: number }[] = [];
    for (let pack = 0; pack < PACKS; pack++) {
        for (const channel of SMOOTHED_CHANNELS[pack] ?? []) channels.push({ pack, channel });
    }
    return channels;
}

/** How many channels smoothWeights blurs: the arrays of sums smoothAcross fills. */
export function smoothedChannelCount(): number {
    return smoothedChannels().length;
}

/** Where the byte of a channel of the first cell of a pack is in the pixels of the weights (see texel). */
function channelStart(pack: number, channel: number, columns: number, rows: number): number {
    const width = columns * PACKS_ACROSS * 4;
    const origin = (Math.floor(pack / PACKS_ACROSS) * rows * width) / 4 + (pack % PACKS_ACROSS) * columns;
    return origin * 4 + channel;
}

/**
 * The first half of smoothWeights, over the rows from `fromRow` to `toRow` (excluded): each smoothed channel summed
 * across (1-2-1) into `across`, one array a channel (smoothedChannelCount of them). Every row is to be summed across
 * before any is summed down (smoothDown changes the bytes in place).
 */
export function smoothAcross(
    data: Uint8ClampedArray,
    columns: number,
    rows: number,
    across: readonly Uint16Array[],
    fromRow = 0,
    toRow = rows,
): void {
    const width = columns * PACKS_ACROSS * 4;
    smoothedChannels().forEach(({ pack, channel }, index) => {
        const first = channelStart(pack, channel, columns, rows);
        const sums = across[index];
        for (let row = fromRow; row < toRow; row++) {
            const line = first + row * width;
            for (let column = 0; column < columns; column++) {
                const left = data[line + Math.max(0, column - 1) * 4];
                const right = data[line + Math.min(columns - 1, column + 1) * 4];
                sums[row * columns + column] = left + 2 * data[line + column * 4] + right;
            }
        }
    });
}

/** The second half of smoothWeights, over the rows from `fromRow` to `toRow` (excluded): the sums added down, rounded. */
export function smoothDown(
    data: Uint8ClampedArray,
    columns: number,
    rows: number,
    across: readonly Uint16Array[],
    fromRow = 0,
    toRow = rows,
): void {
    const width = columns * PACKS_ACROSS * 4;
    smoothedChannels().forEach(({ pack, channel }, index) => {
        const first = channelStart(pack, channel, columns, rows);
        const sums = across[index];
        for (let row = fromRow; row < toRow; row++) {
            const above = Math.max(0, row - 1) * columns;
            const here = row * columns;
            const below = Math.min(rows - 1, row + 1) * columns;
            const line = first + row * width;
            for (let column = 0; column < columns; column++) {
                const total = sums[above + column] + 2 * sums[here + column] + sums[below + column];
                data[line + column * 4] = Math.round(total / 16);
            }
        }
    });
}

/** Where a cell of a pack is in the pixels of the weights (its red byte): the packs in a grid PACKS_ACROSS wide. */
/**
 * The colours of the pools also in the cells around them (their style, water and coping, not whether they are a pool):
 * the smoothed shape of a pool reaches into a cell beside it at an inner corner, drawn there in its colours, not black.
 */
export function spreadPoolColours(
    data: Uint8ClampedArray,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): void {
    // Only the cells beside a pool are written, and only from pool cells, which are never written, nor whether a cell is
    // a pool (the red of pack 5): nothing written is read, the rows can be spread a few at a time.
    const isPool = (column: number, row: number): boolean =>
        (data[texel(5, row * columns + column, columns, rows)] ?? 0) > 0;
    for (let row = fromRow; row < toRow; row++) {
        for (let column = 0; column < columns; column++) {
            if (isPool(column, row)) continue;
            const from = poolNeighbour(column, row, columns, rows, isPool);
            if (from === undefined) continue;
            const cell = row * columns + column;
            for (const pack of [5, 6, 7]) {
                const to = texel(pack, cell, columns, rows);
                const at = texel(pack, from, columns, rows);
                for (let channel = pack === 5 ? 1 : 0; channel < 3; channel++)
                    data[to + channel] = data[at + channel] ?? 0;
            }
        }
    }
}

function poolNeighbour(
    column: number,
    row: number,
    columns: number,
    rows: number,
    isPool: (column: number, row: number) => boolean,
): number | undefined {
    for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
            const x = column + dx;
            const y = row + dy;
            if (x >= 0 && y >= 0 && x < columns && y < rows && isPool(x, y)) return y * columns + x;
        }
    }
    return undefined;
}

/**
 * Writes the water of an area (pixels of water a cell, see TerrainWater.levelsOver) into the picture of the weights:
 * its depth (pack 2, blue) and, apart from it, whether a cell holds any (pack 8, blue). Returns whether any does.
 */
export function writeWater(
    data: Uint8ClampedArray,
    wet: Uint8Array | undefined,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): boolean {
    let any = false;
    for (let cell = fromRow * columns; cell < toRow * columns; cell++) {
        const depth = wet?.[cell] ?? 0;
        if (depth > 0) any = true;
        data[texel(2, cell, columns, rows) + 2] = Math.min(255, Math.round((depth * 255) / WATER_SCALE_PX));
        data[texel(8, cell, columns, rows) + 2] = depth > 0 ? 255 : 0;
    }
    return any;
}

/**
 * The level of the shore at a point, from the depth (0 to 1 of WATER_SCALE_PX) and the presence of water (0 to 1),
 * both smoothed between the cells: the water shader draws the point where this, bent by its noise, reaches one half.
 * The TypeScript twin of the rule of WATER_FRAG. A deep water reaches past the edge of its cell, as far as its depth
 * smoothed allows; however thin, water reaches the edge of its cell (the presence is one half there).
 */
export function waterShoreLevel(depth: number, present: number): number {
    return Math.max(Math.min(1, Math.max(0, depth * SHORE_GAIN)), present);
}

/**
 * The tone of a wet ground, against the same ground dry: how much of its colour is left (sRGB) when a ground of this
 * reflectance (wet over dry) is this wet (0 to 1). Water in the pores lowers the reflectance (Twomey, Bohren &
 * Mergenthaler 1986); the reflectance is linear, the colours drawn are sRGB. The twin of the rule of GROUND_FRAG.
 */
export function wetTone(reflectance: number, wet: number): number {
    return 1 - (1 - Math.pow(reflectance, 1 / SRGB_GAMMA)) * wet;
}

/**
 * How wet a ground is (0 to 1), from the rain of the air of the player (Frost.ts), the moisture of its soil as the
 * server keeps it (0 to 1, Meadow.ts) and the water over it (0 to 1, its presence): wet is wet, the most of the three,
 * never their sum. The reflectance falls fast with the first water then levels off (Lobell & Asner 2002). The twin of
 * the rule of GROUND_FRAG.
 */
/**
 * The colour (sRGB, 0 to 1) of a ground of this reflectance (wet over dry) this wet (0 to 1). Its luminance falls by the
 * reflectance; and as the light runs longer through the wet grains (Lekner & Dorf 1988, Twomey et al. 1986), a channel
 * the grains absorb more falls more: the colour deepens, its hue kept, never greyer. The twin of wetColour in GLSL.
 */
export function wetColor(colour: readonly number[], reflectance: number, wet: number): number[] {
    const target = 1 - (1 - reflectance) * Math.min(1, Math.max(0, wet));
    if (target >= 1) return [...colour];
    const linear = colour.map((channel) => Math.pow(Math.max(0, channel), SRGB_GAMMA));
    const luma = (rgb: readonly number[]): number => LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2];
    const lit = Math.min(0.98, Math.max(0.02, luma(linear)));
    const power = 1 + (Math.log(target) / Math.log(lit)) * WET_DEEPENING;
    const deep = linear.map((channel) => Math.pow(channel, power));
    const scale = (target * luma(linear)) / Math.max(1e-4, luma(deep));
    return deep.map((channel) => Math.pow(Math.min(1, channel * scale), 1 / SRGB_GAMMA));
}

export function groundWetness(rain: number, moisture: number, present: number): number {
    const soaked =
        moisture >= SURFACE_WET_MOISTURE
            ? (1 - Math.exp(-MOISTURE_CURVE * moisture)) / (1 - Math.exp(-MOISTURE_CURVE))
            : 0;
    return Math.min(1, Math.max(rain, soaked, present));
}

/** The byte of pack 9 that holds the moisture of the soil (green): the red is the foam of the waves. */
export const MOISTURE_CHANNEL = 1;

export function writeMoisture(
    data: Uint8ClampedArray,
    moisture: Uint8Array | undefined,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): void {
    for (let cell = fromRow * columns; cell < toRow * columns; cell++) {
        data[texel(9, cell, columns, rows) + MOISTURE_CHANNEL] = moisture?.[cell] ?? 0;
    }
}

export function writeFoam(
    data: Uint8ClampedArray,
    wet: Uint8Array | undefined,
    foam: Uint8Array | undefined,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): void {
    for (let cell = fromRow * columns; cell < toRow * columns; cell++) {
        data[texel(9, cell, columns, rows)] = (wet?.[cell] ?? 0) > 0 ? (foam?.[cell] ?? 0) : 0;
    }
}

/** The fetch of the wind over each cell (WindSea.fetchByte), into the red of FETCH_PACK; undefined: none. */
export function writeFetch(
    data: Uint8ClampedArray,
    fetch: Uint8Array | undefined,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): void {
    for (let cell = fromRow * columns; cell < toRow * columns; cell++) {
        data[texel(FETCH_PACK, cell, columns, rows)] = fetch?.[cell] ?? 0;
    }
}

/**
 * The surface of the water over each cell (map px: its ground, dug or raised, from the relief of pack 3, and the water
 * over it), NaN where it holds less than SLOPE_WET_PX.
 */
export function waterLevels(
    data: Uint8ClampedArray,
    exact: Float32Array,
    levels: Float32Array,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): void {
    for (let cell = fromRow * columns; cell < toRow * columns; cell++) {
        const held = exact[cell] ?? 0;
        const at = texel(3, cell, columns, rows);
        levels[cell] = held >= SLOPE_WET_PX ? data[at + 1] - data[at] + held : Number.NaN;
    }
}

/**
 * The slope of the surface of the water over each cell (map px a map px), across the cells on each side, into the green
 * (east) and blue (south) of SLOPE_PACK, 128 level, SLOPE_UNITS a slope of 1: from the surface over each cell (`levels`,
 * NaN where the water is too thin); level where a side is dry, the grid ends or the water falls down a step (steeper
 * than WATER_STEEPEST_SLOPE), and everywhere without levels.
 */
export function writeSlopes(
    data: Uint8ClampedArray,
    levels: Float32Array | undefined,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): void {
    const byte = (slope: number): number => Math.max(1, Math.min(255, Math.round(128 + slope * SLOPE_UNITS)));
    for (let row = fromRow; row < toRow; row++) {
        for (let column = 0; column < columns; column++) {
            const cell = row * columns + column;
            const at = texel(SLOPE_PACK, cell, columns, rows);
            let east = 128;
            let south = 128;
            if (levels && column > 0 && column + 1 < columns && row > 0 && row + 1 < rows) {
                const here = levels[cell];
                const west = levels[cell - 1];
                const eastward = levels[cell + 1];
                const north = levels[cell - columns];
                const southward = levels[cell + columns];
                // NaN on any side (too thin, or no water) leaves it level.
                if (
                    here === here &&
                    west === west &&
                    eastward === eastward &&
                    north === north &&
                    southward === southward
                ) {
                    const towardsEast = (eastward - west) / (2 * TERRAIN_CELL);
                    const towardsSouth = (southward - north) / (2 * TERRAIN_CELL);
                    // Steeper than a wave stands, the water falls down a step: told level, so that the slope read
                    // between this cell and the next does not sweep through the slopes of a face.
                    if (Math.hypot(towardsEast, towardsSouth) <= WATER_STEEPEST_SLOPE) {
                        east = byte(towardsEast);
                        south = byte(towardsSouth);
                    }
                }
            }
            data[at + 1] = east;
            data[at + 2] = south;
        }
    }
}

/** The current of each cell (cells a second, east then south, two a cell), into FLOW_PACK; undefined: still. */
export function writeFlow(
    data: Uint8ClampedArray,
    flow: Float32Array | undefined,
    columns: number,
    rows: number,
    fromRow = 0,
    toRow = rows,
): void {
    const byte = (speed: number): number =>
        128 + Math.max(-127, Math.min(127, Math.round((Number.isFinite(speed) ? speed : 0) * FLOW_UNITS)));
    for (let cell = fromRow * columns; cell < toRow * columns; cell++) {
        const at = texel(FLOW_PACK, cell, columns, rows);
        data[at] = byte(flow?.[cell * 2] ?? 0);
        data[at + 1] = byte(flow?.[cell * 2 + 1] ?? 0);
    }
}

/**
 * How much of the colour of the water a sheet this deep (map pixels) shows, running this fast (cells a second): from
 * SHORE_FILM_PX on, all of it, as a lake; thinner, a film is clear, the wet ground shows through it, and the more it
 * runs, the more it reads as water (a tint and ripples that slide with it). The twin of the rule of WATER_FRAG.
 */
export function filmCover(depthPx: number, speed: number): number {
    const smooth = (from: number, to: number, value: number): number => {
        const share = Math.max(0, Math.min(1, (value - from) / (to - from)));
        return share * share * (3 - 2 * share);
    };
    const film = smooth(1, SHORE_FILM_PX, depthPx);
    const running = Math.max(0, Math.min(1, speed / RUNNING_FULL_CELLS));
    const thin = STILL_FILM + (RUNNING_FILM - STILL_FILM) * running;
    return thin + (1 - thin) * film;
}

export function texel(pack: number, cell: number, columns: number, rows: number): number {
    const across = pack % PACKS_ACROSS;
    const down = Math.floor(pack / PACKS_ACROSS);
    const row = Math.floor(cell / columns) + down * rows;
    const column = (cell % columns) + across * columns;
    return (row * columns * PACKS_ACROSS + column) * 4;
}

function writeColor(data: Uint8ClampedArray, at: number, color: string | undefined): void {
    const value = color ? Number.parseInt(color.slice(1), 16) : 0;
    data[at] = (value >> 16) & 255;
    data[at + 1] = (value >> 8) & 255;
    data[at + 2] = value & 255;
}

// @vitest-environment jsdom
import * as Phaser from "phaser";
import { beforeAll, describe, expect, it } from "vitest";
import { GroundSplat } from "@wa/front/Phaser/Game/Terrain/GroundSplat";
import type { GroundWeights, WaterRows } from "@wa/front/Phaser/Game/Terrain/GroundSplat";
import type { GroundArea } from "@wa/front/Phaser/Game/Terrain/TexturedGround";

/** jsdom has no ImageData: the pixels of the weights are only bytes here. */
beforeAll(() => {
    if (typeof globalThis.ImageData === "undefined") {
        class Pixels {
            public readonly data: Uint8ClampedArray;
            constructor(
                public readonly width: number,
                public readonly height: number,
            ) {
                this.data = new Uint8ClampedArray(width * height * 4);
            }
        }
        Object.assign(globalThis, { ImageData: Pixels });
    }
});

interface FakeShader {
    config: { setupUniforms(setUniform: (name: string, value: unknown) => void): void };
    visible: boolean;
}

/**
 * A scene whose renderer passes for a WebGL one that can draw the relief in 3/4 (no wind sea): the shaders are
 * recorded, so that the uniforms they would be given can be read; the textures are kept by name.
 */
function createSplat() {
    const shaders: FakeShader[] = [];
    const textures = new Map<string, { source: { width: number; height: number }[] }>();
    const renderer: Phaser.Renderer.WebGL.WebGLRenderer = Object.create(Phaser.Renderer.WebGL.WebGLRenderer.prototype);
    const gl = {
        MAX_TEXTURE_IMAGE_UNITS: 1,
        MAX_FRAGMENT_UNIFORM_VECTORS: 2,
        FRAGMENT_SHADER: 3,
        HIGH_FLOAT: 4,
        getParameter: (name: number) => (name === 1 ? 16 : 0),
        getShaderPrecisionFormat: () => ({ precision: 23 }),
    };
    Object.assign(renderer, { gl });
    const scene = {
        game: { renderer },
        time: { now: 0 },
        add: {
            shader: (config: FakeShader["config"]) => {
                const shown: FakeShader = { config, visible: false };
                const handle = {
                    setOrigin: () => handle,
                    setDepth: () => handle,
                    setPosition: () => handle,
                    setSize: () => handle,
                    setTextures: () => handle,
                    setVisible: (visible: boolean) => {
                        shown.visible = visible;
                        return handle;
                    },
                };
                shaders.push(shown);
                return handle;
            },
        },
        textures: {
            exists: (key: string) => textures.has(key),
            remove: (key: string) => textures.delete(key),
            get: (key: string) => textures.get(key),
            createCanvas: (key: string, width: number, height: number) => {
                const texture = { source: [{ width, height }], setFilter: () => texture };
                textures.set(key, texture);
                return texture;
            },
        },
    };
    const splat = GroundSplat.create(scene as unknown as Phaser.Scene, 0.61, 0.66);
    if (!splat) throw new Error("no splat");
    const uniforms = (shader: FakeShader): Map<string, unknown> => {
        const values = new Map<string, unknown>();
        shader.config.setupUniforms((name, value) => values.set(name, value));
        return values;
    };
    return { splat, ground: shaders[0], water: shaders[1], uniforms };
}

const area: GroundArea = { x: 0, y: 0, columns: 5, rows: 20, cell: 32 };
const size = area.columns * area.rows;

function ground(): GroundWeights {
    return {
        soils: new Map([[1, new Uint8Array(size).fill(1)]]),
        grass: undefined,
        snow: undefined,
        autumn: 0,
        dug: new Uint8Array(size),
        raised: new Uint8Array(size),
        heights: new Float32Array(size).fill(4),
        straw: undefined,
        ash: undefined,
        fire: undefined,
        outdoor: undefined,
        poolStyles: undefined,
    };
}

function water(strength: number): WaterRows {
    const wet = new Uint8Array(size).fill(6);
    return { strength, rows: () => ({ wet }) };
}

/** Works on the drawing one step of rows at a time, as at each image, until it is shown. */
function finish(splat: GroundSplat): number {
    let images = 1;
    while (!splat.work(() => false)) images++;
    return images;
}

describe("GroundSplat drawings made a few rows at a time", () => {
    it("shows the water see-through, as the drawing was asked for, once it is shown", () => {
        const { splat, water: waterShader, uniforms } = createSplat();
        splat.draw(area, ground(), water(1));
        finish(splat);
        expect(uniforms(waterShader).get("uStrength")).toBe(1);
        // The relief tool opened: the water is drawn fainter, so the bottom shows through.
        splat.draw(area, undefined, water(0.45));
        expect(splat.work(() => false)).toBe(false);
        expect(uniforms(waterShader).get("uStrength")).toBe(1);
        finish(splat);
        expect(uniforms(waterShader).get("uStrength")).toBe(0.45);
    });

    it("projects the relief in 3/4 once the drawing made with its heights is shown, not before", () => {
        const { splat, ground: groundShader, uniforms } = createSplat();
        splat.draw(area, ground(), water(1));
        finish(splat);
        expect(uniforms(groundShader).get("uOblique")).toBe(0);
        splat.draw(area, ground(), water(1), true);
        expect(splat.work(() => false)).toBe(false);
        expect(uniforms(groundShader).get("uOblique")).toBe(0);
        finish(splat);
        expect(uniforms(groundShader).get("uOblique")).toBe(1);
        // And back to flat, the same way.
        splat.draw(area, ground(), water(1), false);
        splat.work(() => false);
        expect(uniforms(groundShader).get("uOblique")).toBe(1);
        finish(splat);
        expect(uniforms(groundShader).get("uOblique")).toBe(0);
    });

    it("draws the ground again, whole, after a drawing of it was let go half done", () => {
        const { splat, ground: groundShader } = createSplat();
        splat.draw(area, ground(), water(1));
        finish(splat);
        expect(splat.needsGround(area)).toBe(false);
        // A drawing of the ground let go (the view hidden meanwhile): what it wrote is not what is shown.
        splat.draw(area, ground(), water(1));
        splat.work(() => false);
        splat.cancelDrawing();
        expect(splat.isDrawing()).toBe(false);
        expect(splat.needsGround(area)).toBe(true);
        // Water alone is refused: it would be shown over a ground half drawn.
        splat.draw(area, undefined, water(1));
        expect(splat.isDrawing()).toBe(false);
        splat.draw(area, ground(), water(1));
        finish(splat);
        expect(splat.needsGround(area)).toBe(false);
        expect(groundShader.visible).toBe(true);
    });

    it("lets a drawing of the water alone go without drawing the ground again", () => {
        const { splat } = createSplat();
        splat.draw(area, ground(), water(1));
        finish(splat);
        splat.draw(area, undefined, water(1));
        splat.work(() => false);
        splat.cancelDrawing();
        expect(splat.needsGround(area)).toBe(false);
    });

    it("draws the ground again when shown after being hidden, the ground shader with it", () => {
        const { splat, ground: groundShader } = createSplat();
        splat.draw(area, ground(), undefined);
        finish(splat);
        expect(groundShader.visible).toBe(true);
        splat.hide();
        expect(groundShader.visible).toBe(false);
        expect(splat.needsGround(area)).toBe(true);
        splat.draw(area, ground(), water(1));
        finish(splat);
        expect(groundShader.visible).toBe(true);
    });

    it("needs the ground of an area of another size before any water over it", () => {
        const { splat } = createSplat();
        expect(splat.needsGround(area)).toBe(true);
        splat.draw(area, ground(), undefined);
        finish(splat);
        expect(splat.needsGround({ ...area, rows: 21 })).toBe(true);
    });
});

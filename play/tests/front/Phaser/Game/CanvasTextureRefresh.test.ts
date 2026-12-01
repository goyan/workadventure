import { describe, expect, it } from "vitest";
import { refreshCanvasTexture } from "../../../../src/front/Phaser/Game/CanvasTextureRefresh";

const LINEAR = 0;
const NEAREST = 1;
const GL_LINEAR = 9729;
const GL_NEAREST = 9728;

/**
 * A canvas texture as Phaser 4.2 handles it: setFilter keeps the mode asked for and uploads the canvas again with it;
 * refresh uploads the canvas again with the filter of the game (nearest, the game runs without antialiasing).
 * `webgl`: whether it has a texture on the graphics card and a WebGL renderer (not the canvas renderer).
 */
function texture(asked: number, webgl = true) {
    const glTexture = { minFilter: GL_NEAREST, magFilter: GL_NEAREST };
    const other = { minFilter: GL_NEAREST, magFilter: GL_NEAREST };
    const bound: (typeof glTexture | null)[] = [other];
    const parameters: [number, number][] = [];
    const bindings: (typeof glTexture | null)[] = [];
    const gl = {
        LINEAR: GL_LINEAR,
        NEAREST: GL_NEAREST,
        TEXTURE_2D: 3553,
        TEXTURE_MIN_FILTER: 10241,
        TEXTURE_MAG_FILTER: 10240,
        texParameteri(_target: number, name: number, value: number) {
            parameters.push([name, value]);
        },
    };
    const renderer = {
        gl,
        glTextureUnits: {
            units: bound,
            bind(target: typeof glTexture | null, unit: number) {
                bindings.push(target);
                bound[unit] = target;
            },
        },
    };
    const source = webgl ? { scaleMode: asked, glTexture, renderer } : { scaleMode: asked };
    const counts = { uploads: 0, setFilter: 0 };
    return {
        glTexture,
        other,
        bound,
        parameters,
        bindings,
        counts,
        source: [source],
        setFilter(mode: number) {
            source.scaleMode = mode;
            counts.setFilter += 1;
            counts.uploads += 1;
            glTexture.minFilter = mode === LINEAR ? GL_LINEAR : GL_NEAREST;
            glTexture.magFilter = glTexture.minFilter;
            return this;
        },
        refresh() {
            counts.uploads += 1;
            glTexture.minFilter = GL_NEAREST;
            glTexture.magFilter = GL_NEAREST;
            return this;
        },
    };
}

describe("a canvas texture drawn again", () => {
    it("keeps the smoothing it asked for, set on the texture of the graphics card", () => {
        const smooth = texture(LINEAR);
        refreshCanvasTexture(smooth);
        expect(smooth.bindings[0]).toBe(smooth.glTexture);
        expect(smooth.parameters).toEqual([
            [10241, GL_LINEAR],
            [10240, GL_LINEAR],
        ]);
        expect(smooth.glTexture.minFilter).toBe(GL_LINEAR);
        expect(smooth.glTexture.magFilter).toBe(GL_LINEAR);
    });

    it("keeps sharp pixels when it asked for them", () => {
        const sharp = texture(NEAREST);
        refreshCanvasTexture(sharp);
        expect(sharp.glTexture.minFilter).toBe(GL_NEAREST);
        expect(sharp.parameters).toEqual([]);
    });

    it("is uploaded once, not a second time to set its filter", () => {
        const smooth = texture(LINEAR);
        refreshCanvasTexture(smooth);
        expect(smooth.counts.uploads).toBe(1);
        expect(smooth.counts.setFilter).toBe(0);
    });

    it("leaves the texture bound before it bound again", () => {
        const smooth = texture(LINEAR);
        refreshCanvasTexture(smooth);
        expect(smooth.bound[0]).toBe(smooth.other);
        expect(smooth.other.minFilter).toBe(GL_NEAREST);
    });

    it("sets the filter the usual way without a texture of the graphics card", () => {
        const smooth = texture(LINEAR, false);
        refreshCanvasTexture(smooth);
        expect(smooth.counts.setFilter).toBe(1);
        expect(smooth.source[0].scaleMode).toBe(LINEAR);
    });
});

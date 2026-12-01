/** The texture of the graphics card behind a canvas texture, as Phaser 4.2 keeps it (WebGLTextureWrapper). */
interface GpuTexture {
    minFilter: number;
    magFilter: number;
}

/** What setting a filter needs of the WebGL renderer: its context, and the texture units it binds textures through. */
interface FilterRenderer {
    gl?: Pick<WebGLRenderingContext, "LINEAR" | "NEAREST" | "TEXTURE_2D" | "TEXTURE_MIN_FILTER" | "TEXTURE_MAG_FILTER"> & {
        texParameteri(target: number, name: number, value: number): void;
    };
    glTextureUnits?: {
        units: readonly (GpuTexture | null)[];
        bind(texture: GpuTexture | null, unit: number): void;
    };
}

/** What refreshCanvasTexture needs of a Phaser canvas texture. */
interface RefreshableTexture {
    source?: readonly { scaleMode: number; glTexture?: GpuTexture | null; renderer?: FilterRenderer }[];
    refresh(): unknown;
    setFilter(filterMode: number): unknown;
}

/** Phaser.Textures.FilterMode.LINEAR: smooth. */
const LINEAR_MODE = 0;

/**
 * Uploads a canvas texture again, keeping the filter it asked for. Phaser 4.2 uploads a canvas with the filter of the
 * game (nearest: the game runs without antialiasing), so a texture set to smooth (`setFilter(LINEAR)`) would show
 * sharp blocks from its first redrawing on. The mode asked for is kept on the source (`scaleMode`): set it again.
 *
 * The filter is set on the texture of the graphics card as it is: Phaser's `setFilter` uploads the whole canvas a
 * second time to do so (several megabytes for the ground of a large map, at each of its drawings).
 */
export function refreshCanvasTexture(texture: RefreshableTexture): void {
    texture.refresh();
    const source = texture.source?.[0];
    if (source === undefined) return;
    if (!setFilterInPlace(source.renderer, source.glTexture, source.scaleMode)) texture.setFilter(source.scaleMode);
}

/**
 * Sets the filter of an uploaded texture without uploading it again, as Phaser's `setTextureFilter` does apart from
 * the upload. False when there is no WebGL texture to set it on (the canvas renderer): the caller falls back.
 */
function setFilterInPlace(
    renderer: FilterRenderer | undefined,
    target: GpuTexture | null | undefined,
    mode: number,
): boolean {
    const gl = renderer?.gl;
    const units = renderer?.glTextureUnits;
    if (!gl || !units || !target) return false;
    const filter = mode === LINEAR_MODE ? gl.LINEAR : gl.NEAREST;
    if (target.minFilter === filter && target.magFilter === filter) return true;
    const previous = units.units[0] ?? null;
    units.bind(target, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    target.minFilter = filter;
    target.magFilter = filter;
    if (previous) units.bind(previous, 0);
    return true;
}

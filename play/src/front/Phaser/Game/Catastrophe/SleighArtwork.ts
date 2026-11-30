/**
 * The sleigh and its reindeer, drawn for the fork in pixel art by the code below (no image of anyone else): seen from
 * the side, flying to the right, the sleigh behind and three pairs of reindeer ahead, their legs in four images of a
 * gallop in the air. Each part is laid as simple shapes on a grid of colours, then outlined, as the pixel art of the
 * map is. A pure function: the game paints its texture from it, a test checks it, a script can save it as an image.
 */

/** The colours of the drawing, by the letter of the grid. */
const PALETTE: Readonly<Record<string, readonly [number, number, number]>> = {
    k: [43, 26, 18], // outline
    b: [139, 90, 43], // reindeer
    d: [95, 59, 28], // reindeer, shade and far legs
    l: [227, 199, 156], // belly, tail, muzzle
    a: [214, 192, 150], // antlers
    r: [200, 49, 47], // red of the sleigh and of the coat
    R: [142, 28, 31], // red, shade
    w: [246, 244, 238], // fur, beard
    s: [240, 197, 160], // face
    y: [242, 193, 78], // gold
    Y: [185, 134, 42], // gold, shade
    n: [155, 107, 60], // sack
    N: [110, 74, 40], // sack, shade
    g: [47, 125, 74], // a parcel
    u: [63, 111, 192], // a parcel
    h: [179, 38, 42], // harness
    e: [26, 16, 16], // eyes, hooves, mittens
};

/** How big an image of the team is, in pixels of the drawing (the game shows it bigger). */
export const SLEIGH_FRAME_WIDTH = 150;
export const SLEIGH_FRAME_HEIGHT = 40;
/** The images of the gallop. */
export const SLEIGH_FRAMES = 4;
/** The colour of the shadow of the team, laid on the ground. */
export const SLEIGH_SHADOW_RGB: readonly [number, number, number] = [16, 20, 32];
/** Where, in an image, the sleigh is (its middle, pixels of the drawing): its trail of sparkles starts there. */
export const SLEIGH_TAIL = { x: 6, y: 30 } as const;

class Grid {
    public readonly cells: string[];

    constructor(
        public readonly width: number,
        public readonly height: number,
    ) {
        this.cells = new Array<string>(width * height).fill(".");
    }

    public set(x: number, y: number, colour: string): void {
        const px = Math.round(x);
        const py = Math.round(y);
        if (px < 0 || py < 0 || px >= this.width || py >= this.height) return;
        this.cells[py * this.width + px] = colour;
    }

    public get(x: number, y: number): string {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) return ".";
        return this.cells[y * this.width + x];
    }

    /** An ellipse, its centre and half-axes in pixels; `shade` paints its lower part from `shadeFrom` (0 the middle). */
    public ellipse(cx: number, cy: number, rx: number, ry: number, colour: string, shade?: string, shadeFrom = 0.45) {
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
            for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
                const nx = (x + 0.5 - (cx + 0.5)) / rx;
                const ny = (y + 0.5 - (cy + 0.5)) / ry;
                if (nx * nx + ny * ny > 1) continue;
                this.set(x, y, shade !== undefined && ny > shadeFrom ? shade : colour);
            }
        }
    }

    public rect(x0: number, y0: number, x1: number, y1: number, colour: string): void {
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, colour);
    }

    /** A line from a point to another (Bresenham), `thick` pixels wide downwards. */
    public line(x0: number, y0: number, x1: number, y1: number, colour: string, thick = 1): void {
        let x = Math.round(x0);
        let y = Math.round(y0);
        const xe = Math.round(x1);
        const ye = Math.round(y1);
        const dx = Math.abs(xe - x);
        const dy = -Math.abs(ye - y);
        const sx = x < xe ? 1 : -1;
        const sy = y < ye ? 1 : -1;
        let error = dx + dy;
        for (;;) {
            for (let t = 0; t < thick; t++) this.set(x + (dy === 0 ? 0 : t), y + (dy === 0 ? t : 0), colour);
            if (x === xe && y === ye) break;
            const e2 = 2 * error;
            if (e2 >= dy) {
                error += dy;
                x += sx;
            }
            if (e2 <= dx) {
                error += dx;
                y += sy;
            }
        }
    }

    /** Lays a grid over this one at that place: its transparent pixels let this one show. */
    public stamp(other: Grid, ox: number, oy: number): void {
        for (let y = 0; y < other.height; y++) {
            for (let x = 0; x < other.width; x++) {
                const colour = other.get(x, y);
                if (colour !== ".") this.set(ox + x, oy + y, colour);
            }
        }
    }

    /** Outlines what is drawn: every empty pixel next to a drawn one (side by side) takes the colour of the outline. */
    public outline(colour = "k"): void {
        const drawn = this.cells.map((cell) => cell !== ".");
        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                if (drawn[y * this.width + x]) continue;
                const near =
                    (x > 0 && drawn[y * this.width + x - 1]) ||
                    (x < this.width - 1 && drawn[y * this.width + x + 1]) ||
                    (y > 0 && drawn[(y - 1) * this.width + x]) ||
                    (y < this.height - 1 && drawn[(y + 1) * this.width + x]);
                if (near) this.cells[y * this.width + x] = colour;
            }
        }
    }
}

/**
 * The angle of each leg in each image of the gallop, degrees from straight down, forwards positive: the forelegs
 * reach out ahead as the hind legs push back, then both fold under the body.
 */
const FORE_LEGS = [
    [62, 48],
    [28, 12],
    [-18, -32],
    [14, 0],
] as const;
const HIND_LEGS = [
    [-62, -48],
    [-26, -10],
    [22, 36],
    [-12, 2],
] as const;
/** The body rises a little as the legs fold under it. */
const GALLOP_LIFT = [0, -1, -1, 0] as const;
const LEG_LENGTH = 6;

function leg(grid: Grid, x: number, y: number, degrees: number, colour: string): void {
    const angle = (degrees * Math.PI) / 180;
    const ex = x + Math.sin(angle) * LEG_LENGTH;
    const ey = y + Math.cos(angle) * LEG_LENGTH;
    grid.line(x, y, ex, ey, colour);
    grid.line(x + 1, y, ex + 1, ey, colour);
    grid.set(ex + (degrees > 20 ? 1 : 0), ey + (degrees > 20 ? 0 : 1), "e");
}

/** A reindeer facing right, its legs in that image of the gallop; `far` is the one of the pair seen behind. */
function reindeer(frame: number, far: boolean): Grid {
    const grid = new Grid(28, 22);
    const lift = GALLOP_LIFT[frame];
    const top = 6 + lift;
    const legColour = far ? "d" : "b";
    // The legs first: the body hides where they join it.
    const [foreNear, foreFar] = FORE_LEGS[frame];
    const [hindNear, hindFar] = HIND_LEGS[frame];
    leg(grid, 16, top + 9, far ? foreFar : foreNear, legColour);
    leg(grid, 18, top + 9, far ? foreNear - 10 : foreFar, "d");
    leg(grid, 5, top + 9, far ? hindFar : hindNear, legColour);
    leg(grid, 7, top + 9, far ? hindNear + 10 : hindFar, "d");
    // The body, its back shaded, its belly lighter.
    grid.ellipse(11.5, top + 6, 8.5, 3.6, far ? "d" : "b", "d", 0.35);
    grid.ellipse(11.5, top + 8, 5, 1.2, "l");
    // The tail, short and light.
    grid.ellipse(2.5, top + 3.5, 1.4, 1.1, "l");
    // The neck, rising to the head.
    grid.line(17, top + 6, 20, top + 1, far ? "d" : "b", 3);
    grid.line(18, top + 6, 21, top + 1, far ? "d" : "b", 3);
    // The head and its muzzle.
    grid.ellipse(21.5, top - 0.5, 2.6, 1.9, far ? "d" : "b");
    grid.ellipse(24.2, top + 0.4, 1.6, 1.2, "l");
    grid.set(20, top - 3, far ? "d" : "b");
    // The harness: a collar and a girth, with a bell.
    grid.line(18, top + 3, 20, top + 4, "h");
    grid.line(15, top + 2, 15, top + 9, "h");
    grid.set(15, top + 6, "y");
    grid.outline();
    // Over the outline: the eye, the nose and the antlers, thin as they are.
    grid.set(21, top - 1, "e");
    grid.set(25, top, "e");
    const antler = far ? "Y" : "a";
    grid.line(21, top - 3, 19, top - 6, antler);
    grid.line(20, top - 5, 18, top - 6, antler);
    grid.line(22, top - 3, 23, top - 6, antler);
    grid.line(23, top - 5, 25, top - 6, antler);
    return grid;
}

/** The sleigh, its driver and his sack of parcels, facing right; `frame` lifts his arm a little in turn. */
function sleigh(frame: number): Grid {
    const grid = new Grid(46, 34);
    // The high back of the tub, behind all.
    grid.ellipse(7, 13, 4, 8, "r", "R", 0.4);
    // The sack behind the driver, two parcels peeping out of it.
    grid.rect(8, 6, 11, 9, "u");
    grid.line(9, 6, 9, 9, "y");
    grid.rect(13, 5, 15, 8, "g");
    grid.line(13, 6, 15, 6, "y");
    grid.ellipse(12, 12, 5, 5, "n", "N", 0.3);
    // The driver: a red coat, a white beard and a red hood with a white trim and a white bobble.
    grid.ellipse(22, 13, 5, 4.5, "r", "R", 0.5);
    grid.ellipse(23, 7, 2.6, 2.4, "s");
    grid.ellipse(23.5, 10, 3, 2.4, "w");
    grid.line(20, 5, 26, 5, "w");
    grid.ellipse(22.5, 3, 3, 2, "r");
    grid.line(20, 2, 17, 1, "r", 2);
    grid.set(16, 1, "w");
    grid.set(15, 1, "w");
    grid.set(16, 2, "w");
    // His arm holds the reins forward, a little higher in turn.
    const hand = frame % 2 === 0 ? 11 : 10;
    grid.line(25, 12, 30, hand, "r", 2);
    grid.set(31, hand, "e");
    grid.set(31, hand + 1, "e");
    // The body of the tub, and its front curled up.
    grid.rect(6, 16, 34, 23, "r");
    grid.rect(6, 22, 34, 24, "R");
    grid.ellipse(35, 18, 3, 5, "r", "R", 0.4);
    grid.outline();
    // The gold of the trims and of the scroll of its front, then the runners and their struts.
    grid.line(4, 16, 34, 16, "y");
    grid.line(6, 24, 36, 24, "Y");
    grid.line(3, 6, 3, 17, "y");
    grid.set(37, 14, "y");
    grid.set(38, 15, "y");
    grid.set(37, 16, "y");
    for (const x of [10, 21, 31]) grid.line(x, 25, x, 27, "Y");
    grid.line(4, 28, 39, 28, "y");
    grid.line(39, 28, 43, 24, "y");
    grid.set(44, 24, "y");
    grid.set(43, 23, "y");
    // The eye, over the outline.
    grid.set(24, 7, "e");
    return grid;
}

/** Where each pair of reindeer is in the image (its top left), and how many images its gallop is ahead of the first. */
const PAIRS = [
    { x: 46, y: 9, phase: 0 },
    { x: 78, y: 7, phase: 1 },
    { x: 110, y: 5, phase: 2 },
] as const;
/** How far ahead and how much higher the far reindeer of a pair is seen. */
const FAR_SHIFT = { x: 6, y: -3 } as const;

/** One image of the team, as letters of the palette. */
function teamGrid(frame: number): Grid {
    const grid = new Grid(SLEIGH_FRAME_WIDTH, SLEIGH_FRAME_HEIGHT);
    const sleighGrid = sleigh(frame);
    const sleighTop = 4;
    // The traces: from the front of the sleigh to the harness of each pair, behind the reindeer.
    for (const pair of PAIRS) {
        grid.line(41, sleighTop + 20, pair.x + 15, pair.y + 6 + 8, "Y");
    }
    for (const pair of PAIRS) {
        const image = (frame + pair.phase) % SLEIGH_FRAMES;
        grid.stamp(reindeer(image, true), pair.x + FAR_SHIFT.x, pair.y + FAR_SHIFT.y);
    }
    for (const pair of PAIRS) {
        const image = (frame + pair.phase) % SLEIGH_FRAMES;
        grid.stamp(reindeer(image, false), pair.x, pair.y);
    }
    // The reins: from the hand of the driver to the head of the first pair.
    const hand = frame % 2 === 0 ? 11 : 10;
    grid.line(32, sleighTop + hand, PAIRS[0].x + 21, PAIRS[0].y + 5, "e");
    grid.stamp(sleighGrid, 0, sleighTop);
    return grid;
}

/**
 * One image of the team as RGBA pixels, row by row from the top: `shadow` gives its silhouette in the colour of the
 * shadow instead.
 */
export function sleighFramePixels(frame: number, shadow = false): Uint8ClampedArray<ArrayBuffer> {
    const grid = teamGrid(((frame % SLEIGH_FRAMES) + SLEIGH_FRAMES) % SLEIGH_FRAMES);
    const pixels = new Uint8ClampedArray(grid.width * grid.height * 4);
    for (const [index, cell] of grid.cells.entries()) {
        if (cell === ".") continue;
        const [r, g, b] = shadow ? SLEIGH_SHADOW_RGB : (PALETTE[cell] ?? PALETTE.k);
        pixels.set([r, g, b, 255], index * 4);
    }
    return pixels;
}

/** A sparkle of the trail: a small star of five pixels across, white at its heart. */
export const SPARKLE_SIZE = 5;
export function sparklePixels(): Uint8ClampedArray<ArrayBuffer> {
    const rows = ["..y..", "..w..", "ywwwy", "..w..", "..y.."];
    const pixels = new Uint8ClampedArray(SPARKLE_SIZE * SPARKLE_SIZE * 4);
    rows.forEach((row, y) =>
        [...row].forEach((cell, x) => {
            if (cell === ".") return;
            const [r, g, b] = cell === "w" ? [255, 255, 240] : [255, 214, 110];
            pixels.set([r, g, b, 255], (y * SPARKLE_SIZE + x) * 4);
        }),
    );
    return pixels;
}

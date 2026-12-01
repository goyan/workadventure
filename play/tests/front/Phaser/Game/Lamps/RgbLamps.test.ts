// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import { get } from "svelte/store";
import type { EntityDataProperties, EntityPrefab } from "@workadventure/map-editor";
import type { Entity } from "../../../../../src/front/Phaser/ECS/Entity";
import type { GameScene } from "../../../../../src/front/Phaser/Game/GameScene";
import type { LightCone, Point } from "../../../../../src/front/Phaser/Game/Lamps/RgbLampGeometry";
import { isLit } from "./LightTestUtils";

interface FakeVisual {
    id: string;
    draws: { light: LightCone; polygon: Point[]; colour: number; intensity: number | undefined }[];
    visible: boolean;
    destroyed: boolean;
}
const visuals: FakeVisual[] = [];

// The visual needs Phaser and a canvas: only what is asked of it is looked at here.
vi.mock("../../../../../src/front/Phaser/Game/Lamps/RgbLampVisual", () => ({
    RgbLampVisual: class {
        private readonly fake: FakeVisual;
        public textureKey = "";
        constructor(_scene: unknown, id: string) {
            // Like the real one, hidden until its lamp shows it.
            this.fake = { id, draws: [], visible: false, destroyed: false };
            this.textureKey = `rgb-lamp:${id}`;
            visuals.push(this.fake);
        }
        draw(light: LightCone, polygon: Point[], colour: number, intensity?: number): void {
            this.fake.draws.push({ light, polygon, colour, intensity });
        }
        setVisible(visible: boolean): void {
            this.fake.visible = visible;
        }
        destroy(): void {
            this.fake.destroyed = true;
        }
    },
}));

const { RgbLamps } = await import("../../../../../src/front/Phaser/Game/Lamps/RgbLamps");
const { rgbLampLightsStore, rgbLampPreviewStore } = await import("../../../../../src/front/Stores/RgbLampStore");
const { setLightBounceStrength, setLightSecondBounce } =
    await import("../../../../../src/front/Phaser/Game/Lamps/LightSoftEdge");

const prefab = (overrides: Partial<EntityPrefab>): EntityPrefab => ({
    id: "prefab",
    name: "prefab",
    tags: [],
    imagePath: "p.png",
    direction: "Down",
    color: "",
    collectionName: "Lampes",
    type: "Default",
    ...overrides,
});

interface FakeEntity {
    entityId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    displayWidth: number;
    displayHeight: number;
    visible: boolean;
    properties: EntityDataProperties;
}

function entity(id: string, x: number, y: number, model: EntityPrefab): { fake: FakeEntity; entity: Entity } {
    const fake: FakeEntity = {
        entityId: id,
        x,
        y,
        width: 32,
        height: 32,
        displayWidth: 32,
        displayHeight: 32,
        visible: true,
        properties: [],
    };
    const object = Object.assign(fake, {
        getPrefab: () => model,
        getElevation: () => 0,
        getProperties: () => fake.properties,
    });
    return { fake, entity: object as unknown as Entity };
}

/** An RGB lamp whose light comes from the middle of its 32 px image. */
const lamp = (id: string, x: number, y: number) => entity(id, x, y, prefab({ lamp: { kind: "rgb" } }));

/** A map of 40 by 40 free tiles. */
const freeGrid = (): number[][] => Array.from({ length: 40 }, () => Array.from({ length: 40 }, () => 0));

/** What the lamps are given in place of the clock of the server and of the preference of the system. */
const clock = { now: 0 };
let reducedMotion = false;
/** The lamps a switch put out. */
const switchedOff = new Set<string>();
/** The lamps the energy saving puts out (see EnergySaving). */
const saved = new Set<string>();

function setup(grid = freeGrid()) {
    const scene = mockDeep<GameScene>();
    // The camera shows the whole map of 40 by 40 tiles, unless a test moves it.
    const worldView = { x: 0, y: 0, width: 1280, height: 1280 };
    Object.assign(scene, { cameras: { main: { worldView } } });
    const wrapper = mockDeep<ReturnType<GameScene["getGameMapFrontWrapper"]>>();
    const state = { grid, openDoors: new Set<string>() };
    wrapper.getMapCollisionGrid.mockImplementation(() => state.grid);
    wrapper.getMap.mockReturnValue({ tilewidth: 32, tileheight: 32 } as ReturnType<typeof wrapper.getMap>);
    scene.getGameMapFrontWrapper.mockReturnValue(wrapper);
    scene.isDoorOpen.mockImplementation((id: string) => state.openDoors.has(id));
    const lamps = new RgbLamps(scene, 5, {
        now: () => clock.now,
        reducedMotion,
        isOn: (id) => !switchedOff.has(id),
        isSaved: (lamp) => saved.has(lamp.entityId),
        fadeNow: () => clock.now,
    });
    return { scene, state, lamps, worldView };
}

let current: InstanceType<typeof RgbLamps> | undefined;
afterEach(() => {
    current?.destroy();
    current = undefined;
    visuals.length = 0;
    rgbLampPreviewStore.set(undefined);
    clock.now = 0;
    reducedMotion = false;
    switchedOff.clear();
    saved.clear();
    setLightBounceStrength(0);
    setLightSecondBounce(false);
});

function start(entities: Entity[], grid?: number[][]) {
    const context = setup(grid);
    current = context.lamps;
    const map = new Map(entities.map((object) => [object.entityId, object]));
    const tick = (editorOpen = false, lightsInEditor = false): void => {
        context.lamps.reconcile(map);
        context.lamps.update(editorOpen, true, lightsInEditor);
    };
    tick();
    return { ...context, map, tick };
}

describe("RgbLamps", () => {
    it("lights an RGB lamp nothing was set on with the defaults: warm white, 6 tiles, all around", () => {
        start([lamp("a", 624, 624).entity]);
        expect(visuals).toHaveLength(1);
        expect(visuals[0].draws).toHaveLength(1);
        const { light, colour, polygon } = visuals[0].draws[0];
        expect(light).toEqual({ x: 640, y: 640, radius: 192, direction: 90, angle: 360 });
        expect(colour).toBe(0xffd9a0);
        expect(isLit(polygon, { x: 640, y: 800 })).toBe(true);
    });

    it("leaves the other objects alone, lamps that follow the music included", () => {
        start([
            entity("spot", 0, 0, prefab({ lamp: { kind: "spot" } })).entity,
            entity("floor", 0, 0, prefab({ lamp: { kind: "dancefloor" } })).entity,
            entity("chair", 0, 0, prefab({})).entity,
        ]);
        expect(visuals).toHaveLength(0);
    });

    it("costs nothing while nothing changes: the light is computed and drawn once", () => {
        const { tick, lamps, scene } = start([lamp("a", 624, 624).entity]);
        scene.markDirty.mockClear();
        for (let i = 0; i < 10; i++) {
            tick();
            lamps.update();
        }
        expect(visuals[0].draws).toHaveLength(1);
        expect(scene.markDirty.mock.calls).toHaveLength(0);
    });

    it("follows the lamp at every image while it is dragged, without waiting for the next look at the map", () => {
        const { fake, entity: object } = lamp("a", 624, 624);
        const { lamps } = start([object]);
        fake.x = 656;
        lamps.update();
        expect(visuals[0].draws).toHaveLength(2);
        expect(visuals[0].draws[1].light.x).toBe(672);
    });

    it("reads the settings of the object again when they change", () => {
        const { fake, entity: object } = lamp("a", 624, 624);
        const { lamps } = start([object]);
        fake.properties = [
            { id: "p", type: "rgbLampPropertyData", color: "#00ff00", radius: 2, direction: 0, angle: 90 },
        ];
        lamps.update();
        const last = visuals[0].draws[1];
        expect(last.colour).toBe(0x00ff00);
        expect(last.light).toEqual({ x: 640, y: 640, radius: 64, direction: 0, angle: 90 });
    });

    it("shines at full strength without an intensity, and dims by the intensity that was set", () => {
        const { fake, entity: object } = lamp("a", 624, 624);
        const { lamps } = start([object]);
        expect(visuals[0].draws[0].intensity ?? 1).toBe(1);
        fake.properties = [
            {
                id: "p",
                type: "rgbLampPropertyData",
                color: "#00ff00",
                radius: 6,
                direction: 90,
                angle: 360,
                intensity: 0.4,
            },
        ];
        lamps.update();
        expect(visuals[0].draws).toHaveLength(2);
        expect(visuals[0].draws[1].intensity).toBe(0.4);
        lamps.update();
        expect(visuals[0].draws).toHaveLength(2);
    });

    it("shows the settings being dragged in the editor before they are saved", () => {
        const { lamps } = start([lamp("a", 624, 624).entity]);
        rgbLampPreviewStore.set({
            entityId: "a",
            settings: { color: "#ff0000", radius: 3, direction: 180, angle: 45 },
        });
        lamps.update();
        expect(visuals[0].draws[1].colour).toBe(0xff0000);
        expect(visuals[0].draws[1].light.radius).toBe(96);
        rgbLampPreviewStore.set(undefined);
        lamps.update();
        expect(visuals[0].draws[2].colour).toBe(0xffd9a0);
    });

    it("is stopped by a wall of the map, and lights again when the wall goes (a door of the map opens)", () => {
        const grid = freeGrid();
        // A wall two tiles south of the lamp, five tiles wide.
        for (let x = 18; x <= 22; x++) grid[22][x] = 1;
        const { state, tick } = start([lamp("a", 624, 624).entity], grid);
        expect(isLit(visuals[0].draws[0].polygon, { x: 640, y: 780 })).toBe(false);
        expect(isLit(visuals[0].draws[0].polygon, { x: 640, y: 690 })).toBe(true);
        state.grid = freeGrid();
        tick();
        expect(visuals[0].draws).toHaveLength(2);
        expect(isLit(visuals[0].draws[1].polygon, { x: 640, y: 780 })).toBe(true);
    });

    it("sends light back from the wall it falls on, once the bounce is set: small lights in front of the wall", () => {
        setLightBounceStrength(0.5);
        const grid = freeGrid();
        // A wall two tiles south of the lamp, five tiles wide: its north side is at y = 704.
        for (let x = 18; x <= 22; x++) grid[22][x] = 1;
        start([lamp("a", 624, 624).entity], grid);

        const bounces = visuals.filter((visual) => visual.id.startsWith("a:bounce:"));
        expect(bounces.length).toBeGreaterThan(0);
        for (const bounce of bounces) {
            const { light, intensity } = bounce.draws[0];
            expect(light.y).toBeLessThan(704);
            expect(light.y).toBeGreaterThan(690);
            expect(light.angle).toBe(180);
            expect(intensity).toBeGreaterThan(0);
            expect(intensity).toBeLessThan(0.5);
            expect(bounce.visible).toBe(true);
            // Lit on the side of the lamp, not through the wall.
            expect(isLit(bounce.draws[0].polygon, { x: light.x, y: light.y - 20 })).toBe(true);
            expect(isLit(bounce.draws[0].polygon, { x: light.x, y: 760 })).toBe(false);
        }
        const published = get(rgbLampLightsStore).map((light) => light.id);
        expect(published).toContain("a");
        expect(published).toContain("a:bounce:0");
    });

    it("sends light back a second time only when asked: a few more lights, fainter than the first", () => {
        setLightBounceStrength(1);
        const grid = freeGrid();
        // A corridor around the lamp: walls north and south of it, and one to the east.
        for (let x = 14; x <= 23; x++) {
            grid[17][x] = 1;
            grid[22][x] = 1;
        }
        for (let y = 17; y <= 22; y++) grid[y][23] = 1;
        start([lamp("a", 624, 624).entity], grid);
        const once = visuals.filter((visual) => visual.id.startsWith("a:bounce:") && visual.visible).length;
        expect(once).toBeGreaterThan(0);

        current?.destroy();
        visuals.length = 0;
        setLightSecondBounce(true);
        start([lamp("a", 624, 624).entity], grid);
        const lit = visuals.filter((visual) => visual.id.startsWith("a:bounce:") && visual.visible);

        expect(lit.length).toBeGreaterThan(once);
        expect(lit.length).toBeLessThanOrEqual(once + 4);
        const strengths = lit.map((visual) => visual.draws[visual.draws.length - 1].intensity ?? 0);
        // A share of a share: no second bounce is stronger than the strongest first one.
        expect(Math.max(...strengths.slice(once))).toBeLessThan(Math.max(...strengths.slice(0, once)));
    });

    it("sends nothing back without a wall, nor once a switch put the lamp out", () => {
        setLightBounceStrength(0.5);
        start([lamp("open", 624, 624).entity]);
        expect(visuals.filter((visual) => visual.id.includes(":bounce:"))).toEqual([]);

        const grid = freeGrid();
        for (let x = 18; x <= 22; x++) grid[22][x] = 1;
        current?.destroy();
        visuals.length = 0;
        const { tick } = start([lamp("a", 624, 624).entity], grid);
        switchedOff.add("a");
        // The lamp fades out: put out for good a moment later.
        tick();
        clock.now += 1000;
        tick();

        expect(visuals.filter((visual) => visual.id.startsWith("a:bounce:")).every((visual) => !visual.visible)).toBe(
            true,
        );
        expect(get(rgbLampLightsStore)).toEqual([]);
    });

    it("is not drawn again when the map changes out of its reach", () => {
        const { state, tick } = start([lamp("a", 624, 624).entity]);
        const changed = freeGrid();
        changed[0][0] = 1;
        state.grid = changed;
        tick();
        expect(visuals[0].draws).toHaveLength(1);
    });

    it("is stopped by a tall object, not by a low one, and follows the tall object when it is moved", () => {
        const rectangles = [{ x: 0, y: 0, width: 32, height: 32 }];
        const cupboard = entity("cupboard", 624, 688, prefab({ castsShadow: true, collisionRectangles: rectangles }));
        const table = entity("table", 688, 624, prefab({ collisionRectangles: rectangles }));
        const { tick } = start([lamp("a", 624, 624).entity, cupboard.entity, table.entity]);
        const first = visuals[0].draws[0].polygon;
        // Behind the cupboard, south of the lamp: dark. Behind the table, east of it: lit.
        expect(isLit(first, { x: 640, y: 780 })).toBe(false);
        expect(isLit(first, { x: 780, y: 640 })).toBe(true);
        cupboard.fake.x = 0;
        cupboard.fake.y = 0;
        tick();
        expect(isLit(visuals[0].draws[1].polygon, { x: 640, y: 780 })).toBe(true);
    });

    it("is stopped by a wall of the map layer and its closed doors, and passes through an open door", () => {
        const wall = (id: string, column: number) =>
            entity(
                id,
                column * 32,
                22 * 32,
                prefab({ collectionName: "Carte Murs", id: "Carte Murs:facade-blanc-mid:Default:Down" }),
            ).entity;
        const door = entity(
            "door",
            19 * 32,
            22 * 32,
            prefab({ collectionName: "Carte Portes", id: "Carte Portes:porte-h-blanc-g:Default:Down" }),
        ).entity;
        // A wall along the line 22 from the column 15 to 25, with a door on the columns 19 and 20: under the lamp.
        const walls = [15, 16, 17, 18, 21, 22, 23, 24].map((column) => wall(`wall-${column}`, column));
        const { state, tick } = start([lamp("a", 624, 624).entity, door, ...walls]);
        expect(isLit(visuals[0].draws[0].polygon, { x: 640, y: 780 })).toBe(false);
        expect(isLit(visuals[0].draws[0].polygon, { x: 560, y: 780 })).toBe(false);
        state.openDoors.add("door");
        tick();
        const open = visuals[0].draws[1].polygon;
        expect(isLit(open, { x: 640, y: 780 })).toBe(true);
        expect(isLit(open, { x: 560, y: 780 })).toBe(false);
    });

    it("goes out with its object, and with an object that is no longer a lamp", () => {
        const { map, tick, scene } = start([lamp("a", 624, 624).entity]);
        scene.markDirty.mockClear();
        map.delete("a");
        tick();
        expect(visuals[0].destroyed).toBe(true);
        expect(get(rgbLampLightsStore)).toEqual([]);
        // The scene is only drawn when asked: the light must leave the screen now.
        expect(scene.markDirty.mock.calls.length).toBeGreaterThan(0);
    });

    it("is hidden with its object", () => {
        const { fake, entity: object } = lamp("a", 624, 624);
        const { lamps } = start([object]);
        fake.visible = false;
        lamps.update();
        expect(visuals[0].visible).toBe(false);
        expect(get(rgbLampLightsStore)).toEqual([]);
    });

    it("tells the night veil where each light is, and when its shape changed", () => {
        const { fake, entity: object } = lamp("a", 624, 624);
        const { lamps, scene } = start([object]);
        const [first] = get(rgbLampLightsStore);
        expect(first).toMatchObject({ id: "a", x: 448, y: 448, size: 384, textureKey: "rgb-lamp:a" });
        scene.markDirty.mockClear();
        fake.x = 656;
        lamps.update();
        const [second] = get(rgbLampLightsStore);
        expect(second.x).toBe(480);
        expect(second.revision).not.toBe(first.revision);
        expect(scene.markDirty.mock.calls.length).toBeGreaterThan(0);
    });

    it("puts everything out when the scene ends", () => {
        const { lamps } = start([lamp("a", 624, 624).entity]);
        lamps.destroy();
        expect(visuals[0].destroyed).toBe(true);
        expect(get(rgbLampLightsStore)).toEqual([]);
    });
});

describe("RgbLamps a switch puts out", () => {
    it("gives no light at all once out: nothing drawn, nothing through the night veil", () => {
        switchedOff.add("a");
        start([lamp("a", 624, 624).entity]);
        expect(visuals[0].draws).toEqual([]);
        expect(visuals[0].visible).toBe(false);
        expect(get(rgbLampLightsStore)).toEqual([]);
    });

    it("fades out over 200 ms when switched off, then leaves the night veil", () => {
        const { tick, scene } = start([lamp("a", 624, 624).entity]);
        expect(visuals[0].draws.at(-1)?.intensity).toBe(1);

        switchedOff.add("a");
        tick();
        clock.now = 100;
        tick();
        expect(visuals[0].draws.at(-1)?.intensity).toBeCloseTo(0.5);
        expect(get(rgbLampLightsStore)).toHaveLength(1);

        scene.markDirty.mockClear();
        clock.now = 200;
        tick();
        expect(visuals[0].visible).toBe(false);
        expect(get(rgbLampLightsStore)).toEqual([]);
        expect(scene.markDirty.mock.calls.length).toBeGreaterThan(0);
    });

    it("lights again at full strength when switched back on", () => {
        switchedOff.add("a");
        const { tick } = start([lamp("a", 624, 624).entity]);

        switchedOff.delete("a");
        tick();
        clock.now = 200;
        tick();

        expect(visuals[0].visible).toBe(true);
        expect(visuals[0].draws.at(-1)?.intensity).toBe(1);
        expect(get(rgbLampLightsStore)).toHaveLength(1);
    });

    it("costs nothing while it stays out", () => {
        switchedOff.add("a");
        const { tick, scene } = start([lamp("a", 624, 624).entity]);
        scene.markDirty.mockClear();
        tick();
        tick();
        expect(visuals[0].draws).toEqual([]);
        expect(scene.markDirty.mock.calls.length).toBe(0);
    });

    it("is out in the map editor, even when on, so that its glow does not hide the map", () => {
        const { tick } = start([lamp("a", 624, 624).entity]);
        tick();
        expect(visuals[0].visible).toBe(true);
        tick(true);
        expect(visuals[0].visible).toBe(false);
        expect(get(rgbLampLightsStore)).toHaveLength(0);
    });

    it("shines in the map editor, even when out, once the editor shows the lighting of the game", () => {
        switchedOff.add("a");
        const { tick } = start([lamp("a", 624, 624).entity]);
        tick(true, true);
        expect(visuals[0].visible).toBe(true);
        expect(visuals[0].draws.at(-1)?.intensity).toBe(1);
        expect(get(rgbLampLightsStore)).toHaveLength(1);
    });

    it("does not turn while it is out", () => {
        switchedOff.add("a");
        const made = lamp("a", 624, 624);
        made.fake.properties = [
            {
                id: "p",
                type: "rgbLampPropertyData",
                color: "#ff0000",
                radius: 6,
                direction: 90,
                angle: 90,
                rotation: true,
                rotationSpeed: 30,
            },
        ];
        const { tick } = start([made.entity]);
        clock.now = 500;
        tick();
        expect(visuals[0].draws).toEqual([]);
    });
});

describe("RgbLamps the energy saving puts out by day", () => {
    it("gives no light at all while saved, though its switch left it on: nothing drawn, nothing through the veil", () => {
        saved.add("a");
        start([lamp("a", 624, 624).entity]);
        expect(visuals[0].draws).toEqual([]);
        expect(visuals[0].visible).toBe(false);
        expect(get(rgbLampLightsStore)).toEqual([]);
    });

    it("sends nothing back from the walls while saved", () => {
        setLightBounceStrength(1);
        const grid = freeGrid();
        for (let col = 0; col < 40; col++) grid[22][col] = 1;
        const { tick } = start([lamp("a", 624, 624).entity], grid);
        expect(get(rgbLampLightsStore).length).toBeGreaterThan(1);
        saved.add("a");
        tick();
        clock.now = 1500;
        tick();
        expect(get(rgbLampLightsStore)).toEqual([]);
        expect(visuals.every((visual) => !visual.visible)).toBe(true);
    });

    it("fades out over 1.5 s once saved, then leaves the night veil", () => {
        const { tick, scene } = start([lamp("a", 624, 624).entity]);
        saved.add("a");
        tick();
        clock.now = 750;
        tick();
        expect(visuals[0].draws.at(-1)?.intensity).toBeCloseTo(0.5);
        expect(get(rgbLampLightsStore)).toHaveLength(1);
        scene.markDirty.mockClear();
        clock.now = 1500;
        tick();
        expect(visuals[0].visible).toBe(false);
        expect(get(rgbLampLightsStore)).toEqual([]);
        expect(scene.markDirty.mock.calls.length).toBeGreaterThan(0);
    });

    it("comes back as its switch left it once the daylight is gone: on, or still out", () => {
        saved.add("a");
        saved.add("b");
        switchedOff.add("b");
        const { tick } = start([lamp("a", 624, 624).entity, lamp("b", 224, 224).entity]);
        saved.clear();
        tick();
        clock.now = 1500;
        tick();
        const lights = get(rgbLampLightsStore).map((light) => light.id);
        expect(lights).toEqual(["a"]);
    });

    it("leaves the other lamps alone", () => {
        saved.add("a");
        start([lamp("a", 624, 624).entity, lamp("b", 224, 224).entity]);
        expect(get(rgbLampLightsStore).map((light) => light.id)).toEqual(["b"]);
    });

    it("shines in the map editor that shows the lighting of the game, as before, so that it can be set", () => {
        saved.add("a");
        const { tick } = start([lamp("a", 624, 624).entity]);
        tick(true, true);
        expect(visuals[0].visible).toBe(true);
        expect(get(rgbLampLightsStore)).toHaveLength(1);
    });
});

describe("RgbLamps that turn like a rotating beacon", () => {
    /** 30 turns a minute: a quarter turn every 500 ms, clockwise; 90 degrees wide, downwards at every whole turn. */
    const turningProperty = (overrides: Record<string, unknown> = {}): EntityDataProperties => [
        {
            id: "p",
            type: "rgbLampPropertyData",
            color: "#ff0000",
            radius: 6,
            direction: 90,
            angle: 90,
            rotation: true,
            rotationSpeed: 30,
            ...overrides,
        },
    ];
    const turningLamp = (id: string, x: number, y: number, overrides: Record<string, unknown> = {}) => {
        const made = lamp(id, x, y);
        made.fake.properties = turningProperty(overrides);
        return made;
    };

    it("turns with the clock: the beam points where it was set at every whole turn, a quarter turn later 500 ms on", () => {
        const { lamps } = start([turningLamp("a", 624, 624).entity]);
        expect(visuals[0].draws[0].light.direction).toBe(90);
        // South of the lamp: lit; west of it: dark.
        expect(isLit(visuals[0].draws[0].polygon, { x: 640, y: 760 })).toBe(true);
        expect(isLit(visuals[0].draws[0].polygon, { x: 520, y: 640 })).toBe(false);
        clock.now = 500;
        lamps.update();
        expect(visuals[0].draws).toHaveLength(2);
        expect(visuals[0].draws[1].light.direction).toBeCloseTo(180, 6);
        expect(isLit(visuals[0].draws[1].polygon, { x: 640, y: 760 })).toBe(false);
        expect(isLit(visuals[0].draws[1].polygon, { x: 520, y: 640 })).toBe(true);
        clock.now = 2000;
        lamps.update();
        expect(visuals[0].draws[2].light.direction).toBeCloseTo(90, 6);
    });

    it("dims its beam by the intensity that was set, and draws it again when the intensity changes", () => {
        const made = turningLamp("a", 624, 624, { intensity: 0.5 });
        const { lamps } = start([made.entity]);
        expect(visuals[0].draws[0].intensity).toBe(0.5);
        made.fake.properties = turningProperty({ intensity: 0.25 });
        lamps.update();
        expect(visuals[0].draws).toHaveLength(2);
        expect(visuals[0].draws[1].intensity).toBe(0.25);
        clock.now = 500;
        lamps.update();
        expect(visuals[0].draws[2].intensity).toBe(0.25);
    });

    it("keeps the shadows as it turns: the walls of the map stop the beam in every direction", () => {
        const grid = freeGrid();
        // A wall two tiles west of the lamp.
        for (let y = 18; y <= 22; y++) grid[y][17] = 1;
        const { lamps } = start([turningLamp("a", 624, 624).entity], grid);
        clock.now = 500;
        lamps.update();
        const west = visuals[0].draws[1].polygon;
        expect(isLit(west, { x: 600, y: 640 })).toBe(true);
        expect(isLit(west, { x: 500, y: 640 })).toBe(false);
    });

    it("is not drawn again while the clock gives the same beam", () => {
        const { lamps, scene } = start([turningLamp("a", 624, 624).entity]);
        scene.markDirty.mockClear();
        lamps.update();
        lamps.update();
        expect(visuals[0].draws).toHaveLength(1);
        expect(scene.markDirty.mock.calls).toHaveLength(0);
    });

    it("tells the night veil each new beam, and asks for the scene to be drawn", () => {
        const { lamps, scene } = start([turningLamp("a", 624, 624).entity]);
        const [first] = get(rgbLampLightsStore);
        scene.markDirty.mockClear();
        clock.now = 300;
        lamps.update();
        const [second] = get(rgbLampLightsStore);
        expect(second.revision).not.toBe(first.revision);
        expect(scene.markDirty.mock.calls.length).toBeGreaterThan(0);
    });

    it("stands still at the direction that was set with reduced motion", () => {
        reducedMotion = true;
        const { lamps, scene } = start([turningLamp("a", 624, 624).entity]);
        scene.markDirty.mockClear();
        for (const now of [300, 700, 1300]) {
            clock.now = now;
            lamps.update();
        }
        expect(visuals[0].draws).toHaveLength(1);
        expect(visuals[0].draws[0].light.direction).toBe(90);
        expect(scene.markDirty.mock.calls).toHaveLength(0);
    });

    it("stands still at the direction that was set while the map editor is open, and turns again once it is closed", () => {
        const { lamps } = start([turningLamp("a", 624, 624).entity]);
        clock.now = 500;
        lamps.update(true);
        clock.now = 900;
        lamps.update(true);
        expect(visuals[0].draws.at(-1)?.light.direction).toBe(90);
        const whileOpen = visuals[0].draws.length;
        lamps.update(true);
        expect(visuals[0].draws).toHaveLength(whileOpen);
        lamps.update(false);
        expect(visuals[0].draws.at(-1)?.light.direction).toBeCloseTo(252, 6);
    });

    it("stands still at the direction that was set while the light effects are off for me, and turns again in step with the clock once they are back on", () => {
        const { lamps, scene } = start([turningLamp("a", 624, 624).entity]);
        clock.now = 500;
        lamps.update(false, false);
        expect(visuals[0].draws.at(-1)?.light.direction).toBe(90);
        const whileOff = visuals[0].draws.length;
        scene.markDirty.mockClear();
        clock.now = 900;
        lamps.update(false, false);
        expect(visuals[0].draws).toHaveLength(whileOff);
        expect(scene.markDirty.mock.calls).toHaveLength(0);
        lamps.update(false, true);
        expect(visuals[0].draws.at(-1)?.light.direction).toBeCloseTo(252, 6);
    });

    it("does not turn a lamp that shines all around, nor one whose rotation is off", () => {
        const { lamps } = start([
            turningLamp("round", 624, 624, { angle: 360 }).entity,
            turningLamp("off", 200, 200, { rotation: false }).entity,
        ]);
        for (const now of [300, 700, 1300]) {
            clock.now = now;
            lamps.update();
        }
        expect(visuals.map((visual) => visual.draws.length)).toEqual([1, 1]);
    });

    it("turns the other way, at the speed that was set", () => {
        const { lamps } = start([turningLamp("a", 624, 624, { rotationClockwise: false, rotationSpeed: 60 }).entity]);
        clock.now = 250;
        lamps.update();
        expect(visuals[0].draws[1].light.direction).toBeCloseTo(0, 6);
    });

    it("is not drawn again as it turns while it is out of the screen, and catches up when it comes back", () => {
        const { lamps, worldView } = start([turningLamp("a", 624, 624).entity]);
        worldView.x = 5000;
        clock.now = 500;
        lamps.update();
        expect(visuals[0].draws).toHaveLength(1);
        worldView.x = 0;
        lamps.update();
        expect(visuals[0].draws).toHaveLength(2);
        expect(visuals[0].draws[1].light.direction).toBeCloseTo(180, 6);
    });

    it("draws at most 4 turning lamps in one image, those that waited the longest first", () => {
        const lampsOnScreen = Array.from({ length: 6 }, (_, index) => turningLamp(`l${index}`, 100 + index * 160, 600));
        const { lamps } = start(lampsOnScreen.map((made) => made.entity));
        expect(visuals.map((visual) => visual.draws.length)).toEqual([1, 1, 1, 1, 1, 1]);
        clock.now = 100;
        lamps.update();
        expect(visuals.map((visual) => visual.draws.length)).toEqual([2, 2, 2, 2, 1, 1]);
        clock.now = 200;
        lamps.update();
        expect(visuals.map((visual) => visual.draws.length)).toEqual([3, 3, 2, 2, 2, 2]);
    });

    it("draws its first beam at once, whatever the budget, and again when it is set or moved", () => {
        const many = Array.from({ length: 6 }, (_, index) => turningLamp(`l${index}`, 100 + index * 160, 600));
        const { lamps } = start(many.map((made) => made.entity));
        many[5].fake.properties = turningProperty({ color: "#00ff00" });
        many[4].fake.x += 32;
        lamps.update();
        expect(visuals[5].draws.at(-1)?.colour).toBe(0x00ff00);
        expect(visuals[4].draws.at(-1)?.light.x).toBe(many[4].fake.x + 16);
    });

    it("stops turning when its rotation is turned off, back at the direction that was set", () => {
        const { fake, entity: object } = turningLamp("a", 624, 624);
        const { lamps } = start([object]);
        clock.now = 500;
        lamps.update();
        fake.properties = turningProperty({ rotation: false });
        lamps.update();
        expect(visuals[0].draws.at(-1)?.light.direction).toBe(90);
        clock.now = 900;
        lamps.update();
        expect(visuals[0].draws.at(-1)?.light.direction).toBe(90);
        expect(visuals[0].draws).toHaveLength(3);
    });
});

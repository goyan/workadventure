import { describe, expect, it, vi } from "vitest";
import type { Entity } from "../../../../../src/front/Phaser/ECS/Entity";
import type { GameScene } from "../../../../../src/front/Phaser/Game/GameScene";
import { SwitchIndicator } from "../../../../../src/front/Phaser/Game/Switches/SwitchIndicator";

/** A scene that records the textures drawn, the circles drawn into them, and the image of each dot. */
function createScene() {
    const textures = new Set<string>();
    const drawn: { key: string; fill: number; radius: number; x: number; y: number }[] = [];
    const circles: { destroy: ReturnType<typeof vi.fn> }[] = [];
    const image = {
        texture: "",
        x: 0,
        y: 0,
        depth: 0,
        visible: true,
        setPosition(x: number, y: number) {
            image.x = x;
            image.y = y;
            return image;
        },
        setDepth(depth: number) {
            image.depth = depth;
            return image;
        },
        setVisible(visible: boolean) {
            image.visible = visible;
            return image;
        },
        setTexture(key: string) {
            image.texture = key;
            return image;
        },
        destroy: vi.fn(),
    };
    const scene = {
        textures: {
            exists: (key: string) => textures.has(key),
            addDynamicTexture: (key: string) => {
                textures.add(key);
                const texture = {
                    draw(circle: { fill: number; radius: number }, x: number, y: number) {
                        drawn.push({ key, fill: circle.fill, radius: circle.radius, x, y });
                        return texture;
                    },
                    render: () => texture,
                    clear: () => texture,
                };
                return texture;
            },
        },
        add: {
            circle: (_x: number, _y: number, radius: number, fill: number) => {
                const circle = {
                    fill,
                    radius,
                    setIterations: () => circle,
                    setStrokeStyle: () => circle,
                    destroy: vi.fn(),
                };
                circles.push(circle);
                return circle;
            },
            image: (_x: number, _y: number, key: string) => {
                image.texture = key;
                return image;
            },
        },
    } as unknown as GameScene;
    return { scene, textures, drawn, circles, image };
}

function switchAt(x: number, y: number, depth = 100, visible = true): Entity {
    return { x, y, depth, visible, displayWidth: 32, getGroundDrop: () => 0 } as unknown as Entity;
}

describe("SwitchIndicator", () => {
    it("draws each colour of dot once for the game, then leaves no circle on the map", () => {
        const { scene, drawn, circles } = createScene();
        new SwitchIndicator(scene);
        new SwitchIndicator(scene);
        expect(drawn.map(({ fill }) => fill)).toEqual([0x4ade80, 0x6b7280]);
        expect(drawn.every(({ radius, x, y }) => radius === 2 && x === 4 && y === 4)).toBe(true);
        expect(circles.every((circle) => circle.destroy.mock.calls.length === 1)).toBe(true);
    });

    it("shows the grey dot, then the green one when a target is on, at the corner of the switch", () => {
        const { scene, image } = createScene();
        const indicator = new SwitchIndicator(scene);
        expect(indicator.update(switchAt(100, 200), false)).toBe(true);
        expect(image.texture).toBe("switch-indicator-dot-6b7280");
        expect([image.x, image.y, image.depth]).toEqual([128, 204, 100.1]);
        expect(indicator.update(switchAt(100, 200), true)).toBe(true);
        expect(image.texture).toBe("switch-indicator-dot-4ade80");
    });

    it("changes nothing when neither the switch nor its state changed", () => {
        const { scene } = createScene();
        const indicator = new SwitchIndicator(scene);
        indicator.update(switchAt(100, 200), true);
        expect(indicator.update(switchAt(100, 200), true)).toBe(false);
        expect(indicator.update(switchAt(100, 200, 100, false), true)).toBe(true);
    });
});

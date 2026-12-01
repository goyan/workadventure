// @vitest-environment jsdom
import * as Phaser from "phaser";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { get } from "svelte/store";
import { CatastropheKind } from "@workadventure/messages";
import type { GameScene } from "../../../../src/front/Phaser/Game/GameScene";
import type { CameraManager } from "../../../../src/front/Phaser/Game/CameraManager";
import { GameSceneUserInputHandler } from "../../../../src/front/Phaser/UserInput/GameSceneUserInputHandler";
import { UserInputManager } from "../../../../src/front/Phaser/UserInput/UserInputManager";
import { mapEditorModeStore } from "../../../../src/front/Stores/MapEditorStore";
import { releaseNotesVisibleStore } from "../../../../src/front/Stores/ReleaseNotesStore";
import { inputFormFocusStore, karaokeInputFocusStore } from "../../../../src/front/Stores/UserInputStore";
import { loadLocaleAsync } from "../../../../src/i18n/i18n-util.async";
import { setLocale } from "../../../../src/i18n/i18n-svelte";
import type { NerfManager } from "../../../../src/front/Phaser/Game/Nerf/NerfManager";
import type { ActivatablesManager } from "../../../../src/front/Phaser/Game/ActivatablesManager";
import { armWaterLevelPipette, disarmWaterLevelPipette } from "../../../../src/front/Stores/WaterLevelPipetteStore";
import {
    armedCatastropheStore,
    catastrophePanelStore,
    heldBallStore,
    toggleArmedCatastrophe,
} from "../../../../src/front/Stores/CatastropheStore";
import type { RoomConnection } from "../../../../src/front/Connection/RoomConnection";
import { WOKA_SPEED } from "../../../../src/front/Enum/EnvironmentVariable";

// The wheel integration only needs the real handler methods, not character rendering or UI stores.
vi.mock("../../../../src/front/Phaser/Player/Player", () => ({ Player: class {} }));
vi.mock("../../../../src/front/Phaser/Entity/RemotePlayer", () => ({ RemotePlayer: class {} }));
vi.mock("../../../../src/front/Phaser/Game/ActivatableInterface", () => ({ isActivatable: vi.fn() }));
vi.mock("../../../../src/front/Touch/TouchScreenManager", () => ({
    touchScreenManager: { supportTouchScreen: false, primaryTouchDevice: false },
}));
vi.mock("../../../../src/front/Stores/MenuStore", () => ({}));
vi.mock("../../../../src/front/Stores/FollowStore", () => ({}));
vi.mock("../../../../src/front/Stores/EmoteStore", async () => {
    const { writable } = await import("svelte/store");
    return {
        emoteMenuStore: writable(false),
        displayEmote: vi.fn(),
        isEmoteIndex: vi.fn(),
    };
});
vi.mock("../../../../src/front/Connection/LocalUserStore", () => ({}));
vi.mock("../../../../src/front/Chat/Stores/ChatStore", () => ({}));
vi.mock("../../../../src/front/Components/PopUp/SayPopUp.svelte", () => ({ default: vi.fn() }));
// No seat under the double click: the run ends where it was aimed.
vi.mock("../../../../src/front/Phaser/Player/Seat", () => ({ findSeatAtPoint: vi.fn(), isSeatTaken: vi.fn() }));

describe("UserInputManager wheel and Nerf events", () => {
    let scene: ReturnType<typeof mock<GameScene>>;
    let cameraManager: ReturnType<typeof mock<CameraManager>>;
    let manager: UserInputManager;
    let nerf: ReturnType<typeof mock<NerfManager>>;

    function emitWheel(event: WheelEvent, deltaX: number, deltaY: number): void {
        const pointer = mock<Phaser.Input.Pointer>();
        pointer.event = event;
        scene.input.emit(Phaser.Input.Events.POINTER_WHEEL, pointer, [], deltaX, deltaY, 0);
    }

    beforeAll(async () => {
        await loadLocaleAsync("en-US");
        setLocale("en-US");
    });

    beforeEach(() => {
        mapEditorModeStore.set(false);

        const inputEmitter = new Phaser.Events.EventEmitter();
        const keyboardEmitter = new Phaser.Events.EventEmitter();
        const input = mock<Phaser.Input.InputPlugin>();
        const keyboard = mock<Phaser.Input.Keyboard.KeyboardPlugin>();
        input.keyboard = keyboard;
        keyboard.on.mockImplementation((event, listener, context) => {
            keyboardEmitter.on(event, listener, context);
            return keyboard;
        });
        keyboard.addListener.mockImplementation((event, listener, context) => {
            keyboardEmitter.on(event, listener, context);
            return keyboard;
        });
        keyboard.removeListener.mockImplementation((event, listener, context) => {
            keyboardEmitter.off(event, listener, context);
            return keyboard;
        });
        keyboard.emit.mockImplementation((event, ...args) => keyboardEmitter.emit(event, ...args));
        input.on.mockImplementation((event, listener, context) => {
            inputEmitter.on(event, listener, context);
            return input;
        });
        input.off.mockImplementation((event, listener, context) => {
            inputEmitter.off(event, listener, context);
            return input;
        });
        input.emit.mockImplementation((event, ...args) => inputEmitter.emit(event, ...args));

        scene = mock<GameScene>();
        nerf = mock<NerfManager>({ isEquipped: true });
        Object.defineProperty(scene, "nerfManager", { configurable: true, value: nerf });
        Object.defineProperty(scene, "input", { configurable: true, value: input });
        Object.defineProperty(scene, "game", {
            configurable: true,
            value: { canvas: document.createElement("canvas"), events: new Phaser.Events.EventEmitter() },
        });
        Object.defineProperty(scene, "events", { configurable: true, value: new Phaser.Events.EventEmitter() });
        cameraManager = mock<CameraManager>();
        cameraManager.isZoomLocked.mockReturnValue(false);
        scene.getCameraManager.mockReturnValue(cameraManager);

        const handler = new GameSceneUserInputHandler(scene);
        manager = new UserInputManager(scene, handler);
        scene.userInputManager = manager;
    });

    afterEach(() => {
        karaokeInputFocusStore.set(false);
        releaseNotesVisibleStore.set(false);
        manager.destroy();
        mapEditorModeStore.set(false);
        vi.restoreAllMocks();
    });

    // The pipette of a source of water, through the real dispatch of the pointer (lessons-learned §2).
    it("gives a click of the map to an armed pipette, in the map editor, without walking", () => {
        mapEditorModeStore.set(true);
        const camera = mock<Phaser.Cameras.Scene2D.Camera>();
        camera.getWorldPoint.mockReturnValue(new Phaser.Math.Vector2(480, 640));
        cameraManager.getCamera.mockReturnValue(camera);
        scene.Map = mock<Phaser.Tilemaps.Tilemap>({ widthInPixels: 1504, heightInPixels: 1184 });
        // The relief is not shown in 3/4 (never in the editor): what the pointer shows is the point under it.
        scene.seenPointUnder.mockImplementation((point) => point);
        const take = vi.fn();
        armWaterLevelPipette(take);
        try {
            const click = mock<Phaser.Input.Pointer>({ x: 120, y: 160, wasTouch: false, id: 1 });
            click.event = new MouseEvent("mouseup", { button: 0, detail: 1 });
            click.leftButtonDown.mockReturnValue(true);
            click.leftButtonReleased.mockReturnValue(true);
            click.getDuration.mockReturnValue(50);
            scene.input.emit(Phaser.Input.Events.POINTER_DOWN, click, []);
            click.leftButtonDown.mockReturnValue(false);
            scene.input.emit(Phaser.Input.Events.POINTER_UP, click, []);

            expect(take.mock.calls).toEqual([[{ x: 480, y: 640 }, false]]);
            expect(scene.moveTo.mock.calls).toEqual([]);
        } finally {
            disarmWaterLevelPipette();
        }
    });

    // A double click to walk while a catastrophe is armed, through the real dispatch of the pointer (lessons-learned §2):
    // the native mousedown/mouseup of each click, with the click count of the browser.
    describe("a double click with a catastrophe armed", () => {
        const launch = vi.fn();
        let waits: (() => void)[];
        let loops: (() => void)[];

        function click(detail: number): void {
            const press = mock<Phaser.Input.Pointer>({ x: 120, y: 160, wasTouch: false, id: 1 });
            press.event = new MouseEvent("mousedown", { button: 0, detail });
            press.isDown = true;
            press.leftButtonDown.mockReturnValue(true);
            press.getDuration.mockReturnValue(50);
            scene.input.emit(Phaser.Input.Events.POINTER_DOWN, press, []);
            const release = mock<Phaser.Input.Pointer>({ x: 120, y: 160, wasTouch: false, id: 1 });
            release.event = new MouseEvent("mouseup", { button: 0, detail });
            release.leftButtonReleased.mockReturnValue(true);
            release.getDuration.mockReturnValue(50);
            press.isDown = false;
            scene.input.emit(Phaser.Input.Events.POINTER_UP, release, []);
        }

        beforeEach(() => {
            waits = [];
            loops = [];
            launch.mockReset();
            const camera = mock<Phaser.Cameras.Scene2D.Camera>();
            camera.getWorldPoint.mockReturnValue(new Phaser.Math.Vector2(480, 640));
            cameraManager.getCamera.mockReturnValue(camera);
            scene.Map = mock<Phaser.Tilemaps.Tilemap>({ widthInPixels: 1504, heightInPixels: 1184 });
            scene.seenPointUnder.mockImplementation((point) => point);
            scene.groundPointUnder.mockImplementation((point) => point);
            scene.moveTo.mockResolvedValue({ x: 480, y: 640, cancelled: false });
            scene.connection = mock<RoomConnection>({ emitLaunchCatastrophe: launch });
            Object.defineProperty(scene, "time", {
                configurable: true,
                value: {
                    addEvent: (config: { callback: () => void; loop?: boolean }) => {
                        (config.loop ? loops : waits).push(config.callback);
                        return { remove: () => undefined };
                    },
                },
            });
            Object.defineProperty(scene, "CurrentPlayer", {
                configurable: true,
                value: { sitOnSeat: vi.fn(), stayStandingHere: vi.fn() },
            });
            catastrophePanelStore.set(true);
        });

        afterEach(() => {
            catastrophePanelStore.set(false);
        });

        it.each(["meteor", "ball"] as const)(
            "runs there with the %s armed, throws nothing and disarms it",
            (choice) => {
                toggleArmedCatastrophe(choice);
                click(1);
                click(2);
                for (const run of waits.splice(0)) run();

                expect(launch).not.toHaveBeenCalled();
                expect(get(armedCatastropheStore)).toBeUndefined();
                expect(get(heldBallStore)).toBeUndefined();
                expect(scene.moveTo.mock.calls).toEqual([[{ x: 480, y: 640 }, true, WOKA_SPEED * 2.5]]);
            },
        );

        it("a single click still throws the comet, once no second click came, and walks nowhere", () => {
            toggleArmedCatastrophe("meteor");
            click(1);
            expect(launch).not.toHaveBeenCalled();
            for (const run of waits.splice(0)) run();

            expect(launch.mock.calls).toEqual([[CatastropheKind.CATASTROPHE_METEOR, 480, 640, 4]]);
            expect(get(armedCatastropheStore)).toBe("meteor");
            expect(scene.moveTo.mock.calls).toEqual([]);
        });
    });

    describe("after a control of a panel was used", () => {
        // What MainLayout does for the whole page: a focused field suspends the game inputs until it is left.
        const onFocusIn = (): void => inputFormFocusStore.set(true);
        const onFocusOut = (): void => inputFormFocusStore.set(false);
        let field: HTMLInputElement;
        const focusField = (type: string): void => {
            field = document.createElement("input");
            field.type = type;
            document.body.appendChild(field);
            document.addEventListener("focusin", onFocusIn);
            document.addEventListener("focusout", onFocusOut);
            field.focus();
        };
        afterEach(() => {
            document.removeEventListener("focusin", onFocusIn);
            document.removeEventListener("focusout", onFocusOut);
            field.remove();
            inputFormFocusStore.set(false);
        });
        const scroll = (): void =>
            emitWheel(new WheelEvent("wheel", { deltaX: 4, deltaY: 6, deltaMode: WheelEvent.DOM_DELTA_PIXEL }), 4, 6);

        // Seen in the relief editor: after moving a slider, scrolling over the map did nothing until a click on it,
        // and a click digs.
        it.each(["range", "checkbox", "color", "radio"])(
            "scrolls the map again without a click after a %s was used: the wheel over the map leaves it",
            (type) => {
                focusField(type);
                expect(manager.isControlsEnabled).toBe(false);
                scroll();
                expect(document.activeElement).not.toBe(field);
                expect(manager.isControlsEnabled).toBe(true);
                expect(cameraManager.panBy.mock.calls).toEqual([[4, 6]]);
            },
        );

        it.each(["text", "number", "search"])("leaves a %s field being typed in alone", (type) => {
            focusField(type);
            scroll();
            expect(document.activeElement).toBe(field);
            expect(cameraManager.panBy.mock.calls).toEqual([]);
        });
    });

    it("routes trackpad scrolling and pinch zoom through the active scene handler", () => {
        emitWheel(new WheelEvent("wheel", { deltaX: 4, deltaY: 6, deltaMode: WheelEvent.DOM_DELTA_PIXEL }), 4, 6);
        emitWheel(new WheelEvent("wheel", { ctrlKey: true, deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_PIXEL }), 0, 3);
        emitWheel(new WheelEvent("wheel", { deltaY: 100, deltaMode: WheelEvent.DOM_DELTA_PIXEL }), 0, 100);

        expect(cameraManager.panBy.mock.calls).toEqual([[4, 6]]);
        expect(scene.handleMouseWheel.mock.calls).toEqual([
            [3, expect.anything(), 6],
            [100, expect.anything(), 1],
        ]);
    });

    it("blocks game controls while reading release notes and restores them on close", () => {
        releaseNotesVisibleStore.set(true);
        emitWheel(new WheelEvent("wheel", { deltaY: 6 }), 0, 6);

        expect(manager.isControlsEnabled).toBe(false);
        expect(manager.getEventListForGameTick().any()).toBe(false);
        expect(cameraManager.panBy.mock.calls).toEqual([]);
        expect(scene.handleMouseWheel.mock.calls).toEqual([]);

        releaseNotesVisibleStore.set(false);
        expect(manager.isControlsEnabled).toBe(true);
    });

    it("fires on a real Phaser SPACE keydown, without repeated shots or interaction on release", () => {
        const event = new KeyboardEvent("keydown", { key: " ", code: "Space", cancelable: true });
        scene.input.keyboard?.emit("keydown", event);
        scene.input.keyboard?.emit("keydown", new KeyboardEvent("keydown", { key: " ", code: "Space", repeat: true }));
        scene.input.keyboard?.emit("keyup", new KeyboardEvent("keyup", { key: " ", code: "Space" }));
        expect(nerf.fire.mock.calls).toEqual([[]]);
        expect(event.defaultPrevented).toBe(true);
        expect(scene.getActivatablesManager.mock.calls).toEqual([]);
    });

    it("takes off a parked airplane with a real SPACE press, without the airplane's hint getting the pilot out", () => {
        Object.defineProperty(nerf, "isEquipped", { configurable: true, value: false });
        const activatables = mock<ActivatablesManager>();
        scene.getActivatablesManager.mockReturnValue(activatables);
        const parked = {
            isInAirplane: () => true,
            isFlying: () => false,
            isAirplanePromptShown: () => true,
            handlePressSpacePlayerTextCallback: vi.fn(),
        };
        Object.defineProperty(scene, "CurrentPlayer", { configurable: true, value: parked });
        const getOut = vi.fn();
        manager.addSpaceEventListener(getOut);
        const press = (): void => {
            scene.input.keyboard?.emit("keydown", new KeyboardEvent("keydown", { key: " ", code: "Space" }));
            scene.input.keyboard?.emit("keyup-SPACE", new KeyboardEvent("keyup", { key: " ", code: "Space" }));
            scene.input.keyboard?.emit("keyup", new KeyboardEvent("keyup", { key: " ", code: "Space" }));
        };
        press();
        expect(manager.userInputHandler.isClimbPressed?.()).toBe(true);
        expect(getOut).not.toHaveBeenCalled();
        // Another prompt is shown along with the hint: the key is the prompt's, as before.
        Object.assign(parked, { isAirplanePromptShown: () => false });
        press();
        expect(manager.userInputHandler.isClimbPressed?.()).toBe(false);
        expect(getOut).toHaveBeenCalledTimes(1);
        manager.removeSpaceEventListener(getOut);
    });

    it.each(["input", "textarea", "button", "div"])("leaves SPACE in a focused %s to its native action", (tag) => {
        const element = document.createElement(tag);
        if (tag === "div") element.setAttribute("contenteditable", "true");
        const event = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
        element.dispatchEvent(event);
        scene.input.keyboard?.emit("keydown", event);
        expect(nerf.fire.mock.calls).toEqual([]);
        expect(event.defaultPrevented).toBe(false);
    });

    it("keeps SPACE for the editor and respects cumulative control locks before restoring the gun", () => {
        const press = (): void => {
            scene.input.keyboard?.emit("keydown", new KeyboardEvent("keydown", { key: " ", code: "Space" }));
        };
        mapEditorModeStore.set(true);
        press();
        mapEditorModeStore.set(false);
        manager.disableControls("store");
        manager.disableControls("errorScreen");
        press();
        manager.restoreControls("store");
        press();
        expect(nerf.fire.mock.calls).toEqual([]);
        manager.restoreControls("errorScreen");
        press();
        expect(nerf.fire.mock.calls).toEqual([[]]);
    });

    it("blocks actual Phaser SPACE events while karaoke has focus and preserves another control lock on close", () => {
        const press = (): void => {
            scene.input.keyboard?.emit("keydown", new KeyboardEvent("keydown", { key: " ", code: "Space" }));
        };
        karaokeInputFocusStore.set(true);
        press();
        expect(nerf.fire.mock.calls).toHaveLength(0);
        manager.disableControls("errorScreen");
        karaokeInputFocusStore.set(false);
        press();
        expect(nerf.fire.mock.calls).toHaveLength(0);
        manager.restoreControls("errorScreen");
        press();
        expect(nerf.fire.mock.calls).toHaveLength(1);
    });

    it("suppresses object SPACE invitations while equipped, then restores and removes their listeners", () => {
        scene.getActivatablesManager.mockReturnValue(mock<ActivatablesManager>());
        const callback = vi.fn();
        manager.addSpaceEventListener(callback);
        scene.input.keyboard?.emit("keyup-SPACE");
        expect(callback).not.toHaveBeenCalled();
        Object.defineProperty(nerf, "isEquipped", { value: false });
        scene.input.keyboard?.emit("keyup-SPACE");
        expect(callback).toHaveBeenCalledOnce();
        manager.removeSpaceEventListener(callback);
        scene.input.keyboard?.emit("keyup-SPACE");
        expect(callback).toHaveBeenCalledOnce();
    });

    it("does not activate an object if the gun is put away between a shot press and release", () => {
        scene.getActivatablesManager.mockReturnValue(mock<ActivatablesManager>());
        const callback = vi.fn();
        manager.addSpaceEventListener(callback);
        scene.input.keyboard?.emit("keydown", new KeyboardEvent("keydown", { key: " ", code: "Space" }));
        Object.defineProperty(nerf, "isEquipped", { value: false });
        scene.input.keyboard?.emit("keyup", new KeyboardEvent("keyup", { key: " ", code: "Space" }));
        scene.input.keyboard?.emit("keyup-SPACE");
        expect(callback).not.toHaveBeenCalled();
        scene.input.keyboard?.emit("keydown", new KeyboardEvent("keydown", { key: " ", code: "Space" }));
        scene.input.keyboard?.emit("keyup-SPACE");
        expect(callback).toHaveBeenCalledOnce();
        manager.removeSpaceEventListener(callback);
    });
});

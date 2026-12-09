/* eslint-disable @typescript-eslint/ban-ts-comment */
import * as Phaser from "phaser";
import { SKIP_RENDER_OPTIMIZATIONS } from "../../Enum/EnvironmentVariable";
import { ResizableScene } from "../Login/ResizableScene";
import { preventBrowserPageZoom } from "../../Utils/PreventBrowserPageZoom";
import { FrameGate } from "../Services/FrameRate";
import { hasRunningTween } from "./RenderNeeds";

/**
 * A specialization of the main Phaser Game scene.
 * It comes with an optimization to skip rendering.
 *
 * Beware, the "step" function might vary in future versions of Phaser.
 *
 * It also automatically calls "onResize" on any scenes extending ResizableScene.
 */
export class Game extends Phaser.Game {
    private _isDirty = false;
    // The frames of the browser that step the game: all of them, or as many a second as set (see FrameRate).
    private readonly frameGate = new FrameGate();
    private stepping = false;

    constructor(GameConfig: Phaser.Types.Core.GameConfig) {
        super(GameConfig);

        const removePageZoomGuard = preventBrowserPageZoom();
        this.events.once(Phaser.Core.Events.DESTROY, removePageZoomGuard);

        this.scale.on(Phaser.Scale.Events.RESIZE, () => {
            if (!this.stepping) {
                this.frameGate.passNext();
                this.markDirty();
            }
            for (const scene of this.scene.getScenes(true)) {
                if (scene instanceof ResizableScene) {
                    scene.onResize();
                }
            }
        });
    }

    public step(time: number, delta: number) {
        // @ts-ignore
        if (this.pendingDestroy) {
            // @ts-ignore
            return this.runDestroy();
        }

        if (this.isPaused) {
            return;
        }

        // A frame let aside: the game is neither stepped nor drawn, and its time goes to the next step.
        const stepped = this.frameGate.pass(time, delta);
        if (stepped === undefined) {
            return;
        }
        delta = stepped;
        // Read by some game objects during the step, as the time since the last step.
        this.loop.delta = stepped;
        this.stepping = true;
        try {
            this.stepAndDraw(time, delta);
        } finally {
            this.stepping = false;
        }
    }

    private stepAndDraw(time: number, delta: number): void {
        const eventEmitter = this.events;

        //  Global Managers like Input and Sound update in the prestep

        eventEmitter.emit(Phaser.Core.Events.PRE_STEP, time, delta);

        //  This is mostly meant for user-land code and plugins

        eventEmitter.emit(Phaser.Core.Events.STEP, time, delta);

        //  Update the Scene Manager and all active Scenes

        this.scene.update(time, delta);

        //  Our final event before rendering starts

        eventEmitter.emit(Phaser.Core.Events.POST_STEP, time, delta);

        // This "if" is the changed introduced by the new "Game" class to avoid rendering unnecessarily.
        if (SKIP_RENDER_OPTIMIZATIONS || this.isDirty()) {
            const renderer = this.renderer;

            //  Run the Pre-render (clearing the canvas, setting background colors, etc)

            renderer.preRender();

            eventEmitter.emit(Phaser.Core.Events.PRE_RENDER, renderer, time, delta);

            //  The main render loop. Iterates all Scenes and all Cameras in those scenes, rendering to the renderer instance.

            this.scene.render(renderer);

            //  The Post-Render call. Tidies up loose end, takes snapshots, etc.

            renderer.postRender();

            //  The final event before the step repeats. Your last chance to do anything to the canvas before it all starts again.

            eventEmitter.emit(Phaser.Core.Events.POST_RENDER, renderer, time, delta);
        } else {
            // @ts-ignore
            this.scene.isProcessing = false;
        }
    }

    private isDirty(): boolean {
        if (this._isDirty) {
            this._isDirty = false;
            return true;
        }

        //  Loop through the scenes in forward order
        for (let i = 0; i < this.scene.scenes.length; i++) {
            const scene = this.scene.scenes[i];
            const sys = scene.sys;

            if (
                sys.settings.visible &&
                sys.settings.status >= Phaser.Scenes.LOADING &&
                sys.settings.status < Phaser.Scenes.SLEEPING
            ) {
                // @ts-ignore
                if (typeof scene.isDirty === "function") {
                    // @ts-ignore
                    const isDirty = scene.isDirty() || hasRunningTween(scene.tweens.getTweens());
                    if (isDirty) {
                        return true;
                    }
                } else {
                    return true;
                }
            }
        }

        return false;
    }

    /** Steps and draws the game at most this many times a second (0: at every frame of the browser). */
    public setFramesPerSecond(framesPerSecond: number): void {
        this.frameGate.setFramesPerSecond(framesPerSecond);
    }

    /**
     * Marks the game as needing to be redrawn.
     */
    public markDirty(): void {
        this._isDirty = true;
    }

    /**
     * Return the first scene found in the game
     */
    public findAnyScene(): Phaser.Scene {
        return this.scene.getScenes()[0];
    }
}

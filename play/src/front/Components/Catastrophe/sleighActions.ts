import { CatastropheKind } from "@workadventure/messages";
import { gameManager } from "../../Phaser/Game/GameManager";

/**
 * Asks the server to send the sleigh over the map: it comes in at once for the whole room, past an edge, the way the
 * server draws, and flies over the point this player looks at, so that they see it pass. It refuses while one already
 * flies.
 */
export function startSleigh(): void {
    const scene = gameManager.getCurrentGameScene();
    const look = scene.cameras?.main?.midPoint;
    scene.connection?.emitLaunchCatastrophe(
        CatastropheKind.CATASTROPHE_SLEIGH,
        look ? Math.round(look.x) : -1,
        look ? Math.round(look.y) : -1,
        0,
        true,
    );
}

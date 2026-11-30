import { CatastropheKind } from "@workadventure/messages";
import { gameManager } from "../../Phaser/Game/GameManager";

/**
 * Asks the server to send the sleigh over the map: it comes in at once for the whole room, past an edge, the way the
 * server draws. It refuses while one already flies.
 */
export function startSleigh(): void {
    gameManager
        .getCurrentGameScene()
        .connection?.emitLaunchCatastrophe(CatastropheKind.CATASTROPHE_SLEIGH, -1, -1, 0, true);
}

import { describe, expect, it, vi } from "vitest";
import {
    AvailabilityStatus,
    PlayerDetailsUpdatedMessage,
    PositionMessage_Direction,
    SetPlayerVariableMessage,
} from "@workadventure/messages";
import { RemotePlayersRepository } from "../../../../src/front/Phaser/Game/RemotePlayersRepository";
import type { MessageUserJoined } from "../../../../src/front/Connection/ConnexionModels";

vi.mock("../../../../src/front/Api/IframeListener", () => ({ iframeListener: { setSharedPlayerVariable: vi.fn() } }));
vi.mock("../../../../src/front/Connection/RoomConnection", () => ({
    RoomConnection: { unserializeVariable: (value: string): unknown => JSON.parse(value) },
}));

function joined(userId: number): MessageUserJoined {
    return {
        userId,
        name: `player ${userId}`,
        characterTextures: [],
        position: { x: 10, y: 20, direction: PositionMessage_Direction.DOWN, moving: false, running: false },
        availabilityStatus: AvailabilityStatus.ONLINE,
        visitCardUrl: null,
        companionTexture: undefined,
        userUuid: `uuid-${userId}`,
        outlineColor: undefined,
        variables: new Map(),
    };
}

describe("RemotePlayersRepository.playersChanged$", () => {
    it("tells when a player comes, moves, changes or leaves, as the messages arrive and without a frame drawn", () => {
        const repository = new RemotePlayersRepository();
        let changes = 0;
        const subscription = repository.playersChanged$.subscribe(() => changes++);

        repository.addPlayer(joined(1));
        expect(changes).toBe(1);

        repository.movePlayer({
            userId: 1,
            position: { x: 50, y: 60, direction: PositionMessage_Direction.UP, moving: true, running: false },
        });
        expect(changes).toBe(2);
        expect(repository.getPlayers().get(1)?.position.x).toBe(50);

        // The floor the player stands on, which the meeting areas read.
        repository.updatePlayer(
            PlayerDetailsUpdatedMessage.fromPartial({
                userId: 1,
                details: {
                    availabilityStatus: AvailabilityStatus.UNCHANGED,
                    setVariable: SetPlayerVariableMessage.fromPartial({ name: "_floorZ", value: "48", public: true }),
                },
            }),
        );
        expect(changes).toBe(3);
        expect(repository.getPlayers().get(1)?.variables.get("_floorZ")).toBe(48);

        repository.removePlayer(1);
        expect(changes).toBe(4);

        // A move of an unknown player changes nothing.
        repository.movePlayer({
            userId: 2,
            position: { x: 1, y: 1, direction: PositionMessage_Direction.UP, moving: false, running: false },
        });
        expect(changes).toBe(4);
        subscription.unsubscribe();
    });
});

import path from "path";
import {
    isAtAreaLevel,
    canUpdateListeningZoneJams,
    DEFAULT_FIRE_THRESHOLDS,
    NEUTRAL_FIRE_CONDITIONS,
    GameMapProperties,
    hurricaneTimesOf,
    LISTENING_ZONE_JAM_VARIABLE,
    parseListeningZoneJams,
    parseListeningZoneJamsUpdate,
    KARAOKE_STAGE_STATE_EVENT,
    KaraokeStageStateSchema,
    KARAOKE_SCORE_EVENT,
    KaraokeScoreReportSchema,
    KARAOKE_LEADERBOARD_EVENT,
    KARAOKE_LEADERBOARD_MIN_COVERAGE,
    KARAOKE_LEADERBOARD_REQUEST_EVENT,
    KaraokeLeaderboardRequestSchema,
    mapCellsOf,
    TERRAIN_CELL,
    bridgeTilesOf,
    dryOnBridges,
    waterWallsOf,
    zombieTerrainOf,
    zombieForbiddenTilesOf,
    snowyNightAt,
} from "@workadventure/map-editor";
import * as Sentry from "@sentry/node";
import { Metadata } from "@grpc/grpc-js";
import type {
    WAMFileFormat,
    AreaData,
    AreaDataProperty,
    KaraokeReference,
    KaraokeScoreReport,
    KaraokeSongLeaderboard,
    KaraokeStageState,
} from "@workadventure/map-editor";
import { LocalUrlError } from "@workadventure/map-editor/src/LocalUrlError";
import { mapFetcher } from "@workadventure/map-editor/src/MapFetcher";
import type {
    EditMapCommandMessage,
    DuckRushEventMessage,
    EmoteEventMessage,
    EntityEvent,
    EntityStateMessage,
    TerrainWaterMessage,
    FireConditionsMessage,
    MeadowMessage,
    TreeFireMessage,
    HurricaneAirMessage,
    SetFireConditionsMessage,
    AquaticLifeMessage,
    CatastropheKind,
    HurricaneTrackMessage,
    TsunamiMessage,
    ZombieHordeMessage,
    FishingMessage,
    IceShackAction,
    IceShacksMessage,
    JoinRoomMessage,
    MapBbbData,
    MapDetailsData,
    MapJitsiData,
    MapThirdPartyData,
    ServerToClientMessage,
    SetEntityStateMessage,
    SetPlayerDetailsMessage,
    SubToPusherRoomMessage,
} from "@workadventure/messages";
import {
    ErrorScreenMessage,
    isMapDetailsData,
    RefreshRoomMessage,
    VariableWithTagMessage,
} from "@workadventure/messages";
import {
    Jitsi,
    type Movable,
    SESSION_REPLACED_ERROR_TYPE,
    type SessionReplacedDetails,
    SpatialMap,
    privateMessageEventName,
} from "@workadventure/shared-utils";
import type { ITiledMap, ITiledMapProperty, Json } from "@workadventure/tiled-map-type-guard";
import { asError } from "catch-unknown";
import { raceAbort } from "@workadventure/shared-utils/src/Abort/raceAbort";
import { Subject } from "rxjs";
import {
    ADMIN_API_URL,
    BBB_SECRET,
    BBB_URL,
    ENABLE_CHAT,
    ENABLE_CHAT_UPLOAD,
    INTERNAL_MAP_STORAGE_URL,
    JITSI_ISS,
    JITSI_URL,
    PUBLIC_MAP_STORAGE_PREFIX,
    PUBLIC_MAP_STORAGE_URL,
    SECRET_JITSI_KEY,
    STORE_VARIABLES_FOR_LOCAL_MAPS,
} from "../Enum/EnvironmentVariable";
import type { Admin } from "../Model/Admin";
import type { PositionInterface } from "../Model/PositionInterface";
import { ProtobufUtils } from "../Model/Websocket/ProtobufUtils";
import type {
    DuckRushCallback,
    EmoteCallback,
    EntersCallback,
    GroupUsersUpdatedCallback,
    LeavesCallback,
    LockGroupCallback,
    MovesCallback,
    PlayerDetailsUpdatedCallback,
} from "../Model/Zone";
import type { EventSocket, RoomSocket, VariableSocket } from "../RoomManager";
import { adminApi } from "../Services/AdminApi";
import { MapLoadingError } from "../Services/MapLoadingError";
import { getMapStorageClient } from "../Services/MapStorageClient";
import { emitError, emitErrorOnRoomSocket, endUserConnectionWithReason } from "../Services/MessageHelpers";
import { findLivekitRoomAdminTag, ModeratorTagFinder } from "../Services/ModeratorTagFinder";
import { VariableError } from "../Services/VariableError";
import { VariablesManager } from "../Services/VariablesManager";
import type { AreaPropertyVariable } from "../Services/AreaPropertyVariablesManager";
import { AreaPropertyVariablesManager } from "../Services/AreaPropertyVariablesManager";
import { getVariablesRepository } from "../Services/Repository/VariablesRepository";
import { playsBasic, zombieAvatarsOf } from "./PlayerPerception";
import { sameFloor } from "./FloorLevel";
import { PrivateMessages, PrivateMessageRefusedError } from "./PrivateMessages";
import { AreaZoneTracker } from "./AreaZoneTracker";
import type { BrothersFinder } from "./BrothersFinder";
import { Group } from "./Group";
import { PositionNotifier } from "./PositionNotifier";
import { WamManager } from "./Services/WamManager";
import type { UserSocket } from "./User";
import { User } from "./User";
import type { PointInterface } from "./Websocket/PointInterface";
import { LockableAreaManager } from "./AreaPropertyEvents/LockableAreaManager";
import { ListeningZoneManager } from "./AreaPropertyEvents/ListeningZoneManager";
import { EntityStateManager } from "./EntityStateManager";
import { SwitchTriggerEvaluator } from "./SwitchTriggerEvaluator";
import { FireConditionsManager } from "./FireConditionsManager";
import { InlineRoomGround } from "./Ground/InlineRoomGround";
import { groundThreads } from "./Ground/ServerGroundThreads";
import "./Ground/ServerWaterKernel";
import { RemoteRoomGround } from "./Ground/RemoteRoomGround";
import type { RoomGround, RoomGroundInputs } from "./Ground/RoomGround";
import { AquaticLifeManager } from "./AquaticLifeManager";
import { CatastropheManager } from "./CatastropheManager";
import { anglersOf, FishingManager } from "./FishingManager";
import { iceShackGround, IceShackManager } from "./IceShackManager";
import type { IceShackPlayer } from "./IceShackManager";
import { rainTimelineService } from "./Services/RainTimelineService";
import { KaraokeLeaderboardManager } from "./AreaPropertyEvents/KaraokeLeaderboardManager";
import { MaxUsersInAreaManager } from "./AreaPropertyEvents/MaxUsersInAreaManager";
import { BubbleListeners } from "./BubbleListeners";
import type { BubbleListeningCallbacks } from "./BubbleListeners";

export type ConnectCallback = (user: User, group: Group) => void;
export type DisconnectCallback = (user: User, group: Group) => void;

const MEETING_INVITATION_MAX_REQUESTS = 50;
const MEETING_INVITATION_MAX_REQUESTS_PER_USER = 3;
const MEETING_INVITATION_REQUEST_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

/** The life of the land reads at most this many cells of the relief on each side of a map. */

export class GameRoom implements BrothersFinder {
    private readonly privateMessages = new PrivateMessages((uuid) => this.getUsersByUuid(uuid));
    public readonly id: string;
    // Users, sorted by ID
    private readonly users: SpatialMap<number, User>;
    private readonly usersByUuid = new Map<string, Set<User>>();
    private readonly karaokeStages = new Map<string, KaraokeStageState>();
    private readonly karaokeScoreTimes = new Map<string, number>();
    // Users indexed by composite key (userUuid + tabId), used to detect reconnections from the same tab
    // and immediately kill stale connections instead of waiting for ping timeout
    private readonly usersByTabKey = new Map<string, User>();
    private readonly groups: SpatialMap<number, Group>;
    private readonly admins = new Set<Admin>();

    private itemsState = new Map<number, unknown>();

    private readonly positionNotifier: PositionNotifier;
    private readonly bubbleListeners: BubbleListeners | undefined;

    // Ephemeral variables attached to area properties (not persisted)
    private readonly areaPropertyVariablesManager = new AreaPropertyVariablesManager();
    private listeningZoneManager: ListeningZoneManager | undefined;
    private entityStateManager: EntityStateManager | undefined;
    private switchTriggers: SwitchTriggerEvaluator | undefined;
    /** The water of the relief and the meadow of the room. */
    private ground: RoomGround | undefined;
    private fireConditions: FireConditionsManager | undefined;
    private aquaticLife: AquaticLifeManager | undefined;
    /** The size of the map in cells of the relief; undefined until its Tiled map is read. */
    private mapCells: { width: number; height: number } | undefined;
    private fishing: FishingManager | undefined;
    private iceShacks: IceShackManager | undefined;
    private catastrophes: CatastropheManager | undefined;
    private karaokeLeaderboard: KaraokeLeaderboardManager | undefined;
    private readonly wamManager?: WamManager;
    private versionNumber = 1;
    private nextUserId = 1;

    private roomListeners: Set<RoomSocket> = new Set<RoomSocket>();
    private variableListeners: Map<string, Set<VariableSocket>> = new Map<string, Set<VariableSocket>>();
    // The key is the event name
    private eventListeners: Map<string, Set<EventSocket>> = new Map<string, Set<EventSocket>>();
    // They key to limit the number of meeting invitation requests per sender
    private meetingInvitationRequestLogBySender = new Map<string, { at: Date; receiverUserUuid: string }[]>();
    private nextInvitationCleanupAt = 0;

    private readonly _userLeaveStream = new Subject<User>();
    public readonly userLeaveStream = this._userLeaveStream.asObservable();

    /** `oldFloorZ`: set when the user changed of floor of the map (see FloorLevel), its position unchanged. */
    private readonly _userMoveStream = new Subject<{ user: User; oldPosition: PointInterface; oldFloorZ?: number }>();
    public readonly userMoveStream = this._userMoveStream.asObservable();

    private readonly _destroyRoomStream = new Subject<void>();
    public readonly destroyRoomStream = this._destroyRoomStream.asObservable();

    private constructor(
        public readonly _roomUrl: string,
        private _roomGroup: string | null,
        private readonly connectCallback: ConnectCallback,
        private readonly disconnectCallback: DisconnectCallback,
        private readonly minDistance: number,
        private readonly groupRadius: number,
        onEnters: EntersCallback,
        onMoves: MovesCallback,
        onLeaves: LeavesCallback,
        onEmote: EmoteCallback,
        onDuckRush: DuckRushCallback,
        onLockGroup: LockGroupCallback,
        onPlayerDetailsUpdated: PlayerDetailsUpdatedCallback,
        onGroupUsersUpdated: GroupUsersUpdatedCallback,
        private thirdParty: MapThirdPartyData | undefined,
        private editable: boolean,
        private _mapUrl: string,
        private _wamUrl?: string,
        initialWam?: WAMFileFormat,
        /** Overhearing bubbles from their edge (ENABLE_BUBBLE_LISTENING): nobody overhears anything without it. */
        listeningCallbacks?: BubbleListeningCallbacks,
    ) {
        // uniq id for the room is timestamp
        this.id = Date.now().toString();

        if (initialWam) {
            this.wamManager = new WamManager(initialWam);
        }

        // A zone is 10 sprites wide.
        this.positionNotifier = new PositionNotifier(
            320,
            320,
            onEnters,
            onMoves,
            onLeaves,
            onEmote,
            onDuckRush,
            onLockGroup,
            onPlayerDetailsUpdated,
            onGroupUsersUpdated,
        );

        const spatialIndexCellSize = Math.max(this.minDistance, this.groupRadius, 1);
        this.users = new SpatialMap<number, User>(spatialIndexCellSize);
        this.groups = new SpatialMap<number, Group>(spatialIndexCellSize);
        this.bubbleListeners =
            listeningCallbacks &&
            new BubbleListeners(
                this.groupRadius,
                listeningCallbacks,
                (x, y, radius) => this.groups.queryCircle(x, y, radius),
                (x, y, radius) => this.users.queryCircle(x, y, radius),
            );
    }

    public static async create(
        roomUrl: string,
        connectCallback: ConnectCallback,
        disconnectCallback: DisconnectCallback,
        minDistance: number,
        groupRadius: number,
        onEnters: EntersCallback,
        onMoves: MovesCallback,
        onLeaves: LeavesCallback,
        onEmote: EmoteCallback,
        onDuckRush: DuckRushCallback,
        onLockGroup: LockGroupCallback,
        onPlayerDetailsUpdated: PlayerDetailsUpdatedCallback,
        onGroupUsersUpdated: GroupUsersUpdatedCallback,
        listeningCallbacks?: BubbleListeningCallbacks,
    ): Promise<GameRoom> {
        const mapDetails = await GameRoom.getMapDetails(roomUrl);
        const wamUrl = mapDetails.wamUrl;

        let mapUrl: string;
        let wamFile: WAMFileFormat | undefined = undefined;

        if (!wamUrl && mapDetails.mapUrl) {
            mapUrl = mapDetails.mapUrl;
        } else if (wamUrl) {
            wamFile = await mapFetcher.fetchWamFile(wamUrl, INTERNAL_MAP_STORAGE_URL, PUBLIC_MAP_STORAGE_PREFIX);
            mapUrl = new URL(wamFile.mapUrl, wamUrl).toString();
        } else {
            throw new Error("No mapUrl or wamUrl");
        }

        const gameRoom = new GameRoom(
            roomUrl,
            mapDetails.group,
            connectCallback,
            disconnectCallback,
            minDistance,
            groupRadius,
            onEnters,
            onMoves,
            onLeaves,
            onEmote,
            onDuckRush,
            onLockGroup,
            onPlayerDetailsUpdated,
            onGroupUsersUpdated,
            mapDetails.thirdParty ?? undefined,
            mapDetails.editable ?? false,
            mapUrl,
            wamUrl,
            wamFile,
            listeningCallbacks,
        );
        const areaZoneTracker = new AreaZoneTracker(gameRoom);
        // Let's instantiate the class that will track the lockable areas and set the variable to false when they are empty.
        // This is automatically cleaned up when the room is destroyed since it listens to the destroyRoomStream.
        new LockableAreaManager(gameRoom, areaZoneTracker);
        // Let's instantiate the class that will track maxUsersInArea areas and keep the maxUsersReached variable updated.
        // This is automatically cleaned up when the room is destroyed since it listens to the destroyRoomStream.
        new MaxUsersInAreaManager(gameRoom, areaZoneTracker);
        // Keeps the Jam rooms of the listening zones: saved across restarts, closed once their host left the map.
        // This is automatically cleaned up when the room is destroyed since it listens to the destroyRoomStream.
        gameRoom.listeningZoneManager = new ListeningZoneManager(gameRoom, {
            repository: await getVariablesRepository(),
            roomUrl,
        });
        gameRoom.karaokeLeaderboard = new KaraokeLeaderboardManager({
            repository: await getVariablesRepository(),
            roomUrl,
        });
        // A store that does not answer must not keep the room closed: the rooms are only a convenience.
        await gameRoom.listeningZoneManager
            .restore()
            .catch((error) => console.error("Could not restore the Jam rooms of the listening zones", error));
        // Keeps the state of the objects that can be switched (a lamp on or off): saved across restarts.
        gameRoom.entityStateManager = new EntityStateManager(gameRoom, {
            repository: await getVariablesRepository(),
            roomUrl,
        });
        await gameRoom.entityStateManager.restore();
        // Uses the switches that have a trigger (presence sensors, timers) once a second.
        const switchTriggers = new SwitchTriggerEvaluator(
            gameRoom,
            gameRoom.entityStateManager,
            undefined,
            // The antelopes, lions and tigers the server runs are sensed like the avatars.
            gameRoom.landAnimalPositions.bind(gameRoom),
        );
        gameRoom.switchTriggers = switchTriggers;
        switchTriggers.start();
        // No need to unsubscribe since GameRoom.destroy completes this stream.
        // eslint-disable-next-line rxjs/no-ignored-subscription,svelte/no-ignored-unsubscribe
        gameRoom.destroyRoomStream.subscribe(() => switchTriggers.stop());
        // The ground of the room: the water of the hollows of its relief (lakes) and its meadow, saved across restarts,
        // nothing on a map without relief. What it reads of the room is asked each time it is needed: its
        // catastrophes, its animals and its weather are made further down.
        const groundParts: {
            catastrophes?: CatastropheManager;
            aquaticLife?: AquaticLifeManager;
            fireConditions?: FireConditionsManager;
        } = {};
        const groundInputs: RoomGroundInputs = {
            room: gameRoom,
            rain: rainTimelineService,
            store: { repository: await getVariablesRepository(), roomUrl },
            // The water stays on the map: no avatar walks on the ground shown past its edges.
            mapSize: gameRoom.mapSizeInCells.bind(gameRoom),
            // A door holds the water while it is closed: it opens for the avatars that stand in its passage.
            walkers: gameRoom.groundAvatarPositions.bind(gameRoom),
            downpours: () => groundParts.catastrophes?.downpours() ?? [],
            drains: () => groundParts.catastrophes?.drains() ?? [],
            balls: () => groundParts.catastrophes?.balls() ?? [],
            colds: () => groundParts.catastrophes?.colds() ?? [],
            hurricane: () => groundParts.catastrophes?.hurricane(),
            tsunami: () => groundParts.catastrophes?.tsunami(),
            // A horde of zombies tramples the meadow and pulls its trees down.
            zombies: () => groundParts.catastrophes?.zombies(),
            // The antelopes of the life of the land graze the meadow.
            grazers: () => groundParts.aquaticLife?.grazers() ?? [],
            // In the cold of the room the rain of the map falls as snow; the weather is not known until it is read.
            air: () => groundParts.fireConditions?.air(),
            fire: () => groundParts.fireConditions?.conditions() ?? NEUTRAL_FIRE_CONDITIONS,
            thresholds: () => groundParts.fireConditions?.thresholds() ?? DEFAULT_FIRE_THRESHOLDS,
        };
        // Computed on the thread of the rooms, or on one of the threads kept for it (GROUND_THREADS).
        const ground: RoomGround =
            groundThreads.count > 0
                ? new RemoteRoomGround(groundInputs, groundThreads)
                : new InlineRoomGround(groundInputs);
        gameRoom.ground = ground;

        // The meteors that fall on that water; the map size is passed in pixels.
        const catastrophes = new CatastropheManager(
            gameRoom,
            gameRoom.mapSizeInPixels.bind(gameRoom),
            // A comet takes the water of its crater, and breaks the ice on it.
            ground.strike.bind(ground),
        );
        groundParts.catastrophes = catastrophes;
        catastrophes.levelWith(ground.ballLevelAt.bind(ground));
        // A hurricane turns clockwise over a map in the southern hemisphere.
        catastrophes.southernWith(gameRoom.inSouthernHemisphere.bind(gameRoom));
        // The widget of the speed of the map speeds the hurricane up too.
        catastrophes.hurricaneTimesWith(gameRoom.hurricaneTimes.bind(gameRoom));
        // A horde of zombies goes round the water of the ground as it is when it begins.
        catastrophes.zombieTerrainWith(gameRoom.zombieTerrain.bind(gameRoom));
        // It runs to the avatars, and goes as fast as the map, as the hurricane does.
        catastrophes.zombieAvatarsWith(gameRoom.zombieAvatars.bind(gameRoom));
        // It burns in the fire of the meadow and of its trees.
        catastrophes.zombieFireWith(() => ground.fireTiles());
        catastrophes.zombieTimesWith(gameRoom.hurricaneTimes.bind(gameRoom));
        // It keeps out of the desks and of the locked areas.
        catastrophes.zombieForbiddenWith(gameRoom.zombieForbiddenTiles.bind(gameRoom));
        gameRoom.catastrophes = catastrophes;
        // eslint-disable-next-line rxjs/no-ignored-subscription,svelte/no-ignored-unsubscribe
        gameRoom.destroyRoomStream.subscribe(() => catastrophes.stop());
        await ground.startWater();
        // The life in that water (fish, dolphins): its own pace, nothing on a map whose life is off.
        // The fishing lines in that water: stepped with the life, just before it.
        const fishing = new FishingManager(
            gameRoom,
            gameRoom.anglers.bind(gameRoom),
            { repository: await getVariablesRepository(), roomUrl },
            undefined,
            undefined,
            // A fishing contest knows its players by their uuid: the id of a user changes when they reconnect.
            gameRoom.fishingPlayer.bind(gameRoom),
        );
        gameRoom.fishing = fishing;
        await fishing.restore();
        const aquaticLife = new AquaticLifeManager(
            gameRoom,
            ground,
            { repository: await getVariablesRepository(), roomUrl },
            undefined,
            undefined,
            // The animals fear the avatars that are on the ground, where the water is.
            gameRoom.groundAvatarPositions.bind(gameRoom),
            // The animals of the land live on the whole map: its size is in its Tiled map.
            gameRoom.mapSizeInCells.bind(gameRoom),
            // The animals a player tamed follow them.
            gameRoom.masterPosition.bind(gameRoom),
            {
                beforeStep: (life) => fishing.beforeStep(life),
                stopped: (emptied) => fishing.lifeStopped(emptied),
            },
        );
        groundParts.aquaticLife = aquaticLife;
        gameRoom.aquaticLife = aquaticLife;
        await aquaticLife.restore();
        aquaticLife.start();
        // The heat, the humidity of the air and the wind the fire of the room goes by: real, or set by hand.
        const fireConditions = new FireConditionsManager(gameRoom, rainTimelineService);
        gameRoom.fireConditions = fireConditions;
        fireConditions.start();
        // eslint-disable-next-line rxjs/no-ignored-subscription,svelte/no-ignored-unsubscribe
        gameRoom.destroyRoomStream.subscribe(() => fireConditions.stop());
        groundParts.fireConditions = fireConditions;
        // The sleigh flies over the map by itself on snowy nights.
        catastrophes.snowyNightWith(gameRoom.isSnowyNight.bind(gameRoom));
        // It also flies on schedule on the weekdays of December, whatever the weather.
        catastrophes.plannedSleighsWith();
        // The ice that gives way under a player is the ice the meadow keeps, broken as by a comet.
        catastrophes.breakIceWith(ground.shatter.bind(ground));
        catastrophes.calmWith(ground.calm.bind(ground));
        // The animals of the map run from the fire of its grass and of its trees.
        aquaticLife.followFire(() => ground.lifeFire());
        // A downpour also soaks the ground of the meadow.
        catastrophes.soakWith(ground.soak.bind(ground));
        // A patch of fire a player sets burns the grass of the meadow.
        catastrophes.igniteWith(ground.ignite.bind(ground));
        // A fireball boils the water of its crater away first, then burns the ground it left dry.
        catastrophes.burnWith(ground.burn.bind(ground));
        await ground.startMeadow();
        // eslint-disable-next-line rxjs/no-ignored-subscription,svelte/no-ignored-unsubscribe
        gameRoom.destroyRoomStream.subscribe(() => ground.stop());
        // The ice fishing shacks stand on the ice the meadow keeps, over the water of the relief: made once both are.
        const shacksRepository = await getVariablesRepository();
        const wamOfRoom = gameRoom.getWam.bind(gameRoom);
        const iceShacks = new IceShackManager(
            gameRoom,
            () => iceShackGround(wamOfRoom(), ground.getGrid(), ground),
            gameRoom.iceShackPlayers.bind(gameRoom),
            () => Object.values(wamOfRoom()?.entities ?? {}),
            { repository: shacksRepository, roomUrl },
        );
        iceShacks.catchUpWith(ground.catchingUp.bind(ground));
        gameRoom.keepIceShacks(iceShacks);
        await iceShacks.restore();
        iceShacks.start();
        // eslint-disable-next-line rxjs/no-ignored-subscription,svelte/no-ignored-unsubscribe
        gameRoom.destroyRoomStream.subscribe(() => iceShacks.stop());
        gameRoom.readMapSize(() => {
            // The water first: the life of the map lives on its grid.
            ground.mapChanged();
            aquaticLife.mapChanged();
        });
        // eslint-disable-next-line rxjs/no-ignored-subscription,svelte/no-ignored-unsubscribe
        gameRoom.destroyRoomStream.subscribe(() => aquaticLife.stop());

        return gameRoom;
    }

    public getUsers(): ReadonlyMap<number, User> {
        return this.users;
    }

    public dispatchRoomMessage(message: SubToPusherRoomMessage): void {
        // Dispatch the message on the room listeners
        for (const socket of this.roomListeners) {
            socket.write({
                payload: [message],
            });
        }
    }

    public sendRefreshRoomMessageToUsers(): void {
        this.users.forEach((user) =>
            user.write({
                $case: "refreshRoomMessage",
                refreshRoomMessage: RefreshRoomMessage.fromPartial({
                    roomId: this._roomUrl,
                    timeToRefresh: 30,
                }),
            }),
        );
    }

    public sendMapDeletedMessageToUsers(): void {
        this.users.forEach((user) => {
            this.leave(user);
            user.write({
                $case: "deleteMapMessage",
                deleteMapMessage: {},
            });
            endUserConnectionWithReason(user.socket, "Map was deleted.");
        });
    }

    public getUserByUuid(uuid: string): User | undefined {
        const users = this.usersByUuid.get(uuid);
        if (users === undefined) {
            return undefined;
        }
        const [user] = users;
        return user;
    }

    public getUserById(id: number): User | undefined {
        return this.users.get(id);
    }

    public getUsersByUuid(uuid: string): Set<User> {
        return this.usersByUuid.get(uuid) ?? new Set();
    }

    public async join(socket: UserSocket, joinRoomMessage: JoinRoomMessage): Promise<User> {
        const positionMessage = joinRoomMessage.positionMessage;
        if (positionMessage === undefined) {
            throw new Error("Missing position message");
        }
        const position = ProtobufUtils.toPointInterface(positionMessage);

        // Check if there's a stale connection from the same browser tab and kill it immediately
        // This prevents "ghost" users appearing when a user reconnects after a network disruption
        const tabId = joinRoomMessage.tabId;
        if (tabId) {
            const tabKey = `${joinRoomMessage.userUuid}_${tabId}`;
            const existingUser = this.usersByTabKey.get(tabKey);
            if (existingUser) {
                console.info(
                    `Detected reconnection from same tab for user ${joinRoomMessage.userUuid}. Killing stale connection.`,
                );
                // Remove the stale user from the room
                this.leave(existingUser);
                endUserConnectionWithReason(
                    existingUser.socket,
                    `A new connection from the same browser tab replaced this connection for user ${joinRoomMessage.userUuid}.`,
                );
            }
        }

        // A logged user keeps one avatar per room: the latest session replaces the others (other tab,
        // browser or desktop app). Anonymous uuids come from localStorage, so they keep the warning below.
        if (joinRoomMessage.isLogged) {
            this.replaceOtherSessions(joinRoomMessage);
        }

        // Same-tab reconnections should not be reported as duplicate sessions.
        const sameUserAlreadyConnected = (this.getUsersByUuid(joinRoomMessage.userUuid)?.size ?? 0) >= 1;

        this.nextUserId++;
        const user = await User.create(
            this.nextUserId,
            joinRoomMessage.userUuid,
            joinRoomMessage.isLogged,
            joinRoomMessage.IPAddress,
            position,
            this.positionNotifier,
            joinRoomMessage.availabilityStatus,
            socket,
            joinRoomMessage.tag,
            joinRoomMessage.canEdit,
            joinRoomMessage.visitCardUrl ?? null,
            joinRoomMessage.name,
            joinRoomMessage.characterTextures,
            this._roomUrl,
            this._roomGroup ?? undefined,
            this,
            joinRoomMessage.companionTexture,
            undefined,
            undefined,
            joinRoomMessage.activatedInviteUser,
            joinRoomMessage.applications,
            joinRoomMessage.chatID,
            undefined,
            tabId,
        );

        this.users.set(user.id, user);
        let set = this.usersByUuid.get(user.uuid);
        if (set === undefined) {
            set = new Set<User>();
            this.usersByUuid.set(user.uuid, set);
        }
        set.add(user);

        // Register user by tab key for reconnection detection
        if (user.tabId) {
            const tabKey = `${user.uuid}_${user.tabId}`;
            this.usersByTabKey.set(tabKey, user);
        }

        this.updateUserGroup(user);

        // Notify admins
        for (const admin of this.admins) {
            admin.sendUserJoin(user.uuid, user.name, user.IPAddress);
        }

        // If the same user was already connected before this join, notify this new (duplicate) connection
        if (sameUserAlreadyConnected) {
            user.write({
                $case: "duplicateUserConnectedMessage",
                duplicateUserConnectedMessage: {},
            });
        }

        return user;
    }

    /**
     * Closes every session of this user in the room. The error screen is terminal on the front (no automatic
     * reconnection), so two open tabs cannot take the place from each other in a loop: only a click on
     * "take back here" does.
     */
    private replaceOtherSessions(joinRoomMessage: JoinRoomMessage): void {
        const userUuid = joinRoomMessage.userUuid;
        for (const existingUser of [...this.getUsersByUuid(userUuid)]) {
            console.info(
                `New session for user ${userUuid}. Replacing the previous one (tab ${existingUser.tabId ?? "?"} replaced by tab ${joinRoomMessage.tabId ?? "?"}, IP ${joinRoomMessage.IPAddress}, User-Agent ${joinRoomMessage.userAgent}).`,
            );
            if (existingUser.socket.writable) {
                const details: SessionReplacedDetails = {
                    replacedAt: Date.now(),
                    ipAddress: joinRoomMessage.IPAddress,
                    userAgent: joinRoomMessage.userAgent,
                    replacedTabId: existingUser.tabId ?? "",
                    newTabId: joinRoomMessage.tabId ?? "",
                };
                existingUser.socket.write({
                    message: {
                        $case: "errorScreenMessage",
                        errorScreenMessage: ErrorScreenMessage.fromPartial({
                            type: SESSION_REPLACED_ERROR_TYPE,
                            code: SESSION_REPLACED_ERROR_TYPE,
                            details: JSON.stringify(details),
                        }),
                    },
                });
            }
            this.leave(existingUser);
            endUserConnectionWithReason(
                existingUser.socket,
                `A new session of user ${userUuid} replaced this connection.`,
            );
        }
    }

    public leave(user: User) {
        if (user.disconnected === true) {
            console.warn("User ", user.id, "already disconnected!");
            return;
        }
        user.disconnected = true;
        // The animals they tamed are free again, now rather than at the next step of the life.
        this.aquaticLife?.release(user.id);
        // Nor do they sit in an ice fishing shack any more.
        this.iceShacks?.userLeft(user.id);

        if (!this.users.has(user.id)) {
            console.warn("User ", user.id, "does not belong to this game room! It should!");
        }

        // If a user leaves the group, it cannot lead or follow anymore.
        if (user.hasFollowers()) {
            user.stopLeading();
        }
        if (user.following) {
            user.following.delFollower(user);
        }

        if (user.group !== undefined) {
            this.leaveGroup(user);
        }
        this.bubbleListeners?.forget(user, { notify: false });

        this.users.delete(user.id);

        const set = this.usersByUuid.get(user.uuid);
        if (set !== undefined) {
            set.delete(user);
            if (set.size === 0) {
                this.usersByUuid.delete(user.uuid);
                this.karaokeStages.delete(user.uuid);
                this.karaokeScoreTimes.delete(user.uuid);
            }
        }

        // Remove from tab key map used for reconnection detection
        if (user.tabId) {
            const tabKey = `${user.uuid}_${user.tabId}`;
            this.usersByTabKey.delete(tabKey);
        }

        if (user !== undefined) {
            this.positionNotifier.leave(user);
        }

        // Notify admins
        for (const admin of this.admins) {
            admin.sendUserLeft(user.uuid /*, user.name, user.IPAddress*/);
        }

        this._userLeaveStream.next(user);
    }

    public isEmpty(): boolean {
        return (
            this.users.size === 0 &&
            this.admins.size === 0 &&
            this.roomListeners.size === 0 &&
            this.variableListeners.size === 0 &&
            this.eventListeners.size === 0
        );
    }

    public updatePosition(user: User, userPosition: PointInterface): void {
        const oldPosition = user.getPosition();
        user.setPosition(userPosition);
        this.updateUserGroup(user);
        this.bubbleListeners?.update(user);
        if (user.group) {
            this.bubbleListeners?.updateAround(user.group);
        }
        this._userMoveStream.next({ user, oldPosition });
    }

    updatePlayerDetails(user: User, playerDetailsMessage: SetPlayerDetailsMessage) {
        const wasSilent = user.silent;
        const floorBefore = user.getFloorZ();
        user.updateDetails(playerDetailsMessage);
        if (user.group !== undefined && user.silent) {
            this.leaveGroup(user);
        } else if (!sameFloor(floorBefore, user.getFloorZ())) {
            // On another floor now: out of the bubble of the floor left, in with whoever stands next on this one.
            this.updateUserGroup(user);
            // And out of the areas of the floor left, into the ones of this one.
            this._userMoveStream.next({ user, oldPosition: user.getPosition(), oldFloorZ: floorBefore });
        } else if (wasSilent && !user.silent) {
            // Back from a silent status (DND, sound blocked...): join whoever is next to us, without waiting for a move.
            this.updateUserGroup(user);
        }
        this.bubbleListeners?.update(user);
    }

    private updateUserGroup(user: User): void {
        if (user.silent) {
            return;
        }

        const group = user.group;
        const closestItem: User | Group | null = this.searchClosestAvailableUserOrGroup(user);

        if (group === undefined) {
            // If the user is not part of a group:
            //  should he join a group?

            // If the user is moving, don't try to join
            if (user.getPosition().moving) {
                return;
            }

            if (closestItem !== null) {
                if (closestItem instanceof Group) {
                    // Let's join the group!
                    closestItem.join(user);
                    closestItem.setOutOfBounds(false);
                } else {
                    const closestUser: User = closestItem;
                    const group: Group = new Group(
                        this._roomUrl,
                        [user, closestUser],
                        this.groupRadius,
                        this.joinGroupCallback,
                        this.disconnectCallback,
                        this.positionNotifier,
                    );
                    this.groups.set(group.getId(), group);
                }
            }
        } else {
            // Gone to another floor than the others of its bubble (up a stair): it leaves them.
            const other = group.getUsers().find((member) => member !== user);
            if (other && !sameFloor(user.getFloorZ(), other.getFloorZ())) {
                this.leaveGroup(user);
                return;
            }
            let hasKickOutSomeone = false;
            let followingMembers: User[] = [];

            const previewNewGroupPosition = group.previewGroupPosition();

            if (!previewNewGroupPosition) {
                this.leaveGroup(user);
                return;
            }

            if (user.hasFollowers() || user.following) {
                followingMembers = user.hasFollowers()
                    ? group.getUsers().filter((currentUser) => currentUser.following === user)
                    : group.getUsers().filter((currentUser) => currentUser.following === user.following);

                // If all group members are part of the same follow group
                if (group.getUsers().length - 1 === followingMembers.length) {
                    let isOutOfBounds = false;

                    // If a follower is far away from the leader, "outOfBounds" is set to true
                    for (const member of followingMembers) {
                        const distance = GameRoom.computeDistanceBetweenPositions(
                            member.getPosition(),
                            previewNewGroupPosition,
                        );

                        if (distance > this.groupRadius) {
                            isOutOfBounds = true;
                            break;
                        }
                    }
                    group.setOutOfBounds(isOutOfBounds);
                }
            }

            // Check if the moving user has kicked out another user
            for (const headMember of group.getGroupHeads()) {
                if (!headMember.group) {
                    this.leaveGroup(headMember);
                    continue;
                }

                const headPosition = headMember.getPosition();
                const distance = GameRoom.computeDistanceBetweenPositions(headPosition, previewNewGroupPosition);

                if (distance > this.groupRadius) {
                    hasKickOutSomeone = true;
                    break;
                }
            }

            /**
             * If the current moving user has kicked another user from the radius,
             * the moving user leaves the group because he is too far away.
             */
            const userDistance = GameRoom.computeDistanceBetweenPositions(user.getPosition(), previewNewGroupPosition);

            if (hasKickOutSomeone && userDistance > this.groupRadius) {
                if (user.hasFollowers() && group.getUsers().length === 3 && followingMembers.length === 1) {
                    const other = group
                        .getUsers()
                        .find((currentUser) => !currentUser.hasFollowers() && !currentUser.following);
                    if (other) {
                        this.leaveGroup(other);
                    }
                } else if (user.hasFollowers()) {
                    this.leaveGroup(user);
                    for (const member of followingMembers) {
                        this.leaveGroup(member);
                    }

                    // Re-create a group with the followers
                    const newGroup: Group = new Group(
                        this._roomUrl,
                        [user, ...followingMembers],
                        this.groupRadius,
                        this.joinGroupCallback,
                        this.disconnectCallback,
                        this.positionNotifier,
                    );
                    this.groups.set(newGroup.getId(), newGroup);
                } else {
                    this.leaveGroup(user);
                }
            }
        }

        if (user.group) {
            user.group.updatePosition();
            user.group.searchForNearbyUsers();
        }
    }

    public sendToOthersInGroupIncludingUser(user: User, message: ServerToClientMessage): void {
        user.group?.getUsers().forEach((currentUser: User) => {
            if (currentUser.id !== user.id) {
                currentUser.socket.write(message);
            }
        });
    }

    /**
     * Makes a user leave a group and closes and destroy the group if the group contains only one remaining person.
     *
     * @param user
     */
    private leaveGroup(user: User): void {
        const group = user.group;
        if (group === undefined) {
            throw new Error("The user is part of no group");
        }

        group.leave(user);
        if (group.isEmpty()) {
            group.destroy();
            this.bubbleListeners?.dropGroup(group);
            if (!this.groups.has(group.getId())) {
                throw new Error(`Could not find group ${group.getId()} referenced by user ${user.id} in World.`);
            }
            this.groups.delete(group.getId());
            //todo: is the group garbage collected?
        } else {
            group.updatePosition();
            //this.positionNotifier.updatePosition(group, group.getPosition(), oldPosition);
        }
    }

    /**
     * Looks for the closest user that is:
     * - close enough (distance <= minDistance)
     * - not in a group
     * - not silent
     * OR
     * - close enough to a group (distance <= groupRadius)
     */
    private searchClosestAvailableUserOrGroup(user: User): User | Group | null {
        let minimumDistanceFound: number = Math.max(this.minDistance, this.groupRadius);
        let matchingItem: User | Group | null = null;
        const userPosition = user.getPosition();
        for (const currentUser of this.users.queryCircle(userPosition.x, userPosition.y, this.minDistance)) {
            // Let's only check users that are not part of a group
            if (typeof currentUser.group !== "undefined") {
                continue;
            }
            if (currentUser === user) {
                continue;
            }
            if (currentUser.silent) {
                continue;
            }
            // Drawn at the same place on another floor of the map: not next to each other.
            if (!sameFloor(user.getFloorZ(), currentUser.getFloorZ())) {
                continue;
            }

            const distance = GameRoom.computeDistance(user, currentUser); // compute distance between peers.

            if (distance <= minimumDistanceFound && distance <= this.minDistance) {
                minimumDistanceFound = distance;
                matchingItem = currentUser;
            }
        }

        for (const group of this.groups.queryCircle(userPosition.x, userPosition.y, this.groupRadius)) {
            if (group.isFull() || group.isLocked()) {
                continue;
            }
            if (!sameFloor(user.getFloorZ(), group.getFloorZ())) {
                continue;
            }
            const distance = GameRoom.computeDistanceBetweenPositions(user.getPosition(), group.getPosition());
            if (distance <= minimumDistanceFound && distance <= this.groupRadius) {
                minimumDistanceFound = distance;
                matchingItem = group;
            }
        }

        return matchingItem;
    }

    public static computeDistance(user1: User, user2: User): number {
        const user1Position = user1.getPosition();
        const user2Position = user2.getPosition();
        return Math.sqrt(
            Math.pow(user2Position.x - user1Position.x, 2) + Math.pow(user2Position.y - user1Position.y, 2),
        );
    }

    public static computeDistanceBetweenPositions(position1: PositionInterface, position2: PositionInterface): number {
        return Math.sqrt(Math.pow(position2.x - position1.x, 2) + Math.pow(position2.y - position1.y, 2));
    }

    public setItemState(itemId: number, state: unknown) {
        this.itemsState.set(itemId, state);
    }

    public getItemsState(): Map<number, unknown> {
        return this.itemsState;
    }

    public async setVariable(name: string, value: string, user: User | "RoomApi"): Promise<void> {
        // First, let's check if "user" is allowed to modify the variable.
        const variableManager = await this.getVariableManager();

        try {
            const readableBy = variableManager.setVariable(name, value, user);

            // If the variable was not changed, let's not dispatch anything.
            if (readableBy === false) {
                return;
            }

            // TODO: should we batch those every 100ms?
            const variableMessage: Partial<VariableWithTagMessage> = {
                name,
                value,
            };
            if (readableBy) {
                variableMessage.readableBy = readableBy;
            }

            // Dispatch the message on the room listeners
            this.sendSubMessageToRoom({
                message: {
                    $case: "variableMessage",
                    variableMessage: VariableWithTagMessage.fromPartial(variableMessage),
                },
            });

            // Dispatch the variable update to variable listeners
            const listeners = this.variableListeners.get(name);
            for (const listener of listeners ?? []) {
                listener.write(JSON.parse(value));
            }
        } catch (e) {
            if (e instanceof VariableError) {
                // Ok, we have an error setting a variable. Either the user is trying to hack the map... or the map
                // is not up-to-date. So let's try to reload the map from scratch.
                if (this.variableManagerLastLoad === undefined) {
                    throw e;
                }
                const lastLoaded = new Date().getTime() - this.variableManagerLastLoad.getTime();
                if (lastLoaded < 10000) {
                    console.error(
                        'An error occurred while setting the "' +
                            name +
                            "\" variable. But we tried to reload the map less than 10 seconds ago, so let's fail.",
                    );
                    // Do not try to reload if we tried to reload less than 10 seconds ago.
                    throw e;
                }

                // Reset the variable manager
                this.variableManagerPromise = undefined;
                this.mapPromise = undefined;

                console.error(
                    'An error occurred while setting the "' + name + "\" variable. Let's reload the map and try again",
                );
                // Try to set the variable again!
                await this.setVariable(name, value, user);
            } else {
                throw e;
            }
        }
    }

    /**
     * Gets an area property from the WAM file by areaId and propertyId.
     *
     * @param areaId - The ID of the area
     * @param propertyId - The ID of the property within the area
     * @returns The property data or undefined if not found
     */
    public getAreaProperty(areaId: string, propertyId: string): Promise<AreaDataProperty | undefined> {
        const wam = this.getWam();
        if (!wam) {
            return Promise.resolve(undefined);
        }

        const area = wam.areas.find((a: AreaData) => a.id === areaId);
        if (!area) {
            return Promise.resolve(undefined);
        }

        return Promise.resolve(area.properties.find((p: AreaDataProperty) => p.id === propertyId));
    }

    /**
     * Returns the normalized list of allowed tags for a lockable area property.
     * Only a non-empty array of strings means "restricted"; undefined or [] means anyone can modify.
     */
    private static getLockableAllowedTags(property: { allowedTags?: unknown }): string[] {
        const raw = property.allowedTags;
        return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
    }

    /**
     * Checks if a user has permission to modify an area property variable.
     * For lockableAreaPropertyData, checks if the user has at least one of the allowedTags.
     * If allowedTags is empty or undefined, any user can modify the variable.
     *
     * @param userTags - The tags of the user
     * @param areaId - The ID of the area
     * @param propertyId - The ID of the property within the area
     * @returns true if the user has permission, false otherwise
     */
    public async hasAreaPropertyPermission(userTags: string[], areaId: string, propertyId: string): Promise<boolean> {
        const property = await this.getAreaProperty(areaId, propertyId);

        if (!property) {
            // If property doesn't exist, deny access for safety
            return false;
        }

        return GameRoom.hasAreaPropertyTagPermission(userTags, property);
    }

    private static hasAreaPropertyTagPermission(userTags: string[], property: AreaDataProperty): boolean {
        // Only check permissions for lockableAreaPropertyData
        if (property.type === "lockableAreaPropertyData") {
            const allowedTags = GameRoom.getLockableAllowedTags(property);

            if (allowedTags.length === 0) {
                return true;
            }

            // Check if user has at least one of the allowed tags
            return userTags.some((tag) => allowedTags.includes(tag));
        }

        // For other property types, allow by default
        return true;
    }

    /**
     * A listening zone only holds the Jam variable: a list of rooms, in which each user changes their own room only.
     */
    private canUpdateListeningZoneVariable(
        userUuid: string,
        areaId: string,
        propertyId: string,
        key: string,
        value: string,
    ): boolean {
        if (key !== LISTENING_ZONE_JAM_VARIABLE) {
            return false;
        }
        const next = parseListeningZoneJamsUpdate(value);
        if (next === null) {
            return false;
        }
        const current = parseListeningZoneJams(this.getAreaPropertyVariable(areaId, propertyId, key));
        return canUpdateListeningZoneJams(current, next, userUuid);
    }

    /**
     * Sets an area property variable and broadcasts the change to all users.
     *
     * @param areaId - The ID of the area
     * @param propertyId - The ID of the property within the area
     * @param key - The variable key (e.g., "lock")
     * @param value - The value to set (JSON stringified)
     * @returns true if the value was changed, false if it was the same
     */
    public setAreaPropertyVariable(areaId: string, propertyId: string, key: string, value: string): boolean {
        const changed = this.areaPropertyVariablesManager.setVariable(areaId, propertyId, key, value);

        if (!changed) {
            return false;
        }

        if (key === LISTENING_ZONE_JAM_VARIABLE) {
            this.listeningZoneManager?.persist(areaId, propertyId, value);
        }

        // Broadcast the change to all room listeners
        this.sendSubMessageToRoom({
            message: {
                $case: "areaPropertyVariableMessage",
                areaPropertyVariableMessage: {
                    areaId,
                    propertyId,
                    key,
                    value,
                },
            },
        });

        return true;
    }

    /**
     * Broadcasts an entity event to every player of the room.
     *
     * Room-wide rather than zone-scoped on purpose: a sound carries further than the viewport, and
     * the receiving client decides for itself whether it is close enough to hear it.
     */
    public dispatchEntityEvent(entityId: string, entityEvent: EntityEvent): void {
        this.sendSubMessageToRoom({
            message: {
                $case: "entityMessage",
                entityMessage: {
                    entityId,
                    entityEvent,
                },
            },
        });
    }

    /**
     * Sets an area property variable with permission checking.
     * Verifies the user has appropriate permissions based on the property's allowedTags.
     *
     * @param user - The user setting the variable
     * @param areaId - The ID of the area
     * @param propertyId - The ID of the property within the area
     * @param key - The variable key (e.g., "lock")
     * @param value - The value to set (JSON stringified)
     * @returns { success: true, changed: boolean } if permitted, { success: false, error: string } if denied
     */
    public async setAreaPropertyVariableWithPermissionCheck(
        user: Pick<User, "tags" | "uuid">,
        areaId: string,
        propertyId: string,
        key: string,
        value: string,
    ): Promise<{ success: true; changed: boolean } | { success: false; error: string }> {
        const property = await this.getAreaProperty(areaId, propertyId);

        if (!property || !GameRoom.hasAreaPropertyTagPermission(user.tags, property)) {
            return {
                success: false,
                error: "You don't have permission to modify this area property. Required tags not found.",
            };
        }

        if (
            property.type === "listeningZonePropertyData" &&
            !this.canUpdateListeningZoneVariable(user.uuid, areaId, propertyId, key, value)
        ) {
            return {
                success: false,
                error: "Only the host of the shared Jam can replace or remove it.",
            };
        }

        const changed = this.setAreaPropertyVariable(areaId, propertyId, key, value);
        return { success: true, changed };
    }

    /** The use of a switch of the map by a user: sets the state of the objects it commands. */
    public pressSwitch(user: Pick<User, "uuid" | "tags">, message: SetEntityStateMessage): string[] {
        return this.entityStateManager?.press(user, message) ?? [];
    }

    /** The presence sensors a wandering animal stands in, as the browser of a user sees them. */
    public reportSwitchAnimals(user: Pick<User, "id">, switchIds: readonly string[]): void {
        this.switchTriggers?.reportAnimals(String(user.id), switchIds);
    }

    /** The water of the relief of the map (its whole state), sent to a user who joins the room. */
    public getTerrainWater(): TerrainWaterMessage | undefined {
        return this.ground?.waterSnapshot();
    }

    /** The meadow of the map (its whole state), sent to a user who joins the room. */
    public getMeadow(): MeadowMessage | undefined {
        return this.ground?.meadowSnapshot();
    }

    /** The trees that burn or are charred, sent to a user who joins the room. */
    public getTreeFire(): TreeFireMessage | undefined {
        return this.ground?.treeSnapshot();
    }

    /** The wind of the hurricane crossing the map, whole, sent to a user who joins the room; none outside one. */
    public getHurricaneAir(): HurricaneAirMessage | undefined {
        return this.ground?.airSnapshot();
    }

    /** The conditions the fire of the room goes by, sent to a user who joins the room. */
    public getFireConditions(): FireConditionsMessage | undefined {
        return this.fireConditions?.snapshot();
    }

    /** A player sets the conditions the fire of the room goes by, or goes back to the real ones. */
    public setFireConditions(user: Pick<User, "id">, sent: SetFireConditionsMessage): void {
        this.fireConditions?.set(user.id, sent);
    }

    /** The size of the map in cells of the relief (16 px), for the life of its land; undefined until it is read. */
    public mapSizeInCells(): { width: number; height: number } | undefined {
        return this.mapCells;
    }

    /** The size of the map in pixels, for the meteors; undefined until it is read. */
    public mapSizeInPixels(): { width: number; height: number } | undefined {
        const cells = this.mapCells;
        return cells && { width: cells.width * TERRAIN_CELL, height: cells.height * TERRAIN_CELL };
    }

    /** Reads the size of the map in its Tiled map; a map that cannot be read has no life on its land. */
    private readMapSize(onRead: () => void): void {
        this.getMap()
            .then((map) => {
                this.mapCells = mapCellsOf(map);
                onRead();
            })
            .catch((error) => console.warn("Could not read the size of the map for the life of its land", error));
    }

    /** Where the avatars standing on the ground are, in map pixels (not those on a raised floor). */
    public groundAvatarPositions(): { x: number; y: number }[] {
        const positions: { x: number; y: number }[] = [];
        for (const user of this.users.values()) {
            if (!sameFloor(user.getFloorZ(), 0)) continue;
            const { x, y } = user.getPosition();
            positions.push({ x, y });
        }
        return positions;
    }

    /** Where the animals of the land the server runs are, in map pixels: for the presence sensors. */
    public landAnimalPositions(): { x: number; y: number }[] {
        return this.aquaticLife?.landAnimals() ?? [];
    }

    /** Where a player of the room stands, for the animals they tamed; undefined once they left. */
    public masterPosition(userId: number): { x: number; y: number; ground: boolean } | undefined {
        const user = this.users.get(userId);
        if (!user || user.disconnected === true) return undefined;
        const { x, y } = user.getPosition();
        return { x, y, ground: sameFloor(user.getFloorZ(), 0) };
    }

    /** A player asks to tame an animal of the life of the map that is near them. */
    public tameAnimal(user: Pick<User, "id">, animalId: number): void {
        this.aquaticLife?.tame(user.id, animalId);
    }

    /** A player lets go one of the animals they tamed, or all of them. */
    public releaseAnimals(user: Pick<User, "id">, animalId?: number): void {
        this.aquaticLife?.release(user.id, animalId);
    }

    /** Where the players of the room cast their fishing line from, by user id: on the ground or over it. */
    public anglers(): Map<number, { x: number; y: number }> {
        return anglersOf(this.users.values());
    }

    /** How many times faster the hurricane goes, by the speed of the freeze and the thaw of the map. */
    public hurricaneTimes(): number {
        return hurricaneTimesOf(this.getWam()?.settings?.water?.freezeThawSpeed);
    }

    /**
     * Whether it is a snowy night on the map (snowyNightAt): the weather of the map, the air of the room and the sun at
     * the place of the map, as the players of the room see them.
     */
    public isSnowyNight(): boolean {
        const settings = this.getWam()?.settings;
        return snowyNightAt(
            settings,
            Date.now(),
            rainTimelineService.slotsFor(settings?.weatherLocation),
            this.fireConditions?.air(),
        );
    }

    /** Whether the place of the map is in the southern hemisphere (Paris, in the north, without a place). */
    public inSouthernHemisphere(): boolean {
        return (this.getWam()?.settings?.weatherLocation?.latitude ?? 48.86) < 0;
    }

    /** A player launches a catastrophe at a point of the map: a meteor, or the downpour that follows their pointer. */
    public launchCatastrophe(
        user: User,
        kind: CatastropheKind,
        x: number,
        y: number,
        radiusTiles: number,
        wholeMap: boolean,
        release = false,
        temperature?: number,
        hurricane?: HurricaneTrackMessage,
        tsunami?: TsunamiMessage,
    ): void {
        this.catastrophes?.request(
            user.id,
            kind,
            x,
            y,
            radiusTiles,
            wholeMap,
            release,
            temperature,
            hurricane,
            tsunami,
        );
    }

    /** A player sends a horde of zombies across the map, or stops the one crossing it (`release`). */
    public launchZombies(
        user: Pick<User, "uuid" | "getVariables" | "emitInBatch" | "getPosition">,
        zombies: ZombieHordeMessage | undefined,
        release = false,
    ): void {
        if (release) this.catastrophes?.stopZombies();
        // A browser that misses the ground or entries of the log of the horde: answered alone.
        else if (zombies?.askWhole) {
            const whole = this.catastrophes?.wholeZombies(user.uuid);
            if (whole) user.emitInBatch({ message: { $case: "catastropheMessage", catastropheMessage: whole } });
        }
        // A grenade shot into the horde (never by a player in Basique, for whom it does not exist), or a new horde.
        else if (zombies?.grenade) {
            if (!playsBasic(user.getVariables().getVariables())) {
                // By the player, not by the connection: two tabs of theirs shoot no faster than one.
                this.catastrophes?.zombieGrenade(user.uuid, zombies.grenade);
            }
        }
        // A dart of the Nerf shot into the horde, by the player (refused in Basique), from near their avatar.
        else if (zombies?.dart) {
            const { x, y } = user.getPosition();
            this.catastrophes?.zombieDart(
                { uuid: user.uuid, basic: playsBasic(user.getVariables().getVariables()), x, y },
                zombies.dart,
            );
        } else if (zombies) this.catastrophes?.startZombies(zombies);
    }

    /**
     * The ground of each cell of the map as a horde of zombies reads it when it begins: the water of the ground (dry on
     * the decks of the bridges), the walls of the map with their doors open, and the collisions of the map as the
     * player who sent the horde reads them (`solid`, a tile each). Undefined until the size of the map is read.
     */
    public zombieTerrain(
        solid: (tileX: number, tileY: number) => boolean,
    ): { widthCells: number; heightCells: number; cells: Uint8Array } | undefined {
        const cells = this.mapCells;
        if (!cells) return undefined;
        const wam = this.getWam();
        const grid = this.ground?.getGrid();
        const depthAt = grid ? dryOnBridges((cellX, cellY) => grid.depthAt(cellX, cellY), bridgeTilesOf(wam)) : () => 0;
        return {
            widthCells: cells.width,
            heightCells: cells.height,
            cells: zombieTerrainOf(cells.width, cells.height, depthAt, undefined, waterWallsOf(wam), solid),
        };
    }

    /**
     * The tiles a horde of zombies keeps out of now (zombieForbiddenTilesOf): the personal areas of the map, and the
     * areas whose lock is on (their `lock` variable, JSON as the players set it), with their doors.
     */
    public zombieForbiddenTiles(tilesWide: number, tilesHigh: number): number[] {
        return zombieForbiddenTilesOf(
            this.getWam(),
            (areaId, propertyId) => this.getAreaPropertyVariable(areaId, propertyId, "lock") === "true",
            tilesWide,
            tilesHigh,
        );
    }

    /** Where the avatars of the room stand for a horde of zombies: not those in Basique (zombieAvatarsOf). */
    public zombieAvatars(): { key: number; x: number; y: number }[] {
        return zombieAvatarsOf(this.users.values());
    }

    /** A player casts their fishing line at a point of the map. */
    public castFishingLine(user: Pick<User, "id">, x: number, y: number): void {
        this.fishing?.cast(user.id, x, y);
    }

    /** A player hooks the fish that bites their line, or brings their line back. */
    public reelFishingLine(user: Pick<User, "id">): void {
        this.fishing?.reel(user.id);
    }

    /** Who a player of the room is for a fishing contest; undefined once they left. */
    public fishingPlayer(userId: number): { key: string; name: string } | undefined {
        const user = this.users.get(userId);
        return user ? { key: user.uuid, name: user.name } : undefined;
    }

    /** A player starts a fishing contest in the room. */
    public startFishingContest(user: Pick<User, "id">, minutes: number): void {
        this.fishing?.startContest(user.id, minutes);
    }

    /** The fishing lines of the room, sent to a user who joins it. */
    public getFishing(): FishingMessage | undefined {
        return this.fishing?.snapshot();
    }

    /** The ice fishing shacks of the room, once made. */
    private keepIceShacks(iceShacks: IceShackManager): void {
        this.iceShacks = iceShacks;
    }

    /** The players of the room as the ice fishing shacks see them, by user id. */
    public iceShackPlayers(): Map<number, IceShackPlayer> {
        const players = new Map<number, IceShackPlayer>();
        for (const user of this.users.values()) {
            const { x, y } = user.getPosition();
            players.set(user.id, { id: user.id, key: user.uuid, name: user.name, x, y, floorZ: user.getFloorZ() });
        }
        return players;
    }

    /** A player puts up, enters, leaves or takes down an ice fishing shack. */
    public iceShackAction(user: Pick<User, "id">, action: IceShackAction, shackId: number): void {
        this.iceShacks?.act(user.id, action, shackId);
    }

    /** The ice fishing shacks of the room, sent to a user who joins it. */
    public getIceShacks(): IceShacksMessage | undefined {
        return this.iceShacks?.snapshot();
    }

    /** The animals of the water of the relief, sent to a user who joins the room. */
    public getAquaticLife(): AquaticLifeMessage | undefined {
        return this.aquaticLife?.snapshot();
    }

    /** The states of the objects of the map that differ from their default, sent to a user who joins the room. */
    public getEntityStates(): EntityStateMessage[] {
        return this.entityStateManager?.getAll() ?? [];
    }

    /**
     * Gets all area property variables for the room.
     * Used when a user joins the room to send the initial state.
     */
    public getAreaPropertyVariables(): AreaPropertyVariable[] {
        return this.areaPropertyVariablesManager.getAllVariables();
    }

    /**
     * Gets a specific area property variable.
     */
    public getAreaPropertyVariable(areaId: string, propertyId: string, key: string): string | undefined {
        return this.areaPropertyVariablesManager.getVariable(areaId, propertyId, key);
    }

    /**
     * Returns true if the given position is inside the area (rectangle).
     */
    private static isPositionInArea(position: { x: number; y: number }, area: AreaData): boolean {
        return (
            position.x >= area.x &&
            position.x <= area.x + area.width &&
            position.y >= area.y &&
            position.y <= area.y + area.height
        );
    }

    /**
     * Returns areas from the WAM that contain the given position and have a property
     * whose type is in the given list. Used by AreaPropertyEventManager.
     */
    public getAreasWithPropertyTypesContainingPosition(
        position: PointInterface,
        propertyTypes: string[],
    ): Promise<Array<{ areaId: string; propertyId: string; propertyType: string }>> {
        const wam = this.getWam();
        if (!wam) {
            return Promise.resolve([]);
        }

        const propertyTypesSet = new Set(propertyTypes);
        const result: Array<{ areaId: string; propertyId: string; propertyType: string }> = [];

        for (const area of wam.areas) {
            if (!GameRoom.isPositionInArea(position, area)) {
                continue;
            }

            for (const property of area.properties) {
                const propertyType = property.type;
                const propertyId = property.id;
                if (propertyType && propertyTypesSet.has(propertyType)) {
                    result.push({ areaId: area.id, propertyId, propertyType });
                    break;
                }
            }
        }

        return Promise.resolve(result);
    }

    /**
     * Returns true if at least one user in the room is inside the area, false otherwise.
     * Stops as soon as one user is found. Used by AreaPropertyEventManager.
     */
    public hasUsersInArea(area: AreaData): boolean {
        for (const user of this.users.values()) {
            if (isAtAreaLevel(area, user.getFloorZ()) && GameRoom.isPositionInArea(user.getPosition(), area)) {
                return true;
            }
        }
        return false;
    }

    public addZoneListener(call: RoomSocket, x: number, y: number): Set<Movable> {
        return this.positionNotifier.addZoneListener(call, x, y);
    }

    public removeZoneListener(call: RoomSocket, x: number, y: number): void {
        return this.positionNotifier.removeZoneListener(call, x, y);
    }

    public adminJoin(admin: Admin): void {
        this.admins.add(admin);

        // Let's send all connected users
        for (const user of this.users.values()) {
            admin.sendUserJoin(user.uuid, user.name, user.IPAddress);
        }
    }

    public adminLeave(admin: Admin): void {
        this.admins.delete(admin);
    }

    public async incrementVersion(): Promise<number> {
        // Let's check if the mapUrl has changed
        const mapDetails = await GameRoom.getMapDetails(this._roomUrl);
        const mapUrl = await mapFetcher.getMapUrl(
            mapDetails.mapUrl,
            mapDetails.wamUrl,
            INTERNAL_MAP_STORAGE_URL,
            PUBLIC_MAP_STORAGE_PREFIX,
        );
        if (this._mapUrl !== mapUrl) {
            this._mapUrl = mapUrl;
            this.mapPromise = undefined;
            // Reset the variable manager
            this.variableManagerPromise = undefined;
        }

        this.versionNumber++;
        return this.versionNumber;
    }

    public emitEmoteEvent(user: User, emoteEventMessage: EmoteEventMessage) {
        this.positionNotifier.emitEmoteEvent(user, emoteEventMessage);
    }

    public emitDuckRushEvent(user: User, duckRushEventMessage: DuckRushEventMessage) {
        this.positionNotifier.emitDuckRushEvent(user, duckRushEventMessage);
    }

    public emitLockGroupEvent(group: Group) {
        this.positionNotifier.emitLockGroupEvent(group);
        // Locking a bubble makes the conversation private: its listeners stop hearing it.
        this.bubbleListeners?.updateAround(group);
    }

    /** A user hearing a bubble from its edge stops listening to it when they join a bubble, that one or another. */
    private readonly joinGroupCallback: ConnectCallback = (user, group) => {
        this.bubbleListeners?.forget(user, { notify: true });
        this.connectCallback(user, group);
    };

    public addRoomListener(socket: RoomSocket) {
        this.roomListeners.add(socket);
    }

    public removeRoomListener(socket: RoomSocket) {
        this.roomListeners.delete(socket);
    }

    public addVariableListener(socket: VariableSocket) {
        let listenersSet = this.variableListeners.get(socket.request.name);
        if (!listenersSet) {
            listenersSet = new Set<VariableSocket>();
            this.variableListeners.set(socket.request.name, listenersSet);
        }
        listenersSet.add(socket);
    }

    public removeVariableListener(socket: VariableSocket) {
        const listenersSet = this.variableListeners.get(socket.request.name);
        if (listenersSet) {
            listenersSet.delete(socket);
            if (listenersSet.size === 0) {
                this.variableListeners.delete(socket.request.name);
            }
        }
    }

    public addEventListener(socket: EventSocket) {
        let listenersSet = this.eventListeners.get(socket.request.name);
        if (!listenersSet) {
            listenersSet = new Set<EventSocket>();
            this.eventListeners.set(socket.request.name, listenersSet);
        }
        listenersSet.add(socket);
    }

    public removeEventListener(socket: EventSocket) {
        const listenersSet = this.eventListeners.get(socket.request.name);
        if (listenersSet) {
            listenersSet.delete(socket);
            if (listenersSet.size === 0) {
                this.eventListeners.delete(socket.request.name);
            }
        }
    }

    /**
     * Connects to the admin server to fetch map details.
     * If there is no admin server, the map details are generated by analysing the map URL (that must be in the form: /_/instance/map_url)
     */
    private static async getMapDetails(roomUrl: string): Promise<MapDetailsData> {
        if (!ADMIN_API_URL) {
            const roomUrlObj = new URL(roomUrl);

            let mapUrl = undefined;
            let wamUrl = undefined;
            let canEdit = false;
            const match = /\/~\/(.+)/.exec(roomUrlObj.pathname);
            if (match && PUBLIC_MAP_STORAGE_URL) {
                if (path.extname(roomUrlObj.pathname) === ".tmj") {
                    mapUrl = `${PUBLIC_MAP_STORAGE_URL}/${match[1]}`;
                } else {
                    wamUrl = `${PUBLIC_MAP_STORAGE_URL}/${match[1]}`;
                }
                canEdit = true;
            } else {
                const match = /\/_\/[^/]+\/(.+)/.exec(roomUrlObj.pathname);
                if (!match) {
                    console.error("Unexpected room URL", roomUrl);
                    Sentry.captureException(`Unexpected room URL ${roomUrl}`);
                    throw new Error('Unexpected room URL "' + roomUrl + '"');
                }

                mapUrl = roomUrlObj.protocol + "//" + match[1];
            }
            return {
                mapUrl,
                wamUrl,
                editable: canEdit,
                authenticationMandatory: null,
                group: null,
                showPoweredBy: true,
                enableChat: ENABLE_CHAT,
                enableChatUpload: ENABLE_CHAT_UPLOAD,
            };
        }

        const result = isMapDetailsData.safeParse(await adminApi.fetchMapDetails(roomUrl));

        if (result.success) {
            return result.data;
        }

        console.error(result.error.issues);
        console.error("Unexpected room redirect or error received while querying map details", result);
        Sentry.captureException(result.error.issues);
        Sentry.captureException(
            `Unexpected room redirect or error received while querying map details ${JSON.stringify(result)}`,
        );
        throw new Error("Unexpected room redirect received or error while querying map details");
    }

    private mapPromise: Promise<ITiledMap> | undefined;

    /**
     * Returns a promise to the map file.
     * @throws LocalUrlError if the map we are trying to load is hosted on a local network
     * @throws Error
     */
    private getMap(canLoadLocalUrl = false): Promise<ITiledMap> {
        if (!this.mapPromise) {
            this.mapPromise = mapFetcher.fetchMap(
                this._mapUrl,
                this._wamUrl,
                canLoadLocalUrl,
                STORE_VARIABLES_FOR_LOCAL_MAPS,
                INTERNAL_MAP_STORAGE_URL,
                PUBLIC_MAP_STORAGE_PREFIX,
            );
        }

        return this.mapPromise;
    }

    /**
     * Returns a promise to the WAM file.
     * @throws LocalUrlError if the map we are trying to load is hosted on a local network
     * @throws Error
     */
    public getWam(): WAMFileFormat | undefined {
        if (!this.wamManager) {
            return undefined;
        }
        return this.wamManager.getWam();
    }

    public getWamManager(): WamManager | undefined {
        return this.wamManager;
    }

    private variableManagerPromise: Promise<VariablesManager> | undefined;
    private variableManagerLastLoad: Date | undefined;

    private getVariableManager(): Promise<VariablesManager> {
        if (!this.variableManagerPromise) {
            this.variableManagerLastLoad = new Date();
            this.variableManagerPromise = this.getMap()
                .then(async (map) => {
                    const variablesManager = await VariablesManager.create(this._roomUrl, map);
                    return variablesManager.init();
                })
                .catch(async (e) => {
                    if (e instanceof LocalUrlError) {
                        // If we are trying to load a local URL, we are probably in test mode.
                        // In this case, let's bypass the server-side checks completely.

                        // Note: we run this message inside a setTimeout so that the room listeners can have time to connect.
                        setTimeout(() => {
                            for (const roomListener of this.roomListeners) {
                                emitErrorOnRoomSocket(
                                    roomListener,
                                    "You are loading a local map. If you use the scripting API in this map, please be aware that server-side checks and variable persistence is disabled.",
                                );
                            }
                        }, 1000);

                        const variablesManager = await VariablesManager.create(this._roomUrl, null);
                        return variablesManager.init();
                    } else {
                        // An error occurred while loading the map
                        // Right now, let's bypass the error. In the future, we should make sure the user is aware of that
                        // and that he/she will act on it to fix the problem.

                        // Note: we run this message inside a setTimeout so that the room listeners can have time to connect.
                        setTimeout(() => {
                            for (const roomListener of this.roomListeners) {
                                emitErrorOnRoomSocket(
                                    roomListener,
                                    "Your map does not seem accessible from the WorkAdventure servers. Is it behind a firewall or a proxy? Your map should be accessible from the WorkAdventure servers. If you use the scripting API in this map, please be aware that server-side checks and variable persistence is disabled.",
                                );
                            }
                        }, 1000);

                        const variablesManager = await VariablesManager.create(this._roomUrl, null);
                        return variablesManager.init();
                    }
                });
        }
        return this.variableManagerPromise;
    }

    public async getVariablesForTags(tags: string[] | undefined): Promise<Map<string, string>> {
        const variablesManager = await this.getVariableManager();
        return variablesManager.getVariablesForTags(tags);
    }

    public getGroupById(id: number): Group | undefined {
        return this.groups.get(id);
    }

    private jitsiModeratorTagFinderPromise: Promise<ModeratorTagFinder> | undefined;

    /**
     * Returns the moderator tag associated with jitsiRoom
     */
    public async getModeratorTagForJitsiRoom(jitsiRoom: string): Promise<string | undefined> {
        if (this.jitsiModeratorTagFinderPromise === undefined) {
            this.jitsiModeratorTagFinderPromise = this.getMap()
                .then((map) => {
                    const wam = this.getWam();
                    return new ModeratorTagFinder(
                        map,
                        (properties: ITiledMapProperty[]): { mainValue: string; tagValue: string } | undefined => {
                            // We need to detect the "jitsiRoom" and "jitsiRoomAdminTag" properties AND to slugify the "jitsiRoom" in the same way
                            // as we do on the front.
                            let mainValue: string | undefined = undefined;
                            let tagValue: string | undefined = undefined;
                            for (const property of properties ?? []) {
                                if (property.name === "jitsiRoom" && typeof property.value === "string") {
                                    mainValue = property.value;
                                } else if (
                                    property.name === "jitsiRoomAdminTag" &&
                                    typeof property.value === "string"
                                ) {
                                    tagValue = property.value;
                                }
                            }
                            if (mainValue !== undefined && tagValue !== undefined) {
                                // Compute allprops (needed for utility function)
                                const allProps = new Map<string, string | number | boolean | Json>();
                                for (const property of properties ?? []) {
                                    if (property.value !== undefined) {
                                        allProps.set(property.name, property.value);
                                    }
                                }
                                return {
                                    mainValue: Jitsi.slugifyJitsiRoomName(
                                        mainValue,
                                        this._roomUrl,
                                        allProps.has(GameMapProperties.JITSI_NO_PREFIX),
                                    ),
                                    tagValue,
                                };
                            }
                            return undefined;
                        },
                        this._roomUrl,
                        wam,
                    );
                })
                .catch((e) => {
                    if (e instanceof LocalUrlError) {
                        // If we are trying to load a local URL, we are probably in test mode.
                        // In this case, let's bypass the server-side checks completely.

                        for (const roomListener of this.roomListeners) {
                            emitErrorOnRoomSocket(
                                roomListener,
                                "You are loading a local map. The 'jitsiRoomAdminTag' property cannot be read from local maps.",
                            );
                        }
                    } else {
                        // An error occurred while loading the map
                        // Right now, let's bypass the error. In the future, we should make sure the user is aware of that
                        // and that he/she will act on it to fix the problem.

                        for (const roomListener of this.roomListeners) {
                            emitErrorOnRoomSocket(
                                roomListener,
                                "Your map does not seem accessible from the WorkAdventure servers. Is it behind a firewall or a proxy? Your map should be accessible from the WorkAdventure servers. The 'jitsiRoomAdminTag' property cannot be read from local maps.",
                            );
                        }
                    }
                    throw new MapLoadingError(
                        e instanceof Error ? e.message : typeof e === "string" ? e : "unknown_error",
                    );
                });
        }

        try {
            const jitsiModeratorTagFinder = await this.jitsiModeratorTagFinderPromise;
            return jitsiModeratorTagFinder.getModeratorTag(jitsiRoom);
        } catch (e) {
            console.warn("Could not access map file.", e);
            if (e instanceof MapLoadingError) {
                return undefined;
            }
            throw e;
        }
    }

    /**
     * Returns the moderator tag of the meeting room whose space is `spaceName` (the space name without the world prefix).
     * The WAM is kept up to date by the map editor commands, so there is nothing to cache or invalidate.
     */
    public getModeratorTagForLivekitRoom(spaceName: string): string | undefined {
        return findLivekitRoomAdminTag(this.getWam(), this._roomUrl, spaceName);
    }

    private bbbModeratorTagFinderPromise: Promise<ModeratorTagFinder> | undefined;

    /**
     * Returns the moderator tag associated with bbbMeeting
     */
    public async getModeratorTagForBbbMeeting(bbbRoom: string): Promise<string | undefined> {
        if (this.bbbModeratorTagFinderPromise === undefined) {
            this.bbbModeratorTagFinderPromise = this.getMap()
                .then((map) => {
                    return new ModeratorTagFinder(
                        map,
                        (properties: ITiledMapProperty[]): { mainValue: string; tagValue: string } | undefined => {
                            let mainValue: string | undefined = undefined;
                            let tagValue: string | undefined = undefined;
                            for (const property of properties ?? []) {
                                if (property.name === "bbbMeeting" && typeof property.value === "string") {
                                    mainValue = property.value;
                                } else if (
                                    property.name === "bbbMeetingAdminTag" &&
                                    typeof property.value === "string"
                                ) {
                                    tagValue = property.value;
                                }
                            }
                            if (mainValue !== undefined && tagValue !== undefined) {
                                return {
                                    mainValue,
                                    tagValue,
                                };
                            }
                            return undefined;
                        },
                    );
                })
                .catch((e) => {
                    if (e instanceof LocalUrlError) {
                        // If we are trying to load a local URL, we are probably in test mode.
                        // In this case, let's bypass the server-side checks completely.

                        for (const roomListener of this.roomListeners) {
                            emitErrorOnRoomSocket(
                                roomListener,
                                "You are loading a local map. The 'bbbMeetingAdminTag' property cannot be read from local maps.",
                            );
                        }
                    } else {
                        // An error occurred while loading the map
                        // Right now, let's bypass the error. In the future, we should make sure the user is aware of that
                        // and that he/she will act on it to fix the problem.

                        for (const roomListener of this.roomListeners) {
                            emitErrorOnRoomSocket(
                                roomListener,
                                "Your map does not seem accessible from the WorkAdventure servers. Is it behind a firewall or a proxy? Your map should be accessible from the WorkAdventure servers. The 'bbbMeetingAdminTag' property cannot be read from local maps.",
                            );
                        }
                    }
                    throw new MapLoadingError(
                        e instanceof Error ? e.message : typeof e === "string" ? e : "unknown_error",
                    );
                });
        }

        try {
            const bbbModeratorTagFinder = await this.bbbModeratorTagFinderPromise;
            return bbbModeratorTagFinder.getModeratorTag(bbbRoom);
        } catch (e) {
            console.warn("Could not access map file.", e);
            if (e instanceof MapLoadingError) {
                return undefined;
            }
            throw e;
        }
    }

    public getJitsiSettings(): MapJitsiData | undefined {
        const jitsi = this.thirdParty?.jitsi;

        if (jitsi) {
            return jitsi;
        }
        if (JITSI_URL) {
            return {
                url: JITSI_URL,
                iss: JITSI_ISS,
                secret: SECRET_JITSI_KEY,
            };
        }
        return undefined;
    }

    public getBbbSettings(): MapBbbData | undefined {
        const bbb = this.thirdParty?.bbb;
        if (bbb) {
            return bbb;
        }
        if (BBB_URL && BBB_SECRET) {
            return {
                url: BBB_URL,
                secret: BBB_SECRET,
            };
        }
        return undefined;
    }

    /**
     * Returns the list of users in this room that share the same UUID
     */
    public getBrothers(user: User): Array<User> {
        const family = this.usersByUuid.get(user.uuid);
        if (family === undefined) {
            return [];
        }
        return [...family].filter((theUser) => theUser !== user);
    }

    public sendSubMessageToRoom(subMessage: SubToPusherRoomMessage) {
        // Dispatch the message on the room listeners
        for (const socket of this.roomListeners) {
            socket.write({
                payload: [subMessage],
            });
        }
    }

    private async applyMapStorageCommandToLocalState(editMapCommandMessage: EditMapCommandMessage): Promise<void> {
        const editMapMessage = editMapCommandMessage.editMapMessage?.message;
        if (!editMapMessage) {
            return;
        }
        if (!this.wamManager) {
            throw new Error("WAM manager is undefined while applying a map storage command.");
        }

        await this.wamManager.applyCommand(editMapCommandMessage);
        // The relief or the sources and sinks may have changed.
        this.ground?.mapChanged();
        // After the water: the life reads its grid, and its own setting.
        this.aquaticLife?.mapChanged();

        if (GameRoom.commandInvalidatesJitsiModeratorTagFinder(editMapMessage.$case)) {
            this.jitsiModeratorTagFinderPromise = undefined;
        }
    }

    private static commandInvalidatesJitsiModeratorTagFinder(
        editMapMessageCase: NonNullable<NonNullable<EditMapCommandMessage["editMapMessage"]>["message"]>["$case"],
    ): boolean {
        return (
            editMapMessageCase === "modifyAreaMessage" ||
            editMapMessageCase === "createAreaMessage" ||
            editMapMessageCase === "deleteAreaMessage" ||
            editMapMessageCase === "modifyEntityMessage" ||
            editMapMessageCase === "createEntityMessage" ||
            editMapMessageCase === "deleteEntityMessage" ||
            editMapMessageCase === "deleteCustomEntityMessage" ||
            editMapMessageCase === "modifiyWAMMetadataMessage"
        );
    }

    private mapStorageLock: Promise<void> = Promise.resolve();

    forwardEditMapCommandMessage(user: User, message: EditMapCommandMessage) {
        // We chain the map storage operations to avoid race conditions. Each operation will wait for the previous one to complete.
        // We also set a timeout of 20 seconds to avoid blocking the room forever in case of map storage issues.
        this.mapStorageLock = this.mapStorageLock.then(() => {
            const timeoutSignal = AbortSignal.timeout(20000);
            return raceAbort(
                new Promise<void>((resolve, reject) => {
                    if (!this._wamUrl) {
                        const error = new Error("WAM file url is undefined. Cannot edit map without WAM file.");
                        emitError(user.socket, error.message);
                        reject(error);
                        return;
                    }

                    const call = getMapStorageClient().handleEditMapCommandWithKeyMessage(
                        {
                            mapKey: this._wamUrl,
                            editMapCommandMessage: message,
                            connectedUserTags: user.tags,
                            userCanEdit: user.canEdit,
                            userUUID: user.uuid,
                        },
                        new Metadata(),
                        { deadline: Date.now() + 20000 },
                        (err: unknown, editMapCommandMessage: EditMapCommandMessage) => {
                            timeoutSignal.removeEventListener("abort", onTimeout);
                            if (timeoutSignal.aborted) {
                                resolve();
                                return;
                            }
                            if (err) {
                                reject(asError(err));
                                return;
                            }
                            if (editMapCommandMessage.editMapMessage?.message?.$case === "errorCommandMessage") {
                                // Return the error message to the sender and don't dispatch it to the room
                                user.write({
                                    $case: "batchMessage",
                                    batchMessage: {
                                        event: "",
                                        payload: [
                                            {
                                                message: {
                                                    $case: "editMapCommandMessage",
                                                    editMapCommandMessage,
                                                },
                                            },
                                        ],
                                    },
                                });
                                resolve();
                                return;
                            }

                            this.applyMapStorageCommandToLocalState(editMapCommandMessage)
                                .then(() => {
                                    this.dispatchRoomMessage({
                                        message: {
                                            $case: "editMapCommandMessage",
                                            editMapCommandMessage,
                                        },
                                    });
                                    resolve();
                                })
                                .catch((localError: unknown) => {
                                    reject(asError(localError));
                                });
                        },
                    );

                    const onTimeout = () => {
                        call?.cancel();
                    };
                    timeoutSignal.addEventListener("abort", onTimeout, { once: true });
                }),
                timeoutSignal,
            ).catch((err) => {
                const error = asError(err);
                Sentry.captureException(error);
                try {
                    emitError(user.socket, error.message);
                } catch (err2) {
                    Sentry.captureException(err2);
                    console.error("Could not emit error on user socket", err2);
                }
            });
        });
    }

    public sendPrivateMessage(sender: User, data: unknown): void {
        if (this.getUserById(sender.id) !== sender)
            throw new PrivateMessageRefusedError("Private messages require a connected sender");
        this.privateMessages.send(sender, data);
    }

    private recordKaraokeScore(
        reference: Pick<KaraokeReference, "recordingKey" | "title" | "artist">,
        singer: User,
        score: KaraokeScoreReport,
    ): void {
        this.karaokeLeaderboard
            ?.record(reference, {
                singerUuid: singer.uuid,
                name: singer.name.slice(0, 200),
                score: score.score,
                accuracy: score.accuracy,
                at: Date.now(),
            })
            .then((board) => {
                if (board) {
                    this.sendSubMessageToRoom({
                        message: {
                            $case: "receivedEventMessage",
                            receivedEventMessage: karaokeLeaderboardEvent(board),
                        },
                    });
                }
            })
            .catch((error) => console.error("Could not save a karaoke ranking", error));
    }

    public getKaraokeStage(hostUuid: string): KaraokeStageState | undefined {
        const stage = this.karaokeStages.get(hostUuid);
        return stage?.singerUuid && this.getUsersByUuid(stage.singerUuid).size === 0 ? undefined : stage;
    }

    public dispatchEvent(name: string, data: unknown, senderId: number | "RoomApi", targetUserIds: number[]): void {
        if (name === KARAOKE_LEADERBOARD_EVENT) return;
        if (name === KARAOKE_LEADERBOARD_REQUEST_EVENT) {
            const parsed = KaraokeLeaderboardRequestSchema.safeParse(data);
            const sender = senderId === "RoomApi" ? undefined : this.getUserById(senderId);
            if (!parsed.success || !sender) return;
            this.karaokeLeaderboard
                ?.get(parsed.data.recordingKey)
                .then((board) => {
                    if (board) {
                        sender.emitInBatch({
                            message: {
                                $case: "receivedEventMessage",
                                receivedEventMessage: karaokeLeaderboardEvent(board),
                            },
                        });
                    }
                })
                .catch((error) => console.error("Could not read a karaoke ranking", error));
            return;
        }
        if (name === KARAOKE_SCORE_EVENT) {
            const parsed = KaraokeScoreReportSchema.safeParse(data);
            const sender = senderId === "RoomApi" ? undefined : this.getUserById(senderId);
            if (!parsed.success || !sender || sender.uuid !== parsed.data.singerUuid) return;
            const score = parsed.data;
            const stage = this.getKaraokeStage(score.hostUuid);
            if (
                !stage?.enabled ||
                stage.singerUuid !== sender.uuid ||
                stage.turnId !== score.turnId ||
                stage.reference?.id !== score.referenceId
            )
                return;
            const jams = parseListeningZoneJams(
                this.getAreaPropertyVariable(stage.areaId, stage.propertyId, LISTENING_ZONE_JAM_VARIABLE),
            );
            if (!jams.some((jam) => jam.hostUuid === stage.hostUuid)) return;
            if (score.finished && stage.reference && score.coverage >= KARAOKE_LEADERBOARD_MIN_COVERAGE) {
                this.recordKaraokeScore(stage.reference, sender, score);
            }
            const now = Date.now();
            if (now - (this.karaokeScoreTimes.get(stage.hostUuid) ?? -Infinity) < 200) return;
            this.karaokeScoreTimes.set(stage.hostUuid, now);
        }
        if (name === KARAOKE_STAGE_STATE_EVENT) {
            const parsed = KaraokeStageStateSchema.safeParse(data);
            const sender = senderId === "RoomApi" ? undefined : this.getUserById(senderId);
            if (!parsed.success || !sender || sender.uuid !== parsed.data.hostUuid) return;
            const stage = parsed.data;
            const jams = parseListeningZoneJams(
                this.getAreaPropertyVariable(stage.areaId, stage.propertyId, LISTENING_ZONE_JAM_VARIABLE),
            );
            if (!jams.some((jam) => jam.hostUuid === sender.uuid)) return;
            if (stage.singerUuid && this.getUsersByUuid(stage.singerUuid).size === 0) return;
            this.karaokeStages.set(sender.uuid, stage);
        }
        if (name === privateMessageEventName)
            throw new PrivateMessageRefusedError("Private messages require a dedicated query");
        if (targetUserIds.length === 0) {
            // Dispatch to all users
            this.sendSubMessageToRoom({
                message: {
                    $case: "receivedEventMessage",
                    receivedEventMessage: {
                        name,
                        data,
                        senderId: senderId === "RoomApi" ? undefined : senderId,
                    },
                },
            });

            // Dispatch to RoomApi listeners
            const listeners = this.eventListeners.get(name);
            for (const eventListener of listeners ?? []) {
                eventListener.write({
                    senderId: senderId === "RoomApi" ? undefined : senderId,
                    data,
                });
            }
        } else {
            for (const targetUserId of targetUserIds) {
                const targetUser = this.getUserById(targetUserId);
                if (targetUser) {
                    targetUser.emitInBatch({
                        message: {
                            $case: "receivedEventMessage",
                            receivedEventMessage: {
                                name,
                                data,
                                senderId: senderId === "RoomApi" ? undefined : senderId,
                            },
                        },
                    });
                }
            }
        }
    }

    // Antispam: log a meeting invitation request
    public logMeetingInvitationRequest(senderUserUuid: string, receiverUserUuid: string): void {
        const log = this.recentMeetingInvitations(senderUserUuid);
        this.meetingInvitationRequestLogBySender.set(senderUserUuid, [...log, { at: new Date(), receiverUserUuid }]);
    }

    // Antispam: clear the meeting invitation request log for a sender (e.g. when an invite is accepted)
    public clearMeetingInvitationRequestLog(senderUserUuid: string): void {
        this.meetingInvitationRequestLogBySender.delete(senderUserUuid);
    }

    // Antispam: check if the number of meeting invitation requests per sender is too high
    public isMeetingInvitationRequestTooHigh(senderUserUuid: string, receiverUserUuid: string): boolean {
        const log = this.recentMeetingInvitations(senderUserUuid);
        return (
            log.length > MEETING_INVITATION_MAX_REQUESTS ||
            log.filter((request) => request.receiverUserUuid === receiverUserUuid).length >
                MEETING_INVITATION_MAX_REQUESTS_PER_USER
        );
    }

    private recentMeetingInvitations(senderUserUuid: string): { at: Date; receiverUserUuid: string }[] {
        const now = Date.now();
        const since = now - MEETING_INVITATION_REQUEST_WINDOW_MS;
        if (now >= this.nextInvitationCleanupAt) {
            // Keep reconnecting users' anti-spam history until expiry, then forget absent senders too.
            for (const [sender, requests] of this.meetingInvitationRequestLogBySender) {
                if ((requests[requests.length - 1]?.at.getTime() ?? 0) <= since) {
                    this.meetingInvitationRequestLogBySender.delete(sender);
                }
            }
            this.nextInvitationCleanupAt = now + 60_000;
        }
        const recent = (this.meetingInvitationRequestLogBySender.get(senderUserUuid) ?? []).filter(
            (request) => request.at.getTime() > since,
        );
        if (recent.length === 0) {
            this.meetingInvitationRequestLogBySender.delete(senderUserUuid);
        } else {
            this.meetingInvitationRequestLogBySender.set(senderUserUuid, recent);
        }
        return recent;
    }

    get mapUrl(): string {
        return this._mapUrl;
    }

    get wamUrl(): string | undefined {
        return this._wamUrl;
    }

    get roomUrl(): string {
        return this._roomUrl;
    }

    public destroy(): void {
        this._destroyRoomStream.next();
        this.wamManager?.destroy();
        this._userMoveStream.complete();
        this._userLeaveStream.complete();
        this._destroyRoomStream.complete();
    }
}

function karaokeLeaderboardEvent(board: KaraokeSongLeaderboard): { name: string; data: unknown; senderId: undefined } {
    return { name: KARAOKE_LEADERBOARD_EVENT, data: board, senderId: undefined };
}

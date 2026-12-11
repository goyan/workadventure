<script lang="ts">
    import { fly } from "svelte/transition";
    import { onDestroy, onMount } from "svelte";
    import { get } from "svelte/store";
    import { requestVisitCardsStore } from "../Stores/GameStore";
    import { helpNotificationSettingsVisibleStore, helpWebRtcSettingsVisibleStore } from "../Stores/HelpSettingsStore";
    import { helpSettingsPopupBlockedStore } from "../Stores/HelpSettingsPopupBlockedStore";
    import { menuVisiblilityStore, warningBannerStore } from "../Stores/MenuStore";
    import { textMessageStore } from "../Stores/TypeMessageStore/TextMessageStore";
    import { modalVisibilityStore, roomListVisibilityStore, showLimitRoomModalStore } from "../Stores/ModalStore";
    import { actionsMenuStore } from "../Stores/ActionsMenuStore";
    import { wokaMenuStore } from "../Stores/WokaMenuStore";
    import { characterPickerStore } from "../Stores/CharacterPickerStore";
    import { showDesktopCapturerSourcePicker } from "../Stores/ScreenSharingStore";
    import { uiWebsitesStore } from "../Stores/UIWebsiteStore";
    import { coWebsites, windowSize } from "../Stores/CoWebsiteStore";
    import { proximityMeetingStore } from "../Stores/MyMediaStore";
    import { notificationPlayingStore } from "../Stores/NotificationStore";
    import { isActivatedStore as calendarIsActivatedStore, isCalendarVisibleStore } from "../Stores/CalendarStore";
    import { isActivatedStore as todoListIsActivatedStore, isTodoListVisibleStore } from "../Stores/TodoListStore";
    import { popupStore } from "../Stores/PopupStore";
    import {
        mapEditorAskToClaimPersonalAreaStore,
        mapEditorModeStore,
        mapEditorPlacementLevelStore,
        mapEditorSelectedToolStore,
        mapEditorVisibilityStore,
        mapExplorationObjectSelectedStore,
    } from "../Stores/MapEditorStore";
    import { warningMessageStore } from "../Stores/ErrorStore";
    import { highlightedEmbedScreen } from "../Stores/HighlightedEmbedScreenStore";
    import { highlightFullScreen } from "../Stores/ActionsCamStore";
    import { chatVisibilityStore } from "../Stores/ChatStore";
    import { chatSidebarWidthStore } from "../Chat/ChatSidebarWidthStore";
    import { EditorToolName } from "../Phaser/Game/MapEditor/MapEditorModeManager";
    import { streamableCollectionStore } from "../Stores/StreamableCollectionStore";
    import { heardVideoBoxesStore } from "../Stores/PeerStore";
    import { LISTENED_BUBBLE_VOLUME } from "../WebRtc/BubbleListeningManager";
    import { overheardLoudnessStore } from "../Stores/BubbleListeningStore";
    import { inputFormFocusStore } from "../Stores/UserInputStore";
    import { showRecordingList } from "../Stores/RecordingStore";
    import { toastStore } from "../Stores/ToastStoreSingleton";
    import { meetingInvitationRequestStore } from "../Stores/MeetingInvitationStore";
    import { gameManager } from "../Phaser/Game/GameManager";
    import { navChat } from "../Chat/Stores/ChatStore";
    import { selectedRoomStore } from "../Chat/Stores/SelectRoomStore";
    import { chatNotificationStore } from "../Stores/ProximityNotificationStore";
    import { analyticsClient } from "../Administration/AnalyticsClient";
    import type { WorkAdventureComponent } from "../../types/component";
    import { LL } from "../../i18n/i18n-svelte";
    import { sidePanelWidthStore } from "../Stores/SidePanelStore";
    import { jamAudioSession } from "../ListeningZone/GameJamAudioSession";
    import { allJamRoomsStore } from "../ListeningZone/ListeningZoneController";
    import { joinedJamStore } from "../ListeningZone/ListeningZoneStore";
    import { requestedMicrophoneDeviceIdStore, silentStore } from "../Stores/MediaStore";
    import { hideActionBarStoreBecauseOfChatBar } from "../Chat/ChatSidebarWidthStore";
    import { floorLevelsStore, floorLevelStackFoldedStore } from "../Stores/FloorLevelsStore";
    import { mapLayerPickLevelStore } from "../Stores/MapLayerStore";
    import { basicActiveStore } from "../Stores/BasicModeStore";
    import AvatarVideoBubbles from "./Video/AvatarVideoBubbles.svelte";
    import { mapEditorSideBarWidthStore } from "./MapEditor/MapEditorSideBarWidthStore";
    import { calendarRemindersStore, startCalendarReminders } from "./Calendar/CalendarReminder";
    import ActionBar from "./ActionBar/ActionBar.svelte";
    import ActionBarButton from "./ActionBar/ActionBarButton.svelte";
    import SilentBlock from "./ActionBar/SilentBlock.svelte";

    import HelpWebRtcSettingsPopup from "./HelpSettings/HelpWebRtcSettingsPopup.svelte";
    import HelpNotificationSettingsPopup from "./HelpSettings/HelpNotificationSettingPopup.svelte";
    import Menu from "./Menu/Menu.svelte";
    import VisitCard from "./VisitCard/VisitCard.svelte";
    import WarningBanner from "./WarningContainer/WarningBanner.svelte";
    import TextMessageContainer from "./TypeMessage/TextMessageContainer.svelte";
    import LimitRoomModal from "./Modal/LimitRoomModal.svelte";
    import ActionsMenu from "./ActionsMenu/ActionsMenu.svelte";
    import WokaMenu from "./ActionsMenu/WokaMenu.svelte";
    import AvatarRadialMenu from "./ActionsMenu/AvatarRadialMenu.svelte";
    import CharacterPicker from "./ActionsMenu/CharacterPicker.svelte";
    import Lazy from "./Lazy.svelte";
    import UiWebsiteContainer from "./UI/Website/UIWebsiteContainer.svelte";
    import Modal from "./Modal/Modal.svelte";
    import PrivateMessageNotification from "./PrivateMessage/PrivateMessageNotification.svelte";
    import KnockRequests from "./Knock/KnockRequests.svelte";
    import WaveCards from "./Wave/WaveCards.svelte";
    import JamLinkRequestCard from "./ListeningZone/JamLinkRequestCard.svelte";
    import NerfHearts from "./Nerf/NerfHearts.svelte";
    import FishingCards from "./Fishing/FishingCards.svelte";
    import WeaponHelp from "./HandTools/WeaponHelp.svelte";
    import CallStrip from "./Video/CallStrip/CallStrip.svelte";
    import FishingContestPanel from "./Fishing/FishingContestPanel.svelte";
    import WeatherForecastBanner from "./Weather/WeatherForecastBanner.svelte";
    import ClockLineChips from "./ClockLine/ClockLineChips.svelte";
    import VisualisationPanel from "./Visualisation/VisualisationPanel.svelte";
    import CoffeeCards from "./Coffee/CoffeeCards.svelte";
    import HelpPopUpBlocked from "./HelpSettings/HelpPopUpBlocked.svelte";
    import Notification from "./UI/Notification.svelte";
    import ObjectDetails from "./Modal/ObjectDetails.svelte";
    import MapList from "./Exploration/MapList.svelte";
    import WarningToast from "./WarningContainer/WarningToast.svelte";
    import ClaimPersonalAreaDialogBox from "./MapEditor/ClaimPersonalAreaDialogBox.svelte";
    import AudioPlayer from "./AudioManager/AudioPlayer.svelte";
    import MediaBox from "./Video/MediaBox.svelte";
    import PresentationLayout from "./EmbedScreens/Layouts/PresentationLayout.svelte";
    import ExternalComponents from "./ExternalModules/ExternalComponents.svelte";
    import PictureInPicture from "./Video/PictureInPicture.svelte";
    import AudioStreamWrapper from "./Video/PictureInPicture/AudioStreamWrapper.svelte";
    import RaisedHandsDock from "./Video/RaisedHandsDock.svelte";
    import WorldClock from "./ActionsMenu/WorldClock.svelte";
    import RainbowButton from "./ActionsMenu/RainbowButton.svelte";
    import FloorLevelStack from "./Floors/FloorLevelStack.svelte";
    import JamDrawer from "./ListeningZone/JamDrawer.svelte";
    import JamAudioPlayback from "./ListeningZone/JamAudioPlayback.svelte";
    import Karaoke from "./ListeningZone/Karaoke.svelte";
    import JamAudioResume from "./ListeningZone/JamAudioResume.svelte";
    import ExplorerMenu from "./ActionsMenu/ExplorerMenu.svelte";
    import RecordingsListModal from "./PopUp/Recording/RecordingsListModal.svelte";
    import Calendar from "./Calendar/Calendar.svelte";
    import CalendarReminders from "./Calendar/CalendarReminders.svelte";
    import CalendarTeamsPrompt from "./Calendar/CalendarTeamsPrompt.svelte";
    import TodoList from "./TodoList/TodoList.svelte";
    import ProximityNotificationContainer from "./ProximityNotification/ProximityNotificationContainer.svelte";
    import BubbleListeningHint from "./Video/BubbleListeningHint.svelte";
    import MeetingInvitationPopup from "./MeetingInvitation/MeetingInvitationPopup.svelte";
    import ChevronLeftIcon from "./Icons/ChevronLeftIcon.svelte";
    import { IconArrowsMinimize, IconMessageCircle2, IconUserPlus } from "@wa-icons";

    const loadDesktopCapturerSourcePicker = () =>
        import("./Video/DesktopCapturerSourcePicker.svelte") as Promise<{ default: WorkAdventureComponent }>;

    /** When false, the right-hand participant strip in highlight fullscreen is collapsed (toggle with the edge arrow). */
    let highlightParticipantCamerasListOpen = $state(true);
    /** The clock and the Jam drawer, on top of the side panel: its contents start below them. */
    let jamDockHeight = $state(0);
    const listeningSpaceName = jamAudioSession.listeningSpaceName;
    let jamSidePanel: HTMLDivElement | undefined = $state();
    let jamPanelAnchorTop = $state(0);

    /** In the map editor, the stack under the clock chooses the level worked on, as the picker of its panel does. */
    function chooseEditorLevel(level: number | undefined): void {
        mapLayerPickLevelStore.set(false);
        mapEditorPlacementLevelStore.set(level ?? "auto");
    }

    $effect(() => {
        const sidePanel = jamSidePanel;
        if (!sidePanel) {
            jamPanelAnchorTop = 0;
            return;
        }
        const updateAnchor = (): void => {
            const parent = sidePanel.offsetParent ?? sidePanel.parentElement;
            jamPanelAnchorTop = sidePanel.getBoundingClientRect().top - (parent?.getBoundingClientRect().top ?? 0);
        };
        updateAnchor();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(updateAnchor);
        observer.observe(sidePanel);
        if (sidePanel.parentElement) observer.observe(sidePanel.parentElement);
        return () => observer.disconnect();
    });

    const HIGHLIGHT_FULLSCREEN_PARTICIPANT_LIST_AUTO_HIDE_MS = 5000;
    const MAP_EDITOR_TOOLBAR_WIDTH = 64;
    const MAP_EDITOR_TOOLBAR_GAP = 16;
    const MAP_EDITOR_TOOLBAR_RESERVED_WIDTH = MAP_EDITOR_TOOLBAR_WIDTH + MAP_EDITOR_TOOLBAR_GAP;

    let participantListAutoHideTimer: ReturnType<typeof setTimeout> | undefined;
    let wasHighlightFullscreenActive = false;

    /** On entering highlight fullscreen, show the list then auto-hide after 5s (uses existing slide animation). */
    $effect(() => {
        const active = Boolean($highlightedEmbedScreen && $highlightFullScreen);
        if (active && !wasHighlightFullscreenActive) {
            chatVisibilityStore.set(false);
            highlightParticipantCamerasListOpen = true;
            if (participantListAutoHideTimer) {
                clearTimeout(participantListAutoHideTimer);
            }
            participantListAutoHideTimer = setTimeout(() => {
                highlightParticipantCamerasListOpen = false;
                participantListAutoHideTimer = undefined;
            }, HIGHLIGHT_FULLSCREEN_PARTICIPANT_LIST_AUTO_HIDE_MS);
        } else if (!active && wasHighlightFullscreenActive) {
            if (participantListAutoHideTimer) {
                clearTimeout(participantListAutoHideTimer);
                participantListAutoHideTimer = undefined;
            }
            highlightParticipantCamerasListOpen = true;
        }
        wasHighlightFullscreenActive = active;
    });

    const handleFocusInEvent = (event: FocusEvent) => {
        if (
            event.target instanceof HTMLInputElement ||
            event.target instanceof HTMLTextAreaElement ||
            event.target instanceof HTMLSelectElement ||
            (event.target instanceof HTMLDivElement &&
                (event.target.getAttribute("role") === "textbox" ||
                    event.target.getAttribute("contenteditable") === "true")) ||
            // A chat message and its action buttons: Enter or Space there must not reach the game shortcuts.
            (event.target instanceof Element && event.target.closest(".block-user-action") !== null)
        ) {
            inputFormFocusStore.set(true);
        }
    };

    const handleFocusOutEvent = (event: FocusEvent) => {
        if (
            event.target instanceof HTMLInputElement ||
            event.target instanceof HTMLTextAreaElement ||
            event.target instanceof HTMLSelectElement ||
            (event.target instanceof HTMLDivElement &&
                (event.target.getAttribute("role") === "textbox" ||
                    event.target.getAttribute("contenteditable") === "true")) ||
            // A chat message and its action buttons: Enter or Space there must not reach the game shortcuts.
            (event.target instanceof Element && event.target.closest(".block-user-action") !== null)
        ) {
            inputFormFocusStore.set(false);
        }
    };

    function getMapEditorRightReservedSpace({
        isMapEditorActive,
        isMapEditorPanelVisible,
        isMapEditorToolbarVisible,
        mapEditorPanelWidth,
    }: {
        isMapEditorActive: boolean;
        isMapEditorPanelVisible: boolean;
        isMapEditorToolbarVisible: boolean;
        mapEditorPanelWidth: number;
    }): number {
        if (!isMapEditorActive) {
            return 0;
        }

        return (
            (isMapEditorPanelVisible ? mapEditorPanelWidth : 0) +
            (isMapEditorToolbarVisible ? MAP_EDITOR_TOOLBAR_RESERVED_WIDTH : 0)
        );
    }

    let stopCalendarReminders: (() => void) | undefined;

    onMount(() => {
        document.addEventListener("focusin", handleFocusInEvent);
        document.addEventListener("focusout", handleFocusOutEvent);
        stopCalendarReminders = startCalendarReminders();
    });

    onDestroy(() => {
        document.removeEventListener("focusin", handleFocusInEvent);
        document.removeEventListener("focusout", handleFocusOutEvent);
        inputFormFocusStore.set(false);
        if (participantListAutoHideTimer) {
            clearTimeout(participantListAutoHideTimer);
        }
        stopCalendarReminders?.();
    });

    let marginLeft = $derived($chatVisibilityStore ? $chatSidebarWidthStore : 0);
    let mapEditorPanelVisible = $derived(
        $mapEditorVisibilityStore && $mapEditorSelectedToolStore !== EditorToolName.WAMSettingsEditor,
    );
    let mapEditorToolbarVisible = $derived($windowSize.width >= 768 || !$mapEditorVisibilityStore);
    let mapEditorReservedSpace = $derived(
        getMapEditorRightReservedSpace({
            isMapEditorActive: $mapEditorModeStore,
            isMapEditorPanelVisible: mapEditorPanelVisible,
            isMapEditorToolbarVisible: mapEditorToolbarVisible,
            mapEditorPanelWidth: $mapEditorSideBarWidthStore,
        }),
    );
    let marginRight = $derived(mapEditorReservedSpace + $sidePanelWidthStore);
    // A player's menu, a visit card or an invitation opens on the right, where the toast stack is.
    let sidePanelOpen = $derived(
        Boolean(
            $requestVisitCardsStore ||
            $wokaMenuStore ||
            $characterPickerStore ||
            $actionsMenuStore ||
            $meetingInvitationRequestStore,
        ),
    );

    function onHighlightFullscreenSendMessage() {
        if (get(chatVisibilityStore) && get(navChat).key === "chat") {
            chatVisibilityStore.set(false);
            return;
        }
        const gameScene = gameManager.getCurrentGameScene();
        const proximityChatRoom = gameScene.proximityChatRoomManager.resolveTargetRoom();
        if (!proximityChatRoom) {
            return;
        }
        selectedRoomStore.set(proximityChatRoom);
        navChat.switchToChat();
        chatVisibilityStore.set(true);
        proximityChatRoom.hasUnreadMessages.set(false);
        proximityChatRoom.unreadMessagesCount.set(0);
        chatNotificationStore.clearRoom(proximityChatRoom.id);
        proximityChatRoom.unreadNotificationCount.set(0);
        analyticsClient.trackAdminEvent("chat.opened");
    }

    function onHighlightFullscreenInviteUser() {
        if (get(chatVisibilityStore) && get(navChat).key === "users") {
            chatVisibilityStore.set(false);
            return;
        }
        const gameScene = gameManager.getCurrentGameScene();
        const proximityChatRoom = gameScene.proximityChatRoomManager.resolveTargetRoom();
        if (!proximityChatRoom) {
            return;
        }
        selectedRoomStore.set(proximityChatRoom);
        navChat.switchToUserList();
        chatVisibilityStore.set(true);
    }

    function exitHighlightFullscreen() {
        highlightFullScreen.set(false);
    }
</script>

<!-- Components ordered by z-index -->
<div
    id="main-layout"
    class="@container/main-layout absolute h-full w-full pointer-events-none z-10 {[...$coWebsites.values()].length ===
    0
        ? 'not-cowebsite'
        : ''}"
    style="padding-inline-start : {marginLeft}px; padding-inline-end: {marginRight}px; --side-panel-end: {mapEditorReservedSpace}px"
>
    {#if $modalVisibilityStore}
        <div class="bg-black/60 w-full h-full fixed start-0 end-0"></div>
    {/if}

    {#if $highlightedEmbedScreen && $highlightFullScreen}
        <div class="w-full h-full fixed start-0 end-0 z-[310]">
            <MediaBox videoBox={$highlightedEmbedScreen} fullScreen={true} />
        </div>
        <!-- Fullscreen participant cameras list: slide + single edge toggle (same arrow, same spot) -->
        <div class="absolute top-0 right-0 z-[320] h-full w-[250px] pointer-events-none" aria-hidden="false">
            <div
                id="highlightFullScreenParticipantCamerasList"
                class="absolute inset-y-0 right-0 flex w-[250px] flex-col bg-contrast/50 backdrop-blur shadow-lg transition-transform duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] will-change-transform"
                class:translate-x-full={!highlightParticipantCamerasListOpen}
                class:pointer-events-none={!highlightParticipantCamerasListOpen}
                class:pointer-events-auto={highlightParticipantCamerasListOpen}
                class:invisible={!highlightParticipantCamerasListOpen}
                class:visible={highlightParticipantCamerasListOpen}
            >
                <div class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 overflow-x-hidden">
                    {#each [...$streamableCollectionStore.values()] as videoBox (videoBox.uniqueId)}
                        {#if videoBox.uniqueId !== $highlightedEmbedScreen?.uniqueId}
                            <div class="h-[135px] w-full shrink-0">
                                <MediaBox {videoBox} fullScreen={false} inHighlightFullscreenParticipantList={true} />
                            </div>
                        {/if}
                    {/each}
                </div>
                <div
                    class="flex-shrink-0 border-t border-white/20 mt-1 pt-1 pb-2 px-1 flex flex-col gap-0.5"
                    data-testid="highlight-fullscreen-participant-list-actions"
                >
                    <ActionBarButton
                        context="menu"
                        label={$LL.actionbar.participantSendMessage()}
                        onclick={onHighlightFullscreenSendMessage}
                        dataTestId="highlight-fullscreen-send-message"
                    >
                        <IconMessageCircle2 font-size="20" />
                    </ActionBarButton>
                    <ActionBarButton
                        context="menu"
                        label={$LL.actionbar.participantInviteUser()}
                        onclick={onHighlightFullscreenInviteUser}
                        dataTestId="highlight-fullscreen-invite-user"
                    >
                        <IconUserPlus font-size="20" />
                    </ActionBarButton>
                    <ActionBarButton
                        context="menu"
                        label={$LL.actionbar.participantExitFullscreen()}
                        onclick={exitHighlightFullscreen}
                        dataTestId="highlight-fullscreen-exit"
                    >
                        <IconArrowsMinimize font-size="20" />
                    </ActionBarButton>
                </div>
            </div>

            <button
                type="button"
                id="highlightFullScreenParticipantCamerasListToggle"
                class="pointer-events-auto absolute right-0 top-1/2 z-[321] flex h-16 w-10 -translate-y-1/2 items-center justify-center rounded-l-lg border border-white/10 border-e-0 bg-contrast/50 shadow-md backdrop-blur transition-colors duration-200 hover:bg-white/10"
                aria-expanded={highlightParticipantCamerasListOpen}
                aria-controls="highlightFullScreenParticipantCamerasList"
                aria-label={highlightParticipantCamerasListOpen
                    ? $LL.actionbar.participantHideList()
                    : $LL.actionbar.participantShowList()}
                data-testid="toggle-highlight-participant-cameras-list"
                onclick={() => (highlightParticipantCamerasListOpen = !highlightParticipantCamerasListOpen)}
            >
                <span
                    class="inline-flex transition-transform duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]"
                    class:rotate-180={highlightParticipantCamerasListOpen}
                >
                    <ChevronLeftIcon height="h-7" width="w-7" strokeWidth="2" />
                </span>
            </button>
        </div>
    {/if}

    <!-- Rendered here rather than beside #main-layout: its notifications and toasts must show above these
         panels, and they cannot leave its stacking context (z-10). From md up, the panel sits in the room
         marginRight makes for it (sidePanelWidthStore), left of the map editor's (--side-panel-end). -->
    {#if $calendarIsActivatedStore && $isCalendarVisibleStore}
        <Calendar />
    {/if}
    {#if $todoListIsActivatedStore && $isTodoListVisibleStore}
        <TodoList />
    {/if}

    <AudioPlayer />

    <div class="flex min-h-full flex-col-reverse mobile:flex-col">
        <section id="main-layout-main" class="pb-0 flex-1 pointer-events-none h-full w-full relative">
            <!-- A silent-zone notice must not resize the action bar and move the clock and music dock. -->
            {#if $silentStore && !$hideActionBarStoreBecauseOfChatBar}
                <div
                    class="absolute top-0 inset-x-0 mx-auto w-fit max-w-[80%] z-[301]"
                    data-testid="silent-zone-banner"
                >
                    <SilentBlock />
                </div>
            {/if}
            <div class="fixed z-[1000] bottom-0 start-0 right-0 m-auto w-max mobile:w-[98vw] md:max-w-[80%]">
                <div class="popups flex items-end relative w-full justify-center mobile:mb-24 mb-4 h-[calc(100%-96px)]">
                    {#each $popupStore.slice().reverse() as popup, index (popup.uuid)}
                        {@const PopupComponent = popup.component}
                        <div class="popupwrapper popupwrapper-{index} w-full flex-1" in:fly={{ y: 150, duration: 550 }}>
                            <PopupComponent {...popup.props} onclose={() => popupStore.removePopup(popup.uuid)} />
                        </div>
                    {/each}
                </div>
            </div>

            <Lazy when={$showDesktopCapturerSourcePicker} component={loadDesktopCapturerSourcePicker} />
            {#if $modalVisibilityStore}
                <Modal />
            {/if}

            {#if $menuVisiblilityStore}
                <Menu />
            {/if}

            {#if $textMessageStore.length > 0}
                <TextMessageContainer />
            {/if}
            <ProximityNotificationContainer />
            <BubbleListeningHint />

            {#if $warningBannerStore}
                <WarningBanner />
            {/if}

            {#if $helpNotificationSettingsVisibleStore}
                <HelpNotificationSettingsPopup />
            {/if}

            {#if $helpWebRtcSettingsVisibleStore !== "hidden" && $proximityMeetingStore === true}
                <HelpWebRtcSettingsPopup />
            {/if}

            {#if $helpSettingsPopupBlockedStore}
                <HelpPopUpBlocked />
            {/if}

            {#if $showLimitRoomModalStore}
                <LimitRoomModal />
            {/if}

            <!-- The hearts of the local player while they carry a Nerf, top left under the chat buttons. -->
            <NerfHearts />

            <!-- The participants of the call out of the view of the map: who is there, talks, and has the mic or camera on. -->
            <CallStrip />

            <!-- What just happened at the end of a fishing line (a catch and its weight, a fish that got away). -->
            <FishingCards />

            <!-- How to fire the Nerf or the grenade launcher just taken, a few seconds. -->
            <WeaponHelp />

            <!-- Toast stack, below the action bar, with the meeting reminders and the host-side raised-hands dock
                 stacked under it so nothing covers anything else's buttons (the dock self-gates on
                 visibleRaisedHandSectionsStore). Opening the agenda settles the reminders: it lists the same meetings. -->
            <div class="absolute top-0 right-2 z-[999] flex flex-col gap-2 items-end">
                <PrivateMessageNotification />
                <KnockRequests />
                <WaveCards />
                <JamLinkRequestCard />
                <CoffeeCards />
                {#each [...$toastStore.entries()] as toastEntry (toastEntry[0])}
                    {@const toast = toastEntry[1]}
                    {@const ToastComponent = toast.component}
                    <ToastComponent {...toast.props} />
                {/each}
                <!-- Only with a reminder: an empty block would still push the dock down. -->
                {#if $calendarIsActivatedStore && !$isCalendarVisibleStore && $calendarRemindersStore.length > 0}
                    <CalendarReminders />
                {/if}
                <!-- Apart from the reminders: "Go there" also comes from the agenda, which hides them. -->
                <CalendarTeamsPrompt />
                <RaisedHandsDock />
            </div>
            <!-- The music of the Jam listened to plays here, whatever the panel shows: closing it must not mute it. -->
            <JamAudioPlayback listeningSpaceName={jamAudioSession.listeningSpaceName} />
            <Karaoke />
            <!-- What the user listened to or shared before a restart or a reload is picked up as its Jam comes back. -->
            <JamAudioResume
                session={jamAudioSession}
                rooms={allJamRoomsStore}
                micDeviceId={requestedMicrophoneDeviceIdStore}
            />
            <!-- One Jam dock survives side-panel transitions and stays outside their scrolling container. -->
            <div
                class="absolute right-2 z-[300] flex flex-col items-end gap-2 pointer-events-none"
                style:top={`${jamPanelAnchorTop}px`}
                bind:offsetHeight={jamDockHeight}
            >
                <!-- The clock, the floors, the weather chip and the chips of the disasters and of the visualisation:
                     on one line from md up, the clock rightmost and the others to its left (row-reverse keeps the
                     stacked order below md). Items start at the top so that the weather brief, unfolded under its
                     chip, pushes what is below without moving the clock. It wraps rather than leave the window: the
                     chips fold to their icons first, then take a row of their own (ClockLineChips). -->
                <div
                    class="flex flex-col items-end gap-2 @md/main-layout:flex-row-reverse @md/main-layout:flex-wrap @md/main-layout:items-start"
                    data-testid="clock-line"
                >
                    <div class="pointer-events-auto flex items-center gap-2"><RainbowButton /><WorldClock /></div>
                    <!-- The floors of the map, the one of the avatar marked; in the map editor, the level it works on.
                         Out of the editor it folds to its icon, as this person chose (kept in the browser). -->
                    <FloorLevelStack
                        stack={$floorLevelsStore}
                        onSelectFloor={$mapEditorModeStore ? chooseEditorLevel : undefined}
                        folded={$floorLevelStackFoldedStore}
                        onFold={$mapEditorModeStore ? undefined : (folded) => floorLevelStackFoldedStore.set(folded)}
                    />
                    <!-- The weather now, in one hour and in four hours (apps menu, "Weather"); none in Basique. -->
                    {#if !$basicActiveStore}
                        <WeatherForecastBanner />
                    {/if}
                    <!-- The disaster picker and what to draw over the map (apps menu, "Disaster", "Visualisation"):
                         a chip each, their controls in a popover under it. -->
                    {#if !$basicActiveStore}
                        <ClockLineChips />
                    {/if}
                </div>
                <!-- What plays in the zone the avatar stands in (its name, its sound): in the column, never over the clock. -->
                {#if $notificationPlayingStore}
                    <div class="pointer-events-auto flex flex-col items-end gap-2 [&_.notification-playing]:mr-0">
                        {#each [...$notificationPlayingStore.values()] as notification, index (`${index}-${notification.id}`)}
                            <Notification {notification} />
                        {/each}
                    </div>
                {/if}
                <!-- The fishing contest of the room: its ranking while it runs, then its podium. -->
                <FishingContestPanel
                    start={(minutes) => gameManager.getCurrentGameScene().fishingManager?.startContest(minutes)}
                    join={() => gameManager.getCurrentGameScene().fishingManager?.toggleEquipment()}
                />
                <!-- What is drawn over the map, read here (chosen in the Visualisation chip of the clock line): the
                     legend of the flows of the water, the weather board. -->
                {#if !$basicActiveStore}
                    <VisualisationPanel />
                {/if}
                <JamDrawer listening={$listeningSpaceName !== undefined || $joinedJamStore !== undefined} />
            </div>

            {#if $showRecordingList}
                <RecordingsListModal />
            {/if}

            {#if !$highlightFullScreen}
                <AvatarVideoBubbles />
                <PictureInPicture>
                    {#snippet children({ inPictureInPicture })}
                        <PresentationLayout {inPictureInPicture} />
                    {/snippet}
                </PictureInPicture>
            {/if}

            <!-- Because of a bug in PIP, new content cannot play sound (it does not inherit UserActivation) -->
            <!-- So we need to split the audio playing (played in the main frame) from the video streams (that can be embedded in PiP) -->
            {#each [...$streamableCollectionStore.values()] as videoBox (videoBox.uniqueId)}
                <AudioStreamWrapper {videoBox} />
            {/each}
            {#each $heardVideoBoxesStore as videoBox (videoBox.uniqueId)}
                <AudioStreamWrapper
                    {videoBox}
                    volumeFactor={LISTENED_BUBBLE_VOLUME *
                        ($overheardLoudnessStore.get(videoBox.spaceUser.spaceUserId) ?? 1)}
                />
            {/each}

            {#if $uiWebsitesStore}
                <UiWebsiteContainer />
            {/if}

            {#if $mapEditorAskToClaimPersonalAreaStore}
                <ClaimPersonalAreaDialogBox />
            {/if}

            {#if $mapExplorationObjectSelectedStore}
                <ObjectDetails />
            {/if}

            {#if $roomListVisibilityStore}
                <MapList />
            {/if}

            {#if $warningMessageStore.length > 0}
                <WarningToast />
            {/if}

            <ExternalComponents zone="popup" />
            {#if $wokaMenuStore?.isSelf && $wokaMenuStore.actions.length}
                <AvatarRadialMenu menu={$wokaMenuStore} />
            {/if}
            {#if sidePanelOpen}
                <div
                    bind:this={jamSidePanel}
                    transition:fly={{ x: 210, duration: 500 }}
                    class="absolute bottom-0 w-full h-fit max-h-[calc(100dvh-100px)] md:top-0 md:right-0 md:w-fit flex flex-col gap-2 items-end justify-start p-0 m-0 mr-3 overflow-y-auto no-scroll-bar"
                >
                    {#if jamDockHeight > 0}
                        <div class="shrink-0" style:height={`${jamDockHeight}px`}></div>
                    {/if}
                    {#if $requestVisitCardsStore}
                        <VisitCard visitCardUrl={$requestVisitCardsStore} />
                    {/if}
                    {#if $characterPickerStore}
                        <CharacterPicker />
                    {/if}
                    {#if $wokaMenuStore && !($wokaMenuStore.isSelf && $wokaMenuStore.actions.length)}
                        <WokaMenu />
                    {/if}
                    {#if $actionsMenuStore}
                        <ActionsMenu />
                    {/if}
                    {#if $meetingInvitationRequestStore}
                        <MeetingInvitationPopup />
                    {/if}
                </div>
            {/if}
            <ExternalComponents zone="centeredPopup" />

            <ExplorerMenu mapEditorRightOffset={mapEditorPanelVisible ? $mapEditorSideBarWidthStore : 0} />
        </section>
        <div class="">
            <!--<ActionBar />-->
        </div>
        <ActionBar />
    </div>
</div>

<style>
    .popups {
        z-index: 1000;
        .popupwrapper {
            &:not(:first-child) {
                position: absolute;
                width: 100%;
                height: 100%;
                overflow: hidden;
                border-radius: 0.5rem;
                transition-property: all;
                transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
                transition-duration: 300ms;
            }
            &:first-child {
                position: relative;
                z-index: 505;
            }
            &:nth-child(n + 5) {
                /* Hide popups after 4 popups */
                display: none;
            }
            &:nth-child(2) {
                top: -16px;
                filter: blur(1px);
                opacity: 0.9;
                transform: scale(0.95);
            }
            &:nth-child(3) {
                top: -32px;
                filter: blur(2px);
                opacity: 0.8;
                transform: scale(0.9);
            }
            &:nth-child(4) {
                top: -48px;
                filter: blur(3px);
                opacity: 0.7;
                transform: scale(0.85);
            }
            &:nth-child(5) {
                top: -64px;
                filter: blur(4px);
                opacity: 0.6;
                transform: scale(0.8);
            }
        }
    }

    #main-layout {
        container-type: size;
    }

    .no-scroll-bar {
        max-width: calc(100% + 15px);
    }
    .no-scroll-bar::-webkit-scrollbar {
        display: none;
    }
    .no-scroll-bar {
        -ms-overflow-style: none;
        scrollbar-width: none;
    }
</style>

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { get, writable } from "svelte/store";
import type { LyricsResult } from "../../../src/common/Lyrics";
import type { KaraokePlayback } from "../../../src/front/Karaoke/JamKaraoke";
import { LyricsLoader } from "../../../src/front/Karaoke/LyricsLoader";
import { karaokeInputFocusStore } from "../../../src/front/Stores/UserInputStore";
import { chatVisibilityStore } from "../../../src/front/Stores/ChatStore";
import KaraokePanelContent from "./KaraokePanelContent.svelte";

vi.mock("../../../src/i18n/i18n-svelte", async () => {
    const { readable } = await import("svelte/store");
    return {
        LL: readable({
            spotify: {
                karaoke: {
                    title: () => "Karaoke",
                    close: () => "Close lyrics",
                    loading: () => "Loading",
                    error: () => "Error",
                    retry: () => "Retry",
                    instrumental: () => "Instrumental",
                    missing: () => "Missing",
                    noTrack: () => "No track",
                    noPosition: () => "No position",
                    issue: {
                        noPlayback: () => "No playback for the host",
                        noPlaybackHost: () => "No playback: paste a new Jam",
                        noPlayer: () => "Host player not read",
                        noPlayerHost: () => "Your player is not read",
                        authorizationExpired: () => "Host authorization expired",
                        authorizationExpiredHost: () => "Your authorization expired",
                        accessDenied: () => "Host access denied",
                        accessDeniedHost: () => "Your access denied",
                        openSettings: () => "Spotify settings",
                        unreadable: () => "Host player unreadable",
                        desktopNoPosition: () => "Host position not sent",
                    },
                    paused: () => "Paused",
                    unsynced: () => "Unsynced",
                    follow: () => "Follow",
                    offset: () => "Offset",
                    offsetReset: () => "Reset",
                    next: () => "Up next",
                    source: ({ name }: { name: string }) => name,
                    choose: () => "Choose",
                    trackTitle: () => "Title",
                    artist: () => "Artist",
                    search: () => "Search",
                },
                listeningZone: {
                    roomsTitle: () => "Jams on the map",
                    sharePlaceholder: () => "Paste the invite link",
                    invalidLink: () => "Not a Jam link",
                    cancel: () => "Cancel",
                    jamStatus: {
                        positionUnavailable: () => "Position unavailable: the Jam has most likely stopped",
                        replace: () => "Paste a new Jam link",
                        replaceSubmit: () => "Replace the link",
                        desktopNoPosition: () => "Desktop app gives no position",
                        desktopNoPositionDetail: () => "Connect Spicetify or link Spotify",
                        linkSaving: () => "Saving the link",
                        linkSaved: () => "Jam link updated",
                        linkFailed: () => "The link was not saved",
                        rateLimited: () => "Your reads are rate limited",
                        readFailedStatus: ({ status }: { status: number }) => `Your read failed (${status})`,
                        readFailedUnreadable: () => "Your read is unreadable",
                        readFailedNetwork: () => "Spotify unreachable for you",
                    },
                },
            },
        }),
    };
});
vi.mock("../../../src/front/Karaoke/LyricsApi", () => ({ fetchLyrics: vi.fn() }));
vi.mock("../../../src/front/Stores/ChatStore", async () => {
    const { writable } = await import("svelte/store");
    return { chatVisibilityStore: writable(false) };
});
vi.mock("../../../src/front/Stores/UserInputStore", async () => {
    const { writable } = await import("svelte/store");
    return { karaokeInputFocusStore: writable(false) };
});

const initial = {
    track: { title: "Test song", artist: "Test artist" },
    next: null,
    positionMs: 1000,
    positionAt: 10_000,
    playing: true,
} satisfies KaraokePlayback;
const found: LyricsResult = {
    status: "found",
    instrumental: false,
    plainLyrics: "First\nSecond",
    syncedLyrics: "[00:01.00]First\n[00:02.00]Second",
    source: "lrclib",
};
let target: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;
let playback: ReturnType<typeof writable<KaraokePlayback>>;
let request: ReturnType<typeof vi.fn<(track: unknown, signal: AbortSignal) => Promise<LyricsResult>>>;
const onclose = vi.fn();

async function settle(): Promise<void> {
    await vi.advanceTimersByTimeAsync(0);
    flushSync();
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    request = vi.fn().mockResolvedValue(found);
    playback = writable(initial);
    target = document.createElement("div");
    document.body.append(target);
    flushSync(() => {
        component = mount(KaraokePanelContent, {
            target,
            props: {
                playback,
                loader: new LyricsLoader(request),
                onclose,
                room: {
                    zone: { areaId: "area", propertyId: "property", areaName: "Test" },
                    jam: { home: true, hostUuid: "host", hostName: "Host" },
                },
            },
        });
    });
});

afterEach(async () => {
    const mounted = component;
    component = undefined;
    if (mounted) await unmount(mounted);
    target.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe("KaraokePanel", () => {
    it("stays 16 px from the left edge of the game area, also beside an open side panel", () => {
        const panel = (): HTMLElement | null => target.querySelector<HTMLElement>('[data-testid="karaoke-panel"]');
        // 16 px (left-4) from the game area, which already starts after the side panel (its padding): adding the
        // panel's width again put the karaoke in the middle of the screen.
        expect(panel()?.classList.contains("left-4")).toBe(true);
        expect(panel()?.style.left).toBe("");
        flushSync(() => chatVisibilityStore.set(true));
        expect(panel()?.classList.contains("left-4")).toBe(true);
        expect(panel()?.style.left).toBe("");
        flushSync(() => chatVisibilityStore.set(false));
    });

    it("shows the prefetched next recording in the same render that playback announces it", async () => {
        await settle();
        const forecast = { title: "Next song", artist: "Test artist", uri: "spotify:track:next" };
        request.mockResolvedValueOnce({ ...found, syncedLyrics: "[00:00.00]Next opening" });
        flushSync(() => playback.set({ ...initial, next: forecast }));
        await settle();
        expect(request).toHaveBeenCalledTimes(2);
        flushSync(() =>
            playback.set({
                ...initial,
                track: { ...forecast, album: "Test edition", durationMs: 200_000 },
                positionMs: 0,
                next: null,
            }),
        );
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("Next opening");
        expect(target.textContent).not.toContain("Loading");
        expect(request).toHaveBeenCalledTimes(2);
    });

    it("loads a new recording URI even when its title and artist stay identical", async () => {
        await settle();
        flushSync(() => playback.set({ ...initial, track: { ...initial.track, uri: "spotify:track:studio" } }));
        await settle();
        request.mockResolvedValueOnce({ ...found, syncedLyrics: "[00:00.00]Live opening" });
        flushSync(() =>
            playback.set({
                ...initial,
                track: { ...initial.track, uri: "spotify:track:live" },
                positionMs: 0,
            }),
        );
        await settle();
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("Live opening");
    });

    it("highlights by playback time, freezes on pause and follows a seek without new lyric requests", async () => {
        await settle();
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("First");
        await vi.advanceTimersByTimeAsync(1000);
        flushSync();
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("Second");
        flushSync(() => playback.set({ ...initial, playing: false, positionAt: 11_000 }));
        await vi.advanceTimersByTimeAsync(2000);
        flushSync();
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("First");
        flushSync(() => playback.set({ ...initial, playing: false, positionMs: 2000, positionAt: 13_000 }));
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("Second");
        expect(request).toHaveBeenCalledOnce();
    });

    it("clears old lyrics during a new lookup, then shows missing instead of the previous song", async () => {
        await settle();
        let finish: ((value: LyricsResult) => void) | undefined;
        request.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        );
        flushSync(() => playback.set({ ...initial, track: { title: "New song", artist: "Test artist" } }));
        expect(target.textContent).toContain("Loading");
        expect(target.textContent).not.toContain("First");
        finish?.({ status: "missing" });
        await settle();
        expect(target.textContent).toContain("Missing");
        expect(target.textContent).not.toContain("First");
    });

    it("keeps literal provider text safe and shows unsynchronized lyrics without highlighting", async () => {
        await settle();
        request.mockResolvedValueOnce({ ...found, syncedLyrics: "", plainLyrics: "<script>literal</script>" });
        flushSync(() => playback.set({ ...initial, track: { title: "Plain song", artist: "Test artist" } }));
        await settle();
        expect(target.textContent).toContain("Unsynced");
        expect(target.textContent).toContain("<script>literal</script>");
        expect(target.querySelector("script")).toBeNull();
        expect(target.querySelector('[aria-current="true"]')).toBeNull();
    });

    it("fills the current line as playback goes through it, and leaves a line without a known end whole", async () => {
        await settle();
        const fill = (): string | undefined =>
            target.querySelector<HTMLElement>('[aria-current="true"] span')?.style.getPropertyValue("--karaoke-fill");
        expect(fill()).toBe("0%");
        await vi.advanceTimersByTimeAsync(500);
        flushSync();
        expect(fill()).toBe("50%");
        await vi.advanceTimersByTimeAsync(500);
        flushSync();
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("Second");
        expect(fill()).toBe("");
    });

    it("reads every synced line holding Arabic right to left, Latin-only lines left to right, without reordering words", async () => {
        await settle();
        request.mockResolvedValueOnce({
            ...found,
            syncedLyrics: "[00:01.00]مرحبا Spotify بالعالم\n[00:02.00]Hello بالعالم again\n[00:03.00]Hello world",
        });
        flushSync(() => playback.set({ ...initial, track: { title: "Mixed song", artist: "Test artist" } }));
        await settle();
        const lines = [...target.querySelectorAll("[data-line]")];
        expect(lines.map((line) => line.getAttribute("dir"))).toEqual(["rtl", "rtl", "ltr"]);
        expect(lines.map((line) => line.textContent)).toEqual([
            "مرحبا Spotify بالعالم",
            "Hello بالعالم again",
            "Hello world",
        ]);
    });

    it("applies the same direction rule to each unsynchronized paragraph", async () => {
        await settle();
        request.mockResolvedValueOnce({
            ...found,
            syncedLyrics: "",
            plainLyrics: "مرحبا Spotify\nHello بالعالم\nHello world",
        });
        flushSync(() => playback.set({ ...initial, track: { title: "Mixed plain song", artist: "Test artist" } }));
        await settle();
        const lines = [...target.querySelectorAll(".karaoke-plain-line")];
        expect(lines.map((line) => line.getAttribute("dir"))).toEqual(["rtl", "rtl", "ltr"]);
        expect(lines.map((line) => line.textContent?.trim())).toEqual([
            "مرحبا Spotify",
            "Hello بالعالم",
            "Hello world",
        ]);
    });

    it("shows how far the track is only when its duration is known", async () => {
        await settle();
        expect(target.querySelector('[role="progressbar"]')).toBeNull();
        flushSync(() => playback.set({ ...initial, track: { ...initial.track, durationMs: 4000 } }));
        await settle();
        expect(target.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("25");
    });

    it("announces the next track", async () => {
        await settle();
        expect(target.textContent).not.toContain("Up next");
        flushSync(() => playback.set({ ...initial, next: { title: "Next song", artist: "Next artist" } }));
        await settle();
        expect(target.querySelector('[data-testid="karaoke-next"]')?.textContent).toMatch(
            /Up next.*Next song.*Next artist/s,
        );
    });

    it("keeps the delay setting folded until asked for, and resets it", async () => {
        await settle();
        const range = (): HTMLInputElement | null => target.querySelector('input[type="range"]');
        expect(range()).toBeNull();
        const toggle = target.querySelector<HTMLButtonElement>('[data-testid="karaoke-offset-toggle"]');
        expect(toggle?.getAttribute("aria-expanded")).toBe("false");
        flushSync(() => toggle?.click());
        expect(toggle?.getAttribute("aria-expanded")).toBe("true");
        const input = range();
        if (!input) throw new Error("Delay slider absent");
        input.value = "1000";
        flushSync(() => input.dispatchEvent(new Event("input", { bubbles: true })));
        // Lyrics shown one second early: the second line is already the current one.
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("Second");
        expect(toggle?.textContent).toContain("+1.00 s");
        const reset = [...target.querySelectorAll<HTMLButtonElement>("button")].find(
            (button) => button.getAttribute("aria-label") === "Reset",
        );
        flushSync(() => reset?.click());
        expect(target.querySelector('[aria-current="true"]')?.textContent).toBe("First");
    });

    it("lets readers scroll manually and resume following", async () => {
        await settle();
        const lyrics = target.querySelector('[data-testid="karaoke-lyrics"]');
        if (!lyrics) throw new Error("Lyrics absent");
        flushSync(() => lyrics.dispatchEvent(new WheelEvent("wheel", { bubbles: true })));
        const follow = [...target.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
            button.textContent?.includes("Follow"),
        );
        expect(follow).toBeDefined();
        flushSync(() => follow?.click());
        expect(target.textContent).not.toContain("Follow");
    });

    it("isolates input and Escape from avatar shortcuts and releases focus on close", async () => {
        await settle();
        const choose = [...target.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
            button.textContent?.includes("Choose"),
        );
        flushSync(() => choose?.click());
        const input = target.querySelector<HTMLInputElement>('input:not([type="range"])');
        if (!input) throw new Error("Search field absent");
        flushSync(() => input.focus());
        expect(get(karaokeInputFocusStore)).toBe(true);
        const avatar = vi.fn();
        window.addEventListener("keydown", avatar);
        try {
            flushSync(() =>
                input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })),
            );
            expect(onclose).toHaveBeenCalledOnce();
            expect(avatar).not.toHaveBeenCalled();
        } finally {
            window.removeEventListener("keydown", avatar);
        }
        const mounted = component;
        component = undefined;
        if (mounted) await unmount(mounted);
        expect(get(karaokeInputFocusStore)).toBe(false);
    });
});

describe("KaraokePanel playback issues", () => {
    const spotifyRoom = {
        zone: { areaId: "area", propertyId: "property", areaName: "Dancefloor" },
        jam: { url: "https://spotify.link/expired", hostUuid: "host", hostName: "Host" },
    };
    const onopensettings = vi.fn();
    const onreplacelink = vi.fn();

    async function remount(
        mine: boolean,
        state: KaraokePlayback,
        linkSave?: { status: "saving" | "saved" | "failed" },
    ): Promise<void> {
        const mounted = component;
        component = undefined;
        if (mounted) await unmount(mounted);
        target.replaceChildren();
        playback.set(state);
        flushSync(() => {
            component = mount(KaraokePanelContent, {
                target,
                props: {
                    playback,
                    loader: new LyricsLoader(request),
                    onclose,
                    room: spotifyRoom,
                    mine,
                    onopensettings,
                    onreplacelink,
                    linkSave,
                },
            });
        });
        await settle();
    }

    /** The host pastes the link of a new Jam right in the karaoke: the field opens there, focused. */
    async function pasteNewLink(): Promise<void> {
        flushSync(() => button("Paste a new Jam link")?.click());
        const input = target.querySelector<HTMLInputElement>('[data-testid="karaoke-panel"] input[type=url]');
        if (!input) throw new Error("The paste field did not open in the karaoke");
        await settle();
        expect(document.activeElement).toBe(input);
        input.value = "https://spotify.link/fresh";
        flushSync(() => input.dispatchEvent(new Event("input", { bubbles: true })));
        flushSync(() => input.form?.requestSubmit());
        expect(onreplacelink).toHaveBeenCalledExactlyOnceWith("https://spotify.link/fresh");
        expect(target.querySelector('[data-testid="karaoke-panel"] input[type=url]')).toBeNull();
    }

    function button(text: string): HTMLButtonElement | undefined {
        return [...target.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === text);
    }

    it("replaces the unknown position by the host's missing player, with the action to link Spotify", async () => {
        await remount(true, { ...initial, positionMs: 0, positionAt: 0, issue: "noPlayer" });
        expect(target.textContent).toContain("Your player is not read");
        expect(target.textContent).not.toContain("most likely stopped");
        expect(target.textContent).not.toContain("No position");
        expect(button("Paste a new Jam link")).toBeUndefined();
        flushSync(() => button("Spotify settings")?.click());
        expect(onopensettings).toHaveBeenCalledOnce();
    });

    it("tells a desktop host that the desktop app gives no position, not that the Jam stopped (the beta report)", async () => {
        await remount(true, { ...initial, positionMs: 0, positionAt: 0, issue: "desktopNoPosition" });
        expect(target.textContent).toContain("Desktop app gives no position");
        expect(target.textContent).toContain("Connect Spicetify or link Spotify");
        expect(target.textContent).not.toContain("most likely stopped");
        flushSync(() => button("Spotify settings")?.click());
        expect(onopensettings).toHaveBeenCalledOnce();

        await remount(false, { ...initial, positionMs: 0, positionAt: 0, issue: "desktopNoPosition" });
        expect(target.textContent).toContain("Host position not sent");
    });

    it("tells a guest why the host's position is unknown, without an action that is the host's", async () => {
        await remount(false, { ...initial, positionMs: 0, positionAt: 0, issue: "authorizationExpired" });
        expect(target.textContent).toContain("Host authorization expired");
        expect(target.textContent).not.toContain("No position");
        expect(button("Spotify settings")).toBeUndefined();
    });

    it("says that Spotify returns no playback instead of no shared track, and points the host to the Jams", async () => {
        await remount(true, { ...initial, track: null, playing: false, positionMs: 0, issue: "noPlayback" });
        expect(target.textContent).toContain("No playback: paste a new Jam");
        expect(target.textContent).not.toContain("most likely stopped");
        expect(target.textContent).not.toContain("No track");
        await pasteNewLink();

        await remount(false, { ...initial, track: null, playing: false, positionMs: 0, issue: "noPlayback" });
        expect(target.textContent).toContain("No playback for the host");
        expect(button("Paste a new Jam link")).toBeUndefined();
    });

    it("names a failed read of the host's player: its status to the host, the unknown position to guests", async () => {
        await remount(true, { ...initial, positionMs: 0, positionAt: 0, issue: "readFailed", issueStatus: 502 });
        expect(target.textContent).toContain("Your read failed (502)");
        expect(target.textContent).not.toContain("No position");
        await remount(false, { ...initial, positionMs: 0, positionAt: 0, issue: "rateLimited" });
        expect(target.textContent).toContain("Host player unreadable");
    });

    it("asks the host to refresh the Jam when their position is unavailable for a reason nobody knows", async () => {
        await remount(true, { ...initial, positionMs: 0, positionAt: 0 });
        expect(target.textContent).toContain("Position unavailable: the Jam has most likely stopped");
        expect(target.textContent).not.toContain("No position");
        await pasteNewLink();
    });

    it("tells the host whether the link pasted in the karaoke is saved", async () => {
        await remount(true, { ...initial, positionMs: 0, positionAt: 0 }, { status: "saved" });
        expect(target.querySelector('[data-testid="karaoke-link-save"]')?.textContent).toContain("Jam link updated");
        await remount(true, { ...initial, positionMs: 0, positionAt: 0 }, { status: "failed" });
        expect(target.querySelector('[data-testid="karaoke-link-save"]')?.textContent).toContain(
            "The link was not saved",
        );
        await remount(false, { ...initial, positionMs: 0, positionAt: 0 }, { status: "saved" });
        expect(target.querySelector('[data-testid="karaoke-link-save"]')).toBeNull();
    });

    it("keeps the unknown position message when the host's browser knows no reason", async () => {
        await remount(false, { ...initial, positionMs: 0, positionAt: 0 });
        expect(target.textContent).toContain("No position");
    });
});

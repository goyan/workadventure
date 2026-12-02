import { readable } from "svelte/store";

/**
 * A store containing whether the current page has the focus or not.
 * It follows the "focus" and "blur" of the window: it turns false when the focus goes into an iframe of the page (a
 * co-website), as the window gets a "blur". The frame rate of the game (Phaser/Services/FrameRate) reads
 * document.hasFocus() instead, which stays true then: a click in a co-website does not slow the game down.
 */
export const focusStore = readable(document.hasFocus(), function start(set) {
    // The browser fires "focus" / "blur" synchronously when Svelte removes the focused element (e.g. an iframe)
    // while it is rendering. Setting the store at that moment throws "state_unsafe_mutation", so we defer it.
    // Both listeners are deferred so that their order is kept.
    const onBlur = () => {
        queueMicrotask(() => set(false));
    };

    const onFocus = () => {
        queueMicrotask(() => set(true));
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);

    return function stop() {
        window.removeEventListener("blur", onBlur);
        window.removeEventListener("focus", onFocus);
    };
});

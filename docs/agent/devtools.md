# Chrome DevTools MCP

If you have access to the ChromeDevTools MCP server, WorkAdventure is available at:

```
http://play.workadventure.localhost
```

## Frame rate of the game

The game is stepped and drawn at most 60 times a second by default, and 10 times a second while its window is shown
but not in front (`document.hasFocus()` false: the developer tools or the address bar have the focus, another window is
in front). Both are personal settings of « Graphics quality », kept in `localStorage`:

- `frameRateLimit`: `"30"`, `"60"` (default) or `"unlimited"`.
- `slowWhenUnfocused`: `"true"` (default) or `"false"`. Set it to `"false"` before profiling with the developer tools
  in front, or in a second page driven by a test, so that the game keeps its rate.

Both apply at once, without reloading (from the settings menu); written straight into `localStorage`, they apply at
the next load. A headless browser reports `document.hasFocus()` true, even with several tabs.

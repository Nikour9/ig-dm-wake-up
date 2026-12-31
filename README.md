# IG DM Wake-Up

A small userscript that brings Instagram Web DMs up to date when you come back to a backgrounded tab or browser, so you don't have to reload the page yourself.

It is made for Vivaldi on Android with [Violentmonkey](https://violentmonkey.github.io/), and is meant to work in other recent Chromium browsers too.

## The problem

When you switch tabs or leave the browser on Android, Instagram's live DM connection can die in the background. When you return, messages that arrived in the meantime may stay missing until you reload.

## Installing

1. Install Violentmonkey.
2. Open [the script](https://raw.githubusercontent.com/Nikour9/ig-dm-wake-up/main/ig-dm-wake-up.user.js) and confirm the install.
3. Reload Instagram once.

There is nothing to see: no icons, banners or console messages.

## How it works

1. **Check.** When you return to a `/direct/` page, it looks at whether the DM connection is still alive. If it is, nothing happens.
2. **Seamless refresh.** If not, it closes the dead connection so Instagram sees a dropped network. Instagram's own code then reconnects and asks for everything since your last message.
3. **Fallback.** If the catch-up isn't confirmed within about 10 seconds, it reloads the page. It never reloads while you are offline.

If you return on another Instagram page, it waits until you open your DMs.

## Battery and account safety

- No polling, and no timers while the tab is hidden.
- Short absences are ignored, and reconnects and reloads are rate-limited.
- It sends no requests or messages of its own, and never reads your cookies or login.

This is an unofficial tool, not connected to Meta. It is designed to be low-risk, but no userscript is risk-free.

## Settings

Edit these at the top of the script. Times are in milliseconds.

| Setting | Default | Purpose |
|---|---|---|
| `MIN_AWAY` | `5_000` | Ignore shorter absences |
| `SEAMLESS_TIMEOUT` | `10_000` | Wait before falling back to a reload |
| `RECONNECT_COOLDOWN` | `20_000` | Minimum time between reconnects |
| `RELOAD_COOLDOWN` | `60_000` | Minimum time between reloads |
| `RELOAD_MIN_AWAY` | `30_000` | Shortest absence that triggers a reload when a seamless refresh isn't possible |
| `ALWAYS_RELOAD` | `false` | Skip the seamless refresh and always reload |

## Compatibility

Tested alongside [Instagram Ameliorated (Mobile)](https://greasyfork.org/scripts/569333-instagram-ameliorated-mobile) and [IG Story Watchlist](https://github.com/Nikour9/ameliorated-stories).

Testing so far used a simulated Instagram in Chromium, not the live site.

## Troubleshooting

- **The page always reloads:** Instagram has probably changed its DM connection, so the script is using its fallback.
- **Messages are still missing:** set `ALWAYS_RELOAD` to `true`.

## License

[MIT](LICENSE)

# Vellum YouTube player — how Stream Tube does it, and how to build ours

Source studied: [Avaneesh-Inamdar/Stream-Tube-Desktop](https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop)
(MIT, Rust + GPUI UI, libmpv video, ~35k lines in `src/`). It is a public source
repository, so this was read as source, not decompiled. Line references below are
to that repo at the commit cloned on 2026-12-06.

Vellum has **no YouTube player today**. The HackerTube-style player was only a
preview in another session. What Vellum does have: Takeout subscriptions,
playlists, Watch later and watch history, stored by
`backend/agent/plugins/youtube_takeout.py` as `youtube_takeout_subscriptions`
sources (`channel_id`, `title`, `channel_url`) and readable through
`YouTubeTakeoutImporter.library(kind="subscriptions")`.

---

## 1. What Stream Tube actually does

### 1.1 Everything goes through InnerTube (YouTube's internal JSON API)

`src/api/innertube.rs` POSTs to `https://www.youtube.com/youtubei/v1/<endpoint>`
with a `context.client` of `WEB` / `2.20251120.01.00` and the headers
`X-YouTube-Client-Name: 1`, `X-YouTube-Client-Version`, `Origin`. No API key, no
OAuth needed for public data.

| Feature | Endpoint | Stream Tube fn |
|---|---|---|
| Search + filters | `search` (+ continuation) | `search`, `search_continue` |
| Suggestions | `suggestqueries` (Google) | `suggestions` |
| Home / Explore / channel tabs | `browse` with `browseId` + tab `params` | `browse`, `channel`, `explore` |
| Watch page metadata, related, chapters, comments token | `next` | `watch_next`, `related_continue` |
| Comments + replies | `next` with comments continuation | `comments` |
| Playlists | `browse` `VL<id>` | `playlist`, `playlist_continue` |
| Shorts feed | `reel/reel_watch_sequence` | `shorts_feed` |
| Live chat | `live_chat/get_live_chat` | `live_chat` |
| Resolve any youtube URL | `navigation/resolve_url` | `resolve_url` |

One generic walker, `collect_items` (innertube.rs:41), turns any response into
`Video | Channel | Playlist` items plus a continuation token. That is the trick
that keeps the client small: every page uses the same parser.

### 1.2 Playback: the HLS manifest from the visionOS / iOS clients

This is the key finding. `src/api/streams.rs` `resolve_anonymous` (≈line 119)
tries player clients in this order and stops at the first that works:

1. **visionOS** (`clientName: VISIONOS`, `X-YouTube-Client-Name: 101`, Safari UA,
   with a `visitorData` fetched once) → `streamingData.hlsManifestUrl`.
   *"needs neither a PO token nor JS challenge solving: fast, and works signed out."*
2. TV (`TVHTML5`) when signed in (age-restricted, bot-check videos).
3. **iOS** (`clientName: IOS`, id `5`) → same kind of HLS manifest; also plays
   YouTube Kids videos. Retries up to 5 visitor ids because some visitors are in a
   SABR-only experiment with no manifest.
4. ANDROID, then TV anonymous, then ANDROID_VR + yt-dlp in parallel as last resort
   (these need signature / `n` challenge solving via bundled yt-dlp/ejs in QuickJS).

From the HLS master playlist it builds the quality menu (variants up to 4K) and
audio tracks (dubs) — `hls_variants`. Adaptive URLs from these clients are
discarded because they need a PO token.

Other playback details worth copying:
- **Cache** resolved streams 4 h per video id, and de-duplicate in-flight resolves.
- **Prefetch on hover**: 400 ms after the pointer rests on a thumbnail, resolve
  streams in the background so the click starts instantly.
- **Bot check recovery**: on "confirm you're not a bot", retry once on the other IP
  family (IPv4↔IPv6) and keep using whichever worked.
- **Local proxy** (`player/proxy.rs`) for googlevideo URLs: serves open-ended
  ranges by fetching bounded chunks (1 MB first, then 8 MB), waits up to 6 s for a
  freshly issued URL that answers 403, and requires a random secret token in every
  local URL.
- Captions, storyboard (seek-bar thumbnails), loudness, end screens come from the
  same `player` response (`parse_player`, `parse_storyboard`).

### 1.3 Subscriptions feed without an account

`src/feed.rs`: for each subscribed channel, 8 worker threads fetch the channel's
**Videos tab via InnerTube** (optionally Shorts and Live tabs). If that fails it
falls back to the public RSS feed
`https://www.youtube.com/feeds/videos.xml?channel_id=<id>` (`services::channel_rss`).
Results are cached per channel, merged and sorted newest first. Takeout's
`subscriptions.csv` is imported directly (`import.rs:185`).

This is exactly what Vellum needs: Vellum already has the channel ids.

### 1.4 UI that reads as youtube.com

- **Shell**: top bar (back/forward, search with suggestions, tabs), left sidebar
  that collapses to icons then to a slide-over on narrow windows.
- **Home** (`ui/pages/home.rs`): chip row (All, Explore categories, *Recently
  uploaded* = last two weeks from subscriptions, newest first), responsive grid of
  cards, infinite scroll by continuation.
- **Subscriptions** (`ui/pages/subscriptions.rs`): grid or list, refresh with
  progress, "load older", virtualized rows.
- **Watch** (`ui/pages/watch.rs`): player; below it title, channel row,
  description with *Show more*, timestamp links that seek; comments (Top / Newest /
  Timed); right column of related videos; chapters panel and queue panel beside the
  player; theater mode remembered; miniplayer.
- **Cards** (`ui/cards.rs`): thumbnail with duration badge and watched-progress
  bar, hover preview playing muted, avatar + title (2 lines) + channel + views · age.
- **Player** (`player/view.rs`, `controller.rs`): YouTube's control bar, chapter
  markers and SponsorBlock segments on the seek bar, storyboard hover preview,
  quality/speed/captions gear menu, shortcut feedback icons (±10 s, volume, speed),
  hold Space for 2×, resume position per video.
- **Extras** (later): SponsorBlock, DeArrow, Return YouTube Dislike
  (`api/services.rs`), downloads through yt-dlp.

---

## 2. How this maps onto Vellum

Vellum is Electron (`desktop/`) + React pages in
`design/Velllum/uploads/components/*.jsx` + FastAPI backend (`backend/agent`),
with YouTube routes under `/plugins/youtube` (`backend/agent/plugins/youtube_api.py`).

| Stream Tube piece | Vellum equivalent |
|---|---|
| `innertube.rs` + `collect_items` | New `backend/agent/plugins/youtube_innertube.py` (Python, `httpx`) — one walker, typed `VideoItem`/`ChannelItem`/`PlaylistItem` |
| `streams.rs` client chain | Same module: `resolve_streams(video_id)` → visionOS → iOS → (later) yt-dlp fallback; 4 h cache; in-flight de-dup; IP-family retry |
| `proxy.rs` | Backend route `/plugins/youtube/media/...` that proxies the HLS master/variant playlists and segments (rewrites URLs to itself, token-gated), so the renderer never needs CORS or custom headers |
| libmpv | `<video>` + **hls.js** in the renderer (Electron's Chromium plays HLS through hls.js; native HLS is not available on Windows) |
| `feed.rs` | `youtube_feed.py`: subscription ids from `YouTubeTakeoutImporter.library("subscriptions")`, parallel fetch of each channel's Videos tab, RSS fallback, per-channel cache in the knowledge store |
| `store.rs` history/resume | Reuse the existing watch-history sources; add a small resume-position table |
| GPUI pages | New `youtube-page.jsx` (+ `youtube-player.jsx`, `youtube-cards.jsx`, `youtube.css`) mounted like `music-page.jsx` |

### API surface to add (`/plugins/youtube/...`)

```
GET  /feed/subscriptions?before=<cursor>      newest-first feed from Takeout subs
POST /feed/refresh                            refetch all channels (progress events)
GET  /home?chip=&continuation=                 home / explore / recently uploaded
GET  /search?q=&filter=&continuation=
GET  /suggest?q=
GET  /watch/{id}                               metadata, chapters, related, comment token
GET  /comments?token=
GET  /channel/{id}?tab=&continuation=
GET  /playlist/{id}?continuation=
GET  /streams/{id}                             quality list, captions, storyboard, local HLS url
GET  /media/{token}/{path}                     proxied HLS playlists + segments
POST /progress/{id}                            resume position
```

---

## 3. Build order

1. **Playback spike** — `resolve_streams` via visionOS/iOS + the HLS proxy +
   a bare `<video>`/hls.js page that plays one video id in the installed app.
   Everything else depends on this working from the user's network.
2. **Subscriptions feed** from Takeout channel ids (InnerTube Videos tab, RSS
   fallback), cached, grid UI with YouTube cards.
3. **Watch page**: player controls (seek bar with storyboard + chapters, gear menu,
   shortcuts, theater, resume), metadata, description, related column.
4. **Home / search / channel / playlist** pages through the shared item walker.
5. **Comments**, queue/autoplay, miniplayer, hover previews + prefetch.
6. **Extras**: SponsorBlock, DeArrow, Return YouTube Dislike, Shorts, live chat,
   downloads.

Each step gets an `interface_changes.yml` ledger entry. This work lives on the
`codex/youtube-player` branch and is released only after all six steps are done.

**Status (2026-12-06):** all six steps done. Built routes: `GET /player?video=`,
`GET /media/{sig}/{payload}`, `GET /feed`, `POST /feed/refresh`, `GET /subscriptions`,
`GET /watch?video=` (with `resume_at`), `GET /related?token=`, `GET /session`,
`POST /session/report` (saves resume position), `GET /home`, `GET /search` (sort, date, type,
duration filters), `GET /more?token&endpoint=`, `GET /suggest?q=`, `GET /channel?id&tab&query`
(ids or @handles), `GET /playlist?id=`, `GET /comments?token=` (threads and replies),
`POST /prefetch?video=` (warms stream and watch page), `GET /sponsorblock?video&categories=`,
`GET /branding?ids=` (DeArrow), `GET /votes?video=` (Return YouTube Dislike), `GET /shorts?token&seed=`,
`GET /live-chat?token=`, `GET /downloads`, `POST /downloads/{id}/cancel`, `DELETE /downloads/{id}`,
`DELETE /downloads`, `POST /downloads/reveal?id=`. App Actions: `youtube.navigate` (home, subscriptions, shorts, downloads,
settings, search, channel, playlist), `youtube.download` (video, format), `youtube.player`
(open, play, pause, seek, speed, theater, close, next, queue, autoplay, miniplayer) and `youtube.player.now_playing`;
the page polls `/session` and applies queued commands.

---

## 4. Risks and unknowns

- **Client versions rot.** visionOS `1.02` / iOS `20.10.4` / WEB `2.20251120`
  are what Stream Tube ships today; YouTube rotates what each client returns.
  Keep versions in one config place and copy Stream Tube's updates when they move.
- **SABR experiment.** Some visitor ids get no HLS manifest; keep the
  retry-with-fresh-visitor loop and the yt-dlp fallback.
- **Terms of Service.** Playing streams outside YouTube's player (no ads) is
  against YouTube's terms, same as Stream Tube, FreeTube or NewPipe. It's a
  personal-use risk for you to accept, not a technical blocker.
- **Not checked yet:** whether visionOS HLS plays from your network today. Step 1
  answers that before any UI work.
- **License:** Stream Tube is MIT. Porting its logic is fine with attribution in
  the new module headers.

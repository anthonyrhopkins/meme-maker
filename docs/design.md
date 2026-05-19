# Meme Maker — Design

A local web app for adding text overlays to short video clips, with live in-browser preview and ffmpeg-driven final render.

## Goals

- Drop in any short video, type captions, see overlays live, render to MP4.
- Three caption modes for different meme styles.
- Remember recently-used source videos.
- Single-user, local-only. No auth, no cloud.

## Non-goals

- Audio editing or replacement
- Color filters / LUTs / cropping / trimming
- Cloud sharing or social uploads
- Multi-user or mobile UI
- Pixel-perfect parity between browser preview and ffmpeg output (browser uses native text rendering; ffmpeg uses PIL — minor drift accepted)

## Stack

- **Backend**: Python 3 + FastAPI + uvicorn. Reuses PIL + ffmpeg workflow already validated in this session.
- **Frontend**: Vanilla HTML + JS + CSS. No build step. Tailwind via CDN for styling.
- **Storage**: Filesystem only.
  - Sources: `~/.meme-maker/sources/{uuid}.{ext}`
  - Thumbnails: `~/.meme-maker/thumbs/{uuid}.jpg`
  - Recents index: `~/.meme-maker/recent.json`
  - Outputs: `~/Downloads/meme-maker-{YYYYMMDD-HHMMSS}.mp4`

## Architecture

```
┌──────────── browser ────────────┐      ┌──────────── server.py ────────────┐
│                                 │      │                                   │
│  index.html                     │ HTTP │  FastAPI                          │
│   ├─ app.js (state, preview)    │◄────►│   ├─ /api/upload   (multipart)   │
│   ├─ caption-modes.js           │      │   ├─ /api/recent                  │
│   └─ style.css                  │      │   ├─ /api/video/{id}  (stream)   │
│                                 │      │   ├─ /api/thumb/{id}             │
│  <video> + <div> overlays       │      │   └─ /api/render   (JSON in,     │
│  (live preview, no server)      │      │                     path out)    │
│                                 │      │                                   │
└─────────────────────────────────┘      │  workers:                         │
                                         │   ├─ thumb_extract  (ffmpeg)      │
                                         │   ├─ overlay_render (PIL)         │
                                         │   └─ video_compose  (ffmpeg)      │
                                         │                                   │
                                         │  storage:                         │
                                         │   ├─ ~/.meme-maker/sources/       │
                                         │   ├─ ~/.meme-maker/thumbs/        │
                                         │   └─ ~/.meme-maker/recent.json    │
                                         └───────────────────────────────────┘
```

## Frontend layout

Two-pane app, sidebar for recent sources.

```
┌────────────────┬──────────────────────────────────┐
│ RECENT         │                                  │
│ ┌────────────┐ │                                  │
│ │ thumb      │ │     ┌──────────────────────┐    │
│ │ Office...  │ │     │  setup caption here  │    │
│ └────────────┘ │     │                      │    │
│ ┌────────────┐ │     │     <video>          │    │
│ │ thumb      │ │     │     paused at        │    │
│ │ IT Crowd   │ │     │     current time     │    │
│ └────────────┘ │     │                      │    │
│ [+ Upload]     │     │  punch caption here  │    │
├────────────────┤     └──────────────────────┘    │
│ MODE           │     ◀━━━━━●━━━━━━━━━▶            │
│ [B/A][T/B][TL] │     play/scrub                  │
│                │                                  │
│ Before/After:  │                                  │
│ Setup:  [___]  │                                  │
│ Punch:  [___]  │                                  │
│ Switch ●─ 8.0s │                                  │
│                │                                  │
│ Font: Impact   │                                  │
│ Size: ●────    │                                  │
│ Stroke: ●──    │                                  │
│                │                                  │
│ [ Render MP4 ] │                                  │
└────────────────┴──────────────────────────────────┘
```

### Caption modes

Selected via tabs. Each mode renders a different editor form but produces the same internal data shape (a list of caption objects). The render path is mode-agnostic.

**1. Before/After**
- Exactly 2 captions.
- One switch timestamp (slider, default = duration/2, snapped to 0.1s).
- Caption 1: `t ∈ [0, switch)`. Caption 2: `t ∈ [switch, duration]`.
- Both rendered at top by default.

**2. Top/Bottom**
- Exactly 2 captions, both visible for the full duration.
- One at `y = top_margin`, one at `y = height − bottom_margin − text_height`.
- No timing controls.

**3. Timeline**
- Variable list. Each caption: text, start, end, vertical position (`top`/`middle`/`bottom`), font_size override (optional).
- [+ Add caption] and per-row delete.

Internally all three serialize to:
```json
{
  "video_id": "uuid",
  "captions": [
    {"text": "...", "start": 0.0, "end": 8.0, "position": "top", "font_size": 110},
    {"text": "...", "start": 8.0, "end": 19.8, "position": "top", "font_size": 110}
  ],
  "style": {"font": "Impact", "color": "white", "stroke": 10, "stroke_color": "black"}
}
```

### Live preview

- HTML5 `<video>` element with native controls. `src = /api/video/{id}`.
- For each caption, an absolutely-positioned `<div>` overlaid on the video container.
- A `timeupdate` listener toggles each div's `display` based on `start`/`end` matching `video.currentTime`.
- Edits to text inputs update the DOM immediately — no debounce needed, the inputs are bound to the caption objects via JS event listeners.
- Caption styling in CSS approximates Impact + stroke: `font-family: Impact; color: white; -webkit-text-stroke: 4px black; text-shadow: 0 0 8px black;` (the text-shadow softens stroke pixelation in browsers without `-webkit-text-stroke`).

## API

| Method | Path                  | Body / params                       | Response                                  |
|--------|-----------------------|-------------------------------------|-------------------------------------------|
| POST   | `/api/upload`         | multipart form, field `file`        | `{id, filename, width, height, duration}` |
| GET    | `/api/recent`         | —                                   | `[{id, filename, thumb_url, last_used, width, height, duration}]` |
| GET    | `/api/video/{id}`     | —                                   | video stream (range requests supported)   |
| GET    | `/api/thumb/{id}`     | —                                   | JPEG                                      |
| POST   | `/api/render`         | render config JSON (see above)      | `{output_path}` on completion             |
| DELETE | `/api/recent/{id}`    | —                                   | `{ok: true}`                              |

`/api/render` is synchronous for v1. Render time is short (~3s for 20s video). If it becomes a problem we'll add SSE progress later.

## Data flow — render

1. Frontend serializes caption config and POSTs to `/api/render`.
2. Server resolves the actual source video dimensions (already cached in recent.json from upload).
3. For each caption, server calls `overlay_render(text, position, font_size, style, video_w, video_h)` → writes PNG to a temp file.
4. Server builds an ffmpeg command:
   - Input 0: source video (rotation auto-applied)
   - Inputs 1..N: `-loop 1 -i overlay_N.png`
   - `filter_complex`: chain of `overlay=0:0:enable='between(t,start,end)'` filters
   - Map filtered video + source audio
   - Encode: libx264, crf 22, preset medium, aac 128k
5. Output → `~/Downloads/meme-maker-{timestamp}.mp4`.
6. Response returns the absolute output path; frontend shows a success toast displaying the path with a copy-to-clipboard button. No server-side "open in Finder" hook in v1 (kept scope tight).

## Data flow — upload

1. Frontend posts file to `/api/upload`.
2. Server:
   - Generates UUID, saves file as `~/.meme-maker/sources/{uuid}.{ext}`.
   - Probes with ffprobe → captures width, height, duration, rotation. Resolves displayed dimensions (apply rotation flag).
   - Extracts a thumbnail at `t = duration / 3` to `~/.meme-maker/thumbs/{uuid}.jpg` (scaled to width 320).
   - Appends entry to `recent.json` (kept sorted by `last_used desc`, capped at 20 entries — older ones evicted including their files).
3. Returns metadata for immediate use by frontend.

## Launch

```bash
cd /Users/I741344/Github/SAP/meme-maker
python server.py
```

- Default port 8780 (chosen to avoid common conflicts).
- On startup, opens `http://localhost:8780` in default browser via `webbrowser.open()`.
- Ctrl-C to stop.

## Repo layout

```
meme-maker/
├── docs/
│   └── design.md              ← this file
├── server.py                  ← FastAPI app + workers + main()
├── static/
│   ├── index.html
│   ├── app.js
│   ├── caption-modes.js
│   └── style.css
├── requirements.txt           ← fastapi, uvicorn, pillow, python-multipart
└── README.md                  ← one-line usage
```

## Trade-offs and decisions

- **Single Python file for server vs. split modules**: split modules (workers, routes, storage) once `server.py` exceeds ~400 lines. Keep flat for now.
- **Vanilla JS vs. framework**: vanilla. App state is small (one source, one caption list). React/Vue would add a build step.
- **Synchronous render vs. background job**: synchronous. Renders take seconds, not minutes. A status spinner during the POST is enough UX.
- **In-browser ffmpeg.wasm**: rejected. Bundle size and CPU cost on user's machine outweigh the "no server" benefit, and we still need PIL for nice text rendering.
- **Font selection**: Impact only for v1. Adding more fonts is trivial later — just enumerate `/System/Library/Fonts/Supplemental/*.ttf`.

## Open questions deferred to v2

- Server-side preview frame ("render test frame at t=X") for pixel-accurate verification.
- Export presets (square crop for Instagram, vertical for TikTok).
- Animated/sliding captions.
- Drag-to-position captions in the preview.

## Out of scope (explicit YAGNI)

- Auth, multi-user, permissions
- Audio overlay or replacement
- Color grading, filters, transitions
- Mobile-responsive UI
- Cross-platform installer or packaging

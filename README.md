# meme-maker

A small local web app for turning short video clips into captioned memes.
Drop a video, type captions, scrub the timeline, render to MP4 or GIF.

Captions appear over the video with the classic Impact-font meme look. Live
in-browser preview, drag-to-edit timing on a visual timeline, optional fades,
trim, crop, and resolution control — all driven by `ffmpeg` on the backend.

## Screenshots

Empty state — drop a video into the sidebar to begin:

![Empty state](docs/screenshots/01-empty.png)

Loaded state — caption rendered on the preview, before/after blocks on the
timeline, full editor below:

![Loaded state](docs/screenshots/02-loaded.png)

Crop mode — overlay rectangle on the preview with 8 handles, aspect-lock
dropdown, dimmed outside region:

![Crop mode](docs/screenshots/03-crop.png)

## Features

- **Three caption modes** — *Before/After* (one switch timestamp), *Top/Bottom*
  (two captions for the whole clip), and *Timeline* (any number of captions with
  individual timing).
- **Visual timeline strip** — caption blocks shown across the playback range;
  drag block edges to resize, drag bodies to shift.
- **Per-caption fades** — fade-in / fade-out durations animate in browser
  preview and bake into the final render.
- **Trim** — two handles on the time ruler set the start/end of the clip;
  captions are shifted and clipped to fit.
- **Crop** — toggle an overlay rectangle on the preview with 8 handles and
  aspect-lock options (free / 1:1 / 16:9 / 9:16 / 4:5 / 3:4).
- **Resolution** — output cap (Source / 1080p / 720p / 540p / 360p) applied to
  the longest edge; fonts and strokes scale proportionally.
- **MP4 or GIF** export.
- **GIF options** — loop count (forever / once / N×), fade-from-black,
  fade-to-black; palette-quantized output for good quality at modest size.
- **Recents sidebar** — uploaded videos are remembered with thumbnails.
- **Keyboard shortcuts** — `space` toggles play/pause.

## Requirements

- **Python 3.10+**
- **ffmpeg** and **ffprobe** on your `PATH`
  - macOS: `brew install ffmpeg`
  - Ubuntu/Debian: `sudo apt install ffmpeg`
  - Windows: download from [ffmpeg.org](https://ffmpeg.org/download.html)
- macOS for the default font path (`/System/Library/Fonts/Supplemental/Impact.ttf`).
  On other systems, set `FONT_PATH` at the top of `server.py` to a TTF that ships
  with your OS (any condensed-bold font works; Impact is the meme classic).

## Install

```bash
git clone https://github.com/anthonyrhopkins/meme-maker.git
cd meme-maker
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## Run

```bash
python server.py
```

Opens `http://localhost:8780` in your browser.

To suppress the auto-browser-open:

```bash
python server.py --no-browser
```

## Usage

1. Drop a video into the **Drop video or click** zone in the sidebar (or click
   it to pick from a file dialog). MP4, MOV, WebM, MKV are accepted.
2. The video appears in the preview pane with an empty timeline below it.
3. Pick a caption mode (**Before / After**, **Top / Bottom**, or **Timeline**).
4. Type your caption text. Drag caption blocks on the timeline to adjust their
   timing. Use the **Fade** sliders for soft enter/exit.
5. Optional: drag the gold handles on the time ruler to **trim**; click
   **Crop** to enable an overlay rectangle and pick an **Aspect** lock.
6. Pick **MP4** or **GIF** and a **Size**. For GIFs, optionally set loop count
   and fade-to-black.
7. Hit **Render**. The output lands in your **Downloads** folder as
   `meme-maker-{timestamp}.{mp4|gif}`.

## Storage

- Uploaded sources: `~/.meme-maker/sources/`
- Thumbnails: `~/.meme-maker/thumbs/`
- Recents index: `~/.meme-maker/recent.json` (capped at 20 entries — older
  videos and their thumbs are evicted automatically)
- Rendered outputs: `~/Downloads/`

Remove a recent video from the sidebar by hovering and clicking the ×.

## Design notes

For a deeper walk-through of the architecture, see [`docs/design.md`](docs/design.md).

## License

MIT — see [`LICENSE`](LICENSE).

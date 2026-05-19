"""meme-maker — local web app for adding text overlays to short video clips."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
import webbrowser
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageDraw, ImageFont

# ---------- paths ----------
APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"
DATA_DIR = Path.home() / ".meme-maker"
SOURCES_DIR = DATA_DIR / "sources"
THUMBS_DIR = DATA_DIR / "thumbs"
RECENT_FILE = DATA_DIR / "recent.json"
DOWNLOADS_DIR = Path.home() / "Downloads"

for d in (SOURCES_DIR, THUMBS_DIR):
    d.mkdir(parents=True, exist_ok=True)

FONT_PATH = "/System/Library/Fonts/Supplemental/Impact.ttf"
MAX_RECENT = 20
PORT = 8780

# ---------- recents ----------
def load_recent() -> list[dict[str, Any]]:
    if not RECENT_FILE.exists():
        return []
    try:
        return json.loads(RECENT_FILE.read_text())
    except json.JSONDecodeError:
        return []

def save_recent(items: list[dict[str, Any]]) -> None:
    RECENT_FILE.write_text(json.dumps(items, indent=2))

def add_recent(entry: dict[str, Any]) -> None:
    items = [it for it in load_recent() if it["id"] != entry["id"]]
    items.insert(0, entry)
    evicted = items[MAX_RECENT:]
    items = items[:MAX_RECENT]
    for old in evicted:
        for p in (SOURCES_DIR.glob(f"{old['id']}.*"), THUMBS_DIR.glob(f"{old['id']}.*")):
            for f in p:
                f.unlink(missing_ok=True)
    save_recent(items)

def touch_recent(video_id: str) -> None:
    items = load_recent()
    for i, it in enumerate(items):
        if it["id"] == video_id:
            it["last_used"] = time.time()
            items.insert(0, items.pop(i))
            save_recent(items)
            return

# ---------- ffmpeg helpers ----------
def ffprobe_metadata(path: Path) -> dict[str, Any]:
    """Return displayed width/height (rotation-aware) and duration."""
    cmd = [
        "ffprobe", "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,duration:stream_side_data=rotation",
        "-show_entries", "format=duration",
        "-of", "json",
        str(path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(result.stdout)
    stream = data["streams"][0]
    raw_w = int(stream["width"])
    raw_h = int(stream["height"])
    rotation = 0
    for sd in stream.get("side_data_list", []) or []:
        if "rotation" in sd:
            rotation = int(sd["rotation"])
            break
    if abs(rotation) in (90, 270):
        width, height = raw_h, raw_w
    else:
        width, height = raw_w, raw_h
    duration = float(stream.get("duration") or data.get("format", {}).get("duration") or 0)
    return {"width": width, "height": height, "duration": duration, "rotation": rotation}

def extract_thumb(src: Path, dst: Path, t: float) -> None:
    cmd = [
        "ffmpeg", "-y", "-ss", f"{t:.2f}", "-i", str(src),
        "-frames:v", "1", "-vf", "scale=320:-2", str(dst),
    ]
    subprocess.run(cmd, capture_output=True, check=True)

def source_path(video_id: str) -> Path:
    matches = list(SOURCES_DIR.glob(f"{video_id}.*"))
    if not matches:
        raise HTTPException(status_code=404, detail="video not found")
    return matches[0]

# ---------- overlay rendering ----------
POSITION_MARGINS = {"top": 0.06, "middle": 0.45, "bottom": 0.85}

def wrap_lines(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_w: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current = ""
    for w in words:
        trial = (current + " " + w).strip()
        bbox = draw.textbbox((0, 0), trial, font=font)
        if bbox[2] - bbox[0] <= max_w:
            current = trial
        else:
            if current:
                lines.append(current)
            current = w
    if current:
        lines.append(current)
    return lines

def render_overlay_png(text: str, position: str, font_size: int, video_w: int, video_h: int,
                      color: str, stroke_color: str, stroke_width: int) -> Path:
    img = Image.new("RGBA", (video_w, video_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(FONT_PATH, font_size)
    margin = int(video_w * 0.04)
    max_w = video_w - 2 * margin
    lines = wrap_lines(draw, text, font, max_w)
    line_h = font_size + max(8, font_size // 6)
    total_h = line_h * len(lines)
    rel_y = POSITION_MARGINS.get(position, 0.06)
    if position == "bottom":
        y = int(video_h * rel_y - total_h)
    elif position == "middle":
        y = int(video_h * rel_y - total_h / 2)
    else:
        y = int(video_h * rel_y)
    for line in lines:
        bbox = draw.textbbox((0, 0), line, font=font)
        tw = bbox[2] - bbox[0]
        x = (video_w - tw) // 2
        draw.text((x, y), line, font=font, fill=color,
                  stroke_width=stroke_width, stroke_fill=stroke_color)
        y += line_h
    tmp = Path(tempfile.mkstemp(suffix=".png", prefix="overlay_")[1])
    img.save(tmp)
    return tmp

# ---------- render pipeline ----------
GIF_FPS = 18

def _scale_to_max_dim(video_w: int, video_h: int, max_dim: int | None) -> tuple[int, int]:
    """Compute output dimensions so the longest edge <= max_dim; never upscale."""
    if not max_dim:
        return video_w, video_h
    long_edge = max(video_w, video_h)
    if long_edge <= max_dim:
        return video_w, video_h
    scale = max_dim / long_edge
    out_w = int(round(video_w * scale / 2) * 2)
    out_h = int(round(video_h * scale / 2) * 2)
    return out_w, out_h

def compose_video(source: Path, video_w: int, video_h: int, captions: list[dict[str, Any]],
                  style: dict[str, Any], out_path: Path, fmt: str = "mp4",
                  gif_options: dict[str, Any] | None = None,
                  max_dim: int | None = None,
                  trim: tuple[float, float] | None = None,
                  crop: dict[str, int] | None = None) -> None:
    """Render the final output. For GIF, composes to a temp MP4 then converts."""
    if fmt == "gif":
        tmp_fd, tmp_name = tempfile.mkstemp(suffix=".mp4", prefix="meme_compose_")
        os.close(tmp_fd)
        tmp_path = Path(tmp_name)
        try:
            _compose_mp4(source, video_w, video_h, captions, style, tmp_path,
                         max_dim=max_dim, trim=trim, crop=crop)
            _convert_to_gif(tmp_path, out_path, gif_options or {})
        finally:
            tmp_path.unlink(missing_ok=True)
        return
    _compose_mp4(source, video_w, video_h, captions, style, out_path,
                 max_dim=max_dim, trim=trim, crop=crop)

def _adjust_captions_for_trim(captions: list[dict[str, Any]],
                              trim: tuple[float, float] | None) -> list[dict[str, Any]]:
    """Shift caption times into the trimmed timeline and drop ones fully outside."""
    if not trim:
        return list(captions)
    ts, te = trim
    span = te - ts
    out: list[dict[str, Any]] = []
    for cap in captions:
        s = float(cap["start"]) - ts
        e = float(cap["end"]) - ts
        if e <= 0 or s >= span:
            continue  # entirely outside the trim window
        new_cap = dict(cap)
        new_cap["start"] = max(0.0, s)
        new_cap["end"] = min(span, e)
        out.append(new_cap)
    return out

def _compose_mp4(source: Path, video_w: int, video_h: int, captions: list[dict[str, Any]],
                 style: dict[str, Any], out_path: Path,
                 max_dim: int | None = None,
                 trim: tuple[float, float] | None = None,
                 crop: dict[str, int] | None = None) -> None:
    overlays: list[Path] = []
    # Effective pre-scale dimensions are the crop dimensions (if cropped),
    # otherwise the source video dimensions.
    if crop:
        eff_w = int(crop["w"])
        eff_h = int(crop["h"])
    else:
        eff_w, eff_h = video_w, video_h
    out_w, out_h = _scale_to_max_dim(eff_w, eff_h, max_dim)
    captions = _adjust_captions_for_trim(captions, trim)
    try:
        ff_inputs: list[str] = []
        if trim:
            ff_inputs += ["-ss", f"{trim[0]:.3f}", "-to", f"{trim[1]:.3f}"]
        ff_inputs += ["-i", str(source)]
        base_filter = f"scale={out_w}:{out_h}"
        if crop:
            cx, cy = int(crop["x"]), int(crop["y"])
            base_filter = f"crop={eff_w}:{eff_h}:{cx}:{cy}," + base_filter
        filter_parts = [f"[0:v]{base_filter},setsar=1[base]"]
        last_label = "base"
        for i, cap in enumerate(captions):
            base_font = style.get("font_size", max(40, video_h // 14))
            font_size = cap.get("font_size") or base_font
            # Scale fonts/stroke proportionally so text occupies the same
            # relative area regardless of output resolution
            if out_w != video_w:
                font_size = max(8, int(font_size * out_w / video_w))
            stroke = style.get("stroke", max(4, font_size // 12))
            if out_w != video_w:
                stroke = max(1, int(stroke * out_w / video_w))
            png = render_overlay_png(
                cap["text"], cap.get("position", "top"), font_size, out_w, out_h,
                style.get("color", "white"), style.get("stroke_color", "black"),
                stroke,
            )
            overlays.append(png)
            ff_inputs += ["-loop", "1", "-i", str(png)]

            start = float(cap["start"])
            end = float(cap["end"])
            fade_in = float(cap.get("fade_in") or 0)
            fade_out = float(cap.get("fade_out") or 0)
            # Clamp fades to the caption's visible span so they don't overlap or invert
            visible = max(0.0, end - start)
            fade_in = min(fade_in, visible / 2) if visible > 0 else 0
            fade_out = min(fade_out, visible / 2) if visible > 0 else 0

            ol_label = f"ol{i+1}"
            chain = [f"[{i+1}:v]format=yuva420p"]
            if fade_in > 0:
                chain.append(f"fade=t=in:st={start:.3f}:d={fade_in:.3f}:alpha=1")
            if fade_out > 0:
                chain.append(f"fade=t=out:st={end - fade_out:.3f}:d={fade_out:.3f}:alpha=1")
            filter_parts.append(",".join(chain) + f"[{ol_label}]")

            next_label = f"v{i+1}"
            filter_parts.append(
                f"[{last_label}][{ol_label}]overlay=0:0:enable='between(t,{start:.3f},{end:.3f})'[{next_label}]"
            )
            last_label = next_label

        filter_complex = ";".join(filter_parts)
        cmd = [
            "ffmpeg", "-y",
            *ff_inputs,
            "-filter_complex", filter_complex,
            "-map", f"[{last_label}]", "-map", "0:a?",
            "-vcodec", "libx264", "-crf", "22", "-preset", "medium",
            "-acodec", "aac", "-b:a", "128k",
            "-shortest",
            str(out_path),
        ]
        result = subprocess.run(cmd, capture_output=True, text=True)
        if result.returncode != 0:
            # Strip noisy swscale warnings, find the actual error line
            lines = [l for l in result.stderr.splitlines()
                     if "No accelerated colorspace conversion" not in l
                     and "deprecated pixel format" not in l]
            err_lines = [l for l in lines if any(k in l.lower() for k in
                         ("error", "invalid", "failed", "cannot", "no such"))]
            tail = err_lines[-15:] if err_lines else lines[-30:]
            Path("/tmp/meme-maker-last-error.log").write_text(result.stderr)
            raise HTTPException(
                status_code=500,
                detail="ffmpeg failed:\n" + "\n".join(tail)
                       + "\n(full log: /tmp/meme-maker-last-error.log)",
            )
    finally:
        for p in overlays:
            p.unlink(missing_ok=True)

def _convert_to_gif(src_mp4: Path, out_gif: Path, options: dict[str, Any]) -> None:
    """Two-pass-ish GIF: palette generated + applied in a single ffmpeg via split.
    Resolution is already set by the upstream compose step; this pass just caps
    fps, applies optional fade-to-black, and palette-quantizes."""
    fade_from_black = max(0.0, float(options.get("fade_from_black") or 0))
    fade_to_black = max(0.0, float(options.get("fade_to_black") or 0))
    loop = options.get("loop")
    # loop options: "infinite", "once", or a positive integer
    if loop == "once" or loop == -1:
        loop_arg = "-1"
    elif loop in (None, "infinite", 0, "0"):
        loop_arg = "0"
    else:
        try:
            n = int(loop)
            # ffmpeg: 0=infinite, N=N additional loops after the first play.
            # User intent "play N times" → N-1 extra loops; clamp to >= 0.
            loop_arg = str(max(0, n - 1)) if n > 1 else "-1"
        except (TypeError, ValueError):
            loop_arg = "0"

    # Probe duration so fade-out's start time is correct
    duration = float(json.loads(subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "json", str(src_mp4)], capture_output=True, text=True, check=True,
    ).stdout)["format"]["duration"])

    # Build the conversion filter (no scaling — compose stage handled it)
    chain = [f"fps={GIF_FPS}"]
    if fade_from_black > 0:
        chain.append(f"fade=t=in:st=0:d={fade_from_black:.3f}")
    if fade_to_black > 0:
        chain.append(f"fade=t=out:st={max(0, duration - fade_to_black):.3f}:d={fade_to_black:.3f}")
    chain_str = ",".join(chain)
    filter_complex = (
        f"[0:v]{chain_str},split=2[a][b];"
        f"[a]palettegen=stats_mode=diff[pal];"
        f"[b][pal]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle"
    )
    cmd = [
        "ffmpeg", "-y", "-i", str(src_mp4),
        "-filter_complex", filter_complex,
        "-loop", loop_arg,
        str(out_gif),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        Path("/tmp/meme-maker-last-error.log").write_text(result.stderr)
        tail = "\n".join(result.stderr.splitlines()[-15:])
        raise HTTPException(status_code=500,
                            detail=f"gif conversion failed:\n{tail}\n(full log: /tmp/meme-maker-last-error.log)")

# ---------- app ----------
app = FastAPI(title="meme-maker")

@app.get("/")
async def root():
    return FileResponse(STATIC_DIR / "index.html")

@app.post("/api/upload")
async def upload(file: UploadFile = File(...)):
    if not file.filename:
        raise HTTPException(status_code=400, detail="no filename")
    ext = Path(file.filename).suffix.lower() or ".mp4"
    if ext not in {".mp4", ".mov", ".webm", ".avi", ".mkv", ".m4v"}:
        raise HTTPException(status_code=400, detail=f"unsupported format: {ext}")
    vid = uuid.uuid4().hex[:12]
    dst = SOURCES_DIR / f"{vid}{ext}"
    with dst.open("wb") as fh:
        shutil.copyfileobj(file.file, fh)
    try:
        meta = ffprobe_metadata(dst)
    except subprocess.CalledProcessError as e:
        dst.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"could not read video: {e.stderr}")
    thumb = THUMBS_DIR / f"{vid}.jpg"
    try:
        extract_thumb(dst, thumb, min(meta["duration"] / 3, 5.0))
    except subprocess.CalledProcessError:
        pass
    entry = {
        "id": vid,
        "filename": file.filename,
        "width": meta["width"],
        "height": meta["height"],
        "duration": meta["duration"],
        "last_used": time.time(),
    }
    add_recent(entry)
    return entry

@app.get("/api/recent")
async def recent():
    return load_recent()

@app.delete("/api/recent/{video_id}")
async def delete_recent(video_id: str, purge: bool = False):
    """Remove the entry from the recents index. Source + thumb files are kept
    by default so a delete from the sidebar can't accidentally destroy data.
    Pass ?purge=true to also delete the on-disk source and thumbnail."""
    items = [it for it in load_recent() if it["id"] != video_id]
    save_recent(items)
    if purge:
        for p in list(SOURCES_DIR.glob(f"{video_id}.*")) + list(THUMBS_DIR.glob(f"{video_id}.*")):
            p.unlink(missing_ok=True)
    return {"ok": True, "purged": purge}

@app.get("/api/video/{video_id}")
async def get_video(video_id: str, request: Request):
    path = source_path(video_id)
    return FileResponse(path, headers={"Accept-Ranges": "bytes"})

@app.get("/api/thumb/{video_id}")
async def get_thumb(video_id: str):
    thumb = THUMBS_DIR / f"{video_id}.jpg"
    if not thumb.exists():
        raise HTTPException(status_code=404, detail="thumb not found")
    return FileResponse(thumb)

@app.post("/api/render")
async def render(payload: dict[str, Any]):
    video_id = payload.get("video_id")
    if not video_id:
        raise HTTPException(status_code=400, detail="video_id required")
    src = source_path(video_id)
    items = load_recent()
    entry = next((it for it in items if it["id"] == video_id), None)
    if not entry:
        raise HTTPException(status_code=404, detail="video not in recent index")
    width, height = entry["width"], entry["height"]
    captions = payload.get("captions") or []
    style = payload.get("style") or {}
    if not captions:
        raise HTTPException(status_code=400, detail="at least one caption required")
    fmt = (payload.get("format") or "mp4").lower()
    if fmt not in {"mp4", "gif"}:
        raise HTTPException(status_code=400, detail=f"unsupported format: {fmt}")
    gif_options = payload.get("gif_options") or {}
    trim_raw = payload.get("trim")
    trim: tuple[float, float] | None = None
    if trim_raw:
        try:
            ts = float(trim_raw.get("start"))
            te = float(trim_raw.get("end"))
            if te > ts >= 0:
                trim = (ts, te)
        except (TypeError, ValueError, AttributeError):
            raise HTTPException(status_code=400, detail=f"invalid trim: {trim_raw}")
    crop_raw = payload.get("crop")
    crop: dict[str, int] | None = None
    if crop_raw:
        try:
            cx = int(crop_raw["x"])
            cy = int(crop_raw["y"])
            cw = int(crop_raw["w"])
            ch = int(crop_raw["h"])
            if cw <= 0 or ch <= 0 or cx < 0 or cy < 0:
                raise ValueError("crop must have positive width/height and non-negative origin")
            if cx + cw > width or cy + ch > height:
                raise ValueError(f"crop {cx+cw}x{cy+ch} exceeds source {width}x{height}")
            crop = {"x": cx, "y": cy, "w": cw, "h": ch}
        except (TypeError, ValueError, KeyError) as e:
            raise HTTPException(status_code=400, detail=f"invalid crop: {e}")
    max_dim_raw = payload.get("max_dim")
    max_dim: int | None
    if max_dim_raw in (None, "", "source", 0, "0"):
        max_dim = None
    else:
        try:
            max_dim = int(max_dim_raw)
            if max_dim <= 0:
                max_dim = None
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail=f"invalid max_dim: {max_dim_raw}")
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out = DOWNLOADS_DIR / f"meme-maker-{stamp}.{fmt}"
    compose_video(src, width, height, captions, style, out,
                  fmt=fmt, gif_options=gif_options, max_dim=max_dim, trim=trim, crop=crop)
    touch_recent(video_id)
    return {"output_path": str(out), "filename": out.name, "format": fmt}

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

# ---------- main ----------
def main() -> None:
    import uvicorn
    url = f"http://localhost:{PORT}"
    if "--no-browser" not in sys.argv:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    print(f"meme-maker running at {url}")
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="info")

if __name__ == "__main__":
    main()

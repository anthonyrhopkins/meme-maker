// app state
const state = {
  video: null,        // { id, filename, width, height, duration }
  mode: "beforeafter",
  modeData: {},
  style: { fontSize: 110, stroke: 10 },
  format: "mp4",
  maxDim: 1280,  // matches the "720p" default in the UI
  gifOptions: { loop: "infinite", fade_from_black: 0, fade_to_black: 0 },
  trim: { start: 0, end: 0 },
  crop: { enabled: false, x: 0, y: 0, w: 0, h: 0, aspect: "free" },
};

// elements
const el = {
  fileInput: document.getElementById("fileInput"),
  uploadZone: document.getElementById("uploadZone"),
  recentList: document.getElementById("recentList"),
  videoStage: document.getElementById("videoStage"),
  preview: document.getElementById("preview"),
  overlayLayer: document.getElementById("overlayLayer"),
  editor: document.getElementById("editor"),
  modeBody: document.getElementById("modeBody"),
  modeTabs: document.querySelectorAll(".mode-tab"),
  fontSize: document.getElementById("fontSize"),
  fontSizeReadout: document.getElementById("fontSizeReadout"),
  strokeWidth: document.getElementById("strokeWidth"),
  strokeReadout: document.getElementById("strokeReadout"),
  renderBtn: document.getElementById("renderBtn"),
  renderStatus: document.getElementById("renderStatus"),
  playBtn: document.getElementById("playBtn"),
  seek: document.getElementById("seek"),
  timeReadout: document.getElementById("timeReadout"),
};

// upload handling
el.uploadZone.addEventListener("click", () => el.fileInput.click());
el.fileInput.addEventListener("change", e => {
  if (e.target.files[0]) uploadFile(e.target.files[0]);
});
["dragenter", "dragover"].forEach(ev =>
  el.uploadZone.addEventListener(ev, e => { e.preventDefault(); el.uploadZone.classList.add("dragover"); })
);
["dragleave", "drop"].forEach(ev =>
  el.uploadZone.addEventListener(ev, e => { e.preventDefault(); el.uploadZone.classList.remove("dragover"); })
);
el.uploadZone.addEventListener("drop", e => {
  if (e.dataTransfer.files[0]) uploadFile(e.dataTransfer.files[0]);
});

async function uploadFile(file) {
  el.uploadZone.querySelector(".upload-inner").innerHTML = '<div class="upload-icon">⏳</div><div>Uploading…</div>';
  const form = new FormData();
  form.append("file", file);
  try {
    const res = await fetch("/api/upload", { method: "POST", body: form });
    if (!res.ok) throw new Error((await res.json()).detail || "upload failed");
    const data = await res.json();
    loadVideo(data);
    await refreshRecent();
  } catch (e) {
    alert("Upload failed: " + e.message);
  } finally {
    el.uploadZone.querySelector(".upload-inner").innerHTML =
      '<div class="upload-icon">+</div><div>Drop video or click</div><div class="hint">.mp4 .mov .webm .mkv</div>';
  }
}

async function refreshRecent() {
  const res = await fetch("/api/recent");
  const items = await res.json();
  el.recentList.innerHTML = "";
  items.forEach(it => {
    const li = document.createElement("li");
    li.className = "recent-item";
    if (state.video && state.video.id === it.id) li.classList.add("active");
    li.innerHTML = `
      <img src="/api/thumb/${it.id}" alt="" onerror="this.style.opacity=0.2" />
      <div class="label" title="${escapeHtml(it.filename)}">${escapeHtml(it.filename)}</div>
      <button class="del" title="remove">×</button>
    `;
    li.querySelector(".label").addEventListener("click", () => loadVideo(it));
    li.querySelector("img").addEventListener("click", () => loadVideo(it));
    li.querySelector(".del").addEventListener("click", async e => {
      e.stopPropagation();
      if (!confirm("Remove this video from recents?")) return;
      await fetch(`/api/recent/${it.id}`, { method: "DELETE" });
      if (state.video && state.video.id === it.id) {
        state.video = null;
        el.preview.removeAttribute("src");
        el.videoStage.classList.add("empty");
        el.editor.hidden = true;
        el.renderBtn.disabled = true;
        el.playBtn.disabled = true;
      }
      await refreshRecent();
    });
    el.recentList.appendChild(li);
  });
}

function loadVideo(entry) {
  state.video = entry;
  state.modeData = {};
  state.duration = entry.duration;
  state.trim = { start: 0, end: entry.duration };
  Crop.reset(entry);
  state.crop.x = 0; state.crop.y = 0;
  state.crop.w = entry.width; state.crop.h = entry.height;
  el.preview.src = `/api/video/${entry.id}`;
  el.videoStage.classList.remove("empty");
  el.editor.hidden = false;
  el.renderBtn.disabled = false;
  el.playBtn.disabled = false;
  el.seek.max = entry.duration.toFixed(2);
  el.seek.value = 0;
  renderEditor();
  document.querySelectorAll(".recent-item").forEach(r => r.classList.remove("active"));
  refreshRecent();
}

// mode tabs
el.modeTabs.forEach(tab => {
  tab.addEventListener("click", () => {
    el.modeTabs.forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    state.mode = tab.dataset.mode;
    renderEditor();
  });
});

function renderEditor(forceRebuild = false) {
  el.modeBody.innerHTML = "";
  const renderer = ModeRenderers[state.mode];
  const body = renderer.render(state, (rebuild) => {
    if (rebuild) renderEditor();
    syncOverlays();
    syncTimeline();
  });
  el.modeBody.appendChild(body);
  syncOverlays();
  syncTimeline();
}

function syncTimeline() {
  if (!state.video) return;
  const refs = ModeRenderers[state.mode].toCaptionRefs(state);
  const captions = refs.map(r => r.cap);
  Timeline.render(captions, refs);
  Timeline.updatePlayhead(el.preview.currentTime || 0);
}

// preview overlays
function getCurrentCaptions() {
  if (!state.video) return [];
  return ModeRenderers[state.mode].toCaptions(state);
}

function captionOpacity(c, t) {
  if (t < c.start || t > c.end) return 0;
  const fadeIn = c.fade_in || 0;
  const fadeOut = c.fade_out || 0;
  if (fadeIn > 0 && t < c.start + fadeIn) {
    return (t - c.start) / fadeIn;
  }
  if (fadeOut > 0 && t > c.end - fadeOut) {
    return Math.max(0, (c.end - t) / fadeOut);
  }
  return 1;
}

function syncOverlays() {
  el.overlayLayer.innerHTML = "";
  if (!state.video) return;

  const stageW = el.videoStage.clientWidth || state.video.width;
  const scale = stageW / state.video.width;
  const fontPx = Math.max(10, state.style.fontSize * scale);
  const strokePx = Math.max(0.5, state.style.stroke * scale * 0.5);

  const t = el.preview.currentTime;
  getCurrentCaptions().forEach(c => {
    const div = document.createElement("div");
    div.className = `caption-overlay pos-${c.position}`;
    div.style.fontSize = fontPx + "px";
    div.style.webkitTextStroke = strokePx + "px black";
    div.textContent = c.text;
    const opacity = captionOpacity(c, t);
    if (opacity > 0) {
      div.classList.add("visible");
      div.style.opacity = opacity;
    }
    el.overlayLayer.appendChild(div);
  });
}

el.preview.addEventListener("timeupdate", () => {
  if (!state.video) return;
  el.seek.value = el.preview.currentTime;
  el.timeReadout.textContent = `${el.preview.currentTime.toFixed(2)} / ${state.video.duration.toFixed(2)}`;
  syncOverlays();
  Timeline.updatePlayhead(el.preview.currentTime);
});
el.preview.addEventListener("loadedmetadata", () => {
  el.seek.max = el.preview.duration.toFixed(2);
  el.timeReadout.textContent = `0.00 / ${el.preview.duration.toFixed(2)}`;
  syncOverlays();
  syncTimeline();
});
el.preview.addEventListener("play", () => {
  el.playBtn.classList.add("playing");
  startSmoothPreview();
});
el.preview.addEventListener("pause", () => {
  el.playBtn.classList.remove("playing");
  stopSmoothPreview();
});
function togglePlay() {
  if (!state.video) return;
  if (el.preview.paused) el.preview.play();
  else el.preview.pause();
}
el.playBtn.addEventListener("click", togglePlay);
// Space toggles playback unless the user is typing in an input
window.addEventListener("keydown", e => {
  if (e.code !== "Space") return;
  const tag = (document.activeElement && document.activeElement.tagName) || "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  e.preventDefault();
  togglePlay();
});
el.seek.addEventListener("input", () => {
  if (!state.video) return;
  el.preview.currentTime = parseFloat(el.seek.value);
});

// Smooth fade animation while playing — `timeupdate` only fires ~4x/sec so
// opacity steps are visible. Drive a rAF loop while playing.
let rafHandle = null;
function startSmoothPreview() {
  function tick() {
    syncOverlays();
    Timeline.updatePlayhead(el.preview.currentTime);
    rafHandle = requestAnimationFrame(tick);
  }
  if (!rafHandle) rafHandle = requestAnimationFrame(tick);
}
function stopSmoothPreview() {
  if (rafHandle) cancelAnimationFrame(rafHandle);
  rafHandle = null;
}

// style controls
el.fontSize.addEventListener("input", () => {
  state.style.fontSize = parseInt(el.fontSize.value, 10);
  el.fontSizeReadout.textContent = state.style.fontSize;
  syncOverlays();
});
el.strokeWidth.addEventListener("input", () => {
  state.style.stroke = parseInt(el.strokeWidth.value, 10);
  el.strokeReadout.textContent = state.style.stroke;
  syncOverlays();
});

window.addEventListener("resize", () => { syncOverlays(); syncTimeline(); });

// format toggle + GIF options
const gifOptionsEl = document.getElementById("gifOptions");
document.querySelectorAll(".format-toggle .fmt").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".format-toggle .fmt").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    state.format = btn.dataset.fmt;
    gifOptionsEl.hidden = state.format !== "gif";
  });
});

document.getElementById("resolution").addEventListener("change", e => {
  const v = e.target.value;
  state.maxDim = v ? parseInt(v, 10) : null;
});

document.getElementById("gifLoop").addEventListener("change", e => {
  state.gifOptions.loop = e.target.value;
});
const gifFadeIn = document.getElementById("gifFadeIn");
const gifFadeInReadout = document.getElementById("gifFadeInReadout");
gifFadeIn.addEventListener("input", () => {
  state.gifOptions.fade_from_black = parseFloat(gifFadeIn.value);
  gifFadeInReadout.textContent = state.gifOptions.fade_from_black.toFixed(2) + "s";
});
const gifFadeOut = document.getElementById("gifFadeOut");
const gifFadeOutReadout = document.getElementById("gifFadeOutReadout");
gifFadeOut.addEventListener("input", () => {
  state.gifOptions.fade_to_black = parseFloat(gifFadeOut.value);
  gifFadeOutReadout.textContent = state.gifOptions.fade_to_black.toFixed(2) + "s";
});

// render
el.renderBtn.addEventListener("click", async () => {
  if (!state.video) return;
  const captions = getCurrentCaptions();
  if (captions.length === 0) {
    setStatus("Add at least one caption first.", "err");
    return;
  }
  el.renderBtn.disabled = true;
  const hint = state.format === "gif" ? " (GIFs take longer, no audio)" : "";
  setStatus(`Rendering ${state.format.toUpperCase()}…${hint}`);
  try {
    const res = await fetch("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        video_id: state.video.id,
        format: state.format,
        max_dim: state.maxDim,
        trim: trimIsFullClip() ? null : { start: state.trim.start, end: state.trim.end },
        crop: state.crop.enabled ? {
          x: state.crop.x, y: state.crop.y,
          w: state.crop.w, h: state.crop.h,
        } : null,
        captions,
        style: {
          font_size: state.style.fontSize,
          stroke: state.style.stroke,
          color: "white",
          stroke_color: "black",
        },
        gif_options: state.format === "gif" ? state.gifOptions : undefined,
      }),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.detail || "render failed");
    }
    const data = await res.json();
    setStatus(`Saved: ${data.filename}`, "ok", data.output_path);
  } catch (e) {
    setStatus("Error: " + e.message, "err");
  } finally {
    el.renderBtn.disabled = false;
  }
});

function setStatus(msg, kind, path) {
  el.renderStatus.className = kind || "";
  if (path) {
    el.renderStatus.innerHTML = `${escapeHtml(msg)}<span class="path">${escapeHtml(path)}</span>
      <button type="button" id="copyBtn">copy path</button>`;
    document.getElementById("copyBtn").addEventListener("click", () => {
      navigator.clipboard.writeText(path);
      document.getElementById("copyBtn").textContent = "copied!";
    });
  } else {
    el.renderStatus.textContent = msg;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

function trimIsFullClip() {
  if (!state.video || !state.trim) return true;
  return state.trim.start <= 0.01 && state.trim.end >= state.video.duration - 0.01;
}

// timeline init — mid-drag (rebuild=false) only updates the preview overlays so
// the user sees the change instantly. On drag end (rebuild=true) we rebuild the
// editor form too so its numeric inputs reflect the new values.
Timeline.init(state, (rebuild) => {
  if (rebuild) renderEditor();
  else { syncOverlays(); syncTimeline(); }
});
Crop.init(state, () => {
  // Crop just needs preview sync (no editor rebuild)
});

el.preview.addEventListener("loadeddata", () => Crop.render());

// boot
refreshRecent();
renderEditor();

// Renders the timeline strip with caption blocks and handles drag-to-edit.

const Timeline = (() => {
  const POSITIONS = ["top", "middle", "bottom"];
  const SNAP = 0.1; // seconds
  let appState = null;
  let onChange = null;

  // onChange(rebuild) — pass true after drag ends so editor form rebuilds
  function init(state, callback) {
    appState = state;
    onChange = callback;
    const ruler = document.getElementById("timeRuler");
    ruler.addEventListener("click", e => {
      if (!appState.video) return;
      const rect = ruler.getBoundingClientRect();
      const pct = (e.clientX - rect.left) / rect.width;
      const t = pct * appState.video.duration;
      const preview = document.getElementById("preview");
      preview.currentTime = Math.max(0, Math.min(t, appState.video.duration));
    });
    // Trim handles
    document.querySelectorAll(".trim-handle").forEach(h => {
      h.addEventListener("pointerdown", e => startTrimDrag(e, h.dataset.edge));
    });
  }

  function startTrimDrag(e, edge) {
    e.preventDefault();
    e.stopPropagation();
    if (!appState.video) return;
    const dur = appState.video.duration;
    const stripRect = document.getElementById("timelineStrip").getBoundingClientRect();
    const trim = appState.trim;
    const origStart = trim.start;
    const origEnd = trim.end;
    const startX = e.clientX;
    function onMove(ev) {
      const dx = ev.clientX - startX;
      const dt = (dx / stripRect.width) * dur;
      if (edge === "left") {
        trim.start = clamp(snap(origStart + dt), 0, trim.end - SNAP);
      } else {
        trim.end = clamp(snap(origEnd + dt), trim.start + SNAP, dur);
      }
      syncTrimLayer();
      onChange && onChange(false);
    }
    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function syncTrimLayer() {
    if (!appState || !appState.video) return;
    const dur = appState.video.duration;
    const trim = appState.trim || { start: 0, end: dur };
    const startPct = (trim.start / dur) * 100;
    const endPct = (trim.end / dur) * 100;
    const layer = document.getElementById("trimLayer");
    if (!layer) return;
    layer.querySelector(".trim-dim.left").style.width = startPct + "%";
    layer.querySelector(".trim-dim.right").style.width = (100 - endPct) + "%";
    layer.querySelector(".trim-handle.left").style.left = startPct + "%";
    layer.querySelector(".trim-handle.right").style.left = endPct + "%";
  }

  function render(captions, captionRefs) {
    const tracks = document.getElementById("timelineTracks");
    tracks.innerHTML = "";
    if (!appState || !appState.video) return;
    const dur = appState.video.duration;

    POSITIONS.forEach(pos => {
      const track = document.createElement("div");
      track.className = "tl-track";
      track.dataset.pos = pos;
      const label = document.createElement("div");
      label.className = "tl-track-label";
      label.textContent = pos;
      track.appendChild(label);
      tracks.appendChild(track);
    });

    captions.forEach((cap, idx) => {
      const pos = cap.position || "top";
      const track = tracks.querySelector(`[data-pos="${pos}"]`);
      if (!track) return;
      const ref = captionRefs[idx];
      const block = makeBlock(cap, dur, ref);
      track.appendChild(block);
    });

    renderRuler(dur);
    syncTrimLayer();
  }

  function makeBlock(cap, dur, ref) {
    const block = document.createElement("div");
    block.className = `tl-block pos-${cap.position || "top"}`;
    const startPct = Math.max(0, cap.start / dur) * 100;
    const endPct = Math.min(1, cap.end / dur) * 100;
    block.style.left = startPct + "%";
    block.style.width = Math.max(0.5, endPct - startPct) + "%";

    const label = document.createElement("div");
    label.className = "tl-block-label";
    const span = (cap.end - cap.start).toFixed(1);
    label.textContent = (cap.text || "(empty)") + ` · ${span}s`;
    block.appendChild(label);

    if (cap.fade_in && cap.fade_in > 0 && cap.end > cap.start) {
      const fade = document.createElement("div");
      fade.className = "tl-fade in";
      const fadePct = (cap.fade_in / (cap.end - cap.start)) * 100;
      fade.style.width = Math.min(50, fadePct) + "%";
      block.appendChild(fade);
    }
    if (cap.fade_out && cap.fade_out > 0 && cap.end > cap.start) {
      const fade = document.createElement("div");
      fade.className = "tl-fade out";
      const fadePct = (cap.fade_out / (cap.end - cap.start)) * 100;
      fade.style.width = Math.min(50, fadePct) + "%";
      block.appendChild(fade);
    }

    const resizable = ref && ref.canResize !== false && typeof ref.update === "function";
    if (resizable) {
      if (!ref.frozenLeft) {
        const h = document.createElement("div");
        h.className = "tl-handle left";
        block.appendChild(h);
        h.addEventListener("pointerdown", e => startDrag(e, block, ref, dur, "left"));
      }
      if (!ref.frozenRight) {
        const h = document.createElement("div");
        h.className = "tl-handle right";
        block.appendChild(h);
        h.addEventListener("pointerdown", e => startDrag(e, block, ref, dur, "right"));
      }
      // Body drag only allowed when both edges are free (otherwise it'd violate a freeze)
      if (!ref.frozenLeft && !ref.frozenRight) {
        block.addEventListener("pointerdown", e => {
          if (e.target.classList.contains("tl-handle")) return;
          startDrag(e, block, ref, dur, "body");
        });
      }
    } else {
      block.style.cursor = "default";
    }

    return block;
  }

  function startDrag(e, block, ref, dur, mode) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const origStart = ref.cap.start;
    const origEnd = ref.cap.end;
    const stripRect = document.getElementById("timelineStrip").getBoundingClientRect();
    block.classList.add("dragging");

    function onMove(ev) {
      const dx = ev.clientX - startX;
      const dt = (dx / stripRect.width) * dur;
      let s = origStart, eend = origEnd;
      if (mode === "left") {
        s = clamp(snap(origStart + dt), 0, origEnd - SNAP);
      } else if (mode === "right") {
        eend = clamp(snap(origEnd + dt), origStart + SNAP, dur);
      } else if (mode === "body") {
        const span = origEnd - origStart;
        s = clamp(snap(origStart + dt), 0, dur - span);
        eend = s + span;
      }
      ref.cap.start = s;
      ref.cap.end = eend;
      ref.update(s, eend);
      onChange && onChange(false);
    }
    function onUp() {
      block.classList.remove("dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      onChange && onChange(true); // signal editor rebuild so numeric inputs update
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function renderRuler(dur) {
    const ruler = document.getElementById("timeRuler");
    ruler.innerHTML = "";
    if (!dur || dur <= 0) return;
    const target = dur / 6;
    const intervals = [0.5, 1, 2, 5, 10, 30, 60];
    let step = intervals[0];
    for (const v of intervals) { if (v <= target) step = v; }
    if (target > intervals[intervals.length - 1]) step = intervals[intervals.length - 1];
    for (let t = 0; t <= dur + 0.001; t += step) {
      const tick = document.createElement("div");
      tick.className = "tl-tick";
      tick.style.left = (t / dur * 100) + "%";
      ruler.appendChild(tick);
      const lbl = document.createElement("div");
      lbl.className = "tl-tick-label";
      lbl.style.left = (t / dur * 100) + "%";
      lbl.textContent = t.toFixed(t < 10 ? 1 : 0) + "s";
      ruler.appendChild(lbl);
    }
  }

  function updatePlayhead(t) {
    const playhead = document.getElementById("playhead");
    if (!appState || !appState.video) {
      playhead.style.display = "none";
      return;
    }
    playhead.style.display = "block";
    const pct = (t / appState.video.duration) * 100;
    playhead.style.left = `calc(${pct}% - 1px)`;
  }

  function clamp(v, min, max) { return Math.max(min, Math.min(v, max)); }
  function snap(v) { return Math.round(v / SNAP) * SNAP; }

  return { init, render, updatePlayhead, syncTrimLayer };
})();

window.Timeline = Timeline;

// Crop overlay rectangle on the video preview. Operates in source pixels in
// state, projects to preview pixels for display.

const Crop = (() => {
  let appState = null;
  let onChange = null;
  const ASPECTS = {
    free: null,
    "1:1": 1,
    "16:9": 16 / 9,
    "9:16": 9 / 16,
    "4:5": 4 / 5,
    "3:4": 3 / 4,
  };

  function init(state, callback) {
    appState = state;
    onChange = callback;
    document.getElementById("cropToggle").addEventListener("click", toggle);
    document.getElementById("cropAspect").addEventListener("change", e => {
      appState.crop.aspect = e.target.value;
      if (appState.crop.enabled) applyAspect();
    });
    document.getElementById("cropReset").addEventListener("click", () => {
      if (!appState.video) return;
      appState.crop.x = 0;
      appState.crop.y = 0;
      appState.crop.w = appState.video.width;
      appState.crop.h = appState.video.height;
      if (appState.crop.aspect && appState.crop.aspect !== "free") applyAspect();
      render();
      onChange && onChange();
    });
    document.querySelectorAll(".crop-handle").forEach(h => {
      h.addEventListener("pointerdown", e => startResize(e, h.dataset.edge));
    });
    document.getElementById("cropRect").addEventListener("pointerdown", e => {
      if (e.target.classList.contains("crop-handle")) return;
      startMove(e);
    });
    window.addEventListener("resize", render);
  }

  function toggle() {
    if (!appState.video) return;
    appState.crop.enabled = !appState.crop.enabled;
    const overlay = document.getElementById("cropOverlay");
    const aspect = document.getElementById("cropAspectWrap");
    const reset = document.getElementById("cropReset");
    const btn = document.getElementById("cropToggle");
    overlay.hidden = !appState.crop.enabled;
    aspect.hidden = !appState.crop.enabled;
    reset.hidden = !appState.crop.enabled;
    btn.classList.toggle("active", appState.crop.enabled);
    if (appState.crop.enabled) {
      // Initialize crop to full frame if not yet set
      if (!appState.crop.w || !appState.crop.h) {
        appState.crop.x = 0;
        appState.crop.y = 0;
        appState.crop.w = appState.video.width;
        appState.crop.h = appState.video.height;
      }
      if (appState.crop.aspect && appState.crop.aspect !== "free") applyAspect();
      render();
    }
    onChange && onChange();
  }

  function applyAspect() {
    const ratio = ASPECTS[appState.crop.aspect];
    if (!ratio) return;
    const c = appState.crop;
    const vw = appState.video.width;
    const vh = appState.video.height;
    // Anchor at current center; resize to fit aspect within video bounds
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    // Fit as large as possible at the target ratio within current width
    let w = c.w;
    let h = w / ratio;
    if (h > vh) { h = vh; w = h * ratio; }
    c.w = Math.round(w);
    c.h = Math.round(h);
    c.x = clamp(Math.round(cx - c.w / 2), 0, vw - c.w);
    c.y = clamp(Math.round(cy - c.h / 2), 0, vh - c.h);
  }

  function videoBoxInStage() {
    // Use the video element's bounding rect within #videoStage
    const vid = document.getElementById("preview");
    const stage = document.getElementById("videoStage");
    const vr = vid.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    return {
      left: vr.left - sr.left,
      top: vr.top - sr.top,
      width: vr.width,
      height: vr.height,
    };
  }

  function render() {
    if (!appState || !appState.video || !appState.crop.enabled) return;
    const c = appState.crop;
    const vw = appState.video.width;
    const vh = appState.video.height;
    const box = videoBoxInStage();
    const sx = box.width / vw;
    const sy = box.height / vh;
    const left = box.left + c.x * sx;
    const top = box.top + c.y * sy;
    const w = c.w * sx;
    const h = c.h * sy;
    const rect = document.getElementById("cropRect");
    rect.style.left = left + "px";
    rect.style.top = top + "px";
    rect.style.width = w + "px";
    rect.style.height = h + "px";
    // shades around the crop
    const overlay = document.getElementById("cropOverlay");
    const shadeT = overlay.querySelector(".crop-shade.top");
    const shadeR = overlay.querySelector(".crop-shade.right");
    const shadeB = overlay.querySelector(".crop-shade.bottom");
    const shadeL = overlay.querySelector(".crop-shade.left");
    shadeT.style.cssText = `left:${box.left}px; top:${box.top}px; width:${box.width}px; height:${top - box.top}px;`;
    shadeB.style.cssText = `left:${box.left}px; top:${top + h}px; width:${box.width}px; height:${box.top + box.height - (top + h)}px;`;
    shadeL.style.cssText = `left:${box.left}px; top:${top}px; width:${left - box.left}px; height:${h}px;`;
    shadeR.style.cssText = `left:${left + w}px; top:${top}px; width:${box.left + box.width - (left + w)}px; height:${h}px;`;
  }

  function startMove(e) {
    e.preventDefault();
    e.stopPropagation();
    const c = appState.crop;
    const startX = e.clientX, startY = e.clientY;
    const ox = c.x, oy = c.y;
    const box = videoBoxInStage();
    const sx = appState.video.width / box.width;
    const sy = appState.video.height / box.height;
    function onMove(ev) {
      const dx = (ev.clientX - startX) * sx;
      const dy = (ev.clientY - startY) * sy;
      c.x = clamp(Math.round(ox + dx), 0, appState.video.width - c.w);
      c.y = clamp(Math.round(oy + dy), 0, appState.video.height - c.h);
      render();
      onChange && onChange();
    }
    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startResize(e, edge) {
    e.preventDefault();
    e.stopPropagation();
    const c = appState.crop;
    const startX = e.clientX, startY = e.clientY;
    const ox = c.x, oy = c.y, ow = c.w, oh = c.h;
    const vw = appState.video.width, vh = appState.video.height;
    const box = videoBoxInStage();
    const sx = vw / box.width;
    const sy = vh / box.height;
    const ratio = ASPECTS[c.aspect];
    function onMove(ev) {
      const dx = (ev.clientX - startX) * sx;
      const dy = (ev.clientY - startY) * sy;
      let nx = ox, ny = oy, nw = ow, nh = oh;
      if (edge.includes("e")) nw = clamp(Math.round(ow + dx), 20, vw - ox);
      if (edge.includes("w")) {
        const newX = clamp(Math.round(ox + dx), 0, ox + ow - 20);
        nw = ow + (ox - newX);
        nx = newX;
      }
      if (edge.includes("s")) nh = clamp(Math.round(oh + dy), 20, vh - oy);
      if (edge.includes("n")) {
        const newY = clamp(Math.round(oy + dy), 0, oy + oh - 20);
        nh = oh + (oy - newY);
        ny = newY;
      }
      if (ratio) {
        // Lock aspect: derive height from width (or vice-versa) based on
        // which edge is active, keeping the rectangle within bounds.
        if (edge === "n" || edge === "s") {
          nw = Math.round(nh * ratio);
          if (nw > vw - nx) { nw = vw - nx; nh = Math.round(nw / ratio); }
        } else {
          nh = Math.round(nw / ratio);
          if (nh > vh - ny) { nh = vh - ny; nw = Math.round(nh * ratio); }
        }
        // Re-anchor for west/north edges so they stay glued to the cursor
        if (edge.includes("w") && (edge === "w" || edge === "nw" || edge === "sw")) {
          nx = clamp(ox + ow - nw, 0, vw - nw);
        }
        if (edge.includes("n") && (edge === "n" || edge === "nw" || edge === "ne")) {
          ny = clamp(oy + oh - nh, 0, vh - nh);
        }
      }
      c.x = nx; c.y = ny; c.w = nw; c.h = nh;
      render();
      onChange && onChange();
    }
    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function reset(video) {
    appState.crop.enabled = false;
    appState.crop.x = 0; appState.crop.y = 0;
    appState.crop.w = video ? video.width : 0;
    appState.crop.h = video ? video.height : 0;
    document.getElementById("cropOverlay").hidden = true;
    document.getElementById("cropAspectWrap").hidden = true;
    document.getElementById("cropReset").hidden = true;
    document.getElementById("cropToggle").classList.remove("active");
  }

  function clamp(v, min, max) { return Math.max(min, Math.min(v, max)); }

  return { init, render, reset };
})();

window.Crop = Crop;

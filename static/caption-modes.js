// Renders the editor body for each mode and produces the normalized caption list.
// Also exposes draggable caption refs for the timeline strip.

const ModeRenderers = {
  beforeafter: {
    init(state) {
      if (state.modeData.beforeafter) return state.modeData.beforeafter;
      const dur = state.duration || 10;
      state.modeData.beforeafter = {
        setup: "",
        punch: "",
        switchAt: Math.min(8, dur * 0.4),
        fade_in: 0,
        fade_out: 0,
      };
      return state.modeData.beforeafter;
    },
    render(state, onChange) {
      const data = this.init(state);
      const body = document.createElement("div");
      const dur = state.duration || 0;

      body.appendChild(field("Setup", textInput(data.setup, v => { data.setup = v; onChange(); })));
      body.appendChild(field("Punch", textInput(data.punch, v => { data.punch = v; onChange(); })));

      body.appendChild(slider("Switch", data.switchAt, 0, dur, 0.05, "s", v => {
        data.switchAt = v;
        onChange();
      }));
      body.appendChild(slider("Fade", data.fade_in, 0, 2, 0.05, "s", v => {
        data.fade_in = v;
        data.fade_out = v;
        onChange();
      }));

      return body;
    },
    toCaptions(state) {
      const d = state.modeData.beforeafter;
      if (!d) return [];
      const dur = state.duration || 0;
      const captions = [];
      if (d.setup) captions.push({
        text: d.setup, start: 0, end: d.switchAt, position: "top",
        fade_in: 0, fade_out: d.fade_out,
      });
      if (d.punch) captions.push({
        text: d.punch, start: d.switchAt, end: dur, position: "top",
        fade_in: d.fade_in, fade_out: 0,
      });
      return captions;
    },
    toCaptionRefs(state) {
      const d = state.modeData.beforeafter;
      if (!d) return [];
      const dur = state.duration || 0;
      const refs = [];
      if (d.setup) refs.push({
        cap: { text: d.setup, start: 0, end: d.switchAt, position: "top",
               fade_in: 0, fade_out: d.fade_out },
        update(s, e) { d.switchAt = e; },
        frozenLeft: true,
      });
      if (d.punch) refs.push({
        cap: { text: d.punch, start: d.switchAt, end: dur, position: "top",
               fade_in: d.fade_in, fade_out: 0 },
        update(s, e) { d.switchAt = s; },
        frozenRight: true,
      });
      return refs;
    },
  },

  topbottom: {
    init(state) {
      if (state.modeData.topbottom) return state.modeData.topbottom;
      state.modeData.topbottom = {
        top: "", bottom: "", fade_in: 0.3, fade_out: 0.3,
      };
      return state.modeData.topbottom;
    },
    render(state, onChange) {
      const data = this.init(state);
      const body = document.createElement("div");
      body.appendChild(field("Top", textInput(data.top, v => { data.top = v; onChange(); })));
      body.appendChild(field("Bottom", textInput(data.bottom, v => { data.bottom = v; onChange(); })));
      body.appendChild(slider("Fade", data.fade_in, 0, 2, 0.05, "s", v => {
        data.fade_in = v;
        data.fade_out = v;
        onChange();
      }));
      return body;
    },
    toCaptions(state) {
      const d = state.modeData.topbottom;
      if (!d) return [];
      const dur = state.duration || 0;
      const out = [];
      if (d.top) out.push({
        text: d.top, start: 0, end: dur, position: "top",
        fade_in: d.fade_in, fade_out: d.fade_out,
      });
      if (d.bottom) out.push({
        text: d.bottom, start: 0, end: dur, position: "bottom",
        fade_in: d.fade_in, fade_out: d.fade_out,
      });
      return out;
    },
    toCaptionRefs(state) {
      // Top/Bottom captions span the whole video — not draggable.
      const d = state.modeData.topbottom;
      if (!d) return [];
      const dur = state.duration || 0;
      const refs = [];
      if (d.top) refs.push({
        cap: { text: d.top, start: 0, end: dur, position: "top",
               fade_in: d.fade_in, fade_out: d.fade_out },
        canResize: false,
      });
      if (d.bottom) refs.push({
        cap: { text: d.bottom, start: 0, end: dur, position: "bottom",
               fade_in: d.fade_in, fade_out: d.fade_out },
        canResize: false,
      });
      return refs;
    },
  },

  timeline: {
    init(state) {
      if (state.modeData.timeline) return state.modeData.timeline;
      const dur = state.duration || 10;
      state.modeData.timeline = {
        items: [{
          text: "", start: 0, end: Math.min(5, dur),
          position: "top", fade_in: 0.2, fade_out: 0.2,
        }],
      };
      return state.modeData.timeline;
    },
    render(state, onChange) {
      const data = this.init(state);
      const body = document.createElement("div");
      const dur = state.duration || 0;

      data.items.forEach((item, idx) => {
        const row = document.createElement("div");
        row.className = "timeline-row";
        const t = document.createElement("input");
        t.type = "text";
        t.value = item.text;
        t.placeholder = "caption text";
        t.addEventListener("input", () => { item.text = t.value; onChange(); });
        const s = document.createElement("input");
        s.type = "number"; s.step = "0.1"; s.min = "0"; s.max = dur;
        s.value = item.start.toFixed(2);
        s.addEventListener("input", () => { item.start = parseFloat(s.value) || 0; onChange(); });
        const e = document.createElement("input");
        e.type = "number"; e.step = "0.1"; e.min = "0"; e.max = dur;
        e.value = item.end.toFixed(2);
        e.addEventListener("input", () => { item.end = parseFloat(e.value) || 0; onChange(); });
        const p = document.createElement("select");
        ["top", "middle", "bottom"].forEach(opt => {
          const o = document.createElement("option");
          o.value = opt; o.textContent = opt;
          if (item.position === opt) o.selected = true;
          p.appendChild(o);
        });
        p.addEventListener("change", () => { item.position = p.value; onChange(); });
        const del = document.createElement("button");
        del.className = "del";
        del.textContent = "×";
        del.title = "remove";
        del.addEventListener("click", () => {
          data.items.splice(idx, 1);
          onChange(true);
        });
        row.append(t, s, e, p, del);
        body.appendChild(row);

        const fadeRow = document.createElement("div");
        fadeRow.className = "fade-row";
        fadeRow.appendChild(smallSlider("fade in", item.fade_in || 0, 0, 2, 0.05, v => { item.fade_in = v; onChange(); }));
        fadeRow.appendChild(smallSlider("fade out", item.fade_out || 0, 0, 2, 0.05, v => { item.fade_out = v; onChange(); }));
        body.appendChild(fadeRow);
      });

      const add = document.createElement("button");
      add.className = "add-caption";
      add.textContent = "+ Add caption";
      add.addEventListener("click", () => {
        const last = data.items[data.items.length - 1];
        const start = last ? last.end : 0;
        const end = Math.min(start + 3, dur);
        data.items.push({
          text: "", start, end, position: "top",
          fade_in: 0.2, fade_out: 0.2,
        });
        onChange(true);
      });
      body.appendChild(add);

      return body;
    },
    toCaptions(state) {
      const d = state.modeData.timeline;
      if (!d) return [];
      return d.items.filter(it => it.text).map(it => ({
        text: it.text,
        start: parseFloat(it.start) || 0,
        end: parseFloat(it.end) || 0,
        position: it.position || "top",
        fade_in: parseFloat(it.fade_in) || 0,
        fade_out: parseFloat(it.fade_out) || 0,
      }));
    },
    toCaptionRefs(state) {
      const d = state.modeData.timeline;
      if (!d) return [];
      return d.items.map(item => ({
        cap: {
          text: item.text || "(empty)",
          start: parseFloat(item.start) || 0,
          end: parseFloat(item.end) || 0,
          position: item.position || "top",
          fade_in: parseFloat(item.fade_in) || 0,
          fade_out: parseFloat(item.fade_out) || 0,
        },
        update(s, e) { item.start = s; item.end = e; },
      }));
    },
  },
};

function field(label, input) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const lbl = document.createElement("label");
  lbl.textContent = label;
  wrap.append(lbl, input);
  return wrap;
}

function textInput(value, onInput) {
  const inp = document.createElement("input");
  inp.type = "text";
  inp.value = value || "";
  inp.addEventListener("input", () => onInput(inp.value));
  return inp;
}

function slider(label, value, min, max, step, unit, onInput) {
  const wrap = document.createElement("div");
  wrap.className = "timestamp-field";
  const lbl = document.createElement("label");
  lbl.textContent = label;
  const inp = document.createElement("input");
  inp.type = "range";
  inp.min = min; inp.max = max; inp.step = step;
  inp.value = value;
  const readout = document.createElement("span");
  readout.textContent = value.toFixed(2) + unit;
  inp.addEventListener("input", () => {
    const v = parseFloat(inp.value);
    readout.textContent = v.toFixed(2) + unit;
    onInput(v);
  });
  wrap.append(lbl, inp, readout);
  return wrap;
}

function smallSlider(label, value, min, max, step, onInput) {
  const wrap = document.createElement("label");
  wrap.className = "fade-slider";
  wrap.innerHTML = `<span>${label}</span>`;
  const inp = document.createElement("input");
  inp.type = "range";
  inp.min = min; inp.max = max; inp.step = step;
  inp.value = value;
  const readout = document.createElement("span");
  readout.className = "readout";
  readout.textContent = value.toFixed(2) + "s";
  inp.addEventListener("input", () => {
    const v = parseFloat(inp.value);
    readout.textContent = v.toFixed(2) + "s";
    onInput(v);
  });
  wrap.append(inp, readout);
  return wrap;
}

window.ModeRenderers = ModeRenderers;

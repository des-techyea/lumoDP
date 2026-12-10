/* DPtoolkit — UI kit: DOM helper, buttons, tooltips, toasts, dialogs, menus, progress, form controls. */
(function () {
  "use strict";
  const L = window.DPtoolkit;
  const { icon } = L.icons;

  /* ------------------------------------------------------------ DOM */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
        else if (k === "html") el.innerHTML = v;
        else if (k === "tip") el.setAttribute("data-tip", v);
        else if (k === "dataset") Object.assign(el.dataset, v);
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (v === true) el.setAttribute(k, "");
        else el.setAttribute(k, v);
      }
    }
    append(el, children);
    return el;
  }
  function append(el, children) {
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  function ico(name, size) { const s = document.createElement("span"); s.className = "i"; s.innerHTML = icon(name, size); return s; }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  /* ------------------------------------------------------------ async actions */
  /** Runs an async action with busy state on the element and a friendly error toast. */
  async function action(el, label, fn) {
    if (el && el.classList.contains("busy")) return;
    if (el) el.classList.add("busy");
    L.bus.emit("op:start", label);
    try { return await fn(); }
    catch (e) {
      if (!e || !e.cancelled) toast(e && e.message ? e.message : String(e), { type: e && e.code === "NO_SELECTION" || e && e.code === "NO_COMP" ? "info" : "error", title: e && e.code === "NO_SELECTION" ? "Nothing selected" : e && e.code === "NO_COMP" ? "No composition" : label + " failed" });
      if (e && !["NO_SELECTION", "NO_COMP", "NO_KEYS"].includes(e.code)) L.log.warn(label, e && e.message);
      return undefined;
    } finally {
      if (el) el.classList.remove("busy");
      L.bus.emit("op:end", label);
    }
  }

  function button(o) {
    const cls = ["btn", o.kind ? "btn-" + o.kind : "", o.class || "", o.icon && !o.label ? "icon-only" : ""].join(" ").trim();
    const b = h("button", { class: cls, tip: o.tip, type: "button", disabled: o.disabled, "aria-label": o.tip || o.label },
      o.icon ? ico(o.icon, o.iconSize || 16) : null,
      o.label ? h("span", { class: "lbl" }, o.label) : null,
      o.kbd ? h("kbd", null, o.kbd) : null);
    if (o.onClick) b.addEventListener("click", (ev) => action(b, o.busyLabel || o.label || o.tip || "Action", () => o.onClick(ev, b)));
    if (o.requires) b.dataset.requires = o.requires;
    return b;
  }

  /* ------------------------------------------------------------ tooltips */
  const tip = h("div", { class: "tooltip", role: "tooltip" });
  let tipTimer = null, tipTarget = null;
  function showTip(target) {
    const text = target.getAttribute("data-tip");
    if (!text || document.body.classList.contains("dragging")) return;
    tip.textContent = text;
    tip.classList.add("show");
    const r = target.getBoundingClientRect(), tr = tip.getBoundingClientRect();
    let top = r.bottom + 6, left = r.left + r.width / 2 - tr.width / 2;
    if (top + tr.height > window.innerHeight - 4) top = r.top - tr.height - 6;
    left = Math.max(6, Math.min(left, window.innerWidth - tr.width - 6));
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  document.addEventListener("mouseover", (e) => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (t === tipTarget) return;
    tipTarget = t; clearTimeout(tipTimer); tip.classList.remove("show");
    if (t) tipTimer = setTimeout(() => showTip(t), 480);
  });
  document.addEventListener("mousedown", () => { clearTimeout(tipTimer); tip.classList.remove("show"); });

  /* ------------------------------------------------------------ toasts */
  const toasts = h("div", { class: "toasts", "aria-live": "polite" });
  function toast(message, o = {}) {
    const type = o.type || "info";
    if (type === "error" && L.report) {
      L.report.noteError(o.title, message);
      if (!o.action) o = Object.assign({}, o, { action: { label: "Report", fn: () => L.report.open({ error: (o.title ? o.title + ": " : "") + message }) } });
    }
    const iconName = { success: "check", error: "warning", warning: "warning", info: "info" }[type] || "info";
    const t = h("div", { class: `toast toast-${type}` },
      h("div", { class: "toast-ico" }, ico(iconName, 15)),
      h("div", { class: "toast-body" },
        o.title ? h("div", { class: "toast-title" }, o.title) : null,
        h("div", { class: "toast-msg" }, message),
        o.detail ? h("div", { class: "toast-detail" }, o.detail) : null,
        o.action ? h("button", { class: "toast-action", onClick: () => { dismiss(); action(null, o.action.label, async () => o.action.fn()); } }, o.action.label) : null),
      h("button", { class: "toast-x", "aria-label": "Dismiss", onClick: () => dismiss() }, ico("close", 12)));
    toasts.appendChild(t);
    requestAnimationFrame(() => t.classList.add("in"));
    let timer = null;
    const dur = o.duration != null ? o.duration : type === "error" ? 8000 : 3800;
    function dismiss() { clearTimeout(timer); t.classList.remove("in"); t.classList.add("out"); setTimeout(() => t.remove(), 260); }
    if (dur > 0) {
      timer = setTimeout(dismiss, dur);
      t.addEventListener("mouseenter", () => clearTimeout(timer));
      t.addEventListener("mouseleave", () => { timer = setTimeout(dismiss, 1800); });
    }
    while (toasts.children.length > 4) toasts.firstChild.remove();
    return { dismiss };
  }

  /* ------------------------------------------------------------ dialogs */
  const layer = h("div", { class: "overlay" });
  function dialog(o) {
    let closer = null;
    const promise = new Promise((resolve) => {
      let closed = false;
      const close = (v) => {
        if (closed) return;
        closed = true;
        card.classList.remove("in"); back.classList.remove("in");
        document.removeEventListener("keydown", onKey, true);
        setTimeout(() => back.remove(), 200);
        resolve(v);
      };
      const actions = (o.actions || [{ label: "OK", primary: true, value: true }]).map((a) =>
        h("button", { class: `btn ${a.primary ? "btn-primary" : a.danger ? "btn-danger" : "btn-ghost"}`, type: "button",
          onClick: () => { if (a.validate && !a.validate()) return; close(typeof a.value === "function" ? a.value() : a.value); } }, a.label));
      const card = h("div", { class: "dialog " + (o.class || ""), role: "dialog", "aria-modal": "true" },
        o.title ? h("div", { class: "dialog-title" }, o.icon ? ico(o.icon, 16) : null, o.title) : null,
        o.body ? h("div", { class: "dialog-body" }, typeof o.body === "string" ? h("p", null, o.body) : o.body) : null,
        h("div", { class: "dialog-actions" + (actions.length >= 4 ? " many" : "") }, actions));
      const back = h("div", { class: "dialog-back", onMousedown: (e) => { if (e.target === back && o.dismissable !== false) close(o.cancelValue === undefined ? null : o.cancelValue); } }, card);
      const onKey = (e) => {
        if (e.key === "Escape" && o.dismissable !== false) { e.stopPropagation(); close(o.cancelValue === undefined ? null : o.cancelValue); }
        if (e.key === "Enter" && !(e.target && e.target.tagName === "TEXTAREA")) {
          const p = actions.find((b) => b.classList.contains("btn-primary") || b.classList.contains("btn-danger"));
          if (p) { e.preventDefault(); p.click(); }
        }
      };
      closer = close;
      document.addEventListener("keydown", onKey, true);
      layer.appendChild(back);
      requestAnimationFrame(() => { back.classList.add("in"); card.classList.add("in"); const f = card.querySelector("input,select,textarea") || actions[actions.length - 1]; if (f) f.focus(); if (f && f.select) f.select(); });
    });
    promise.close = (v) => closer && closer(v);
    return promise;
  }
  const confirm = (title, message, o = {}) => dialog({ title, icon: o.icon || (o.danger ? "warning" : "info"), body: message,
    actions: [{ label: o.cancel || "Cancel", value: false }, { label: o.ok || "OK", primary: !o.danger, danger: !!o.danger, value: true }] }).then((v) => !!v);
  function prompt(title, o = {}) {
    const input = h("input", { class: "input", type: "text", value: o.value || "", placeholder: o.placeholder || "", spellcheck: "false" });
    const body = h("div", { class: "field" }, o.label ? h("label", null, o.label) : null, input, o.hint ? h("div", { class: "hint" }, o.hint) : null);
    return dialog({ title, body, actions: [{ label: "Cancel", value: null }, { label: o.ok || "Save", primary: true, value: () => input.value.trim() || null }] });
  }

  /* ------------------------------------------------------------ context menus */
  let openMenu = null;
  function menu(anchor, items) {
    closeMenu();
    const m = h("div", { class: "menu", role: "menu" });
    for (const it of items) {
      if (!it) continue;
      if (it.divider) { m.appendChild(h("div", { class: "menu-sep" })); continue; }
      if (it.header) { m.appendChild(h("div", { class: "menu-head" }, it.header)); continue; }
      const row = h("button", { class: `menu-item ${it.danger ? "danger" : ""}`, type: "button", disabled: it.disabled, role: "menuitem" },
        h("span", { class: "menu-ico" }, it.checked ? ico("check", 14) : it.icon ? ico(it.icon, 14) : null),
        h("span", { class: "menu-lbl" }, it.label),
        it.hint ? h("span", { class: "menu-hint" }, it.hint) : null);
      row.addEventListener("click", () => { closeMenu(); if (it.fn) action(null, it.label, it.fn); });
      m.appendChild(row);
    }
    layer.appendChild(m);
    let x, y;
    if (anchor && anchor.getBoundingClientRect) { const r = anchor.getBoundingClientRect(); x = r.left; y = r.bottom + 4; }
    else { x = anchor.x; y = anchor.y; }
    const mr = m.getBoundingClientRect();
    if (x + mr.width > window.innerWidth - 6) x = window.innerWidth - mr.width - 6;
    if (y + mr.height > window.innerHeight - 6) y = Math.max(6, y - mr.height - (anchor.getBoundingClientRect ? anchor.getBoundingClientRect().height + 8 : 0));
    // left/top (not transform): the pop-in animation animates transform and would otherwise move the menu to the corner
    m.style.left = Math.round(Math.max(6, x)) + "px";
    m.style.top = Math.round(y) + "px";
    requestAnimationFrame(() => m.classList.add("in"));
    openMenu = m;
    setTimeout(() => document.addEventListener("mousedown", outside, true), 0);
    function outside(e) { if (!m.contains(e.target)) closeMenu(); }
    m._outside = outside;
    return m;
  }
  function closeMenu() {
    if (!openMenu) return;
    document.removeEventListener("mousedown", openMenu._outside, true);
    const m = openMenu; openMenu = null; m.remove();
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

  /* ------------------------------------------------------------ controls */
  function toggle(value, onChange, o = {}) {
    const el = h("button", { class: "switch" + (value ? " on" : ""), type: "button", role: "switch", "aria-checked": String(!!value), tip: o.tip, disabled: o.disabled },
      h("span", { class: "knob" }));
    el.addEventListener("click", () => { value = !value; el.classList.toggle("on", value); el.setAttribute("aria-checked", String(value)); onChange(value); });
    el.set = (v) => { value = !!v; el.classList.toggle("on", value); };
    return el;
  }
  function checkbox(label, value, onChange, o = {}) {
    const box = h("span", { class: "check-box" }, ico("check", 12));
    const el = h("label", { class: "check" + (value ? " on" : ""), tip: o.tip }, box, h("span", null, label));
    el.addEventListener("click", (e) => { e.preventDefault(); value = !value; el.classList.toggle("on", value); onChange(value); });
    el.set = (v) => { value = !!v; el.classList.toggle("on", value); };
    return el;
  }
  // layout changes happen in the next frame, never inside the observer callback (that would loop)
  let rowQueue = new Set(), rowRaf = 0;
  const rowObserver = window.ResizeObserver ? new ResizeObserver((entries) => {
    for (const en of entries) rowQueue.add(en.target);
    if (!rowRaf) rowRaf = requestAnimationFrame(flushRows);
  }) : null;
  function flushRows() {
    rowRaf = 0;
    const list = Array.from(rowQueue); rowQueue = new Set();
    for (const en of list.map((target) => ({ target }))) {
      if (!en.target.isConnected) continue;
      const el = en.target, kids = el.children;
      if (el.classList.contains("mo-seg") || el.classList.contains("cap-looks")) balance(el);
      const multi = kids.length > 1 && kids[kids.length - 1].offsetTop - kids[0].offsetTop > 4;
      if (multi !== el.classList.contains("multi")) el.classList.toggle("multi", multi);
    }
  }
  /** Full-width option grids: as many columns as fit, then even rows (6 options → 3 + 3, never 4 + 2). */
  function balance(el) {
    const kids = Array.from(el.children), n = kids.length;
    if (!n) return;
    let need = 0;
    for (const k of kids) { const s = k.querySelector("span") || k; need = Math.max(need, s.scrollWidth + 22); }
    const width = el.clientWidth - 4;
    let cols = Math.max(1, Math.min(n, Math.floor((width + 2) / (need + 2))));
    const rows = Math.ceil(n / cols);
    cols = Math.ceil(n / rows);
    const v = `repeat(${cols}, minmax(0, 1fr))`;
    if (el.style.gridTemplateColumns !== v) el.style.gridTemplateColumns = v;
  }
  function watchRows(el) { if (rowObserver) rowObserver.observe(el); }
  function segmented(options, value, onChange, o = {}) {
    const el = h("div", { class: "seg " + (o.class || ""), role: "tablist" });
    const btns = options.map((op) => {
      const b = h("button", { class: "seg-btn" + (op.value === value ? " on" : ""), type: "button", tip: op.tip }, op.icon ? ico(op.icon, 14) : null, op.label ? h("span", null, op.label) : null);
      b.addEventListener("click", () => { value = op.value; btns.forEach((x) => x.classList.toggle("on", x === b)); onChange(op.value); });
      el.appendChild(b);
      return b;
    });
    // When the options don't fit on one line they wrap; a pill shape can't hold two rows (the
    // corners cut into the first and last option), so a wrapped control becomes a rounded box.
    watchRows(el);
    el.set = (v) => { value = v; btns.forEach((b, i) => b.classList.toggle("on", options[i].value === v)); };
    return el;
  }
  function select(options, value, onChange, o = {}) {
    const s = h("select", { class: "select " + (o.class || ""), tip: o.tip, disabled: o.disabled });
    for (const op of options) s.appendChild(h("option", { value: op.value, selected: op.value === value }, op.label));
    s.addEventListener("change", () => onChange(s.value));
    return h("div", { class: "select-wrap" }, s, ico("chevronDown", 12));
  }
  function slider(o) {
    const input = h("input", { type: "range", class: "slider", min: o.min, max: o.max, step: o.step || 1, value: o.value });
    const out = h("span", { class: "slider-val" }, o.format ? o.format(o.value) : o.value);
    const paint = () => { const p = (input.value - o.min) / (o.max - o.min) * 100; input.style.setProperty("--p", p + "%"); };
    input.addEventListener("input", () => { out.textContent = o.format ? o.format(+input.value) : input.value; paint(); o.onInput && o.onInput(+input.value); });
    input.addEventListener("change", () => o.onChange && o.onChange(+input.value));
    paint();
    return h("div", { class: "slider-row" }, o.label ? h("span", { class: "slider-lbl" }, o.label) : null, input, out);
  }
  function progress(o = {}) {
    const bar = h("div", { class: "progress-fill" });
    const label = h("span", { class: "progress-label" }, o.label || "");
    const pct = h("span", { class: "progress-pct" }, "");
    const el = h("div", { class: "progress" + (o.compact ? " compact" : "") }, h("div", { class: "progress-meta" }, label, pct), h("div", { class: "progress-track" }, bar));
    el.set = (fraction, text, detail) => {
      if (text != null) label.textContent = text;
      if (fraction == null || !isFinite(fraction)) { el.classList.add("indeterminate"); bar.style.width = ""; pct.textContent = detail || ""; }
      else { el.classList.remove("indeterminate"); const f = Math.max(0, Math.min(1, fraction)); bar.style.width = (f * 100).toFixed(1) + "%"; pct.textContent = detail || Math.round(f * 100) + "%"; }
    };
    return el;
  }
  /** Collapse or expand a section; the body's height glides with a soft spring (Apple-style), unless motion is reduced. */
  function foldSection(el) {
    const body = el.querySelector(":scope > .section-body");
    const willClose = !el.classList.contains("collapsed");
    if (!body || !body.animate || (L.motion && L.motion.reduced())) { el.classList.toggle("collapsed", willClose); return; }
    if (body._fold) { body._fold.cancel(); body._fold = null; }
    el.classList.remove("collapsed");
    const h = body.scrollHeight;
    const open = [{ height: "0px", opacity: 0, transform: "translateY(-4px)" }, { height: h + "px", opacity: 1, transform: "none" }];
    body.style.overflow = "hidden";
    const a = body.animate(willClose ? open.slice().reverse() : open, { duration: willClose ? 240 : 420, easing: willClose ? "cubic-bezier(.4, 0, .2, 1)" : "cubic-bezier(.22, 1.12, .36, 1)" });
    body._fold = a;
    if (willClose) el.classList.add("collapsing");
    // the final state is committed by a timer as well, so it never hangs if the animation's end event is skipped
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(t); body.style.overflow = ""; if (body._fold === a) body._fold = null; el.classList.remove("collapsing"); el.classList.toggle("collapsed", willClose); };
    const t = setTimeout(finish, (willClose ? 240 : 420) + 60);
    a.onfinish = finish;
    a.oncancel = () => { done = true; clearTimeout(t); body.style.overflow = ""; el.classList.remove("collapsing"); };
  }

  function section(title, o = {}, ...children) {
    const head = h("div", { class: "section-head" }, h("div", { class: "section-title" }, o.icon ? ico(o.icon, 13) : null, title), o.actions ? h("div", { class: "section-actions" }, o.actions) : null);
    const body = h("div", { class: "section-body" }, children);
    const el = h("section", { class: "section " + (o.class || "") }, head, body);
    if (o.collapsible) {
      const key = "ui.collapsed." + o.collapsible;
      if (L.store.get(key)) el.classList.add("collapsed");
      head.classList.add("clickable");
      head.addEventListener("click", (e) => { if (e.target.closest(".section-actions")) return; foldSection(el); L.store.set(key, el.classList.contains("collapsed")); });
      head.insertBefore(ico("chevronDown", 12), head.firstChild).classList.add("chev");
    }
    el.body = body;
    return el;
  }
  function empty(iconName, title, text, actions) {
    return h("div", { class: "empty" }, h("div", { class: "empty-ico" }, ico(iconName, 22)), h("div", { class: "empty-title" }, title), text ? h("div", { class: "empty-text" }, text) : null, actions ? h("div", { class: "empty-actions" }, actions) : null);
  }
  function formatBytes(n) { if (!n) return "0 B"; const u = ["B", "KB", "MB", "GB"]; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0) + " " + u[i]; }
  function formatTime(s) { if (!isFinite(s)) return "–"; s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60); return m ? `${m}m ${s % 60}s` : `${s}s`; }

  function mount() { document.body.appendChild(layer); document.body.appendChild(toasts); document.body.appendChild(tip); }

  L.ui = { h, append, ico, clear, esc, action, button, toast, dialog, confirm, prompt, menu, closeMenu, toggle, checkbox, segmented, select, slider, progress, section, empty, formatBytes, formatTime, mount, watchRows };
})();

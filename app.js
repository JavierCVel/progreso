(() => {
  "use strict";

  const STORAGE_KEYS = {
    LOCAL_SESSIONS: "pg_local_sessions_v1",
    DELETED_IDS: "pg_deleted_ids_v1",
    CACHED_BASE: "pg_cached_base_v1",
    DRAFT: "pg_draft_session_v1",
    THEME: "pg_theme_v1",
    GH_CONFIG: "pg_gh_config_v1",
  };

  const MONTHS_ES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const DAYS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

  const state = {
    baseSessions: [],
    localSessions: [],
    deletedIds: new Set(),
    draft: null,
    editingSessionId: null,
    activeView: "registrar",
    progressExercise: "",
    progressGym: "all",
    progressRange: "all",
    chartMetric: "both",
    historyLimit: 25,
    syncStatus: "idle", // "idle" | "syncing" | "synced" | "pending" | "error"
    timer: {
      preset: 120,
      remaining: 120,
      running: false,
      endAt: null,
      intervalId: null,
    },
  };

  /* ==========================================================================
     Utilities
     ========================================================================== */

  const $ = (id) => document.getElementById(id);

  function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function nowHHMM() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }

  function parseISODate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function formatDateHuman(iso) {
    const dt = parseISODate(iso);
    return `${DAYS_ES[dt.getDay()]} ${dt.getDate()} ${MONTHS_ES[dt.getMonth()]} ${dt.getFullYear()}`;
  }

  function formatShortDate(iso) {
    const dt = parseISODate(iso);
    return `${dt.getDate()} ${MONTHS_ES[dt.getMonth()]} ${String(dt.getFullYear()).slice(2)}`;
  }

  function formatWeight(w) {
    if (w === null || w === undefined || Number.isNaN(Number(w))) return "—";
    const num = Number(w);
    return Number.isInteger(num) ? String(num) : String(num).replace(".", ",");
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeText(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  // ISO Week key ("YYYY-Www") and Monday date
  function getISOWeekInfo(isoDate) {
    const dt = parseISODate(isoDate);
    const utc = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
    const dayNum = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((utc - yearStart) / 86400000 + 1) / 7);
    const isoYear = utc.getUTCFullYear();

    // Compute Monday of this ISO week in local date
    const monday = parseISODate(isoDate);
    const dow = (monday.getDay() + 6) % 7;
    monday.setDate(monday.getDate() - dow);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);

    const key = `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
    const shortLabel = `S${String(weekNo).padStart(2, "0")} ${MONTHS_ES[monday.getMonth()]}'${String(isoYear).slice(2)}`;
    const rangeLabel = `${monday.getDate()} ${MONTHS_ES[monday.getMonth()]} – ${sunday.getDate()} ${MONTHS_ES[sunday.getMonth()]} ${sunday.getFullYear()}`;
    return { key, weekNo, isoYear, monday, shortLabel, rangeLabel };
  }

  // Formats sets array back into user's native WhatsApp shorthand: "(15+15+13)x7,5" or "5x100 + (8+8)x80"
  function formatSetsShorthand(sets) {
    if (!sets || sets.length === 0) return "sin carga";
    const groups = [];
    for (const s of sets) {
      const r = s.reps;
      const w = s.weight;
      if (r === null || r === undefined) {
        groups.push({ reps: [null], weight: w });
        continue;
      }
      const prev = groups[groups.length - 1];
      if (prev && prev.weight === w && prev.reps[0] !== null) {
        prev.reps.push(r);
      } else {
        groups.push({ reps: [r], weight: w });
      }
    }
    return groups
      .map((g) => {
        if (g.reps[0] === null) {
          return g.weight !== null && g.weight !== undefined ? `${formatWeight(g.weight)} kg` : "hecho";
        }
        const repPart = g.reps.length > 1 ? `(${g.reps.join("+")})` : `${g.reps[0]}`;
        if (g.weight === null || g.weight === undefined) return `${repPart} reps`;
        return `${repPart}x${formatWeight(g.weight)}`;
      })
      .join(" + ");
  }

  function formatSessionAsWhatsApp(session) {
    const lines = [];
    if (session.gym) lines.push(session.gym);
    if (session.tag) lines.push(session.tag);
    for (const ex of session.exercises) {
      if (ex.sets && ex.sets.length > 0) {
        lines.push(`${formatSetsShorthand(ex.sets)} ${ex.name.toLowerCase()}`);
      } else {
        lines.push(ex.name.toLowerCase());
      }
    }
    return lines.join("\n");
  }

  // Parses user's WhatsApp shorthand like "5x100 + (8+8)x80" or "(15+15+13)x7,5" into sets
  function parseQuickSetInput(expr) {
    const cleaned = expr.trim().replace(/[×X*]/g, "x");
    if (!cleaned) return [];
    const sets = [];
    const blocks = cleaned.split(/\s*\+\s*(?![^()]*\))/);
    for (const rawBlock of blocks) {
      const block = rawBlock.trim();
      const grp = block.match(/^\(\s*([^)]+)\s*\)\s*x\s*(\d+(?:[.,]\d+)?)$/);
      if (grp) {
        const w = Number(grp[2].replace(",", "."));
        for (const rTok of grp[1].split("+")) {
          const r = parseInt(rTok.trim(), 10);
          if (!Number.isNaN(r)) sets.push({ reps: r, weight: w, done: true });
        }
        continue;
      }
      const single = block.match(/^(\d+)\s*x\s*(\d+(?:[.,]\d+)?)$/);
      if (single) {
        sets.push({
          reps: parseInt(single[1], 10),
          weight: Number(single[2].replace(",", ".")),
          done: true,
        });
      }
    }
    return sets;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-visible"), 2600);
  }

  /* ==========================================================================
     Data Store (Base JSON + LocalStorage)
     ========================================================================== */

  function loadStorage() {
    try {
      const loc = JSON.parse(localStorage.getItem(STORAGE_KEYS.LOCAL_SESSIONS) || "[]");
      state.localSessions = Array.isArray(loc) ? loc : [];
    } catch {
      state.localSessions = [];
    }

    try {
      const del = JSON.parse(localStorage.getItem(STORAGE_KEYS.DELETED_IDS) || "[]");
      state.deletedIds = new Set(Array.isArray(del) ? del : []);
    } catch {
      state.deletedIds = new Set();
    }

    try {
      const draft = JSON.parse(localStorage.getItem(STORAGE_KEYS.DRAFT) || "null");
      if (draft && typeof draft === "object") {
        state.draft = draft;
      }
    } catch {
      state.draft = null;
    }

    if (!state.draft) {
      state.draft = createEmptyDraft();
    }

    try {
      const gh = JSON.parse(localStorage.getItem(STORAGE_KEYS.GH_CONFIG) || "null");
      if (gh) {
        if (gh.repo) $("gh-repo").value = gh.repo;
        if (gh.token) $("gh-token").value = gh.token;
      }
    } catch {
      // ignore
    }
  }

  function createEmptyDraft() {
    const lastGym = getLastUsedGym();
    return {
      date: todayISO(),
      gym: lastGym,
      tag: "",
      exercises: [],
    };
  }

  function persistLocal() {
    localStorage.setItem(STORAGE_KEYS.LOCAL_SESSIONS, JSON.stringify(state.localSessions));
    localStorage.setItem(STORAGE_KEYS.DELETED_IDS, JSON.stringify([...state.deletedIds]));
  }

  function persistDraft() {
    localStorage.setItem(STORAGE_KEYS.DRAFT, JSON.stringify(state.draft));
  }

  function getMergedSessions() {
    const byId = new Map();
    for (const s of state.baseSessions) {
      if (!state.deletedIds.has(s.id)) {
        byId.set(s.id, { ...s, isLocal: false });
      }
    }
    for (const s of state.localSessions) {
      if (!state.deletedIds.has(s.id)) {
        byId.set(s.id, { ...s, isLocal: true });
      }
    }
    return [...byId.values()].sort((a, b) => {
      const ka = `${a.date} ${a.time || "00:00"}`;
      const kb = `${b.date} ${b.time || "00:00"}`;
      return kb.localeCompare(ka);
    });
  }

  function getLastUsedGym() {
    const sessions = getMergedSessions();
    const withGym = sessions.find((s) => s.gym && s.gym.trim());
    return withGym ? withGym.gym : "";
  }

  function getExerciseCatalog() {
    const counts = new Map();
    const lastSeen = new Map();
    const sessions = getMergedSessions();
    for (const s of sessions) {
      for (const ex of s.exercises) {
        const name = ex.name.trim();
        if (!name) continue;
        counts.set(name, (counts.get(name) || 0) + 1);
        if (!lastSeen.has(name) || s.date > lastSeen.get(name)) {
          lastSeen.set(name, s.date);
        }
      }
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count, lastDate: lastSeen.get(name) || "" }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "es"));
  }

  function getGymList() {
    const counts = new Map();
    for (const s of getMergedSessions()) {
      if (s.gym && s.gym.trim()) {
        counts.set(s.gym.trim(), (counts.get(s.gym.trim()) || 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);
  }

  function getLastPerformance(exerciseName, preferredGym = "") {
    const target = normalizeText(exerciseName);
    if (!target) return null;
    const sessions = getMergedSessions();
    let fallback = null;
    for (const s of sessions) {
      for (const ex of s.exercises) {
        if (normalizeText(ex.name) === target && ex.sets && ex.sets.length > 0) {
          const hit = { date: s.date, gym: s.gym, sets: ex.sets, name: ex.name };
          if (preferredGym && normalizeText(s.gym) === normalizeText(preferredGym)) {
            return hit;
          }
          if (!fallback) fallback = hit;
        }
      }
    }
    return fallback;
  }

  /* ==========================================================================
     Theme & Navigation
     ========================================================================== */

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = saved || (prefersDark ? "dark" : "light");
    applyTheme(theme);

    $("btn-theme").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "light";
      const next = current === "dark" ? "light" : "dark";
      applyTheme(next);
      localStorage.setItem(STORAGE_KEYS.THEME, next);
    });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const icon = $("theme-icon");
    if (theme === "dark") {
      icon.innerHTML =
        '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>';
    } else {
      icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
    }
  }

  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll(".view-panel").forEach((el) => {
      el.classList.toggle("is-active", el.id === `view-${viewName}`);
    });
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.view === viewName);
    });
    if (viewName === "progreso") {
      renderProgressView();
    } else if (viewName === "historial") {
      renderHistoryView();
    } else {
      renderLoggerView();
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ==========================================================================
     Rest Timer
     ========================================================================== */

  function playBeep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [0, 0.22].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = 780;
        gain.gain.setValueAtTime(0.18, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.19);
      });
    } catch {
      // Audio blocked or unsupported
    }
  }

  function renderTimer() {
    const mins = Math.floor(state.timer.remaining / 60);
    const secs = state.timer.remaining % 60;
    $("timer-clock").textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    $("btn-timer-toggle").textContent = state.timer.running ? "Pausar" : "Iniciar";

    const strip = $("timer-strip");
    strip.classList.toggle("is-running", state.timer.running);
    strip.classList.toggle("is-done", !state.timer.running && state.timer.remaining === 0);
  }

  function startTimer(secondsOverride = null) {
    if (secondsOverride !== null) {
      state.timer.preset = secondsOverride;
      state.timer.remaining = secondsOverride;
    } else if (state.timer.remaining <= 0) {
      state.timer.remaining = state.timer.preset;
    }
    state.timer.running = true;
    state.timer.endAt = Date.now() + state.timer.remaining * 1000;
    clearInterval(state.timer.intervalId);
    state.timer.intervalId = setInterval(() => {
      const left = Math.max(0, Math.ceil((state.timer.endAt - Date.now()) / 1000));
      state.timer.remaining = left;
      if (left <= 0) {
        stopTimer();
        playBeep();
        showToast("Descanso terminado");
      }
      renderTimer();
    }, 250);
    renderTimer();
  }

  function stopTimer() {
    state.timer.running = false;
    clearInterval(state.timer.intervalId);
    state.timer.intervalId = null;
    renderTimer();
  }

  function initTimer() {
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const secs = Number(btn.dataset.seconds);
        document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        stopTimer();
        state.timer.preset = secs;
        state.timer.remaining = secs;
        renderTimer();
      });
    });

    $("btn-timer-toggle").addEventListener("click", () => {
      if (state.timer.running) stopTimer();
      else startTimer();
    });

    $("btn-timer-reset").addEventListener("click", () => {
      stopTimer();
      state.timer.remaining = state.timer.preset;
      renderTimer();
    });

    renderTimer();
  }

  /* ==========================================================================
     VIEW 1: Logger ("Anotar")
     ========================================================================== */

  function refreshDatalists() {
    const gyms = getGymList();
    $("gym-datalist").innerHTML = gyms.map((g) => `<option value="${escapeHtml(g)}"></option>`).join("");

    const catalog = getExerciseCatalog();
    $("exercise-datalist").innerHTML = catalog
      .map((ex) => `<option value="${escapeHtml(ex.name)}"></option>`)
      .join("");

    // Recent unique exercises from last 6 sessions for 1-tap chips
    const recent = [];
    const seen = new Set();
    for (const s of getMergedSessions().slice(0, 8)) {
      for (const ex of s.exercises) {
        if (!seen.has(ex.name)) {
          seen.add(ex.name);
          recent.push(ex.name);
        }
        if (recent.length >= 8) break;
      }
      if (recent.length >= 8) break;
    }

    $("recent-exercise-chips").innerHTML = recent
      .map((name) => `<button type="button" class="chip" data-quick-ex="${escapeHtml(name)}">+ ${escapeHtml(name)}</button>`)
      .join("");
  }

  function updateAddExerciseRef() {
    const name = $("add-exercise-input").value.trim();
    const banner = $("add-exercise-ref");
    if (!name) {
      banner.hidden = true;
      return;
    }
    const last = getLastPerformance(name, state.draft.gym);
    if (!last) {
      banner.hidden = true;
      return;
    }
    const gymText = last.gym ? ` en ${escapeHtml(last.gym)}` : "";
    banner.hidden = false;
    banner.innerHTML = `
      <div>
        <strong>Última vez (${formatShortDate(last.date)}${gymText}):</strong>
        <span class="mono">${escapeHtml(formatSetsShorthand(last.sets))}</span>
      </div>
      <span class="ref-banner-meta">Al agregar se precarga este peso</span>
    `;
  }

  function addExerciseToDraft(rawName) {
    const trimmed = rawName.trim();
    if (!trimmed) {
      showToast("Escribí el nombre del ejercicio");
      return;
    }
    // Match canonical capitalization if already in catalog
    const catalog = getExerciseCatalog();
    const match = catalog.find((c) => normalizeText(c.name) === normalizeText(trimmed));
    const name = match ? match.name : trimmed[0].toUpperCase() + trimmed.slice(1);

    const last = getLastPerformance(name, state.draft.gym);
    let initialSets;
    if (last && last.sets.length > 0) {
      // Pre-fill first set using last session's first working set
      const first = last.sets[0];
      initialSets = [{ reps: first.reps ?? 10, weight: first.weight ?? 0, done: false }];
    } else {
      initialSets = [{ reps: 10, weight: 20, done: false }];
    }

    state.draft.exercises.push({
      id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      sets: initialSets,
      note: "",
    });
    persistDraft();
    $("add-exercise-input").value = "";
    $("add-exercise-ref").hidden = true;
    renderLoggerView();
  }

  function getWeightStep(currentWeight) {
    const w = Number(currentWeight) || 0;
    return w < 15 ? 1 : 2.5;
  }

  function renderLoggerView() {
    $("session-date").value = state.draft.date || todayISO();
    $("session-gym").value = state.draft.gym || "";
    $("session-tag").value = state.draft.tag || "";

    const container = $("active-exercises");
    if (state.draft.exercises.length === 0) {
      container.innerHTML = `
        <div class="card empty-state">
          <strong>Todavía no agregaste ejercicios hoy</strong>
          <p>Elegí uno de los accesos rápidos de arriba o escribí un ejercicio para empezar a contar series.</p>
        </div>
      `;
    } else {
      container.innerHTML = state.draft.exercises
        .map((ex, exIdx) => {
          const last = getLastPerformance(ex.name, state.draft.gym);
          const doneCount = ex.sets.filter((s) => s.done).length;
          const totalReps = ex.sets.reduce((sum, s) => sum + (Number(s.reps) || 0), 0);
          const shorthand = formatSetsShorthand(ex.sets);

          const lastHtml = last
            ? `Última vez (${formatShortDate(last.date)}${last.gym ? ` · ${escapeHtml(last.gym)}` : ""}): <span class="mono">${escapeHtml(formatSetsShorthand(last.sets))}</span>`
            : "Primer registro de este ejercicio";

          const setsHtml = ex.sets
            .map((s, setIdx) => {
              const step = getWeightStep(s.weight);
              return `
                <div class="set-row ${s.done ? "is-done" : ""}" data-ex-idx="${exIdx}" data-set-idx="${setIdx}">
                  <span class="set-index">#${setIdx + 1}</span>
                  <div class="stepper" aria-label="Repeticiones">
                    <button type="button" class="stepper-btn" data-action="step-reps" data-delta="-1" aria-label="Restar rep">−</button>
                    <div class="stepper-input-wrap">
                      <input type="number" class="stepper-input" data-field="reps" min="0" max="200" step="1" value="${s.reps ?? ""}" placeholder="0" />
                      <span class="stepper-unit">rep</span>
                    </div>
                    <button type="button" class="stepper-btn" data-action="step-reps" data-delta="1" aria-label="Sumar rep">+</button>
                  </div>
                  <div class="stepper" aria-label="Peso en kilos">
                    <button type="button" class="stepper-btn" data-action="step-weight" data-delta="-${step}" aria-label="Restar peso">−</button>
                    <div class="stepper-input-wrap">
                      <input type="number" class="stepper-input" data-field="weight" min="0" max="600" step="0.5" value="${s.weight ?? ""}" placeholder="0" />
                      <span class="stepper-unit">kg</span>
                    </div>
                    <button type="button" class="stepper-btn" data-action="step-weight" data-delta="${step}" aria-label="Sumar peso">+</button>
                  </div>
                  <button type="button" class="set-check-btn" data-action="toggle-done" title="Marcar serie hecha" aria-label="Marcar serie hecha">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                  </button>
                  <button type="button" class="set-del-btn" data-action="delete-set" title="Eliminar serie" aria-label="Eliminar serie">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                  </button>
                </div>
              `;
            })
            .join("");

          return `
            <article class="exercise-card" data-ex-idx="${exIdx}">
              <div class="exercise-card-top">
                <div>
                  <h3 class="exercise-card-title">${escapeHtml(ex.name)}</h3>
                  <div class="exercise-card-sub">${lastHtml}</div>
                  <div class="shorthand-pill">${escapeHtml(shorthand)} · ${doneCount}/${ex.sets.length} hechas · ${totalReps} reps</div>
                </div>
                <div style="display:flex; gap:4px;">
                  <button type="button" class="btn btn-ghost btn-sm" data-action="view-progress" data-ex-name="${escapeHtml(ex.name)}" title="Ver progreso">Gráfico</button>
                  <button type="button" class="btn btn-danger btn-sm" data-action="remove-exercise" title="Quitar ejercicio">Quitar</button>
                </div>
              </div>

              <div class="sets-list">${setsHtml}</div>

              <div class="exercise-card-footer">
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-secondary btn-sm" data-action="add-set">+ Serie</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-quick-parse">Escribir tipo WPP</button>
                </div>
                <span class="exercise-card-sub mono">${ex.sets.length} ${ex.sets.length === 1 ? "serie" : "series"}</span>
              </div>

              <div class="quick-parse-box" data-quick-box hidden>
                <input type="text" class="input mono" data-quick-input placeholder="ej. (15+15+13)x7,5 o 5x100 + (8+8)x80" />
                <button type="button" class="btn btn-primary btn-sm" data-action="apply-quick-parse">Aplicar</button>
              </div>
            </article>
          `;
        })
        .join("");
    }

    // Update footer summary
    const totalEx = state.draft.exercises.length;
    const totalSets = state.draft.exercises.reduce((acc, ex) => acc + ex.sets.length, 0);
    const doneSets = state.draft.exercises.reduce((acc, ex) => acc + ex.sets.filter((s) => s.done).length, 0);
    const totalReps = state.draft.exercises.reduce(
      (acc, ex) => acc + ex.sets.reduce((s2, s) => s2 + (Number(s.reps) || 0), 0),
      0
    );

    if (totalEx === 0) {
      $("session-summary-text").textContent = "Agregá tu primer ejercicio para empezar a contar series.";
    } else {
      const editPrefix = state.editingSessionId ? "Editando sesión · " : "";
      $("session-summary-text").innerHTML = `${editPrefix}<strong>${totalEx}</strong> ejercicios · <strong>${doneSets}/${totalSets}</strong> series · <strong>${totalReps}</strong> reps`;
    }

    $("btn-save-session").textContent = state.editingSessionId ? "Actualizar sesión" : "Guardar sesión";
  }

  function saveCurrentSession() {
    if (state.draft.exercises.length === 0) {
      showToast("Agregá al menos un ejercicio antes de guardar");
      return;
    }

    const sessionId = state.editingSessionId || `loc-${state.draft.date}-${nowHHMM().replace(":", "")}-${Date.now().toString(36).slice(-3)}`;
    const existing = state.editingSessionId
      ? getMergedSessions().find((s) => s.id === state.editingSessionId)
      : null;

    const cleanExercises = state.draft.exercises.map((ex) => ({
      name: ex.name.trim(),
      rawName: ex.name.trim(),
      sets: ex.sets
        .filter((s) => (s.reps !== "" && s.reps !== null) || (s.weight !== "" && s.weight !== null))
        .map((s) => ({
          reps: s.reps === "" || s.reps === null ? null : Number(s.reps),
          weight: s.weight === "" || s.weight === null ? null : Number(s.weight),
        })),
      note: ex.note || null,
      raw: `${formatSetsShorthand(ex.sets)} ${ex.name.toLowerCase()}`,
    }));

    const newSession = {
      id: sessionId,
      date: state.draft.date || todayISO(),
      time: existing ? existing.time : nowHHMM(),
      gym: (state.draft.gym || "").trim(),
      tag: (state.draft.tag || "").trim(),
      source: "web",
      exercises: cleanExercises,
    };

    const idx = state.localSessions.findIndex((s) => s.id === sessionId);
    if (idx >= 0) state.localSessions[idx] = newSession;
    else state.localSessions.push(newSession);
    state.deletedIds.delete(sessionId);
    persistLocal();

    state.editingSessionId = null;
    state.draft = createEmptyDraft();
    persistDraft();

    updateHeaderStats();
    refreshDatalists();
    renderLoggerView();
    if (getGhConfig().token) {
      showToast("Sesión guardada · sincronizando…");
      syncWithGitHub({ silent: true });
    } else {
      showToast("Sesión guardada en este dispositivo");
    }
  }

  function initLoggerEvents() {
    $("session-date").addEventListener("change", (e) => {
      state.draft.date = e.target.value;
      persistDraft();
    });
    $("session-gym").addEventListener("input", (e) => {
      state.draft.gym = e.target.value;
      persistDraft();
      updateAddExerciseRef();
    });
    $("session-tag").addEventListener("input", (e) => {
      state.draft.tag = e.target.value;
      persistDraft();
    });

    $("add-exercise-input").addEventListener("input", updateAddExerciseRef);
    $("add-exercise-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addExerciseToDraft(e.target.value);
      }
    });

    $("btn-add-exercise").addEventListener("click", () => {
      addExerciseToDraft($("add-exercise-input").value);
    });

    $("recent-exercise-chips").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-quick-ex]");
      if (btn) addExerciseToDraft(btn.dataset.quickEx);
    });

    // Delegated events inside active exercise cards
    $("active-exercises").addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const card = btn.closest(".exercise-card");
      if (!card) return;
      const exIdx = Number(card.dataset.exIdx);
      const ex = state.draft.exercises[exIdx];
      if (!ex) return;

      const action = btn.dataset.action;

      if (action === "view-progress") {
        openExerciseProgress(btn.dataset.exName);
        return;
      }

      if (action === "remove-exercise") {
        state.draft.exercises.splice(exIdx, 1);
        persistDraft();
        renderLoggerView();
        return;
      }

      if (action === "add-set") {
        const prev = ex.sets[ex.sets.length - 1];
        ex.sets.push({
          reps: prev ? prev.reps : 10,
          weight: prev ? prev.weight : 20,
          done: false,
        });
        persistDraft();
        renderLoggerView();
        return;
      }

      if (action === "toggle-quick-parse") {
        const box = card.querySelector("[data-quick-box]");
        box.hidden = !box.hidden;
        if (!box.hidden) {
          const inp = box.querySelector("[data-quick-input]");
          inp.value = formatSetsShorthand(ex.sets);
          inp.focus();
        }
        return;
      }

      if (action === "apply-quick-parse") {
        const inp = card.querySelector("[data-quick-input]");
        const parsed = parseQuickSetInput(inp.value);
        if (parsed.length === 0) {
          showToast("Formato no reconocido. Ej: (12+12+10)x30");
          return;
        }
        ex.sets = parsed;
        persistDraft();
        renderLoggerView();
        showToast(`${parsed.length} series cargadas`);
        return;
      }

      const row = btn.closest(".set-row");
      if (!row) return;
      const setIdx = Number(row.dataset.setIdx);
      const setObj = ex.sets[setIdx];
      if (!setObj) return;

      if (action === "step-reps") {
        const delta = Number(btn.dataset.delta);
        setObj.reps = Math.max(0, (Number(setObj.reps) || 0) + delta);
        persistDraft();
        renderLoggerView();
      } else if (action === "step-weight") {
        const delta = Number(btn.dataset.delta);
        const next = Math.max(0, Math.round(((Number(setObj.weight) || 0) + delta) * 10) / 10);
        setObj.weight = next;
        persistDraft();
        renderLoggerView();
      } else if (action === "toggle-done") {
        setObj.done = !setObj.done;
        persistDraft();
        renderLoggerView();
        if (setObj.done && !state.timer.running) {
          startTimer(state.timer.preset);
        }
      } else if (action === "delete-set") {
        ex.sets.splice(setIdx, 1);
        persistDraft();
        renderLoggerView();
      }
    });

    $("active-exercises").addEventListener("change", (e) => {
      const inp = e.target.closest(".stepper-input");
      if (!inp) return;
      const row = inp.closest(".set-row");
      const exIdx = Number(row.dataset.exIdx);
      const setIdx = Number(row.dataset.setIdx);
      const field = inp.dataset.field;
      const val = inp.value === "" ? null : Number(inp.value);
      state.draft.exercises[exIdx].sets[setIdx][field] = val;
      persistDraft();
      renderLoggerView();
    });

    $("btn-save-session").addEventListener("click", saveCurrentSession);

    $("btn-copy-wpp").addEventListener("click", async () => {
      if (state.draft.exercises.length === 0) {
        showToast("No hay ejercicios para copiar");
        return;
      }
      const text = formatSessionAsWhatsApp(state.draft);
      try {
        await navigator.clipboard.writeText(text);
        showToast("Copiado en formato WhatsApp");
      } catch {
        showToast("No se pudo copiar al portapapeles");
      }
    });

    $("btn-clear-draft").addEventListener("click", () => {
      if (state.draft.exercises.length === 0 && !state.editingSessionId) return;
      if (!confirm("¿Limpiar el entrenamiento actual?")) return;
      state.editingSessionId = null;
      state.draft = createEmptyDraft();
      persistDraft();
      renderLoggerView();
    });
  }

  /* ==========================================================================
     VIEW 2: Weekly Progress ("Progreso")
     ========================================================================== */

  function openExerciseProgress(exerciseName) {
    state.progressExercise = exerciseName;
    state.progressGym = "all";
    switchView("progreso");
  }

  function computeWeeklySeries(exerciseName, gymFilter, rangeDays) {
    const target = normalizeText(exerciseName);
    const sessions = getMergedSessions();
    const cutoffDate =
      rangeDays === "all"
        ? null
        : new Date(Date.now() - Number(rangeDays) * 86400000).toISOString().slice(0, 10);

    // Collect matching occurrences chronologically
    const weekMap = new Map();

    for (const s of [...sessions].reverse()) {
      if (cutoffDate && s.date < cutoffDate) continue;
      if (gymFilter !== "all") {
        const sGym = s.gym || "(sin sede)";
        if (sGym !== gymFilter) continue;
      }

      for (const ex of s.exercises) {
        if (normalizeText(ex.name) !== target) continue;
        const validSets = (ex.sets || []).filter(
          (st) => (st.weight !== null && st.weight !== undefined) || (st.reps !== null && st.reps !== undefined)
        );
        if (validSets.length === 0) continue;

        const wInfo = getISOWeekInfo(s.date);
        if (!weekMap.has(wInfo.key)) {
          weekMap.set(wInfo.key, {
            key: wInfo.key,
            shortLabel: wInfo.shortLabel,
            rangeLabel: wInfo.rangeLabel,
            maxWeight: 0,
            hasWeight: false,
            totalReps: 0,
            totalSets: 0,
            bestE1rm: 0,
            volume: 0,
            sessionsCount: 0,
            details: [],
            gyms: new Set(),
            lastDate: s.date,
          });
        }

        const bucket = weekMap.get(wInfo.key);
        bucket.sessionsCount += 1;
        bucket.lastDate = s.date;
        if (s.gym) bucket.gyms.add(s.gym);
        bucket.details.push(formatSetsShorthand(validSets));

        for (const st of validSets) {
          const r = Number(st.reps) || 0;
          const w = st.weight !== null && st.weight !== undefined ? Number(st.weight) : null;
          bucket.totalSets += 1;
          bucket.totalReps += r;
          if (w !== null) {
            bucket.hasWeight = true;
            if (w > bucket.maxWeight) bucket.maxWeight = w;
            bucket.volume += w * r;
            if (r >= 1 && r <= 30) {
              const e1rm = r === 1 ? w : w * (1 + r / 30);
              if (e1rm > bucket.bestE1rm) bucket.bestE1rm = Math.round(e1rm * 10) / 10;
            }
          }
        }
      }
    }

    const weeks = [...weekMap.values()].sort((a, b) => a.key.localeCompare(b.key));
    for (let i = 0; i < weeks.length; i++) {
      const prev = i > 0 ? weeks[i - 1] : null;
      weeks[i].weightDelta = prev && weeks[i].hasWeight && prev.hasWeight
        ? Math.round((weeks[i].maxWeight - prev.maxWeight) * 10) / 10
        : null;
      weeks[i].repsDelta = prev ? weeks[i].totalReps - prev.totalReps : null;
    }
    return weeks;
  }

  function populateProgressControls() {
    const catalog = getExerciseCatalog();
    const sel = $("progress-exercise");
    if (!state.progressExercise && catalog.length > 0) {
      state.progressExercise = catalog[0].name;
    }

    sel.innerHTML = catalog
      .map(
        (ex) =>
          `<option value="${escapeHtml(ex.name)}" ${ex.name === state.progressExercise ? "selected" : ""}>${escapeHtml(ex.name)} (${ex.count})</option>`
      )
      .join("");

    // Top 8 exercise quick chips
    $("top-exercise-chips").innerHTML = catalog
      .slice(0, 8)
      .map(
        (ex) =>
          `<button type="button" class="chip ${ex.name === state.progressExercise ? "is-active" : ""}" data-prog-ex="${escapeHtml(ex.name)}">${escapeHtml(ex.name)}</button>`
      )
      .join("");

    // Gyms where this exercise was performed
    const target = normalizeText(state.progressExercise);
    const gymSet = new Set();
    for (const s of getMergedSessions()) {
      if (s.exercises.some((ex) => normalizeText(ex.name) === target)) {
        gymSet.add(s.gym || "(sin sede)");
      }
    }
    const gyms = [...gymSet].sort((a, b) => a.localeCompare(b, "es"));
    if (state.progressGym !== "all" && !gyms.includes(state.progressGym)) {
      state.progressGym = "all";
    }
    $("progress-gym").innerHTML =
      `<option value="all">Todos los gimnasios</option>` +
      gyms
        .map(
          (g) =>
            `<option value="${escapeHtml(g)}" ${g === state.progressGym ? "selected" : ""}>${escapeHtml(g)}</option>`
        )
        .join("");
  }

  function renderProgressKpis(weeks) {
    const grid = $("progress-kpis");
    if (weeks.length === 0) {
      grid.innerHTML = "";
      return;
    }

    let prWeek = weeks[0];
    for (const w of weeks) {
      if (w.maxWeight > prWeek.maxWeight) prWeek = w;
    }
    const latest = weeks[weeks.length - 1];
    const totalSessions = weeks.reduce((acc, w) => acc + w.sessionsCount, 0);

    const deltaW =
      latest.weightDelta === null
        ? "Primera semana"
        : latest.weightDelta > 0
          ? `+${formatWeight(latest.weightDelta)} kg vs sem ant.`
          : latest.weightDelta < 0
            ? `${formatWeight(latest.weightDelta)} kg vs sem ant.`
            : "Igual peso que sem ant.";

    const deltaR =
      latest.repsDelta === null
        ? `${latest.totalSets} series`
        : latest.repsDelta > 0
          ? `+${latest.repsDelta} reps vs sem ant.`
          : latest.repsDelta < 0
            ? `${latest.repsDelta} reps vs sem ant.`
            : "Mismas reps que sem ant.";

    grid.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Peso máximo (PR)</div>
        <div class="kpi-value">${prWeek.hasWeight ? `${formatWeight(prWeek.maxWeight)} kg` : "—"}</div>
        <div class="kpi-sub">${prWeek.shortLabel}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Última semana</div>
        <div class="kpi-value">${latest.hasWeight ? `${formatWeight(latest.maxWeight)} kg` : "—"}</div>
        <div class="kpi-sub">${deltaW}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Reps última sem.</div>
        <div class="kpi-value">${latest.totalReps}</div>
        <div class="kpi-sub">${deltaR}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Historial</div>
        <div class="kpi-value">${weeks.length} <span style="font-size:0.85rem;font-weight:500;">sem</span></div>
        <div class="kpi-sub">${totalSessions} ${totalSessions === 1 ? "sesión" : "sesiones"}</div>
      </div>
    `;
  }

  function renderProgressChart(weeks) {
    const svg = $("progress-chart");
    const legend = $("chart-legend");
    const tooltip = $("chart-tooltip");
    tooltip.classList.remove("is-visible");

    if (weeks.length === 0) {
      legend.innerHTML = "";
      svg.innerHTML = `<text x="380" y="135" text-anchor="middle" fill="var(--ink-muted)" font-size="14">No hay datos para este filtro</text>`;
      return;
    }

    const metric = state.chartMetric;
    const W = 760;
    const H = 270;
    const padL = 48;
    const padR = metric === "both" ? 48 : 24;
    const padT = 22;
    const padB = 38;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const getPrimaryVal = (w) => {
      if (metric === "reps") return w.totalReps;
      if (metric === "e1rm") return w.bestE1rm || w.maxWeight;
      return w.maxWeight;
    };

    const primaryVals = weeks.map(getPrimaryVal);
    const minP = Math.min(...primaryVals);
    const maxP = Math.max(...primaryVals);
    const spanP = maxP - minP || Math.max(maxP * 0.2, 5);
    const yMinP = Math.max(0, minP - spanP * 0.15);
    const yMaxP = maxP + spanP * 0.15;

    const repVals = weeks.map((w) => w.totalReps);
    const minR = Math.min(...repVals);
    const maxR = Math.max(...repVals);
    const spanR = maxR - minR || Math.max(maxR * 0.2, 5);
    const yMinR = Math.max(0, minR - spanR * 0.15);
    const yMaxR = maxR + spanR * 0.15;

    const xAt = (i) => (weeks.length === 1 ? padL + plotW / 2 : padL + (i / (weeks.length - 1)) * plotW);
    const yAtP = (v) => padT + plotH - ((v - yMinP) / (yMaxP - yMinP || 1)) * plotH;
    const yAtR = (v) => padT + plotH - ((v - yMinR) / (yMaxR - yMinR || 1)) * plotH;

    const primaryColor = metric === "reps" ? "var(--sage)" : "var(--accent)";
    const primaryUnit = metric === "reps" ? "reps" : "kg";

    // Legend
    if (metric === "both") {
      legend.innerHTML = `
        <span><i class="legend-dot" style="background:var(--accent)"></i>Peso máx (kg)</span>
        <span><i class="legend-dot" style="background:var(--sage)"></i>Reps totales</span>
      `;
    } else if (metric === "weight") {
      legend.innerHTML = `<span><i class="legend-dot" style="background:var(--accent)"></i>Peso máx (kg)</span>`;
    } else if (metric === "reps") {
      legend.innerHTML = `<span><i class="legend-dot" style="background:var(--sage)"></i>Repeticiones por semana</span>`;
    } else {
      legend.innerHTML = `<span><i class="legend-dot" style="background:var(--accent)"></i>1RM estimado (Epley, kg)</span>`;
    }

    // Horizontal grid lines (4 ticks)
    let gridSvg = "";
    const ticks = 4;
    for (let t = 0; t <= ticks; t++) {
      const ratio = t / ticks;
      const y = padT + plotH * (1 - ratio);
      const valP = yMinP + (yMaxP - yMinP) * ratio;
      gridSvg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="${t === 0 ? "" : "3 4"}" />`;
      gridSvg += `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--ink-muted)" font-size="11" font-family="var(--font-mono)">${Math.round(valP * 10) / 10}</text>`;

      if (metric === "both") {
        const valR = yMinR + (yMaxR - yMinR) * ratio;
        gridSvg += `<text x="${W - padR + 8}" y="${(y + 4).toFixed(1)}" text-anchor="start" fill="var(--sage)" font-size="11" font-family="var(--font-mono)">${Math.round(valR)}</text>`;
      }
    }

    // X labels (up to 7 evenly spaced labels)
    let xLabelsSvg = "";
    const maxLabels = Math.min(weeks.length, 7);
    const shownIdx = new Set();
    for (let k = 0; k < maxLabels; k++) {
      const idx = maxLabels === 1 ? 0 : Math.round((k / (maxLabels - 1)) * (weeks.length - 1));
      if (shownIdx.has(idx)) continue;
      shownIdx.add(idx);
      xLabelsSvg += `<text x="${xAt(idx).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--ink-muted)" font-size="11" font-family="var(--font-mono)">${escapeHtml(weeks[idx].shortLabel)}</text>`;
    }

    // Primary path & area
    const ptsP = weeks.map((w, i) => [xAt(i), yAtP(getPrimaryVal(w))]);
    const pathP = ptsP.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    const areaP =
      weeks.length > 1
        ? `${pathP} L${ptsP[ptsP.length - 1][0].toFixed(1)},${(padT + plotH).toFixed(1)} L${ptsP[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z`
        : "";

    // Secondary reps path (for "both")
    let secondarySvg = "";
    if (metric === "both") {
      const ptsR = weeks.map((w, i) => [xAt(i), yAtR(w.totalReps)]);
      const pathR = ptsR.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
      secondarySvg += `<path d="${pathR}" fill="none" stroke="var(--sage)" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round" />`;
      secondarySvg += ptsR
        .map(
          (p) =>
            `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.4" fill="var(--surface)" stroke="var(--sage)" stroke-width="2" />`
        )
        .join("");
    }

    // Interactive points & hit targets
    const pointsSvg = ptsP
      .map((p, i) => {
        const w = weeks[i];
        return `
          <g class="chart-pt" data-week-idx="${i}" style="cursor:pointer;">
            <circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4.5" fill="var(--surface)" stroke="${primaryColor}" stroke-width="2.4" />
            <circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="15" fill="transparent" />
          </g>
        `;
      })
      .join("");

    svg.innerHTML = `
      <defs>
        <linearGradient id="pgAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${primaryColor}" stop-opacity="0.22" />
          <stop offset="100%" stop-color="${primaryColor}" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridSvg}
      ${areaP ? `<path d="${areaP}" fill="url(#pgAreaGrad)" />` : ""}
      ${secondarySvg}
      <path d="${pathP}" fill="none" stroke="${primaryColor}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      ${xLabelsSvg}
      ${pointsSvg}
    `;

    // Bind tooltip events
    svg.querySelectorAll(".chart-pt").forEach((pt) => {
      const show = () => {
        const idx = Number(pt.dataset.weekIdx);
        const w = weeks[idx];
        const xPct = (ptsP[idx][0] / W) * 100;
        const yPct = (ptsP[idx][1] / H) * 100;
        tooltip.style.left = `${Math.min(84, Math.max(16, xPct))}%`;
        tooltip.style.top = `${Math.max(18, yPct)}%`;
        tooltip.innerHTML = `
          <div class="chart-tooltip-week">${escapeHtml(w.rangeLabel)}</div>
          <div class="chart-tooltip-row"><span>Peso máx:</span><strong>${formatWeight(w.maxWeight)} kg</strong></div>
          <div class="chart-tooltip-row"><span>Reps / Series:</span><strong>${w.totalReps} (${w.totalSets}s)</strong></div>
          ${w.bestE1rm ? `<div class="chart-tooltip-row"><span>1RM est.:</span><strong>${formatWeight(w.bestE1rm)} kg</strong></div>` : ""}
          <div style="margin-top:4px;opacity:0.8;font-family:var(--font-mono);font-size:0.72rem;">${escapeHtml(w.details.join(" | "))}</div>
        `;
        tooltip.classList.add("is-visible");
      };
      pt.addEventListener("mouseenter", show);
      pt.addEventListener("click", show);
      pt.addEventListener("mouseleave", () => tooltip.classList.remove("is-visible"));
    });
  }

  function renderWeeklyTable(weeks) {
    const tbody = $("weekly-table-body");
    $("weekly-count-badge").textContent = `${weeks.length} ${weeks.length === 1 ? "semana" : "semanas"}`;

    if (weeks.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--ink-muted);padding:24px;">Sin registros para este filtro.</td></tr>`;
      return;
    }

    tbody.innerHTML = [...weeks]
      .reverse()
      .map((w) => {
        let wBadge = "";
        if (w.weightDelta !== null) {
          if (w.weightDelta > 0) wBadge = `<span class="delta-badge delta-up">+${formatWeight(w.weightDelta)}</span>`;
          else if (w.weightDelta < 0) wBadge = `<span class="delta-badge delta-down">${formatWeight(w.weightDelta)}</span>`;
          else wBadge = `<span class="delta-badge delta-flat">=</span>`;
        }

        let rBadge = "";
        if (w.repsDelta !== null) {
          if (w.repsDelta > 0) rBadge = `<span class="delta-badge delta-up">+${w.repsDelta}</span>`;
          else if (w.repsDelta < 0) rBadge = `<span class="delta-badge delta-down">${w.repsDelta}</span>`;
          else rBadge = `<span class="delta-badge delta-flat">=</span>`;
        }

        const gymsStr = [...w.gyms].join(", ") || "—";

        return `
          <tr>
            <td>
              <div style="font-weight:600;">${escapeHtml(w.shortLabel)}</div>
              <div style="font-size:0.75rem;color:var(--ink-muted);">${escapeHtml(w.rangeLabel)}</div>
            </td>
            <td class="mono" style="white-space:nowrap;">
              <strong>${w.hasWeight ? `${formatWeight(w.maxWeight)} kg` : "—"}</strong>${wBadge}
            </td>
            <td class="mono" style="white-space:nowrap;">
              <strong>${w.totalReps}</strong> <span style="color:var(--ink-muted);">(${w.totalSets}s)</span>${rBadge}
            </td>
            <td class="mono" style="font-size:0.79rem;color:var(--ink-secondary);">${escapeHtml(w.details.join(" · "))}</td>
            <td><span class="badge">${escapeHtml(gymsStr)}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  function renderProgressView() {
    populateProgressControls();
    const weeks = computeWeeklySeries(state.progressExercise, state.progressGym, state.progressRange);
    renderProgressKpis(weeks);
    renderProgressChart(weeks);
    renderWeeklyTable(weeks);
  }

  function initProgressEvents() {
    $("progress-exercise").addEventListener("change", (e) => {
      state.progressExercise = e.target.value;
      renderProgressView();
    });

    $("progress-gym").addEventListener("change", (e) => {
      state.progressGym = e.target.value;
      renderProgressView();
    });

    $("top-exercise-chips").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-prog-ex]");
      if (btn) {
        state.progressExercise = btn.dataset.progEx;
        renderProgressView();
      }
    });

    $("progress-range").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-range]");
      if (!btn) return;
      state.progressRange = btn.dataset.range;
      $("progress-range").querySelectorAll(".segmented-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderProgressView();
    });

    $("chart-metric").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-metric]");
      if (!btn) return;
      state.chartMetric = btn.dataset.metric;
      $("chart-metric").querySelectorAll(".segmented-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderProgressView();
    });
  }

  /* ==========================================================================
     VIEW 3: History ("Historial") + Export / Import / GitHub Sync
     ========================================================================== */

  function populateHistoryFilters() {
    const gyms = getGymList();
    const currGym = $("history-gym").value || "all";
    $("history-gym").innerHTML =
      `<option value="all">Todos los gimnasios</option>` +
      gyms.map((g) => `<option value="${escapeHtml(g)}" ${g === currGym ? "selected" : ""}>${escapeHtml(g)}</option>`).join("");

    const years = [...new Set(getMergedSessions().map((s) => s.date.slice(0, 4)))].sort((a, b) => b.localeCompare(a));
    const currYear = $("history-year").value || "all";
    $("history-year").innerHTML =
      `<option value="all">Todos</option>` +
      years.map((y) => `<option value="${y}" ${y === currYear ? "selected" : ""}>${y}</option>`).join("");
  }

  function renderHistoryView() {
    populateHistoryFilters();

    const q = normalizeText($("history-search").value);
    const gymFilter = $("history-gym").value;
    const yearFilter = $("history-year").value;

    const all = getMergedSessions();
    const filtered = all.filter((s) => {
      if (gymFilter !== "all" && (s.gym || "") !== gymFilter) return false;
      if (yearFilter !== "all" && !s.date.startsWith(yearFilter)) return false;
      if (q) {
        const blob = normalizeText(
          `${s.date} ${s.gym} ${s.tag} ${s.exercises.map((e) => e.name).join(" ")}`
        );
        if (!blob.includes(q)) return false;
      }
      return true;
    });

    const visible = filtered.slice(0, state.historyLimit);
    const list = $("history-list");

    if (visible.length === 0) {
      list.innerHTML = `<div class="card empty-state"><strong>No se encontraron sesiones</strong><p>Probá limpiando los filtros.</p></div>`;
    } else {
      list.innerHTML = visible
        .map((s) => {
          const totalSets = s.exercises.reduce((acc, ex) => acc + (ex.sets ? ex.sets.length : 0), 0);
          const exItems = s.exercises
            .map((ex) => {
              const setsText = ex.sets && ex.sets.length > 0 ? formatSetsShorthand(ex.sets) : "hecho";
              const noteText = ex.note ? ` · ${escapeHtml(ex.note)}` : "";
              return `
                <li class="session-ex-item">
                  <span class="session-ex-name" data-open-prog="${escapeHtml(ex.name)}">${escapeHtml(ex.name)}</span>
                  <span class="session-ex-sets">${escapeHtml(setsText)}${noteText}</span>
                </li>
              `;
            })
            .join("");

          return `
            <article class="session-card" data-session-id="${escapeHtml(s.id)}">
              <div class="session-card-head">
                <div class="session-date-group">
                  <span class="session-date">${formatDateHuman(s.date)}</span>
                  ${s.gym ? `<span class="badge badge-accent">${escapeHtml(s.gym)}</span>` : ""}
                  ${s.tag ? `<span class="badge">${escapeHtml(s.tag)}</span>` : ""}
                  ${s.isLocal ? `<span class="badge badge-sage">Local</span>` : ""}
                  <span class="badge mono">${totalSets} series</span>
                </div>
                <div class="session-card-actions">
                  <button type="button" class="btn btn-ghost btn-sm" data-hist-action="repeat">Repetir</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-hist-action="copy">WPP</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-hist-action="edit">Editar</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-hist-action="delete" style="color:var(--danger);">Borrar</button>
                </div>
              </div>
              <ul class="session-ex-list">${exItems}</ul>
            </article>
          `;
        })
        .join("");
    }

    const moreBtn = $("btn-load-more");
    if (filtered.length > state.historyLimit) {
      moreBtn.hidden = false;
      moreBtn.textContent = `Ver más sesiones (${filtered.length - state.historyLimit} restantes)`;
    } else {
      moreBtn.hidden = true;
    }

    const localCount = state.localSessions.length + state.deletedIds.size;
    $("local-changes-badge").textContent = localCount === 0 ? "Sin cambios locales" : `${localCount} cambios locales`;
  }

  function loadSessionIntoDraft(session, isEdit) {
    state.editingSessionId = isEdit ? session.id : null;
    state.draft = {
      date: isEdit ? session.date : todayISO(),
      gym: session.gym || "",
      tag: session.tag || "",
      exercises: session.exercises.map((ex, idx) => ({
        id: `ex-${Date.now()}-${idx}`,
        name: ex.name,
        note: ex.note || "",
        sets:
          ex.sets && ex.sets.length > 0
            ? ex.sets.map((s) => ({ reps: s.reps, weight: s.weight, done: isEdit }))
            : [{ reps: 10, weight: 0, done: false }],
      })),
    };
    persistDraft();
    switchView("registrar");
    showToast(isEdit ? "Editando sesión" : "Rutina cargada para hoy");
  }

  function getGhConfig() {
    const repo = ($("gh-repo")?.value || "").trim();
    const token = ($("gh-token")?.value || "").trim();
    if (repo && token) return { repo, token };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.GH_CONFIG) || "null");
      if (saved && saved.repo && saved.token) return saved;
    } catch {
      // ignore
    }
    return { repo: repo || "JavierCVel/progreso", token: "" };
  }

  function decodeBase64Utf8(b64) {
    const bin = atob(b64.replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return btoa(bin);
  }

  function updateSyncPill() {
    const pill = $("sync-pill");
    if (!pill) return;
    const { token } = getGhConfig();
    const pendingCount = state.localSessions.length + state.deletedIds.size;

    if (!token) {
      pill.hidden = true;
      return;
    }

    pill.hidden = false;
    pill.classList.remove("badge-sage", "badge-accent");
    if (state.syncStatus === "syncing") {
      pill.textContent = "Sincronizando…";
    } else if (state.syncStatus === "error") {
      pill.textContent = "Reintentar sync";
      pill.classList.add("badge-accent");
    } else if (pendingCount > 0) {
      pill.textContent = `${pendingCount} pend.`;
      pill.classList.add("badge-accent");
    } else {
      pill.textContent = "Sync OK";
      pill.classList.add("badge-sage");
    }
  }

  function cacheBaseSessions(list) {
    try {
      localStorage.setItem(STORAGE_KEYS.CACHED_BASE, JSON.stringify(list));
    } catch {
      // storage quota full; safe to ignore
    }
  }

  async function fetchRemoteGitHubFile(repo, token) {
    const apiUrl = `https://api.github.com/repos/${repo}/contents/data/workouts.json`;
    const headers = {
      Accept: "application/vnd.github+json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${apiUrl}?t=${Date.now()}`, { headers, cache: "no-store" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    const meta = await res.json();
    const parsed = JSON.parse(decodeBase64Utf8(meta.content));
    if (!Array.isArray(parsed)) throw new Error("Formato remoto inválido");
    return { sha: meta.sha, sessions: parsed };
  }

  async function syncWithGitHub({ silent = false, pullOnly = false } = {}) {
    const { repo, token } = getGhConfig();
    if (!repo || !token) {
      if (!silent) showToast("Completá el repo y el token de GitHub");
      return false;
    }

    localStorage.setItem(STORAGE_KEYS.GH_CONFIG, JSON.stringify({ repo, token }));
    const btn = $("btn-gh-push");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Sincronizando…";
    }
    state.syncStatus = "syncing";
    updateSyncPill();

    try {
      // 1. Leer la versión más reciente directamente desde GitHub API (0 seg de lag)
      const remote = await fetchRemoteGitHubFile(repo, token);
      const hasLocalChanges = state.localSessions.length > 0 || state.deletedIds.size > 0;

      // 2. Combinar remoto + cambios locales sin pisar sesiones de otro dispositivo
      const byId = new Map();
      for (const s of remote.sessions) {
        if (!state.deletedIds.has(s.id)) byId.set(s.id, s);
      }
      for (const s of state.localSessions) {
        if (!state.deletedIds.has(s.id)) {
          const { isLocal, ...clean } = s;
          byId.set(clean.id, clean);
        }
      }
      const merged = [...byId.values()].sort((a, b) =>
        `${a.date} ${a.time || "00:00"}`.localeCompare(`${b.date} ${b.time || "00:00"}`)
      );

      // 3. Si hay cambios locales (y no es pullOnly), subir a GitHub
      if (hasLocalChanges && !pullOnly) {
        const apiUrl = `https://api.github.com/repos/${repo}/contents/data/workouts.json`;
        const jsonStr = JSON.stringify(merged, null, 2) + "\n";
        const putRes = await fetch(apiUrl, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: `chore: sync gym workouts (${todayISO()})`,
            content: encodeBase64Utf8(jsonStr),
            sha: remote.sha,
          }),
        });

        if (!putRes.ok) {
          const err = await putRes.json().catch(() => ({}));
          throw new Error(err.message || `HTTP ${putRes.status}`);
        }

        state.localSessions = [];
        state.deletedIds.clear();
        persistLocal();
      }

      state.baseSessions = merged;
      cacheBaseSessions(merged);
      state.syncStatus = "synced";
      updateSyncPill();
      updateHeaderStats();
      refreshDatalists();
      if (state.activeView === "historial") renderHistoryView();
      else if (state.activeView === "progreso") renderProgressView();
      else renderLoggerView();

      if (!silent) {
        showToast(hasLocalChanges ? "Sincronizado con GitHub" : "Conectado y actualizado desde GitHub");
      } else if (hasLocalChanges) {
        showToast("Sincronizado con GitHub");
      }
      return true;
    } catch (err) {
      state.syncStatus = "error";
      updateSyncPill();
      if (!silent) showToast(`Error al sincronizar: ${err.message}`);
      return false;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Conectar y sincronizar";
      }
    }
  }

  function initHistoryEvents() {
    $("history-search").addEventListener("input", () => {
      state.historyLimit = 25;
      renderHistoryView();
    });
    $("history-gym").addEventListener("change", () => {
      state.historyLimit = 25;
      renderHistoryView();
    });
    $("history-year").addEventListener("change", () => {
      state.historyLimit = 25;
      renderHistoryView();
    });
    $("btn-load-more").addEventListener("click", () => {
      state.historyLimit += 30;
      renderHistoryView();
    });

    $("history-list").addEventListener("click", async (e) => {
      const exLink = e.target.closest("[data-open-prog]");
      if (exLink) {
        openExerciseProgress(exLink.dataset.openProg);
        return;
      }

      const btn = e.target.closest("[data-hist-action]");
      if (!btn) return;
      const card = btn.closest(".session-card");
      const sessionId = card.dataset.sessionId;
      const session = getMergedSessions().find((s) => s.id === sessionId);
      if (!session) return;

      const action = btn.dataset.histAction;
      if (action === "repeat") {
        loadSessionIntoDraft(session, false);
      } else if (action === "edit") {
        loadSessionIntoDraft(session, true);
      } else if (action === "copy") {
        try {
          await navigator.clipboard.writeText(formatSessionAsWhatsApp(session));
          showToast("Sesión copiada en formato WhatsApp");
        } catch {
          showToast("No se pudo copiar");
        }
      } else if (action === "delete") {
        if (!confirm(`¿Borrar la sesión del ${formatDateHuman(session.date)}?`)) return;
        state.localSessions = state.localSessions.filter((s) => s.id !== sessionId);
        if (state.baseSessions.some((s) => s.id === sessionId)) {
          state.deletedIds.add(sessionId);
        }
        persistLocal();
        updateHeaderStats();
        refreshDatalists();
        renderHistoryView();
        if (getGhConfig().token) {
          showToast("Sesión borrada · sincronizando…");
          syncWithGitHub({ silent: true });
        } else {
          showToast("Sesión borrada");
        }
      }
    });

    $("btn-export-json").addEventListener("click", () => {
      const merged = getMergedSessions()
        .map(({ isLocal, ...rest }) => rest)
        .sort((a, b) => `${a.date} ${a.time || "00:00"}`.localeCompare(`${b.date} ${b.time || "00:00"}`));
      const blob = new Blob([JSON.stringify(merged, null, 2) + "\n"], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "workouts.json";
      a.click();
      URL.revokeObjectURL(url);
      showToast("workouts.json descargado");
    });

    $("input-import-json").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) throw new Error("El archivo no es una lista de sesiones");
        const baseIds = new Set(state.baseSessions.map((s) => s.id));
        let added = 0;
        for (const s of parsed) {
          if (!s.id || !s.date || !Array.isArray(s.exercises)) continue;
          if (!baseIds.has(s.id)) {
            const idx = state.localSessions.findIndex((x) => x.id === s.id);
            if (idx >= 0) state.localSessions[idx] = s;
            else state.localSessions.push(s);
            state.deletedIds.delete(s.id);
            added++;
          }
        }
        persistLocal();
        updateHeaderStats();
        refreshDatalists();
        renderHistoryView();
        showToast(`Importación lista (${added} sesiones nuevas)`);
      } catch (err) {
        showToast(`Error al importar: ${err.message}`);
      } finally {
        e.target.value = "";
      }
    });

    $("btn-gh-push").addEventListener("click", () => syncWithGitHub({ silent: false }));
    $("sync-pill").addEventListener("click", () => syncWithGitHub({ silent: false }));
  }

  /* ==========================================================================
     Bootstrap
     ========================================================================== */

  function updateHeaderStats() {
    const sessions = getMergedSessions();
    const totalSets = sessions.reduce(
      (sum, s) => sum + s.exercises.reduce((a, e) => a + (e.sets ? e.sets.length : 0), 0),
      0
    );
    $("header-stats").textContent = `${sessions.length} sesiones · ${totalSets.toLocaleString("es-AR")} series`;
    updateSyncPill();
  }

  async function init() {
    initTheme();
    initTimer();

    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // 1. Cargar configuración local y caché offline inmediatamente
    loadStorage();
    try {
      const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.CACHED_BASE) || "null");
      if (Array.isArray(cached) && cached.length > 0) {
        state.baseSessions = cached;
      }
    } catch {
      // ignore
    }

    // 2. Cargar datos actualizados (GitHub API instantáneo si hay token, o ./data/workouts.json)
    const { token } = getGhConfig();
    if (token) {
      const ok = await syncWithGitHub({ silent: true });
      if (!ok && state.baseSessions.length === 0) {
        try {
          const res = await fetch("./data/workouts.json", { cache: "no-cache" });
          if (res.ok) state.baseSessions = await res.json();
        } catch {
          // offline
        }
      }
    } else {
      try {
        const res = await fetch("./data/workouts.json", { cache: "no-cache" });
        if (res.ok) {
          state.baseSessions = await res.json();
          cacheBaseSessions(state.baseSessions);
        }
      } catch {
        // offline fallback to cached base
      }
    }

    updateHeaderStats();
    refreshDatalists();
    initLoggerEvents();
    initProgressEvents();
    initHistoryEvents();
    renderLoggerView();
  }

  init();
})();

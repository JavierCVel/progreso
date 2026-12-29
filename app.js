(() => {
  "use strict";

  const STORAGE_KEYS = {
    LOCAL_SESSIONS: "pg_local_sessions_v1",
    DELETED_IDS: "pg_deleted_ids_v1",
    CACHED_BASE: "pg_cached_base_v1",
    DRAFT: "pg_draft_session_v1",
    THEME: "pg_theme_v1",
    GH_CONFIG: "pg_gh_config_v1",
    HABITS_DATA: "pg_habits_data_v1",
    HABITS_DIRTY: "pg_habits_dirty_v1",
    IDEAS_DATA: "pg_ideas_data_v1",
    IDEAS_DIRTY: "pg_ideas_dirty_v1",
    PROFILES_DATA: "pg_profiles_data_v1",
    PROFILES_DIRTY: "pg_profiles_dirty_v1",
    ACTIVE_PROFILE: "pg_active_profile_v1",
    UNLOCKED_MAP: "pg_unlocked_profiles_v1",
    CALENDAR_HIDDEN: "pg_cal_hidden_v1",
  };

  const DEFAULT_PROFILES_DATA = {
    defaultProfileId: "javi",
    profiles: [
      {
        id: "javi",
        name: "Javi",
        workoutsPath: "data/workouts.json",
        habitsPath: "data/habits.json",
        ideasPath: "data/ideas.json",
        passwordHash: "4fb06f3a03471d1dc8a7331cda03e1fea05008e4a6ae85e0d9c04999c9d98b34",
        passwordSalt: "fd19169204de6cd6d633e689",
        passwordRevision: 1,
        createdAt: "2026-12-23T00:00:00.000Z",
        updatedAt: "2026-12-23T21:25:00.000Z",
      },
      {
        id: "edu",
        name: "Edu",
        workoutsPath: "data/profiles/edu/workouts.json",
        habitsPath: "data/profiles/edu/habits.json",
        ideasPath: "data/profiles/edu/ideas.json",
        passwordHash: null,
        passwordSalt: null,
        passwordRevision: 0,
        createdAt: "2026-12-23T00:00:00.000Z",
        updatedAt: "2026-12-23T00:00:00.000Z",
      },
    ],
  };

  const DEFAULT_HABITS_DATA = {
    habits: [
      { id: "hab-crea", name: "crea", createdAt: "2026-12-23", updatedAt: "2026-12-23T00:00:00.000Z", archived: false },
      { id: "hab-min", name: "min", createdAt: "2026-12-23", updatedAt: "2026-12-23T00:00:00.000Z", archived: false },
    ],
    logs: {},
  };

  const MONTHS_ES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const MONTHS_FULL_ES = [
    "Enero",
    "Febrero",
    "Marzo",
    "Abril",
    "Mayo",
    "Junio",
    "Julio",
    "Agosto",
    "Septiembre",
    "Octubre",
    "Noviembre",
    "Diciembre",
  ];
  const DAYS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

  const state = {
    profilesData: JSON.parse(JSON.stringify(DEFAULT_PROFILES_DATA)),
    profilesDirty: false,
    activeProfileId: "javi",
    unlockedHashes: {},
    pendingUnlockProfileId: null,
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
    syncInFlight: false,
    syncQueued: false,
    syncDebounceTimer: null,
    habitsData: { habits: [], logs: {} },
    habitsDirty: false,
    habitSelectedDate: "",
    habitRangeDays: 14,
    calendarYear: null,
    calendarMonth: null,
    calendarSelectedDate: "",
    calendarHiddenItems: new Set(),
    ideas: [],
    ideasDirty: false,
    ideasFilter: "pending",
    editingIdeaId: null,
    timer: {
      preset: 120,
      remaining: 120,
      running: false,
      endAt: null,
      overtimeNotified: false,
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

  function addDaysISO(iso, deltaDays) {
    const dt = parseISODate(iso);
    dt.setDate(dt.getDate() + deltaDays);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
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
     Multi-Profile Helpers & Password Security (SHA-256 + salt)
     ========================================================================== */

  function getProfilesList() {
    return Array.isArray(state.profilesData?.profiles) && state.profilesData.profiles.length > 0
      ? state.profilesData.profiles
      : DEFAULT_PROFILES_DATA.profiles;
  }

  function getProfileById(id) {
    return getProfilesList().find((p) => p.id === id) || getProfilesList()[0];
  }

  function getActiveProfile() {
    return getProfileById(state.activeProfileId);
  }

  function profileStorageKey(baseKey, profileId = state.activeProfileId) {
    // Keep Javi's original keys untouched for 100% backwards compatibility
    if (!profileId || profileId === "javi") return baseKey;
    return `pg_p_${profileId}_${baseKey}`;
  }

  function generateSalt() {
    const bytes = new Uint8Array(12);
    if (window.crypto && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function hashPassword(password, salt) {
    const input = `${salt}:${password}`;
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    // Lightweight deterministic fallback only if crypto.subtle is unavailable on non-HTTPS origin
    let h1 = 0xdeadbeef ^ input.length;
    let h2 = 0x41c6ce57 ^ input.length;
    for (let i = 0; i < input.length; i++) {
      const ch = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }

  function isProfileProtected(profile = getActiveProfile()) {
    return Boolean(profile && profile.passwordHash && profile.passwordSalt);
  }

  function isProfileUnlocked(profile = getActiveProfile()) {
    if (!profile) return true;
    if (!isProfileProtected(profile)) return true;
    return state.unlockedHashes[profile.id] === profile.passwordHash;
  }

  function persistUnlockedMap() {
    localStorage.setItem(STORAGE_KEYS.UNLOCKED_MAP, JSON.stringify(state.unlockedHashes));
  }

  function markProfileUnlocked(profile) {
    if (profile && profile.passwordHash) {
      state.unlockedHashes[profile.id] = profile.passwordHash;
      persistUnlockedMap();
    }
  }

  function lockProfile(profileId = state.activeProfileId) {
    delete state.unlockedHashes[profileId];
    persistUnlockedMap();
    updateProfileChip();
    renderActiveView();
    showToast("Perfil bloqueado");
  }

  function ensureProfileUnlocked() {
    const p = getActiveProfile();
    if (isProfileUnlocked(p)) return true;
    showToast(`Ingresá la contraseña de ${p.name} para modificar datos`);
    openProfileDialog({ unlockProfileId: p.id });
    return false;
  }

  function mergeProfilesData(remote, local) {
    const r = remote && Array.isArray(remote.profiles) ? remote : DEFAULT_PROFILES_DATA;
    const l = local && Array.isArray(local.profiles) ? local : DEFAULT_PROFILES_DATA;
    const byId = new Map();
    const order = [];
    for (const src of [r.profiles, l.profiles]) {
      for (const p of src) {
        if (!p || !p.id) continue;
        const prev = byId.get(p.id);
        if (!prev) {
          byId.set(p.id, { ...p });
          order.push(p.id);
        } else {
          const prevRev = Number(prev.passwordRevision) || 0;
          const curRev = Number(p.passwordRevision) || 0;
          if (curRev > prevRev) {
            byId.set(p.id, { ...prev, ...p });
          } else if (curRev === prevRev) {
            const prevTs = prev.updatedAt || prev.createdAt || "";
            const curTs = p.updatedAt || p.createdAt || "";
            if (curTs >= prevTs) {
              byId.set(p.id, { ...prev, ...p });
            }
          }
        }
      }
    }
    return {
      defaultProfileId: r.defaultProfileId || l.defaultProfileId || "javi",
      profiles: order.map((id) => byId.get(id)),
    };
  }

  function persistProfiles(markDirty = true) {
    localStorage.setItem(STORAGE_KEYS.PROFILES_DATA, JSON.stringify(state.profilesData));
    if (markDirty) {
      state.profilesDirty = true;
      localStorage.setItem(STORAGE_KEYS.PROFILES_DIRTY, "1");
    } else {
      state.profilesDirty = false;
      localStorage.removeItem(STORAGE_KEYS.PROFILES_DIRTY);
    }
    updateProfileChip();
    updateSyncPill();
  }

  function updateProfileChip() {
    const p = getActiveProfile();
    if (!p) return;
    const avatar = $("profile-avatar");
    const nameEl = $("profile-chip-name");
    const lockEl = $("profile-lock-indicator");
    if (avatar) avatar.textContent = (p.name || "?").trim().slice(0, 1).toUpperCase();
    if (nameEl) nameEl.textContent = p.name;
    if (lockEl) {
      if (isProfileProtected(p)) {
        lockEl.textContent = isProfileUnlocked(p) ? "🔓" : "🔒";
        lockEl.title = isProfileUnlocked(p) ? "Protegido (desbloqueado)" : "Bloqueado";
      } else {
        lockEl.textContent = "";
        lockEl.title = "Sin contraseña";
      }
    }
  }

  /* ==========================================================================
     Data Store (Base JSON + Per-Profile LocalStorage)
     ========================================================================== */

  function loadGlobalStorage() {
    try {
      const gh = JSON.parse(localStorage.getItem(STORAGE_KEYS.GH_CONFIG) || "null");
      if (gh) {
        if (gh.repo) $("gh-repo").value = gh.repo;
        if (gh.token) $("gh-token").value = gh.token;
      }
    } catch {
      // ignore
    }

    try {
      const savedProfiles = JSON.parse(localStorage.getItem(STORAGE_KEYS.PROFILES_DATA) || "null");
      if (savedProfiles && Array.isArray(savedProfiles.profiles) && savedProfiles.profiles.length > 0) {
        state.profilesData = mergeProfilesData(DEFAULT_PROFILES_DATA, savedProfiles);
      } else {
        state.profilesData = JSON.parse(JSON.stringify(DEFAULT_PROFILES_DATA));
      }
    } catch {
      state.profilesData = JSON.parse(JSON.stringify(DEFAULT_PROFILES_DATA));
    }
    state.profilesDirty = localStorage.getItem(STORAGE_KEYS.PROFILES_DIRTY) === "1";

    try {
      const u = JSON.parse(localStorage.getItem(STORAGE_KEYS.UNLOCKED_MAP) || "{}");
      state.unlockedHashes = u && typeof u === "object" ? u : {};
    } catch {
      state.unlockedHashes = {};
    }

    const savedActive = localStorage.getItem(STORAGE_KEYS.ACTIVE_PROFILE);
    const validIds = new Set(getProfilesList().map((p) => p.id));
    state.activeProfileId = savedActive && validIds.has(savedActive)
      ? savedActive
      : state.profilesData.defaultProfileId || "javi";
  }

  function getProfileIdeasPath(profile = getActiveProfile()) {
    if (profile?.ideasPath) return profile.ideasPath;
    if (!profile || profile.id === "javi") return "data/ideas.json";
    return `data/profiles/${profile.id}/ideas.json`;
  }

  function loadProfileStorage(profileId = state.activeProfileId) {
    state.editingSessionId = null;
    state.editingIdeaId = null;
    state.progressExercise = "";
    state.progressGym = "all";
    state.historyLimit = 25;

    try {
      const cached = JSON.parse(localStorage.getItem(profileStorageKey(STORAGE_KEYS.CACHED_BASE, profileId)) || "null");
      state.baseSessions = Array.isArray(cached) ? cached : [];
    } catch {
      state.baseSessions = [];
    }

    try {
      const loc = JSON.parse(localStorage.getItem(profileStorageKey(STORAGE_KEYS.LOCAL_SESSIONS, profileId)) || "[]");
      state.localSessions = Array.isArray(loc) ? loc : [];
    } catch {
      state.localSessions = [];
    }

    try {
      const del = JSON.parse(localStorage.getItem(profileStorageKey(STORAGE_KEYS.DELETED_IDS, profileId)) || "[]");
      state.deletedIds = new Set(Array.isArray(del) ? del : []);
    } catch {
      state.deletedIds = new Set();
    }

    try {
      const draft = JSON.parse(localStorage.getItem(profileStorageKey(STORAGE_KEYS.DRAFT, profileId)) || "null");
      state.draft = draft && typeof draft === "object" ? draft : null;
    } catch {
      state.draft = null;
    }
    if (!state.draft) {
      state.draft = createEmptyDraft();
    }

    const defaultHabits = profileId === "javi"
      ? JSON.parse(JSON.stringify(DEFAULT_HABITS_DATA))
      : { habits: [], logs: {} };
    try {
      const hab = JSON.parse(localStorage.getItem(profileStorageKey(STORAGE_KEYS.HABITS_DATA, profileId)) || "null");
      if (hab && Array.isArray(hab.habits) && hab.logs && typeof hab.logs === "object") {
        state.habitsData = hab;
      } else {
        state.habitsData = defaultHabits;
      }
    } catch {
      state.habitsData = defaultHabits;
    }
    state.habitsDirty = localStorage.getItem(profileStorageKey(STORAGE_KEYS.HABITS_DIRTY, profileId)) === "1";
    const today = todayISO();
    const todayDt = parseISODate(today);
    state.habitSelectedDate = today;
    state.calendarYear = todayDt.getFullYear();
    state.calendarMonth = todayDt.getMonth();
    state.calendarSelectedDate = today;

    try {
      const hiddenArr = JSON.parse(localStorage.getItem(profileStorageKey(STORAGE_KEYS.CALENDAR_HIDDEN, profileId)) || "[]");
      state.calendarHiddenItems = new Set(Array.isArray(hiddenArr) ? hiddenArr : []);
    } catch {
      state.calendarHiddenItems = new Set();
    }

    try {
      const ideas = JSON.parse(localStorage.getItem(profileStorageKey(STORAGE_KEYS.IDEAS_DATA, profileId)) || "null");
      state.ideas = Array.isArray(ideas) ? ideas : [];
    } catch {
      state.ideas = [];
    }
    state.ideasDirty = localStorage.getItem(profileStorageKey(STORAGE_KEYS.IDEAS_DIRTY, profileId)) === "1";
  }

  function migrateLegacyIdeasForActiveProfile() {
    const profileId = state.activeProfileId;
    if (!profileId || profileId === "javi") return 0;

    const flagKey = profileStorageKey("pg_ideas_migrated_v1", profileId);
    if (localStorage.getItem(flagKey) === "1") return 0;

    let recovered = 0;
    try {
      const legacyRaw = localStorage.getItem(STORAGE_KEYS.IDEAS_DATA);
      const legacy = JSON.parse(legacyRaw || "[]");
      if (Array.isArray(legacy) && legacy.length > 0) {
        const customIdeas = legacy.filter(
          (it) => it && it.id && !String(it.id).startsWith("idea-roadmap-") && !it.deleted
        );
        if (customIdeas.length > 0) {
          const existingIds = new Set(state.ideas.map((it) => it.id));
          const toAdd = customIdeas.filter((it) => !existingIds.has(it.id));
          if (toAdd.length > 0) {
            state.ideas = mergeIdeasLists(state.ideas, toAdd);
            persistIdeas(true);
            recovered = toAdd.length;
          }
        }
      }
    } catch {
      // ignore malformed legacy storage
    }

    localStorage.setItem(flagKey, "1");
    return recovered;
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
    localStorage.setItem(profileStorageKey(STORAGE_KEYS.LOCAL_SESSIONS), JSON.stringify(state.localSessions));
    localStorage.setItem(profileStorageKey(STORAGE_KEYS.DELETED_IDS), JSON.stringify([...state.deletedIds]));
  }

  function persistDraft() {
    localStorage.setItem(profileStorageKey(STORAGE_KEYS.DRAFT), JSON.stringify(state.draft));
  }

  function persistHabits(markDirty = true) {
    localStorage.setItem(profileStorageKey(STORAGE_KEYS.HABITS_DATA), JSON.stringify(state.habitsData));
    if (markDirty) {
      state.habitsDirty = true;
      localStorage.setItem(profileStorageKey(STORAGE_KEYS.HABITS_DIRTY), "1");
    } else {
      state.habitsDirty = false;
      localStorage.removeItem(profileStorageKey(STORAGE_KEYS.HABITS_DIRTY));
    }
    updateSyncPill();
  }

  function persistIdeas(markDirty = true) {
    localStorage.setItem(profileStorageKey(STORAGE_KEYS.IDEAS_DATA), JSON.stringify(state.ideas));
    if (markDirty) {
      state.ideasDirty = true;
      localStorage.setItem(profileStorageKey(STORAGE_KEYS.IDEAS_DIRTY), "1");
    } else {
      state.ideasDirty = false;
      localStorage.removeItem(profileStorageKey(STORAGE_KEYS.IDEAS_DIRTY));
    }
    updateIdeasNavBadge();
    updateSyncPill();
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
    const metaTheme = $("meta-theme-color");
    if (metaTheme) {
      metaTheme.setAttribute("content", theme === "dark" ? "#141413" : "#f6f5f0");
    }
    const icon = $("theme-icon");
    if (theme === "dark") {
      icon.innerHTML =
        '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>';
    } else {
      icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
    }
  }

  function renderActiveView() {
    const profile = getActiveProfile();
    const locked = !isProfileUnlocked(profile);
    const lockedScreen = $("locked-profile-screen");

    if (locked) {
      document.querySelectorAll(".view-panel").forEach((el) => el.classList.remove("is-active"));
      if (lockedScreen) {
        lockedScreen.hidden = false;
        $("locked-profile-heading").textContent = `Perfil de ${profile.name} bloqueado`;
        $("locked-profile-desc").textContent = `Ingresá la contraseña de ${profile.name} para ver y modificar sus datos.`;
      }
      updateFloatingDock();
      return;
    }

    if (lockedScreen) lockedScreen.hidden = true;
    document.querySelectorAll(".view-panel").forEach((el) => {
      el.classList.toggle("is-active", el.id === `view-${state.activeView}`);
    });

    if (state.activeView === "habitos") {
      renderHabitsView();
    } else if (state.activeView === "progreso") {
      renderProgressView();
    } else if (state.activeView === "historial") {
      renderHistoryView();
    } else if (state.activeView === "ideas") {
      renderIdeasView();
    } else {
      renderLoggerView();
    }
    updateFloatingDock();
  }

  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll("[data-view]").forEach((btn) => {
      const isActive = btn.dataset.view === viewName;
      btn.classList.toggle("is-active", isActive);
      if (isActive) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    renderActiveView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ==========================================================================
     Rest Timer (with overtime tracking & floating bubble)
     ========================================================================== */

  function formatMMSS(totalSeconds) {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function isTimerOvertime() {
    return state.timer.overtimeNotified && state.timer.remaining <= 0;
  }

  function isTimerActiveSession() {
    return state.timer.running || state.timer.overtimeNotified || state.timer.remaining !== state.timer.preset;
  }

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

  function updateFloatingDock() {
    const profile = getActiveProfile();
    const locked = !isProfileUnlocked(profile);
    const fab = $("fab-add-exercise");
    const bubble = $("floating-timer");

    if (fab) {
      fab.hidden = locked || state.activeView !== "registrar";
    }
    if (bubble) {
      bubble.hidden = locked || !isTimerActiveSession();
    }
  }

  function renderTimer() {
    const overtime = isTimerOvertime();
    const extraSecs = overtime ? Math.abs(state.timer.remaining) : 0;
    const clockText = overtime ? `+${formatMMSS(extraSecs)}` : formatMMSS(state.timer.remaining);

    $("timer-clock").textContent = clockText;
    const labelEl = $("timer-label");
    if (labelEl) {
      labelEl.textContent = overtime ? "Tiempo extra" : "Descanso";
    }
    const subEl = $("timer-sub");
    if (subEl) {
      if (overtime) {
        subEl.textContent = `Total ${formatMMSS(state.timer.preset + extraSecs)}`;
        subEl.hidden = false;
      } else {
        subEl.hidden = true;
      }
    }

    $("btn-timer-toggle").textContent = state.timer.running
      ? "Pausar"
      : isTimerActiveSession()
        ? "Reanudar"
        : "Iniciar";

    const strip = $("timer-strip");
    strip.classList.toggle("is-running", state.timer.running && !overtime);
    strip.classList.toggle("is-overtime", overtime);
    strip.classList.toggle("is-paused", !state.timer.running && isTimerActiveSession());
    strip.classList.toggle("is-done", false);

    // Sync floating timer bubble
    const bubble = $("floating-timer");
    if (bubble) {
      $("floating-timer-clock").textContent = clockText;
      const tag = $("floating-timer-tag");
      if (tag) tag.hidden = !overtime;

      bubble.classList.toggle("is-running", state.timer.running && !overtime);
      bubble.classList.toggle("is-overtime", overtime);
      bubble.classList.toggle("is-paused", !state.timer.running && isTimerActiveSession());

      const toggleBtn = $("btn-floating-timer-toggle");
      const toggleIcon = $("floating-timer-toggle-icon");
      if (toggleBtn && toggleIcon) {
        toggleBtn.setAttribute("aria-label", state.timer.running ? "Pausar descanso" : "Reanudar descanso");
        toggleBtn.title = state.timer.running ? "Pausar" : "Reanudar";
        toggleIcon.innerHTML = state.timer.running
          ? '<rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect>'
          : '<polygon points="6 4 20 12 6 20 6 4"></polygon>';
      }
    }

    updateFloatingDock();
  }

  function tickTimer() {
    if (!state.timer.running || state.timer.endAt === null) return;
    const diffMs = state.timer.endAt - Date.now();
    if (diffMs > 0) {
      state.timer.remaining = Math.ceil(diffMs / 1000);
    } else {
      const overSecs = Math.floor(-diffMs / 1000);
      state.timer.remaining = -overSecs;
      if (!state.timer.overtimeNotified) {
        state.timer.overtimeNotified = true;
        playBeep();
        if (navigator.vibrate) {
          try {
            navigator.vibrate([180, 90, 180]);
          } catch {
            // Vibration unsupported or blocked
          }
        }
        showToast("Descanso cumplido · contando tiempo extra");
      }
    }
    renderTimer();
  }

  function startTimer(secondsOverride = null) {
    if (secondsOverride !== null) {
      state.timer.preset = secondsOverride;
      state.timer.remaining = secondsOverride;
      state.timer.overtimeNotified = false;
    } else if (!state.timer.overtimeNotified && state.timer.remaining <= 0) {
      state.timer.remaining = state.timer.preset;
    }
    state.timer.running = true;
    state.timer.endAt = Date.now() + state.timer.remaining * 1000;
    clearInterval(state.timer.intervalId);
    state.timer.intervalId = setInterval(tickTimer, 250);
    renderTimer();
  }

  function stopTimer() {
    state.timer.running = false;
    clearInterval(state.timer.intervalId);
    state.timer.intervalId = null;
    renderTimer();
  }

  function resetTimer() {
    stopTimer();
    state.timer.remaining = state.timer.preset;
    state.timer.overtimeNotified = false;
    renderTimer();
  }

  function initTimer() {
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const secs = Number(btn.dataset.seconds);
        document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        state.timer.preset = secs;
        resetTimer();
      });
    });

    $("btn-timer-toggle").addEventListener("click", () => {
      if (state.timer.running) stopTimer();
      else startTimer();
    });

    $("btn-timer-reset").addEventListener("click", resetTimer);

    $("btn-floating-timer-toggle")?.addEventListener("click", () => {
      if (state.timer.running) stopTimer();
      else startTimer();
    });

    $("btn-floating-timer-reset")?.addEventListener("click", resetTimer);

    $("btn-floating-timer-jump")?.addEventListener("click", () => {
      if (state.activeView !== "registrar") {
        switchView("registrar");
      } else {
        $("timer-strip")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.timer.running) {
        tickTimer();
      }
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

    const chipsHtml = recent
      .map((name) => `<button type="button" class="chip" data-quick-ex="${escapeHtml(name)}">+ ${escapeHtml(name)}</button>`)
      .join("");
    $("recent-exercise-chips").innerHTML = chipsHtml;
    const quickChips = $("quick-add-recent-chips");
    if (quickChips) {
      quickChips.innerHTML = chipsHtml;
    }
  }

  function renderExerciseRefBanner(inputId, bannerId) {
    const input = $(inputId);
    const banner = $(bannerId);
    if (!input || !banner) return;
    const name = input.value.trim();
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

  function updateAddExerciseRef() {
    renderExerciseRefBanner("add-exercise-input", "add-exercise-ref");
    renderExerciseRefBanner("quick-add-exercise-input", "quick-add-exercise-ref");
  }

  function addExerciseToDraft(rawName, { scrollToAdded = false } = {}) {
    const trimmed = rawName.trim();
    if (!trimmed) {
      showToast("Escribí el nombre del ejercicio");
      return false;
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
    const quickInput = $("quick-add-exercise-input");
    if (quickInput) quickInput.value = "";
    const quickRef = $("quick-add-exercise-ref");
    if (quickRef) quickRef.hidden = true;
    renderLoggerView();

    if (scrollToAdded) {
      const cards = $("active-exercises")?.querySelectorAll(".exercise-card");
      const lastCard = cards && cards.length > 0 ? cards[cards.length - 1] : null;
      if (lastCard) {
        lastCard.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
    return true;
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
                      <input type="number" class="stepper-input" data-field="reps" min="0" max="200" step="0.5" value="${s.reps ?? ""}" placeholder="0" />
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
                  <div class="shorthand-pill">${escapeHtml(shorthand)} · ${doneCount}/${ex.sets.length} hechas · ${Math.round(totalReps * 10) / 10} reps</div>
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
    const totalReps = Math.round(
      state.draft.exercises.reduce(
        (acc, ex) => acc + ex.sets.reduce((s2, s) => s2 + (Number(s.reps) || 0), 0),
        0
      ) * 10
    ) / 10;

    if (totalEx === 0) {
      $("session-summary-text").textContent = "Agregá tu primer ejercicio para empezar a contar series.";
    } else {
      const editPrefix = state.editingSessionId ? "Editando sesión · " : "";
      $("session-summary-text").innerHTML = `${editPrefix}<strong>${totalEx}</strong> ejercicios · <strong>${doneSets}/${totalSets}</strong> series · <strong>${totalReps}</strong> reps`;
    }

    $("btn-save-session").textContent = state.editingSessionId ? "Actualizar sesión" : "Guardar sesión";
  }

  function saveCurrentSession() {
    if (!ensureProfileUnlocked()) return;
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

    // Floating + button and quick-add exercise modal
    const quickDialog = $("quick-add-exercise-dialog");
    const quickInput = $("quick-add-exercise-input");

    function openQuickAddDialog() {
      if (!ensureProfileUnlocked()) return;
      if (state.activeView !== "registrar") {
        switchView("registrar");
      }
      if (quickDialog && typeof quickDialog.showModal === "function") {
        if (quickInput) quickInput.value = "";
        const quickRef = $("quick-add-exercise-ref");
        if (quickRef) quickRef.hidden = true;
        if (!quickDialog.open) quickDialog.showModal();
        quickInput?.focus();
      } else {
        $("add-exercise-input")?.scrollIntoView({ behavior: "smooth", block: "center" });
        $("add-exercise-input")?.focus();
      }
    }

    $("fab-add-exercise")?.addEventListener("click", openQuickAddDialog);

    $("btn-close-quick-add")?.addEventListener("click", () => {
      quickDialog?.close();
    });

    quickDialog?.addEventListener("click", (e) => {
      if (e.target === quickDialog) quickDialog.close();
    });

    quickInput?.addEventListener("input", () => {
      renderExerciseRefBanner("quick-add-exercise-input", "quick-add-exercise-ref");
    });

    $("quick-add-exercise-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      if (addExerciseToDraft(quickInput?.value || "", { scrollToAdded: true })) {
        quickDialog?.close();
      }
    });

    $("quick-add-recent-chips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-quick-ex]");
      if (!btn) return;
      if (addExerciseToDraft(btn.dataset.quickEx, { scrollToAdded: true })) {
        quickDialog?.close();
      }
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
        if (setObj.done && (!state.timer.running || isTimerOvertime())) {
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
      weeks[i].totalReps = Math.round(weeks[i].totalReps * 10) / 10;
      const prev = i > 0 ? weeks[i - 1] : null;
      weeks[i].weightDelta = prev && weeks[i].hasWeight && prev.hasWeight
        ? Math.round((weeks[i].maxWeight - prev.maxWeight) * 10) / 10
        : null;
      weeks[i].repsDelta = prev ? Math.round((weeks[i].totalReps - prev.totalReps) * 10) / 10 : null;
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

    const localCount = getPendingSyncCount();
    $("local-changes-badge").textContent = localCount === 0 ? "Sin cambios locales" : `${localCount} pendientes de sync`;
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

  /* ==========================================================================
     VIEW: Habits ("Hábitos diarios")
     ========================================================================== */

  function normalizeHabitLogEntry(raw) {
    if (!raw) return null;
    if (typeof raw === "string") {
      return raw === "done" || raw === "missed" ? { status: raw, updatedAt: "1970-01-01T00:00:00.000Z" } : null;
    }
    if (typeof raw === "object") {
      const status = raw.status === "done" || raw.status === "missed" ? raw.status : null;
      return { status, updatedAt: raw.updatedAt || "1970-01-01T00:00:00.000Z" };
    }
    return null;
  }

  function getHabitStatus(dateIso, habitId) {
    const dayMap = state.habitsData.logs?.[dateIso];
    if (!dayMap) return null;
    const entry = normalizeHabitLogEntry(dayMap[habitId]);
    return entry ? entry.status : null;
  }

  function getActiveHabits() {
    return (state.habitsData.habits || []).filter((h) => !h.archived && !h.deleted);
  }

  function setHabitStatus(dateIso, habitId, nextStatus) {
    if (!ensureProfileUnlocked()) return;
    if (!state.habitsData.logs) state.habitsData.logs = {};
    if (!state.habitsData.logs[dateIso]) state.habitsData.logs[dateIso] = {};
    state.habitsData.logs[dateIso][habitId] = {
      status: nextStatus === "done" || nextStatus === "missed" ? nextStatus : null,
      updatedAt: new Date().toISOString(),
    };
    persistHabits(true);
    renderHabitsView();
    scheduleAutoSync();
  }

  function computeHabitStreak(habitId) {
    const today = todayISO();
    let cursor = today;
    const todayStatus = getHabitStatus(today, habitId);
    if (todayStatus === "missed") return 0;
    if (!todayStatus) {
      cursor = addDaysISO(today, -1);
    }
    let streak = 0;
    for (let i = 0; i < 3650; i++) {
      if (getHabitStatus(cursor, habitId) === "done") {
        streak += 1;
        cursor = addDaysISO(cursor, -1);
      } else {
        break;
      }
    }
    return streak;
  }

  function computeHabitWindowStats(habitId, days) {
    const today = todayISO();
    let done = 0;
    let missed = 0;
    for (let i = 0; i < days; i++) {
      const iso = addDaysISO(today, -i);
      const st = getHabitStatus(iso, habitId);
      if (st === "done") done += 1;
      else if (st === "missed") missed += 1;
    }
    const marked = done + missed;
    const pct = marked > 0 ? Math.round((done / marked) * 100) : null;
    return { done, missed, marked, pct };
  }

  function mergeHabitsData(remote, local) {
    const r = remote && typeof remote === "object" ? remote : { habits: [], logs: {} };
    const l = local && typeof local === "object" ? local : { habits: [], logs: {} };

    const habitsById = new Map();
    const order = [];
    for (const src of [r.habits || [], l.habits || []]) {
      for (const h of src) {
        if (!h || !h.id) continue;
        const prev = habitsById.get(h.id);
        if (!prev) {
          habitsById.set(h.id, { ...h });
          order.push(h.id);
        } else {
          const prevTs = prev.updatedAt || prev.createdAt || "";
          const curTs = h.updatedAt || h.createdAt || "";
          if (curTs >= prevTs) {
            habitsById.set(h.id, { ...prev, ...h });
          }
        }
      }
    }

    const mergedLogs = {};
    const allDates = new Set([...Object.keys(r.logs || {}), ...Object.keys(l.logs || {})]);
    for (const dateIso of allDates) {
      const rDay = (r.logs && r.logs[dateIso]) || {};
      const lDay = (l.logs && l.logs[dateIso]) || {};
      const mergedDay = {};
      const allHids = new Set([...Object.keys(rDay), ...Object.keys(lDay)]);
      for (const hid of allHids) {
        const re = normalizeHabitLogEntry(rDay[hid]);
        const le = normalizeHabitLogEntry(lDay[hid]);
        if (re && le) {
          mergedDay[hid] = le.updatedAt >= re.updatedAt ? le : re;
        } else if (le) {
          mergedDay[hid] = le;
        } else if (re) {
          mergedDay[hid] = re;
        }
      }
      if (Object.keys(mergedDay).length > 0) {
        mergedLogs[dateIso] = mergedDay;
      }
    }

    return {
      habits: order.map((id) => habitsById.get(id)),
      logs: mergedLogs,
    };
  }

  function renderHabitsView() {
    const today = todayISO();
    if (!state.habitSelectedDate || state.habitSelectedDate > today) {
      state.habitSelectedDate = today;
    }
    const selDate = state.habitSelectedDate;
    const isToday = selDate === today;
    const isYesterday = selDate === addDaysISO(today, -1);

    $("habit-day-label").textContent = isToday ? "Hoy" : isYesterday ? "Ayer" : formatDateHuman(selDate);
    $("habit-day-sub").textContent = isToday || isYesterday ? formatDateHuman(selDate) : selDate;
    $("habit-day-input").value = selDate;
    $("habit-day-input").max = today;
    $("habit-day-next").disabled = selDate >= today;
    $("habit-day-today").hidden = isToday;

    const activeHabits = getActiveHabits();

    // 1. Check-in list for selected day
    const checkinList = $("habit-checkin-list");
    if (activeHabits.length === 0) {
      checkinList.innerHTML = `
        <div class="empty-state" style="padding: 20px;">
          <strong>No tenés hábitos activos</strong>
          <p>Agregá uno abajo para empezar a tachar día a día.</p>
        </div>
      `;
    } else {
      checkinList.innerHTML = activeHabits
        .map((h) => {
          const st = getHabitStatus(selDate, h.id);
          const streak = computeHabitStreak(h.id);
          const stats30 = computeHabitWindowStats(h.id, 30);
          const streakText = streak > 0 ? `Racha: ${streak} ${streak === 1 ? "día" : "días"}` : "Sin racha";
          const pctText = stats30.pct !== null ? `${stats30.pct}% (30d)` : "Sin registros aún";

          return `
            <div class="habit-row ${st === "done" ? "is-done" : st === "missed" ? "is-missed" : ""}" data-habit-id="${escapeHtml(h.id)}">
              <div class="habit-row-info">
                <span class="habit-row-name">${escapeHtml(h.name)}</span>
                <div class="habit-row-meta">
                  <span>${streakText}</span>
                  <span>·</span>
                  <span class="mono">${pctText}</span>
                </div>
              </div>
              <div class="habit-row-actions">
                <button
                  type="button"
                  class="habit-toggle-btn is-green-btn"
                  data-habit-action="mark-done"
                  aria-pressed="${st === "done" ? "true" : "false"}"
                >
                  <span aria-hidden="true">✓</span>
                  <span>Cumplí</span>
                </button>
                <button
                  type="button"
                  class="habit-toggle-btn is-red-btn"
                  data-habit-action="mark-missed"
                  aria-pressed="${st === "missed" ? "true" : "false"}"
                >
                  <span aria-hidden="true">✕</span>
                  <span>No</span>
                </button>
              </div>
            </div>
          `;
        })
        .join("");
    }

    // 2. KPI summary cards
    const todayDone = activeHabits.filter((h) => getHabitStatus(today, h.id) === "done").length;
    const todayMissed = activeHabits.filter((h) => getHabitStatus(today, h.id) === "missed").length;
    let total30Done = 0;
    let total30Missed = 0;
    let bestStreak = 0;
    let bestStreakName = "";

    for (const h of activeHabits) {
      const s30 = computeHabitWindowStats(h.id, 30);
      total30Done += s30.done;
      total30Missed += s30.missed;
      const st = computeHabitStreak(h.id);
      if (st > bestStreak) {
        bestStreak = st;
        bestStreakName = h.name;
      }
    }

    const total30Marked = total30Done + total30Missed;
    const total30Pct = total30Marked > 0 ? Math.round((total30Done / total30Marked) * 100) : null;

    $("habit-kpis").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Hoy</div>
        <div class="kpi-value">${todayDone}/${activeHabits.length}</div>
        <div class="kpi-sub">${todayMissed > 0 ? `${todayMissed} en rojo` : todayDone === activeHabits.length && activeHabits.length > 0 ? "Día completo" : "En curso"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Cumplimiento 30d</div>
        <div class="kpi-value">${total30Pct !== null ? `${total30Pct}%` : "—"}</div>
        <div class="kpi-sub">${total30Done} verde · ${total30Missed} rojo</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Mejor racha</div>
        <div class="kpi-value">${bestStreak} <span style="font-size:0.85rem;font-weight:500;">${bestStreak === 1 ? "día" : "días"}</span></div>
        <div class="kpi-sub">${bestStreak > 0 ? escapeHtml(bestStreakName) : "Empezá hoy"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Hábitos activos</div>
        <div class="kpi-value">${activeHabits.length}</div>
        <div class="kpi-sub">Fuera del gym</div>
      </div>
    `;

    // 2b. Interactive monthly calendar (habits + gym with selectable filters)
    renderHabitCalendar(activeHabits);

    // 3. Excel-style daily matrix (rows = days, cols = habits)
    const days = state.habitRangeDays;
    const thead = $("habit-matrix-head");
    const tbody = $("habit-matrix-body");

    if (activeHabits.length === 0) {
      thead.innerHTML = "";
      tbody.innerHTML = `<tr><td style="padding:24px;color:var(--ink-muted);">Agregá al menos un hábito para ver la planilla diaria.</td></tr>`;
    } else {
      thead.innerHTML = `
        <tr>
          <th scope="col">Día</th>
          ${activeHabits
            .map((h) => {
              const s = computeHabitWindowStats(h.id, days);
              const pctLabel = s.pct !== null ? `${s.pct}%` : "—";
              return `<th scope="col">${escapeHtml(h.name)}<span class="habit-col-pct">${pctLabel}</span></th>`;
            })
            .join("")}
        </tr>
      `;

      const rowsHtml = [];
      for (let i = 0; i < days; i++) {
        const iso = addDaysISO(today, -i);
        const dt = parseISODate(iso);
        const dayShort = `${DAYS_ES[dt.getDay()]} ${dt.getDate()} ${MONTHS_ES[dt.getMonth()]}`;
        const subTag = i === 0 ? "Hoy" : i === 1 ? "Ayer" : String(dt.getFullYear());
        const rowClass = [i === 0 ? "is-today" : "", iso === selDate ? "is-selected-day" : ""].filter(Boolean).join(" ");

        const cellsHtml = activeHabits
          .map((h) => {
            const st = getHabitStatus(iso, h.id);
            const cls = st === "done" ? "is-done" : st === "missed" ? "is-missed" : "is-empty";
            const symbol = st === "done" ? "✓" : st === "missed" ? "✕" : "·";
            const stateDesc = st === "done" ? "cumplido" : st === "missed" ? "no cumplido" : "sin marcar";
            return `
              <td>
                <button
                  type="button"
                  class="habit-cell ${cls}"
                  data-grid-date="${iso}"
                  data-grid-habit="${escapeHtml(h.id)}"
                  aria-label="${escapeHtml(h.name)}, ${dayShort}: ${stateDesc}. Tocar para cambiar."
                >${symbol}</button>
              </td>
            `;
          })
          .join("");

        rowsHtml.push(`
          <tr class="${rowClass}">
            <th scope="row">
              <button type="button" class="habit-day-cell-btn" data-select-day="${iso}" title="Ver o editar este día arriba">
                <span class="habit-day-cell-main">${dayShort}</span>
                <span class="habit-day-cell-sub">${subTag}</span>
              </button>
            </th>
            ${cellsHtml}
          </tr>
        `);
      }
      tbody.innerHTML = rowsHtml.join("");
    }

    // 4. Manage habits section
    const allHabits = (state.habitsData.habits || []).filter((h) => !h.deleted);
    $("manage-habits-count").textContent = String(allHabits.length);
    $("manage-habits-list").innerHTML = allHabits
      .map((h) => {
        return `
          <div class="manage-habit-item ${h.archived ? "is-archived" : ""}" data-manage-habit="${escapeHtml(h.id)}">
            <div>
              <strong>${escapeHtml(h.name)}</strong>
              ${h.archived ? `<span class="badge" style="margin-left:6px;">Archivado</span>` : ""}
            </div>
            <div class="manage-habit-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-manage-action="rename">Renombrar</button>
              ${
                h.archived
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-manage-action="restore">Restaurar</button>
                     <button type="button" class="btn btn-danger btn-sm" data-manage-action="delete">Eliminar</button>`
                  : `<button type="button" class="btn btn-ghost btn-sm" data-manage-action="archive" style="color:var(--danger);">Archivar</button>`
              }
            </div>
          </div>
        `;
      })
      .join("");
  }

  function persistCalendarHidden() {
    localStorage.setItem(
      profileStorageKey(STORAGE_KEYS.CALENDAR_HIDDEN),
      JSON.stringify([...state.calendarHiddenItems])
    );
  }

  function getSessionsByDateMap() {
    const byDate = new Map();
    for (const s of getMergedSessions()) {
      if (!s.date) continue;
      if (!byDate.has(s.date)) byDate.set(s.date, []);
      byDate.get(s.date).push(s);
    }
    return byDate;
  }

  function renderHabitCalendar(activeHabits) {
    const gridEl = $("cal-grid");
    const filtersEl = $("cal-filters");
    const detailEl = $("cal-day-detail");
    if (!gridEl || !filtersEl || !detailEl) return;

    const today = todayISO();
    const todayDt = parseISODate(today);
    if (state.calendarYear === null || state.calendarMonth === null) {
      state.calendarYear = todayDt.getFullYear();
      state.calendarMonth = todayDt.getMonth();
    }

    const year = state.calendarYear;
    const month = state.calendarMonth;
    const isCurrentMonth = year === todayDt.getFullYear() && month === todayDt.getMonth();
    const monthPrefix = `${year}-${String(month + 1).padStart(2, "0")}`;

    $("cal-month-label").textContent = `${MONTHS_FULL_ES[month]} ${year}`;
    $("cal-next-month").disabled = isCurrentMonth;
    $("cal-today-btn").hidden = isCurrentMonth;

    // Build selectable filter items: Gym + active habits
    const allItems = [
      { key: "gym", label: "Gym", kind: "gym" },
      ...activeHabits.map((h) => ({ key: h.id, label: h.name, kind: "habit", habit: h })),
    ];

    const visibleItems = allItems.filter((it) => !state.calendarHiddenItems.has(it.key));
    const hasHidden = visibleItems.length < allItems.length;

    filtersEl.innerHTML =
      allItems
        .map((it) => {
          const active = !state.calendarHiddenItems.has(it.key);
          const dotClass = it.kind === "gym" ? "is-gym" : "is-done";
          return `
            <button
              type="button"
              class="cal-filter-chip ${active ? "is-active" : ""} ${it.kind === "gym" ? "is-gym-chip" : ""}"
              data-cal-filter="${escapeHtml(it.key)}"
              aria-pressed="${active ? "true" : "false"}"
            >
              <span class="cal-dot ${dotClass}" aria-hidden="true"></span>
              <span>${escapeHtml(it.label)}</span>
            </button>
          `;
        })
        .join("") +
      (hasHidden
        ? `<button type="button" class="cal-filter-reset" data-cal-filter="__all__">Mostrar todo</button>`
        : "");

    const sessionsByDate = getSessionsByDateMap();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstDow = (new Date(year, month, 1).getDay() + 6) % 7; // Monday = 0

    // Ensure selected date is within the displayed month
    if (!state.calendarSelectedDate || !state.calendarSelectedDate.startsWith(monthPrefix)) {
      state.calendarSelectedDate = isCurrentMonth ? today : `${monthPrefix}-01`;
    }

    const singleItem = visibleItems.length === 1 ? visibleItems[0] : null;
    const showGym = visibleItems.some((it) => it.kind === "gym");
    const visibleHabits = visibleItems.filter((it) => it.kind === "habit");

    let gymDaysInMonth = 0;
    let habitDoneInMonth = 0;
    let habitMissedInMonth = 0;

    const cells = [];
    for (let p = 0; p < firstDow; p++) {
      cells.push('<div class="cal-cell is-pad" aria-hidden="true"></div>');
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${monthPrefix}-${String(d).padStart(2, "0")}`;
      const isFuture = iso > today;
      const isToday = iso === today;
      const isSelected = iso === state.calendarSelectedDate;

      const daySessions = sessionsByDate.get(iso) || [];
      const hasGym = daySessions.length > 0;

      if (!isFuture) {
        if (showGym && hasGym) gymDaysInMonth++;
        for (const it of visibleHabits) {
          const st = getHabitStatus(iso, it.key);
          if (st === "done") habitDoneInMonth++;
          else if (st === "missed") habitMissedInMonth++;
        }
      }

      const cellClasses = ["cal-cell"];
      if (isFuture) cellClasses.push("is-future");
      if (isToday) cellClasses.push("is-today");
      if (isSelected) cellClasses.push("is-selected");

      let innerIndicators = "";
      const ariaParts = [formatDateHuman(iso)];

      if (!isFuture && visibleItems.length > 0) {
        if (singleItem) {
          if (singleItem.kind === "gym") {
            if (hasGym) {
              cellClasses.push("is-single-gym");
              innerIndicators = '<span class="cal-single-mark" aria-hidden="true">●</span>';
              ariaParts.push(`Gym: ${daySessions.length === 1 ? "entrenaste" : `${daySessions.length} sesiones`}`);
            } else {
              ariaParts.push("Sin gym");
            }
          } else {
            const st = getHabitStatus(iso, singleItem.key);
            if (st === "done") {
              cellClasses.push("is-single-done");
              innerIndicators = '<span class="cal-single-mark" aria-hidden="true">✓</span>';
              ariaParts.push(`${singleItem.label}: cumplido`);
            } else if (st === "missed") {
              cellClasses.push("is-single-missed");
              innerIndicators = '<span class="cal-single-mark" aria-hidden="true">✕</span>';
              ariaParts.push(`${singleItem.label}: no cumplido`);
            } else {
              ariaParts.push(`${singleItem.label}: sin marcar`);
            }
          }
        } else {
          // Multi-item mode: crisp dots in consistent filter order
          let allVisHabitsDone = visibleHabits.length > 0;
          let anyVisHabitMissed = false;

          const dots = visibleItems.map((it) => {
            if (it.kind === "gym") {
              if (hasGym) {
                ariaParts.push("Gym: sí");
                return `<span class="cal-dot is-gym" title="Gym: entrenaste"></span>`;
              }
              ariaParts.push("Gym: no");
              return `<span class="cal-dot is-empty" title="Gym: sin entrenamiento"></span>`;
            }
            const st = getHabitStatus(iso, it.key);
            if (st === "done") {
              ariaParts.push(`${it.label}: cumplido`);
              return `<span class="cal-dot is-done" title="${escapeHtml(it.label)}: cumplido"></span>`;
            }
            allVisHabitsDone = false;
            if (st === "missed") {
              anyVisHabitMissed = true;
              ariaParts.push(`${it.label}: no cumplido`);
              return `<span class="cal-dot is-missed" title="${escapeHtml(it.label)}: no cumplido"></span>`;
            }
            ariaParts.push(`${it.label}: sin marcar`);
            return `<span class="cal-dot is-empty" title="${escapeHtml(it.label)}: sin marcar"></span>`;
          });

          if (showGym && hasGym) cellClasses.push("has-gym");
          if (allVisHabitsDone && !anyVisHabitMissed) cellClasses.push("all-habits-done");
          else if (anyVisHabitMissed) cellClasses.push("has-missed");

          innerIndicators = `<span class="cal-dots" aria-hidden="true">${dots.join("")}</span>`;
        }
      }

      cells.push(`
        <button
          type="button"
          class="${cellClasses.join(" ")}"
          data-cal-date="${iso}"
          aria-label="${escapeHtml(ariaParts.join(" · "))}"
          aria-pressed="${isSelected ? "true" : "false"}"
          ${isFuture ? "disabled" : ""}
        >
          <span class="cal-day-num mono">${d}</span>
          ${innerIndicators}
        </button>
      `);
    }

    gridEl.innerHTML = cells.join("");

    // Update monthly summary line
    const summaryEl = $("cal-month-summary");
    if (summaryEl) {
      if (visibleItems.length === 0) {
        summaryEl.textContent = "Elegí al menos un elemento abajo para verlo en el calendario.";
      } else {
        const parts = [];
        if (showGym) {
          parts.push(`${gymDaysInMonth} ${gymDaysInMonth === 1 ? "día de gym" : "días de gym"}`);
        }
        if (visibleHabits.length > 0) {
          const marked = habitDoneInMonth + habitMissedInMonth;
          const pct = marked > 0 ? Math.round((habitDoneInMonth / marked) * 100) : null;
          parts.push(
            pct !== null
              ? `${habitDoneInMonth}/${marked} hábitos (${pct}%)`
              : "Sin hábitos marcados este mes"
          );
        }
        summaryEl.textContent = parts.join(" · ");
      }
    }

    // Selected day detail panel
    const selIso = state.calendarSelectedDate;
    const selFuture = selIso > today;
    const selSessions = sessionsByDate.get(selIso) || [];

    if (visibleItems.length === 0) {
      detailEl.innerHTML = `<p class="helper-text" style="margin:0;">Activá Gym o algún hábito arriba para inspeccionar cada día.</p>`;
      return;
    }

    const detailRows = visibleItems
      .map((it) => {
        if (it.kind === "gym") {
          if (selSessions.length > 0) {
            const desc = selSessions
              .map((s) => {
                const exCount = s.exercises.length;
                const gymLabel = s.gym ? `${s.gym} · ` : "";
                return `${gymLabel}${exCount} ${exCount === 1 ? "ejercicio" : "ejercicios"}`;
              })
              .join(" / ");
            return `
              <div class="cal-detail-row is-gym">
                <div class="cal-detail-info">
                  <span class="cal-dot is-gym" aria-hidden="true"></span>
                  <div>
                    <strong>Gym</strong>
                    <span class="cal-detail-meta">${escapeHtml(desc)}</span>
                  </div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-cal-open-history="${selIso}">Ver en historial</button>
              </div>
            `;
          }
          return `
            <div class="cal-detail-row">
              <div class="cal-detail-info">
                <span class="cal-dot is-empty" aria-hidden="true"></span>
                <div>
                  <strong>Gym</strong>
                  <span class="cal-detail-meta">Sin entrenamiento registrado</span>
                </div>
              </div>
              <span class="badge">No</span>
            </div>
          `;
        }

        const st = getHabitStatus(selIso, it.key);
        const dotCls = st === "done" ? "is-done" : st === "missed" ? "is-missed" : "is-empty";
        const statusText = st === "done" ? "Cumplido" : st === "missed" ? "No cumplido" : "Sin marcar";
        return `
          <div class="cal-detail-row ${st === "done" ? "is-done" : st === "missed" ? "is-missed" : ""}">
            <div class="cal-detail-info">
              <span class="cal-dot ${dotCls}" aria-hidden="true"></span>
              <div>
                <strong>${escapeHtml(it.label)}</strong>
                <span class="cal-detail-meta">${statusText}</span>
              </div>
            </div>
            ${
              selFuture
                ? ""
                : `<div class="cal-detail-actions">
                     <button
                       type="button"
                       class="cal-mini-btn is-green ${st === "done" ? "is-active" : ""}"
                       data-cal-habit-date="${selIso}"
                       data-cal-habit-id="${escapeHtml(it.key)}"
                       data-cal-habit-target="done"
                       aria-pressed="${st === "done" ? "true" : "false"}"
                       title="Marcar cumplido"
                     >✓</button>
                     <button
                       type="button"
                       class="cal-mini-btn is-red ${st === "missed" ? "is-active" : ""}"
                       data-cal-habit-date="${selIso}"
                       data-cal-habit-id="${escapeHtml(it.key)}"
                       data-cal-habit-target="missed"
                       aria-pressed="${st === "missed" ? "true" : "false"}"
                       title="Marcar no cumplido"
                     >✕</button>
                   </div>`
            }
          </div>
        `;
      })
      .join("");

    detailEl.innerHTML = `
      <div class="cal-detail-head">
        <strong>${formatDateHuman(selIso)}</strong>
        ${selIso === today ? '<span class="badge">Hoy</span>' : ""}
      </div>
      <div class="cal-detail-list">${detailRows}</div>
    `;
  }

  function initHabitsEvents() {
    $("habit-day-prev").addEventListener("click", () => {
      state.habitSelectedDate = addDaysISO(state.habitSelectedDate || todayISO(), -1);
      renderHabitsView();
    });

    $("habit-day-next").addEventListener("click", () => {
      const next = addDaysISO(state.habitSelectedDate || todayISO(), 1);
      if (next <= todayISO()) {
        state.habitSelectedDate = next;
        renderHabitsView();
      }
    });

    $("habit-day-today").addEventListener("click", () => {
      state.habitSelectedDate = todayISO();
      renderHabitsView();
    });

    $("habit-day-input").addEventListener("change", (e) => {
      const val = e.target.value;
      if (!val) return;
      state.habitSelectedDate = val > todayISO() ? todayISO() : val;
      renderHabitsView();
    });

    $("habit-checkin-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-habit-action]");
      if (!btn) return;
      const row = btn.closest(".habit-row");
      const habitId = row?.dataset.habitId;
      if (!habitId) return;

      const dateIso = state.habitSelectedDate || todayISO();
      const current = getHabitStatus(dateIso, habitId);
      const target = btn.dataset.habitAction === "mark-done" ? "done" : "missed";
      const next = current === target ? null : target;
      setHabitStatus(dateIso, habitId, next);
    });

    // Calendar navigation, filters, day selection & quick actions
    $("cal-prev-month")?.addEventListener("click", () => {
      if (state.calendarMonth === 0) {
        state.calendarMonth = 11;
        state.calendarYear -= 1;
      } else {
        state.calendarMonth -= 1;
      }
      renderHabitCalendar(getActiveHabits());
    });

    $("cal-next-month")?.addEventListener("click", () => {
      const todayDt = parseISODate(todayISO());
      const isCurrent = state.calendarYear === todayDt.getFullYear() && state.calendarMonth === todayDt.getMonth();
      if (isCurrent) return;
      if (state.calendarMonth === 11) {
        state.calendarMonth = 0;
        state.calendarYear += 1;
      } else {
        state.calendarMonth += 1;
      }
      renderHabitCalendar(getActiveHabits());
    });

    $("cal-today-btn")?.addEventListener("click", () => {
      const today = todayISO();
      const todayDt = parseISODate(today);
      state.calendarYear = todayDt.getFullYear();
      state.calendarMonth = todayDt.getMonth();
      state.calendarSelectedDate = today;
      renderHabitCalendar(getActiveHabits());
    });

    $("cal-filters")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cal-filter]");
      if (!btn) return;
      const key = btn.dataset.calFilter;
      if (key === "__all__") {
        state.calendarHiddenItems.clear();
      } else if (state.calendarHiddenItems.has(key)) {
        state.calendarHiddenItems.delete(key);
      } else {
        state.calendarHiddenItems.add(key);
      }
      persistCalendarHidden();
      renderHabitCalendar(getActiveHabits());
    });

    $("cal-grid")?.addEventListener("click", (e) => {
      const cell = e.target.closest("[data-cal-date]");
      if (!cell || cell.disabled) return;
      const iso = cell.dataset.calDate;
      state.calendarSelectedDate = iso;
      state.habitSelectedDate = iso;
      renderHabitsView();
    });

    $("cal-day-detail")?.addEventListener("click", (e) => {
      const histBtn = e.target.closest("[data-cal-open-history]");
      if (histBtn) {
        const dateIso = histBtn.dataset.calOpenHistory;
        const searchEl = $("history-search");
        if (searchEl) searchEl.value = dateIso;
        const gymEl = $("history-gym");
        if (gymEl) gymEl.value = "all";
        switchView("historial");
        return;
      }

      const habitBtn = e.target.closest("[data-cal-habit-id]");
      if (!habitBtn) return;
      const dateIso = habitBtn.dataset.calHabitDate;
      const habitId = habitBtn.dataset.calHabitId;
      const target = habitBtn.dataset.calHabitTarget;
      const current = getHabitStatus(dateIso, habitId);
      const next = current === target ? null : target;
      setHabitStatus(dateIso, habitId, next);
    });

    $("habit-range").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-habit-range]");
      if (!btn) return;
      state.habitRangeDays = Number(btn.dataset.habitRange);
      $("habit-range")
        .querySelectorAll(".segmented-btn")
        .forEach((b) => b.classList.toggle("is-active", b === btn));
      renderHabitsView();
    });

    $("habit-matrix-body").addEventListener("click", (e) => {
      const dayBtn = e.target.closest("[data-select-day]");
      if (dayBtn) {
        state.habitSelectedDate = dayBtn.dataset.selectDay;
        renderHabitsView();
        return;
      }

      const cell = e.target.closest("[data-grid-date][data-grid-habit]");
      if (!cell) return;
      const dateIso = cell.dataset.gridDate;
      const habitId = cell.dataset.gridHabit;
      const current = getHabitStatus(dateIso, habitId);
      const next = current === null ? "done" : current === "done" ? "missed" : null;
      setHabitStatus(dateIso, habitId, next);
    });

    $("add-habit-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!ensureProfileUnlocked()) return;
      const input = $("new-habit-name");
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return;
      }

      const duplicate = getActiveHabits().some((h) => normalizeText(h.name) === normalizeText(name));
      if (duplicate) {
        showToast("Ya existe un hábito con ese nombre");
        input.focus();
        return;
      }

      const slug = normalizeText(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 18) || "hab";
      const now = new Date().toISOString();
      state.habitsData.habits.push({
        id: `hab-${slug}-${Date.now().toString(36).slice(-4)}`,
        name,
        createdAt: todayISO(),
        updatedAt: now,
        archived: false,
      });
      persistHabits(true);
      input.value = "";
      renderHabitsView();
      showToast(`Hábito "${name}" agregado`);
      scheduleAutoSync();
    });

    $("manage-habits-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-manage-action]");
      if (!btn) return;
      if (!ensureProfileUnlocked()) return;
      const item = btn.closest(".manage-habit-item");
      const habitId = item?.dataset.manageHabit;
      const habit = (state.habitsData.habits || []).find((h) => h.id === habitId);
      if (!habit) return;

      const action = btn.dataset.manageAction;
      if (action === "rename") {
        const nextName = prompt("Nuevo nombre para el hábito:", habit.name);
        if (!nextName || !nextName.trim()) return;
        habit.name = nextName.trim().slice(0, 40);
        habit.updatedAt = new Date().toISOString();
        persistHabits(true);
        renderHabitsView();
        showToast("Hábito renombrado");
        scheduleAutoSync();
      } else if (action === "archive") {
        if (!confirm(`¿Archivar el hábito "${habit.name}"? Se conserva su historial y podés restaurarlo cuando quieras.`)) return;
        habit.archived = true;
        habit.updatedAt = new Date().toISOString();
        persistHabits(true);
        renderHabitsView();
        showToast(`Hábito "${habit.name}" archivado`);
        scheduleAutoSync();
      } else if (action === "restore") {
        habit.archived = false;
        habit.updatedAt = new Date().toISOString();
        persistHabits(true);
        renderHabitsView();
        showToast(`Hábito "${habit.name}" restaurado`);
        scheduleAutoSync();
      } else if (action === "delete") {
        if (!confirm(`¿Eliminar definitivamente el hábito "${habit.name}"?`)) return;
        habit.deleted = true;
        habit.archived = true;
        habit.updatedAt = new Date().toISOString();
        persistHabits(true);
        renderHabitsView();
        showToast("Hábito eliminado");
        scheduleAutoSync();
      }
    });
  }

  /* ==========================================================================
     VIEW: Ideas & App Modifications ("Ideas y mejoras")
     ========================================================================== */

  function mergeIdeasLists(remote, local) {
    const byId = new Map();
    for (const list of [remote || [], local || []]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || !item.id) continue;
        const prev = byId.get(item.id);
        if (!prev) {
          byId.set(item.id, { ...item });
        } else {
          const prevTs = prev.updatedAt || prev.createdAt || "";
          const curTs = item.updatedAt || item.createdAt || "";
          if (curTs >= prevTs) {
            byId.set(item.id, { ...prev, ...item });
          }
        }
      }
    }
    return [...byId.values()].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  }

  function getActiveIdeas() {
    return (state.ideas || []).filter((it) => !it.deleted);
  }

  function updateIdeasNavBadge() {
    const badge = $("nav-ideas-count");
    if (!badge) return;
    if (!isProfileUnlocked(getActiveProfile())) {
      badge.hidden = true;
      return;
    }
    const pendingCount = getActiveIdeas().filter((it) => it.status !== "done").length;
    if (pendingCount > 0) {
      badge.textContent = String(pendingCount);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  function renderIdeasView() {
    updateIdeasNavBadge();
    const all = getActiveIdeas();
    const pending = all.filter((it) => it.status !== "done");
    const done = all.filter((it) => it.status === "done");

    // Update filter button counts
    const filterEl = $("ideas-filter");
    const btnPending = filterEl.querySelector('[data-ideas-filter="pending"]');
    const btnDone = filterEl.querySelector('[data-ideas-filter="done"]');
    const btnAll = filterEl.querySelector('[data-ideas-filter="all"]');
    if (btnPending) btnPending.textContent = `Pendientes (${pending.length})`;
    if (btnDone) btnDone.textContent = `Hechas (${done.length})`;
    if (btnAll) btnAll.textContent = `Todas (${all.length})`;

    const visible =
      state.ideasFilter === "pending"
        ? pending
        : state.ideasFilter === "done"
          ? done
          : [...pending, ...done];

    const list = $("ideas-list");
    if (visible.length === 0) {
      const msg =
        state.ideasFilter === "done"
          ? "Todavía no marcaste ninguna idea como hecha."
          : "No hay ideas pendientes. Anotá arriba cualquier mejora que se te ocurra.";
      list.innerHTML = `<div class="card empty-state"><strong>Lista vacía</strong><p>${msg}</p></div>`;
      return;
    }

    list.innerHTML = visible
      .map((item) => {
        const isDone = item.status === "done";
        const isEditing = state.editingIdeaId === item.id;
        const dateIso = (item.createdAt || todayISO()).slice(0, 10);
        const dateLabel = /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? formatShortDate(dateIso) : "";

        const bodyHtml = isEditing
          ? `
            <div class="idea-edit-box">
              <textarea class="textarea" data-idea-edit-input rows="3" maxlength="600">${escapeHtml(item.text)}</textarea>
              <div class="idea-edit-actions">
                <button type="button" class="btn btn-ghost btn-sm" data-idea-action="cancel-edit">Cancelar</button>
                <button type="button" class="btn btn-primary btn-sm" data-idea-action="save-edit">Guardar</button>
              </div>
            </div>
          `
          : `<p class="idea-text">${escapeHtml(item.text)}</p>`;

        return `
          <article class="idea-card ${isDone ? "is-done" : ""}" data-idea-id="${escapeHtml(item.id)}">
            <button
              type="button"
              class="idea-check-btn"
              data-idea-action="toggle-status"
              aria-pressed="${isDone ? "true" : "false"}"
              aria-label="${isDone ? "Marcar como pendiente" : "Marcar como hecha"}"
              title="${isDone ? "Marcar como pendiente" : "Marcar como hecha"}"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
            <div class="idea-body">
              ${bodyHtml}
              <div class="idea-meta">
                <span class="badge ${item.area === "Datos" || item.area === "Progreso" ? "badge-accent" : ""}">${escapeHtml(item.area || "General")}</span>
                ${isDone ? `<span class="badge badge-sage">Hecha</span>` : `<span class="badge">Pendiente</span>`}
                ${dateLabel ? `<span class="mono">${dateLabel}</span>` : ""}
              </div>
            </div>
            <div class="idea-actions">
              ${isEditing ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-idea-action="edit">Editar</button>`}
              <button type="button" class="btn btn-ghost btn-sm" data-idea-action="delete" style="color:var(--danger);">Borrar</button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function initIdeasEvents() {
    $("add-idea-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!ensureProfileUnlocked()) return;
      const textarea = $("idea-text");
      const text = textarea.value.trim();
      if (!text) {
        textarea.focus();
        return;
      }
      const checkedArea = $("add-idea-form").querySelector('input[name="idea_area"]:checked');
      const area = checkedArea ? checkedArea.value : "General";
      const now = new Date().toISOString();

      state.ideas.unshift({
        id: `idea-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        text,
        area,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      });

      persistIdeas(true);
      textarea.value = "";
      state.ideasFilter = "pending";
      $("ideas-filter")
        .querySelectorAll(".segmented-btn")
        .forEach((b) => b.classList.toggle("is-active", b.dataset.ideasFilter === "pending"));
      renderIdeasView();
      showToast("Idea guardada");
      scheduleAutoSync();
    });

    $("idea-text").addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        $("add-idea-form").requestSubmit();
      }
    });

    $("ideas-filter").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ideas-filter]");
      if (!btn) return;
      state.ideasFilter = btn.dataset.ideasFilter;
      $("ideas-filter")
        .querySelectorAll(".segmented-btn")
        .forEach((b) => b.classList.toggle("is-active", b === btn));
      renderIdeasView();
    });

    $("btn-copy-ideas").addEventListener("click", async () => {
      const pending = getActiveIdeas().filter((it) => it.status !== "done");
      if (pending.length === 0) {
        showToast("No hay ideas pendientes para copiar");
        return;
      }
      const md = pending.map((it) => `- [${it.area || "General"}] ${it.text}`).join("\n");
      try {
        await navigator.clipboard.writeText(md);
        showToast(`${pending.length} ideas copiadas`);
      } catch {
        showToast("No se pudo copiar al portapapeles");
      }
    });

    $("ideas-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-idea-action]");
      if (!btn) return;
      if (!ensureProfileUnlocked()) return;
      const card = btn.closest(".idea-card");
      const id = card?.dataset.ideaId;
      const item = state.ideas.find((it) => it.id === id);
      if (!item) return;

      const action = btn.dataset.ideaAction;
      if (action === "toggle-status") {
        item.status = item.status === "done" ? "pending" : "done";
        item.updatedAt = new Date().toISOString();
        persistIdeas(true);
        renderIdeasView();
        scheduleAutoSync();
      } else if (action === "edit") {
        state.editingIdeaId = item.id;
        renderIdeasView();
        const inp = $("ideas-list").querySelector(`[data-idea-id="${CSS.escape(item.id)}"] [data-idea-edit-input]`);
        if (inp) inp.focus();
      } else if (action === "cancel-edit") {
        state.editingIdeaId = null;
        renderIdeasView();
      } else if (action === "save-edit") {
        const inp = card.querySelector("[data-idea-edit-input]");
        const nextText = (inp?.value || "").trim();
        if (!nextText) {
          showToast("El texto no puede quedar vacío");
          return;
        }
        item.text = nextText;
        item.updatedAt = new Date().toISOString();
        state.editingIdeaId = null;
        persistIdeas(true);
        renderIdeasView();
        showToast("Idea actualizada");
        scheduleAutoSync();
      } else if (action === "delete") {
        if (!confirm("¿Borrar esta idea?")) return;
        item.deleted = true;
        item.updatedAt = new Date().toISOString();
        if (state.editingIdeaId === item.id) state.editingIdeaId = null;
        persistIdeas(true);
        renderIdeasView();
        showToast("Idea borrada");
        scheduleAutoSync();
      }
    });
  }

  /* ==========================================================================
     Profile Switcher, Password Auth & Profile Creation Modal
     ========================================================================== */

  function renderProfileDialog() {
    const active = getActiveProfile();
    const listEl = $("profile-list");
    const profiles = getProfilesList();

    listEl.innerHTML = profiles
      .map((p) => {
        const isActive = p.id === active.id;
        const protectedFlag = isProfileProtected(p);
        const unlocked = isProfileUnlocked(p);
        const statusText = protectedFlag
          ? unlocked
            ? "Protegido con contraseña · desbloqueado"
            : "Protegido con contraseña"
          : "Sin contraseña configurada";

        let actionHtml = "";
        if (isActive) {
          if (protectedFlag && unlocked) {
            actionHtml = `<button type="button" class="btn btn-secondary btn-sm" data-profile-action="lock" data-profile-id="${escapeHtml(p.id)}">Bloquear</button>`;
          } else if (protectedFlag && !unlocked) {
            actionHtml = `<button type="button" class="btn btn-primary btn-sm" data-profile-action="unlock" data-profile-id="${escapeHtml(p.id)}">Desbloquear</button>`;
          }
        } else {
          actionHtml = `<button type="button" class="btn btn-secondary btn-sm" data-profile-action="switch" data-profile-id="${escapeHtml(p.id)}">${protectedFlag && !unlocked ? "Entrar 🔒" : "Cambiar"}</button>`;
        }

        return `
          <div class="profile-item ${isActive ? "is-active" : ""}">
            <div class="profile-item-left">
              <span class="profile-avatar" aria-hidden="true">${escapeHtml((p.name || "?").trim().slice(0, 1).toUpperCase())}</span>
              <div class="profile-item-meta">
                <div class="profile-item-name">
                  <span>${escapeHtml(p.name)}</span>
                  ${isActive ? `<span class="badge badge-accent">Activo</span>` : ""}
                </div>
                <span class="profile-item-sub">${statusText}</span>
              </div>
            </div>
            <div class="profile-item-actions">${actionHtml}</div>
          </div>
        `;
      })
      .join("");

    // Unlock panel visibility
    const unlockBox = $("profile-unlock-box");
    const securityBox = $("profile-security-box");
    const pendingTarget = state.pendingUnlockProfileId ? getProfileById(state.pendingUnlockProfileId) : null;

    if (pendingTarget && isProfileProtected(pendingTarget) && !isProfileUnlocked(pendingTarget)) {
      unlockBox.hidden = false;
      $("unlock-heading").textContent = `Ingresá la contraseña de ${pendingTarget.name}`;
      $("unlock-error").hidden = true;
      $("unlock-password-input").value = "";
    } else {
      unlockBox.hidden = true;
      state.pendingUnlockProfileId = null;
    }

    // Security panel for currently active profile (only shown when active profile is unlocked)
    if (isProfileUnlocked(active)) {
      securityBox.hidden = false;
      const hasPw = isProfileProtected(active);
      $("security-heading").textContent = `Contraseña de ${active.name}`;
      $("security-status-badge").textContent = hasPw ? "Protegido 🔒" : "Sin contraseña";
      $("security-status-badge").className = hasPw ? "badge badge-sage" : "badge badge-accent";
      $("security-helper").textContent = hasPw
        ? "Tu perfil está protegido. Para cambiar tu contraseña, ingresá primero la actual."
        : "Configurá una contraseña para que otros usuarios no puedan entrar ni modificar tus datos.";
      $("pw-current-wrap").hidden = !hasPw;
      $("pw-current").required = hasPw;
      $("btn-save-password").textContent = hasPw ? "Cambiar contraseña" : "Guardar contraseña";
      $("security-error").hidden = true;
    } else {
      securityBox.hidden = true;
    }
  }

  function openProfileDialog({ unlockProfileId = null } = {}) {
    state.pendingUnlockProfileId = unlockProfileId;
    $("profile-password-form").reset();
    $("create-profile-form").reset();
    $("security-error").hidden = true;
    $("create-profile-error").hidden = true;
    renderProfileDialog();

    const dlg = $("profile-dialog");
    if (!dlg.open) dlg.showModal();
    if (unlockProfileId && !$("profile-unlock-box").hidden) {
      $("unlock-password-input").focus();
    }
  }

  async function switchProfile(profileId) {
    const target = getProfileById(profileId);
    if (!target) return;

    if (isProfileProtected(target) && !isProfileUnlocked(target)) {
      state.pendingUnlockProfileId = target.id;
      renderProfileDialog();
      $("unlock-password-input").focus();
      return;
    }

    state.activeProfileId = target.id;
    localStorage.setItem(STORAGE_KEYS.ACTIVE_PROFILE, target.id);
    loadProfileStorage(target.id);
    updateProfileChip();

    const dlg = $("profile-dialog");
    if (dlg.open) dlg.close();

    // Refresh data for the newly selected profile (GitHub API if connected, else static JSON)
    const { token } = getGhConfig();
    if (token) {
      const ok = await syncWithGitHub({ silent: true, pullOnly: true });
      if (!ok) await loadStaticProfileFiles(target);
    } else {
      await loadStaticProfileFiles(target);
    }

    updateHeaderStats();
    updateIdeasNavBadge();
    refreshDatalists();
    renderActiveView();
    showToast(`Perfil activo: ${target.name}`);
  }

  function initProfileEvents() {
    const dlg = $("profile-dialog");

    // Light dismiss fallback for browsers without native <dialog closedby="any"> (e.g., Safari)
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dlg.addEventListener("pointerdown", (e) => {
        pressedOutside = outside(e);
      });
      dlg.addEventListener("pointerup", (e) => {
        if (pressedOutside && outside(e)) dlg.close();
      });
    }

    $("btn-profile-switcher").addEventListener("click", () => openProfileDialog());
    $("btn-close-profile-dialog").addEventListener("click", () => dlg.close());

    $("btn-locked-unlock").addEventListener("click", () => {
      openProfileDialog({ unlockProfileId: state.activeProfileId });
    });
    $("btn-locked-switch").addEventListener("click", () => openProfileDialog());

    $("profile-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-profile-action]");
      if (!btn) return;
      const action = btn.dataset.profileAction;
      const pid = btn.dataset.profileId;
      if (action === "switch") {
        switchProfile(pid);
      } else if (action === "unlock") {
        state.pendingUnlockProfileId = pid;
        renderProfileDialog();
        $("unlock-password-input").focus();
      } else if (action === "lock") {
        lockProfile(pid);
        updateIdeasNavBadge();
        renderProfileDialog();
      }
    });

    $("btn-cancel-unlock").addEventListener("click", () => {
      state.pendingUnlockProfileId = null;
      renderProfileDialog();
    });

    $("profile-unlock-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const targetId = state.pendingUnlockProfileId || state.activeProfileId;
      const target = getProfileById(targetId);
      const pw = $("unlock-password-input").value;
      const errEl = $("unlock-error");
      if (!target || !pw) return;

      const candidateHash = await hashPassword(pw, target.passwordSalt);
      if (candidateHash !== target.passwordHash) {
        errEl.textContent = "Contraseña incorrecta. Probá de nuevo.";
        errEl.hidden = false;
        $("unlock-password-input").select();
        return;
      }

      errEl.hidden = true;
      markProfileUnlocked(target);
      state.pendingUnlockProfileId = null;
      if (target.id !== state.activeProfileId) {
        await switchProfile(target.id);
      } else {
        updateProfileChip();
        updateHeaderStats();
        updateIdeasNavBadge();
        renderActiveView();
        dlg.close();
        showToast(`Perfil de ${target.name} desbloqueado`);
      }
    });

    $("profile-password-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const active = getActiveProfile();
      const errEl = $("security-error");
      errEl.hidden = true;

      if (!isProfileUnlocked(active)) {
        errEl.textContent = "Desbloqueá el perfil antes de cambiar la contraseña.";
        errEl.hidden = false;
        return;
      }

      const currentPw = $("pw-current").value;
      const newPw = $("pw-new").value;
      const confirmPw = $("pw-confirm").value;

      if (isProfileProtected(active)) {
        const curHash = await hashPassword(currentPw, active.passwordSalt);
        if (curHash !== active.passwordHash) {
          errEl.textContent = "La contraseña actual no coincide.";
          errEl.hidden = false;
          $("pw-current").focus();
          return;
        }
      }

      if (newPw.length < 4) {
        errEl.textContent = "Usá al menos 4 caracteres.";
        errEl.hidden = false;
        $("pw-new").focus();
        return;
      }

      if (newPw !== confirmPw) {
        errEl.textContent = "Las contraseñas nuevas no coinciden.";
        errEl.hidden = false;
        $("pw-confirm").focus();
        return;
      }

      const salt = generateSalt();
      const hash = await hashPassword(newPw, salt);
      active.passwordSalt = salt;
      active.passwordHash = hash;
      active.updatedAt = new Date().toISOString();

      markProfileUnlocked(active);
      persistProfiles(true);
      $("profile-password-form").reset();
      renderProfileDialog();
      showToast(`Contraseña guardada para ${active.name}`);
      scheduleAutoSync();
    });

    $("create-profile-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = $("create-profile-error");
      errEl.hidden = true;

      const name = $("new-profile-name").value.trim();
      const pw = $("new-profile-pw").value;
      const pw2 = $("new-profile-pw-confirm").value;

      if (!name) {
        errEl.textContent = "Ingresá un nombre para el perfil.";
        errEl.hidden = false;
        return;
      }
      if (pw.length < 4) {
        errEl.textContent = "La contraseña debe tener al menos 4 caracteres.";
        errEl.hidden = false;
        return;
      }
      if (pw !== pw2) {
        errEl.textContent = "Las contraseñas no coinciden.";
        errEl.hidden = false;
        return;
      }

      const slugBase = normalizeText(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "user";
      const existingIds = new Set(getProfilesList().map((p) => p.id));
      let id = slugBase;
      let suffix = 2;
      while (existingIds.has(id)) {
        id = `${slugBase}-${suffix++}`;
      }

      const salt = generateSalt();
      const hash = await hashPassword(pw, salt);
      const now = new Date().toISOString();
      const newProfile = {
        id,
        name,
        workoutsPath: `data/profiles/${id}/workouts.json`,
        habitsPath: `data/profiles/${id}/habits.json`,
        ideasPath: `data/profiles/${id}/ideas.json`,
        passwordHash: hash,
        passwordSalt: salt,
        passwordRevision: 0,
        createdAt: now,
        updatedAt: now,
      };

      state.profilesData.profiles.push(newProfile);
      markProfileUnlocked(newProfile);
      persistProfiles(true);

      $("create-profile-form").reset();
      $("create-profile-details").open = false;

      await switchProfile(newProfile.id);
      scheduleAutoSync();
    });
  }

  /* ==========================================================================
     GitHub Multi-File Bidirectional Sync (profiles + workouts + habits + ideas)
     ========================================================================== */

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

  function getPendingSyncCount() {
    return (
      state.localSessions.length +
      state.deletedIds.size +
      (state.habitsDirty ? 1 : 0) +
      (state.ideasDirty ? 1 : 0) +
      (state.profilesDirty ? 1 : 0)
    );
  }

  function updateSyncPill() {
    const pill = $("sync-pill");
    if (!pill) return;
    const { token } = getGhConfig();
    const pendingCount = getPendingSyncCount();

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

  function scheduleAutoSync() {
    if (!getGhConfig().token) return;
    clearTimeout(state.syncDebounceTimer);
    state.syncDebounceTimer = setTimeout(() => {
      syncWithGitHub({ silent: true });
    }, 1500);
  }

  function cacheBaseSessions(list, profileId = state.activeProfileId) {
    try {
      localStorage.setItem(profileStorageKey(STORAGE_KEYS.CACHED_BASE, profileId), JSON.stringify(list));
    } catch {
      // storage quota full; safe to ignore
    }
  }

  async function fetchGitHubJsonFile(repo, token, path, { allowMissing = false } = {}) {
    const apiUrl = `https://api.github.com/repos/${repo}/contents/${path}`;
    const headers = {
      Accept: "application/vnd.github+json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${apiUrl}?t=${Date.now()}`, { headers, cache: "no-store" });
    if (res.status === 404 && allowMissing) {
      return { sha: null, data: null };
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    const meta = await res.json();
    const parsed = JSON.parse(decodeBase64Utf8(meta.content));
    return { sha: meta.sha, data: parsed };
  }

  async function putGitHubJsonFile(repo, token, path, dataObj, sha, message) {
    const apiUrl = `https://api.github.com/repos/${repo}/contents/${path}`;
    const jsonStr = JSON.stringify(dataObj, null, 2) + "\n";
    const body = {
      message,
      content: encodeBase64Utf8(jsonStr),
    };
    if (sha) body.sha = sha;

    const putRes = await fetch(apiUrl, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!putRes.ok) {
      const err = await putRes.json().catch(() => ({}));
      throw new Error(err.message || `HTTP ${putRes.status}`);
    }
  }

  async function syncWithGitHub({ silent = false, pullOnly = false } = {}) {
    const { repo, token } = getGhConfig();
    if (!repo || !token) {
      if (!silent) showToast("Completá el repo y el token de GitHub");
      return false;
    }

    if (state.syncInFlight) {
      state.syncQueued = true;
      return true;
    }

    state.syncInFlight = true;
    localStorage.setItem(STORAGE_KEYS.GH_CONFIG, JSON.stringify({ repo, token }));
    const btn = $("btn-gh-push");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Sincronizando…";
    }
    state.syncStatus = "syncing";
    updateSyncPill();

    let pushedAnything = false;

    try {
      // 1. Profiles manifest
      const remoteProfiles = await fetchGitHubJsonFile(repo, token, "data/profiles.json", { allowMissing: true });
      const mergedProfiles = mergeProfilesData(remoteProfiles.data, state.profilesData);
      state.profilesData = mergedProfiles;
      if ((state.profilesDirty || !remoteProfiles.sha) && !pullOnly) {
        await putGitHubJsonFile(
          repo,
          token,
          "data/profiles.json",
          mergedProfiles,
          remoteProfiles.sha,
          `chore: sync profiles (${todayISO()})`
        );
        persistProfiles(false);
        pushedAnything = true;
      } else {
        persistProfiles(state.profilesDirty);
      }

      const activeProfile = getActiveProfile();
      const canPushProfile = !pullOnly && isProfileUnlocked(activeProfile);

      // 2. Active profile workouts
      const workoutsPath = activeProfile.workoutsPath || "data/workouts.json";
      const remoteWorkouts = await fetchGitHubJsonFile(repo, token, workoutsPath, { allowMissing: true });
      const remoteSessions = Array.isArray(remoteWorkouts.data) ? remoteWorkouts.data : [];
      const hasWorkoutChanges = state.localSessions.length > 0 || state.deletedIds.size > 0;

      const byId = new Map();
      for (const s of remoteSessions) {
        if (!state.deletedIds.has(s.id)) byId.set(s.id, s);
      }
      for (const s of state.localSessions) {
        if (!state.deletedIds.has(s.id)) {
          const { isLocal, ...clean } = s;
          byId.set(clean.id, clean);
        }
      }
      const mergedWorkouts = [...byId.values()].sort((a, b) =>
        `${a.date} ${a.time || "00:00"}`.localeCompare(`${b.date} ${b.time || "00:00"}`)
      );

      if ((hasWorkoutChanges || !remoteWorkouts.sha) && canPushProfile) {
        await putGitHubJsonFile(
          repo,
          token,
          workoutsPath,
          mergedWorkouts,
          remoteWorkouts.sha,
          `chore: sync ${activeProfile.id} workouts (${todayISO()})`
        );
        state.localSessions = [];
        state.deletedIds.clear();
        persistLocal();
        pushedAnything = true;
      }
      state.baseSessions = mergedWorkouts;
      cacheBaseSessions(mergedWorkouts, activeProfile.id);

      // 3. Active profile habits
      const habitsPath = activeProfile.habitsPath || "data/habits.json";
      const remoteHabits = await fetchGitHubJsonFile(repo, token, habitsPath, { allowMissing: true });
      const mergedHabits = mergeHabitsData(remoteHabits.data, state.habitsData);
      state.habitsData = mergedHabits;
      if ((state.habitsDirty || !remoteHabits.sha) && canPushProfile) {
        await putGitHubJsonFile(
          repo,
          token,
          habitsPath,
          mergedHabits,
          remoteHabits.sha,
          `chore: sync ${activeProfile.id} habits (${todayISO()})`
        );
        persistHabits(false);
        pushedAnything = true;
      } else {
        persistHabits(state.habitsDirty);
      }

      // 4. Active profile ideas
      const ideasPath = getProfileIdeasPath(activeProfile);
      const remoteIdeas = await fetchGitHubJsonFile(repo, token, ideasPath, { allowMissing: true });
      const mergedIdeas = mergeIdeasLists(remoteIdeas.data, state.ideas);
      state.ideas = mergedIdeas;
      if ((state.ideasDirty || !remoteIdeas.sha) && canPushProfile) {
        await putGitHubJsonFile(
          repo,
          token,
          ideasPath,
          mergedIdeas,
          remoteIdeas.sha,
          `chore: sync ${activeProfile.id} ideas (${todayISO()})`
        );
        persistIdeas(false);
        pushedAnything = true;
      } else {
        persistIdeas(state.ideasDirty);
      }

      state.syncStatus = "synced";
      updateProfileChip();
      updateSyncPill();
      updateHeaderStats();
      refreshDatalists();
      renderActiveView();

      if (!silent) {
        showToast(pushedAnything ? "Sincronizado con GitHub" : "Conectado y actualizado desde GitHub");
      } else if (pushedAnything) {
        showToast("Sincronizado con GitHub");
      }
      return true;
    } catch (err) {
      state.syncStatus = "error";
      updateSyncPill();
      if (!silent) showToast(`Error al sincronizar: ${err.message}`);
      return false;
    } finally {
      state.syncInFlight = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Conectar y sincronizar";
      }
      if (state.syncQueued) {
        state.syncQueued = false;
        syncWithGitHub({ silent: true });
      }
    }
  }

  function downloadJsonFile(filename, dataObj) {
    const blob = new Blob([JSON.stringify(dataObj, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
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
        if (!ensureProfileUnlocked()) return;
        loadSessionIntoDraft(session, true);
      } else if (action === "copy") {
        try {
          await navigator.clipboard.writeText(formatSessionAsWhatsApp(session));
          showToast("Sesión copiada en formato WhatsApp");
        } catch {
          showToast("No se pudo copiar");
        }
      } else if (action === "delete") {
        if (!ensureProfileUnlocked()) return;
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
      const p = getActiveProfile();
      const merged = getMergedSessions()
        .map(({ isLocal, ...rest }) => rest)
        .sort((a, b) => `${a.date} ${a.time || "00:00"}`.localeCompare(`${b.date} ${b.time || "00:00"}`));
      downloadJsonFile(`${p.id}-workouts.json`, merged);
      showToast(`${p.id}-workouts.json descargado`);
    });

    $("btn-export-habits").addEventListener("click", () => {
      const p = getActiveProfile();
      downloadJsonFile(`${p.id}-habits.json`, state.habitsData);
      showToast(`${p.id}-habits.json descargado`);
    });

    $("input-import-json").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!ensureProfileUnlocked()) {
        e.target.value = "";
        return;
      }
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.habits) && parsed.logs) {
          state.habitsData = mergeHabitsData(state.habitsData, parsed);
          persistHabits(true);
          renderActiveView();
          showToast("Hábitos importados y combinados");
          scheduleAutoSync();
          return;
        }
        if (!Array.isArray(parsed)) throw new Error("Formato JSON no reconocido");

        // Detect ideas array vs workouts array
        if (parsed.length > 0 && parsed[0].text && !parsed[0].exercises) {
          state.ideas = mergeIdeasLists(state.ideas, parsed);
          persistIdeas(true);
          renderActiveView();
          showToast("Ideas importadas y combinadas");
          scheduleAutoSync();
          return;
        }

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
    const profile = getActiveProfile();
    if (!isProfileUnlocked(profile)) {
      $("header-stats").textContent = `${profile.name} · bloqueado`;
      updateSyncPill();
      return;
    }
    const sessions = getMergedSessions();
    const totalSets = sessions.reduce(
      (sum, s) => sum + s.exercises.reduce((a, e) => a + (e.sets ? e.sets.length : 0), 0),
      0
    );
    $("header-stats").textContent = `${profile.name} · ${sessions.length} sesiones · ${totalSets.toLocaleString("es-AR")} series`;
    updateSyncPill();
  }

  async function loadStaticProfileFiles(profile = getActiveProfile()) {
    const workoutsUrl = `./${profile.workoutsPath || "data/workouts.json"}`;
    const habitsUrl = `./${profile.habitsPath || "data/habits.json"}`;
    const ideasUrl = `./${getProfileIdeasPath(profile)}`;

    try {
      const res = await fetch(workoutsUrl, { cache: "no-cache" });
      if (res.ok) {
        state.baseSessions = await res.json();
        cacheBaseSessions(state.baseSessions, profile.id);
      } else if (res.status === 404) {
        state.baseSessions = [];
      }
    } catch {
      // offline fallback to cached base
    }

    try {
      const res = await fetch(habitsUrl, { cache: "no-cache" });
      if (res.ok) {
        const remoteHabits = await res.json();
        state.habitsData = mergeHabitsData(remoteHabits, state.habitsData);
        persistHabits(state.habitsDirty);
      }
    } catch {
      // offline fallback to local habits
    }

    try {
      const res = await fetch(ideasUrl, { cache: "no-cache" });
      if (res.ok) {
        const remoteIdeas = await res.json();
        state.ideas = mergeIdeasLists(remoteIdeas, state.ideas);
        persistIdeas(state.ideasDirty);
      }
    } catch {
      // offline fallback to local ideas
    }
  }

  async function loadStaticJsonFiles() {
    try {
      const res = await fetch("./data/profiles.json", { cache: "no-cache" });
      if (res.ok) {
        const remoteProfiles = await res.json();
        state.profilesData = mergeProfilesData(remoteProfiles, state.profilesData);
        persistProfiles(state.profilesDirty);
      }
    } catch {
      // offline fallback
    }

    await loadStaticProfileFiles(getActiveProfile());
  }

  async function init() {
    initTheme();
    initTimer();

    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // 1. Cargar perfiles, configuración global y caché offline del perfil activo
    loadGlobalStorage();
    loadProfileStorage(state.activeProfileId);
    const recoveredIdeas = migrateLegacyIdeasForActiveProfile();
    updateProfileChip();

    // 2. Cargar datos actualizados (GitHub API instantáneo si hay token, o ./data/*.json)
    const { token } = getGhConfig();
    if (token) {
      const ok = await syncWithGitHub({ silent: true });
      if (!ok) {
        await loadStaticJsonFiles();
      }
    } else {
      await loadStaticJsonFiles();
    }

    updateProfileChip();
    updateHeaderStats();
    updateIdeasNavBadge();
    refreshDatalists();
    initProfileEvents();
    initLoggerEvents();
    initHabitsEvents();
    initProgressEvents();
    initHistoryEvents();
    initIdeasEvents();
    renderActiveView();
    if (recoveredIdeas > 0) {
      showToast(`Se recuperaron ${recoveredIdeas} ${recoveredIdeas === 1 ? "idea" : "ideas"}`);
    }
  }

  init();
})();

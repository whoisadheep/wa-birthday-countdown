(function (global) {
  "use strict";

  const NORMAL_GRACE_MS = 45 * 1000;
  const FINAL_GRACE_MS = 5 * 60 * 1000;
  const START_SKIP_BUFFER_MS = 5 * 1000;
  const RETRY_INTERVAL_MS = 5 * 1000;
  const MAX_START_MINUTES = 1440;
  const MAX_LOG_ENTRIES = 160;
  const STORAGE_KEY = "waBirthdayStateV1";
  const CONFIG_KEY = "waBirthdayConfigV1";
  const ALARM_NAME = "wa-birthday-tick";

  const LEGACY_DEFAULT_TEMPLATES = [
    "{n} {unit} left!! {emoji}",
    "Tick tock... {n} {unit} to go until {name}'s day {emoji}",
    "Just {n} {unit} left. No pressure, start practicing your birthday smile {emoji}",
    "Countdown check: {n} {unit} remaining {emoji}",
    "{n} {unit} left and the hype is officially real {emoji}",
    "Alert! Only {n} {unit} until it's legally {name}'s birthday {emoji}",
    "Still awake? {n} {unit} left {emoji}",
    "{n} {unit} closer to cake and chaos {emoji}",
    "Friendly reminder: {n} {unit} left {emoji}",
    "Main character timer: {n} {unit} left {emoji}",
    "We are down to {n} {unit}!! {emoji}",
    "Almost there — {n} {unit} left {emoji}",
    "Sending birthday vibes early... {n} {unit} to go {emoji}",
    "{n} {unit} until everyone acts extra nice to you {emoji}",
    "Update: {n} {unit} left. Still counting because you deserve it {emoji}",
    "Current mood: watching the clock for {n} more {unit} {emoji}"
  ];

  const LEGACY_DEFAULT_TEMPLATES_TEXT = LEGACY_DEFAULT_TEMPLATES.join("\n");
  const LEGACY_DEFAULT_EMOJIS = "🎂 🎉 🥳 ✨ 💖 🎈 🍰 🎊 💫 🎁 🫶 🥂 🌟 🔥";

  const loadedTemplates =
    Array.isArray(global.WABirthdayDefaultTemplates) && global.WABirthdayDefaultTemplates.length > 0
      ? global.WABirthdayDefaultTemplates
      : typeof require === "function"
        ? require("./templates.js")
        : LEGACY_DEFAULT_TEMPLATES;

  const DEFAULT_TEMPLATES = loadedTemplates;

  const DEFAULT_MILESTONES = [
    "100: It officially begins!! {n} {unit} left until {name}'s birthday 🎉🔥",
    "75: Three-quarters of the way from 100 — {n} {unit} left {emoji}",
    "60: ONE HOUR LEFT!! {n} {unit} to go ⏰🥳",
    "50: Halfway there!! Only {n} {unit} left {emoji}",
    "30: Half an hour left!! Get ready {emoji}",
    "15: 15 {unit} left!! Final stretch 🎉",
    "10: SINGLE DIGITS INCOMING!! {n} {unit} left {emoji}",
    "5: FIVE {unit} LEFT!! Drumroll please 🥁✨",
    "3: {n} {unit} left... breathe!! {emoji}",
    "2: {n} {unit} left!! Almost midnight {emoji}",
    "1: {n} {unit} LEFT!! Here we go!! 🚀🎂"
  ];

  const DEFAULT_EMOJIS =
    "🎂 🎉 🥳 ✨ 💖 🎈 🍰 🎊 💫 🎁 🫶 🥂 🌟 🔥 🎀 🌸 👑 🦋 🍓 🧁 💅 🪩 💌 🌷 💕 🍭 🍾 🤍";

  const DEFAULT_FINAL_MESSAGE =
    "HAPPY BIRTHDAY {name}!! 🎂🥳🎉\nHope this year brings you ridiculous amounts of joy, good food, and everything you've been wishing for ✨💖";

  function getDefaultTargetTimestamp(nowMs = Date.now()) {
    const d = new Date(nowMs);
    d.setHours(24, 0, 0, 0);
    return d.getTime();
  }

  function pad2(num) {
    return String(Math.floor(Math.abs(num))).padStart(2, "0");
  }

  function toDatetimeLocalValue(timestampMs) {
    const d = new Date(timestampMs);
    if (Number.isNaN(d.getTime())) return "";
    return (
      `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
      `T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    );
  }

  function parseDatetimeLocalValue(value) {
    if (typeof value !== "string") return NaN;
    const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return NaN;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6] || "0");
    const d = new Date(year, month - 1, day, hour, minute, second, 0);
    if (
      d.getFullYear() !== year ||
      d.getMonth() !== month - 1 ||
      d.getDate() !== day ||
      d.getHours() !== hour ||
      d.getMinutes() !== minute
    ) {
      return NaN;
    }
    return d.getTime();
  }

  function getDefaultConfig(nowMs = Date.now()) {
    return {
      targetTimestamp: getDefaultTargetTimestamp(nowMs),
      startMinutes: 100,
      startFromNow: false,
      friendName: "",
      templatesText: DEFAULT_TEMPLATES.join("\n"),
      milestonesText: DEFAULT_MILESTONES.join("\n"),
      emojisText: DEFAULT_EMOJIS,
      finalMessage: DEFAULT_FINAL_MESSAGE,
      shuffleTemplates: true,
      jitterMaxSec: 3,
      dryRun: false
    };
  }

  function normalizeConfig(raw, nowMs = Date.now()) {
    const defaults = getDefaultConfig(nowMs);
    const src = raw && typeof raw === "object" ? raw : {};

    const startMinutesNum = Number(src.startMinutes);
    const startMinutes = Number.isFinite(startMinutesNum)
      ? Math.max(0, Math.min(MAX_START_MINUTES, Math.round(startMinutesNum)))
      : defaults.startMinutes;

    const jitterNum = Number(src.jitterMaxSec);
    const jitterMaxSec = Number.isFinite(jitterNum)
      ? Math.max(0, Math.min(10, Math.round(jitterNum)))
      : defaults.jitterMaxSec;

    const targetNum = Number(src.targetTimestamp);
    const targetTimestamp = Number.isFinite(targetNum) && targetNum > 0
      ? targetNum
      : defaults.targetTimestamp;

    const rawTemplatesText =
      typeof src.templatesText === "string" ? src.templatesText : defaults.templatesText;
    // Seamlessly upgrade untouched 16-line default installs to the new 700-template pack
    const templatesText =
      rawTemplatesText.replace(/\r\n/g, "\n").trim() === LEGACY_DEFAULT_TEMPLATES_TEXT
        ? defaults.templatesText
        : rawTemplatesText;

    const rawEmojisText = typeof src.emojisText === "string" ? src.emojisText : defaults.emojisText;
    const emojisText =
      rawEmojisText.trim() === LEGACY_DEFAULT_EMOJIS ? defaults.emojisText : rawEmojisText;

    return {
      targetTimestamp,
      startMinutes,
      startFromNow: Boolean(src.startFromNow),
      friendName: typeof src.friendName === "string" ? src.friendName.trim().slice(0, 60) : "",
      templatesText,
      milestonesText:
        typeof src.milestonesText === "string" ? src.milestonesText : defaults.milestonesText,
      emojisText,
      finalMessage:
        typeof src.finalMessage === "string" ? src.finalMessage : defaults.finalMessage,
      shuffleTemplates:
        typeof src.shuffleTemplates === "boolean"
          ? src.shuffleTemplates
          : defaults.shuffleTemplates,
      jitterMaxSec,
      dryRun: Boolean(src.dryRun)
    };
  }

  function computeStartMinutesFromNow(targetTimestamp, nowMs = Date.now()) {
    const diffMs = targetTimestamp - nowMs;
    if (diffMs <= 0) return 0;
    return Math.floor(diffMs / 60000);
  }

  function createIdleState() {
    return {
      status: "idle", // idle | waiting | running | paused | finished | error
      runId: "",
      startedAt: 0,
      targetTimestamp: 0,
      startMinutes: 100,
      lockedChatTitle: "",
      activeTabId: null,
      dryRun: false,
      configSnapshot: null,
      sentMinutes: {},
      missedMinutes: {},
      inFlight: null, // { minute, startedAt }
      lastError: "",
      lastWarning: "",
      lastNotifiedWarningKey: "",
      lastNotifiedAt: 0,
      nextActionAt: 0,
      nextMinute: null,
      log: []
    };
  }

  function hashString(str) {
    let h = 2166136261;
    const s = String(str);
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function createRng(seed) {
    let state = (seed >>> 0) || 1;
    return function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function splitEmojis(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed) return ["🎂"];
    const whitespaceParts = trimmed.split(/\s+/).filter(Boolean);
    if (whitespaceParts.length > 1) return whitespaceParts;
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
      const parts = Array.from(seg.segment(trimmed), (item) => item.segment.trim()).filter(Boolean);
      if (parts.length > 0) return parts;
    }
    return Array.from(trimmed).filter((ch) => ch.trim().length > 0);
  }

  function parseTemplates(text) {
    const lines = String(text || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return lines.length > 0 ? lines : DEFAULT_TEMPLATES.slice();
  }

  function parseMilestones(text) {
    const map = {};
    const lines = String(text || "").split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const match = line.match(/^(\d{1,3})\s*[:=]\s*(.+)$/);
      if (!match) continue;
      const minute = Number(match[1]);
      const template = match[2].trim();
      if (Number.isInteger(minute) && minute >= 1 && minute <= MAX_START_MINUTES && template) {
        map[minute] = template;
      }
    }
    return map;
  }

  function pickFromDeck(items, stepIndex, seedBase, shuffle) {
    if (!items.length) return "";
    if (items.length === 1) return items[0];
    if (!shuffle) return items[stepIndex % items.length];

    const chunkIndex = Math.floor(stepIndex / items.length);
    const posInChunk = stepIndex % items.length;
    const deck = items.slice();
    const rng = createRng(hashString(`${seedBase}:chunk:${chunkIndex}`));
    for (let i = deck.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }

    // Avoid immediate repeat across chunk boundaries (apply swap consistently for the whole chunk)
    if (chunkIndex > 0) {
      const prevDeck = items.slice();
      const prevRng = createRng(hashString(`${seedBase}:chunk:${chunkIndex - 1}`));
      for (let i = prevDeck.length - 1; i > 0; i -= 1) {
        const j = Math.floor(prevRng() * (i + 1));
        const tmp = prevDeck[i];
        prevDeck[i] = prevDeck[j];
        prevDeck[j] = tmp;
      }
      if (deck[0] === prevDeck[prevDeck.length - 1]) {
        const tmp = deck[0];
        deck[0] = deck[1];
        deck[1] = tmp;
      }
    }

    return deck[posInChunk];
  }

  function applyTemplate(template, ctx) {
    const minute = ctx.minute;
    const unit = minute === 1 ? "min" : "mins";
    const emoji = ctx.emoji || "🎂";
    const rawName = (ctx.friendName || "").trim();

    let out = String(template || "");
    out = out.replace(/\{n\}/g, String(minute));
    out = out.replace(/\{unit\}/g, unit);
    out = out.replace(/\{emoji\}/g, emoji);

    if (rawName) {
      out = out.replace(/\{name\}/g, rawName);
    } else {
      out = out.replace(/\{name\}'s/g, "your");
      out = out.replace(/\{name\}’s/g, "your");
      out = out.replace(/,\s*\{name\}(?=[!.,?\s]|$)/g, "");
      out = out.replace(/\s+\{name\}(?=[!.,?\s]|$)/g, "");
      out = out.replace(/\{name\}/g, "friend");
    }

    return out
      .split("\n")
      .map((line) => line.replace(/[ \t]{2,}/g, " ").replace(/\s+([!?.])/g, "$1").trim())
      .join("\n")
      .trim();
  }

  function renderMessage(minute, config, runId = "preview") {
    const cfg = normalizeConfig(config);
    const emojis = splitEmojis(cfg.emojisText);
    const startMinutes = cfg.startMinutes;
    const stepIndex = Math.max(0, startMinutes - minute);
    const emoji = pickFromDeck(emojis, stepIndex, `${runId}:emoji`, cfg.shuffleTemplates);

    if (minute === 0) {
      const tpl = (cfg.finalMessage || "").trim() || DEFAULT_FINAL_MESSAGE;
      return applyTemplate(tpl, {
        minute: 0,
        friendName: cfg.friendName,
        emoji
      });
    }

    const milestones = parseMilestones(cfg.milestonesText);
    if (Object.prototype.hasOwnProperty.call(milestones, minute)) {
      return applyTemplate(milestones[minute], {
        minute,
        friendName: cfg.friendName,
        emoji
      });
    }

    const templates = parseTemplates(cfg.templatesText);
    const template = pickFromDeck(templates, stepIndex, `${runId}:tpl`, cfg.shuffleTemplates);
    return applyTemplate(template, {
      minute,
      friendName: cfg.friendName,
      emoji
    });
  }

  function getJitterOffsetMs(runId, minute, jitterMaxSec) {
    if (minute === 0) return 0;
    const maxSec = Math.max(0, Math.min(10, Math.round(Number(jitterMaxSec) || 0)));
    if (maxSec === 0) return 0;
    const h = hashString(`${runId}:jitter:${minute}`);
    return h % (maxSec * 1000 + 1);
  }

  function getScheduledTimeMs(targetTimestamp, startMinutes, minute, runId, jitterMaxSec) {
    void startMinutes;
    const base = targetTimestamp - minute * 60 * 1000;
    return base + getJitterOffsetMs(runId, minute, jitterMaxSec);
  }

  function computeInitialMissedMinutes(targetTimestamp, startMinutes, startedAtMs) {
    const missed = {};
    for (let m = startMinutes; m >= 1; m -= 1) {
      const nominal = targetTimestamp - m * 60 * 1000;
      if (nominal < startedAtMs - START_SKIP_BUFFER_MS) {
        missed[String(m)] = "already_passed_at_start";
      }
    }
    return missed;
  }

  function evaluateSchedule(state, nowMs = Date.now()) {
    const targetTimestamp = state.targetTimestamp;
    const startMinutes = state.startMinutes;
    const runId = state.runId || "default";
    const jitterMaxSec = state.configSnapshot ? state.configSnapshot.jitterMaxSec : 0;
    const sent = state.sentMinutes || {};
    const missed = state.missedMinutes || {};

    const dueCandidates = [];
    const newlyMissed = [];
    let nextUpcoming = null;

    for (let m = startMinutes; m >= 0; m -= 1) {
      const key = String(m);
      if (sent[key] || missed[key]) continue;

      const scheduledAt = getScheduledTimeMs(targetTimestamp, startMinutes, m, runId, jitterMaxSec);
      const graceMs = m === 0 ? FINAL_GRACE_MS : NORMAL_GRACE_MS;
      const deadlineAt = scheduledAt + graceMs;

      if (nowMs > deadlineAt) {
        newlyMissed.push(m);
      } else if (nowMs >= scheduledAt) {
        dueCandidates.push({ minute: m, scheduledAt, deadlineAt });
      } else {
        if (!nextUpcoming || scheduledAt < nextUpcoming.scheduledAt) {
          nextUpcoming = { minute: m, scheduledAt, deadlineAt };
        }
      }
    }

    if (dueCandidates.length > 0) {
      // Pick the smallest remaining minute (most accurate for "now"); mark older due minutes missed
      dueCandidates.sort((a, b) => a.minute - b.minute);
      const chosen = dueCandidates[0];
      for (let i = 1; i < dueCandidates.length; i += 1) {
        newlyMissed.push(dueCandidates[i].minute);
      }
      return {
        action: "send",
        minute: chosen.minute,
        scheduledAt: chosen.scheduledAt,
        deadlineAt: chosen.deadlineAt,
        newlyMissed: newlyMissed.sort((a, b) => b - a)
      };
    }

    if (nextUpcoming) {
      return {
        action: "wait",
        minute: nextUpcoming.minute,
        nextWakeMs: nextUpcoming.scheduledAt,
        newlyMissed: newlyMissed.sort((a, b) => b - a)
      };
    }

    return {
      action: "finish",
      newlyMissed: newlyMissed.sort((a, b) => b - a)
    };
  }

  function formatDuration(ms) {
    const clamped = Math.max(0, Math.floor(ms / 1000));
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    if (hrs > 0) return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
    return `${pad2(mins)}:${pad2(secs)}`;
  }

  function formatClockTime(timestampMs) {
    const d = new Date(timestampMs);
    if (Number.isNaN(d.getTime())) return "--:--";
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function formatShortDateTime(timestampMs) {
    const d = new Date(timestampMs);
    if (Number.isNaN(d.getTime())) return "--";
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function normalizeChatTitle(str) {
    return String(str || "").replace(/[\u200B-\u200F\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  }

  function buildPreviewItems(config, nowMs = Date.now(), count = 6) {
    const cfg = normalizeConfig(config, nowMs);
    const items = [];
    const target = cfg.targetTimestamp;
    const rawStart = cfg.startFromNow
      ? Math.min(MAX_START_MINUTES, computeStartMinutesFromNow(target, nowMs))
      : cfg.startMinutes;
    const effectiveCfg = Object.assign({}, cfg, { startMinutes: rawStart });
    const start = effectiveCfg.startMinutes;

    // Pick smart sample minutes: starting minute (or next upcoming if already started),
    // a couple mid/next values, 1 min left, and 0 (Happy Birthday)
    const sampleSet = new Set();
    let first = start;
    if (!cfg.startFromNow && target > nowMs) {
      const remaining = Math.floor((target - nowMs) / 60000);
      if (remaining < start && remaining >= 1) first = remaining;
    }

    const candidates = [first, first - 1, first - 2, 60, 10, 1, 0];
    for (const m of candidates) {
      if (m >= 0 && m <= start) sampleSet.add(m);
      if (sampleSet.size >= count && sampleSet.has(0)) break;
    }
    if (!sampleSet.has(0)) sampleSet.add(0);

    const sorted = Array.from(sampleSet).sort((a, b) => b - a);
    for (const m of sorted) {
      items.push({
        minute: m,
        sendAt: target - m * 60 * 1000,
        text: renderMessage(m, effectiveCfg, "preview")
      });
    }
    return items;
  }

  function summarizeCounts(state) {
    const sentCount = Object.keys(state.sentMinutes || {}).length;
    const missedCount = Object.keys(state.missedMinutes || {}).length;
    const total = Number.isInteger(state.startMinutes) && state.startMinutes >= 0
      ? state.startMinutes + 1
      : 0;
    return { sentCount, missedCount, total };
  }

  const api = {
    NORMAL_GRACE_MS,
    FINAL_GRACE_MS,
    START_SKIP_BUFFER_MS,
    RETRY_INTERVAL_MS,
    MAX_START_MINUTES,
    MAX_LOG_ENTRIES,
    STORAGE_KEY,
    CONFIG_KEY,
    ALARM_NAME,
    DEFAULT_TEMPLATES,
    DEFAULT_MILESTONES,
    DEFAULT_EMOJIS,
    DEFAULT_FINAL_MESSAGE,
    getDefaultTargetTimestamp,
    toDatetimeLocalValue,
    parseDatetimeLocalValue,
    getDefaultConfig,
    normalizeConfig,
    computeStartMinutesFromNow,
    createIdleState,
    splitEmojis,
    parseTemplates,
    parseMilestones,
    applyTemplate,
    renderMessage,
    getJitterOffsetMs,
    getScheduledTimeMs,
    computeInitialMissedMinutes,
    evaluateSchedule,
    formatDuration,
    formatClockTime,
    formatShortDateTime,
    normalizeChatTitle,
    buildPreviewItems,
    summarizeCounts
  };

  global.WABirthday = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);

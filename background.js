importScripts("templates.js", "shared.js");

const WA = globalThis.WABirthday;
const WA_URL_PATTERN = "https://web.whatsapp.com/*";

let opChain = Promise.resolve();
let preciseTimerId = null;

function withLock(fn) {
  const next = opChain.then(fn, fn);
  opChain = next.catch(() => {});
  return next;
}

function clearPreciseTimer() {
  if (preciseTimerId !== null) {
    clearTimeout(preciseTimerId);
    preciseTimerId = null;
  }
}

async function getStoredData() {
  const data = await chrome.storage.local.get([WA.STORAGE_KEY, WA.CONFIG_KEY]);
  const config = WA.normalizeConfig(data[WA.CONFIG_KEY]);
  const rawState = data[WA.STORAGE_KEY];
  const state =
    rawState && typeof rawState === "object"
      ? Object.assign(WA.createIdleState(), rawState)
      : WA.createIdleState();
  if (!state.sentMinutes || typeof state.sentMinutes !== "object") state.sentMinutes = {};
  if (!state.missedMinutes || typeof state.missedMinutes !== "object") state.missedMinutes = {};
  if (!Array.isArray(state.log)) state.log = [];
  return { state, config };
}

async function saveState(state) {
  if (state.log.length > WA.MAX_LOG_ENTRIES) {
    state.log = state.log.slice(state.log.length - WA.MAX_LOG_ENTRIES);
  }
  await chrome.storage.local.set({ [WA.STORAGE_KEY]: state });
  updateBadge(state);
  syncKeepAwake(state);
}

async function saveConfig(config) {
  await chrome.storage.local.set({ [WA.CONFIG_KEY]: config });
}

function appendLog(state, level, message, minute = null) {
  state.log.push({
    ts: Date.now(),
    level, // info | sent | dry | warn | error | missed
    minute,
    message: String(message)
  });
}

function syncKeepAwake(state) {
  if (!chrome.power) return;
  try {
    if (state.status === "waiting" || state.status === "running") {
      chrome.power.requestKeepAwake("display");
    } else {
      chrome.power.releaseKeepAwake();
    }
  } catch {
    // Ignore if unavailable on this platform
  }
}

function updateBadge(state) {
  if (!chrome.action) return;
  let text = "";
  let color = "#D94A4A";

  if (state.status === "waiting" || state.status === "running") {
    if (state.lastWarning) {
      text = "!";
      color = "#D97706";
    } else if (state.nextMinute !== null && state.nextMinute !== undefined) {
      text = state.dryRun ? "DRY" : state.nextMinute === 0 ? "0m" : String(state.nextMinute);
      color = state.dryRun ? "#475569" : "#D94A4A";
    } else {
      text = state.dryRun ? "DRY" : "ON";
      color = state.dryRun ? "#475569" : "#D94A4A";
    }
  } else if (state.status === "paused") {
    text = "||";
    color = "#D97706";
  } else if (state.status === "finished") {
    text = "OK";
    color = "#15803D";
  } else if (state.status === "error") {
    text = "ERR";
    color = "#B91C1C";
  }

  chrome.action.setBadgeText({ text }).catch(() => {});
  if (text) {
    chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
    if (chrome.action.setBadgeTextColor) {
      chrome.action.setBadgeTextColor({ color: "#FFFFFF" }).catch(() => {});
    }
  }
}

async function notifyUser(state, warningKey, title, message, force = false) {
  const now = Date.now();
  if (!force && warningKey) {
    if (state.lastNotifiedWarningKey === warningKey && now - (state.lastNotifiedAt || 0) < 60000) {
      return;
    }
    state.lastNotifiedWarningKey = warningKey;
    state.lastNotifiedAt = now;
  }
  try {
    chrome.notifications.create(`wa-bday-${now}`, {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title,
      message,
      priority: 1
    });
  } catch {
    // Ignore notification permission errors
  }
}

async function scheduleNextWake(wakeMs) {
  clearPreciseTimer();
  const clampedMs = Math.max(Date.now() + 500, wakeMs);
  await chrome.alarms.clear(WA.ALARM_NAME);
  await chrome.alarms.create(WA.ALARM_NAME, { when: clampedMs });

  const delay = clampedMs - Date.now();
  if (delay <= 65000) {
    preciseTimerId = setTimeout(() => {
      preciseTimerId = null;
      withLock(runTick);
    }, Math.max(50, delay));
  }
}

async function clearWake() {
  clearPreciseTimer();
  await chrome.alarms.clear(WA.ALARM_NAME);
}

async function findWhatsAppTab(preferredTabId = null) {
  if (Number.isInteger(preferredTabId)) {
    try {
      const tab = await chrome.tabs.get(preferredTabId);
      if (tab && typeof tab.url === "string" && tab.url.startsWith("https://web.whatsapp.com/")) {
        return tab;
      }
    } catch {
      // Tab was closed
    }
  }

  const tabs = await chrome.tabs.query({ url: WA_URL_PATTERN });
  if (!tabs.length) return null;
  return tabs.find((t) => t.active) || tabs[0];
}

async function queryTabChat(preferredTabId = null) {
  const tab = await findWhatsAppTab(preferredTabId);
  if (!tab) {
    return { ok: false, reason: "no_tab", error: "Open web.whatsapp.com in a Chrome tab." };
  }
  try {
    const resp = await chrome.tabs.sendMessage(tab.id, { type: "WA_GET_CHAT_INFO" });
    if (!resp) {
      return {
        ok: false,
        reason: "no_response",
        tabId: tab.id,
        error: "Refresh the WhatsApp Web tab once to connect."
      };
    }
    return { ...resp, tabId: tab.id };
  } catch {
    return {
      ok: false,
      reason: "not_injected",
      tabId: tab.id,
      error: "Refresh the WhatsApp Web tab once so the extension can connect."
    };
  }
}

async function dispatchSendToTab(state, payload) {
  const tab = await findWhatsAppTab(state.activeTabId);
  if (!tab) {
    return {
      ok: false,
      code: "no_tab",
      error: "WhatsApp Web tab is not open. Reopen web.whatsapp.com."
    };
  }

  state.activeTabId = tab.id;
  try {
    const resp = await chrome.tabs.sendMessage(tab.id, {
      type: "WA_SEND_MESSAGE",
      expectedChatTitle: payload.expectedChatTitle,
      message: payload.message,
      runId: state.runId || "",
      minute: payload.minute
    });
    if (!resp) {
      return {
        ok: false,
        code: "no_response",
        error: "No response from WhatsApp Web tab. Refresh the tab."
      };
    }
    return resp;
  } catch {
    return {
      ok: false,
      code: "not_injected",
      error: "Refresh the WhatsApp Web tab once so the extension can connect."
    };
  }
}

function recordMissed(state, missedMinutes) {
  for (const m of missedMinutes) {
    const key = String(m);
    if (!state.sentMinutes[key] && !state.missedMinutes[key]) {
      state.missedMinutes[key] = "missed_window";
      const label = m === 0 ? "Final Happy Birthday message" : `${m} ${m === 1 ? "min" : "mins"} left`;
      appendLog(state, "missed", `Skipped ${label} (window passed)`, m);
    }
  }
}

async function finalizeRun(state) {
  state.status = "finished";
  state.inFlight = null;
  state.nextActionAt = 0;
  state.nextMinute = null;
  state.lastWarning = "";
  await clearWake();

  const { sentCount, missedCount } = WA.summarizeCounts(state);
  const modeLabel = state.dryRun ? "Dry run finished" : "Countdown finished";
  const summary =
    missedCount > 0
      ? `${modeLabel}: ${sentCount} sent, ${missedCount} skipped.`
      : `${modeLabel}: all ${sentCount} messages sent!`;
  appendLog(state, state.dryRun ? "dry" : "info", summary, null);
  await saveState(state);
  await notifyUser(state, "finished", "WA Birthday Countdown 🎉", summary, true);
}

async function runTick() {
  const { state, config } = await getStoredData();
  if (state.status !== "waiting" && state.status !== "running") {
    await clearWake();
    updateBadge(state);
    syncKeepAwake(state);
    return;
  }

  const now = Date.now();
  // Guard against stuck in-flight markers after an unexpected worker restart
  if (state.inFlight && now - state.inFlight.startedAt > 20000) {
    appendLog(
      state,
      "warn",
      `Cleared stale pending send for ${state.inFlight.minute}m (check chat to verify).`,
      state.inFlight.minute
    );
    state.inFlight = null;
  }
  if (state.inFlight) {
    await scheduleNextWake(now + 2000);
    return;
  }

  const decision = WA.evaluateSchedule(state, now);
  if (decision.newlyMissed.length > 0) {
    recordMissed(state, decision.newlyMissed);
  }

  if (decision.action === "finish") {
    await finalizeRun(state);
    return;
  }

  if (decision.action === "wait") {
    const isInitialWait = Object.keys(state.sentMinutes).length === 0;
    state.status = isInitialWait ? "waiting" : "running";
    state.nextActionAt = decision.nextWakeMs;
    state.nextMinute = decision.minute;
    // Keep any warning visible only if it happened recently for an active retry; here we moved on
    await saveState(state);
    await scheduleNextWake(decision.nextWakeMs);
    return;
  }

  // decision.action === "send"
  const minute = decision.minute;
  const activeConfig = state.configSnapshot || config;
  const message = WA.renderMessage(minute, activeConfig, state.runId || "run");

  state.status = "running";
  state.nextMinute = minute;
  state.nextActionAt = decision.scheduledAt;

  if (state.dryRun) {
    state.sentMinutes[String(minute)] = { at: now, dryRun: true, text: message };
    state.lastWarning = "";
    state.lastError = "";
    appendLog(state, "dry", `[DRY RUN] ${message}`, minute);
    const after = WA.evaluateSchedule(state, Date.now());
    if (after.action === "finish") {
      await finalizeRun(state);
      return;
    }
    state.nextActionAt = after.nextWakeMs || Date.now() + 1000;
    state.nextMinute = after.minute ?? null;
    await saveState(state);
    await scheduleNextWake(state.nextActionAt);
    return;
  }

  // Live send
  state.inFlight = { minute, startedAt: now };
  await saveState(state);

  const result = await dispatchSendToTab(state, {
    expectedChatTitle: state.lockedChatTitle,
    message,
    minute
  });

  state.inFlight = null;

  if (result && result.ok) {
    state.sentMinutes[String(minute)] = { at: Date.now(), method: result.method || "unknown" };
    state.lastWarning = "";
    state.lastError = "";
    state.lastNotifiedWarningKey = "";
    appendLog(state, "sent", message, minute);

    const after = WA.evaluateSchedule(state, Date.now());
    if (after.newlyMissed.length > 0) recordMissed(state, after.newlyMissed);
    if (after.action === "finish") {
      await finalizeRun(state);
      return;
    }
    state.nextActionAt = after.nextWakeMs || Date.now() + 1000;
    state.nextMinute = after.minute ?? null;
    await saveState(state);
    await scheduleNextWake(state.nextActionAt);
    return;
  }

  // Failed attempt: retry within grace window if still open
  const errMsg = (result && result.error) || "Could not send message to WhatsApp Web.";
  const code = (result && result.code) || "send_failed";
  const timeLeftMs = decision.deadlineAt - Date.now();
  const canRetry = timeLeftMs > 2500;

  // If the message might already have left the box without clearing confirmation, do NOT spam-retry it
  if (code === "send_not_confirmed") {
    state.missedMinutes[String(minute)] = "send_not_confirmed";
    state.lastWarning = errMsg;
    appendLog(state, "error", `${errMsg} (Won't auto-retry this minute to avoid duplicates.)`, minute);
    await notifyUser(state, `unconfirmed-${minute}`, "WA Birthday Countdown Warning", errMsg);
    const after = WA.evaluateSchedule(state, Date.now());
    if (after.action === "finish") {
      await finalizeRun(state);
      return;
    }
    state.nextActionAt = after.nextWakeMs || Date.now() + 1000;
    state.nextMinute = after.minute ?? null;
    await saveState(state);
    await scheduleNextWake(state.nextActionAt);
    return;
  }

  state.lastWarning = errMsg;
  if (canRetry) {
    const retryAt = Date.now() + Math.min(WA.RETRY_INTERVAL_MS, Math.max(1500, timeLeftMs - 500));
    state.nextActionAt = retryAt;
    appendLog(state, "warn", `${errMsg} Retrying...`, minute);
    await notifyUser(state, `${code}-${minute}`, "WA Birthday Countdown Needs Attention", errMsg);
    await saveState(state);
    await scheduleNextWake(retryAt);
  } else {
    state.missedMinutes[String(minute)] = code;
    appendLog(state, "error", `Missed ${minute}m: ${errMsg}`, minute);
    await notifyUser(state, `missed-${minute}`, "WA Birthday Countdown Missed a Minute", errMsg);
    const after = WA.evaluateSchedule(state, Date.now());
    if (after.action === "finish") {
      await finalizeRun(state);
      return;
    }
    state.nextActionAt = after.nextWakeMs || Date.now() + 1000;
    state.nextMinute = after.minute ?? null;
    await saveState(state);
    await scheduleNextWake(state.nextActionAt);
  }
}

async function handleStart(incomingConfig) {
  const { state: prevState, config: storedConfig } = await getStoredData();
  const config = WA.normalizeConfig(incomingConfig || storedConfig);
  await saveConfig(config);

  const now = Date.now();
  if (config.targetTimestamp <= now + 1000) {
    return { ok: false, error: "Pick a target date & time in the future." };
  }

  let effectiveStartMinutes = config.startMinutes;
  if (config.startFromNow) {
    effectiveStartMinutes = WA.computeStartMinutesFromNow(config.targetTimestamp, now);
    if (effectiveStartMinutes > WA.MAX_START_MINUTES) {
      return {
        ok: false,
        error: "Target is over 24 hours away. Pick a closer time or turn off 'Count from now'."
      };
    }
  } else if (effectiveStartMinutes < 1) {
    effectiveStartMinutes = 1;
  }

  let lockedChatTitle = "Dry Run Preview";
  let activeTabId = null;
  const chatInfo = await queryTabChat(prevState.activeTabId);

  if (!config.dryRun) {
    if (!chatInfo.ok) {
      return { ok: false, error: chatInfo.error || "Open the birthday friend's chat on WhatsApp Web first." };
    }
    if (!chatInfo.chatTitle) {
      return { ok: false, error: "Could not read the open chat name. Make sure a chat is open." };
    }
    if (!chatInfo.hasComposer) {
      return { ok: false, error: "Could not find the message box in this chat." };
    }
    lockedChatTitle = WA.normalizeChatTitle(chatInfo.chatTitle);
    activeTabId = chatInfo.tabId;
  } else if (chatInfo.ok && chatInfo.chatTitle) {
    lockedChatTitle = `${WA.normalizeChatTitle(chatInfo.chatTitle)} (Dry Run)`;
    activeTabId = chatInfo.tabId;
  }

  const runId = `run_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const missedMinutes = WA.computeInitialMissedMinutes(
    config.targetTimestamp,
    effectiveStartMinutes,
    now
  );
  const skippedCount = Object.keys(missedMinutes).length;

  const state = WA.createIdleState();
  state.status = "waiting";
  state.runId = runId;
  state.startedAt = now;
  state.targetTimestamp = config.targetTimestamp;
  state.startMinutes = effectiveStartMinutes;
  state.lockedChatTitle = lockedChatTitle;
  state.activeTabId = activeTabId;
  state.dryRun = config.dryRun;
  state.configSnapshot = Object.assign({}, config, { startMinutes: effectiveStartMinutes });
  state.missedMinutes = missedMinutes;

  const startModeNote = config.startFromNow ? "starting now " : "";
  appendLog(
    state,
    config.dryRun ? "dry" : "info",
    config.dryRun
      ? `Started dry run ${startModeNote}targeting ${WA.formatShortDateTime(config.targetTimestamp)} (${effectiveStartMinutes}m → 0m).`
      : `Locked to "${lockedChatTitle}" ${startModeNote}targeting ${WA.formatShortDateTime(config.targetTimestamp)} (${effectiveStartMinutes}m → 0m).`,
    null
  );
  if (skippedCount > 0) {
    appendLog(
      state,
      "info",
      `Already past ${skippedCount} earlier minute${skippedCount === 1 ? "" : "s"} — starting cleanly from the next upcoming mark.`,
      null
    );
  }

  await saveState(state);
  await runTick();
  const updated = await getStoredData();
  return { ok: true, state: updated.state, config: updated.config };
}

async function handlePause() {
  const { state } = await getStoredData();
  if (state.status !== "waiting" && state.status !== "running") {
    return { ok: false, error: "No active countdown to pause." };
  }
  state.status = "paused";
  state.inFlight = null;
  state.lastWarning = "";
  await clearWake();
  appendLog(state, "info", "Paused countdown.", null);
  await saveState(state);
  return { ok: true, state };
}

async function handleResume() {
  const { state } = await getStoredData();
  if (state.status !== "paused") {
    return { ok: false, error: "Countdown is not paused." };
  }
  state.status = "running";
  state.lastWarning = "";
  appendLog(state, "info", "Resumed countdown.", null);
  await saveState(state);
  await runTick();
  const updated = await getStoredData();
  return { ok: true, state: updated.state };
}

async function handleStop() {
  const { state } = await getStoredData();
  await clearWake();
  if (state.status !== "idle") {
    appendLog(state, "info", "Stopped countdown.", null);
  }
  state.status = "idle";
  state.inFlight = null;
  state.nextActionAt = 0;
  state.nextMinute = null;
  state.lastWarning = "";
  state.lastError = "";
  await saveState(state);
  return { ok: true, state };
}

async function handleClearLog() {
  const { state } = await getStoredData();
  state.log = [];
  await saveState(state);
  return { ok: true, state };
}

async function handleSaveConfig(incomingConfig) {
  const { state, config: currentConfig } = await getStoredData();
  const nextConfig = WA.normalizeConfig(Object.assign({}, currentConfig, incomingConfig));
  await saveConfig(nextConfig);

  // Let copy/emoji/name/template edits apply live during an active countdown without moving target/mode
  if (
    state.configSnapshot &&
    (state.status === "waiting" || state.status === "running" || state.status === "paused")
  ) {
    state.configSnapshot = Object.assign({}, state.configSnapshot, {
      friendName: nextConfig.friendName,
      templatesText: nextConfig.templatesText,
      milestonesText: nextConfig.milestonesText,
      emojisText: nextConfig.emojisText,
      finalMessage: nextConfig.finalMessage,
      shuffleTemplates: nextConfig.shuffleTemplates,
      jitterMaxSec: nextConfig.jitterMaxSec
    });
    await saveState(state);
  }

  return { ok: true, config: nextConfig, state };
}

async function handleSendTestMessage(messageText) {
  const { state } = await getStoredData();
  const chatInfo = await queryTabChat(state.activeTabId);
  if (!chatInfo.ok) {
    return { ok: false, error: chatInfo.error || "Open a chat on WhatsApp Web first." };
  }
  if (!chatInfo.chatTitle) {
    return { ok: false, error: "Could not read the open chat name." };
  }

  const text = String(messageText || "").trim() || "Test message from WA Birthday Countdown 🎂✨";
  const result = await dispatchSendToTab(
    { activeTabId: chatInfo.tabId, runId: "test" },
    {
      expectedChatTitle: WA.normalizeChatTitle(chatInfo.chatTitle),
      message: text,
      minute: null
    }
  );

  if (result && result.ok) {
    appendLog(state, "sent", `[TEST → ${chatInfo.chatTitle}] ${text}`, null);
    await saveState(state);
    return { ok: true, chatTitle: chatInfo.chatTitle, method: result.method };
  }
  appendLog(state, "warn", `[TEST FAILED] ${(result && result.error) || "Unknown error"}`, null);
  await saveState(state);
  return { ok: false, error: (result && result.error) || "Test send failed." };
}

chrome.runtime.onInstalled.addListener(async () => {
  const { state, config } = await getStoredData();
  await saveConfig(config);
  updateBadge(state);
  if (state.status === "waiting" || state.status === "running") {
    withLock(runTick);
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const { state } = await getStoredData();
  updateBadge(state);
  syncKeepAwake(state);
  if (state.status === "waiting" || state.status === "running") {
    withLock(runTick);
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === WA.ALARM_NAME) {
    withLock(runTick);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  const reply = (promise) => {
    promise
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true;
  };

  switch (msg.type) {
    case "GET_FULL_STATE":
      return reply(
        (async () => {
          const { state, config } = await getStoredData();
          const activeChat = await queryTabChat(state.activeTabId);
          return { ok: true, state, config, activeChat };
        })()
      );
    case "GET_PILL_STATE":
      return reply(
        (async () => {
          const { state } = await getStoredData();
          return {
            ok: true,
            pill: {
              status: state.status,
              lockedChatTitle: state.lockedChatTitle,
              dryRun: state.dryRun,
              nextActionAt: state.nextActionAt,
              nextMinute: state.nextMinute,
              targetTimestamp: state.targetTimestamp,
              lastWarning: state.lastWarning,
              sentCount: Object.keys(state.sentMinutes || {}).length,
              total: Number.isInteger(state.startMinutes) && state.startMinutes >= 0
                ? state.startMinutes + 1
                : 0
            }
          };
        })()
      );
    case "CHECK_ACTIVE_CHAT":
      return reply(
        (async () => {
          const { state } = await getStoredData();
          const activeChat = await queryTabChat(state.activeTabId);
          return { ok: true, activeChat };
        })()
      );
    case "SAVE_CONFIG":
      return reply(withLock(() => handleSaveConfig(msg.config)));
    case "START_COUNTDOWN":
      return reply(withLock(() => handleStart(msg.config)));
    case "PAUSE_COUNTDOWN":
      return reply(withLock(handlePause));
    case "RESUME_COUNTDOWN":
      return reply(withLock(handleResume));
    case "STOP_COUNTDOWN":
      return reply(withLock(handleStop));
    case "CLEAR_LOG":
      return reply(withLock(handleClearLog));
    case "SEND_TEST_MESSAGE":
      return reply(withLock(() => handleSendTestMessage(msg.message)));
    case "CONTENT_TICK":
      withLock(runTick);
      sendResponse({ ok: true });
      return false;
    default:
      return false;
  }
});

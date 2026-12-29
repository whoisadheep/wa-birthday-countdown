(function () {
  "use strict";

  const WA = globalThis.WABirthday;

  const els = {
    statusBadge: document.getElementById("statusBadge"),
    feedbackBanner: document.getElementById("feedbackBanner"),
    chatDot: document.getElementById("chatDot"),
    chatLabel: document.getElementById("chatLabel"),
    refreshChatBtn: document.getElementById("refreshChatBtn"),
    idleSummary: document.getElementById("idleSummary"),
    scheduleWindowText: document.getElementById("scheduleWindowText"),
    activeStats: document.getElementById("activeStats"),
    nextEventLabel: document.getElementById("nextEventLabel"),
    countdownClock: document.getElementById("countdownClock"),
    progressText: document.getElementById("progressText"),
    progressFill: document.getElementById("progressFill"),
    nextPreviewLine: document.getElementById("nextPreviewLine"),
    tabs: Array.from(document.querySelectorAll(".tab")),
    panels: {
      setup: document.getElementById("panel-setup"),
      messages: document.getElementById("panel-messages"),
      log: document.getElementById("panel-log")
    },
    logCount: document.getElementById("logCount"),
    targetInput: document.getElementById("targetInput"),
    setMidnightBtn: document.getElementById("setMidnightBtn"),
    setQuickTestBtn: document.getElementById("setQuickTestBtn"),
    startMinutesInput: document.getElementById("startMinutesInput"),
    startFromNowToggle: document.getElementById("startFromNowToggle"),
    startFromNowLabel: document.getElementById("startFromNowLabel"),
    friendNameInput: document.getElementById("friendNameInput"),
    jitterInput: document.getElementById("jitterInput"),
    shuffleToggle: document.getElementById("shuffleToggle"),
    dryRunToggle: document.getElementById("dryRunToggle"),
    startBtn: document.getElementById("startBtn"),
    runningActions: document.getElementById("runningActions"),
    pauseResumeBtn: document.getElementById("pauseResumeBtn"),
    stopBtn: document.getElementById("stopBtn"),
    testIdleRow: document.getElementById("testIdleRow"),
    testPromptBtn: document.getElementById("testPromptBtn"),
    testConfirmRow: document.getElementById("testConfirmRow"),
    testConfirmText: document.getElementById("testConfirmText"),
    testSendBtn: document.getElementById("testSendBtn"),
    testCancelBtn: document.getElementById("testCancelBtn"),
    finalMessageInput: document.getElementById("finalMessageInput"),
    templatesInput: document.getElementById("templatesInput"),
    templateCount: document.getElementById("templateCount"),
    milestonesInput: document.getElementById("milestonesInput"),
    emojisInput: document.getElementById("emojisInput"),
    resetTemplatesBtn: document.getElementById("resetTemplatesBtn"),
    saveState: document.getElementById("saveState"),
    previewList: document.getElementById("previewList"),
    logSummary: document.getElementById("logSummary"),
    clearLogBtn: document.getElementById("clearLogBtn"),
    logList: document.getElementById("logList")
  };

  let appState = WA.createIdleState();
  let appConfig = WA.getDefaultConfig();
  let activeChat = { ok: false, error: "Checking WhatsApp Web..." };
  let saveTimer = null;
  let feedbackTimer = null;
  let liveTicker = null;

  function sendMsg(payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (resp) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(resp || { ok: false, error: "No response from background worker." });
      });
    });
  }

  function showFeedback(text, kind = "error", autoHideMs = 5000) {
    if (feedbackTimer) {
      clearTimeout(feedbackTimer);
      feedbackTimer = null;
    }
    if (!text) {
      els.feedbackBanner.className = "banner hidden";
      els.feedbackBanner.textContent = "";
      delete els.feedbackBanner.dataset.source;
      return;
    }
    els.feedbackBanner.textContent = text;
    els.feedbackBanner.className = `banner ${kind}`;
    els.feedbackBanner.dataset.source = "action";
    if (autoHideMs > 0) {
      feedbackTimer = setTimeout(() => {
        if (els.feedbackBanner.dataset.source === "action") {
          els.feedbackBanner.className = "banner hidden";
          delete els.feedbackBanner.dataset.source;
        }
      }, autoHideMs);
    }
  }

  function switchTab(name) {
    for (const tab of els.tabs) {
      const selected = tab.dataset.tab === name;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", selected ? "true" : "false");
    }
    for (const key of Object.keys(els.panels)) {
      els.panels[key].classList.toggle("active", key === name);
    }
    if (name === "messages") renderPreview();
    if (name === "log") renderLog();
  }

  function readConfigFromForm() {
    const parsedTarget = WA.parseDatetimeLocalValue(els.targetInput.value);
    const targetTimestamp = Number.isFinite(parsedTarget)
      ? parsedTarget
      : appConfig.targetTimestamp || WA.getDefaultTargetTimestamp();

    return WA.normalizeConfig({
      targetTimestamp,
      startMinutes: Number(els.startMinutesInput.value),
      startFromNow: els.startFromNowToggle.checked,
      friendName: els.friendNameInput.value,
      templatesText: els.templatesInput.value,
      milestonesText: els.milestonesInput.value,
      emojisText: els.emojisInput.value,
      finalMessage: els.finalMessageInput.value,
      shuffleTemplates: els.shuffleToggle.checked,
      jitterMaxSec: Number(els.jitterInput.value),
      dryRun: els.dryRunToggle.checked
    });
  }

  function writeConfigToForm(cfg) {
    els.targetInput.value = WA.toDatetimeLocalValue(cfg.targetTimestamp);
    els.startMinutesInput.value = String(cfg.startMinutes);
    els.startFromNowToggle.checked = Boolean(cfg.startFromNow);
    els.friendNameInput.value = cfg.friendName || "";
    els.jitterInput.value = String(cfg.jitterMaxSec);
    els.shuffleToggle.checked = Boolean(cfg.shuffleTemplates);
    els.dryRunToggle.checked = Boolean(cfg.dryRun);
    els.finalMessageInput.value = cfg.finalMessage;
    els.templatesInput.value = cfg.templatesText;
    els.milestonesInput.value = cfg.milestonesText;
    els.emojisInput.value = cfg.emojisText;
    updateTemplateCount();
  }

  function updateTemplateCount() {
    const count = WA.parseTemplates(els.templatesInput.value).length;
    els.templateCount.textContent = `(${count} line${count === 1 ? "" : "s"})`;
  }

  function scheduleSaveConfig() {
    els.saveState.textContent = "Saving...";
    appConfig = readConfigFromForm();
    updateTemplateCount();
    renderIdleSummary();
    renderPreview();

    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const resp = await sendMsg({ type: "SAVE_CONFIG", config: appConfig });
      if (resp.ok) {
        appConfig = resp.config;
        if (resp.state) appState = resp.state;
        els.saveState.textContent = "Saved";
      } else {
        els.saveState.textContent = "Error";
      }
    }, 240);
  }

  function renderIdleSummary() {
    const now = Date.now();
    const target = appConfig.targetTimestamp;
    if (target <= now) {
      els.scheduleWindowText.textContent = "Target time is in the past — pick a future time.";
      els.startFromNowLabel.textContent = "Count from now";
      return;
    }

    const remainingNow = WA.computeStartMinutesFromNow(target, now);
    els.startFromNowLabel.textContent = appConfig.startFromNow
      ? `From now (${remainingNow}m left)`
      : `Count from now (${remainingNow}m left)`;

    const modePrefix = appConfig.dryRun ? "Dry run · " : "";
    if (appConfig.startFromNow) {
      if (remainingNow > WA.MAX_START_MINUTES) {
        els.scheduleWindowText.textContent =
          `Over 24h away (${remainingNow}m) — pick a closer time or uncheck "From now".`;
      } else if (remainingNow === 0) {
        els.scheduleWindowText.textContent =
          `${modePrefix}Less than 1 min left → sends final wish at ${WA.formatShortDateTime(target)}`;
      } else {
        els.scheduleWindowText.textContent =
          `${modePrefix}Starts now: ${remainingNow}m left → wish at ${WA.formatShortDateTime(target)}`;
      }
      return;
    }

    const startAt = target - appConfig.startMinutes * 60 * 1000;
    if (startAt <= now) {
      els.scheduleWindowText.textContent =
        `${modePrefix}Starts immediately (~${remainingNow}m left) → wish at ${WA.formatShortDateTime(target)}`;
    } else {
      els.scheduleWindowText.textContent =
        `${modePrefix}${appConfig.startMinutes}m starts ${WA.formatShortDateTime(startAt)} → wish at ${WA.formatShortDateTime(target)}`;
    }
  }

  function renderPreview() {
    const items = WA.buildPreviewItems(appConfig, Date.now(), 6);
    els.previewList.innerHTML = "";
    for (const item of items) {
      const li = document.createElement("li");
      li.className = "preview-item";
      const minEl = document.createElement("span");
      minEl.className = "preview-min";
      minEl.textContent = item.minute === 0 ? "0m 🎉" : `${item.minute}m`;
      const msgEl = document.createElement("span");
      msgEl.className = "preview-msg";
      msgEl.textContent = item.text;
      li.appendChild(minEl);
      li.appendChild(msgEl);
      els.previewList.appendChild(li);
    }
  }

  function renderLog() {
    const entries = Array.isArray(appState.log) ? appState.log : [];
    els.logCount.textContent = String(entries.length);

    const { sentCount, missedCount } = WA.summarizeCounts(appState);
    if (!entries.length) {
      els.logSummary.textContent = "No activity yet";
      els.logList.innerHTML = '<li class="log-empty">Sent messages, skips, and warnings will appear here.</li>';
      return;
    }

    els.logSummary.textContent = `${sentCount} sent · ${missedCount} skipped · ${entries.length} events`;
    els.logList.innerHTML = "";
    const labels = {
      sent: "SENT",
      dry: "DRY",
      warn: "WARN",
      missed: "SKIP",
      error: "ERR",
      info: "INFO"
    };

    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      const li = document.createElement("li");
      li.className = `log-item ${entry.level || "info"}`;

      const timeEl = document.createElement("span");
      timeEl.className = "log-time";
      timeEl.textContent = WA.formatClockTime(entry.ts);

      const msgWrap = document.createElement("span");
      msgWrap.className = "log-msg";
      const tagEl = document.createElement("span");
      tagEl.className = "log-tag";
      tagEl.textContent = labels[entry.level] || "LOG";
      msgWrap.appendChild(tagEl);
      msgWrap.appendChild(document.createTextNode(entry.message));

      li.appendChild(timeEl);
      li.appendChild(msgWrap);
      els.logList.appendChild(li);
    }
  }

  function renderStatusAndHero() {
    const s = appState;
    const isActive = s.status === "waiting" || s.status === "running" || s.status === "paused";
    const isRunningOrWaiting = s.status === "waiting" || s.status === "running";

    // Status badge
    let badgeText = "Idle";
    let badgeClass = "idle";
    if (s.status === "waiting") {
      badgeText = s.dryRun ? "Dry · Wait" : "Waiting";
      badgeClass = s.lastWarning ? "warn" : s.dryRun ? "dry" : "waiting";
    } else if (s.status === "running") {
      badgeText = s.dryRun ? "Dry Run" : "Running";
      badgeClass = s.lastWarning ? "warn" : s.dryRun ? "dry" : "running";
    } else if (s.status === "paused") {
      badgeText = "Paused";
      badgeClass = "paused";
    } else if (s.status === "finished") {
      badgeText = s.dryRun ? "Dry Done" : "Done 🎉";
      badgeClass = "finished";
    } else if (s.status === "error") {
      badgeText = "Error";
      badgeClass = "warn";
    }
    els.statusBadge.textContent = badgeText;
    els.statusBadge.className = `status-badge ${badgeClass}`;

    // Chat indicator
    if (isActive) {
      els.chatDot.className = s.lastWarning ? "dot warn" : s.status === "paused" ? "dot warn" : "dot active";
      els.chatLabel.textContent = `Locked to: ${s.lockedChatTitle || "chat"}`;
    } else if (activeChat && activeChat.ok) {
      els.chatDot.className = "dot ok";
      els.chatLabel.textContent = `Ready: ${activeChat.chatTitle}`;
    } else {
      els.chatDot.className = "dot warn";
      els.chatLabel.textContent = (activeChat && activeChat.error) || "Open a chat on WhatsApp Web";
    }

    // Hero content
    if (isActive) {
      els.idleSummary.classList.add("hidden");
      els.activeStats.classList.remove("hidden");

      const { sentCount, missedCount, total } = WA.summarizeCounts(s);
      const doneCount = sentCount + missedCount;
      const pct = total > 0 ? Math.min(100, Math.round((doneCount / total) * 100)) : 0;
      els.progressText.textContent = `${sentCount} / ${total}`;
      els.progressFill.style.width = `${pct}%`;

      if (s.status === "paused") {
        els.nextEventLabel.textContent = "Countdown paused";
        els.countdownClock.textContent = "Paused";
        els.nextPreviewLine.textContent = "Press Resume to continue (missed minutes are skipped cleanly).";
      } else {
        const remainingMs = Math.max(0, (s.nextActionAt || 0) - Date.now());
        if (s.lastWarning) {
          els.nextEventLabel.textContent = "Needs attention (retrying)";
          els.countdownClock.textContent = WA.formatDuration(remainingMs);
          els.nextPreviewLine.textContent = s.lastWarning;
        } else if (s.nextMinute !== null && s.nextMinute !== undefined) {
          const mark =
            s.nextMinute === 0
              ? "Final birthday wish"
              : `${s.nextMinute} ${s.nextMinute === 1 ? "min" : "mins"} left msg`;
          els.nextEventLabel.textContent = `Next: ${mark}`;
          els.countdownClock.textContent = WA.formatDuration(remainingMs);
          const previewCfg = s.configSnapshot || appConfig;
          const nextText = WA.renderMessage(s.nextMinute, previewCfg, s.runId || "preview").replace(/\n/g, " ");
          els.nextPreviewLine.textContent = `"${nextText}"`;
        } else {
          els.nextEventLabel.textContent = "Next message";
          els.countdownClock.textContent = "--:--";
          els.nextPreviewLine.textContent = "";
        }
      }
    } else {
      els.idleSummary.classList.remove("hidden");
      els.activeStats.classList.add("hidden");
      renderIdleSummary();
    }

    // Lock timing fields while active
    els.targetInput.disabled = isActive;
    els.startMinutesInput.disabled = isActive || Boolean(appConfig.startFromNow);
    els.startFromNowToggle.disabled = isActive;
    els.dryRunToggle.disabled = isActive;
    els.setMidnightBtn.disabled = isActive;
    els.setQuickTestBtn.disabled = isActive;

    // Action buttons
    els.startBtn.classList.toggle("hidden", isActive);
    els.runningActions.classList.toggle("hidden", !isActive);
    if (isActive) {
      els.pauseResumeBtn.textContent = isRunningOrWaiting ? "Pause" : "Resume";
    }
    els.startBtn.textContent = appConfig.dryRun ? "Start dry run" : "Start countdown";

    // Warning surfaced inline if needed, and auto-cleared once recovered
    if (s.lastWarning && isRunningOrWaiting) {
      els.feedbackBanner.textContent = s.lastWarning;
      els.feedbackBanner.className = "banner warn";
      els.feedbackBanner.dataset.source = "warning";
    } else if (els.feedbackBanner.dataset.source === "warning") {
      els.feedbackBanner.className = "banner hidden";
      els.feedbackBanner.textContent = "";
      delete els.feedbackBanner.dataset.source;
    }
  }

  function renderAll() {
    renderStatusAndHero();
    renderLog();
    if (els.panels.messages.classList.contains("active")) {
      renderPreview();
    }
  }

  async function loadFullState() {
    const resp = await sendMsg({ type: "GET_FULL_STATE" });
    if (!resp.ok) {
      showFeedback(resp.error || "Failed to load extension state.", "error", 0);
      return;
    }
    appState = resp.state;
    appConfig = WA.normalizeConfig(resp.config);
    activeChat = resp.activeChat || { ok: false, error: "Open a chat on WhatsApp Web." };
    writeConfigToForm(appConfig);
    renderPreview();
    renderAll();
  }

  async function refreshActiveChat() {
    els.refreshChatBtn.disabled = true;
    const resp = await sendMsg({ type: "CHECK_ACTIVE_CHAT" });
    els.refreshChatBtn.disabled = false;
    if (resp.ok) {
      activeChat = resp.activeChat;
      renderStatusAndHero();
    }
  }

  function bindEvents() {
    for (const tab of els.tabs) {
      tab.addEventListener("click", () => switchTab(tab.dataset.tab));
    }

    const autosaveInputs = [
      els.targetInput,
      els.startMinutesInput,
      els.startFromNowToggle,
      els.friendNameInput,
      els.jitterInput,
      els.shuffleToggle,
      els.dryRunToggle,
      els.finalMessageInput,
      els.templatesInput,
      els.milestonesInput,
      els.emojisInput
    ];
    for (const input of autosaveInputs) {
      input.addEventListener("input", () => {
        scheduleSaveConfig();
        els.startMinutesInput.disabled = els.startFromNowToggle.checked;
        els.startBtn.textContent = els.dryRunToggle.checked ? "Start dry run" : "Start countdown";
      });
      input.addEventListener("change", () => {
        scheduleSaveConfig();
        els.startMinutesInput.disabled = els.startFromNowToggle.checked;
        els.startBtn.textContent = els.dryRunToggle.checked ? "Start dry run" : "Start countdown";
      });
    }

    els.setMidnightBtn.addEventListener("click", () => {
      els.targetInput.value = WA.toDatetimeLocalValue(WA.getDefaultTargetTimestamp());
      scheduleSaveConfig();
    });

    els.setQuickTestBtn.addEventListener("click", () => {
      const target = Math.ceil((Date.now() + 3 * 60 * 1000) / 60000) * 60000;
      els.targetInput.value = WA.toDatetimeLocalValue(target);
      els.startMinutesInput.value = "2";
      els.startFromNowToggle.checked = false;
      els.startMinutesInput.disabled = false;
      scheduleSaveConfig();
      showFeedback("Set a 3-minute test countdown (2m → 1m → wish).", "ok", 3500);
    });

    els.refreshChatBtn.addEventListener("click", refreshActiveChat);

    els.startBtn.addEventListener("click", async () => {
      showFeedback("");
      appConfig = readConfigFromForm();
      els.startBtn.disabled = true;
      const resp = await sendMsg({ type: "START_COUNTDOWN", config: appConfig });
      els.startBtn.disabled = false;
      if (!resp.ok) {
        showFeedback(resp.error || "Could not start countdown.", "error", 6500);
        return;
      }
      appState = resp.state;
      appConfig = resp.config;
      showFeedback(
        appState.dryRun ? "Dry run started — check the Log tab!" : `Countdown locked to "${appState.lockedChatTitle}".`,
        "ok",
        3500
      );
      renderAll();
    });

    els.pauseResumeBtn.addEventListener("click", async () => {
      const type = appState.status === "paused" ? "RESUME_COUNTDOWN" : "PAUSE_COUNTDOWN";
      const resp = await sendMsg({ type });
      if (resp.ok) {
        appState = resp.state;
        showFeedback("");
        renderAll();
      } else {
        showFeedback(resp.error || "Action failed.", "error");
      }
    });

    els.stopBtn.addEventListener("click", async () => {
      const resp = await sendMsg({ type: "STOP_COUNTDOWN" });
      if (resp.ok) {
        appState = resp.state;
        showFeedback("Countdown stopped.", "ok", 2500);
        await refreshActiveChat();
        renderAll();
      }
    });

    els.testPromptBtn.addEventListener("click", async () => {
      await refreshActiveChat();
      if (!activeChat || !activeChat.ok) {
        showFeedback((activeChat && activeChat.error) || "Open a chat on WhatsApp Web first.", "error");
        return;
      }
      els.testConfirmText.textContent = `Send 1 real test message to "${activeChat.chatTitle}"?`;
      els.testIdleRow.classList.add("hidden");
      els.testConfirmRow.classList.remove("hidden");
    });

    els.testCancelBtn.addEventListener("click", () => {
      els.testConfirmRow.classList.add("hidden");
      els.testIdleRow.classList.remove("hidden");
    });

    els.testSendBtn.addEventListener("click", async () => {
      els.testSendBtn.disabled = true;
      const effectiveMin = appConfig.startFromNow
        ? Math.min(WA.MAX_START_MINUTES, Math.max(1, WA.computeStartMinutesFromNow(appConfig.targetTimestamp)))
        : Math.min(100, Math.max(1, appConfig.startMinutes));
      const sample = WA.renderMessage(effectiveMin, appConfig, "test");
      const resp = await sendMsg({
        type: "SEND_TEST_MESSAGE",
        message: `[Test] ${sample}`
      });
      els.testSendBtn.disabled = false;
      els.testConfirmRow.classList.add("hidden");
      els.testIdleRow.classList.remove("hidden");
      if (resp.ok) {
        showFeedback(`Test sent to "${resp.chatTitle}" (${resp.method}).`, "ok", 4500);
      } else {
        showFeedback(resp.error || "Test send failed.", "error", 6500);
      }
      await loadFullState();
    });

    els.resetTemplatesBtn.addEventListener("click", () => {
      const defaults = WA.getDefaultConfig();
      els.finalMessageInput.value = defaults.finalMessage;
      els.templatesInput.value = defaults.templatesText;
      els.milestonesInput.value = defaults.milestonesText;
      els.emojisInput.value = defaults.emojisText;
      scheduleSaveConfig();
      showFeedback("Restored default messages and emojis.", "ok", 2500);
    });

    els.clearLogBtn.addEventListener("click", async () => {
      const resp = await sendMsg({ type: "CLEAR_LOG" });
      if (resp.ok) {
        appState = resp.state;
        renderLog();
      }
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[WA.STORAGE_KEY] && changes[WA.STORAGE_KEY].newValue) {
        appState = Object.assign(WA.createIdleState(), changes[WA.STORAGE_KEY].newValue);
        renderAll();
      }
    });
  }

  bindEvents();
  loadFullState();
  liveTicker = setInterval(() => {
    if (appState.status === "waiting" || appState.status === "running") {
      renderStatusAndHero();
    } else if (appState.status === "idle") {
      renderIdleSummary();
    }
  }, 1000);

  window.addEventListener("unload", () => {
    if (liveTicker) clearInterval(liveTicker);
  });
})();

(function () {
  "use strict";

  if (globalThis.__waBirthdayInjected) return;
  globalThis.__waBirthdayInjected = true;

  const WA = globalThis.WABirthday;
  const PILL_HOST_ID = "wa-birthday-countdown-pill-host";

  let pillHost = null;
  let pillShadow = null;
  let pillDismissedForStatus = "";
  let pillState = null;
  let pillTickerId = null;
  let wakeTimerId = null;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== "function") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function stripInvisible(text) {
    return String(text || "").replace(/[\u200B-\u200F\uFEFF]/g, "").trim();
  }

  function getComposerText(composer) {
    if (!composer) return "";
    return stripInvisible(composer.innerText || composer.textContent || "");
  }

  function findComposer() {
    const main = document.querySelector("#main");
    if (!main) return null;
    const selectors = [
      'footer div[contenteditable="true"][role="textbox"][data-lexical-editor="true"]',
      'footer div[contenteditable="true"][data-lexical-editor="true"]',
      'footer div[contenteditable="true"][role="textbox"]',
      'footer div[contenteditable="true"][data-tab]',
      'footer [contenteditable="true"]'
    ];
    for (const sel of selectors) {
      const el = main.querySelector(sel);
      if (el && isVisible(el)) return el;
    }
    return null;
  }

  function isLikelyStatusSubtitle(text) {
    const lower = text.toLowerCase();
    return (
      lower === "online" ||
      lower === "typing..." ||
      lower === "typing…" ||
      lower.startsWith("last seen") ||
      lower.startsWith("recording audio") ||
      lower.startsWith("click here for") ||
      lower.startsWith("tap here for") ||
      lower.includes("business account")
    );
  }

  function getChatTitle() {
    const main = document.querySelector("#main");
    if (!main) return "";
    const header = main.querySelector("header");
    if (!header) return "";

    const testIdEl = header.querySelector('[data-testid="conversation-info-header-chat-title"]');
    if (testIdEl) {
      const txt = WA.normalizeChatTitle(testIdEl.getAttribute("title") || testIdEl.textContent || "");
      if (txt) return txt;
    }

    const candidates = Array.from(header.querySelectorAll('span[dir="auto"]'));
    const scored = [];
    for (const span of candidates) {
      if (!isVisible(span)) continue;
      if (span.closest("svg")) continue;
      const txt = WA.normalizeChatTitle(span.getAttribute("title") || span.textContent || "");
      if (!txt) continue;
      if (isLikelyStatusSubtitle(txt)) continue;
      const rect = span.getBoundingClientRect();
      // Ignore tiny counters/badges
      if (rect.height < 10) continue;
      scored.push({
        txt,
        top: rect.top,
        hasTitle: Boolean(span.getAttribute("title")),
        inButton: Boolean(span.closest('div[role="button"]'))
      });
    }

    if (!scored.length) return "";
    // The chat title sits on the topmost text line in #main header
    scored.sort((a, b) => {
      if (Math.abs(a.top - b.top) > 6) return a.top - b.top;
      if (a.hasTitle !== b.hasTitle) return a.hasTitle ? -1 : 1;
      if (a.inButton !== b.inButton) return a.inButton ? -1 : 1;
      return 0;
    });
    return scored[0].txt;
  }

  function getActiveChatInfo() {
    const main = document.querySelector("#main");
    if (!main) {
      const onLoginScreen = Boolean(document.querySelector('canvas[aria-label*="Scan" i], [data-testid="qrcode"]'));
      return {
        ok: false,
        reason: onLoginScreen ? "logged_out" : "no_open_chat",
        chatTitle: "",
        hasComposer: false,
        composerHasDraft: false,
        error: onLoginScreen
          ? "Scan the QR code on WhatsApp Web first."
          : "Open the birthday friend's chat on WhatsApp Web."
      };
    }

    const chatTitle = getChatTitle();
    const composer = findComposer();
    const draftLen = getComposerText(composer).length;

    return {
      ok: Boolean(chatTitle && composer),
      chatTitle,
      hasComposer: Boolean(composer),
      composerHasDraft: draftLen > 0,
      error: !chatTitle
        ? "Could not detect the open chat name."
        : !composer
          ? "Could not find the message input box (is this a read-only chat?)."
          : ""
    };
  }

  function focusComposer(composer) {
    composer.focus();
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(composer);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function normalizeForMatch(str) {
    return stripInvisible(str).replace(/\s+/g, " ");
  }

  function textLooksInserted(composer, expectedText) {
    const actual = normalizeForMatch(getComposerText(composer));
    const expected = normalizeForMatch(expectedText);
    if (!actual || !expected) return false;
    if (actual === expected) return true;
    // Compare first & last slices in case Lexical normalized emojis/newlines slightly
    const head = expected.slice(0, Math.min(10, expected.length));
    const tail = expected.slice(Math.max(0, expected.length - 8));
    return actual.includes(head) && actual.includes(tail);
  }

  async function insertViaPaste(composer, text) {
    try {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      const evt = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      });
      composer.dispatchEvent(evt);
      await sleep(220);
      return textLooksInserted(composer, text);
    } catch {
      return false;
    }
  }

  function dispatchShiftEnter(composer) {
    const opts = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      shiftKey: true,
      bubbles: true,
      cancelable: true
    };
    composer.dispatchEvent(new KeyboardEvent("keydown", opts));
    composer.dispatchEvent(new KeyboardEvent("keypress", opts));
    composer.dispatchEvent(new KeyboardEvent("keyup", opts));
  }

  async function insertViaExecCommand(composer, text) {
    const lines = String(text).split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].length > 0) {
        document.execCommand("insertText", false, lines[i]);
      }
      if (i < lines.length - 1) {
        await sleep(30);
        dispatchShiftEnter(composer);
        await sleep(30);
      }
    }
    await sleep(180);
    return textLooksInserted(composer, text);
  }

  function findSendButton() {
    const main = document.querySelector("#main");
    if (!main) return null;
    const footer = main.querySelector("footer");
    if (!footer) return null;

    const directSelectors = [
      'button[aria-label="Send"]',
      'div[role="button"][aria-label="Send"]',
      'button[data-tab="11"]'
    ];
    for (const sel of directSelectors) {
      const btn = footer.querySelector(sel);
      if (btn && isVisible(btn)) return btn;
    }

    const iconSelectors = [
      'span[data-icon="send"]',
      'span[data-icon="wds-ic-send-filled"]'
    ];
    for (const sel of iconSelectors) {
      const icon = footer.querySelector(sel);
      if (icon) {
        const btn = icon.closest('button, div[role="button"]') || icon;
        if (isVisible(btn)) return btn;
      }
    }

    const buttons = Array.from(footer.querySelectorAll('button[aria-label], div[role="button"][aria-label]'));
    for (const btn of buttons) {
      const label = (btn.getAttribute("aria-label") || "").trim();
      if (/\bsend\b/i.test(label) && !/voice|audio|mic|sticker|emoji|gif|attach|document|poll|contact/i.test(label)) {
        if (isVisible(btn)) return btn;
      }
    }

    return null;
  }

  async function waitForSendButton(timeoutMs = 900) {
    const start = Date.now();
    while (Date.now() - start <= timeoutMs) {
      const btn = findSendButton();
      if (btn) return btn;
      await sleep(80);
    }
    return null;
  }

  function dispatchEnter(composer) {
    const opts = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    composer.dispatchEvent(new KeyboardEvent("keydown", opts));
    composer.dispatchEvent(new KeyboardEvent("keypress", opts));
    composer.dispatchEvent(new KeyboardEvent("keyup", opts));
  }

  async function waitForComposerClear(composer, timeoutMs = 1200) {
    const start = Date.now();
    while (Date.now() - start <= timeoutMs) {
      const current = findComposer() || composer;
      if (getComposerText(current).length === 0) return true;
      await sleep(90);
    }
    return false;
  }

  async function sendMessage(expectedChatTitle, message) {
    const info = getActiveChatInfo();
    if (!info.ok) {
      return { ok: false, code: info.reason || "chat_unavailable", error: info.error };
    }

    const expected = WA.normalizeChatTitle(expectedChatTitle);
    const current = WA.normalizeChatTitle(info.chatTitle);
    if (expected && current !== expected) {
      return {
        ok: false,
        code: "wrong_chat",
        error: `Wrong chat open ("${current}"). Switch back to "${expected}".`
      };
    }

    const composer = findComposer();
    if (!composer) {
      return { ok: false, code: "no_composer", error: "Could not find the WhatsApp message box." };
    }

    if (getComposerText(composer).length > 0) {
      return {
        ok: false,
        code: "composer_busy",
        error: "You have unsent text in the message box. Clear it so I don't overwrite your draft."
      };
    }

    focusComposer(composer);
    await sleep(60);

    let inserted = await insertViaPaste(composer, message);
    let insertMethod = "paste";
    if (!inserted && getComposerText(composer).length === 0) {
      focusComposer(composer);
      inserted = await insertViaExecCommand(composer, message);
      insertMethod = "execCommand";
    }

    if (!inserted) {
      return {
        ok: false,
        code: "insert_failed",
        error: "Could not type the message into WhatsApp Web's box."
      };
    }

    const sendBtn = await waitForSendButton(900);
    let sendMethod = insertMethod;
    if (sendBtn) {
      sendBtn.click();
      sendMethod += "+button";
      const cleared = await waitForComposerClear(composer, 1200);
      if (cleared) return { ok: true, method: sendMethod };
    }

    // Fallback: press Enter once if button was missing or didn't clear
    const activeComposer = findComposer() || composer;
    focusComposer(activeComposer);
    dispatchEnter(activeComposer);
    sendMethod += "+enter";
    const clearedAfterEnter = await waitForComposerClear(activeComposer, 1200);
    if (clearedAfterEnter) return { ok: true, method: sendMethod };

    return {
      ok: false,
      code: "send_not_confirmed",
      error: "Message was typed, but WhatsApp did not confirm sending."
    };
  }

  /* ---------- Subtle Shadow DOM status pill ---------- */

  function ensurePillHost() {
    if (pillHost && document.contains(pillHost)) return;
    pillHost = document.createElement("div");
    pillHost.id = PILL_HOST_ID;
    pillHost.style.cssText =
      "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:999999;pointer-events:none;";
    pillShadow = pillHost.attachShadow({ mode: "open" });
    pillShadow.innerHTML = `
      <style>
        .pill {
          pointer-events: auto;
          display: none;
          align-items: center;
          gap: 10px;
          padding: 7px 12px 7px 10px;
          border-radius: 999px;
          background: rgba(24, 21, 23, 0.92);
          color: #fff8f3;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 12.5px;
          line-height: 1;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28), 0 0 0 1px rgba(255, 255, 255, 0.1);
          backdrop-filter: blur(8px);
          max-width: 520px;
          white-space: nowrap;
        }
        .pill.visible { display: inline-flex; }
        .dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          flex-shrink: 0;
          background: #ef6351;
        }
        .dot.warn { background: #f59e0b; }
        .dot.paused { background: #fbbf24; }
        .dot.done { background: #22c55e; }
        .text {
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 340px;
          font-variant-numeric: tabular-nums;
        }
        button {
          border: 0;
          background: rgba(255, 255, 255, 0.14);
          color: #fff8f3;
          border-radius: 999px;
          padding: 4px 9px;
          font-size: 11.5px;
          font-weight: 600;
          cursor: pointer;
          transition: background 120ms ease;
        }
        button:hover { background: rgba(255, 255, 255, 0.24); }
        button.close {
          padding: 3px 6px;
          background: transparent;
          color: rgba(255, 248, 243, 0.72);
        }
        button.close:hover { color: #fff; background: rgba(255, 255, 255, 0.14); }
      </style>
      <div class="pill" id="pill">
        <span class="dot" id="dot"></span>
        <span class="text" id="text"></span>
        <button id="toggleBtn" type="button">Pause</button>
        <button id="closeBtn" class="close" type="button" title="Hide indicator">✕</button>
      </div>
    `;

    pillShadow.getElementById("toggleBtn").addEventListener("click", () => {
      if (!pillState) return;
      const type = pillState.status === "paused" ? "RESUME_COUNTDOWN" : "PAUSE_COUNTDOWN";
      chrome.runtime.sendMessage({ type }).catch(() => {});
    });

    pillShadow.getElementById("closeBtn").addEventListener("click", () => {
      if (pillState) pillDismissedForStatus = `${pillState.status}:${pillState.lastWarning ? "warn" : "ok"}`;
      renderPill();
    });

    (document.body || document.documentElement).appendChild(pillHost);
  }

  function renderPill() {
    ensurePillHost();
    const pill = pillShadow.getElementById("pill");
    const dot = pillShadow.getElementById("dot");
    const textEl = pillShadow.getElementById("text");
    const toggleBtn = pillShadow.getElementById("toggleBtn");

    if (!pillState || pillState.status === "idle") {
      pill.classList.remove("visible");
      return;
    }

    const dismissKey = `${pillState.status}:${pillState.lastWarning ? "warn" : "ok"}`;
    if (pillDismissedForStatus === dismissKey && !pillState.lastWarning) {
      pill.classList.remove("visible");
      return;
    }

    dot.className = "dot";
    let label = "";
    const target = pillState.lockedChatTitle || "chat";
    const remainingMs = Math.max(0, (pillState.nextActionAt || 0) - Date.now());

    if (pillState.status === "paused") {
      dot.classList.add("paused");
      label = `Paused • ${pillState.sentCount}/${pillState.total} sent (${target})`;
      toggleBtn.style.display = "inline-block";
      toggleBtn.textContent = "Resume";
    } else if (pillState.status === "finished") {
      dot.classList.add("done");
      label = pillState.dryRun
        ? `Dry run finished (${pillState.sentCount}/${pillState.total})`
        : `Birthday countdown done! ${pillState.sentCount} sent 🎉`;
      toggleBtn.style.display = "none";
    } else if (pillState.lastWarning) {
      dot.classList.add("warn");
      label = pillState.lastWarning;
      toggleBtn.style.display = "inline-block";
      toggleBtn.textContent = "Pause";
    } else if (pillState.status === "waiting" || pillState.status === "running") {
      const prefix = pillState.dryRun ? "DRY • " : "";
      const mark =
        pillState.nextMinute === 0
          ? "Birthday msg"
          : `${pillState.nextMinute}m left`;
      label = `${prefix}${mark} → ${target} in ${WA.formatDuration(remainingMs)}`;
      toggleBtn.style.display = "inline-block";
      toggleBtn.textContent = "Pause";
    } else {
      pill.classList.remove("visible");
      return;
    }

    textEl.textContent = label;
    pill.classList.add("visible");
  }

  function scheduleContentWake() {
    if (wakeTimerId !== null) {
      clearTimeout(wakeTimerId);
      wakeTimerId = null;
    }
    if (!pillState) return;
    if (pillState.status !== "waiting" && pillState.status !== "running") return;
    if (!pillState.nextActionAt) return;

    const delay = Math.max(200, pillState.nextActionAt - Date.now() + 120);
    if (delay > 15 * 60 * 1000) return;
    wakeTimerId = setTimeout(() => {
      wakeTimerId = null;
      chrome.runtime.sendMessage({ type: "CONTENT_TICK" }).catch(() => {});
    }, delay);
  }

  function applyPillState(next) {
    if (!next) return;
    const prevKey = pillState ? `${pillState.status}:${pillState.lastWarning ? "warn" : "ok"}` : "";
    const nextKey = `${next.status}:${next.lastWarning ? "warn" : "ok"}`;
    if (prevKey !== nextKey) {
      pillDismissedForStatus = "";
    }
    pillState = next;
    renderPill();
    scheduleContentWake();

    if (pillTickerId !== null) {
      clearInterval(pillTickerId);
      pillTickerId = null;
    }
    if (next.status === "waiting" || next.status === "running") {
      pillTickerId = setInterval(renderPill, 1000);
    }
  }

  function refreshPillState() {
    chrome.runtime.sendMessage({ type: "GET_PILL_STATE" }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok) return;
      applyPillState(resp.pill);
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[WA.STORAGE_KEY]) {
      refreshPillState();
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;

    if (msg.type === "WA_GET_CHAT_INFO") {
      sendResponse(getActiveChatInfo());
      return false;
    }

    if (msg.type === "WA_SEND_MESSAGE") {
      sendMessage(msg.expectedChatTitle, msg.message)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            code: "exception",
            error: String(err && err.message ? err.message : err)
          })
        );
      return true;
    }

    return false;
  });

  refreshPillState();
})();

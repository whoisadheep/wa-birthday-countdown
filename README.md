# WA Birthday Countdown (Chrome Extension)

A lightweight, zero-build Manifest V3 Chrome extension that sends a minute-by-minute birthday countdown on **WhatsApp Web** (`100 mins left` → `1 min left` → final Happy Birthday message at `0`), with rotating templates, emojis, milestone overrides, chat locking, dry-run mode, and a safe self-test flow.

## 1. Install in Chrome (or Brave / Edge / Arc)

1. Download this repo as a ZIP (**Code → Download ZIP**) and unzip it — or run `git clone https://github.com/whoisadheep/wa-birthday-countdown.git`.
2. Open `chrome://extensions` in your browser.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked**.
5. Select the unzipped folder (the one containing `manifest.json`).
6. Pin **WA Birthday Countdown** from the extensions puzzle icon so it's easy to open.

> If you already had WhatsApp Web open before loading the extension, refresh that tab once so it connects.

## 2. Test safely first (recommended!)

1. Open WhatsApp Web and click your **Message yourself** chat.
2. Click the extension icon → verify the status card says `Ready: <your chat>`.
3. Click **Send 1 test** → confirm. Verify one `[Test]` message lands in the chat.
4. Click **+3m test**, optionally check **Dry run** first (or leave unchecked on Message yourself), then click **Start countdown**. You should see `2m`, `1m`, and the final birthday wish arrive on the minute!

## 3. Set up the real birthday countdown

1. Open the birthday friend's chat on WhatsApp Web.
2. Open the extension popup:
   - **Birthday target time**: defaults to tonight's `00:00` (local time).
   - **Start from (mins left)**: `100` (starts automatically at `10:20 PM` for midnight), or check **Count from now** to automatically count down every remaining minute from right now until the target time (up to 24 hours).
   - **Friend's name**: optional — fills `{name}` in templates and the final wish.
   - **Random delay (0–10s)**: adds a tiny natural offset on countdown ticks while keeping the `0m` Happy Birthday message exact on time.
   - **Dry run**: leave unchecked when ready to send for real.
3. Open the **Messages** tab to customize rotating lines, milestone overrides (`minute: message`), emojis, and the final birthday wish (auto-saved, and live-editable even while waiting!).
4. Click **Start countdown**. The extension locks onto that exact chat name so you won't accidentally send countdown messages into another chat.

## 4. Tips for an uninterrupted run

- Keep the WhatsApp Web tab open (don't close the browser window) and disable Chrome Memory Saver for `web.whatsapp.com` if enabled (`chrome://settings/performance`).
- Keep the laptop plugged in — the extension requests `chrome.power` display keep-awake while waiting/running.
- If you briefly switch chats, the extension won't send to the wrong person: it pauses that attempt, shows a warning pill/notification, and retries every 5 seconds until you switch back (within a 45-second window for normal minutes, or 5 minutes for the final birthday wish).
- If the laptop sleeps through a few minutes, missed normal minutes are cleanly skipped and logged instead of sending a burst of old messages.

## Troubleshooting

- **"Refresh the WhatsApp Web tab once"**: Reload `web.whatsapp.com` after installing or reloading the extension.
- **Message typed but not sent / not typing**: WhatsApp Web occasionally updates its DOM selectors. Re-run **Send 1 test** on Message yourself and check the **Log** tab for the exact error message.
- **Unsent text warning**: The extension intentionally won't overwrite text sitting in the message box — clear or send your draft and it will retry automatically.

## Note

This extension runs locally in your browser (no servers, no external requests, no analytics) and automates WhatsApp Web directly. Unofficial automation is against WhatsApp's Terms of Service, so use it thoughtfully for low-volume personal messages (1 msg/min to a mutual contact is much gentler than bulk messaging).

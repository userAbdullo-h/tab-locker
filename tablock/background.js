// Tracks tabs unlocked under "once" mode: Set of tabId
const onceUnlocked = new Set();

chrome.tabs.onRemoved.addListener((tabId) => {
  onceUnlocked.delete(tabId);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "CHECK_ONCE_UNLOCKED") {
    sendResponse({ unlocked: onceUnlocked.has(sender.tab?.id) });
    return true;
  }
  if (msg.type === "SET_ONCE_UNLOCKED") {
    if (sender.tab?.id != null) onceUnlocked.add(sender.tab.id);
    sendResponse({ ok: true });
    return true;
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "lock-current-tab") return;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  const { passcodeHash } = await chrome.storage.local.get("passcodeHash");
  if (!passcodeHash) return; // No passcode set — do nothing silently

  try {
    await chrome.tabs.sendMessage(tab.id, { type: "LOCK_NOW" });
  } catch {
    // Content script not injected (e.g. chrome:// page) — ignore
  }
});

// Tracks tabs unlocked under "once" mode. Stored in chrome.storage.session
// (not an in-memory Set) because MV3 service workers are killed after ~30s
// idle — an in-memory Set would silently lose unlock state and re-lock tabs
// that should have stayed unlocked for the browser session.
async function getOnceUnlocked() {
  const { onceUnlocked } = await chrome.storage.session.get({ onceUnlocked: [] });
  return new Set(onceUnlocked);
}

async function setOnceUnlocked(set) {
  await chrome.storage.session.set({ onceUnlocked: Array.from(set) });
}

// Tracks tabs locked via "Lock this tab now" / the lock shortcut. Also kept
// in chrome.storage.session (not a page-local variable) so the lock survives
// a page reload — a reload reruns content.js from scratch, wiping any
// in-memory overlay state.
async function getManualLocked() {
  const { manualLocked } = await chrome.storage.session.get({ manualLocked: [] });
  return new Set(manualLocked);
}

async function setManualLocked(set) {
  await chrome.storage.session.set({ manualLocked: Array.from(set) });
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const onceSet = await getOnceUnlocked();
  if (onceSet.delete(tabId)) await setOnceUnlocked(onceSet);

  const manualSet = await getManualLocked();
  if (manualSet.delete(tabId)) await setManualLocked(manualSet);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "CHECK_ONCE_UNLOCKED") {
    (async () => {
      const set = await getOnceUnlocked();
      sendResponse({ unlocked: set.has(sender.tab?.id) });
    })();
    return true;
  }
  if (msg.type === "SET_ONCE_UNLOCKED") {
    (async () => {
      if (sender.tab?.id != null) {
        const set = await getOnceUnlocked();
        set.add(sender.tab.id);
        await setOnceUnlocked(set);
      }
      sendResponse({ ok: true });
    })();
    return true;
  }
  if (msg.type === "CHECK_MANUAL_LOCK") {
    (async () => {
      const set = await getManualLocked();
      sendResponse({ locked: set.has(sender.tab?.id) });
    })();
    return true;
  }
  if (msg.type === "SET_MANUAL_LOCK") {
    (async () => {
      if (sender.tab?.id != null) {
        const set = await getManualLocked();
        set.add(sender.tab.id);
        await setManualLocked(set);
      }
      sendResponse({ ok: true });
    })();
    return true;
  }
  if (msg.type === "CLEAR_MANUAL_LOCK") {
    (async () => {
      if (sender.tab?.id != null) {
        const set = await getManualLocked();
        if (set.delete(sender.tab.id)) await setManualLocked(set);
      }
      sendResponse({ ok: true });
    })();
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

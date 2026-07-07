(() => {
  let overlayEl = null;
  let isManualLock = false;

  async function sha256(text) {
    const buf = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text)
    );
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  function buildOverlay() {
    const el = document.createElement("div");
    el.id = "__tablock_overlay__";
    el.innerHTML = `
      <div class="tbl-box">
        <div class="tbl-icon">&#128274;</div>
        <div class="tbl-title">TabLock</div>
        <div class="tbl-sub">This page is locked. Enter your passcode to continue.</div>
        <input class="tbl-input" type="password" placeholder="Passcode" autocomplete="off" />
        <button class="tbl-btn">Unlock</button>
        <div class="tbl-err" style="display:none">Wrong passcode. Try again.</div>
      </div>
    `;

    const style = document.createElement("style");
    style.textContent = `
      #__tablock_overlay__ {
        position: fixed !important;
        inset: 0 !important;
        z-index: 2147483647 !important;
        background: #0a0a0a !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important;
      }
      #__tablock_overlay__ .tbl-box {
        background: #171717 !important;
        border: 1px solid #262626 !important;
        border-radius: 16px !important;
        padding: 40px 36px !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        gap: 12px !important;
        width: 320px !important;
        box-shadow: 0 25px 50px rgba(0,0,0,0.7) !important;
      }
      #__tablock_overlay__ .tbl-icon {
        font-size: 48px !important;
        line-height: 1 !important;
        margin-bottom: 4px !important;
      }
      #__tablock_overlay__ .tbl-title {
        color: #fafafa !important;
        font-size: 22px !important;
        font-weight: 700 !important;
        letter-spacing: 0.02em !important;
      }
      #__tablock_overlay__ .tbl-sub {
        color: #71717a !important;
        font-size: 13px !important;
        text-align: center !important;
        line-height: 1.5 !important;
        margin-bottom: 4px !important;
      }
      #__tablock_overlay__ .tbl-input {
        width: 100% !important;
        padding: 10px 14px !important;
        background: #262626 !important;
        border: 1px solid #3f3f46 !important;
        border-radius: 8px !important;
        color: #fafafa !important;
        font-size: 16px !important;
        outline: none !important;
        box-sizing: border-box !important;
        transition: border-color 0.15s !important;
      }
      #__tablock_overlay__ .tbl-input:focus {
        border-color: #7c3aed !important;
      }
      #__tablock_overlay__ .tbl-input.shake {
        animation: tbl-shake 0.35s !important;
        border-color: #ef4444 !important;
      }
      @keyframes tbl-shake {
        0%,100% { transform: translateX(0); }
        20%      { transform: translateX(-8px); }
        40%      { transform: translateX(8px); }
        60%      { transform: translateX(-6px); }
        80%      { transform: translateX(6px); }
      }
      #__tablock_overlay__ .tbl-btn {
        width: 100% !important;
        padding: 10px !important;
        background: #7c3aed !important;
        border: none !important;
        border-radius: 8px !important;
        color: #fff !important;
        font-size: 15px !important;
        font-weight: 600 !important;
        cursor: pointer !important;
        transition: background 0.15s !important;
        margin-top: 2px !important;
      }
      #__tablock_overlay__ .tbl-btn:hover {
        background: #6d28d9 !important;
      }
      #__tablock_overlay__ .tbl-err {
        color: #ef4444 !important;
        font-size: 13px !important;
      }
    `;

    el.prepend(style);
    return el;
  }

  function lockBodyScroll(lock) {
    if (lock) {
      document.documentElement.style.setProperty("overflow", "hidden", "important");
      document.body && document.body.style.setProperty("overflow", "hidden", "important");
    } else {
      document.documentElement.style.removeProperty("overflow");
      document.body && document.body.style.removeProperty("overflow");
    }
  }

  async function showOverlay(manual = false) {
    if (overlayEl) return; // already shown

    isManualLock = manual;
    overlayEl = buildOverlay();
    document.documentElement.appendChild(overlayEl);
    lockBodyScroll(true);

    const input = overlayEl.querySelector(".tbl-input");
    const btn = overlayEl.querySelector(".tbl-btn");
    const err = overlayEl.querySelector(".tbl-err");

    // Focus after paint
    requestAnimationFrame(() => input.focus());

    async function tryUnlock() {
      const { passcodeHash } = await chrome.storage.local.get("passcodeHash");
      const hash = await sha256(input.value);
      if (hash === passcodeHash) {
        removeOverlay();
        if (manual) {
          // Clear the persisted manual lock so a reload doesn't re-lock it.
          chrome.runtime.sendMessage({ type: "CLEAR_MANUAL_LOCK" });
        } else {
          // "once" mode: tell background this tab is unlocked
          const { relockMode } = await chrome.storage.local.get("relockMode");
          if (relockMode === "once") {
            chrome.runtime.sendMessage({ type: "SET_ONCE_UNLOCKED" });
          }
        }
      } else {
        err.style.display = "block";
        input.classList.remove("shake");
        void input.offsetWidth; // reflow to restart animation
        input.classList.add("shake");
        input.value = "";
        input.focus();
      }
    }

    btn.addEventListener("click", tryUnlock);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") tryUnlock();
    });
  }

  function removeOverlay() {
    if (!overlayEl) return;
    overlayEl.remove();
    overlayEl = null;
    isManualLock = false;
    lockBodyScroll(false);
  }

  function hostnameMatches(pageHost, lockedHost) {
    return pageHost === lockedHost || pageHost.endsWith("." + lockedHost);
  }

  async function checkAndLock() {
    const data = await chrome.storage.local.get([
      "enabled",
      "sites",
      "passcodeHash",
      "relockMode",
    ]);

    if (!data.passcodeHash) return;

    // A manual "Lock this tab now" persists across reloads until unlocked,
    // independent of the enabled toggle and site list.
    const manualResp = await chrome.runtime.sendMessage({ type: "CHECK_MANUAL_LOCK" });
    if (manualResp?.locked) {
      showOverlay(true);
      return;
    }

    if (!data.enabled) return;

    const pageHost = location.hostname.toLowerCase();
    const sites = data.sites || [];
    const matched = sites.some((s) => hostnameMatches(pageHost, s));
    if (!matched) return;

    // "once" mode: check if already unlocked in this tab session
    if (data.relockMode === "once") {
      const resp = await chrome.runtime.sendMessage({ type: "CHECK_ONCE_UNLOCKED" });
      if (resp?.unlocked) return;
    }

    showOverlay(false);
  }

  // Auto-lock on page load
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkAndLock, { once: true });
  } else {
    checkAndLock();
  }

  // Shared re-lock check for the "tab" and "app" modes: only acts if the
  // stored relockMode matches requiredMode, the site is on the list, and the
  // tab isn't already locked.
  async function relockIfNeeded(requiredMode) {
    if (overlayEl) return; // already locked

    const data = await chrome.storage.local.get([
      "relockMode",
      "enabled",
      "passcodeHash",
      "sites",
    ]);
    if (!data.enabled || !data.passcodeHash || data.relockMode !== requiredMode) return;

    const pageHost = location.hostname.toLowerCase();
    const matched = (data.sites || []).some((s) => hostnameMatches(pageHost, s));
    if (matched) showOverlay(false);
  }

  // "tab" mode: re-lock when this tab becomes visible again after being
  // hidden (switching browser tabs, un-minimizing, etc).
  let wasHidden = document.hidden;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      wasHidden = true;
      return;
    }
    if (!wasHidden) return;
    wasHidden = false;
    relockIfNeeded("tab");
  });

  // "app" mode: re-lock when the browser window regains OS focus after
  // losing it to another application. visibilitychange above does NOT
  // reliably fire for this case — a tab can stay "visible" while the OS
  // focus moves to another app, so alt-tabbing away and back wouldn't
  // trigger a re-lock without this separate blur/focus listener.
  let wasBlurred = false;
  window.addEventListener("blur", () => {
    wasBlurred = true;
  });
  window.addEventListener("focus", () => {
    if (!wasBlurred) return;
    wasBlurred = false;
    relockIfNeeded("app");
  });

  // Message listener: LOCK_NOW from popup or background command
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "LOCK_NOW") {
      showOverlay(true);
      chrome.runtime.sendMessage({ type: "SET_MANUAL_LOCK" });
    }
  });
})();

async function sha256(text) {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeHost(raw) {
  try {
    const s = raw.trim().toLowerCase();
    // Add scheme so URL parsing works
    const url = new URL(s.startsWith("http") ? s : "https://" + s);
    return url.hostname.replace(/^www\./, "");
  } catch {
    return raw.trim().toLowerCase().replace(/^www\./, "");
  }
}

// ── Storage helpers ──────────────────────────────────────────────────────────

async function load() {
  return chrome.storage.local.get({
    enabled: true,
    sites: [],
    passcodeHash: "",
    relockMode: "reload",
  });
}

async function save(patch) {
  return chrome.storage.local.set(patch);
}

// ── Tab switching ────────────────────────────────────────────────────────────

function switchTab(name) {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === name);
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === "panel-" + name);
  });
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// ── Master toggle ────────────────────────────────────────────────────────────

const masterToggle = document.getElementById("masterToggle");
masterToggle.addEventListener("change", () => {
  save({ enabled: masterToggle.checked });
});

// ── Sites panel ──────────────────────────────────────────────────────────────

const siteInput = document.getElementById("siteInput");
const addSiteBtn = document.getElementById("addSiteBtn");
const siteList = document.getElementById("siteList");
const siteErr = document.getElementById("siteErr");

function renderSites(sites) {
  siteList.innerHTML = "";
  if (!sites.length) {
    siteList.innerHTML = '<li style="color:#52525b;font-size:13px;text-align:center;padding:16px 0">No sites added yet</li>';
    return;
  }
  sites.forEach((site, i) => {
    const li = document.createElement("li");
    li.className = "site-item";
    li.innerHTML = `
      <span class="site-name">${site}</span>
      <button class="del-btn" data-index="${i}" title="Remove">&#10005;</button>
    `;
    siteList.appendChild(li);
  });
}

siteList.addEventListener("click", async (e) => {
  if (!e.target.classList.contains("del-btn")) return;
  const idx = parseInt(e.target.dataset.index, 10);
  const { sites } = await load();
  sites.splice(idx, 1);
  await save({ sites });
  renderSites(sites);
});

addSiteBtn.addEventListener("click", addSite);
siteInput.addEventListener("keydown", (e) => { if (e.key === "Enter") addSite(); });

const addCurrentBtn = document.getElementById("addCurrentBtn");
addCurrentBtn.addEventListener("click", async () => {
  siteErr.textContent = "";
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !/^https?:\/\//i.test(tab.url)) {
    siteErr.textContent = "This page can't be locked (e.g. chrome:// URLs).";
    return;
  }
  const host = normalizeHost(tab.url);
  if (!host || host.length < 3 || !host.includes(".")) {
    siteErr.textContent = "Could not detect a valid hostname for this tab.";
    return;
  }
  const { sites } = await load();
  if (sites.includes(host)) { siteErr.textContent = "Already in the list."; return; }
  sites.push(host);
  await save({ sites });
  renderSites(sites);
});

async function addSite() {
  siteErr.textContent = "";
  const raw = siteInput.value.trim();
  if (!raw) { siteErr.textContent = "Please enter a hostname."; return; }
  const host = normalizeHost(raw);
  if (!host || host.length < 3 || !host.includes(".")) {
    siteErr.textContent = "Enter a valid hostname (e.g. web.telegram.org).";
    return;
  }
  const { sites } = await load();
  if (sites.includes(host)) { siteErr.textContent = "Already in the list."; return; }
  sites.push(host);
  await save({ sites });
  renderSites(sites);
  siteInput.value = "";
}

// ── Passcode panel ───────────────────────────────────────────────────────────

const pc1 = document.getElementById("pc1");
const pc2 = document.getElementById("pc2");
const savePcBtn = document.getElementById("savePcBtn");
const pcMsg = document.getElementById("pcMsg");

document.querySelectorAll(".eye-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = document.getElementById(btn.dataset.target);
    target.type = target.type === "password" ? "text" : "password";
  });
});

savePcBtn.addEventListener("click", async () => {
  pcMsg.textContent = "";
  pcMsg.className = "pc-msg";
  const a = pc1.value, b = pc2.value;
  if (a.length < 4) { pcMsg.textContent = "Passcode must be at least 4 characters."; pcMsg.classList.add("err"); return; }
  if (a !== b) { pcMsg.textContent = "Passcodes do not match."; pcMsg.classList.add("err"); return; }
  const hash = await sha256(a);
  await save({ passcodeHash: hash });
  pc1.value = ""; pc2.value = "";
  pcMsg.textContent = "Passcode saved!";
  pcMsg.classList.add("ok");
  setTimeout(() => { pcMsg.textContent = ""; pcMsg.className = "pc-msg"; }, 2500);
});

// ── Settings panel ───────────────────────────────────────────────────────────

document.querySelectorAll('input[name="relock"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    if (radio.checked) save({ relockMode: radio.value });
  });
});

// ── Lock Now button ──────────────────────────────────────────────────────────

const lockNowBtn = document.getElementById("lockNowBtn");
const lockNowMsg = document.getElementById("lockNowMsg");

lockNowBtn.addEventListener("click", async () => {
  lockNowMsg.textContent = "";
  lockNowMsg.className = "lock-now-msg";

  const { passcodeHash } = await chrome.storage.local.get("passcodeHash");
  if (!passcodeHash) {
    lockNowMsg.textContent = "Set a passcode first.";
    switchTab("passcode");
    // Show the message on the passcode tab via pcMsg
    pcMsg.textContent = "Set a passcode first.";
    pcMsg.className = "pc-msg err";
    setTimeout(() => { pcMsg.textContent = ""; pcMsg.className = "pc-msg"; }, 3000);
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    lockNowMsg.textContent = "Could not find active tab.";
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, { type: "LOCK_NOW" });
    lockNowMsg.textContent = "Tab locked!";
    lockNowMsg.classList.add("ok");
    setTimeout(() => window.close(), 600);
  } catch {
    lockNowMsg.textContent = "Cannot lock this page (e.g. chrome:// URLs).";
  }
});

// ── Init ─────────────────────────────────────────────────────────────────────

(async () => {
  const data = await load();
  masterToggle.checked = data.enabled;
  renderSites(data.sites);
  const relockRadio = document.querySelector(`input[name="relock"][value="${data.relockMode}"]`);
  if (relockRadio) relockRadio.checked = true;
})();

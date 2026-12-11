const REFRESH_MESSAGE = "LJTC_REFRESH_BUTTONS";
const SETTINGS_UPDATED_MESSAGE = "LJTC_SETTINGS_UPDATED";
const HIDE_APPLIED_JOBS_KEY = "hideAppliedJobs";
const hideAppliedJobs = document.querySelector("#hideAppliedJobs");
const AUTO_DISMISS_APPLIED_MODAL_KEY = "autoDismissAppliedModal";

const refreshButton = document.querySelector("#refreshButton");
const autoDismissAppliedModal = document.querySelector("#autoDismissAppliedModal");
const statusText = document.querySelector("#status");

function setStatus(text) {
  statusText.textContent = text;
}

function getStorageArea() {
  return chrome.storage?.sync || chrome.storage?.local || null;
}

function setStorageUnavailableStatus() {
  setStatus("Reload the extension to enable this setting.");
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({
    active: true,
    currentWindow: true
  });

  return tab;
}

function isLinkedInJobsTab(tab) {
  try {
    const url = new URL(tab.url);
    return url.hostname === "www.linkedin.com" && /^\/jobs(?:\/|$)/.test(url.pathname);
  } catch (error) {
    return false;
  }
}

async function sendRefreshMessage(tabId) {
  return chrome.tabs.sendMessage(tabId, {
    type: REFRESH_MESSAGE
  });
}

async function sendSettingsMessage(tabId, settings) {
  return chrome.tabs.sendMessage(tabId, {
    type: SETTINGS_UPDATED_MESSAGE,
    settings
  });
}

async function reloadTab(tabId) {
  await chrome.tabs.reload(tabId, {
    bypassCache: true
  });
}

async function refreshButtons() {
  refreshButton.disabled = true;
  setStatus("Refreshing...");

  try {
    const tab = await getActiveTab();

    if (!tab?.id || !isLinkedInJobsTab(tab)) {
      setStatus("Open a LinkedIn Jobs page first.");
      return;
    }

    try {
      const response = await sendRefreshMessage(tab.id);

      if (response?.buttonCount > 0) {
        setStatus("Buttons refreshed.");
        return;
      }
    } catch (error) {
      // The content script is missing or stale. Reloading the tab gives Chrome a fresh injection point.
    }

    setStatus("Reloading LinkedIn tab...");
    await reloadTab(tab.id);
  } catch (error) {
    setStatus("Could not refresh this tab.");
  } finally {
    refreshButton.disabled = false;
  }
}

async function loadSettings() {
  const storage = getStorageArea();

  if (!storage) {
    autoDismissAppliedModal.disabled = true;
    hideAppliedJobs.disabled = true;
    setStorageUnavailableStatus();
    return;
  }

  try {
    const settings = await storage.get({
      [AUTO_DISMISS_APPLIED_MODAL_KEY]: false,
      [HIDE_APPLIED_JOBS_KEY]: true
    });

    autoDismissAppliedModal.checked = Boolean(settings[AUTO_DISMISS_APPLIED_MODAL_KEY]);
    hideAppliedJobs.checked = settings[HIDE_APPLIED_JOBS_KEY] !== false;
  } catch (error) {
    autoDismissAppliedModal.disabled = true;
    hideAppliedJobs.disabled = true;
    setStorageUnavailableStatus();
  }
}

async function saveSetting(input, key, label) {
  const enabled = input.checked;
  const storage = getStorageArea();

  if (!storage) {
    input.checked = !enabled;
    setStorageUnavailableStatus();
    return;
  }

  input.disabled = true;
  setStatus(`${label} ${enabled ? "enabled" : "disabled"}.`);

  try {
    await storage.set({
      [key]: enabled
    });

    const tab = await getActiveTab();

    if (tab?.id && isLinkedInJobsTab(tab)) {
      try {
        await sendSettingsMessage(tab.id, {
          [key]: enabled
        });
      } catch (error) {
        // The content script will pick this up after the next page load.
      }
    }
  } catch (error) {
    input.checked = !enabled;
    setStatus("Could not save this setting. Reload the extension.");
  } finally {
    input.disabled = false;
  }
}

refreshButton.addEventListener("click", refreshButtons);
autoDismissAppliedModal.addEventListener("change", () => saveSetting(autoDismissAppliedModal, AUTO_DISMISS_APPLIED_MODAL_KEY, "Auto-close"));
hideAppliedJobs.addEventListener("change", () => saveSetting(hideAppliedJobs, HIDE_APPLIED_JOBS_KEY, "Hide Applied jobs"));
loadSettings();

const mcpTokenInput = document.querySelector("#mcpToken");
const mcpStatus = document.querySelector("#mcpStatus");
chrome.storage.local.get("mcpPairingToken").then(({ mcpPairingToken }) => {
  mcpStatus.textContent = mcpPairingToken ? "MCP enabled; bridge must be running" : "MCP disabled";
});
document.querySelector("#saveMcp").addEventListener("click", async () => {
  const token = mcpTokenInput.value.trim();
  if (!/^[a-f0-9]{64}$/.test(token)) { mcpStatus.textContent = "Paste the 64-character pairing key"; return; }
  try {
    await chrome.storage.local.set({ mcpPairingToken: token });
    mcpTokenInput.value = "";
    mcpStatus.textContent = "MCP enabled; reconnects within 30 seconds";
  } catch { mcpStatus.textContent = "Could not save pairing key"; }
});
document.querySelector("#disconnectMcp").addEventListener("click", async () => {
  try {
    await chrome.storage.local.remove("mcpPairingToken");
    mcpTokenInput.value = "";
    mcpStatus.textContent = "MCP disabled";
  } catch { mcpStatus.textContent = "Could not disconnect MCP"; }
});

const apiKeyInput = document.getElementById("apiKey");
const clearKeyBtn = document.getElementById("clearKeyBtn");
const modelSelect = document.getElementById("model");
const autoHighlightCheckbox = document.getElementById("autoHighlight");
const autoClickCheckbox = document.getElementById("autoClick");
const autoSolveCheckbox = document.getElementById("autoSolve");
const autoChainCheckbox = document.getElementById("autoChainQuests");
const solveBtn = document.getElementById("solveBtn");
const statusEl = document.getElementById("status");
const errorBox = document.getElementById("errorBox");
const resultBox = document.getElementById("resultBox");
const answerPill = document.getElementById("answerPill");
const answerText = document.getElementById("answerText");
const explanationText = document.getElementById("explanationText");
const metaText = document.getElementById("metaText");

// Load saved settings on popup open
chrome.storage.local.get(
  ["geminiApiKey", "geminiModel", "autoHighlight", "autoClick", "autoSolve", "autoChainQuests"],
  (items) => {
    if (items.geminiApiKey) apiKeyInput.value = items.geminiApiKey;
    if (items.geminiModel) {
      const migrated =
        items.geminiModel === "gemini-2.5-flash" || items.geminiModel === "gemini-2.0-flash"
          ? "gemini-3.5-flash-lite"
          : items.geminiModel;
      if ([...modelSelect.options].some((o) => o.value === migrated)) {
        modelSelect.value = migrated;
      }
      if (migrated !== items.geminiModel) {
        chrome.storage.local.set({ geminiModel: migrated });
      }
    }
    if (typeof items.autoHighlight === "boolean") {
      autoHighlightCheckbox.checked = items.autoHighlight;
    }
    if (typeof items.autoClick === "boolean") {
      autoClickCheckbox.checked = items.autoClick;
    }
    if (typeof items.autoSolve === "boolean") {
      autoSolveCheckbox.checked = items.autoSolve;
    }
    if (typeof items.autoChainQuests === "boolean") {
      autoChainCheckbox.checked = items.autoChainQuests;
    }
  }
);

function saveSettings() {
  chrome.storage.local.set({
    geminiApiKey: apiKeyInput.value.trim(),
    geminiModel: modelSelect.value,
    autoHighlight: autoHighlightCheckbox.checked,
    autoClick: autoClickCheckbox.checked,
    autoSolve: autoSolveCheckbox.checked,
    autoChainQuests: autoChainCheckbox.checked
  });
}

apiKeyInput.addEventListener("change", saveSettings);
clearKeyBtn.addEventListener("click", () => {
  apiKeyInput.value = "";
  chrome.storage.local.remove("geminiApiKey");
  statusEl.textContent = "Saved API key cleared.";
});
modelSelect.addEventListener("change", saveSettings);
autoHighlightCheckbox.addEventListener("change", saveSettings);
autoClickCheckbox.addEventListener("change", saveSettings);
autoSolveCheckbox.addEventListener("change", saveSettings);
autoChainCheckbox.addEventListener("change", saveSettings);

solveBtn.addEventListener("click", async () => {
  saveSettings();
  errorBox.style.display = "none";
  resultBox.style.display = "none";

  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    showError("Please enter your Gemini API key.");
    return;
  }

  solveBtn.disabled = true;
  statusEl.textContent = "Capturing tab and querying Gemini...";

  try {
    const response = await chrome.runtime.sendMessage({
      action: "solveQuiz",
      apiKey,
      model: modelSelect.value,
      autoHighlight: autoHighlightCheckbox.checked,
      autoClick: autoClickCheckbox.checked
    });

    if (!response || !response.success) {
      throw new Error(response?.error || "Unknown error occurred.");
    }

    const { answerLetter, answerText: optText, explanation, usedDomContext } = response.data;
    answerPill.textContent = answerLetter ? `Option ${answerLetter}` : "Answer";
    answerText.textContent = optText || "";
    explanationText.textContent = explanation || "No explanation provided.";
    metaText.textContent = usedDomContext
      ? "Source: Visible tab screenshot + DOM context"
      : "Source: Visible tab screenshot";

    resultBox.style.display = "block";
    statusEl.textContent = "";
  } catch (err) {
    statusEl.textContent = "";
    showError(err.message || "Failed to solve quiz.");
  } finally {
    solveBtn.disabled = false;
  }
});

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.style.display = "block";
}

const logsBox = document.getElementById("logsBox");
const copyLogsBtn = document.getElementById("copyLogsBtn");
const clearLogsBtn = document.getElementById("clearLogsBtn");

function formatLogs(logs) {
  if (!Array.isArray(logs) || logs.length === 0) return "No logs yet.";
  return logs
    .map((e) => {
      const time = (e.ts || "").replace("T", " ").replace("Z", "");
      const detail = e.details ? ` | ${e.details}` : "";
      return `[${time}] [${(e.level || "info").toUpperCase()}] [${e.source || "app"}] ${e.message}${detail}`;
    })
    .join("\n");
}

function loadLogs() {
  chrome.storage.local.get(["solverLogs"], ({ solverLogs }) => {
    logsBox.textContent = formatLogs(solverLogs);
    logsBox.scrollTop = logsBox.scrollHeight;
  });
}

copyLogsBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(logsBox.textContent);
    const orig = copyLogsBtn.textContent;
    copyLogsBtn.textContent = "Copied!";
    setTimeout(() => (copyLogsBtn.textContent = orig), 1500);
  } catch {
    statusEl.textContent = "Failed to copy logs.";
  }
});

clearLogsBtn.addEventListener("click", () => {
  chrome.storage.local.set({ solverLogs: [] }, loadLogs);
});

loadLogs();

/**
 * Background Service Worker for Acadally Quiz Solver.
 * Captures the visible tab, gathers optional DOM context from content.js,
 * queries the Gemini API, and instructs content.js to highlight/select the answer.
 */

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_LOGS = 80;

async function appendLog(level, source, message, details = "") {
  const entry = {
    ts: new Date().toISOString(),
    level,
    source,
    message: String(message || ""),
    details: details ? String(details) : ""
  };
  if (level === "error") {
    console.error(`[Acadally Solver][${source}]`, entry.message, entry.details);
  } else {
    console.log(`[Acadally Solver][${source}]`, entry.message, entry.details);
  }
  try {
    const { solverLogs = [] } = await chrome.storage.local.get(["solverLogs"]);
    const updated = [...solverLogs, entry].slice(-MAX_LOGS);
    await chrome.storage.local.set({ solverLogs: updated });
  } catch {
    // Ignore storage errors
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "logEvent") {
    appendLog(
      message.level || "info",
      message.source || "content",
      message.message || "",
      message.details || ""
    );
    sendResponse({ ok: true });
    return false;
  }

  if (message.action === "solveQuiz") {
    handleSolveQuiz(message, sender?.tab || null)
      .then((result) => sendResponse({ success: true, data: result }))
      .catch(async (err) => {
        const msg = err?.message || String(err);
        await appendLog("error", "background", "solveQuiz failed", msg);
        sendResponse({ success: false, error: msg });
      });
    return true; // Keep message channel open for async response
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "solve-quiz") return;

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab || !activeTab.id) return;

  const { autoSolve } = await chrome.storage.local.get(["autoSolve"]);
  if (autoSolve) {
    try {
      await sendMessageWithInjection(activeTab.id, { action: "startAutoSolve" });
    } catch {
      // Ignore if tab cannot receive messages
    }
    return;
  }

  try {
    await sendMessageWithInjection(activeTab.id, { action: "showSolverLoading" });
    const result = await handleSolveQuiz({}, activeTab);
    await sendMessageWithInjection(activeTab.id, { action: "showSolverResult", data: result });
  } catch (err) {
    try {
      await sendMessageWithInjection(activeTab.id, {
        action: "showSolverError",
        error: err.message || String(err)
      });
    } catch {
      // Ignore if tab cannot receive messages
    }
  }
});

/**
 * Orchestrates screenshot capture, DOM extraction, Gemini API call, and page highlighting.
 */
async function handleSolveQuiz(overrides = {}, targetTab = null) {
  const stored = await chrome.storage.local.get([
    "geminiApiKey",
    "geminiModel",
    "autoHighlight",
    "autoClick"
  ]);

  const apiKey = (overrides.apiKey ?? stored.geminiApiKey ?? "").trim();
  const rawModel = overrides.model ?? stored.geminiModel ?? "gemini-3.5-flash-lite";
  const model = rawModel === "gemini-2.5-flash" || rawModel === "gemini-2.0-flash"
    ? "gemini-3.5-flash-lite"
    : rawModel;
  const autoHighlight =
    typeof overrides.autoHighlight === "boolean"
      ? overrides.autoHighlight
      : typeof stored.autoHighlight === "boolean"
      ? stored.autoHighlight
      : true;
  const autoClick =
    typeof overrides.forceAutoClick === "boolean"
      ? overrides.forceAutoClick
      : typeof overrides.autoClick === "boolean"
      ? overrides.autoClick
      : Boolean(stored.autoClick);

  if (!apiKey) {
    throw new Error("Please set your Gemini API key in the extension popup first.");
  }

  let activeTab = targetTab;
  if (!activeTab || !activeTab.id) {
    const [queried] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = queried;
  }
  if (!activeTab || !activeTab.id) {
    throw new Error("No active browser tab found.");
  }

  // 1. Capture the visible tab as a PNG data URL
  const screenshotDataUrl = await chrome.tabs.captureVisibleTab(activeTab.windowId, {
    format: "png"
  });
  const base64Image = screenshotDataUrl.replace(/^data:image\/\w+;base64,/, "");

  // 2. Try to extract DOM context from content.js (injecting if not yet present)
  let domContext = null;
  try {
    domContext = await sendMessageWithInjection(activeTab.id, { action: "extractQuizDom" });
  } catch {
    domContext = null;
  }

  // 3. Call Gemini API with the screenshot + any extracted DOM context
  const solution = await queryGemini({
    apiKey,
    model,
    base64Image,
    domContext
  });

  // 4. Highlight (and optionally click) the answer on the page
  if (autoHighlight && solution.answerLetter) {
    try {
      await sendMessageWithInjection(activeTab.id, {
        action: "highlightAnswer",
        answerLetter: solution.answerLetter,
        answerText: solution.answerText || "",
        autoClick: Boolean(autoClick)
      });
    } catch {
      // Ignore if page cannot be scripted
    }
  }

  return {
    ...solution,
    usedDomContext: Boolean(
      domContext && (domContext.questionText || (domContext.options && domContext.options.length > 0))
    )
  };
}

/**
 * Sends a message to a tab's content script, injecting content.js if needed.
 */
async function sendMessageWithInjection(tabId, payload) {
  try {
    return await chrome.tabs.sendMessage(tabId, payload);
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
    return await chrome.tabs.sendMessage(tabId, payload);
  }
}

const SUPPORTED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif"
]);

/**
 * Fetches an image URL (or decodes a data URI) into { mimeType, base64 } for Gemini.
 */
async function fetchImageAsBase64(src) {
  if (!src) return null;

  if (src.startsWith("data:")) {
    const match = src.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) return null;
    const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    if (!SUPPORTED_MIME_TYPES.has(mimeType)) return null;
    return { mimeType, base64: match[2] };
  }

  const res = await fetch(src);
  if (!res.ok) return null;

  const rawType = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const mimeType = rawType === "image/jpg" ? "image/jpeg" : rawType;
  if (!SUPPORTED_MIME_TYPES.has(mimeType)) return null;

  const buffer = await res.arrayBuffer();
  if (buffer.byteLength === 0 || buffer.byteLength > 8 * 1024 * 1024) return null;

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return { mimeType, base64: btoa(binary) };
}

/**
 * Calls the Gemini generateContent endpoint with the quiz screenshot,
 * extracted DOM text, and any full-resolution question/option images.
 */
async function queryGemini({ apiKey, model, base64Image, domContext }) {
  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;

  let domHint = "";
  if (domContext && (domContext.questionText || (domContext.options && domContext.options.length))) {
    domHint = `\n\nExtracted DOM text:\nQuestion: ${domContext.questionText || "(not extracted)"}\nOptions: ${JSON.stringify(domContext.options || [])}`;
  }

  const prompt = `You are a precise academic quiz solver. Analyze the quiz question, any high-resolution images/diagrams extracted from the question, and all answer options.${domHint}

Pay close attention to every visual detail in the high-resolution question images (diagrams, labels, numbers, scales, arrows, colors, plant/body structures, circuits, tables) before choosing an answer.

First describe what you observe in the image(s), reason step-by-step, and then pick the single best answer. Return a JSON object with this exact schema:
{
  "visualObservation": "exact details, labels, numbers, and visual features seen in the question image(s)",
  "reasoning": "step-by-step reasoning leading to the correct option",
  "answerLetter": "A" | "B" | "C" | "D",
  "answerText": "the exact text of the chosen option",
  "explanation": "a concise 1-3 sentence explanation of why this option is correct"
}`;

  const parts = [{ text: prompt }];

  // Attach full-resolution images extracted from the DOM
  if (domContext && Array.isArray(domContext.images) && domContext.images.length > 0) {
    const fetchedImages = await Promise.all(
      domContext.images.slice(0, 6).map(async (img, idx) => {
        try {
          const data = await fetchImageAsBase64(img.src);
          return data ? { ...data, img, idx } : null;
        } catch {
          return null;
        }
      })
    );

    for (const item of fetchedImages) {
      if (!item) continue;
      const altNote = item.img.alt ? `, alt="${item.img.alt}"` : "";
      parts.push({
        text: `Extracted full-resolution image (${item.img.context}${altNote}):`
      });
      parts.push({
        inline_data: {
          mime_type: item.mimeType,
          data: item.base64
        }
      });
    }
  }

  // Always include the full visible tab screenshot for overall layout/table context
  parts.push({ text: "Full visible page screenshot:" });
  parts.push({
    inline_data: {
      mime_type: "image/png",
      data: base64Image
    }
  });

  const body = {
    contents: [{ parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json"
    }
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error("Gemini API request timed out after 25 seconds.");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const errText = await response.text();
    let errMsg = `Gemini API error (${response.status})`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed.error && parsed.error.message) {
        errMsg = parsed.error.message;
      }
    } catch {
      // Keep generic message
    }
    throw new Error(errMsg);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    await appendLog("error", "background", "Gemini returned empty response", JSON.stringify(data).slice(0, 300));
    throw new Error("Gemini returned an empty response.");
  }

  try {
    const parsed = JSON.parse(rawText);
    return {
      answerLetter: String(parsed.answerLetter || "").trim().toUpperCase(),
      answerText: String(parsed.answerText || "").trim(),
      explanation: String(parsed.explanation || "").trim()
    };
  } catch {
    return {
      answerLetter: "",
      answerText: "",
      explanation: rawText.trim()
    };
  }
}

/**
 * Content Script for Acadally Quiz Solver.
 * - Renders an in-page floating Solve button (so the tab never loses focus).
 * - Automatically clears stale highlights when navigating to another question.
 * - Supports single-question solving and full-quiz Auto-Solve mode.
 */

if (!window.__acadallyQuizSolverLoaded) {
  window.__acadallyQuizSolverLoaded = true;

  const HIGHLIGHT_ATTR = "data-acadally-solver-highlight";
  const BADGE_CLASS = "acadally-solver-badge";
  const WIDGET_HOST_ID = "acadally-quiz-solver-host";

  let uiRefs = null;
  let highlightedSignature = "";
  let autoSolveRunning = false;
  let autoSolveCancelled = false;

  function logEvent(level, message, details = "") {
    const prefix = `[Acadally Solver][${level.toUpperCase()}]`;
    if (level === "error") {
      console.error(prefix, message, details);
    } else {
      console.log(prefix, message, details);
    }
    try {
      if (chrome.runtime?.id) {
        chrome.runtime.sendMessage({
          action: "logEvent",
          level,
          source: "content",
          message,
          details: details ? `${details} (url: ${location.pathname})` : `url: ${location.pathname}`
        });
      }
    } catch {
      // Ignore if context invalidated
    }
  }

  function ensureFloatingWidget() {
    if (document.getElementById(WIDGET_HOST_ID)) return uiRefs;

    const host = document.createElement("div");
    host.id = WIDGET_HOST_ID;
    Object.assign(host.style, {
      position: "fixed",
      bottom: "18px",
      right: "18px",
      zIndex: "2147483647",
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    });

    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .wrap {
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          gap: 8px;
        }
        .card {
          width: 280px;
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 12px;
          box-shadow: 0 10px 25px rgba(15, 23, 42, 0.16);
          padding: 12px;
          display: none;
          color: #0f172a;
          font-size: 12px;
          line-height: 1.45;
        }
        .card.open {
          display: block;
        }
        .card-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 6px;
        }
        .pill {
          background: #16a34a;
          color: #ffffff;
          font-weight: 700;
          font-size: 12px;
          padding: 2px 10px;
          border-radius: 999px;
        }
        .pill.error {
          background: #dc2626;
        }
        .pill.info {
          background: #2563eb;
        }
        .close-btn {
          background: transparent;
          border: none;
          color: #64748b;
          font-size: 16px;
          cursor: pointer;
          line-height: 1;
          padding: 0 4px;
        }
        .opt-text {
          font-weight: 600;
          margin-bottom: 4px;
          color: #0f172a;
        }
        .explanation {
          color: #334155;
          white-space: pre-line;
        }
        .solve-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          background: #f97316;
          color: #ffffff;
          border: none;
          border-radius: 999px;
          padding: 10px 16px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          box-shadow: 0 6px 16px rgba(249, 115, 22, 0.35);
          transition: background 0.15s ease, transform 0.1s ease;
        }
        .solve-btn:hover:not(:disabled) {
          background: #ea580c;
        }
        .solve-btn:active:not(:disabled) {
          transform: scale(0.97);
        }
        .solve-btn:disabled {
          opacity: 0.7;
          cursor: wait;
        }
        .solve-btn.stopping {
          background: #dc2626;
          box-shadow: 0 6px 16px rgba(220, 38, 38, 0.35);
        }
        .solve-btn.stopping:hover:not(:disabled) {
          background: #b91c1c;
        }
        .btn-row {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .boost-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          background: #0ea5e9;
          color: #ffffff;
          border: none;
          border-radius: 999px;
          padding: 10px 15px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          box-shadow: 0 6px 16px rgba(14, 165, 233, 0.35);
          transition: background 0.15s ease, transform 0.1s ease;
        }
        .boost-btn:hover:not(:disabled) {
          background: #0284c7;
        }
        .boost-btn:active:not(:disabled) {
          transform: scale(0.97);
        }
        .boost-btn:disabled {
          opacity: 0.7;
          cursor: wait;
        }
        .boost-btn.stopping {
          background: #dc2626;
          box-shadow: 0 6px 16px rgba(220, 38, 38, 0.35);
        }
        .boost-btn.stopping:hover:not(:disabled) {
          background: #b91c1c;
        }
      </style>
      <div class="wrap">
        <div class="card" id="resultCard">
          <div class="card-head">
            <span class="pill" id="resultPill">Answer</span>
            <button class="close-btn" id="closeCard" title="Close">&times;</button>
          </div>
          <div class="opt-text" id="resultOptText"></div>
          <div class="explanation" id="resultExplanation"></div>
        </div>
        <div class="btn-row">
          <button class="boost-btn" id="floatingBoostBtn" title="Auto-solve all Boosts">
            Auto Boost
          </button>
          <button class="solve-btn" id="floatingSolveBtn" title="Solve current question (Alt+Shift+S)">
            Solve Question
          </button>
        </div>
      </div>
    `;

    (document.body || document.documentElement).appendChild(host);

    const card = shadow.getElementById("resultCard");
    const pill = shadow.getElementById("resultPill");
    const optText = shadow.getElementById("resultOptText");
    const explanation = shadow.getElementById("resultExplanation");
    const closeBtn = shadow.getElementById("closeCard");
    const solveBtn = shadow.getElementById("floatingSolveBtn");
    const boostBtn = shadow.getElementById("floatingBoostBtn");

    closeBtn.addEventListener("click", () => card.classList.remove("open"));
    solveBtn.addEventListener("click", () => handleFloatingButtonClick());
    boostBtn.addEventListener("click", () => handleBoostButtonClick());

    uiRefs = { card, pill, optText, explanation, solveBtn, boostBtn };
    return uiRefs;
  }

  let autoBoostRunning = false;

  async function handleBoostButtonClick() {
    try {
      if (!chrome.runtime?.id) {
        showErrorInWidget("Extension was reloaded. Please refresh this tab (F5).");
        return;
      }

      if (autoBoostRunning || autoSolveRunning) {
        autoSolveCancelled = true;
        await chrome.storage.local.set({ autoChainActive: false });
        const ui = ensureFloatingWidget();
        ui.boostBtn.textContent = "Stopping...";
        ui.boostBtn.disabled = true;
        return;
      }

      await runAutoBoostLoop();
    } catch (err) {
      const msg = err?.message || String(err);
      if (/context invalidated/i.test(msg)) {
        showErrorInWidget("Extension was reloaded. Please refresh this tab (F5).");
      } else {
        showErrorInWidget(msg);
      }
    }
  }

  async function handleFloatingButtonClick() {
    try {
      if (!chrome.runtime?.id) {
        showErrorInWidget("Extension was reloaded. Please refresh this tab (F5).");
        return;
      }

      if (autoSolveRunning) {
        autoSolveCancelled = true;
        await chrome.storage.local.set({ autoChainActive: false });
        const ui = ensureFloatingWidget();
        ui.solveBtn.textContent = "Stopping...";
        ui.solveBtn.disabled = true;
        return;
      }

      const { autoSolve } = await chrome.storage.local.get(["autoSolve"]);
      if (autoSolve) {
        await runAutoSolveLoop();
      } else {
        await triggerSingleSolve();
      }
    } catch (err) {
      const msg = err?.message || String(err);
      if (/context invalidated/i.test(msg)) {
        showErrorInWidget("Extension was reloaded. Please refresh this tab (F5).");
      } else {
        showErrorInWidget(msg);
      }
    }
  }

  async function triggerSingleSolve() {
    const ui = ensureFloatingWidget();
    ui.card.classList.remove("open");
    clearPreviousHighlights();
    ui.solveBtn.disabled = true;
    ui.solveBtn.textContent = "Solving...";

    await waitFrame(40);

    try {
      const response = await chrome.runtime.sendMessage({ action: "solveQuiz" });
      if (!response || !response.success) {
        throw new Error(response?.error || "Failed to solve question.");
      }
      showResultInWidget(response.data);
    } catch (err) {
      showErrorInWidget(err.message || "Failed to solve question.");
    } finally {
      ui.solveBtn.disabled = false;
      ui.solveBtn.textContent = "Solve Question";
    }
  }

  async function solveCurrentQuizToSubmit(ui) {
    const MAX_QUESTIONS = 50;
    let solvedCount = 0;

    for (let i = 0; i < MAX_QUESTIONS; i++) {
      if (autoSolveCancelled) return { solvedCount, submitted: false };

      if (isTestPaused()) {
        showInfoInWidget(
          "Test Paused",
          "Keep the Acadally window focused and click 'Click here to continue' to resume."
        );
        while (isTestPaused() && !autoSolveCancelled) {
          await sleep(400);
        }
        if (autoSolveCancelled) return { solvedCount, submitted: false };
        ui.card.classList.remove("open");
        await sleep(300);
      }

      ui.card.classList.remove("open");
      clearPreviousHighlights();
      await waitFrame(60);

      // In Boost quizzes, finishing the last question goes straight to "Go to Journey" or Booster main page
      if (
        findOptionElements().length === 0 &&
        (findButtonByPattern(/^go\s*to\s*journey$/i) ||
          document.querySelector(".v2-booster-container .btn-container, .booster-container .btn-container"))
      ) {
        return { solvedCount, submitted: true };
      }

      // If Booster is showing a post-answer Solution / Review screen, skip Gemini and advance
      if (isBoostReviewMode()) {
        const prevSigReview = getQuizSignature();
        const advBtn =
          findNextQuestionButton() ||
          findButtonByPattern(/^(continue|finish|done)$/i) ||
          findSubmitQuizButton();
        if (advBtn) {
          clearPreviousHighlights();
          advBtn.click();
          await waitForQuestionChange(prevSigReview, 2500);
          await sleep(300);
          continue;
        }
      }

      const prevSig = getQuizSignature();
      let response = null;
      let lastErrMsg = "";

      for (let attempt = 1; attempt <= 3; attempt++) {
        if (autoSolveCancelled) break;
        try {
          const res = await chrome.runtime.sendMessage({
            action: "solveQuiz",
            forceAutoClick: true
          });
          if (!res || !res.success) {
            throw new Error(res?.error || "Failed to solve question.");
          }
          response = res;
          break;
        } catch (err) {
          lastErrMsg = err?.message || String(err);
          const isRateLimit = /429|quota|rate|resource_exhausted|overloaded|503|timed out/i.test(lastErrMsg);
          if (attempt === 1 && !autoSolveCancelled) {
            showErrorInWidget(`${lastErrMsg}\n\nTrying again in 5 seconds...`);
            await sleepCancellable(5000);
            if (autoSolveCancelled) break;
            ui.card.classList.remove("open");
            await waitFrame(40);
          } else if (attempt === 2 && isRateLimit && !autoSolveCancelled) {
            showErrorInWidget(`${lastErrMsg}\n\nRate limited — trying again in 12 seconds...`);
            await sleepCancellable(12000);
            if (autoSolveCancelled) break;
            ui.card.classList.remove("open");
            await waitFrame(40);
          } else {
            throw new Error(lastErrMsg);
          }
        }
      }

      if (autoSolveCancelled || !response) {
        return { solvedCount, submitted: false };
      }

      solvedCount++;
      if (autoSolveCancelled) return { solvedCount, submitted: false };

      await sleep(550);

      const nextBtn =
        findNextQuestionButton() || findButtonByPattern(/^(continue|proceed)$/i);
      if (!nextBtn) {
        const submitted = await tryAutoSubmitQuiz();
        return { solvedCount, submitted };
      }

      clearPreviousHighlights();
      nextBtn.click();
      await waitForQuestionChange(prevSig, 3500);
      await sleep(300);
    }

    return { solvedCount, submitted: false };
  }

  function findSidebarChaptersButton() {
    const navButtons = document.querySelectorAll("nav button, nav a, nav [role='button']");
    for (const btn of navButtons) {
      if (!isElementVisible(btn)) continue;
      const text = (btn.innerText || "").trim();
      if (/^chapters$/i.test(text)) {
        return btn;
      }
    }
    return null;
  }

  function findChapterForBoost(skippedChapters) {
    const host = document.getElementById(WIDGET_HOST_ID);
    const chapterCards = document.querySelectorAll(".chapterList button, div.progressCard");
    let bestEl = null;
    let bestScore = -1;

    for (const el of chapterCards) {
      if (!isElementVisible(el)) continue;
      if (host && host.contains(el)) continue;
      const text = (el.innerText || "").trim();
      const match = text.match(/(\d+)\s*\/\s*(\d+)\s*Topics\s*Attempted/i);
      if (!match) continue;

      const attempted = parseInt(match[1], 10);
      const total = parseInt(match[2], 10);
      if (isNaN(attempted) || isNaN(total) || attempted === 0) continue;

      const title = (el.querySelector(".chapterTitle")?.innerText || text.split("\n")[0] || "").trim();
      if (skippedChapters && skippedChapters.has(title)) continue;

      // Check if the tree row has mixed icons (e.g. full trees + sprouts = unmastered boosts)
      const treeImgs = el.querySelectorAll(".progressChapterTreeBox img");
      const uniqueTreeSrcs = new Set(Array.from(treeImgs).map((img) => img.src)).size;

      let score = attempted;
      if (attempted < total) {
        score = 10000 - (total - attempted) * 10 + attempted;
      } else if (uniqueTreeSrcs > 1) {
        score = 5000 + attempted;
      }
      if (score > bestScore) {
        bestScore = score;
        bestEl = { btn: el.closest("button") || el, title };
      }
    }
    return bestEl;
  }

  function getChapterBoostButtonAndTopic(skippedTopics) {
    const buttons = document.querySelectorAll("button.progressBooster");
    for (const btn of buttons) {
      if (!isElementVisible(btn) || btn.disabled) continue;
      const card = btn.closest(".progress-chapter-content") || btn.parentElement?.parentElement;
      const rawTitle = (
        card?.querySelector(".progress-chapter-details")?.innerText ||
        card?.innerText ||
        ""
      )
        .replace(/\bBoost\b/gi, "")
        .trim();
      const topicKey = rawTitle || `idx_${Array.from(buttons).indexOf(btn)}`;
      if (skippedTopics && skippedTopics.has(topicKey)) continue;
      return { btn, topicKey };
    }
    return null;
  }

  function isBoosterCooldownModalVisible() {
    const modal = document.querySelector("div[class*='z-[10000]']");
    if (!modal || !isElementVisible(modal)) return false;
    const text = modal.innerText || "";
    return /booster will be back soon|great job growing so far/i.test(text);
  }

  async function navigateIntoNextBoost(boostState = { skippedTopics: new Set(), currentTopic: "" }) {
    // Advance through Boost modals/pages until quiz options appear (or no boosts remain).
    const start = Date.now();
    while (Date.now() - start < 30000) {
      if (autoSolveCancelled) return { ok: false, reason: "Cancelled" };

      if (findOptionElements().length > 0) {
        if (isBoostReviewMode()) {
          const advBtn =
            findNextQuestionButton() ||
            findButtonByPattern(/^(continue|finish|done)$/i) ||
            findSubmitQuizButton();
          if (advBtn) {
            advBtn.click();
            await sleep(700);
            continue;
          }
        }
        await sleep(350);
        return { ok: true };
      }

      // 0. 24-hour Booster cooldown popup: close it, mark topic skipped, and exit back to chapter
      if (isBoosterCooldownModalVisible()) {
        const topicName =
          boostState.currentTopic ||
          (document.querySelector(".v2-booster-container .booster-progressCard, .booster-container .booster-progressCard")?.innerText || "").trim();
        if (topicName) {
          boostState.skippedTopics.add(topicName);
        }
        const cooldownClose = document.querySelector(
          "div[class*='z-[10000]'] button[aria-label='Close']"
        );
        if (cooldownClose && isElementVisible(cooldownClose)) {
          cooldownClose.click();
          await sleep(600);
        }
        const boosterBack = document.querySelector(
          ".v2-booster-container .progressheader span, .booster-container .progressheader span, .v2-booster-backicon, .booster-backicon"
        );
        if (boosterBack && isElementVisible(boosterBack)) {
          robustClick(boosterBack);
          await sleep(900);
        }
        continue;
      }

      // 1. Flashcard overlay: "Boost to Mastery" (button.Booster-start-btn-mastery)
      const flashcardStartBtn = document.querySelector(
        ".enhanced-flashcard-overlay button.Booster-start-btn-mastery, .enhanced-flashcard-overlay button[class*='Booster-start-btn']"
      );
      if (flashcardStartBtn && isElementVisible(flashcardStartBtn)) {
        flashcardStartBtn.click();
        await sleep(900);
        continue;
      }

      // 2. "Hey Explorer!" popup close button (.popup-overlay button.close-btn)
      const explorerCloseBtn = document.querySelector(".popup-overlay button.close-btn");
      if (explorerCloseBtn && isElementVisible(explorerCloseBtn)) {
        explorerCloseBtn.click();
        await sleep(700);
        continue;
      }

      // 2.5. Any other z-[10000] / dialog modal Close button before clicking underlying page buttons
      const modalCloseBtn = document.querySelector(
        "div[class*='z-[10000]'] button[aria-label='Close'], [role='dialog'] button[aria-label='Close']"
      );
      if (modalCloseBtn && isElementVisible(modalCloseBtn)) {
        modalCloseBtn.click();
        await sleep(800);
        continue;
      }

      // 3. Booster main page (.v2-booster-container or .booster-container):
      //    ALWAYS prefer "Boost..." (v2-btn-rgt / btn-rgt) over "Review My Attempt" (v2-btn-lft / btn-lft).
      const boosterContainer = document.querySelector(".v2-booster-container, .booster-container");
      const boosterStartBtn = findButtonByPattern(
        /^boost(\s*to\s*(mastery|proficient|developing))?$/i
      );
      if (boosterStartBtn && boosterContainer?.contains(boosterStartBtn)) {
        boosterStartBtn.click();
        await sleep(900);
        continue;
      }

      const boosterRightBtn = document.querySelector(
        ".v2-booster-container button.v2-btn-rgt, .booster-container button.btn-rgt"
      );
      if (boosterRightBtn && isElementVisible(boosterRightBtn) && !/review/i.test(boosterRightBtn.innerText || "")) {
        boosterRightBtn.click();
        await sleep(900);
        continue;
      }

      if (boosterContainer) {
        const boosterBack = document.querySelector(
          ".v2-booster-container .progressheader span, .booster-container .progressheader span, .v2-booster-backicon, .booster-backicon"
        );
        if (boosterBack && isElementVisible(boosterBack)) {
          robustClick(boosterBack);
          await sleep(900);
          continue;
        }
      }

      // 4. Genie lamp modal: "Let's Go" (button.understood-btn)
      const letsGoBtn = document.querySelector("button.understood-btn");
      if (letsGoBtn && isElementVisible(letsGoBtn)) {
        letsGoBtn.click();
        await sleep(900);
        continue;
      }

      // 5. Post-quiz / reward popups ("Go to journey", "Continue", "Hold strong")
      const journeyBtn = findButtonByPattern(/^go\s*to\s*journey$/i);
      if (journeyBtn) {
        journeyBtn.click();
        await sleep(900);
        continue;
      }

      const continueBtn = findButtonByPattern(
        /^(continue|next|claim|collect|proceed|hold\s*strong|keep\s*going|got\s*it|okay|ok)$/i
      );
      if (continueBtn) {
        continueBtn.click();
        await sleep(900);
        continue;
      }

      // 6. Chapter page: click next non-skipped "Boost" button (button.progressBooster)
      const nextBoost = getChapterBoostButtonAndTopic(boostState.skippedTopics);
      if (nextBoost) {
        boostState.currentTopic = nextBoost.topicKey;
        nextBoost.btn.click();
        await sleep(900);
        continue;
      }

      // 7. If on chapter page with no available Boost buttons left, record chapter as done and go back to All Chapters
      if (document.querySelector(".progress-chapter-main-container")) {
        await sleep(500);
        if (!getChapterBoostButtonAndTopic(boostState.skippedTopics)) {
          const pageTitle = (
            boostState.currentChapter ||
            document.querySelector(".progresstitle")?.innerText ||
            ""
          ).trim();
          if (pageTitle) {
            boostState.skippedChapters.add(pageTitle);
          }
          const backArrow = findChapterBackArrow();
          if (backArrow) {
            const img = backArrow.querySelector?.("img[alt='Back']");
            (img || backArrow).click();
            await sleep(900);
            continue;
          }
          const reason =
            boostState.skippedTopics.size > 0
              ? "Remaining Boost topics are on 24h cooldown"
              : "No remaining Boost topics in this chapter";
          return { ok: false, reason };
        }
      }

      // 8. If on All Chapters (.chapterList), open a chapter with attempted topics to boost
      if (document.querySelector(".chapterList")) {
        const chapterTarget = findChapterForBoost(boostState.skippedChapters);
        if (chapterTarget) {
          boostState.currentChapter = chapterTarget.title;
          chapterTarget.btn.click();
          await sleep(900);
          continue;
        }
        return { ok: false, reason: "No chapters with boostable topics found" };
      }

      // 9. If on Home (or another page), click "Chapters" in the left sidebar
      const chaptersNavBtn = findSidebarChaptersButton();
      if (chaptersNavBtn) {
        chaptersNavBtn.click();
        await sleep(900);
        continue;
      }

      await sleep(300);
    }

    return { ok: false, reason: "Timed out waiting for next Boost quiz" };
  }

  async function runAutoBoostLoop() {
    if (autoBoostRunning || autoSolveRunning) return;
    autoBoostRunning = true;
    autoSolveCancelled = false;

    const ui = ensureFloatingWidget();
    ui.boostBtn.classList.add("stopping");
    ui.boostBtn.disabled = false;
    ui.boostBtn.textContent = "Stop Boost";
    ui.solveBtn.disabled = true;

    let totalBoosts = 0;
    const boostState = {
      skippedTopics: new Set(),
      skippedChapters: new Set(),
      currentTopic: "",
      currentChapter: ""
    };

    try {
      for (let b = 0; b < 30; b++) {
        if (autoSolveCancelled) {
          showInfoInWidget("Auto-Boost Stopped", `Completed ${totalBoosts} boost(s).`);
          break;
        }

        const nav = await navigateIntoNextBoost(boostState);
        if (!nav.ok) {
          showInfoInWidget(
            "Auto-Boost Complete",
            `Completed ${totalBoosts} boost(s). (${nav.reason})`
          );
          break;
        }

        const { submitted } = await solveCurrentQuizToSubmit(ui);
        if (autoSolveCancelled) {
          showInfoInWidget("Auto-Boost Stopped", `Completed ${totalBoosts} boost(s).`);
          break;
        }

        if (submitted) {
          totalBoosts++;
          await sleep(800);
        } else {
          showInfoInWidget(
            "Auto-Boost Stopped",
            `Completed ${totalBoosts} boost(s). (Could not submit boost quiz)`
          );
          break;
        }
      }
    } catch (err) {
      showErrorInWidget(err.message || "Auto-Boost stopped due to an error.");
    } finally {
      autoBoostRunning = false;
      autoSolveCancelled = false;
      ui.boostBtn.classList.remove("stopping");
      ui.boostBtn.disabled = false;
      ui.boostBtn.textContent = "Auto Boost";
      ui.solveBtn.disabled = false;
    }
  }

  async function runAutoSolveLoop() {
    if (autoSolveRunning) return;
    autoSolveRunning = true;
    autoSolveCancelled = false;

    const ui = ensureFloatingWidget();
    ui.solveBtn.classList.add("stopping");
    ui.solveBtn.disabled = false;
    ui.solveBtn.textContent = "Stop Auto-Solve";

    const MAX_QUESTIONS = 50;
    let solvedCount = 0;

    try {
      for (let i = 0; i < MAX_QUESTIONS; i++) {
        if (autoSolveCancelled) {
          showInfoInWidget("Auto-Solve Stopped", `Solved ${solvedCount} question(s).`);
          break;
        }

        // If Acadally paused the test because the window lost focus, wait until resumed
        if (isTestPaused()) {
          showInfoInWidget(
            "Test Paused",
            "Keep the Acadally window focused and click 'Click here to continue' to resume Auto-Solve."
          );
          while (isTestPaused() && !autoSolveCancelled) {
            await sleep(400);
          }
          if (autoSolveCancelled) {
            showInfoInWidget("Auto-Solve Stopped", `Solved ${solvedCount} question(s).`);
            break;
          }
          ui.card.classList.remove("open");
          await sleep(300);
        }

        // If we're already on the "Go to journey" proficiency popup, chain directly
        const existingJourneyBtn = findButtonByPattern(/^go\s*to\s*journey$/i);
        if (existingJourneyBtn) {
          const { autoChainQuests } = await chrome.storage.local.get(["autoChainQuests"]);
          if (autoChainQuests) {
            await chrome.storage.local.set({ autoChainActive: true });
            const chainResult = await tryContinueAndStartNextQuest();
            if (chainResult.ok && !autoSolveCancelled) {
              solvedCount = 0;
              continue;
            }
            showInfoInWidget(
              "All Quests Complete",
              `Solved ${solvedCount} question(s). (${chainResult.reason})`
            );
            break;
          }
          showInfoInWidget(
            "All Quests Complete",
            `Solved ${solvedCount} question(s) and no further quests were found.`
          );
          break;
        }

        // If we're not currently in a quiz (e.g. on Home, All Chapters, or Chapter page),
        // navigate via Chapters -> incomplete chapter -> Attempt Quest -> Start.
        if (findOptionElements().length === 0) {
          if (
            !document.querySelector(".chapterList") &&
            !document.querySelector(".progress-chapter-main-container")
          ) {
            const chaptersNavBtn = findSidebarChaptersButton();
            if (chaptersNavBtn) {
              chaptersNavBtn.click();
              await sleep(1000);
            }
          }

          if (
            document.querySelector(".chapterList") ||
            document.querySelector(".progress-chapter-main-container")
          ) {
            const { autoChainQuests } = await chrome.storage.local.get(["autoChainQuests"]);
            if (autoChainQuests) {
              await chrome.storage.local.set({ autoChainActive: true });
            }
            const chainResult = await tryContinueAndStartNextQuest();
            if (chainResult.ok && !autoSolveCancelled) {
              solvedCount = 0;
              continue;
            }
            showInfoInWidget(
              "All Quests Complete",
              `Solved ${solvedCount} question(s). (${chainResult.reason})`
            );
            break;
          }
        }

        ui.card.classList.remove("open");
        clearPreviousHighlights();
        await waitFrame(60);

        const prevSig = getQuizSignature();
        let response = null;
        let lastErrMsg = "";

        // Attempt solve, with 5s retry (and 12s extra retry on rate-limit/timeout)
        for (let attempt = 1; attempt <= 3; attempt++) {
          if (autoSolveCancelled) break;
          try {
            const res = await chrome.runtime.sendMessage({
              action: "solveQuiz",
              forceAutoClick: true
            });
            if (!res || !res.success) {
              throw new Error(res?.error || "Failed to solve question.");
            }
            response = res;
            break;
          } catch (err) {
            lastErrMsg = err?.message || String(err);
            const isRateLimit = /429|quota|rate|resource_exhausted|overloaded|503|timed out/i.test(lastErrMsg);
            if (attempt === 1 && !autoSolveCancelled) {
              showErrorInWidget(`${lastErrMsg}\n\nTrying again in 5 seconds...`);
              await sleepCancellable(5000);
              if (autoSolveCancelled) break;
              ui.card.classList.remove("open");
              await waitFrame(40);
            } else if (attempt === 2 && isRateLimit && !autoSolveCancelled) {
              showErrorInWidget(`${lastErrMsg}\n\nRate limited — trying again in 12 seconds...`);
              await sleepCancellable(12000);
              if (autoSolveCancelled) break;
              ui.card.classList.remove("open");
              await waitFrame(40);
            } else {
              throw new Error(lastErrMsg);
            }
          }
        }

        if (autoSolveCancelled || !response) {
          showInfoInWidget("Auto-Solve Stopped", `Solved ${solvedCount} question(s).`);
          break;
        }

        solvedCount++;
        if (autoSolveCancelled) {
          showInfoInWidget("Auto-Solve Stopped", `Solved ${solvedCount} question(s).`);
          break;
        }

        // Wait briefly so Acadally registers the clicked answer
        await sleep(550);

        const nextBtn = findNextQuestionButton();
        if (!nextBtn) {
          const submitted = await tryAutoSubmitQuiz();
          if (submitted) {
            const { autoChainQuests } = await chrome.storage.local.get(["autoChainQuests"]);
            if (autoChainQuests && !autoSolveCancelled) {
              await chrome.storage.local.set({ autoChainActive: true });
              const chainResult = await tryContinueAndStartNextQuest();
              if (chainResult.ok && !autoSolveCancelled) {
                // Reset question counter for the newly opened quest and keep solving
                solvedCount = 0;
                continue;
              }
              await chrome.storage.local.set({ autoChainActive: false });
              showInfoInWidget(
                "All Quests Complete",
                `Solved ${solvedCount} question(s). (${chainResult.reason})`
              );
            } else {
              showInfoInWidget(
                "Quiz Submitted",
                `Solved ${solvedCount} question(s) and submitted the quiz.`
              );
            }
          } else {
            showResultInWidget(response.data);
            showInfoInWidget(
              "Auto-Solve Complete",
              `Finished on the last question (${solvedCount} solved).`
            );
          }
          break;
        }

        clearPreviousHighlights();
        nextBtn.click();

        // Wait for the next question to render before capturing the next screenshot
        await waitForQuestionChange(prevSig, 3500);
        await sleep(300);
      }
    } catch (err) {
      showErrorInWidget(err.message || "Auto-solve stopped due to an error.");
    } finally {
      autoSolveRunning = false;
      autoSolveCancelled = false;
      ui.solveBtn.classList.remove("stopping");
      ui.solveBtn.disabled = false;
      ui.solveBtn.textContent = "Solve Question";
    }
  }

  function showResultInWidget(data) {
    const ui = ensureFloatingWidget();
    ui.pill.classList.remove("error", "info");
    ui.pill.textContent = data.answerLetter ? `Option ${data.answerLetter}` : "Answer";
    ui.optText.textContent = data.answerText || "";
    ui.explanation.textContent = data.explanation || "";
    ui.card.classList.add("open");
  }

  function showInfoInWidget(title, message) {
    if (/complete|stopped|paused/i.test(title)) {
      logEvent("info", title, message);
    }
    const ui = ensureFloatingWidget();
    ui.pill.classList.remove("error");
    ui.pill.classList.add("info");
    ui.pill.textContent = title;
    ui.optText.textContent = "";
    ui.explanation.textContent = message;
    ui.card.classList.add("open");
  }

  function showErrorInWidget(message) {
    logEvent("error", "Widget error shown", message);
    const ui = ensureFloatingWidget();
    ui.pill.classList.remove("info");
    ui.pill.classList.add("error");
    ui.pill.textContent = "Error";
    ui.optText.textContent = "";
    ui.explanation.textContent = message;
    ui.card.classList.add("open");
  }

  function setupNavigationCleanup() {
    // Clear stale highlights immediately when clicking Next/Previous/question-number buttons
    document.addEventListener(
      "click",
      (e) => {
        const host = document.getElementById(WIDGET_HOST_ID);
        if (host && host.contains(e.target)) return;

        const btn = e.target?.closest?.("button, [role='button']");
        if (!btn) return;
        const label = (btn.innerText || "").trim();
        if (
          /^(next\s*question|previous\s*question|next|prev|previous|\d{1,2})$/i.test(label)
        ) {
          clearPreviousHighlights();
          if (uiRefs) uiRefs.card.classList.remove("open");
        }
      },
      true
    );

    // Also watch for React SPA DOM updates changing the question/options text
    let checkTimer = null;
    const observer = new MutationObserver((mutations) => {
      if (!highlightedSignature) return;
      const relevant = mutations.some((m) => {
        const target = m.target;
        if (target?.id === WIDGET_HOST_ID) return false;
        if (target?.classList?.contains(BADGE_CLASS)) return false;
        return true;
      });
      if (!relevant) return;

      clearTimeout(checkTimer);
      checkTimer = setTimeout(() => {
        if (!highlightedSignature) return;
        const currentSig = getQuizSignature();
        if (currentSig && currentSig !== highlightedSignature) {
          clearPreviousHighlights();
          if (uiRefs && !autoSolveRunning) {
            uiRefs.card.classList.remove("open");
          }
        }
      }, 120);
    });

    const startObserving = () => {
      if (document.body) {
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true
        });
      }
    };

    if (document.body) {
      startObserving();
    } else {
      document.addEventListener("DOMContentLoaded", startObserving);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      ensureFloatingWidget();
      setupNavigationCleanup();
      checkAutoChainResume();
    });
  } else {
    ensureFloatingWidget();
    setupNavigationCleanup();
    checkAutoChainResume();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.action === "extractQuizDom") {
      sendResponse(extractQuizDom());
      return false;
    }

    if (message.action === "highlightAnswer") {
      const matched = highlightAnswer(
        message.answerLetter,
        message.answerText,
        Boolean(message.autoClick)
      );
      sendResponse({ highlighted: matched });
      return false;
    }

    if (message.action === "startAutoSolve") {
      runAutoSolveLoop();
      sendResponse({ ok: true });
      return false;
    }

    if (message.action === "showSolverLoading") {
      const ui = ensureFloatingWidget();
      ui.card.classList.remove("open");
      clearPreviousHighlights();
      ui.solveBtn.disabled = true;
      ui.solveBtn.textContent = "Solving...";
      sendResponse({ ok: true });
      return false;
    }

    if (message.action === "showSolverResult") {
      const ui = ensureFloatingWidget();
      ui.solveBtn.disabled = false;
      ui.solveBtn.textContent = "Solve Question";
      showResultInWidget(message.data || {});
      sendResponse({ ok: true });
      return false;
    }

    if (message.action === "showSolverError") {
      const ui = ensureFloatingWidget();
      ui.solveBtn.disabled = false;
      ui.solveBtn.textContent = "Solve Question";
      showErrorInWidget(message.error || "Unknown error");
      sendResponse({ ok: true });
      return false;
    }
  });

  function findNextQuestionButton() {
    const buttons = document.querySelectorAll("button, [role='button']");
    for (const btn of buttons) {
      if (!isElementVisible(btn)) continue;
      if (btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
      const text = (btn.innerText || "").trim();
      if (/^next\s*question$/i.test(text) || /^next$/i.test(text)) {
        return btn;
      }
    }
    return null;
  }

  function findSubmitQuizButton() {
    const buttons = document.querySelectorAll("button, [role='button']");
    for (const btn of buttons) {
      if (!isElementVisible(btn)) continue;
      if (btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
      const text = (btn.innerText || "").trim();
      if (/^(submit(\s*(quiz|test|quest))?|finish(\s*(quiz|test|quest))?|end\s*test)$/i.test(text)) {
        return btn;
      }
    }
    return null;
  }

  function findConfirmSubmitButton(excludeBtn) {
    const dialogs = document.querySelectorAll(
      "[role='dialog'], [aria-modal='true'], .modal, [class*='modal' i], [class*='dialog' i], [class*='popup' i]"
    );
    const scopes = dialogs.length > 0 ? Array.from(dialogs) : [document];

    for (const scope of scopes) {
      const buttons = scope.querySelectorAll("button, [role='button']");
      for (const btn of buttons) {
        if (btn === excludeBtn) continue;
        if (!isElementVisible(btn)) continue;
        if (btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
        const text = (btn.innerText || "").trim();
        if (/^(yes,?\s*)?(submit|confirm|finish|yes)(\s*(quiz|test|quest))?$/i.test(text)) {
          return btn;
        }
      }
    }
    return null;
  }

  async function tryAutoSubmitQuiz() {
    const submitBtn = findSubmitQuizButton();
    if (!submitBtn) {
      // Booster quizzes transition straight to "Go to Journey" or the Booster main page
      return Boolean(
        findButtonByPattern(/^go\s*to\s*journey$/i) ||
          document.querySelector(".v2-booster-container .btn-container, .booster-container .btn-container")
      );
    }

    clearPreviousHighlights();
    submitBtn.click();

    // Poll briefly for the confirmation popup and click its confirm/submit button immediately
    const start = Date.now();
    while (Date.now() - start < 2500) {
      if (autoSolveCancelled) return true;
      const confirmBtn = findConfirmSubmitButton(submitBtn);
      if (confirmBtn) {
        confirmBtn.click();
        return true;
      }
      await sleep(100);
    }
    return true;
  }

  function robustClick(el) {
    if (!el) return;
    try {
      el.scrollIntoView({ behavior: "instant", block: "center" });
    } catch {
      // Ignore scroll errors
    }
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.click();
  }

  function findButtonByPattern(regex) {
    const host = document.getElementById(WIDGET_HOST_ID);

    // Pass 1: standard button / link / role="button" elements
    const buttons = document.querySelectorAll("button, a, [role='button']");
    for (const btn of buttons) {
      if (!isElementVisible(btn)) continue;
      if (btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
      if (host && host.contains(btn)) continue;
      const text = (btn.innerText || btn.textContent || "").trim();
      if (regex.test(text)) {
        return btn;
      }
    }

    // Pass 2: clickable div/span/p elements (Acadally uses styled divs/spans for some buttons)
    const fallbacks = document.querySelectorAll("div, span, p");
    let bestFallback = null;
    let smallestArea = Infinity;
    for (const el of fallbacks) {
      if (!isElementVisible(el)) continue;
      if (host && host.contains(el)) continue;
      if (el.children.length > 3) continue;
      const text = (el.innerText || el.textContent || "").trim();
      if (!text || text.length > 60 || !regex.test(text)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 24 || rect.height < 12 || rect.height > 120) continue;
      const area = rect.width * rect.height;
      if (area < smallestArea) {
        smallestArea = area;
        // Walk up one level if the immediate parent has cursor: pointer
        const parent = el.parentElement;
        if (parent && window.getComputedStyle(parent).cursor === "pointer") {
          bestFallback = parent;
        } else {
          bestFallback = el;
        }
      }
    }

    return bestFallback;
  }

  async function waitForButton(regex, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (autoSolveCancelled) return null;
      const btn = findButtonByPattern(regex);
      if (btn) return btn;
      await sleep(250);
    }
    return null;
  }

  async function waitForQuizOptions(timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (autoSolveCancelled) return false;
      if (findOptionElements().length > 0) return true;
      await sleep(250);
    }
    return false;
  }

  function findChapterBackArrow() {
    const selectors = [
      ".profile-back-arrow span",
      ".profile-back-arrow img[alt='Back']",
      ".profile-back-arrow"
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && isElementVisible(el)) return el;
    }
    return null;
  }

  function findNextIncompleteChapterCard() {
    // Look for chapter cards on the All Chapters page showing "X / Y Topics Attempted" where X < Y.
    // Pick the chapter closest to completion (fewest remaining topics, preferring partially started).
    const host = document.getElementById(WIDGET_HOST_ID);
    const chapterCards = document.querySelectorAll(".chapterList button, div.progressCard");
    const candidates =
      chapterCards.length > 0
        ? chapterCards
        : document.querySelectorAll("button, div, section, article, a");

    let bestEl = null;
    let bestRemaining = Infinity;
    let bestAttempted = -1;

    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      if (host && host.contains(el)) continue;

      const text = (el.innerText || "").trim();
      if (!text || text.length > 400) continue;

      const match = text.match(/(\d+)\s*\/\s*(\d+)\s*Topics\s*Attempted/i);
      if (!match) continue;

      const attempted = parseInt(match[1], 10);
      const total = parseInt(match[2], 10);
      if (isNaN(attempted) || isNaN(total) || attempted >= total) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 200 || rect.height < 40) continue;

      const remaining = total - attempted;
      if (
        remaining < bestRemaining ||
        (remaining === bestRemaining && attempted > bestAttempted)
      ) {
        bestRemaining = remaining;
        bestAttempted = attempted;
        bestEl = el.closest("button") || el;
      }
    }

    return bestEl;
  }

  async function waitForChapterPageOrQuest(timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (autoSolveCancelled) return null;
      const questBtn = findButtonByPattern(
        /^(attempt(\s*(quest|quiz|now))?|resume|play)$/i
      );
      if (questBtn) return { type: "quest", el: questBtn };
      const backArrow = findChapterBackArrow();
      if (backArrow && document.querySelector(".progress-chapter-main-container")) {
        // Give quest cards a moment to render if container just appeared
        await sleep(500);
        const retryQuest = findButtonByPattern(
          /^(attempt(\s*(quest|quiz|now))?|resume|play)$/i
        );
        if (retryQuest) return { type: "quest", el: retryQuest };
        return { type: "chapterDone", el: backArrow };
      }
      await sleep(250);
    }
    return null;
  }

  async function clickQuestAndStart(questBtn) {
    robustClick(questBtn);

    // Click "Start" when the start-quest prompt appears
    const startBtn = await waitForButton(/^start(\s*(quest|quiz|test))?$/i, 5000);
    if (startBtn && !autoSolveCancelled) {
      robustClick(startBtn);
    }

    const loaded = await waitForQuizOptions(10000);
    if (loaded) {
      await sleep(400);
    }
    return loaded;
  }

  async function tryContinueAndStartNextQuest() {
    // 1. Dismiss proficiency / coins reward popups ("Go to journey" and/or "Continue")
    //    until the chapter page or an "Attempt Quest" button appears.
    const popupWaitStart = Date.now();
    let state = null;
    let sawChapterOrQuest = false;

    while (Date.now() - popupWaitStart < 18000) {
      if (autoSolveCancelled) return { ok: false, reason: "Cancelled" };

      const journeyBtn = findButtonByPattern(/^go\s*to\s*journey$/i);
      if (journeyBtn) {
        journeyBtn.click();
        await sleep(900);
        continue;
      }

      const continueBtn = findButtonByPattern(
        /^(continue|next|claim|collect|proceed|hold\s*strong|keep\s*going|got\s*it|okay|ok)$/i
      );
      if (continueBtn) {
        continueBtn.click();
        await sleep(900);
        continue;
      }

      // Dismiss any z-[10000] leaderboard/reward modal via its Close button
      const modalCloseBtn = document.querySelector(
        "div[class*='z-[10000]'] button[aria-label='Close'], [role='dialog'] button[aria-label='Close']"
      );
      if (modalCloseBtn && isElementVisible(modalCloseBtn)) {
        modalCloseBtn.click();
        await sleep(900);
        continue;
      }

      const questBtn = findButtonByPattern(
        /^(attempt(\s*(quest|quiz|now))?|resume|play)$/i
      );
      if (questBtn) {
        state = { type: "quest", el: questBtn };
        sawChapterOrQuest = true;
        break;
      }

      const backArrow = findChapterBackArrow();
      if (backArrow && document.querySelector(".progress-chapter-main-container")) {
        await sleep(500);
        const retryQuest = findButtonByPattern(
          /^(attempt(\s*(quest|quiz|now))?|resume|play)$/i
        );
        state = retryQuest
          ? { type: "quest", el: retryQuest }
          : { type: "chapterDone", el: backArrow };
        sawChapterOrQuest = true;
        break;
      }

      // If currently on All Chapters (.chapterList), click the next incomplete chapter
      if (document.querySelector(".chapterList")) {
        const chapterCard = findNextIncompleteChapterCard();
        if (!chapterCard) {
          return { ok: false, reason: "No incomplete chapters remaining" };
        }
        chapterCard.click();
        await sleep(900);
        continue;
      }

      await sleep(300);
    }

    if (!sawChapterOrQuest || !state) {
      return { ok: false, reason: "Chapter page / Attempt Quest not found" };
    }
    if (autoSolveCancelled) return { ok: false, reason: "Cancelled" };

    if (state.type === "quest") {
      const ok = await clickQuestAndStart(state.el);
      return { ok, reason: ok ? "" : "Quiz options did not load after Start" };
    }

    // 3. All quests in this chapter are done -> click the back arrow to All Chapters
    for (let retry = 0; retry < 3; retry++) {
      const backBtn = findChapterBackArrow();
      if (!backBtn) break;
      const img = backBtn.querySelector?.("img[alt='Back']");
      (img || backBtn).click();
      await sleep(1000);
      if (document.querySelector(".chapterList") || findNextIncompleteChapterCard()) {
        break;
      }
    }

    // 4. Wait for All Chapters page and click the chapter closest to completion
    const start = Date.now();
    let nextChapter = null;
    while (Date.now() - start < 8000) {
      if (autoSolveCancelled) return { ok: false, reason: "Cancelled" };
      nextChapter = findNextIncompleteChapterCard();
      if (nextChapter) break;
      await sleep(250);
    }

    if (!nextChapter) return { ok: false, reason: "No incomplete chapters remaining" };
    if (autoSolveCancelled) return { ok: false, reason: "Cancelled" };
    nextChapter.click();
    await sleep(900);

    // 5. On the new chapter page, click "Attempt Quest" -> "Start"
    const nextState = await waitForChapterPageOrQuest(8000);
    if (!nextState || nextState.type !== "quest") {
      return { ok: false, reason: "No Attempt Quest found in next chapter" };
    }
    if (autoSolveCancelled) return { ok: false, reason: "Cancelled" };

    const ok = await clickQuestAndStart(nextState.el);
    return { ok, reason: ok ? "" : "Quiz options did not load in next chapter" };
  }

  async function checkAutoChainResume() {
    try {
      const { autoChainActive, autoChainQuests, autoSolve } = await chrome.storage.local.get([
        "autoChainActive",
        "autoChainQuests",
        "autoSolve"
      ]);
      if (!autoChainActive || !autoChainQuests || !autoSolve) return;

      await sleep(800);
      if (findOptionElements().length > 0) {
        runAutoSolveLoop();
        return;
      }

      // If we landed on the summary or chapter page after a full page reload, continue chaining
      const chainResult = await tryContinueAndStartNextQuest();
      if (chainResult.ok) {
        runAutoSolveLoop();
      } else {
        await chrome.storage.local.set({ autoChainActive: false });
      }
    } catch {
      // Ignore storage errors on restricted pages
    }
  }

  async function sleepCancellable(ms) {
    const step = 200;
    let elapsed = 0;
    while (elapsed < ms && !autoSolveCancelled) {
      await sleep(Math.min(step, ms - elapsed));
      elapsed += step;
    }
  }

  function getQuizSignature() {
    const dom = extractQuizDom();
    return `${dom.questionText}||${dom.options.join("|")}`;
  }

  async function waitForQuestionChange(prevSig, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (autoSolveCancelled) return;
      const current = getQuizSignature();
      if (current && current !== prevSig) {
        return;
      }
      await sleep(150);
    }
  }

  function findOptionElements() {
    const letters = ["A", "B", "C", "D"];
    const found = new Map();

    const candidates = document.querySelectorAll("div, span, button, label, p");
    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      const text = (el.textContent || "").trim();
      if (!letters.includes(text)) continue;

      if (el.children.length > 1) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 60 || rect.height > 60 || rect.width === 0) continue;

      const row = findOptionRowContainer(el);
      if (!row || found.has(text)) continue;

      const rowText = extractOptionText(row, text);
      found.set(text, { letter: text, text: rowText, element: row });
    }

    return letters.filter((l) => found.has(l)).map((l) => found.get(l));
  }

  function findOptionRowContainer(badgeEl) {
    let current = badgeEl.parentElement;
    for (let depth = 0; depth < 5 && current && current !== document.body; depth++) {
      const rect = current.getBoundingClientRect();
      if (rect.width >= 240 && rect.height >= 32 && rect.height <= 220) {
        const text = (current.innerText || "").trim();
        const hasMultiple = /\bA\b[\s\S]*\bB\b/.test(text) && text.length > 150;
        if (!hasMultiple) {
          return current;
        }
      }
      current = current.parentElement;
    }
    return badgeEl.parentElement;
  }

  function extractOptionText(rowEl, letter) {
    const raw = (rowEl.innerText || "").trim();
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length > 1 && lines[0] === letter) {
      return lines.slice(1).join(" ");
    }
    return raw.replace(new RegExp(`^${letter}\\s*`), "").trim();
  }

  function findQuestionContainer(optionEntries) {
    const firstOptionTop =
      optionEntries.length > 0
        ? Math.min(...optionEntries.map((o) => o.element.getBoundingClientRect().top))
        : Infinity;

    let bestEl = null;
    let bestArea = 0;

    const possibleContainers = document.querySelectorAll("div, section, article");
    for (const el of possibleContainers) {
      if (!isElementVisible(el)) continue;
      if (el.id === WIDGET_HOST_ID) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 300 || rect.height < 60 || rect.height > 700) continue;
      if (optionEntries.length > 0 && rect.bottom > firstOptionTop + 30) continue;
      if (optionEntries.length > 0 && optionEntries.some((o) => el.contains(o.element))) {
        continue;
      }

      const style = window.getComputedStyle(el);
      const hasBorder =
        parseFloat(style.borderTopWidth) > 0 &&
        style.borderTopColor !== "rgba(0, 0, 0, 0)" &&
        style.borderTopColor !== "transparent";

      if (!hasBorder) continue;

      const text = (el.innerText || "").trim();
      const hasImgs = el.querySelectorAll("img").length > 0;
      if (!text && !hasImgs) continue;
      if (text.length > 3500) continue;

      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        bestEl = el;
      }
    }

    return bestEl;
  }

  function extractQuizDom() {
    const optionEntries = findOptionElements();
    const options = optionEntries.map((o) => `${o.letter}: ${o.text}`);
    const questionEl = findQuestionContainer(optionEntries);
    const firstOptionTop =
      optionEntries.length > 0
        ? Math.min(...optionEntries.map((o) => o.element.getBoundingClientRect().top))
        : window.innerHeight;

    const questionText = questionEl ? (questionEl.innerText || "").trim() : "";
    const images = [];
    const seenSrc = new Set();

    const addImage = (src, alt, contextLabel) => {
      if (!src || seenSrc.has(src)) return;
      seenSrc.add(src);
      images.push({ src, alt: (alt || "").trim(), context: contextLabel });
    };

    const collectImagesFrom = (root, contextLabel) => {
      if (!root) return;
      root.querySelectorAll("img").forEach((img) => {
        if (!isElementVisible(img)) return;
        const rect = img.getBoundingClientRect();
        if (rect.width < 24 || rect.height < 24) return;
        const src = img.currentSrc || img.src;
        // If the image is an SVG, rasterize it to PNG so Gemini Vision can read it
        if (/\.svg(\?|$)/i.test(src) || src.startsWith("data:image/svg+xml")) {
          const pngDataUrl = imgToPngDataUrl(img);
          if (pngDataUrl) {
            addImage(pngDataUrl, img.alt, contextLabel);
            return;
          }
        }
        addImage(src, img.alt, contextLabel);
      });

      // Also capture inline SVG diagrams as PNG data URLs
      root.querySelectorAll("svg").forEach((svg) => {
        if (!isElementVisible(svg)) return;
        const rect = svg.getBoundingClientRect();
        if (rect.width < 48 || rect.height < 48) return;
        const pngDataUrl = svgToPngDataUrl(svg, rect.width, rect.height);
        if (pngDataUrl) {
          addImage(pngDataUrl, svg.getAttribute("aria-label") || "diagram", contextLabel);
        }
      });
    };

    if (questionEl) {
      collectImagesFrom(questionEl, "question");
    } else {
      // Fallback: collect any visible diagram/image above the options (below header)
      document.querySelectorAll("img").forEach((img) => {
        if (!isElementVisible(img)) return;
        const rect = img.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 40) return;
        if (rect.top < 80 || rect.bottom > firstOptionTop + 20) return;
        addImage(img.currentSrc || img.src, img.alt, "question");
      });
    }

    optionEntries.forEach((o) => collectImagesFrom(o.element, `option_${o.letter}`));

    return {
      questionText,
      options,
      images: images.slice(0, 8)
    };
  }

  function imgToPngDataUrl(imgEl) {
    try {
      if (!imgEl.complete || imgEl.naturalWidth === 0) return null;
      const canvas = document.createElement("canvas");
      const scale = 2;
      canvas.width = Math.min(1024, Math.round((imgEl.naturalWidth || imgEl.width) * scale));
      canvas.height = Math.min(1024, Math.round((imgEl.naturalHeight || imgEl.height) * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  function svgToPngDataUrl(svgEl, width, height) {
    try {
      const serializer = new XMLSerializer();
      const svgStr = serializer.serializeToString(svgEl);
      const encoded = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgStr);
      // Synchronous canvas draw is only possible if already decoded; skip if async needed
      const canvas = document.createElement("canvas");
      const scale = 2;
      canvas.width = Math.min(1024, Math.round(width * scale));
      canvas.height = Math.min(1024, Math.round(height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      const img = new Image();
      img.src = encoded;
      if (img.complete && img.naturalWidth > 0) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/png");
      }
      return null;
    } catch {
      return null;
    }
  }

  function highlightAnswer(answerLetter, answerText, autoClick) {
    clearPreviousHighlights();

    const optionEntries = findOptionElements();
    if (optionEntries.length === 0) {
      return false;
    }

    const normalizedLetter = (answerLetter || "").trim().toUpperCase();
    let target = optionEntries.find((o) => o.letter === normalizedLetter);

    if (!target && answerText) {
      const needle = answerText.trim().toLowerCase();
      target = optionEntries.find((o) => o.text.toLowerCase() === needle);
    }

    if (!target) {
      return false;
    }

    const el = target.element;
    el.setAttribute(HIGHLIGHT_ATTR, "true");
    el.dataset.prevOutline = el.style.outline || "";
    el.dataset.prevBackground = el.style.backgroundColor || "";
    el.dataset.prevPosition = el.style.position || "";

    el.style.outline = "3px solid #16a34a";
    el.style.backgroundColor = "rgba(22, 163, 74, 0.10)";
    if (window.getComputedStyle(el).position === "static") {
      el.style.position = "relative";
    }

    const badge = document.createElement("span");
    badge.className = BADGE_CLASS;
    badge.textContent = `Suggested: ${target.letter}`;
    Object.assign(badge.style, {
      position: "absolute",
      top: "6px",
      right: "10px",
      backgroundColor: "#16a34a",
      color: "#ffffff",
      fontSize: "11px",
      fontWeight: "600",
      padding: "2px 8px",
      borderRadius: "999px",
      zIndex: "9999",
      pointerEvents: "none"
    });
    el.appendChild(badge);

    highlightedSignature = getQuizSignature();
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });

    if (autoClick) {
      el.click();
    }

    return true;
  }

  function clearPreviousHighlights() {
    highlightedSignature = "";
    document.querySelectorAll(`[${HIGHLIGHT_ATTR}="true"]`).forEach((el) => {
      el.style.outline = el.dataset.prevOutline || "";
      el.style.backgroundColor = el.dataset.prevBackground || "";
      el.style.position = el.dataset.prevPosition || "";
      el.removeAttribute(HIGHLIGHT_ATTR);
    });
    document.querySelectorAll(`.${BADGE_CLASS}`).forEach((b) => b.remove());
  }

  function isElementVisible(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function isTestPaused() {
    const text = document.body?.innerText || "";
    return /test paused/i.test(text) && /questions are hidden while you are away/i.test(text);
  }

  function isBoostReviewMode() {
    const solEl = document.querySelector("span.boosterQuestionSolution");
    if (solEl && isElementVisible(solEl)) return true;
    const text = document.body?.innerText || "";
    return /\bSolution\b/.test(text) && (/\bCorrect Answer\b/i.test(text) || /\bYour Answer\b/i.test(text));
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function waitFrame(extraMs = 0) {
    return new Promise((resolve) =>
      requestAnimationFrame(() => setTimeout(resolve, extraMs))
    );
  }
}

(() => {
  const JOB_DETAILS_SELECTOR = [
    "#job-details",
    '[componentkey^="JobDetails_AboutTheJob_"]',
    '[data-sdui-component*="aboutTheJob"]'
  ].join(", ");
  const TOP_BUTTONS_SELECTOR = ".job-details-jobs-unified-top-card__top-buttons";
  const SHARE_SELECTOR = ".social-share";
  const MORE_OPTIONS_SELECTOR = 'button[aria-label*="More options"]';
  const JOB_ACTIONS_SELECTOR = [
    'a[aria-label*="Apply"]',
    'button[aria-label*="Apply"]',
    'a[href*="/safety/go/"][href*="isSdui=true"]',
    'button[aria-label*="Save"]',
    'button[aria-label*="Saved"]',
    'button[aria-label*="Unsave"]'
  ].join(", ");
  const BUTTON_CLASS = "ljtc-copy-button";
  const DESCRIPTION_BUTTON_CLASS = "ljtc-copy-button--description";
  const CHATGPT_BUTTON_CLASS = "ljtc-copy-button--chatgpt";
  const SHEETS_BUTTON_CLASS = "ljtc-copy-button--sheets";
  const DESCRIPTION_ACTION_ID = "ljtc-copy-about";
  const CHATGPT_ACTION_ID = "ljtc-send-chatgpt";
  const SHEETS_ACTION_ID = "ljtc-send-sheets";
  const HIDE_ALL_ACTION_ID = "ljtc-hide-all";
  const DISMISS_ACTION_ID = "ljtc-dismiss-job";
  const STYLE_ID = "ljtc-inline-styles";
  const HIDE_APPLIED_JOBS_KEY = "hideAppliedJobs";
  const AUTO_DISMISS_APPLIED_MODAL_KEY = "autoDismissAppliedModal";
  const SETTINGS_UPDATED_MESSAGE = "LJTC_SETTINGS_UPDATED";
  const SEND_TO_CHATGPT_MESSAGE = "LJTC_SEND_TO_CHATGPT";
  const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let hideAllPending = false;

  let enhanceTimer = null;
  let retryTimer = null;
  let retryDeadline = 0;
  let lastUrl = location.href;
  let autoDismissAppliedModal = false;
  let hideAppliedJobs = true;
  let settingsLoaded = false;
  let viewportUpdateFrame = null;
  let compactJobPane = null;
  let compactJobBlocks = new Set();
  let pinnedJobToolbar = null;

  function isJobsPage() {
    return location.hostname === "www.linkedin.com" && /^\/jobs(?:\/|$)/.test(location.pathname);
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) {
      return;
    }

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .ljtc-applied-hidden { display: none !important; }
      .ljtc-copy-button {
        --ljtc-from: #23466d;
        --ljtc-to: #193653;
        --ljtc-accent: 119, 188, 255;
        align-items: center;
        background: linear-gradient(135deg, var(--ljtc-from), var(--ljtc-to));
        border: 1px solid rgba(var(--ljtc-accent), .32);
        border-radius: 12px;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, .09), 0 2px 5px rgba(0, 0, 0, .12);
        color: #f3f8ff;
        cursor: pointer;
        display: inline-flex;
        font-family: inherit;
        font-size: 13px;
        font-weight: 600;
        gap: 7px;
        justify-content: center;
        line-height: 20px;
        min-height: 36px;
        padding: 7px 12px;
        position: relative;
        overflow: hidden;
        transition: transform 160ms ease, box-shadow 180ms ease, border-color 180ms ease, filter 180ms ease;
        white-space: nowrap;
        -webkit-tap-highlight-color: transparent;
      }

      .ljtc-copy-button::before {
        content: "";
        background: currentColor;
        display: block;
        flex: 0 0 16px;
        width: 16px;
        height: 16px;
        mask: var(--ljtc-icon) center / contain no-repeat;
        -webkit-mask: var(--ljtc-icon) center / contain no-repeat;
        opacity: .92;
      }

      .ljtc-copy-button--description {
        --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Crect%20x%3D%228%22%20y%3D%228%22%20width%3D%2212%22%20height%3D%2213%22%20rx%3D%222%22%2F%3E%3Cpath%20d%3D%22M16%208V5a2%202%200%200%200-2-2H5a2%202%200%200%200-2%202v9a2%202%200%200%200%202%202h3%22%2F%3E%3C%2Fsvg%3E");
      }

      .ljtc-copy-button--chatgpt {
        --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22m12%203%202.2%206.8L21%2012l-6.8%202.2L12%2021l-2.2-6.8L3%2012l6.8-2.2L12%203Z%22%2F%3E%3Cpath%20d%3D%22m20%203%20.5%201.5L22%205l-1.5.5L20%207l-.5-1.5L18%205l1.5-.5L20%203Z%22%2F%3E%3C%2Fsvg%3E");
      }

      .ljtc-copy-button--sheets {
        --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Crect%20x%3D%224%22%20y%3D%223%22%20width%3D%2216%22%20height%3D%2218%22%20rx%3D%222%22%2F%3E%3Cpath%20d%3D%22M4%209h16M4%2015h16M10%209v12%22%2F%3E%3C%2Fsvg%3E");
      }

      .ljtc-copy-button--success:not(:disabled)::before {
        --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22m5%2012%204%204L19%206%22%2F%3E%3C%2Fsvg%3E");
      }

      .ljtc-copy-button--description {
        min-width: 144px;
      }

      .ljtc-copy-button--chatgpt {
        --ljtc-from: #6540a4;
        --ljtc-to: #4c2f83;
        --ljtc-accent: 198, 169, 255;
        color: #f7f1ff;
        min-width: 158px;
      }

      .ljtc-copy-button--sheets {
        --ljtc-from: #087b5c;
        --ljtc-to: #07634d;
        --ljtc-accent: 108, 232, 179;
        color: #edfff6;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, .12), 0 3px 12px rgba(8, 123, 92, .2);
      }

      .ljtc-copy-button:hover:not(:disabled) {
        border-color: rgba(var(--ljtc-accent), .65);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, .12), 0 4px 15px rgba(var(--ljtc-accent), .18);
        filter: brightness(1.12);
        transform: translateY(-1px);
      }

      .ljtc-copy-button:focus-visible {
        outline: 2px solid rgb(var(--ljtc-accent));
        outline-offset: 3px;
      }

      .ljtc-copy-button:active:not(:disabled) {
        transform: translateY(0) scale(.97);
        box-shadow: inset 0 2px 5px rgba(0, 0, 0, .18);
      }

      .ljtc-copy-button:disabled {
        cursor: progress;
        filter: saturate(.8);
        opacity: .8;
      }

      .ljtc-copy-button:disabled::before {
        background: transparent;
        border: 1.5px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        box-sizing: border-box;
        mask: none;
        -webkit-mask: none;
        animation: ljtc-button-spin 750ms linear infinite;
      }

      .ljtc-copy-button--success {
        border-color: rgba(var(--ljtc-accent), .75);
        animation: ljtc-button-acknowledge 500ms ease-out;
      }

      @keyframes ljtc-button-spin {
        to { transform: rotate(360deg); }
      }

      @keyframes ljtc-button-acknowledge {
        0% { box-shadow: 0 0 0 0 rgba(var(--ljtc-accent), .35); }
        65% { box-shadow: 0 0 0 4px rgba(var(--ljtc-accent), .09); }
        100% { box-shadow: 0 0 0 6px rgba(var(--ljtc-accent), 0); }
      }

      .ljtc-top-button-wrapper {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(100%, 176px), 1fr));
        gap: 8px;
        flex: 1 0 100%;
        box-sizing: border-box;
        width: 100%;
        margin-left: 0;
        max-width: 100%;
        min-width: 0;
      }

      .ljtc-top-button-wrapper > .ljtc-copy-button,
      .ljtc-panel-controls > .ljtc-copy-button {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        height: 44px;
        min-height: 44px;
        max-height: 44px;
        padding: 5px 10px;
        line-height: 16px;
        white-space: normal;
        overflow-wrap: anywhere;
      }

      .ljtc-copy-button--description[hidden],
      .ljtc-copy-button--sheets[hidden],
      .ljtc-copy-button--chatgpt[hidden] {
        display: none;
      }

      [data-ljtc-placement="sdui-top-actions"] {
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }

      [data-ljtc-placement="sdui-top-actions"] > .ljtc-top-button-wrapper {
        flex: 0 0 100%;
        margin-left: 0;
      }

      [data-ljtc-placement="job-actions"] .ljtc-copy-button,
      [data-ljtc-placement="sdui-top-actions"] .ljtc-copy-button,
      .job-details-jobs-unified-top-card__top-buttons .ljtc-copy-button {
        min-height: 40px;
        padding-left: 12px;
        padding-right: 12px;
      }

      .ljtc-copy-button--sheets {
        position: relative;
        overflow: hidden;
        min-width: 116px;
      }

      .ljtc-copy-button--sheets.ljtc-sheets-celebrating {
        background: linear-gradient(120deg, #087b62, #14966c);
        box-shadow: 0 0 0 3px rgba(90, 222, 168, .16), 0 4px 20px rgba(16, 185, 129, .25);
        animation: ljtc-sheets-glow 950ms ease-out;
      }

      .ljtc-sheets-celebrating::after {
        content: "";
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: linear-gradient(110deg, transparent 25%, rgba(255, 255, 255, .32) 50%, transparent 75%);
        animation: ljtc-sheets-sheen 800ms cubic-bezier(.2, .7, .3, 1) both;
      }

      .ljtc-sheets-celebration {
        position: fixed;
        pointer-events: none;
        z-index: 2147483647;
      }

      .ljtc-sheets-celebration__ring {
        position: absolute;
        inset: 0;
        border: 1px solid rgba(118, 236, 186, .7);
        border-radius: 12px;
        animation: ljtc-sheets-ring 800ms ease-out both;
      }

      .ljtc-sheets-celebration__spark {
        position: absolute;
        width: 4px;
        height: 4px;
        border-radius: 1px;
        background: #95efc6;
        box-shadow: 0 0 6px rgba(149, 239, 198, .4);
        animation: ljtc-sheets-spark 850ms cubic-bezier(.16, .8, .3, 1) both;
        animation-delay: var(--ljtc-delay);
      }

      .ljtc-sheets-celebration__spark:nth-child(3n) {
        background: #f3d992;
      }

      @keyframes ljtc-sheets-glow {
        0% { box-shadow: 0 0 0 0 rgba(90, 222, 168, .4); }
        45% { box-shadow: 0 0 0 5px rgba(90, 222, 168, .12), 0 4px 24px rgba(16, 185, 129, .3); }
      }

      @keyframes ljtc-sheets-sheen {
        from { transform: translateX(-110%); }
        to { transform: translateX(110%); }
      }

      @keyframes ljtc-sheets-ring {
        from { opacity: .8; transform: scale(1); }
        to { opacity: 0; transform: scale(1.2, 1.6); }
      }

      @keyframes ljtc-sheets-spark {
        0% { opacity: 0; transform: translate(-50%, -50%) scale(.4) rotate(0deg); }
        15% { opacity: 1; }
        100% { opacity: 0; transform: translate(var(--ljtc-dx), var(--ljtc-dy)) scale(.2) rotate(100deg); }
      }

      .ljtc-confetti {
        position: fixed;
        inset: 0;
        width: 100%;
        height: 100%;
        max-width: none;
        max-height: none;
        margin: 0;
        padding: 0;
        border: 0;
        background: transparent;
        overflow: hidden;
        pointer-events: none;
        user-select: none;
        z-index: 2147483647;
      }

      .ljtc-confetti::backdrop {
        background: transparent;
        pointer-events: none;
      }

      .ljtc-confetti__piece {
        position: absolute;
        top: -18px;
        pointer-events: none;
        opacity: 0;
        animation: ljtc-confetti-fall var(--ljtc-fall-time) linear var(--ljtc-fall-delay) both;
      }

      @keyframes ljtc-confetti-fall {
        0% { opacity: 0; transform: translate3d(0, -20px, 0) rotate(0deg); }
        8% { opacity: 1; }
        85% { opacity: 1; }
        100% { opacity: 0; transform: translate3d(var(--ljtc-drift), calc(100vh + 40px), 0) rotate(var(--ljtc-spin)) rotateX(360deg); }
      }

      @media (prefers-reduced-motion: reduce) {
        .ljtc-copy-button,
        .ljtc-copy-button::before,
        .ljtc-copy-button:disabled::before {
          animation: none;
          transition: none;
        }
        .ljtc-copy-button:hover:not(:disabled),
        .ljtc-copy-button:active:not(:disabled) {
          transform: none;
        }
        .ljtc-copy-button--sheets.ljtc-sheets-celebrating,
        .ljtc-sheets-celebrating::after {
          animation: none;
        }
        .ljtc-sheets-celebrating::after,
        .ljtc-sheets-celebration,
        .ljtc-confetti {
          display: none;
        }
      }

      .ljtc-hidden-textarea {
        left: -9999px;
        opacity: 0;
        position: fixed;
        top: -9999px;
      }

.ljtc-copy-button.ljtc-copy-button--dismiss {
  --ljtc-from: #50565e;
  --ljtc-to: #383e46;
  --ljtc-accent: 182, 190, 201;
  --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22m3%203%2018%2018M10.6%2010.6a2%202%200%200%200%202.8%202.8M9.9%205.2A11%2011%200%200%201%2012%205c6%200%2010%207%2010%207a19%2019%200%200%201-4%204.5M6.5%206.5A22%2022%200%200%200%202%2012s4%207%2010%207a11%2011%200%200%200%205-1.2%22%2F%3E%3C%2Fsvg%3E");
}
.ljtc-copy-button.ljtc-copy-button--hide-all {
  --ljtc-from: #943746;
  --ljtc-to: #702634;
  --ljtc-accent: 255, 164, 177;
  color: #fff0f2;
}
.ljtc-copy-button.ljtc-copy-button--undo-dismiss { --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22m9%204-6%206%206%206M3%2010h11a6%206%200%200%201%200%2012%22%2F%3E%3C%2Fsvg%3E"); }
.ljtc-copy-button--apply { --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M14%203h7v7M21%203%2010%2014M10%203H5a2%202%200%200%200-2%202v14a2%202%200%200%200%202%202h14a2%202%200%200%200%202-2v-5%22%2F%3E%3C%2Fsvg%3E"); }
.ljtc-copy-button--previous { --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22m12%205-7%207%207%207M5%2012h15%22%2F%3E%3C%2Fsvg%3E"); }
.ljtc-copy-button--next { --ljtc-icon: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22m12%205%207%207-7%207M19%2012H4%22%2F%3E%3C%2Fsvg%3E"); flex-direction: row-reverse; }
.ljtc-job-navigation {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(68px, 2fr) minmax(0, 5fr);
  grid-column: 1 / -1;
  gap: 8px;
}
.ljtc-job-navigation > button { width: 100%; min-width: 0; }
.ljtc-job-navigation > button:disabled,
.ljtc-copy-button--apply:disabled { cursor: default; opacity: .45; }
.ljtc-job-navigation > button:disabled::before,
.ljtc-copy-button--apply:disabled::before {
  background: currentColor;
  border: 0;
  border-radius: 0;
  mask: var(--ljtc-icon) center / contain no-repeat;
  -webkit-mask: var(--ljtc-icon) center / contain no-repeat;
  animation: none;
}
    `;

    document.documentElement.appendChild(style);
  }

  function normalizeText(text) {
    return text
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function getVisibleText(element) {
    if (!element) {
      return "";
    }

    const clone = element.cloneNode(true);
    clone
      .querySelectorAll(`.${BUTTON_CLASS}, script, style, noscript, [data-testid="expandable-text-button"]`)
      .forEach((node) => node.remove());
    return normalizeText(clone.innerText || clone.textContent || "");
  }

  function isVisible(element) {
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);

    return rect.width > 0
      && rect.height > 0
      && style.display !== "none"
      && style.visibility !== "hidden";
  }

  function getCurrentJobId() {
    const searchJobId = new URLSearchParams(location.search).get("currentJobId");
    const viewMatch = location.pathname.match(/\/jobs\/view\/(\d+)/);

    return searchJobId || viewMatch?.[1] || "";
  }

  function getLinkedJobId(link) {
    const url = new URL(link.getAttribute("href"), location.origin);
    return url.pathname.match(/\/jobs\/view\/(\d+)(?:\/|$)/)?.[1] || "";
  }

  function isUndoDismissButton(button) {
    return /\bjob is dismissed,\s*undo\s*$/i.test(button.getAttribute("aria-label") || "");
  }

  function getCurrentJobDismissButton() {
    const jobId = getCurrentJobId();
    if (!/^\d+$/.test(jobId)) {
      return null;
    }

    const links = Array.from(document.querySelectorAll('a[href*="/jobs/view/"]'));
    const roots = [
      ...links.filter((link) => getLinkedJobId(link) === jobId),
      ...document.querySelectorAll(`[data-job-id="${jobId}"], [data-occludable-job-id="${jobId}"], [componentkey="job-card-component-ref-${jobId}"]`)
    ];
    return findJobDismissButton(jobId, roots, document.body);
  }

  function findJobDismissButton(jobId, roots, boundary, scoreFiltered = false) {
    const candidates = new Set();

    for (const root of roots) {
      for (let card = root; card && card !== boundary; card = card.parentElement) {
        // Never search an enclosing list: its first cross may belong to another job.
        const otherJob = Array.from(card.querySelectorAll('a[href*="/jobs/view/"]'))
          .some((link) => getLinkedJobId(link) && getLinkedJobId(link) !== jobId);
        const otherCard = Array.from(card.querySelectorAll('[data-job-id], [data-occludable-job-id], [componentkey^="job-card-component-ref-"]'))
          .some((node) => (node.getAttribute("data-job-id")
            || node.getAttribute("data-occludable-job-id")
            || node.getAttribute("componentkey")?.replace(/^job-card-component-ref-/, "")) !== jobId);
        if (otherJob || otherCard) {
          break;
        }

        const buttons = Array.from(card.querySelectorAll("button"))
          .filter((button) => {
            const label = button.getAttribute("aria-label") || "";
            return (isUndoDismissButton(button) || /^(?:Dismiss|Hide)\b.+\bjob\b/i.test(label)
              || (/^(?:Dismiss|Hide)$/i.test(label)
                && button.classList.contains("job-card-container__action")))
              && !button.dataset.ljtcAction && !button.disabled && button.getAttribute("aria-disabled") !== "true"
              && (isVisible(button) || (scoreFiltered && !button.closest('[hidden], [inert]')));
          });
        if (buttons.length) {
          buttons.forEach((button) => candidates.add(button));
          break;
        }
      }
    }

    return candidates.size === 1 ? [...candidates][0] : null;
  }

  // Keep the removed selection's position until the user opens another job.
  let removedJobAnchor = null;

  function getJobListCards(list = document) {
    const selector = '[componentkey^="job-card-component-ref-"][role="button"], li[data-occludable-job-id], li[data-job-id], .job-card-container[data-job-id]';
    const seen = new Set();
    return Array.from(list.querySelectorAll(selector)).flatMap((node) => {
      const id = node.getAttribute("data-occludable-job-id") || node.getAttribute("data-job-id")
        || node.getAttribute("componentkey")?.replace(/^job-card-component-ref-/, "");
      if (!/^\d+$/.test(id || "") || seen.has(id)) return [];
      seen.add(id);
      return [{ id, node }];
    });
  }

  function isAppliedJobCard(node) {
    // Exact status labels only: a title/company containing 'Applied' is not a status.
    return Array.from(node.querySelectorAll('p, span, li, time, .job-card-container__footer-item'))
      .some((label) => /^(?:Applied|Applied on .+|Application submitted|Solicitud enviada|Candidatura enviada|Bewerbung gesendet|Beworben|Candidature envoyée)(?:\s*[·•].*)?$/i
        .test(normalizeText(label.textContent || "")));
  }

  function removeAppliedJobCards() {
    const cards = getJobListCards();
    const currentId = getCurrentJobId();
    if (removedJobAnchor?.id !== currentId) removedJobAnchor = null;
    const index = cards.findIndex((card) => card.id === currentId);
    const applied = cards.filter(({ node }) => hideAppliedJobs && isAppliedJobCard(node));
    if (index >= 0 && !removedJobAnchor && applied.some((card) => card.id === currentId)) {
      removedJobAnchor = { id: currentId,
        previous: cards.slice(0, index).map((card) => card.id).reverse(),
        next: cards.slice(index + 1).map((card) => card.id) };
    }
    for (const { node } of cards) {
      const hidden = hideAppliedJobs && isAppliedJobCard(node);
      if (node.classList.contains("ljtc-applied-hidden") !== hidden) {
        node.classList.toggle("ljtc-applied-hidden", hidden);
      }
    }
    if (!hideAppliedJobs) removedJobAnchor = null;
  }

  function isNavigableJobCard(node) {
    return isVisible(node) && (!hideAppliedJobs || !isAppliedJobCard(node))
      && !Array.from(node.querySelectorAll("button[aria-label]")).some(isUndoDismissButton)
      && !Array.from(node.querySelectorAll("p, span, .job-card-container__footer-item"))
        .some((label) => /^We won['’]t recommend this job anymore\.?$/i.test(normalizeText(label.textContent || "")));
  }

  function getAdjacentJob(direction) {
    const cards = getJobListCards();
    const currentId = getCurrentJobId();
    const index = cards.findIndex((card) => card.id === currentId);
    if (index >= 0) {
      for (let i = index + direction; i >= 0 && i < cards.length; i += direction) {
        if (isNavigableJobCard(cards[i].node)) return cards[i];
      }
    } else if (removedJobAnchor?.id === currentId) {
      const ids = direction < 0 ? removedJobAnchor.previous : removedJobAnchor.next;
      for (const id of ids) {
        const card = cards.find((candidate) => candidate.id === id);
        if (card && isNavigableJobCard(card.node)) return card;
      }
    }
    return null;
  }

  function navigateJob(direction) {
    removeAppliedJobCards();
    const card = getAdjacentJob(direction);
    if (!card) return;
    const target = card.node.getAttribute("role") === "button" ? card.node
      : card.node.querySelector('a[href*="/jobs/view/"]');
    if (!target) return;
    card.node.scrollIntoView({ block: "nearest" });
    target.click();
  }

  function getNativeApplyButton() {
    const surface = getJobSurface();
    return Array.from(surface.querySelectorAll('button, a[href]')).find((node) => {
      if (node.dataset.ljtcAction || node.closest('.ljtc-top-button-wrapper')
        || node.closest('[role="dialog"], [componentkey^="job-card-component-ref-"], .job-card-container')
        || node.disabled || node.getAttribute("aria-disabled") === "true" || !isVisible(node)) return false;
      const label = normalizeText(node.getAttribute("aria-label") || node.textContent || "");
      return /^(?:Easy Apply|Apply)(?:$|\s+(?:on|to|for|now|with)\b)/i.test(label);
    }) || null;
  }

  function updateJobControls(wrapper) {
    const hideAll = wrapper.querySelector('[data-ljtc-action="ljtc-hide-all"]');
    if (hideAll) {
      const hidden = !LjtcTraversal.hasResultsList(document);
      if (hideAll.hidden !== hidden) hideAll.hidden = hidden;
      // Rewriting the disabled attribute would trigger this update again.
      if (hideAll.disabled !== hideAllPending) hideAll.disabled = hideAllPending;
    }
    for (const direction of [-1, 1]) {
      const button = wrapper.querySelector(`[data-ljtc-action="ljtc-${direction < 0 ? "previous" : "next"}-job"]`);
      const disabled = !getAdjacentJob(direction);
      if (button && button.disabled !== disabled) button.disabled = disabled;
    }
    const apply = wrapper.querySelector('[data-ljtc-action="ljtc-apply-job"]');
    if (apply) {
      const native = getNativeApplyButton();
      const label = native && /Easy Apply/i.test(native.getAttribute("aria-label") || native.textContent || "")
        ? "Easy Apply" : "Apply";
      if (apply.textContent !== label) apply.textContent = label;
      const mode = label === "Easy Apply" ? "easy" : "standard";
      if (apply.dataset.ljtcApplyMode !== mode) apply.dataset.ljtcApplyMode = mode;
      if (apply.disabled !== !native) apply.disabled = !native;
      apply.title = native ? "Open this job's native LinkedIn application action." : "No available Apply action for this job.";
    }
  }

  function createJobControl(action, label, className, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `${BUTTON_CLASS} ${className}`;
    button.dataset.ljtcAction = action;
    button.dataset.ljtcRunId = RUN_ID;
    button.textContent = label;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (action === "ljtc-assess-page" && !event.isTrusted) return;
      handler();
    });
    return button;
  }

  function hasMetadataSeparator(text) {
    return /[\u00b7\u2022]/.test(text);
  }

  function getTopCard() {
    return document.querySelector([
      ".job-details-jobs-unified-top-card__container--two-pane",
      ".job-details-jobs-unified-top-card__container",
      ".job-details-jobs-unified-top-card"
    ].join(", "));
  }

  function getJobTitleLink() {
    const jobId = getCurrentJobId();
    const currentJobLink = jobId
      ? document.querySelector(`a[href*="/jobs/view/${jobId}"]`)
      : null;

    if (currentJobLink) {
      return currentJobLink;
    }

    return document.querySelector(".job-details-jobs-unified-top-card__job-title h1 a[href]")
      || document.querySelector('a[href*="/jobs/view/"]');
  }

  function getJobSurface() {
    const titleLink = getJobTitleLink();

    return titleLink?.closest('[data-testid="lazy-column"][data-component-type="LazyColumn"]')
      || titleLink?.closest('[data-component-type="LazyColumn"]')
      || document.querySelector(".jobs-search__job-details--wrapper")
      || document.querySelector(".jobs-details")
      || document;
  }

  function getJobActionButtons() {
    const surface = getJobSurface();
    if (surface === document) return null;
    const action = surface.querySelector(JOB_ACTIONS_SELECTOR);
    const actionWrapper = action?.closest("div");
    const actionsRow = actionWrapper?.parentElement;

    if (!actionsRow || isApplicationStatusElement(actionsRow)) {
      return null;
    }

    actionsRow.dataset.ljtcPlacement = "job-actions";
    return actionsRow;
  }

  function isApplicationStatusElement(element) {
    const text = getVisibleText(element.closest('[componentkey*="JobDetails"]') || element);
    return /\bApplication status\b/i.test(text)
      || /\bApplied on company site\b/i.test(text)
      || /\bYour profile was shared with the job poster\b/i.test(text);
  }

  function getSduiTopActions() {
    const surface = getJobSurface();
    const titleLink = getJobTitleLink();

    if (!surface || !titleLink || !surface.contains(titleLink)) {
      return null;
    }

    const moreButtons = Array.from(surface.querySelectorAll(MORE_OPTIONS_SELECTOR))
      .filter((button) => isVisible(button));
    const moreButton = moreButtons
      .filter((button) => Boolean(button.compareDocumentPosition(titleLink) & Node.DOCUMENT_POSITION_FOLLOWING))
      .at(-1) || moreButtons[0];
    const actionsRow = moreButton?.parentElement;

    if (!actionsRow) {
      return null;
    }

    actionsRow.dataset.ljtcPlacement = "sdui-top-actions";
    return actionsRow;
  }

  function getTopButtons() {
    return document.querySelector(TOP_BUTTONS_SELECTOR)
      || getTopCard()?.querySelector('[class*="top-buttons"]')
      || getSduiTopActions()
      || getJobActionButtons()
      || null;
  }

  function getJobTitle() {
    const title = document.querySelector(".job-details-jobs-unified-top-card__job-title h1");
    return getVisibleText(title) || getVisibleText(getJobTitleLink());
  }

  function getCompanyName() {
    const company = document.querySelector(".job-details-jobs-unified-top-card__company-name");
    const companyText = getVisibleText(company);

    if (companyText) {
      return companyText;
    }

    const companyLabel = getJobSurface()?.querySelector('[aria-label^="Company,"]')?.getAttribute("aria-label");
    if (companyLabel) {
      const companyName = companyLabel.replace(/^Company,\s*/i, "").trim();
      return companyName.endsWith("..") ? companyName.slice(0, -1) : companyName;
    }

    return getVisibleText(getJobSurface()?.querySelector('a[href*="/company/"]'));
  }

  function getPrimaryJobMeta() {
    const meta = document.querySelector(".job-details-jobs-unified-top-card__tertiary-description-container");
    if (!meta) {
      const titleLink = getJobTitleLink();
      const paragraphs = Array.from(getJobSurface()?.querySelectorAll("p") || []);
      const metaParagraph = paragraphs.find((paragraph) => {
        const text = getVisibleText(paragraph);
        const followsTitle = !titleLink
          || Boolean(titleLink.compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING);

        return followsTitle
          && hasMetadataSeparator(text)
          && !/Promoted by|Premium|followers|employees/i.test(text);
      });

      return getVisibleText(metaParagraph);
    }

    const clone = meta.cloneNode(true);
    clone.querySelectorAll("p").forEach((node) => node.remove());
    return normalizeText(clone.innerText || clone.textContent || "");
  }

  function getJobAttributeMeta() {
    // SDUI uses rotating class names. Read the chips in the title's nearest
    // header, stopping before descriptions/recommendations and the results list.
    const surface = getJobSurface();
    const readChips = (root) => {
      const values = Array.from(root.querySelectorAll(
        'a, button, .job-details-jobs-unified-top-card__job-insight span[aria-hidden="true"]'
      )).filter(isVisible).map((node) => {
        const clone = node.cloneNode(true);
        clone.querySelectorAll('.visually-hidden, .sr-only, [aria-hidden="true"] svg')
          .forEach((child) => child.remove());
        return getVisibleText(clone).replace(/^[✓✔]\s*/, "").trim();
      }).filter((text) => {
        const workplace = /^(?:Hybrid|Remote|On[ -]site)$/i.test(text);
        const employment = /^(?:Full[ -]time|Part[ -]time|Contract|Temporary|Internship|Volunteer|Other)$/i.test(text);
        const salary = text.length <= 100 && /\d/.test(text)
          && /(?:[$€£]|\b(?:EUR|USD|GBP|CHF|CAD|AUD|PLN|CZK|SEK|NOK|DKK)\b)/i.test(text);
        return workplace || employment || salary;
      });
      return [...new Set(values)].join(" · ");
    };
    const topCard = getTopCard();
    if (topCard && surface.contains(topCard)) return readChips(topCard);
    for (let header = getJobTitleLink()?.parentElement; header && header !== surface; header = header.parentElement) {
      if (header.querySelector('h2, ' + JOB_DETAILS_SELECTOR)
        || header.matches('[role="button"], li[data-job-id], li[data-occludable-job-id]')) break;
      const text = readChips(header);
      if (text) return text;
    }
    return "";
  }

  function getJobUrl() {
    const titleLink = getJobTitleLink();
    const rawUrl = titleLink?.getAttribute("href") || location.href;
    const url = new URL(rawUrl, location.origin);
    const viewMatch = url.pathname.match(/\/jobs\/view\/(\d+)/);
    const jobId = viewMatch?.[1] || getCurrentJobId();

    return jobId ? `${location.origin}/jobs/view/${jobId}/` : url.href;
  }

  function getAboutJobText() {
    const surface = getJobSurface();
    const jobDetails = surface.querySelector(JOB_DETAILS_SELECTOR);
    const text = getVisibleText(jobDetails).replace(/^About the job\s*/i, "").trim();
    if (text) {
      return text;
    }

    // New SDUI layouts give this section a random componentkey. Locate its
    // description by the heading, without collecting neighbouring company cards.
    const heading = Array.from(surface.querySelectorAll("h2"))
      .find((node) => /^About the job$/i.test(getVisibleText(node)));
    for (let section = heading?.parentElement; section && section !== surface; section = section.parentElement) {
      if (section.querySelectorAll("h2").length !== 1) {
        break;
      }
      const description = section.querySelector('[data-testid="expandable-text-box"]');
      const descriptionText = getVisibleText(description);
      if (descriptionText) {
        return descriptionText;
      }
    }
    return "";
  }

  function getTopClipboardParts() {
    return [
      getCompanyName(),
      getJobTitle(),
      getPrimaryJobMeta(),
      getJobAttributeMeta()
    ].filter(Boolean);
  }

  function buildTopClipboardText() {
    return [...getTopClipboardParts(), getJobUrl()].filter(Boolean).join("\n\n");
  }

  function buildDescriptionClipboardText() {
    const description = getAboutJobText();
    return description ? [...getTopClipboardParts(), description].filter(Boolean).join("\n\n") : "";
  }

  function confirmExternalApplication(jobId, surface) {
    if (!jobId || getCurrentJobId() !== jobId || getJobSurface() !== surface) {
      return;
    }

    const yes = Array.from(surface.querySelectorAll(
      'a[aria-label="Did you finish applying? Yes"], button[aria-label="Did you finish applying? Yes"]'
    )).find((element) => {
      if (!isVisible(element) || element.disabled || element.getAttribute("aria-disabled") === "true") {
        return false;
      }

      const href = element.getAttribute("href");
      if (href) {
        const url = new URL(href, location.origin);
        const targetJobId = url.searchParams.get("currentJobId")
          || url.pathname.match(/\/jobs\/view\/(\d+)/)?.[1];
        return targetJobId === jobId;
      }

      return surface !== document;
    });

    yes?.click();
  }

  async function copyToClipboard(button, buildText) {
    const text = buildText();

    if (!text) {
      setButtonState(button, "No text", false);
      return false;
    }

    try {
      await navigator.clipboard.writeText(text);
      setButtonState(button, "Copied", true);
    } catch (error) {
      if (!fallbackCopy(text)) {
        setButtonState(button, "Copy failed", false);
        return false;
      }
      setButtonState(button, "Copied", true);
    }
    return true;
  }

  async function sendToChatGpt(button, buildText) {
    const text = buildText();

    if (!text) {
      setButtonState(button, "No text", false);
      return;
    }

    button.disabled = true;
    button.textContent = "Sending...";
    button.removeAttribute("title");

    try {
      const response = await chrome.runtime.sendMessage({
        type: SEND_TO_CHATGPT_MESSAGE,
        text
      });

      if (!response?.ok) {
        const errors = {
          DRAFT_EXISTS: ["Draft exists", "ChatGPT already has a draft. Send or clear it before trying again."],
          CHATGPT_NOT_OPEN: ["Open ChatGPT", "Open a ChatGPT conversation in this browser profile."],
          CHATGPT_SCRIPT_UNAVAILABLE: ["Check site access", "The extension could not connect to ChatGPT. Check its access to chatgpt.com in the browser's extension settings."],
          CHATGPT_NOT_READY: ["ChatGPT not ready", "Wait for the ChatGPT page to finish loading, then try again."],
          CHATGPT_CONNECTION_FAILED: ["Check ChatGPT", "The connection to ChatGPT was interrupted. Check the conversation before trying again to avoid sending twice."],
          COMPOSER_NOT_FOUND: ["Chat field not found", "No unique, visible ChatGPT message field was found. Check that the selected tab is a conversation with an editable message field."],
          SEND_BUTTON_NOT_READY: ["Check ChatGPT", "The text was inserted, but ChatGPT's send button was not ready. Check the draft and send it manually."],
          SUBMIT_UNCONFIRMED: ["Check ChatGPT", "The extension could not confirm that a new message appeared. Check the chat and its draft before trying again."],
          SUBMIT_FAILED: ["Check ChatGPT", "ChatGPT could not complete the submission. Check its message field before trying again."],
          NO_TEXT: ["No text", "No job text was available to send."]
        };
        const [errorLabel, detail] = errors[response?.code] || [
          "Reload extension",
          "Reload LinkedIn Job Text Copier in the browser's extension settings, then refresh LinkedIn."
        ];
        button.title = response?.tabUrl ? `${detail}\nTarget tab: ${response.tabUrl}` : detail;
        setButtonState(button, errorLabel, false);
        return;
      }

      setButtonState(button, "Sent", true);
    } catch (error) {
      button.title = "Reload LinkedIn Job Text Copier in the browser's extension settings, then refresh LinkedIn.";
      setButtonState(button, "Reload extension", false);
    } finally {
      button.disabled = false;
    }
  }

  function fallbackCopy(text) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.className = "ljtc-hidden-textarea";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    return copied;
  }

  function setButtonState(button, label, success) {
    const originalLabel = button.dataset.defaultLabel || "Copy job";
    button.textContent = label;
    button.classList.toggle("ljtc-copy-button--success", success);

    window.setTimeout(() => {
      button.textContent = button.dataset.defaultLabel || originalLabel;
      if (success && button.dataset.defaultTitle) button.title = button.dataset.defaultTitle;
      button.classList.remove("ljtc-copy-button--success");
    }, 1600);
  }

  function createCopyButton(label, extraClass, actionId, buildText) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `${BUTTON_CLASS} ${extraClass}`;
    button.dataset.ljtcAction = actionId;
    button.dataset.defaultLabel = label;
    button.dataset.ljtcRunId = RUN_ID;
    button.textContent = label;
    button.title = "Copy company, title, job details and the full job description, without the link.";
    button.dataset.defaultTitle = button.title;
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      await copyToClipboard(button, buildText);
    });
    return button;
  }

  function createChatGptButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `${BUTTON_CLASS} ${CHATGPT_BUTTON_CLASS}`;
    button.dataset.ljtcAction = CHATGPT_ACTION_ID;
    button.dataset.defaultLabel = "Send to ChatGPT";
    button.dataset.ljtcRunId = RUN_ID;
    button.textContent = "Send to ChatGPT";
    button.title = "Send the full job description as a message in your most recently used open ChatGPT tab. Sends immediately; existing drafts are preserved.";
    button.dataset.defaultTitle = button.title;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      sendToChatGpt(button, buildDescriptionClipboardText);
    });
    return button;
  }

  function launchSheetsConfetti() {
    document.getElementById("ljtc-confetti")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "ljtc-confetti";
    overlay.className = "ljtc-confetti";
    overlay.setAttribute("aria-hidden", "true");
    const colors = ["#72e8ad", "#12b886", "#b4f4ce", "#f3cf79", "#c6a7ff", "#7acbff"];
    for (let index = 0; index < 110; index += 1) {
      const piece = document.createElement("span");
      piece.className = "ljtc-confetti__piece";
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.backgroundColor = colors[index % colors.length];
      piece.style.width = `${5 + Math.random() * 5}px`;
      piece.style.height = `${5 + Math.random() * 8}px`;
      piece.style.borderRadius = index % 4 === 0 ? "50%" : "2px";
      piece.style.setProperty("--ljtc-drift", `${(Math.random() - .5) * 220}px`);
      piece.style.setProperty("--ljtc-spin", `${(Math.random() > .5 ? 1 : -1) * (360 + Math.random() * 540)}deg`);
      piece.style.setProperty("--ljtc-fall-time", `${2500 + Math.random() * 1100}ms`);
      piece.style.setProperty("--ljtc-fall-delay", `${Math.random() * 1400}ms`);
      overlay.appendChild(piece);
    }
    document.documentElement.appendChild(overlay);
    // A manual popover puts decoration in the browser's top layer, outside
    // page stacking contexts. The whole layer remains click-through.
    if (typeof overlay.showPopover === "function") {
      try {
        overlay.setAttribute("popover", "manual");
        overlay.showPopover();
      } catch (error) {
        overlay.removeAttribute("popover");
      }
    }
    window.setTimeout(() => overlay.remove(), 5100);
  }

  function celebrateSheetsSuccess(button) {
    if (!button.isConnected) return;
    button.classList.add("ljtc-sheets-celebrating");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reducedMotion) {
      launchSheetsConfetti();
      const rect = button.getBoundingClientRect();
      const effect = document.createElement("div");
      effect.className = "ljtc-sheets-celebration";
      effect.setAttribute("aria-hidden", "true");
      Object.assign(effect.style, {
        left: `${rect.left}px`, top: `${rect.top}px`,
        width: `${rect.width}px`, height: `${rect.height}px`
      });
      const ring = document.createElement("span");
      ring.className = "ljtc-sheets-celebration__ring";
      effect.appendChild(ring);
      const sparks = [
        [0, 20, -24, -18], [25, 0, -8, -30], [75, 0, 10, -28],
        [100, 25, 26, -12], [100, 75, 22, 18], [70, 100, 8, 28],
        [25, 100, -10, 24], [0, 75, -26, 12]
      ];
      sparks.forEach(([x, y, dx, dy], index) => {
        const spark = document.createElement("span");
        spark.className = "ljtc-sheets-celebration__spark";
        spark.style.left = `${x}%`;
        spark.style.top = `${y}%`;
        spark.style.setProperty("--ljtc-dx", `${dx}px`);
        spark.style.setProperty("--ljtc-dy", `${dy}px`);
        spark.style.setProperty("--ljtc-delay", `${index * 18}ms`);
        effect.appendChild(spark);
      });
      document.body.appendChild(effect);
      window.setTimeout(() => effect.remove(), 1200);
    }
    window.setTimeout(() => button.classList.remove("ljtc-sheets-celebrating"), 1500);
  }

  function getJobCards() {
    const root = document.querySelector('[componentkey="SearchResultsMainContent"]')
      || document.querySelector('.jobs-search-results-list')
      || document;
    const selectors = [
      '[role="button"][componentkey^="job-card-component-ref-"]',
      'li[data-occludable-job-id]',
      '.job-card-container[data-job-id]'
    ];
    for (const selector of selectors) {
      const cards = Array.from(root.querySelectorAll(selector)).map((element) => ({
        element,
        id: element.getAttribute('data-occludable-job-id')
          || element.getAttribute('data-job-id')
          || element.getAttribute('componentkey')?.match(/^job-card-component-ref-(\d+)/)?.[1]
      })).filter(({ id }) => id);
      if (cards.length) return cards;
    }
    return [];
  }

  async function openNextJobAfterSheets(jobId, report = () => {}) {
    // Confirming Yes can replace the details DOM without changing the job.
    // Only a different job or real user input should cancel navigation.
    if (!jobId) {
      report('Stopped: current job ID is missing.');
      return;
    }
    if (getCurrentJobId() !== jobId) {
      report('Stopped: selected job changed.');
      return;
    }
    let cancelled = false;
    const cancel = (event) => { if (event.isTrusted) cancelled = true; };
    const pause = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
    document.addEventListener('pointerdown', cancel, true);
    document.addEventListener('keydown', cancel, true);
    try {
      report('Waiting 600 ms before opening the next job.');
      await pause(600);
      if (cancelled || getCurrentJobId() !== jobId) {
        report(cancelled ? 'Stopped: mouse or keyboard input during navigation.' : 'Stopped: selected job changed.');
        return;
      }
      const cards = getJobCards();
      const index = cards.findIndex((card) => card.id === jobId);
      // Applied jobs can remain mounted but hidden in the left list. Keep their
      // position so completing Easy Apply advances forward instead of stopping.
      // If the card and its previous position are unavailable, start at the first result.
      const candidates = index < 0 && removedJobAnchor?.id === jobId
        ? removedJobAnchor.next.map((id) => cards.find((card) => card.id === id)).filter(Boolean)
        : cards.slice(index + 1);
      const nextCard = candidates.find((card) => isNavigableJobCard(card.element));
      if (nextCard) {
        nextCard.element.click();
        report(`Clicked next job ${nextCard.id}; selected job now ${getCurrentJobId() || 'none'}.`);
        return;
      }
      const nextButtons = Array.from(document.querySelectorAll(
        'button[data-testid="pagination-controls-next-button-visible"], button[aria-label="View next page"]'
      ));
      const next = nextButtons.find((button) => isVisible(button) && !button.disabled
        && button.getAttribute('aria-disabled') !== 'true');
      if (!next) {
        report(`Stopped at last visible job ${jobId}: ${nextButtons.length ? 'Next button hidden or disabled' : 'Next button not found'}.`);
        return;
      }
      const previousIds = new Set(cards.map((card) => card.id));
      next.click();
      report(`Clicked Next after job ${jobId}; waiting for new results.`);
      // LinkedIn may keep the old cards mounted while the next page loads.
      for (let attempt = 0; attempt < 54; attempt += 1) {
        await pause(150);
        if (cancelled) {
          report('Stopped: mouse or keyboard input while loading results.');
          return;
        }
        const results = getJobCards();
        const selectedId = getCurrentJobId();
        if (selectedId && selectedId !== jobId) {
          if (previousIds.has(selectedId)) {
            report(`Selected job changed after Next: ${selectedId}.`);
            return;
          }
          const selected = results.find((card) => card.id === selectedId);
          if (!selected) continue;
          if (isNavigableJobCard(selected.element)) {
            report(`LinkedIn selected job ${selectedId} on the next page.`);
            return;
          }
        }
        const first = results.find((card) => isNavigableJobCard(card.element));
        if (first && !previousIds.has(first.id)) {
          first.element.click();
          report(`Clicked first job on next page: ${first.id}.`);
          return;
        }
      }
      report('Next was clicked, but new results did not appear within 8 seconds.');
    } finally {
      document.removeEventListener('pointerdown', cancel, true);
      document.removeEventListener('keydown', cancel, true);
    }
  }

  async function sendToSheets(button) {
    if (button.disabled) return;
    const jobId = getCurrentJobId();
    const surface = getJobSurface();
    const reportNavigation = (message) => {
      button.title = `Sheets navigation v3\n${button.dataset.ljtcSheetsReceipt || 'Transfer in progress.'}\n${message}`;
    };
    const text = buildTopClipboardText();
    if (!text) {
      setButtonState(button, "No text", false);
      return;
    }

    button.disabled = true;
    button.textContent = "Sending...";
    button.removeAttribute("title");
    button.dataset.ljtcSheetsReceipt = '';
    reportNavigation('Waiting for Sheets confirmation.');
    try {
      const response = await chrome.runtime.sendMessage({ type: "LJTC_SEND_TO_SHEETS", text });
      if (response?.ok) {
        button.dataset.ljtcSheetsReceipt = `Written to ${response.cell}; selected ${response.nextCell}.`;
        reportNavigation('Sheets write confirmed; preparing navigation.');
        setButtonState(button, "Saved", true);
        if (getCurrentJobId() === jobId && getJobSurface() === surface) {
          celebrateSheetsSuccess(button);
        }
        // A navigation failure must not make a completed Sheets write look failed.
        try {
          reportNavigation('Confirming external application.');
          confirmExternalApplication(jobId, surface);
          await openNextJobAfterSheets(jobId, reportNavigation);
        } catch (error) {
          reportNavigation(`Navigation error: ${error.message || String(error)}`);
          console.warn('LinkedIn Job Text Copier: could not open the next job.', error);
        }
      } else {
        const errors = {
          SHEETS_NOT_OPEN: ["Open Sheets", "Open a Google spreadsheet in this browser profile and select one cell."],
          SHEETS_BUSY: ["Please wait", "A Sheets transfer is already running."],
          SHEETS_SELECTION_REQUIRED: ["Select one cell", "Select a single cell in the last used Google Sheets tab."],
          SHEETS_EDITING: ["Finish editing", "Finish editing the current cell in Google Sheets first."],
          SHEETS_NOT_READY: ["Check Sheets", "The editable formula bar or name box was not found. Show the formula bar and check edit access."],
          SHEETS_SCRIPT_UNAVAILABLE: ["Check site access", "Reload the extension and allow its Google Sheets site and clipboard permissions."],
          SHEETS_PASTE_FAILED: ["Check Sheets", "The table cell could not be pasted into Sheets. Check Sheets before retrying."],
          SHEETS_VERIFY_FAILED: ["Check Sheets", "The write could not be confirmed. Check the selected cell before retrying to avoid duplicates."],
          SHEETS_NEXT_CELL_FAILED: ["Saved; check cell", "The text was saved, but selecting the cell below failed. Select the next cell manually before sending again."],
          SHEETS_CONNECTION_FAILED: ["Check Sheets", "The connection was interrupted. Check the table before retrying to avoid duplicates."]
        };
        const [label, detail] = errors[response?.code] || errors.SHEETS_CONNECTION_FAILED;
        const diagnostics = [response?.code, response?.stage,
          response?.cell && `Written cell: ${response.cell}`,
          response?.nextCell && `Target: ${response.nextCell}`,
          response?.selectedCell && `Selected: ${response.selectedCell}`,
          Number.isInteger(response?.actualLength) && `Read ${response.actualLength}/${response.expectedLength} characters`
        ].filter(Boolean).join("\n");
        button.title = `${detail}\n${diagnostics}`;
        setButtonState(button, label, false);
      }
    } catch (error) {
      button.title = "Check the table before retrying: the transfer may have completed.";
      setButtonState(button, "Check Sheets", false);
    } finally {
      button.disabled = false;
    }
  }

  function createSheetsButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `${BUTTON_CLASS} ${SHEETS_BUTTON_CLASS}`;
    button.dataset.ljtcAction = SHEETS_ACTION_ID;
    button.dataset.defaultLabel = "Save to Sheets";
    button.dataset.ljtcRunId = RUN_ID;
    button.textContent = "Save to Sheets";
    button.title = "Save job details and link to the selected cell in your most recently used open Google Sheets tab. Replaces that cell, then selects the next row. Also confirms an available LinkedIn Yes application prompt, then opens the next job.";
    button.dataset.defaultTitle = button.title;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      sendToSheets(button);
    });
    return button;
  }

  function updateDismissJobButton(button) {
    const nativeButton = getCurrentJobDismissButton();
    const undo = nativeButton && isUndoDismissButton(nativeButton);
    const label = undo ? "Restore job" : "Hide job";
    const title = undo ? "Restore this hidden job using LinkedIn's undo button."
      : "Hide this job from your LinkedIn results using its native dismiss button.";
    if (button.dataset.defaultLabel !== label) button.dataset.defaultLabel = label;
    if (button.textContent !== label) button.textContent = label;
    if (button.title !== title) button.title = title;
    button.classList.toggle("ljtc-copy-button--undo-dismiss", Boolean(undo));
  }

  async function hideUnsuitableJobs(button) {
    if (hideAllPending || !LjtcAssessmentUI.permit({}) || !LjtcTraversal.hasResultsList(document)) return;
    const pageKey = linkedInResultsScope(location.href);
    const page = LjtcTraversal.pagination(document).page;
    const isCurrent = () => linkedInResultsScope(location.href) === pageKey && LjtcTraversal.pagination(document).page === page
      && LjtcAssessmentUI.permit({});
    const requested = new Set();
    const expiresAt = Date.now() + 20000;
    let complete = false;
    hideAllPending = true;
    button.disabled = true;
    button.textContent = "Hiding…";
    try {
      complete = await LjtcTraversal.scanResults(document, expiresAt, async (list) => {
        const visited = new Set();
        while (list.isConnected && isCurrent() && Date.now() < expiresAt) {
          const candidate = getJobListCards(list).find(({ id, node }) => !requested.has(id) && !visited.has(id)
            && LjtcAssessmentUI.isUnsuitable(id) && !isAppliedJobCard(node));
          if (!candidate) return;
          const { id, node } = candidate;
          visited.add(id);
          const native = findJobDismissButton(id, [node], list, Boolean(node.closest(".ljtc-score-hidden")));
          if (!native || isUndoDismissButton(native)) continue;
          requested.add(id);
          native.click();
          await new Promise((resolve) => window.setTimeout(resolve, 100));
        }
      }, isCurrent);
    } catch {
      complete = false;
    } finally {
      hideAllPending = false;
      const currentButton = document.querySelector(`[data-ljtc-action="${HIDE_ALL_ACTION_ID}"]`);
      if (currentButton) currentButton.disabled = false;
      button.textContent = button.dataset.defaultLabel;
      if (!complete && isCurrent() && currentButton) setButtonState(currentButton, "Check results", false);
    }
  }

  function createHideAllButton() {
    const label = "Hide all";
    const button = createJobControl(HIDE_ALL_ACTION_ID, label,
      "ljtc-copy-button--dismiss ljtc-copy-button--hide-all", () => hideUnsuitableJobs(button));
    button.dataset.defaultLabel = label;
    button.title = "Hide jobs marked Пропустить on this LinkedIn results page.";
    return button;
  }

  function createDismissJobButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `${BUTTON_CLASS} ljtc-copy-button--dismiss`;
    button.dataset.ljtcAction = DISMISS_ACTION_ID;
    button.dataset.defaultLabel = "Hide job";
    button.dataset.ljtcRunId = RUN_ID;
    button.textContent = "Hide job";
    button.title = "Hide this job from your LinkedIn results using its native dismiss button.";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const nativeButton = getCurrentJobDismissButton();
      if (!nativeButton) {
        setButtonState(button, "Cross not found", false);
        return;
      }
      nativeButton.click();
      updateDismissJobButton(button);
    });
    updateDismissJobButton(button);
    return button;
  }

  function getCurrentJobApplyButton() {
    const surface = getJobSurface();
    if (!surface || surface === document) return null;
    const controls = Array.from(surface.querySelectorAll('button, a[href]')).filter((control) => {
      if (control.dataset.ljtcAction || control.disabled
        || control.getAttribute("aria-disabled") === "true" || !isVisible(control)
        || control.closest('dialog, [role="dialog"], .artdeco-modal')) return false;
      const text = normalizeText(getVisibleText(control));
      const label = control.getAttribute("aria-label") || "";
      return /^(?:(?:Easy )?Apply|Solicitud sencilla|Solicitar|Простая подача|Подать заявку)$/i.test(text)
        || /^(?:(?:Easy )?Apply\b|Solicitud sencilla\b|Solicitar\b|Простая подача|Подать заявку)/i.test(label);
    });
    return controls.length === 1 ? controls[0] : null;
  }

  let mcpActionPending = false;
  let mcpApplication = null;
  function applicationApi() {
    return mcpApplication ||= LjtcApplications.create({ doc: document, currentJobId: getCurrentJobId, surface: getJobSurface });
  }
  async function executeMcpAction(message) {
    if (typeof LjtcAssessmentUI !== "undefined" && !LjtcAssessmentUI.permit(message)) return { ok: false, code: "ASSESSMENT_BUSY" };
    if (mcpActionPending) return { ok: false, code: "JOB_ACTION_BUSY" };
    mcpActionPending = true;
    try {
      const { name } = message;
      if (["list_jobs", "open_job", "next_page"].includes(name)) {
        if (!isJobsPage()) return { ok: false, code: "NOT_LINKEDIN_JOBS" };
        if (Date.now() >= message.expiresAt) return { ok: false, code: "EXPIRED_REQUEST" };
        if (name === "list_jobs") return await LjtcTraversal.listJobs(document, message.expiresAt);
        if (name === "next_page") return await LjtcTraversal.nextPage(document, message.expiresAt);
        // Leave room for worker persistence/result delivery before the bridge
        // deadline. An ambiguous card stays unassessed; continue the page scan.
        const readDeadline = message.assessmentRunId
          ? Math.min(message.expiresAt - 1500, Date.now() + 20000) : message.expiresAt;
        return await LjtcTraversal.openJob(document, message.jobId, readDeadline);
      }
      const jobId = getCurrentJobId();
      if (!jobId || !isJobsPage()) return { ok: false, code: "NO_CURRENT_JOB" };
      if (Date.now() >= message.expiresAt) return { ok: false, code: "EXPIRED_REQUEST" };
      if (name === "get_current_job" || name === "get_description") {
        if (typeof LjtcTraversal !== "undefined") {
          if (name === "get_description") return await LjtcTraversal.readJob(document, jobId, message.expiresAt);
          const snapshot = LjtcTraversal.panelSnapshot(document);
          if (!snapshot || snapshot.jobId !== jobId) return { ok: false, code: "JOB_PANEL_NOT_CONFIRMED" };
          const native = getCurrentJobDismissButton();
          return { ok: true, jobId, url: `https://www.linkedin.com/jobs/view/${jobId}/`,
            title: snapshot.title, company: snapshot.company, location: snapshot.location,
            applied: snapshot.applied, dismissed: native ? isUndoDismissButton(native) : "unknown",
            text: [snapshot.company, snapshot.title, snapshot.location].filter(Boolean).join("\n\n") };
        }
        const native = getCurrentJobDismissButton();
        return { ok: true, jobId, url: `https://www.linkedin.com/jobs/view/${jobId}/`,
          dismissed: native ? isUndoDismissButton(native) : null,
          text: name === "get_description" ? buildDescriptionClipboardText() : buildTopClipboardText() };
      }
      if (typeof message.jobId !== "string" || message.jobId !== jobId) {
        return { ok: false, code: "JOB_CHANGED" };
      }
      if (name === "get_job_apply_url") {
        const snapshot = LjtcTraversal.panelSnapshot(document);
        if (!snapshot || snapshot.jobId !== jobId) return { ok: false, code: "JOB_PANEL_NOT_CONFIRMED" };
        if (snapshot.applied === true) return { ok: true, jobId, apply: { type: "applied" } };
        return applicationApi().applyUrl(jobId, getCurrentJobApplyButton());
      }
      if (name === "get_company_profile") {
        const snapshot = LjtcTraversal.panelSnapshot(document);
        if (!snapshot || snapshot.jobId !== jobId) return { ok: false, code: "JOB_PANEL_NOT_CONFIRMED" };
        const allCompanyLinks = [...snapshot.panel.querySelectorAll('a[href*="/company/"]')];
        const namedLinks = allCompanyLinks.filter(node => normalizeText(getVisibleText(node)) === normalizeText(snapshot.company));
        const links = (namedLinks.length ? namedLinks : allCompanyLinks).map(node => {
          try {
            const url = new URL(node.getAttribute("href"), location.href);
            const path = url.pathname.match(/^\/company\/([a-zA-Z0-9%_-]+)(?:\/|$)/);
            return url.origin === "https://www.linkedin.com" && path ? `https://www.linkedin.com/company/${path[1]}/` : null;
          } catch { return null; }
        }).filter(Boolean);
        const urls = [...new Set(links)];
        return urls.length === 1 ? { ok: true, jobId, companyUrl: urls[0] } : { ok: false, code: "COMPANY_LINK_NOT_FOUND_OR_AMBIGUOUS" };
      }
      if (name === "get_easy_apply_form") return await applicationApi().waitForForm(jobId, message.expiresAt);
      if (name === "fill_easy_apply") return await applicationApi().fill(message.args);
      if (name === "upload_easy_apply_document") return await applicationApi().upload(message.args);
      if (name === "advance_easy_apply") return await applicationApi().advance(message.args, message.expiresAt);
      if (name === "dismiss_job" || name === "undo_dismiss") {
        const native = getCurrentJobDismissButton();
        if (!native) return { ok: false, code: "DISMISS_CONTROL_NOT_FOUND" };
        const desired = name === "dismiss_job";
        if (isUndoDismissButton(native) === desired) return { ok: true, jobId, dismissed: desired, changed: false };
        native.click();
        // Verify native state; never report click dispatch as confirmed success.
        for (let attempt = 0; attempt < 20; attempt++) {
          await new Promise((resolve) => window.setTimeout(resolve, 100));
          if (getCurrentJobId() !== jobId) break;
          const control = getCurrentJobDismissButton();
          if (control && isUndoDismissButton(control) === desired) {
            return { ok: true, jobId, dismissed: desired, changed: true };
          }
        }
        return { ok: false, code: "RESULT_UNKNOWN", jobId, detail: "Native dismissal state did not confirm; inspect LinkedIn before retrying." };
      }
      if (name === "apply_job") {
        if (typeof LjtcTraversal !== "undefined") {
          const snapshot = LjtcTraversal.panelSnapshot(document);
          if (!snapshot || snapshot.jobId !== jobId) return { ok: false, code: "JOB_PANEL_NOT_CONFIRMED", jobId };
          if (snapshot.applied === true) return { ok: false, code: "ALREADY_APPLIED", jobId };
        }
        const control = getCurrentJobApplyButton();
        if (!control) return { ok: false, code: "APPLY_CONTROL_NOT_FOUND", jobId };
        if (typeof LjtcApplications !== "undefined") {
          const started = applicationApi().begin(jobId);
          if (!started.ok) return started;
        }
        control.click();
        return { ok: true, jobId, clicked: true, applicationSubmitted: false };
      }
      const surface = getJobSurface();
      if (name === "copy_and_confirm") {
        const text = buildTopClipboardText();
        if (!text) return { ok: false, code: "NO_TEXT" };
        await navigator.clipboard.writeText(text);
        confirmExternalApplication(jobId, surface);
        return { ok: true, jobId, copied: true };
      }
      if (name === "send_to_sheets" || name === "send_to_chatgpt") {
        const text = name === "send_to_sheets" ? buildTopClipboardText() : buildDescriptionClipboardText();
        if (!text) return { ok: false, code: "NO_TEXT" };
        const result = await chrome.runtime.sendMessage({
          type: name === "send_to_sheets" ? "LJTC_SEND_TO_SHEETS" : "LJTC_SEND_TO_CHATGPT", text
        });
        if (result?.ok && name === "send_to_sheets") confirmExternalApplication(jobId, surface);
        return { ...(result || { ok: false, code: "RESULT_UNKNOWN" }), jobId };
      }
      return { ok: false, code: "UNKNOWN_ACTION" };
    } finally {
      mcpActionPending = false;
    }
  }

  function removeLegacyHeaderButton() {
    document
      .querySelectorAll(`.ljtc-about-row [data-ljtc-action="${DESCRIPTION_ACTION_ID}"]`)
      .forEach((button) => button.remove());

    document.querySelectorAll(".ljtc-about-row").forEach((row) => {
      row.replaceWith(...row.childNodes);
    });
  }

  function isCompactTopBar(topButtons) {
    if (!isVisible(topButtons)) {
      return false;
    }

    const buttonsRect = topButtons.getBoundingClientRect();
    const surface = getJobSurface();
    const jobId = getCurrentJobId();
    const candidates = new Set([
      document.querySelector(".job-details-jobs-unified-top-card__job-title h1"),
      getJobTitleLink(),
      ...Array.from(surface?.querySelectorAll([
        "h1",
        '[class*="job-title"]',
        jobId ? `a[href*="/jobs/view/${jobId}"]` : 'a[href*="/jobs/view/"]'
      ].join(", ")) || [])
    ]);

    return Array.from(candidates).filter(Boolean).some((title) => {
      if (!isVisible(title) || topButtons.contains(title)) {
        return false;
      }

      const titleRect = title.getBoundingClientRect();
      const verticalOverlap = Math.min(titleRect.bottom, buttonsRect.bottom)
        - Math.max(titleRect.top, buttonsRect.top);

      return verticalOverlap > Math.min(titleRect.height, buttonsRect.height) * 0.25;
    });
  }

  function updateDescriptionButtonVisibility(topButtons) {
    const descriptionButton = topButtons?.querySelector(
      `[data-ljtc-action="${DESCRIPTION_ACTION_ID}"]`
    );
    const chatGptButton = topButtons?.querySelector(
      `[data-ljtc-action="${CHATGPT_ACTION_ID}"]`
    );
    const hidden = isCompactTopBar(topButtons);

    if (descriptionButton) {
      descriptionButton.hidden = hidden;
    }

    if (chatGptButton) {
      chatGptButton.hidden = hidden;
    }

    const sheetsButton = topButtons?.querySelector(`[data-ljtc-action="${SHEETS_ACTION_ID}"]`);
    if (sheetsButton) sheetsButton.hidden = hidden;
  }

  function createPanelControls() {
    const controls = document.createElement("div");
    controls.className = "ljtc-panel-controls";
    const settings = createJobControl("ljtc-open-settings", "", "ljtc-copy-button--settings", async () => {
      try {
        const response = await chrome.runtime.sendMessage({ type: "LJTC_OPEN_POPUP" });
        if (response?.ok) return;
      } catch { /* The toolbar icon remains available if the popup API fails. */ }
      settings.title = "Could not open settings. Click the extension icon in the browser toolbar.";
    });
    settings.title = "Open extension settings";
    settings.setAttribute("aria-label", settings.title);
    controls.appendChild(settings);

    if (typeof LjtcAssessmentUI !== "undefined") {
      const filter = createJobControl("ljtc-toggle-score-filter", "", "ljtc-copy-button--score-filter",
        () => LjtcAssessmentUI.toggleFilter());
      filter.setAttribute("role", "switch");
      filter.setAttribute("aria-label", "Скрывать вакансии ниже порога");
      filter.setAttribute("aria-checked", "false");
      filter.hidden = true;
      controls.appendChild(filter);

      const assess = createJobControl("ljtc-assess-page", "Оценить страницу", "ljtc-copy-button--assess",
        () => LjtcAssessmentUI.start());
      assess.title = "Оценить все вакансии на текущей странице результатов";
      assess.hidden = true;
      controls.appendChild(assess);
    }
    return controls;
  }

  function updateCompactJobPane(topButtons) {
    const pane = topButtons?.closest('[data-component-type="LazyColumn"]');
    const title = pane && getJobTitleLink();
    const header = title && Array.from(pane.children).find(child => child.contains(title) && child.contains(topButtons));
    const action = header && typeof LjtcTraversal !== "undefined" && LjtcTraversal.hasResultsList(document)
      && (header.querySelector(JOB_ACTIONS_SELECTOR) || header.querySelector('[componentkey*="ApplicationStatus"]')
        || LjtcTraversal.appliedStatus(pane));
    const hideSummary = action && topButtons.dataset.ljtcPlacement === "sdui-top-actions"
      && !topButtons.contains(title)
      && Boolean(topButtons.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING);
    const blocks = new Set();
    if (action) {
      // Start at the title below the toolbar, preserving earlier company content.
      let firstHidden = hideSummary ? title : action;
      while (firstHidden.parentElement !== pane && !firstHidden.parentElement.contains(topButtons)
        && (hideSummary ? !firstHidden.previousElementSibling : !firstHidden.parentElement.contains(title))) {
        firstHidden = firstHidden.parentElement;
      }
      blocks.add(firstHidden);
      for (let node = firstHidden; node !== pane; node = node.parentElement) {
        for (let sibling = node.nextElementSibling; sibling; sibling = sibling.nextElementSibling) blocks.add(sibling);
      }
    }
    if (Array.from(blocks).some(block => block.contains(topButtons) || (!hideSummary && block.contains(title)))) blocks.clear();
    const nextPane = blocks.size ? pane : null;
    if (compactJobPane !== nextPane) compactJobPane?.classList.remove("ljtc-compact-job-pane");
    for (const block of compactJobBlocks) {
      if (!blocks.has(block)) block.classList.remove("ljtc-compact-job-hidden");
    }
    nextPane?.classList.add("ljtc-compact-job-pane");
    for (const block of blocks) block.classList.add("ljtc-compact-job-hidden");
    if (nextPane && nextPane !== compactJobPane) nextPane.scrollTop = 0;
    compactJobPane = nextPane;
    compactJobBlocks = blocks;
  }

  function createTopButtonWrapper() {
    const descriptionButton = createCopyButton(
      "Copy description",
      DESCRIPTION_BUTTON_CLASS,
      DESCRIPTION_ACTION_ID,
      buildDescriptionClipboardText
    );
    const chatGptButton = createChatGptButton();
    const wrapper = document.createElement("div");
    wrapper.className = "ljtc-top-button-wrapper";
    wrapper.dataset.ljtcRunId = RUN_ID;
    wrapper.appendChild(createPanelControls());
    wrapper.appendChild(descriptionButton);
    wrapper.appendChild(chatGptButton);
    wrapper.appendChild(createHideAllButton());
    wrapper.appendChild(createDismissJobButton());
    wrapper.appendChild(createSheetsButton());
    const navigation = document.createElement("div");
    navigation.className = "ljtc-job-navigation";
    navigation.appendChild(createJobControl("ljtc-previous-job", "Previous", "ljtc-copy-button--previous", () => navigateJob(-1)));
    navigation.appendChild(createJobControl("ljtc-apply-job", "Apply", "ljtc-copy-button--apply", () => getNativeApplyButton()?.click()));
    navigation.appendChild(createJobControl("ljtc-next-job", "Next", "ljtc-copy-button--next", () => navigateJob(1)));
    wrapper.appendChild(navigation);
    const assessmentStatus = document.createElement("p");
    assessmentStatus.className = "ljtc-panel-assessment-status";
    assessmentStatus.setAttribute("role", "status");
    wrapper.appendChild(assessmentStatus);
    return wrapper;
  }

  function resetPinnedJobToolbar() {
    if (!pinnedJobToolbar) return;
    pinnedJobToolbar.header?.classList.remove("ljtc-pinned-job-header");
    pinnedJobToolbar.header?.style.removeProperty("--ljtc-job-header-offset");
    pinnedJobToolbar.slot?.remove();
    pinnedJobToolbar.host.remove();
    pinnedJobToolbar = null;
  }

  function positionPinnedJobToolbar(toolbar) {
    const rect = toolbar.ready && toolbar.pane.isConnected && toolbar.pane.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      toolbar.rect = rect;
    }
    const bounds = toolbar.rect;
    for (const key of ["left", "top", "width", "height"]) {
      const value = `${bounds[key]}px`;
      if (toolbar.host.style[key] !== value) toolbar.host.style[key] = value;
    }
    const top = Math.round(toolbar.rect.height * 0.39);
    if (toolbar.wrapper.style.top !== `${top}px`) toolbar.wrapper.style.top = `${top}px`;
    if (!toolbar.ready || !toolbar.slot?.isConnected
      || toolbar.pane.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;

    const height = `${toolbar.wrapper.offsetHeight}px`;
    if (toolbar.slot.style.height !== height) toolbar.slot.style.height = height;
    const slotTop = toolbar.slot.getBoundingClientRect().top;
    const offset = toolbar.offset + Math.round(toolbar.rect.top + top - slotTop);
    if (offset !== toolbar.offset) {
      toolbar.header.style.setProperty("--ljtc-job-header-offset", `${offset}px`);
      toolbar.offset = offset;
    }
  }

  function updatePinnedJobToolbar(topButtons) {
    const title = compactJobPane && getJobTitleLink();
    const id = getCurrentJobId();
    if (topButtons?.dataset.ljtcPlacement !== "sdui-top-actions" || !compactJobPane?.contains(topButtons)
      || !title || (id && getLinkedJobId(title) !== id)) {
      if (pinnedJobToolbar) {
        pinnedJobToolbar.ready = false;
        pinnedJobToolbar.host.classList.add("ljtc-job-pane-loading");
        positionPinnedJobToolbar(pinnedJobToolbar);
      }
      return Boolean(pinnedJobToolbar);
    }

    const pane = compactJobPane;
    if (!pinnedJobToolbar) {
      const rect = pane.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      const host = document.createElement("div");
      host.className = "ljtc-pinned-job-toolbar";
      const wrapper = createTopButtonWrapper();
      host.appendChild(wrapper);
      // Match the native column when covering its loading placeholders.
      for (let node = pane; node; node = node.parentElement) {
        const color = window.getComputedStyle(node).backgroundColor;
        if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") {
          host.style.setProperty("--ljtc-job-pane-background", color);
          break;
        }
      }
      pinnedJobToolbar = { host, wrapper, pane, rect, ready: true, path: location.pathname, scope: linkedInResultsScope(location.href) };
      wrapper.addEventListener("click", (event) => {
        const action = event.target.closest?.("[data-ljtc-action]")?.dataset.ljtcAction;
        if (![DESCRIPTION_ACTION_ID, CHATGPT_ACTION_ID, SHEETS_ACTION_ID, DISMISS_ACTION_ID, "ljtc-apply-job"].includes(action)) return;
        const title = getJobTitleLink();
        const id = getCurrentJobId();
        if (pinnedJobToolbar?.ready && pinnedJobToolbar.header?.contains(title) && (!id || getLinkedJobId(title) === id)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
      document.body.appendChild(host);
    }
    const toolbar = pinnedJobToolbar;
    toolbar.pane = pane;
    toolbar.scope = linkedInResultsScope(location.href);
    toolbar.ready = true;
    toolbar.host.classList.remove("ljtc-job-pane-loading");
    if (toolbar.slot?.parentElement !== topButtons) {
      toolbar.header?.classList.remove("ljtc-pinned-job-header");
      toolbar.header?.style.removeProperty("--ljtc-job-header-offset");
      toolbar.slot?.remove();
      toolbar.slot = document.createElement("div");
      toolbar.slot.className = "ljtc-pinned-job-slot";
      topButtons.appendChild(toolbar.slot);
      toolbar.header = Array.from(pane.children).find(node => node.contains(toolbar.slot));
      toolbar.header.classList.add("ljtc-pinned-job-header");
      toolbar.offset = 0;
    }
    const dismiss = toolbar.wrapper.querySelector(`[data-ljtc-action="${DISMISS_ACTION_ID}"]`);
    updateDismissJobButton(dismiss);
    updateJobControls(toolbar.wrapper);
    positionPinnedJobToolbar(toolbar);
    return true;
  }

  function insertTopButton() {
    const topButtons = getTopButtons();
    updateCompactJobPane(topButtons);
    if (pinnedJobToolbar && (pinnedJobToolbar.path !== location.pathname
      || (!LjtcTraversal.hasResultsList(document) && pinnedJobToolbar.scope !== linkedInResultsScope(location.href)))) {
      resetPinnedJobToolbar();
    }
    const pinned = updatePinnedJobToolbar(topButtons);
    document.querySelectorAll(".ljtc-top-button-wrapper").forEach((wrapper) => {
      if (wrapper !== pinnedJobToolbar?.wrapper && (pinned || !topButtons?.contains(wrapper))) wrapper.remove();
    });
    if (pinned || !topButtons) return;

    const existingWrapper = topButtons.querySelector(".ljtc-top-button-wrapper");
    if (existingWrapper?.dataset.ljtcRunId === RUN_ID) {
      const dismissButton = topButtons.querySelector(`[data-ljtc-action="${DISMISS_ACTION_ID}"]`);
      if (dismissButton) updateDismissJobButton(dismissButton);
      updateJobControls(existingWrapper);
      updateDescriptionButtonVisibility(topButtons);
      return;
    }
    existingWrapper?.remove();
    const wrapper = createTopButtonWrapper();
    const share = topButtons.querySelector(SHARE_SELECTOR);
    if (share) {
      share.insertAdjacentElement("afterend", wrapper);
    } else if (["job-actions", "sdui-top-actions"].includes(topButtons.dataset.ljtcPlacement)) {
      topButtons.appendChild(wrapper);
    } else {
      topButtons.insertBefore(wrapper, topButtons.firstChild);
    }

    updateJobControls(wrapper);
    updateDescriptionButtonVisibility(topButtons);
  }

  function enhanceLinkedInJob() {
    if (!isJobsPage() || !document.documentElement) {
      resetPinnedJobToolbar();
      return 0;
    }

    ensureStyles();
    if (settingsLoaded) removeAppliedJobCards();
    removeLegacyHeaderButton();
    insertTopButton();
    scheduleDismissAppliedModal();

    return document.querySelectorAll(`button[data-ljtc-run-id="${RUN_ID}"]`).length;
  }

  function isPostApplyModalText(text) {
    const hasPostApplyTitle = /Added to your applied jobs/i.test(text)
      || /Your application was sent to\b/i.test(text);
    const hasPostApplyContext = /Next,\s*continue your search/i.test(text)
      || /Applied"?\s+tab of My Jobs/i.test(text)
      || /There are more jobs similar to this one/i.test(text);

    return hasPostApplyTitle && hasPostApplyContext;
  }

  function getAppliedModalRoots() {
    const shadowRoot = document.getElementById("interop-outlet")?.shadowRoot;
    return shadowRoot ? [document, shadowRoot] : [document];
  }

  function getAppliedModalCloseButton(modal) {
    const closeButton = modal.querySelector([
      'button[aria-label="Dismiss"]',
      'button[aria-label="Close"]',
      'button[data-test-modal-close-btn]',
      ".artdeco-modal__dismiss"
    ].join(", "));

    if (closeButton) {
      return closeButton;
    }

    return Array.from(modal.querySelectorAll("button"))
      .find((button) => /^Not now$/i.test(getVisibleText(button)));
  }

  function dismissAppliedModal() {
    if (!autoDismissAppliedModal || !isJobsPage()) {
      return 0;
    }

    const selector = [
      "dialog",
      '[role="dialog"]',
      '[aria-modal="true"]',
      ".artdeco-modal",
      ".artdeco-modal-overlay"
    ].join(", ");
    const modals = getAppliedModalRoots().flatMap((root) => Array.from(root.querySelectorAll(selector)));
    const clickedButtons = new Set();
    let dismissedCount = 0;

    modals.forEach((modal) => {
      if (!isVisible(modal)) {
        return;
      }

      const modalText = normalizeText(modal.innerText || modal.textContent || "");

      if (!isPostApplyModalText(modalText)) {
        return;
      }

      const closeButton = getAppliedModalCloseButton(modal);

      if (closeButton && !closeButton.disabled
        && closeButton.getAttribute("aria-disabled") !== "true"
        && isVisible(closeButton) && !clickedButtons.has(closeButton)) {
        clickedButtons.add(closeButton);
        closeButton.click();
        dismissedCount += 1;
      }
    });

    return dismissedCount;
  }

  function scheduleDismissAppliedModal() {
    // MutationObserver runs before rendering; a timer lets the confirmation flash.
    dismissAppliedModal();
  }

  function scheduleEnhance(delay = 50) {
    if (enhanceTimer) {
      return;
    }

    enhanceTimer = window.setTimeout(() => {
      enhanceTimer = null;
      enhanceLinkedInJob();
    }, delay);
  }

  function scheduleViewportUpdate() {
    if (viewportUpdateFrame) {
      return;
    }

    viewportUpdateFrame = window.requestAnimationFrame(() => {
      viewportUpdateFrame = null;
      if (pinnedJobToolbar) {
        positionPinnedJobToolbar(pinnedJobToolbar);
        return;
      }
      document
        .querySelectorAll(`[data-ljtc-action="${DESCRIPTION_ACTION_ID}"]`)
        .forEach((button) => {
          updateDescriptionButtonVisibility(button.closest(".ljtc-top-button-wrapper")?.parentElement);
        });
    });
  }

  function startRetryWindow() {
    if (!isJobsPage()) {
      return;
    }

    retryDeadline = Date.now() + 12000;
    enhanceLinkedInJob();

    if (retryTimer) {
      return;
    }

    retryTimer = window.setInterval(() => {
      if (!isJobsPage() || Date.now() > retryDeadline) {
        window.clearInterval(retryTimer);
        retryTimer = null;
        return;
      }

      scheduleEnhance(0);
    }, 500);
  }

  function handleUrlChange() {
    if (location.href === lastUrl) {
      return;
    }

    lastUrl = location.href;
    updateCompactJobPane(null);
    if (!isJobsPage()) resetPinnedJobToolbar();
    startRetryWindow();
  }

  function patchHistoryMethod(methodName) {
    const original = history[methodName];

    history[methodName] = function patchedHistoryMethod(...args) {
      const result = original.apply(this, args);
      window.setTimeout(handleUrlChange, 0);
      return result;
    };
  }

  patchHistoryMethod("pushState");
  patchHistoryMethod("replaceState");

  function getStorageArea() {
    return chrome.storage?.sync || chrome.storage?.local || null;
  }

  async function loadSettings() {
    const storage = getStorageArea();

    if (!storage) {
      return;
    }

    try {
      const settings = await storage.get({
        [AUTO_DISMISS_APPLIED_MODAL_KEY]: false,
        [HIDE_APPLIED_JOBS_KEY]: true
      });

      applySettings(settings);
    } catch (error) {
      autoDismissAppliedModal = false;
    }
  }

  function applySettings(settings) {
    if (Object.hasOwn(settings, AUTO_DISMISS_APPLIED_MODAL_KEY)) {
      autoDismissAppliedModal = Boolean(settings[AUTO_DISMISS_APPLIED_MODAL_KEY]);
      scheduleDismissAppliedModal(0);
    }
    if (Object.hasOwn(settings, HIDE_APPLIED_JOBS_KEY)) {
      hideAppliedJobs = settings[HIDE_APPLIED_JOBS_KEY] !== false;
      startRetryWindow();
    }
  }

  function watchSettings() {
    chrome.storage?.onChanged?.addListener((changes, areaName) => {
      const storageArea = chrome.storage?.sync ? "sync" : "local";
      if (areaName !== storageArea) return;
      const settings = {};
      for (const key of [AUTO_DISMISS_APPLIED_MODAL_KEY, HIDE_APPLIED_JOBS_KEY]) {
        if (changes[key]) settings[key] = changes[key].newValue;
      }
      applySettings(settings);
    });
  }

  window.addEventListener("popstate", handleUrlChange);
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    updateCompactJobPane(null);
    startRetryWindow();
  });
  window.addEventListener("scroll", scheduleViewportUpdate, true);
  window.addEventListener("resize", scheduleViewportUpdate);
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "LJTC_MCP_ACTION") {
      if (sender.id !== chrome.runtime.id) return false;
      executeMcpAction(message).then(sendResponse, () => sendResponse({ ok: false, code: "RESULT_UNKNOWN" }));
      return true;
    }
    if (message?.type === SETTINGS_UPDATED_MESSAGE) {
      applySettings(message.settings || {});
      sendResponse({
        ok: true
      });
      return false;
    }

    if (message?.type !== "LJTC_REFRESH_BUTTONS") {
      return false;
    }

    startRetryWindow();

    window.setTimeout(() => {
      sendResponse({
        isJobsPage: isJobsPage(),
        buttonCount: enhanceLinkedInJob()
      });
    }, 50);

    return true;
  });

  const observer = new MutationObserver((mutations) => {
    if (isJobsPage()) {
      observeAppliedModalRoots();
      if (mutations.some((mutation) => mutation.type !== "attributes" || ["aria-label", "disabled"].includes(mutation.attributeName))) {
        // Mutation observers run before paint. Keep the native pane and the
        // extension's compact layout from appearing in separate frames.
        enhanceLinkedInJob();
      } else {
        scheduleDismissAppliedModal();
      }
    }
  });
  const observedAppliedModalRoots = new WeakSet();

  function observeAppliedModalRoots() {
    let addedRoot = false;
    getAppliedModalRoots().forEach((root) => {
      if (observedAppliedModalRoots.has(root)) return;

      observer.observe(root.documentElement || root, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["open", "aria-hidden", "class", "style", "aria-label", "disabled"]
      });
      observedAppliedModalRoots.add(root);
      addedRoot = true;
    });
    if (addedRoot) scheduleDismissAppliedModal();
  }

  observeAppliedModalRoots();
  window.setInterval(() => {
    handleUrlChange();
    // Attaching a shadow root itself does not produce a document mutation.
    observeAppliedModalRoots();
  }, 1000);
  watchSettings();
  enhanceLinkedInJob();

  loadSettings().finally(() => {
    settingsLoaded = true;
    startRetryWindow();
    scheduleDismissAppliedModal(0);
  });
})();

import highlight from "./highlight.js";
import { waitForPopupFrame, closePopup } from "./whatfix.js";

// Whatfix Self Help widget helpers. The widget renders inside a shadow DOM, so
// everything here goes through Playwright locators (which pierce shadow roots)
// rather than document.querySelectorAll.

// Most specific first: the broad _wf_fab match can also hit other Whatfix
// widgets (e.g. the Task List), so it is only the last resort.
const SELF_HELP_BUTTONS = [
  "#_wfx_fab",
  'div._wf_fab_expand_container[role="button"]',
  '[aria-label="Open Assistant"]',
  '[aria-label*="self help" i]',
  '[class*="_wf_fab"]',
];
export const SELF_HELP_BUTTON = SELF_HELP_BUTTONS.join(", ");
export const SELF_HELP_SEARCH =
  'textarea#_wf_explorer-search, input#_wf_explorer-search, [class*="_wf_"] input[type="search"], [class*="_wf_"] textarea, [class*="_wf_"] input[placeholder*="search" i]';
const CONTENT_CARD = '[data-testid^="content-card-box"]';
const CONTENT_CARD_TITLE = '[data-testid^="content-card-title"]';

// First visible element for a selector, in the page or any frame
export async function findVisible(page, selector, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    for (const frame of page.frames()) {
      const locator = frame.locator(selector);
      const count = await locator.count().catch(() => 0);
      for (let i = 0; i < count; i++) {
        if (await locator.nth(i).isVisible().catch(() => false)) return locator.nth(i);
      }
    }
    await page.waitForTimeout(500);
  }
  return null;
}

// Lists Whatfix Self Help elements on screen, for the log when something is missing
export async function selfHelpInventory(page) {
  const items = [];
  for (const frame of page.frames()) {
    const found = await frame
      .evaluate(() =>
        [...document.querySelectorAll('[class*="_wf_"], [id^="_wf_"], [data-testid]')]
          .filter((el) => el.getBoundingClientRect().width)
          .slice(0, 25)
          .map((el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.dataset.testid ? `[data-testid=${el.dataset.testid}]` : ""} ${(el.getAttribute("aria-label") || "").slice(0, 30)}`)
      )
      .catch(() => []);
    items.push(...found);
  }
  return items.join(" | ") || "none";
}

// Closes every Whatfix popup on the page, one after another. The home page can
// show more than one (e.g. a welcome popup and then a carousel), and any of
// them can sit on top of the Self Help button.
export async function closeAllPopups(page, log, { firstWait = 8000, max = 5 } = {}) {
  let closed = 0;
  for (let i = 0; i < max; i++) {
    const popup = await waitForPopupFrame(page, { timeout: i === 0 ? firstWait : 4000 });
    if (!popup || !(await closePopup(popup, { page }))) break;
    closed++;
    log?.("INFO", "Closed a Whatfix popup on the page.");
    await page.waitForTimeout(1000);
  }
  return closed;
}

export async function openSelfHelp(page, log) {
  let selfHelpBtn = null;
  for (const selector of SELF_HELP_BUTTONS) {
    selfHelpBtn = await findVisible(page, selector, selector === SELF_HELP_BUTTONS[0] ? 15000 : 2000);
    if (selfHelpBtn) break;
  }
  if (!selfHelpBtn) {
    log("INFO", `Whatfix elements on screen: ${await selfHelpInventory(page)}`);
    throw new Error("Self Help button not found.");
  }
  await highlight(page, selfHelpBtn);
  await selfHelpBtn.click();
  log("PASSED", "Opened the Self Help widget.");
  await page.waitForTimeout(2000);
}

// Reads the visible Self Help cards as { title, type } in display order, e.g.
// { title: "Write a request", type: "Flow" }. Scrolls the list to load more.
export async function listSelfHelpItems(page, { limit = Infinity, scrolls = 15 } = {}) {
  const items = new Map();
  let unchanged = 0;
  for (let round = 0; round < scrolls && items.size < limit && unchanged < 3; round++) {
    const before = items.size;
    // One call per frame: reading cards one by one is very slow with slowMo on
    for (const frame of page.frames()) {
      const cards = await frame
        .locator(CONTENT_CARD)
        .evaluateAll(
          (els, titleSel) =>
            els
              .filter((el) => el.getBoundingClientRect().height > 0)
              .map((el) => ({
                text: el.innerText.replace(/\s+/g, " ").trim(),
                title: (el.querySelector(titleSel)?.innerText || "").replace(/\s+/g, " ").trim(),
              })),
          CONTENT_CARD_TITLE
        )
        .catch(() => []);
      for (const { text, title: cardTitle } of cards) {
        const title = cardTitle || text;
        if (!title || items.has(title)) continue;
        const type = text.startsWith(title) ? text.slice(title.length).trim() : "";
        items.set(title, { title, type });
      }
    }
    unchanged = items.size === before ? unchanged + 1 : 0;
    const firstCard = await findVisible(page, CONTENT_CARD, 1000);
    const box = firstCard && (await firstCard.boundingBox().catch(() => null));
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 800);
    await page.waitForTimeout(800);
  }
  return [...items.values()].slice(0, limit);
}

// Searches Self Help for a flow by name and clicks the card whose title matches it.
export async function openFlowFromSelfHelp(page, flowName, log) {
  await openSelfHelp(page, log);

  let search = await findVisible(page, SELF_HELP_SEARCH);
  if (!search) {
    // Something else may have opened instead; close it and try once more
    log("INFO", "Self Help search box not showing; closing what opened and clicking the Self Help button again.");
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(1000);
    await openSelfHelp(page, log);
    search = await findVisible(page, SELF_HELP_SEARCH);
  }
  if (!search) {
    log("INFO", `Whatfix elements on screen: ${await selfHelpInventory(page)}`);
    throw new Error("Self Help search box not found.");
  }
  await search.click();
  await search.fill("");
  await search.type(flowName, { delay: 50 });
  log("PASSED", `Typed "${flowName}" into the Self Help search.`);
  await page.waitForTimeout(3000);

  // Pick the card whose title matches the flow name
  const wanted = flowName.toLowerCase().replace(/[?]/g, "").trim();
  let lastListed = "";
  const start = Date.now();
  while (Date.now() - start < 15000) {
    for (const frame of page.frames()) {
      const cards = frame.locator(CONTENT_CARD);
      const count = await cards.count().catch(() => 0);
      const titles = [];
      for (let i = 0; i < count; i++) {
        const card = cards.nth(i);
        if (!(await card.isVisible().catch(() => false))) continue;
        const title = ((await card.locator(CONTENT_CARD_TITLE).first().innerText().catch(() => "")) || (await card.innerText())).trim();
        titles.push(title);
        if (title.toLowerCase().replace(/[?]/g, "").trim() === wanted) {
          await highlight(page, card);
          await card.click();
          log("PASSED", `Clicked Self Help result "${title}".`);
          return;
        }
      }
      const listed = titles.map((t) => `"${t}"`).join(", ");
      if (titles.length && listed !== lastListed) {
        log("INFO", `Self Help results: ${listed}`);
        lastListed = listed;
      }
    }
    // The results list can be longer than what's rendered; scroll it to load more
    await page.mouse.move(960, 600);
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(1000);
  }
  await page.screenshot({ path: `reports/${flowName.replace(/\W+/g, "_")}_selfhelp.png` }).catch(() => {});
  throw new Error(`"${flowName}" not found in Self Help results.`);
}

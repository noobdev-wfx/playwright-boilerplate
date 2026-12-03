import launchBrowserWithExtension from "../../utils/browser.js";
import createLogger from "../../utils/logger.js";
import renameVideoFile from "../../utils/videoHelper.js";
import createHtmlReporter from "../../utils/htmlReporter.js";
import { coupaUrl, loginIfNeeded, runFlow, autoStep, stopBeforeCommit } from "../../utils/whatfix.js";
import { closeAllPopups, openSelfHelp, listSelfHelpItems, openFlowFromSelfHelp } from "../../utils/selfHelp.js";

// Opens the Self Help widget, reads the first N flows it lists (20 by default),
// then opens each one from Self Help and walks it end to end with no
// flow-specific code: "Click X" steps click the element named X, other steps
// use Next or act on the element the tooltip points at. A flow stops (and
// passes) before any step that would submit, approve, delete or pay, so the
// test never changes real records.
//
// Run with:   node tests/Flows/SelfHelpFlows.js [how many flows] [part of a flow name]
//   e.g.      node tests/Flows/SelfHelpFlows.js 5
//             node tests/Flows/SelfHelpFlows.js 20 approve

const homepageUrl = coupaUrl("/user/home");
const LIMIT = Number(process.argv[2]) || 20;
const ONLY = process.argv[3]?.toLowerCase();

const stepActions = [stopBeforeCommit, autoStep];

function makeLog(name) {
  const logger = createLogger(name);
  const reporter = createHtmlReporter(name);
  const log = (status, message) => {
    logger.log(`[${status}] ${message}`);
    reporter.log(status, message);
  };
  return { log, logger, reporter };
}

// Opens a browser on the Coupa home page, logged in, with every popup closed
async function openHome(log) {
  const context = await launchBrowserWithExtension();
  const page = context.pages()[0] || (await context.newPage());
  log("INFO", `Navigating to Coupa home page: ${homepageUrl}`);
  await page.goto(homepageUrl, { waitUntil: "domcontentloaded" });
  await loginIfNeeded(page, context, homepageUrl, log);
  await closeAllPopups(page, log);
  return { context, page };
}

async function finish({ name, log, logger, reporter, context, page, failed }) {
  log(failed ? "FAILED" : "PASSED", `${name} ${failed ? "failed" : "completed successfully"}.`);
  if (page) {
    const savedPath = await renameVideoFile(page, name).catch(() => null);
    if (savedPath) log("INFO", `Video saved as: ${savedPath}`);
  }
  logger.close();
  reporter.generateHtmlReport();
  if (page) await page.close().catch(() => {});
  if (context) await context.close().catch(() => {});
}

// Test 0: Self Help opens and lists flows. Returns the flow titles to test.
async function listFlows() {
  const name = "SelfHelp_00_Flow_List";
  const { log, logger, reporter } = makeLog(name);
  let context, page;
  let failed = false;
  let flows = [];
  try {
    ({ context, page } = await openHome(log));
    await openSelfHelp(page, log);
    const items = await listSelfHelpItems(page, { limit: 200 });
    log("INFO", `Self Help lists ${items.length} item(s): ${items.map((i) => `"${i.title}" (${i.type || "?"})`).join(", ")}`);
    flows = items.filter((i) => /^flow$/i.test(i.type)).map((i) => i.title);
    if (ONLY) flows = flows.filter((t) => t.toLowerCase().includes(ONLY));
    flows = flows.slice(0, LIMIT);
    if (!flows.length) throw new Error("Self Help lists no flows.");
    log("PASSED", `Testing the first ${flows.length} flow(s): ${flows.map((t) => `"${t}"`).join(", ")}`);
    if (flows.length < LIMIT && !ONLY) log("INFO", `Self Help has only ${flows.length} flow(s), fewer than ${LIMIT}.`);
  } catch (err) {
    log("FAILED", `Could not read the Self Help list: ${err.message}`);
    failed = true;
  } finally {
    await finish({ name, log, logger, reporter, context, page, failed });
  }
  return flows;
}

async function testFlow(flowName, index) {
  const slug = flowName.replace(/\W+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50);
  const name = `SelfHelp_${String(index).padStart(2, "0")}_${slug}`;
  const { log, logger, reporter } = makeLog(name);
  let context, page;
  let failed = false;
  try {
    log("INFO", `Flow ${index}: "${flowName}"`);
    ({ context, page } = await openHome(log));
    await openFlowFromSelfHelp(page, flowName, log);
    if (!(await runFlow(page, log, { stepActions, screenshotName: name }))) failed = true;
    log("INFO", `Page URL at the end: ${page.url()}`);
  } catch (err) {
    log("FAILED", `Test case failed with error: ${err.message}`);
    failed = true;
  } finally {
    await finish({ name, log, logger, reporter, context, page, failed });
  }
  return !failed;
}

(async () => {
  const flows = await listFlows();
  let anyFailed = flows.length === 0;
  for (let i = 0; i < flows.length; i++) {
    if (!(await testFlow(flows[i], i + 1))) anyFailed = true;
  }
  if (anyFailed) process.exitCode = 1;
})();

import launchBrowserWithExtension from "../../utils/browser.js";
import createLogger from "../../utils/logger.js";
import renameVideoFile from "../../utils/videoHelper.js";
import createHtmlReporter from "../../utils/htmlReporter.js";
import {
  coupaUrl,
  loginIfNeeded,
  waitForPopupFrame,
  closePopup,
  runFlow,
  clickFirstVisible,
  clickQuotedButton,
  catalogSearchSteps,
  commodityDropdownSteps,
} from "../../utils/whatfix.js";
import { openFlowFromSelfHelp } from "../../utils/selfHelp.js";

// Home > Self Help widget > search flow by name > open it > run it end to end
// Run one flow only with: node tests/Flows/FlowsById.js <part of case name>
//   e.g. node tests/Flows/FlowsById.js expense

const homepageUrl = coupaUrl("/user/home");

const TEST_CASES = [
  {
    name: "Flow_Create_Expense_Report",
    flowId: "d8ddcaf6-3540-46c1-929b-524387204faf",
    flowName: "Create an Expense Report - Out of Pocket",
    stepActions: [
      {
        title: /click the travel & expenses/i,
        description: "opened Expenses in the top menu",
        run: (page) => clickFirstVisible(page, [page.getByRole("link", { name: /^\s*expenses\s*$/i })]),
      },
      clickQuotedButton,
    ],
  },
  {
    name: "Flow_View_Request_Approvers",
    flowId: "50670edf-16af-4d81-81e4-b8277367899a",
    flowName: "View approvers assigned to a request",
    stepActions: [clickQuotedButton],
  },
  {
    name: "Flow_Create_Catalog_Purchase_Request",
    flowId: "5d38311d-50a1-4fd2-b261-cbc1d16dc4d1",
    flowName: "Create Catalog Item Purchase Request",
    stepActions: [...catalogSearchSteps("laptop"), clickQuotedButton],
  },
  {
    name: "Flow_Change_Password_Manual",
    flowId: "unknown", // give me the real ID and I'll fill this in
    flowName: "How to Change your Password (Manual)",
    stepActions: [
      {
        title: /click on the user icon/i,
        description: "clicked the user avatar icon",
        run: (page) =>
          clickFirstVisible(page, [
            page.locator('[aria-label*="user" i] img, [class*="avatar" i], [class*="user-icon" i]'),
            page.getByText(/^\s*AM\s*$/), // initials shown in the avatar circle
          ]),
      },
      clickQuotedButton,
    ],
  },
  {
    name: "Flow_Request_Non_Catalog_Item",
    flowId: "unknown", // give me the real ID and I'll fill this in
    flowName: "How to Request a non catalogue item",
    stepActions: [
      {
        title: /click here\.?\s*let us guide you/i,
        description: 'clicked "Not sure? Let us guide you"',
        run: (page) => clickFirstVisible(page, [page.getByText(/let us guide you/i)]),
      },
      {
        title: /click here to skip writing a request/i,
        description: 'clicked "Skip to write a request"',
        run: (page) => clickFirstVisible(page, [page.getByText(/skip to write a request/i)]),
      },
      ...commodityDropdownSteps("Services"),
      clickQuotedButton,
    ],
  },
];

async function runCase({ name, flowId, flowName, stepActions }) {
  const logger = createLogger(name);
  const reporter = createHtmlReporter(name);
  const log = (status, message) => {
    logger.log(`[${status}] ${message}`);
    reporter.log(status, message);
  };

  let context, page;
  let testFailed = false;

  try {
    log("INFO", `Flow: "${flowName}" (${flowId})`);
    context = await launchBrowserWithExtension();
    page = context.pages()[0] || (await context.newPage());

    log("INFO", `Navigating to Coupa home page: ${homepageUrl}`);
    await page.goto(homepageUrl, { waitUntil: "domcontentloaded" });
    await loginIfNeeded(page, context, homepageUrl, log);

    // The home page welcome popup can cover the Self Help button
    const homePopup = await waitForPopupFrame(page, { timeout: 8000 });
    if (homePopup && (await closePopup(homePopup))) {
      log("INFO", "Closed the home page Whatfix popup.");
      await page.waitForTimeout(1000);
    }

    await openFlowFromSelfHelp(page, flowName, log);

    if (!(await runFlow(page, log, { stepActions, screenshotName: name }))) {
      testFailed = true;
    }
    log("INFO", `Page URL at the end: ${page.url()}`);
    await page.waitForTimeout(2000);
  } catch (err) {
    log("FAILED", `Test case failed with error: ${err.message}`);
    testFailed = true;
  } finally {
    log(testFailed ? "FAILED" : "PASSED", `${name} ${testFailed ? "failed" : "completed successfully"}.`);
    if (page) {
      const savedPath = await renameVideoFile(page, name).catch(() => null);
      if (savedPath) log("INFO", `Video saved as: ${savedPath}`);
    }
    logger.close();
    reporter.generateHtmlReport();
    if (page) await page.close();
    if (context) await context.close();
  }
  return !testFailed;
}

(async () => {
  const only = process.argv[2]?.toLowerCase();
  const cases = TEST_CASES.filter((tc) => !only || tc.name.toLowerCase().includes(only));

  let anyFailed = false;
  for (const testCase of cases) {
    if (!(await runCase(testCase))) anyFailed = true;
  }
  if (anyFailed) process.exitCode = 1;
})();

import { CYCLE } from "./cycle.ts";
import type { Lesson, Note, Product, Run } from "./types.ts";

/** Everything in this file is made up. The preview has its own fixed clock, so it looks the same every day. */
export let NOW = "2026-12-30T11:30:00Z";
/** In front of the real factory, the real time counts. */
export const setNow = (at: string) => { NOW = at; };
export const LIMITS = { month: 60, places: 3 };

export const PRODUCTS: Product[] = [
  {
    id: "notes", title: "Pocket Notes", about: "A small notes app. One web component.", askAt: 2, color: "#2563d9", budget: 22, flows: ["full", "feature", "change", "fault", "upkeep"],
    instructions: "Write for people who are not technical. Notes are private, so never put their text into a log. Prefer small changes that one person can read in five minutes.", files: [{ name: "Tone of voice.pdf", size: "240 KB" }, { name: "Interviews in November.docx", size: "1.2 MB" }],
    goal: { text: "People come back to their notes every week", metric: "People who open a note at least once a week", unit: "%", goal: 45, weeks: [31, 31, 33, 32, 35, 37, 38, 39] },
    features: [
      { id: "f1", title: "Export notes as CSV", why: "The most frequent request in November", when: "now", run: "run-1042" }, { id: "f2", title: "Share a note by link", why: "People paste screenshots of their notes", when: "now", run: "run-1049" }, { id: "f3", title: "Search inside attachments", why: "One search in five finds nothing", when: "now", run: "run-1044" },
      { id: "f4", title: "Dark mode for the reader", why: "Asked for 14 times", when: "next", run: "run-1050" }, { id: "f5", title: "Shared notebooks", why: "Comes after sharing single notes has helped", when: "next" }, { id: "f6", title: "Notes by voice", why: "An idea, no proof yet", when: "later" },
      { id: "f7", title: "Pin a note to the top", why: "Used by one person in three", when: "live", run: "run-1038" }, { id: "f8", title: "Reminders for a note", why: "Its result waits for your decision", when: "live", run: "run-1045" },
    ],
    components: [{ id: "app", repository: "example/pocket-notes", provides: ["notes-api"], uses: [], settings: ["PORT", "LOG_LEVEL"], secrets: ["DATABASE_URL"] }],
  },
  {
    id: "shop", title: "Corner Shop", about: "An online shop made of four services.", askAt: 5, color: "#b45309", budget: 28, flows: ["full", "feature", "change", "fault"],
    instructions: "Prices are stored in cents and shown with the currency. A change to orders or payments is always tested together with the storefront. Nothing is released on a Friday.", files: [{ name: "Brand guide.pdf", size: "3.4 MB" }, { name: "Shipping prices.csv", size: "18 KB" }, { name: "Support topics 2026.xlsx", size: "96 KB" }],
    goal: { text: "Fewer people leave with a full basket", metric: "Baskets that become an order", unit: "%", goal: 38, weeks: [27, 28, 28, 30, 29, 31, 31, 32] },
    features: [
      { id: "f1", title: "Show the delivery date at checkout", why: "The top question to support", when: "now", run: "run-1047" }, { id: "f2", title: "Refund part of an order", why: "Support does this by hand today", when: "now", run: "run-1046" }, { id: "f3", title: "The next problem at the basket", why: "Research found three, you choose one", when: "now", run: "run-1051" },
      { id: "f4", title: "Gift cards", why: "Stopped once because it was too large. Needs to be split", when: "next" }, { id: "f5", title: "Order again with one click", why: "One order in four repeats an older one", when: "later" },
      { id: "f6", title: "Faster order history", why: "From 3.1 to 0.6 seconds", when: "live", run: "run-1039" }, { id: "f7", title: "Discount codes with an end date", why: "Fewer mails about old codes", when: "live", run: "run-1034" },
    ],
    components: [
      { id: "storefront", repository: "example/shop-storefront", provides: [], uses: ["orders-api"], settings: ["PORT", "CURRENCY"], secrets: [] },
      { id: "orders", repository: "example/shop-orders", provides: ["orders-api"], uses: ["payments-api"], settings: ["PORT", "LOG_LEVEL"], secrets: ["DATABASE_URL"] },
      { id: "payments", repository: "example/shop-payments", provides: ["payments-api"], uses: [], settings: ["PORT"], secrets: ["DATABASE_URL", "PAYMENT_PROVIDER_KEY"] },
      { id: "mailer", repository: "example/shop-mailer", provides: [], uses: ["orders-api"], settings: ["SENDER_NAME"], secrets: ["MAIL_KEY"] },
    ],
  },
  {
    id: "atlas", title: "Bird Atlas", about: "A new product. A map of the birds people see.", askAt: 3, color: "#177a43", budget: 10, flows: ["full", "feature", "change"],
    instructions: "Think of the phone first. People use this outside, in bright light and often without a signal.", files: [{ name: "Four similar apps.md", size: "9 KB" }],
    goal: { text: "Bird watchers report what they see in under a minute", metric: "Reports each week", unit: "", goal: 200, weeks: [] },
    features: [
      { id: "f1", title: "A map with the birds near you", why: "The thinnest version that works from end to end", when: "now", run: "run-1048" }, { id: "f2", title: "Report a bird", why: "The goal hangs on it", when: "next" }, { id: "f3", title: "Photos", why: "Half of the people we asked take one", when: "later" }, { id: "f4", title: "Work without a connection", why: "Forests have no signal", when: "later" },
    ],
    components: [{ id: "web", repository: "example/bird-atlas", provides: [], uses: [], settings: ["PORT"], secrets: ["MAP_KEY"] }],
  },
];

const exportRun: Run = {
  id: "run-1042", title: "Export notes as CSV", request: "Let people download all their notes as a CSV file.", product: "notes", state: "waiting", stage: "verify", started: "2026-12-30T09:12:00Z",
  costs: { define: 0.21, plan: 0.12, build: 0.94 }, pull: 58, repairs: 1, waited: 22, question: { kind: "change", version: "a91f4c07d2e8", since: "2026-12-30T10:48:00Z" },
  requirements: {
    goal: "People can take their notes with them without asking for help.", metric: "Support requests about exports, from 14 a month to under 3. Measured by: the support inbox.",
    acceptance: [
      { id: "R1", text: "A signed-in person can download all of their own notes as one CSV file from the settings page." },
      { id: "R2", text: "The file has the columns title, text, tags, created and changed, in this order." },
      { id: "R3", text: "Commas, quotes and line breaks inside a note survive the trip into a spreadsheet." },
      { id: "R4", text: "Nobody can download the notes of another person." },
    ],
    excluded: ["Importing a CSV file", "Exports on a schedule"],
  },
  hidden: [
    { id: "H1", title: "The export holds every note", covers: ["R1"], outcome: "pass", steps: ["Sign in as anna and make 3 notes", "GET /settings/export.csv", "Expect 200 and 4 lines"] },
    { id: "H2", title: "Columns are in the agreed order", covers: ["R2"], outcome: "pass", steps: ["GET /settings/export.csv as anna", "Expect the first line: title,text,tags,created,changed"] },
    { id: "H3", title: "A note with quotes and line breaks", covers: ["R3"], outcome: "pass", steps: ["Make a note with the text: She said \"hi\", then left", "GET /settings/export.csv", "Expect \"\"hi\"\" in one quoted field"] },
    { id: "H4", title: "Another person's notes stay out", covers: ["R4"], outcome: "pass", steps: ["Make a note as ben", "GET /settings/export.csv as anna", "Expect no text of ben's note"] },
    { id: "H5", title: "Signed out means no file", covers: ["R1", "R4"], outcome: "pass", steps: ["GET /settings/export.csv without a session", "Expect a redirect to /login"] },
  ],
  plan: [{ name: "Add the export", changes: [{ component: "app", task: "Add a route that streams the person's own notes as CSV, a button on the settings page, and tests for quoting and ownership." }] }],
  changes: [{
    component: "app", version: "a91f4c07d2e8", title: "Add a CSV export of your own notes", summary: "Adds a download button to the settings page. The file is written row by row, so a large account does not fill the memory.",
    since: [{ path: "src/routes/export.ts", lines: ["-  yield stringify(await notesOf(session.person));", "+  for await (const note of notesOf(session.person)) {", "+    yield stringify([COLUMNS.map((c) => note[c])]);", "+  }"], bare: true }],
    files: [
      { path: "src/routes/export.ts", lines: ["@1", "+import { stringify } from \"../csv.ts\";", "+import { notesOf } from \"../store/notes.ts\";", "+", "+const COLUMNS = [\"title\", \"text\", \"tags\", \"created\", \"changed\"] as const;", "+", "+/** Streams the notes of the signed-in person. The id comes from the session, never from the address. */", "+export async function* exportNotes(session: Session) {", "+  yield stringify([COLUMNS]);", "+  for await (const note of notesOf(session.person)) {", "+    yield stringify([COLUMNS.map((c) => note[c])]);", "+  }", "+}"] },
      { path: "src/routes/index.ts", lines: ["@14", " route.get(\"/settings\", settings);", "-route.get(\"/settings/export\", notReady);", "+route.get(\"/settings/export.csv\", signedIn, (c) =>", "+  c.stream(exportNotes(c.session), { type: \"text/csv\", name: \"notes.csv\" }));", " route.get(\"/health\", health);"] },
      { path: "src/pages/settings.html", lines: ["@32", " <h2>Your data</h2>", "-<p>Exports are coming soon.</p>", "+<p>All of your notes in one file, for a spreadsheet or another app.</p>", "+<a class=\"button\" href=\"/settings/export.csv\">Download as CSV</a>"] },
      { path: "test/export.test.ts", lines: ["@1", "+test(\"quotes and line breaks survive\", async () => {", "+  await note(anna, { text: 'one\\n\"two\", three' });", "+  const rows = parse(await get(\"/settings/export.csv\", anna));", "+  assert.equal(rows[1].text, 'one\\n\"two\", three');", "+});"] },
    ],
  }],
  checks: [
    { name: "Tests", outcome: "pass", detail: "412 passed in a clean sandbox, in 48 s", stage: "build" },
    { name: "Hidden tests", outcome: "pass", detail: "5 of 5 passed", stage: "build" },
    { name: "No new security problem", outcome: "pass", detail: "Keys, packages and code were scanned", stage: "build" },
    { name: "Read by a second agent", outcome: "pass", detail: "1 remark, nothing that stops the work", stage: "build" },
    { name: "Existing tests are kept", outcome: "warn", detail: "test/settings.test.ts: the check for “Exports are coming soon” was removed.", stage: "build" },
    { name: "CI files are untouched", outcome: "pass", detail: "", stage: "build" },
    { name: "Pull request is ready", outcome: "pass", detail: "4 CI checks passed on this commit, no conflict", stage: "verify" },
  ],
  remarks: [{ title: "A title that starts with “=” runs as a formula", proven: true, text: "Some spreadsheets run a cell that starts with an equals sign. The reviewer's test shows such a title in the file as it was typed. It needs somebody to import a file with a harmful title, so it does not stop the work." }],
  evidence: [
    { name: "Conversation of the builder", stage: "build", size: "214 KB", print: "5b0e19aa" }, { name: "Test output", stage: "build", size: "31 KB", print: "c47d02f1" },
    { name: "Hidden test results", stage: "build", size: "6 KB", print: "09ae7734" }, { name: "Scan result", stage: "build", size: "2 KB", print: "e1186bd0" }, { name: "Findings of the reviewer", stage: "build", size: "4 KB", print: "73fc5a28" },
  ],
  log: [
    { at: "2026-12-30T09:12:00Z", stage: "define", tone: "person", text: "You started the run" },
    { at: "2026-12-30T09:17:00Z", stage: "define", tone: "work", text: "The analyst wrote 4 requirements and 5 hidden tests", cost: 0.21 },
    { at: "2026-12-30T09:31:00Z", stage: "define", tone: "person", text: "You approved the requirements" },
    { at: "2026-12-30T09:35:00Z", stage: "plan", tone: "work", text: "The planner wrote a plan with one phase", cost: 0.12 },
    { at: "2026-12-30T09:43:00Z", stage: "plan", tone: "person", text: "You approved the plan" },
    { at: "2026-12-30T10:02:00Z", stage: "build", tone: "work", text: "The builder wrote a change", cost: 0.41 },
    { at: "2026-12-30T10:06:00Z", stage: "build", tone: "fail", text: "Hidden tests: requirement R3 is not met", detail: "The builder was told the requirement, not the test." },
    { at: "2026-12-30T10:21:00Z", stage: "build", tone: "work", text: "The builder repaired it", cost: 0.38 },
    { at: "2026-12-30T10:31:00Z", stage: "build", tone: "pass", text: "All blocking checks passed", detail: "One warning and one remark to read", cost: 0.15 },
    { at: "2026-12-30T10:32:00Z", stage: "build", tone: "effect", text: "Pull request 58 opened" },
    { at: "2026-12-30T10:48:00Z", stage: "verify", tone: "hold", text: "Waits for your decision" },
  ],
};

const searchRun: Run = {
  id: "run-1044", title: "Search inside attachments", request: "Search should also find words inside attached PDF files.", product: "notes", state: "waiting", stage: "build", started: "2026-12-30T08:05:00Z", repairs: 2, waited: 31,
  costs: { define: 0.24, plan: 0.14, build: 1.32 }, question: { kind: "help", version: "3d70b8e1194c", since: "2026-12-30T10:20:00Z", title: "A hidden test still fails after two repairs", reason: "Requirement R2 is not met: a scanned PDF without any text must not break the search. The search page answered with an error in all three attempts." },
  requirements: { goal: "People find a note by what is in its attachment.", metric: "Searches without a result, from 31% to under 20%. Measured by: the product's analytics.", acceptance: [{ id: "R1", text: "Search finds words inside attached PDF files." }, { id: "R2", text: "A PDF without any text does not break the search." }, { id: "R3", text: "Results show which attachment held the word." }], excluded: ["Reading text from pictures"] },
  hidden: [
    { id: "H1", title: "A word inside a PDF is found", covers: ["R1"], outcome: "pass", steps: ["Attach a PDF with the word “lighthouse”", "GET /search?q=lighthouse", "Expect the note in the result"] },
    { id: "H2", title: "A scanned PDF does no harm", covers: ["R2"], outcome: "fail", saw: "Expected 200, got 500", steps: ["Attach a PDF that holds only a picture", "GET /search?q=anything", "Expect 200"] },
    { id: "H3", title: "The result names the file", covers: ["R3"], outcome: "pass", steps: ["GET /search?q=lighthouse", "Expect the text: tides.pdf"] },
  ],
  plan: [{ name: "Read and index attachments", changes: [{ component: "app", task: "Read the text of a PDF when it is attached, store it next to the note, and search it too." }], packages: [{ name: "pdf-text", why: "Reads the text of a PDF. It brings no other package along." }] }],
  changes: [{ component: "app", version: "3d70b8e1194c", title: "Search the text of attached PDFs", summary: "Reads the text once, when the file is attached, and keeps it next to the note.", files: [{ path: "src/search/attachments.ts", lines: ["@1", "+import { read } from \"pdf-text\";", "+", "+export async function textOf(file: Attachment) {", "+  const pages = await read(file.bytes);", "+  return pages.map((p) => p.text.trim()).join(\"\\n\");", "+}"] }] }],
  checks: [
    { name: "Tests", outcome: "pass", detail: "419 passed in a clean sandbox, in 51 s", stage: "build" },
    { name: "Hidden tests", outcome: "fail", detail: "2 of 3 passed. R2 is not met.", stage: "build" },
    { name: "Only approved packages", outcome: "pass", detail: "pdf-text, as in the plan", stage: "build" },
    { name: "No new security problem", outcome: "error", detail: "Could not check: the package database did not answer. This does not count as passed.", stage: "build" },
  ],
  evidence: [{ name: "Hidden test results", stage: "build", size: "5 KB", print: "b20c4e97" }, { name: "The product's own log", stage: "build", size: "18 KB", print: "6e81fd35" }, { name: "Conversation of the builder", stage: "build", size: "388 KB", print: "f7092b6a" }],
  log: [
    { at: "2026-12-30T08:05:00Z", stage: "define", tone: "person", text: "You started the run" },
    { at: "2026-12-30T08:11:00Z", stage: "define", tone: "work", text: "The analyst wrote 3 requirements and 3 hidden tests", cost: 0.24 },
    { at: "2026-12-30T08:30:00Z", stage: "define", tone: "person", text: "You approved the requirements" },
    { at: "2026-12-30T08:34:00Z", stage: "plan", tone: "work", text: "The planner wrote a plan with one new package", cost: 0.14 },
    { at: "2026-12-30T08:46:00Z", stage: "plan", tone: "person", text: "You approved the plan" },
    { at: "2026-12-30T09:10:00Z", stage: "build", tone: "work", text: "The builder wrote a change", cost: 0.46 },
    { at: "2026-12-30T09:15:00Z", stage: "build", tone: "fail", text: "Hidden tests: requirement R2 is not met" },
    { at: "2026-12-30T09:40:00Z", stage: "build", tone: "fail", text: "First repair: R2 is still not met", cost: 0.44 },
    { at: "2026-12-30T10:19:00Z", stage: "build", tone: "fail", text: "Second repair: R2 is still not met", cost: 0.42 },
    { at: "2026-12-30T10:20:00Z", stage: "build", tone: "hold", text: "Stopped and asked you" },
  ],
};

const deliveryRun: Run = {
  id: "run-1047", title: "Show the delivery date at checkout", request: "Tell people at checkout on which day their order arrives.", product: "shop", state: "waiting", stage: "plan", started: "2026-12-30T10:31:00Z",
  costs: { define: 0.28, plan: 0.33 }, waited: 6, question: { kind: "plan", version: "c5528ad90b16", since: "2026-12-30T11:09:00Z" },
  requirements: { goal: "People know when their order arrives before they pay.", metric: "Checkouts that are left at the last step, from 38% to under 32%. Measured by: the product's analytics.", acceptance: [{ id: "R1", text: "The checkout shows one delivery date before the payment button." }, { id: "R2", text: "Orders after 15:00 count as the next working day." }, { id: "R3", text: "The confirmation email names the same date." }], excluded: ["Choosing a delivery day"] },
  hidden: [{ id: "H1", title: "The checkout names a day", covers: ["R1"], steps: ["Fill the basket and open /checkout", "Expect a date before the button Pay"] }, { id: "H2", title: "After 15:00 the next working day counts", covers: ["R2"], steps: ["Set the time to Friday 15:01", "GET /orders/quote", "Expect the date of Tuesday"] }, { id: "H3", title: "Email and checkout agree", covers: ["R3"], steps: ["Place an order", "Expect the same date in the email"] }],
  plan: [
    { name: "Orders can tell the date", why: "First, because the other two services need it. Nothing that exists today changes.", changes: [{ component: "orders", task: "Work out the delivery date from the time of the order and the warehouse calendar, and add it to the answer as deliveryDate.", contract: "orders-api gets a new optional field" }] },
    { name: "Show it to people", why: "Both are built at the same time, tested together and approved as one set.", changes: [{ component: "storefront", task: "Show the date above the payment button." }, { component: "mailer", task: "Name the same date in the confirmation email." }] },
  ],
  checks: [{ name: "The plan fits the product", outcome: "pass", detail: "All components and contracts exist", stage: "plan" }, { name: "The order is safe", outcome: "pass", detail: "orders-api is extended before anybody uses it", stage: "plan" }],
  log: [
    { at: "2026-12-30T10:31:00Z", stage: "define", tone: "person", text: "You started the run" },
    { at: "2026-12-30T10:40:00Z", stage: "define", tone: "work", text: "The analyst wrote 3 requirements and 3 hidden tests", cost: 0.28 },
    { at: "2026-12-30T10:46:00Z", stage: "define", tone: "person", text: "You approved the requirements" },
    { at: "2026-12-30T11:08:00Z", stage: "plan", tone: "work", text: "The planner wrote a plan with two phases", cost: 0.33 },
    { at: "2026-12-30T11:09:00Z", stage: "plan", tone: "hold", text: "Waits for your decision" },
  ],
};

const shareRun: Run = {
  id: "run-1049", title: "Share a note by link", request: "I want to send a single note to somebody who has no account.", product: "notes", state: "waiting", stage: "define", started: "2026-12-30T11:11:00Z", costs: { define: 0.26 },
  question: { kind: "requirements", version: "77e0d13fa4b2", since: "2026-12-30T11:19:00Z" },
  requirements: {
    goal: "People can show one note to anybody, and take it back again.", metric: "Notes shared in a week, from a value that nobody has measured yet to 200. Measured by: the product's analytics.",
    acceptance: [{ id: "R1", text: "The owner of a note can create a link that opens it without an account." }, { id: "R2", text: "The page shows that note only, and it cannot be changed there." }, { id: "R3", text: "After the owner takes the link back, it no longer opens." }, { id: "R4", text: "Search engines are asked not to list shared notes." }],
    excluded: ["Editing together", "Links that end by themselves"],
  },
  hidden: [
    { id: "H1", title: "The link opens without an account", covers: ["R1"], steps: ["Share a note as anna", "GET the link without a session", "Expect 200 and the text of the note"] },
    { id: "H2", title: "Nothing else is visible", covers: ["R2"], steps: ["Make a second note as anna", "GET the link", "Expect no text of the second note"] },
    { id: "H3", title: "A link that was taken back", covers: ["R3"], steps: ["Take the link back as anna", "GET the link", "Expect 404"] },
    { id: "H4", title: "Not for search engines", covers: ["R4"], steps: ["GET the link", "Expect the header: x-robots-tag: noindex"] },
  ],
  checks: [{ name: "The requirements are complete", outcome: "pass", detail: "Each one has a hidden test", stage: "define" }, { name: "Hidden tests", outcome: "pass", detail: "All 4 fail on today's version, so they will notice the change", stage: "define" }],
  log: [
    { at: "2026-12-30T11:11:00Z", stage: "define", tone: "person", text: "You started the run" },
    { at: "2026-12-30T11:18:00Z", stage: "define", tone: "work", text: "The analyst wrote 4 requirements and 4 hidden tests", cost: 0.26 },
    { at: "2026-12-30T11:19:00Z", stage: "define", tone: "hold", text: "Waits for your decision" },
  ],
};

const refundRun: Run = {
  id: "run-1046", title: "Refund part of an order", request: "Support should be able to refund single items instead of the whole order.", product: "shop", state: "working", stage: "build", started: "2026-12-30T09:50:00Z", costs: { define: 0.31, plan: 0.29, build: 0.52 }, waited: 12,
  requirements: { goal: "Support can fix a wrong item without cancelling the order.", metric: "Whole orders cancelled because of one item, from 45 a month to under 5. Measured by: the order database.", acceptance: [{ id: "R1", text: "Support can refund one or more items of a paid order." }, { id: "R2", text: "The refunds of an order never add up to more than was paid." }], excluded: ["Refunds that customers start themselves"] },
  hidden: [{ id: "H1", title: "One of three items", covers: ["R1"], steps: ["Pay an order with 3 items", "Refund item 2", "Expect the price of item 2 back"] }, { id: "H2", title: "Never more than was paid", covers: ["R2"], steps: ["Refund every item, then item 1 again", "Expect 409"] }],
  plan: [{ name: "Refund single items", changes: [{ component: "payments", task: "Accept an amount for a refund and refuse more than what is left.", contract: "payments-api gets a new optional field" }, { component: "orders", task: "Let support choose items and send their price to payments." }] }],
  workers: [
    { role: "Builder", component: "payments", model: "claude-sonnet-5-6", budget: 1, spent: 0.31, calls: [
      { name: "Read", summary: "src/refunds.ts", status: "success", args: { file_path: "src/refunds.ts" }, result: "export async function refund(payment: Payment) { … }", ms: 240 },
      { name: "Edit", summary: "Accept an amount", status: "success", args: { file_path: "src/refunds.ts", old_string: "refund(payment)", new_string: "refund(payment, amount = left(payment))" }, result: "The file was changed.", ms: 310 },
      { name: "Bash", summary: "Run the refund tests", status: "running", args: { command: "npm test -- refunds" } },
    ] },
    { role: "Builder", component: "orders", model: "claude-sonnet-5-6", budget: 1, spent: 0.21, calls: [
      { name: "Grep", summary: "Who calls refund?", status: "success", args: { pattern: "refund\\(", path: "src" }, result: "src/support/cancel.ts:41", ms: 180 },
      { name: "Bash", summary: "Run the order tests", status: "error", args: { command: "npm test -- orders" }, result: "1 of 88 failed: refund of an empty list", ms: 9400 },
      { name: "Edit", summary: "Refuse an empty list of items", status: "running", args: { file_path: "src/support/refund-items.ts" } },
    ] },
  ],
  log: [
    { at: "2026-12-30T09:50:00Z", stage: "define", tone: "person", text: "You started the run" },
    { at: "2026-12-30T09:58:00Z", stage: "define", tone: "work", text: "The analyst wrote 2 requirements and 2 hidden tests", cost: 0.31 },
    { at: "2026-12-30T10:06:00Z", stage: "define", tone: "person", text: "You approved the requirements" },
    { at: "2026-12-30T10:14:00Z", stage: "plan", tone: "work", text: "The planner wrote a plan for two services", cost: 0.29 },
    { at: "2026-12-30T10:18:00Z", stage: "plan", tone: "person", text: "You approved the plan" },
    { at: "2026-12-30T11:16:00Z", stage: "build", tone: "work", text: "Two builders work side by side" },
  ],
};

const queuedRun: Run = { id: "run-1050", title: "Dark mode for the reader", request: "The reading page needs a dark mode.", product: "notes", state: "queued", stage: "define", started: "2026-12-30T11:24:00Z", costs: {}, outside: "All places are taken. It starts by itself when one is free.", log: [{ at: "2026-12-30T11:24:00Z", stage: "define", tone: "person", text: "You started the run" }] };

/** Runs that ended. Only what the lists and the costs need. */
function ended(id: string, title: string, product: string, started: string, minutes: number, costs: Run["costs"], more: Partial<Run> = {}): Run {
  const end = new Date(+new Date(started) + minutes * 60_000).toISOString(), merged = !more.state || more.state === "finished", stage = more.stage ?? "release";
  return {
    id, title, request: `${title}.`, product, state: "finished", stage, started, ended: end, costs, merged, ...more,
    log: [
      { at: started, stage: "define", tone: "person", text: "You started the run" },
      ...(merged ? [{ at: end, stage: "verify" as const, tone: "effect" as const, text: `Merged as pull request ${more.pull}` }, { at: end, stage: "release" as const, tone: "pass" as const, text: "The main branch still works" }] : [{ at: end, stage, tone: "fail" as const, text: more.end ?? "Ended" }]),
    ],
  };
}

export const RUNS: Run[] = [
  exportRun, searchRun, deliveryRun, shareRun, refundRun, queuedRun, ...CYCLE,
  ended("run-1041", "Remember the last open note", "notes", "2026-12-29T13:05:00Z", 74, { define: 0.19, plan: 0.1, build: 0.55 }, { pull: 57, waited: 18 }),
  ended("run-1040", "Gift cards", "shop", "2026-12-28T09:40:00Z", 126, { define: 0.42, plan: 0.51 }, { state: "stopped", stage: "plan", waited: 64, end: "You stopped the run: too large for one request" }),
  ended("run-1039", "Faster order history", "shop", "2026-12-23T08:15:00Z", 142, { define: 0.3, plan: 0.27, build: 1.88 }, { pull: 131, repairs: 1, waited: 25 }),
  ended("run-1038", "Pin a note to the top", "notes", "2026-12-21T15:20:00Z", 61, { define: 0.18, plan: 0.09, build: 0.47 }, { pull: 55, waited: 9 }),
  ended("run-1037", "Show stock on the product page", "shop", "2026-12-17T10:00:00Z", 188, { define: 0.33, plan: 0.35, build: 2.64 }, { pull: 128, repairs: 2, waited: 47 }),
  ended("run-1036", "Move to the new date library", "notes", "2026-12-15T09:30:00Z", 55, { define: 0.2, plan: 0.13, build: 0.98 }, { state: "failed", stage: "build", end: "The model's provider refused the key three times" }),
  ended("run-1035", "Rename a tag", "notes", "2026-12-10T14:10:00Z", 69, { define: 0.17, plan: 0.1, build: 0.62 }, { pull: 53, waited: 14 }),
  ended("run-1034", "Discount codes with an end date", "shop", "2026-12-04T11:25:00Z", 164, { define: 0.36, plan: 0.3, build: 2.12 }, { pull: 124, repairs: 1, waited: 38 }),
  ended("run-1033", "Keyboard shortcuts", "notes", "2026-12-02T16:00:00Z", 80, { define: 0.2, plan: 0.11, build: 0.71 }, { pull: 52, waited: 21 }),
  ended("run-1032", "Print a receipt", "shop", "2026-11-26T10:45:00Z", 133, { define: 0.34, plan: 0.25, build: 1.7 }, { pull: 121, waited: 52 }),
  ended("run-1031", "Sort notes by date", "notes", "2026-11-19T09:00:00Z", 58, { define: 0.16, plan: 0.08, build: 0.44 }, { pull: 50, waited: 11 }),
  ended("run-1030", "Warn before leaving the basket", "shop", "2026-11-12T13:30:00Z", 97, { define: 0.29, plan: 0.2, build: 1.21 }, { pull: 119, repairs: 1, waited: 33 }),
];

export const LESSONS: Lesson[] = [
  { id: "l1", product: "notes", text: "A new route that shows personal data needs a test with a second person who must not see it.", from: "Two runs failed the same hidden test", seen: 2, run: "run-1042" },
  { id: "l2", product: "shop", text: "Amounts are whole cents. Never use decimal numbers for money.", from: "Your comment on pull request 131", seen: 3, run: "run-1039" },
  { id: "l3", product: "shop", text: "Run the tests of the mailer after each change to orders-api.", from: "The parts did not work together", seen: 1, run: "run-1037" },
];
export const NOTES: Note[] = [
  { id: "n1", product: "notes", title: "Dates are stored in UTC", text: "The browser turns them into the reader's own time.", source: "src/store/notes.ts" },
  { id: "n2", product: "notes", title: "Pages work without JavaScript", text: "Scripts may add comfort, but every form must work without them.", source: "docs/decisions/004.md" },
  { id: "n3", product: "shop", title: "Orders are never deleted", text: "They get the state “cancelled”, because the accounts need them.", source: "docs/orders.md" },
  { id: "n4", product: "shop", title: "The basket lives for 30 days", text: "After that it is emptied at night.", source: "src/basket/expiry.ts", held: "The source no longer says this, so agents do not get this note." },
];

export const FILES: { path: string; language: string; about: string; code: string }[] = [
  { path: "factory.yaml", language: "yaml", about: "Limits for everything, and the path that work takes.", code: `name: example\nlimits: { repair_rounds: 2, max_cost_usd: 5, max_sandboxes: 3, max_month_usd: 60 }\nagent: { harness: claude-code, model: claude-sonnet-5-6, budget_usd: 1, minutes: 40 }\nmerge: { by: factory, method: squash }\npipelines:\n  change: [define, plan, build, verify, release]` },
  { path: "products/notes.yaml", language: "yaml", about: "What the product is made of. Secrets have names here, never values.", code: `id: notes\ntitle: Pocket Notes\ncomponents:\n  app:\n    repository: example/pocket-notes\n    provides: [notes-api]\n    env:\n      PORT: { value: "3000" }\n      DATABASE_URL: { secret: true }` },
  { path: "products/shop.yaml", language: "yaml", about: "Four services, and what each one offers to the others.", code: `id: shop\ntitle: Corner Shop\ncomponents:\n  storefront: { repository: example/shop-storefront, uses: [orders-api] }\n  orders: { repository: example/shop-orders, provides: [orders-api], uses: [payments-api] }\n  payments: { repository: example/shop-payments, provides: [payments-api] }\n  mailer: { repository: example/shop-mailer, uses: [orders-api] }` },
  { path: "stages/define.yaml", language: "yaml", about: "Says what must be true afterwards, before anything is planned.", code: `id: define\nrole: analyst\noutput: requirements\ngates:\n  - { id: hidden-tests, check: hidden-tests, level: overridable }\napproval: always` },
  { path: "stages/plan.yaml", language: "yaml", about: "The smallest change that meets the requirements.", code: `id: plan\nrole: planner\noutput: plan\ngates:\n  - { id: packages, check: packages, level: block }\napproval: always` },
  { path: "stages/build.yaml", language: "yaml", about: "Writes the change. Every check runs in a second, clean sandbox.", code: `id: build\nrole: builder\noutput: change\nper: component\ngates:\n  - { id: tests, run: test, level: block }\n  - { id: hidden-tests, check: hidden-tests, level: overridable }\n  - { id: tests-kept, check: tests-kept, level: warn }\n  - { id: security, check: security-scan, level: overridable }\n  - { id: review, check: review, role: reviewer, level: overridable }\neffects: [pull-request]` },
  { path: "stages/verify.yaml", language: "yaml", about: "Follows the pull request, asks you, then merges exactly that version.", code: `id: verify\noutput: change_set\nper: phase\ngates:\n  - { id: pull-request, check: pull-request, level: block, watch: true }\napproval: always\neffects: [merge]\nrepairs: build` },
  { path: "stages/release.yaml", language: "yaml", about: "Looks whether the main branch still works.", code: `id: release\noutput: main_result\nper: phase\ngates:\n  - { id: main-branch, check: main-branch, level: overridable, wait_minutes: 60 }` },
  { path: "roles/analyst.md", language: "markdown", about: "Writes the requirements and the hidden tests.", code: `You write down what a request means before anybody builds it.\nWrite for a busy person who approves it in two minutes.` },
  { path: "roles/builder.md", language: "markdown", about: "Writes code. Never sees the hidden tests.", code: `Make the change your task describes and nothing else.\nAdd or update tests for it, then run them.` },
  { path: "roles/reviewer.md", language: "markdown", about: "Another model than the builder's reads every change.", code: `---\nmodel: z-ai/glm-5.4\nbudget_usd: 1\nminutes: 15\n---\nYou are the second pair of eyes. Find what is wrong with the change before people use it.` },
];

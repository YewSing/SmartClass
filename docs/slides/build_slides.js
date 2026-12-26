// T105: builds docs/ap2-slides.pptx, the AP2 monitoring-session deck (Yew Sing, M1/M3/M4/M8).
//
// Facts come from the T104 report (docs/report/ap2-report.html); figures are the T103
// diagram exports in docs/diagrams/. backend/tests/test_docs_slides.py checks the built
// deck against both, so re-run this after either changes:
//
//   node docs/slides/build_slides.js
//
// Needs pptxgenjs (`npm install -g pptxgenjs`, or set NODE_PATH to where it is installed).
// Only the architecture and module diagrams are embedded (the other T103 diagrams stay in
// docs/diagrams/). No screenshots are embedded: evidence slides hold marked frames that Yew
// Sing fills by hand (test accounts only, no real face, card or course material).
const fs = require("fs");
const path = require("path");
const pptxgen = require("pptxgenjs");

const ROOT = path.resolve(__dirname, "..", "..");
const DIAGRAMS = path.join(ROOT, "docs", "diagrams");
const OUT = path.join(ROOT, "docs", "ap2-slides.pptx");

// Palette: deep teal (UM-ish, calm), amber accent, coral for "not done".
const P = {
  ink: "16302F",
  teal: "0F4C4A",
  tealMid: "2F7D78",
  mint: "DCEDEA",
  mist: "F3F8F7",
  white: "FFFFFF",
  amber: "E8A33D",
  amberSoft: "FBEBD0",
  coral: "D9644A",
  coralSoft: "F8DDD6",
  grey: "5B6B6A",
  line: "C9D8D5",
};
const HEAD = "Cambria";
const BODY = "Calibri";

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.333 x 7.5 in
pres.title = "SmartClass - AP2 progress (Yew Sing)";
pres.author = "Yong Yew Sing";
pres.subject = "AP2 monitoring session: Modules 1, 3, 4, 8";
pres.theme = { headFontFace: HEAD, bodyFontFace: BODY };

const W = 13.333;
const M = 0.6; // side margin
const CW = W - 2 * M; // content width
const TOP = 1.75; // content top under the title

pres.defineSlideMaster({
  title: "TITLE_DARK",
  background: { color: P.teal },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: M, y: 2.2, w: CW, h: 1.3,
      fontFace: HEAD, fontSize: 54, bold: true, color: P.white, valign: "bottom", margin: 0 },
      text: "" } },
    { placeholder: { options: { name: "body", type: "body", x: M, y: 3.65, w: CW, h: 2.9,
      fontFace: BODY, fontSize: 22, color: P.mint, valign: "top", margin: 0 }, text: "" } },
  ],
});

pres.defineSlideMaster({
  title: "CONTENT",
  background: { color: P.white },
  margin: [0.5, 0.6, 0.6, 0.6],
  objects: [
    { placeholder: { options: { name: "kicker", type: "body", x: M, y: 0.35, w: CW, h: 0.35,
      fontFace: BODY, fontSize: 13, bold: true, color: P.tealMid, charSpacing: 2, margin: 0 },
      text: "" } },
    { placeholder: { options: { name: "title", type: "title", x: M, y: 0.7, w: CW, h: 0.8,
      fontFace: HEAD, fontSize: 36, bold: true, color: P.ink, valign: "top", margin: 0 },
      text: "" } },
    { text: { text: "SmartClass · AP2 progress · Yong Yew Sing (M1, M3, M4, M8)",
      options: { x: M, y: 7.05, w: 8, h: 0.3, fontFace: BODY, fontSize: 10, color: P.grey,
        margin: 0 } } },
  ],
  slideNumber: { x: W - M - 0.6, y: 7.05, w: 0.6, h: 0.3, fontFace: BODY, fontSize: 10,
    color: P.grey, align: "right" },
});

// ---------- helpers ----------
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

// Place a diagram inside a box, keeping its aspect ratio, centred in the box.
function addDiagram(slide, name, box, alt) {
  const file = path.join(DIAGRAMS, name);
  const s = pngSize(file);
  const r = Math.min(box.w / s.w, box.h / s.h);
  const w = s.w * r;
  const h = s.h * r;
  slide.addImage({ path: file, x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h,
    altText: alt, objectName: name });
}

function heading(slide, kicker, title) {
  slide.addText(kicker, { placeholder: "kicker" });
  slide.addText(title, { placeholder: "title" });
}

function text(slide, t, opts) {
  slide.addText(t, { isTextBox: true, fontFace: BODY, fontSize: 15, color: P.ink, margin: 0,
    valign: "top", ...opts });
}

function card(slide, x, y, w, h, fill, name) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12,
    fill: { color: fill || P.mist }, line: { color: fill || P.mist }, objectName: name });
}

function badge(slide, x, y, label, fill, color) {
  slide.addShape(pres.shapes.OVAL, { x, y, w: 0.55, h: 0.55, fill: { color: fill || P.amber },
    line: { color: fill || P.amber } });
  slide.addText(label, { isTextBox: true, x, y, w: 0.55, h: 0.55, align: "center",
    valign: "middle", fontFace: HEAD, fontSize: 16, bold: true, color: color || P.ink,
    margin: 0 });
}

function bullets(items, size) {
  return items.map((t, i) => ({ text: t, options: { bullet: true, fontSize: size || 15,
    paraSpaceAfter: 6, breakLine: i < items.length - 1 } }));
}

// A marked frame for an app screenshot that Yew Sing inserts by hand.
function shotFrame(slide, x, y, w, h, label) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.15,
    fill: { color: P.mist }, line: { color: P.tealMid, dashType: "dash", width: 1.25 },
    objectName: "screenshot-frame" });
  slide.addText([
    { text: "Screenshot", options: { bold: true, breakLine: true } },
    { text: label },
  ], { isTextBox: true, x: x + 0.15, y, w: w - 0.3, h, align: "center", valign: "middle",
    fontFace: BODY, fontSize: 12, color: P.tealMid, margin: 0 });
}

function table(slide, header, rows, opts) {
  const head = header.map((h) => ({ text: h, options: { bold: true, color: P.white,
    fill: { color: P.teal } } }));
  const body = rows.map((r, i) => r.map((c) => (typeof c === "object" ? c : {
    text: c, options: { fill: { color: i % 2 ? P.white : P.mist } } })));
  slide.addTable([head, ...body], { x: M, y: TOP, w: CW, fontFace: BODY, fontSize: 13,
    color: P.ink, border: { type: "solid", pt: 0.75, color: P.line }, valign: "middle",
    margin: [0.05, 0.1, 0.05, 0.1], ...opts });
}

function chip(textValue, kind) {
  const fills = { ok: P.mint, wait: P.amberSoft, no: P.coralSoft, def: "E3E8E7", ip: "D9E7F5" };
  return { text: textValue, options: { bold: true, fill: { color: fills[kind] } } };
}

const SECTIONS = {
  intro: "Introduction",
  obj: "Objectives progress",
  req: "Requirements progress",
  meth: "Methodology",
  dev: "System development",
  test: "Testing and evaluation",
  ap1: "AP1 feedback",
  end: "Next steps",
};
for (const t of Object.values(SECTIONS)) pres.addSection({ title: t });

function slideIn(section, master) {
  return pres.addSlide({ masterName: master || "CONTENT", sectionTitle: SECTIONS[section] });
}

function notes(slide, say, qa) {
  const lines = [say, "", "Likely questions:"];
  for (const [q, a] of qa) lines.push(`Q: ${q}`, `A: ${a}`, "");
  slide.addNotes(lines.join("\n").trim());
}

// ---------- 1. Title ----------
{
  const s = slideIn("intro", "TITLE_DARK");
  s.addText("Smart Classroom Management System", { placeholder: "title" });
  s.addText([
    { text: "FYP2 Monitoring Session", options: { breakLine: true } },
    { text: "Yong Yew Sing 23004976 · Modules 1, 3, 4, 8",
      options: { fontSize: 18, color: P.amber } },
  ], { placeholder: "body" });
  notes(s,
    "Open with the one-line idea: students sign in with SPeCTRUM, a camera at the door takes " +
    "attendance by face, attendance goes back to SPeCTRUM, and an AI assistant answers from " +
    "the lecturer's own materials with citations. I cover my four modules; Shino presents hers.",
    [
      ["What changed since AP1?", "IoT environment control and desk projection were dropped " +
        "(proposal revision, November 2026). Module 8 became an AI learning assistant over the " +
        "course materials in a simulated SPeCTRUM (a local Moodle 4.5)."],
      ["Is this connected to the real SPeCTRUM?", "No. A local Moodle 4.5 in Docker simulates " +
        "it, with the same web-service API and the Attendance plugin. Real SPeCTRUM uses " +
        "Microsoft 365 sign-in and would need UM IT approval."],
    ]);
}

// ---------- 2. Module split ----------
{
  const s = slideIn("intro");
  heading(s, "INTRODUCTION", "Two students, eight modules");
  const colW = (CW - 0.4) / 2;
  const cols = [
    { who: "Yong Yew Sing (this talk)", fill: P.mint, mods: [
      ["M1", "User Management"], ["M3", "Attendance Management"],
      ["M4", "Face Recognition Verification"], ["M8", "AI Learning Assistant"]] },
    { who: "Chow Shino", fill: P.mist, mods: [
      ["M2", "Dashboard & Notifications"], ["M5", "Classroom Interaction"],
      ["M6", "AI Quiz"], ["M7", "Learning Analytics"]] },
  ];
  cols.forEach((c, i) => {
    const x = M + i * (colW + 0.4);
    card(s, x, TOP, colW, 3.75, c.fill, `split-${i}`);
    text(s, c.who, { x: x + 0.35, y: TOP + 0.25, w: colW - 0.7, h: 0.45, fontFace: HEAD,
      fontSize: 22, bold: true });
    c.mods.forEach(([id, name], j) => {
      const y = TOP + 0.95 + j * 0.68;
      badge(s, x + 0.35, y, id, i === 0 ? P.amber : P.line);
      text(s, name, { x: x + 1.1, y: y + 0.08, w: colW - 1.5, h: 0.45, fontSize: 18 });
    });
  });
  text(s, [
    { text: "Shared: ", options: { bold: true } },
    { text: "one FastAPI backend and two apps. Where my modules meet Shino's, I build only the " +
      "agreed interface (attendance read API for M7, material retrieval for M6)." },
  ], { x: M, y: 5.8, w: CW, h: 0.5, fontSize: 15 });
  text(s, [
    { text: "Dropped since AP1: ", options: { bold: true, color: P.coral } },
    { text: "IoT environment control and desk projection." },
  ], { x: M, y: 6.35, w: CW, h: 0.4, fontSize: 15 });
  notes(s,
    "Each of us is graded on our own modules. I never build Shino's modules; where mine need " +
    "hers I build only the interface described in the FR document, and requests between us " +
    "are written down in docs/requests-for-shino.md.",
    [
      ["How do the modules depend on each other?", "M7 reads attendance through my read " +
        "interface (FR-312). M6 retrieves course passages through my retrieval interface " +
        "(FR-814). Five M8 features (FR-820 to FR-824) need M6 quiz results, so they wait."],
      ["How do you avoid merge conflicts?", "I work on a separate branch and merge to main " +
        "only finished, checked work through a pull request."],
    ]);
}

// ---------- 3. Objectives ----------
{
  const s = slideIn("obj");
  heading(s, "01 · OBJECTIVES PROGRESS", "Progress against the three AP1 objectives");
  table(s, ["AP1 objective", "Progress now", "Status"], [
    ["1. Analyse the limitations of existing classroom management (attendance, environment " +
      "control, engagement) through a literature review and requirements elicitation",
      "• Literature review done in AP1.\n" +
      "• Requirements elicited, then revised after the panel's feedback: 71 functional " +
      "requirements in my four modules and 30 non-functional requirements for the whole system, each with a status.",
      chip("Done", "ok")],
    ["2. Design and develop the system: face-detection attendance, IoT environment control, " +
      "desk-projection gestures, and a quiz and engagement interface (Arduino, Raspberry Pi)",
      "• Face attendance built end to end (camera client, server recognition, attendance, Moodle " +
      "sync) and run with a webcam; Raspberry Pi run next.\n" +
      "• IoT control, desk projection and Arduino dropped (November 2026 revision); AI learning " +
      "assistant (M8) added.\n" +
      "• Quiz and engagement interface is Shino's (M5, M6).",
      chip("Mostly done", "wait")],
    ["3. Evaluate functionality and usability through structured testing: functional tests " +
      "against the requirements, and user acceptance testing with students and lecturers",
      "• Functional testing running: 767 backend tests, 16 phone and 11 web end-to-end flows; " +
      "each requirement names its test.\n" +
      "• User acceptance testing with students and a lecturer after the full class run.",
      chip("In progress", "wait")],
  ], { colW: [4.2, 6.0, CW - 10.2], rowH: [0.4, 1.25, 1.75, 1.35], fontSize: 12 });
  notes(s,
    "Walk the three AP1 objectives one by one. Objective 1 is done. Objective 2 changed shape: " +
    "the attendance part is built, IoT and projection were dropped, and the AI assistant and " +
    "web admin area replaced them. Objective 3 is under way: functional testing now, UAT later.",
    [
      ["Why were IoT control and projection dropped?", "A proposal revision in November 2026 " +
        "after the AP1 feedback: the scope was too wide for two people, and the panel questioned " +
        "the overlap with SPeCTRUM and building energy systems. The effort went into attendance " +
        "and the AI assistant."],
      ["Is objective 2 complete without Arduino?", "The Arduino was only for the IoT sensors. " +
        "With that part dropped, the Raspberry Pi camera is the only device, and its field run " +
        "is the remaining step."],
      ["When is the UAT?", "After the Raspberry Pi run and the full class run, on a server with " +
        "installable Android apps, so testers need no laptop."],
    ]);
}

// ---------- 4. FR status ----------
{
  const s = slideIn("req");
  heading(s, "02 · REQUIREMENTS PROGRESS", "62 of 71 functional requirements done");
  // Per module, from the T104 report's FR table.
  const labels = ["M1 (19)", "M3 (20)", "M4 (11)", "M8 (21)"];
  s.addChart(pres.charts.BAR, [
    { name: "Done", labels, values: [18, 19, 9, 16] },
    { name: "In progress", labels, values: [0, 0, 1, 0] },
    { name: "Partly", labels, values: [1, 0, 0, 0] },
    { name: "Not done", labels, values: [0, 1, 1, 0] },
    { name: "Deferred on M6", labels, values: [0, 0, 0, 5] },
  ], {
    x: M, y: TOP, w: 7.3, h: 4.9, barDir: "bar", barGrouping: "stacked",
    chartColors: [P.tealMid, "6E9CC4", P.amber, P.coral, "9AA9A7"],
    showValue: true, dataLabelPosition: "ctr", dataLabelColor: P.white, dataLabelFontSize: 12,
    dataLabelFontFace: BODY, dataLabelFormatCode: "0;-0;",
    catAxisLabelFontFace: BODY, catAxisLabelFontSize: 14, catAxisLabelColor: P.ink,
    catAxisOrientation: "maxMin",
    valAxisHidden: true, valGridLine: { style: "none" }, catGridLine: { style: "none" },
    showLegend: true, legendPos: "b", legendFontFace: BODY, legendFontSize: 12,
    legendColor: P.ink, showTitle: true, title: "Functional requirements per module",
    titleFontFace: BODY, titleFontSize: 14, titleColor: P.ink, objectName: "fr-chart",
  });
  const stats = [
    ["62", "Done", "built with automated tests", P.tealMid],
    ["1", "In progress", "FR-401 Raspberry Pi field run pending", "6E9CC4"],
    ["1", "Partly", "FR-114 push notice waits for M2", P.amber],
    ["2", "Not done", "FR-313 PDF export, FR-411 offline buffer (both Could Have)", P.coral],
    ["5", "Deferred on M6", "FR-820 to FR-824 need quiz results", P.grey],
  ];
  const sx = M + 7.7;
  stats.forEach(([n, label, why, color], i) => {
    const y = TOP + i * 1.06;
    text(s, n, { x: sx, y, w: 1.1, h: 0.95, fontFace: HEAD, fontSize: 38, bold: true, color,
      valign: "middle" });
    text(s, [
      { text: label, options: { bold: true, fontSize: 15, breakLine: true } },
      { text: why, options: { fontSize: 12, color: P.grey } },
    ], { x: sx + 1.2, y: y + 0.06, w: CW - 7.7 - 1.2, h: 0.95 });
  });
  notes(s,
    "Every Must Have that does not depend on Shino's quiz module is built. The full table with " +
    "the evidence (test name or screen) for each FR is in the report.",
    [
      ["Why are FR-820 to FR-824 not done?", "They use quiz results (weak topics, " +
        "recommendations, blocking help during a graded quiz). The quiz is Shino's Module 6, " +
        "so I built the retrieval interface she calls and will add these once quiz data exists."],
      ["Why no PDF export?", "FR-313 is Could Have; CSV covers the need and opens in Excel."],
      ["What does 'Done' mean?", "Built, with automated tests, the fast checks passing and a " +
        "separate review; for screens, an end-to-end flow too."],
    ]);
}

// ---------- 4b. Functional requirements per module ----------
// Statuses are the T104 report's FR table; test_docs_slides.py compares them row by row.
const D = "Done", PT = "Partly", ND = "Not done", DF = "Deferred on M6", IP = "In progress";
const FR_LISTS = {
  M1: { name: "User Management",
    note: "FR-114: the result shows on the student's status screen and they can resubmit; the " +
      "push notice waits for Shino's M2.",
    groups: [
      { label: "1A. Authentication and accounts", rows: [
        ["FR-101", "Sign in with SPeCTRUM username and password", D],
        ["FR-102", "Account created on first Moodle login", D],
        ["FR-103", "Admin sign-in with local email, web only", D],
        ["FR-104", "Courses and enrolments synced from Moodle", D],
        ["FR-105", "Role-based access control", D],
        ["FR-106", "Access and refresh tokens, logout", D],
        ["FR-107", "Profile with read-only Moodle fields", D],
        ["FR-108", "Admin manages accounts and other admins", D],
      ] },
      { label: "1B. Face data registration (self-enrolment with student-card verification)",
        rows: [
        ["FR-109", "PDPA consent before any face capture", D],
        ["FR-110", "Guided selfies and matric card photo", D],
        ["FR-111", "Auto check: card face and OCR matric number", D],
        ["FR-112", "Auto-approve when both checks pass", D],
        ["FR-113", "Lecturer queue for failed checks", D],
        ["FR-114", "Student told the result, can resubmit", PT],
        ["FR-115", "Student sees face enrolment status", D],
        ["FR-116", "Withdrawing consent deletes embeddings", D],
        ["FR-117", "Admin fallback review and face reset", D],
        ["FR-118", "Audit entry for face and account decisions", D],
        ["FR-119", "Lecturer sees class list with face status", D],
      ] },
    ] },
  M3: { name: "Attendance Management",
    note: "FR-313: reports export as CSV only; PDF is a Could Have.",
    groups: [
      { label: null, rows: [
        ["FR-219", "Sessions open and close from the schedule", D],
        ["FR-301", "Present, or Late after the threshold", D],
        ["FR-302", "Absent for the rest when the session closes", D],
        ["FR-303", "Four statuses incl. Excused", D],
        ["FR-304", "Lecturer override with reason, logged", D],
        ["FR-305", "Live session view without refresh", D],
        ["FR-306", "Attendance history per student and session", D],
        ["FR-307", "Attendance rate: Late counts, Excused not", D],
        ["FR-308", "Student sees own history and rate", D],
        ["FR-309", "Session and date-range reports, CSV export", D],
        ["FR-310", "Closed sessions copied to Moodle Attendance", D],
        ["FR-311", "Re-sync after override, status shown live", D],
        ["FR-312", "Read interface for Module 7", D],
        ["FR-313", "PDF export of reports", ND],
        ["FR-220", "Lecturer sets the weekly schedule", D],
        ["FR-221", "Start now, extend, end early", D],
        ["FR-317", "Empty session waits for held / not held", D],
        ["FR-314", "Student flags \"I'm here\" if not recognised", D],
        ["FR-315", "Lecturer confirms or rejects a flag", D],
        ["FR-316", "Moodle-side changes never overwritten", D],
      ] },
    ] },
  M4: { name: "Face Recognition",
    note: "FR-401: run with a laptop webcam, the Raspberry Pi run is pending. FR-411: the " +
      "device retries but does not yet keep the original capture time (Could Have).",
    groups: [
      { label: null, rows: [
        ["FR-401", "Pi camera at the entrance, only when open", IP],
        ["FR-402", "Device detects faces, sends crops with key", D],
        ["FR-403", "Server matches crops above a threshold", D],
        ["FR-404", "Confirmed after 3 consecutive frames", D],
        ["FR-405", "Recognition sent to Module 3", D],
        ["FR-406", "Student and lecturer told it was recorded", D],
        ["FR-407", "Unmatched faces kept as flag evidence", D],
        ["FR-408", "Admin registers devices, sees heartbeat", D],
        ["FR-409", "Laptop webcam as backup device", D],
        ["FR-410", "Unrecognised crops deleted", D],
        ["FR-411", "Pi buffers crops while offline", ND],
      ] },
    ] },
  M8: { name: "AI Learning Assistant", dense: true,
    note: "FR-820 to FR-824 use quiz results, which come from Shino's Module 6, so they wait.",
    groups: [
      { label: "8A. Course knowledge base", rows: [
        ["FR-801", "Materials read from Moodle, changes found", D],
        ["FR-802", "Passages with file and page, embedded", D],
        ["FR-803", "Lecturer sync button and schedule", D],
        ["FR-804", "Per-material processing status", D],
      ] },
      { label: "8B. Student learning assistant", rows: [
        ["FR-805", "Cited answers from course materials", D],
        ["FR-806", "Off-syllabus answers labelled general", D],
        ["FR-807", "Student limited to enrolled courses", D],
        ["FR-808", "Saved chats: list, rename, delete", D],
        ["FR-809", "Citation opens the source at the page", D],
        ["FR-810", "Summary with citations", D],
        ["FR-811", "Flashcards and practice questions", D],
        ["FR-812", "YouTube suggestions (Could Have)", D],
      ] },
      { label: "8C. Lecturer view and integration", rows: [
        ["FR-813", "Anonymised trends (3+ students)", D],
        ["FR-814", "Retrieval interface for Module 6", D],
        ["FR-815", "Lecturer asks own materials, privately", D],
        ["FR-816", "\"Before next class\" summary", D],
      ] },
      { label: "8D. Deferred — depends on Module 6 quiz results", rows: [
        ["FR-820", "No course help during a graded quiz", DF],
        ["FR-821", "Weak topics from wrong quiz answers", DF],
        ["FR-822", "Recommendations per weak topic", DF],
        ["FR-823", "Explain why a quiz answer was wrong", DF],
        ["FR-824", "Class-wide weak topics for the lecturer", DF],
      ] },
    ] },
};

function frSlide(key, say, qa) {
  const m = FR_LISTS[key];
  const allRows = m.groups.flatMap((g) => g.rows);
  const done = allRows.filter((r) => r[2] === D).length;
  const s = slideIn("req");
  heading(s, "02 · REQUIREMENTS PROGRESS", `${key} ${m.name}: ${done} of ${allRows.length} done`);
  const kind = { [D]: "ok", [PT]: "wait", [ND]: "no", [DF]: "def", [IP]: "ip" };
  const colW = (CW - 0.3) / 2;
  const rowH = m.dense ? 0.26 : 0.3;
  const fz = m.dense ? 9 : 10;
  const mk = (rows, x, y) =>
    table(s, ["FR", "Requirement", "Status"],
      rows.map(([id, label, st]) => [id, label, chip(st, kind[st])]),
      { x, y, w: colW, colW: [0.7, colW - 0.7 - 1.25, 1.25], rowH, fontSize: fz,
        margin: [0.02, 0.05, 0.02, 0.05] });

  if (m.groups.length === 1 && !m.groups[0].label) {
    const rows = m.groups[0].rows;
    const half = Math.ceil(rows.length / 2);
    [rows.slice(0, half), rows.slice(half)].forEach((part, i) =>
      mk(part, M + i * (colW + 0.3), TOP));
  } else {
    const cols = [[], []];
    m.groups.forEach((g, i) => cols[i % 2].push(g));
    cols.forEach((groups, ci) => {
      const x = M + ci * (colW + 0.3);
      let y = TOP;
      for (const g of groups) {
        if (g.label) {
          text(s, g.label, { x, y, w: colW, h: 0.3, fontFace: HEAD, fontSize: 12, bold: true,
            color: P.teal, valign: "middle" });
          y += 0.34;
        }
        mk(g.rows, x, y);
        y += rowH + g.rows.length * rowH + 0.06;
      }
    });
  }
  text(s, m.note, { x: M, y: 6.62, w: CW, h: 0.35, fontSize: 12, italic: true, color: P.grey });
  notes(s, say, qa);
}

frSlide("M1",
  "Module 1 has 19 requirements: 18 done and one partly. Sign-in, roles and the Moodle sync, " +
  "then the face enrolment chain: consent, guided selfies and card, the automatic check, the " +
  "lecturer queue, and withdrawal. The only partial one is the push notice, which needs Shino's " +
  "notification module.",
  [
    ["Why is FR-114 only partly done?", "The student sees the result and can resubmit, but a " +
      "push notification needs Shino's Dashboard & Notifications module (M2)."],
    ["Where is the evidence for each requirement?", "The report lists, for every FR, the test " +
      "or the screen that shows it."],
  ]);
frSlide("M3",
  "Module 3 has 20 requirements and 19 are done: the schedule, the four statuses, overrides, " +
  "the live view, reports, and the copy to Moodle Attendance. PDF export is the one not built; " +
  "CSV covers the need.",
  [
    ["Why no PDF export?", "FR-313 is Could Have; the CSV opens in Excel."],
    ["What stops a Moodle change being overwritten?", "FR-316: SmartClass compares synced " +
      "sessions with Moodle every few hours and asks the lecturer to choose when they differ."],
  ]);
frSlide("M4",
  "Module 4 has 11 requirements: 9 done, 1 in progress, 1 not done. The server side and the " +
  "device client are built and tested, and the client ran with a laptop webcam. The Pi field run " +
  "and the offline buffer are what remain.",
  [
    ["Why is the Raspberry Pi requirement still in progress?", "The same Python client runs on a " +
      "webcam and on the Pi; the Pi field run in the real room is still to do."],
    ["Why not buffer crops offline yet?", "FR-411 is Could Have. The device already retries " +
      "when the server is unreachable, but loses the original capture time."],
  ]);
frSlide("M8",
  "Module 8 has 21 requirements: 16 done and 5 deferred. The deferred five all use quiz results " +
  "from Shino's Module 6. I built the retrieval interface she needs, so the rest can follow " +
  "once quiz data exists.",
  [
    ["What does deferred mean here?", "Not built yet because the data does not exist: no quiz " +
      "results until Module 6 is ready."],
    ["Can lecturers read student chats?", "No. They only see anonymised topics asked by at " +
      "least 3 students (FR-813), and their own chats are private (FR-815)."],
  ]);

// ---------- 5. NFR status ----------
{
  const s = slideIn("req");
  heading(s, "02 · REQUIREMENTS PROGRESS", "Non-functional requirements");
  table(s, ["Group", "NFRs", "Status", "Evidence or next step"], [
    ["Security and privacy", "NFR-01 to 09", chip("Met", "ok"),
      "Only embeddings kept; consent first; role checks; per-device keys; audit log"],
    ["Reliability", "NFR-32 to 36", chip("Met", "ok"),
      "Moodle outage retried; LLM outage gives a clear 503; no duplicate records"],
    ["Maintainability", "NFR-47 to 49", chip("Met", "ok"),
      "One LLM adapter (Gemini, DeepSeek); tests run without camera, Moodle or LLM"],
    ["Accuracy", "NFR-23 to 26", chip("Partly", "wait"),
      "Q&A evaluation harness built; question set being finalised; face accuracy in the full class run"],
    ["Performance", "NFR-13 to 18", chip("To measure", "wait"),
      "Raspberry Pi run, phone timing in the class run, load during UAT"],
    ["Usability", "NFR-42 to 44", chip("To confirm", "wait"),
      "Class controls within 3 taps; guided enrolment; confirm in UAT"],
  ], { colW: [2.6, 1.8, 1.5, CW - 5.9], rowH: 0.62, fontSize: 14 });
  notes(s,
    "Security, privacy and reliability are met in code and covered by tests. Performance and " +
    "accuracy need real hardware and real users, which is the next phase.",
    [
      ["How do you protect face data under PDPA?", "Consent is recorded before any capture. " +
        "Only face embeddings are stored; photos are deleted when the decision is made. " +
        "Withdrawing consent deletes the embeddings at once and writes an audit entry."],
      ["Is the API on HTTPS?", "Locally no; NFR-07 applies to the UAT server (T99), which " +
        "will run behind HTTPS."],
    ]);
}

// ---------- 6. Methodology (Agile + Kanban, as proposed in AP1) ----------
{
  const s = slideIn("meth");
  heading(s, "03 · METHODOLOGY", "Agile with a Kanban flow, as proposed in AP1");
  const cols = [
    ["Backlog", "Every task in PLAN.md, each citing its requirements and a \"Done when\" line"],
    ["To Do", "The next unticked task whose dependencies are done"],
    ["In Progress", "Build that one task only (work-in-progress limit: one task)"],
    ["Testing", "Tests with the code, lint and unit checks, a separate review, and the " +
      "end-to-end flow for screens"],
    ["Done", "Ticked in PLAN.md, logged in PROGRESS.md and committed"],
  ];
  const n = cols.length;
  const gap = 0.25;
  const bw = (CW - gap * (n - 1)) / n;
  cols.forEach(([name, what], i) => {
    const x = M + i * (bw + gap);
    card(s, x, TOP, bw, 2.6, i === n - 1 ? P.mint : P.mist, `kanban-${i + 1}`);
    badge(s, x + 0.2, TOP + 0.2, String(i + 1));
    text(s, name, { x: x + 0.2, y: TOP + 0.9, w: bw - 0.4, h: 0.4, fontFace: HEAD,
      fontSize: 18, bold: true });
    text(s, what, { x: x + 0.2, y: TOP + 1.35, w: bw - 0.35, h: 1.2, fontSize: 13 });
  });
  card(s, M, TOP + 2.9, CW, 0.75, P.amberSoft, "checkpoint");
  text(s, [
    { text: "Human checkpoint after each module: ", options: { bold: true } },
    { text: "I test on a real phone and in a browser before more is built." },
  ], { x: M + 0.3, y: TOP + 2.9, w: CW - 0.6, h: 0.75, valign: "middle", fontSize: 15 });
  text(s, [
    { text: "Agile in practice: ", options: { bold: true } },
    { text: "work is built in small increments, and every task is judged against the " +
      "requirements it cites. There are no fixed sprints, which is why Kanban fits a " +
      "two-person team." },
  ], { x: M, y: TOP + 3.95, w: CW, h: 0.9, fontSize: 15 });
  notes(s,
    "In AP1 I proposed Agile with a Kanban board of five columns. I kept both. The columns are " +
    "the same; what changed is where the board lives, which the next slide shows.",
    [
      ["Why Kanban and not Scrum?", "Two people, no fixed sprint length, and work that depends " +
        "on hardware and on Shino's modules arriving at different times. Kanban lets a task be " +
        "pulled whenever its dependencies are ready."],
      ["Is this really Agile?", "Yes: short increments, each tested and reviewed, a checkpoint " +
        "after each module that works like a sprint review, and the plan changed once when the " +
        "scope was revised."],
      ["Did you use AI tools to write code?", "Yes, an AI coding assistant working from my " +
        "plan. I write the requirements and the task list, every change must pass tests and a " +
        "separate review, and I test each module on real devices at the checkpoints."],
    ]);
}

// ---------- 6b. AP1 method vs what was done + stack ----------
{
  const s = slideIn("meth");
  heading(s, "03 · METHODOLOGY", "AP1 method versus what was done");
  table(s, ["Proposed in AP1", "What was done", "Status"], [
    ["Agile: iterative and incremental, work judged against the objectives",
      "Small tasks, each tested and reviewed; the scope was revised once (November 2026)",
      chip("Kept", "ok")],
    ["Kanban: Backlog, To Do, In Progress, Testing, Done",
      "Same five stages, kept as a checklist in PLAN.md and PROGRESS.md in the repository " +
      "instead of a Jira board", chip("Changed", "wait")],
    ["Task cards with owner, dates, commit and a domain tag",
      "Each task has its requirements, a \"Done when\" line and a tag (API, UI, INFRA, " +
      "HUMAN); the log entry and git history hold the result and commit", chip("Changed", "wait")],
    ["Work-in-progress limit on In Progress", "One task at a time", chip("Kept", "ok")],
    ["Testing stage checks hardware and software together",
      "Software tests pass on every task; the Raspberry Pi and full class runs are the " +
      "hardware checks still to do", chip("Partly", "wait")],
  ], { colW: [4.3, 6.1, CW - 10.4], rowH: [0.4, 0.62, 0.7, 0.8, 0.45, 0.7], fontSize: 13 });
  text(s, "Technical approach", { x: M, y: TOP + 3.72, w: 3.0, h: 0.4, fontFace: HEAD,
    fontSize: 18, bold: true, valign: "middle" });
  const stack = ["React Native + Expo SDK 54", "Expo web (lecturer, admin)", "FastAPI",
    "PostgreSQL + pgvector", "InsightFace buffalo_sc", "Gemini / DeepSeek", "Moodle 4.5 (Docker)"];
  let cx = M;
  let cy = TOP + 4.2;
  stack.forEach((t) => {
    const w = 0.25 + t.length * 0.105;
    if (cx + w > M + CW) { cx = M; cy += 0.45; }
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: cx, y: cy, w, h: 0.38, rectRadius: 0.19,
      fill: { color: P.white }, line: { color: P.tealMid, width: 1 } });
    text(s, t, { x: cx, y: cy, w, h: 0.38, align: "center", valign: "middle", fontSize: 13,
      color: P.teal });
    cx += w + 0.15;
  });
  notes(s,
    "Two things changed from the proposal: the board moved from Jira into the repository, and " +
    "the hardware testing stage shrank because the IoT part was dropped. The method itself is " +
    "the same.",
    [
      ["Why not Jira?", "The task list lives next to the code, so each task has its commit and " +
        "its test results in one place, and the loop that builds and checks a task can tick it " +
        "off automatically. The stages are the same as the Jira columns."],
      ["Why FastAPI and React Native?", "One Python backend for face recognition and the LLM " +
        "pipeline; one React Native code base gives Android, iOS and, for the lecturer, the web."],
      ["Why a local Moodle?", "Real SPeCTRUM uses Microsoft 365 sign-in and would need UM IT " +
        "approval, so a local Moodle 4.5 with the same web-service API stands in for it."],
    ]);
}

// ---------- 7. Architecture ----------
{
  const s = slideIn("dev");
  heading(s, "04 · SYSTEM DEVELOPMENT", "System architecture");
  addDiagram(s, "01-system-architecture.png", { x: M, y: TOP, w: 8.6, h: 5.1 },
    "System architecture: two Expo apps and a camera device client talk to the FastAPI " +
    "backend, which uses PostgreSQL with pgvector, a local Moodle, an LLM and InsightFace.");
  text(s, bullets([
    "Two Expo apps; the lecturer app also runs in a browser and holds the admin area",
    "Camera client detects faces; the server recognises them",
    "Local Moodle 4.5 simulates SPeCTRUM, with the Attendance plugin",
    "One LLM adapter: provider set by environment variables",
  ], 15), { x: M + 9.0, y: TOP + 0.2, w: CW - 9.0, h: 4.8 });
  notes(s,
    "Walk left to right: apps and the camera device, the FastAPI backend in the middle, and " +
    "the four things it depends on.",
    [
      ["Why recognise on the server, not on the Pi?", "The Pi only detects faces and sends " +
        "crops; the face embeddings of enrolled students never leave the server, and the Pi " +
        "stays cheap and fast."],
      ["What happens if Moodle is down?", "Attendance is kept in SmartClass and synced later " +
        "with backoff; sign-in shows 'SPeCTRUM is not reachable right now' (503)."],
    ]);
}

// ---------- 8. Modules ----------
{
  const s = slideIn("dev");
  heading(s, "04 · SYSTEM DEVELOPMENT", "Module diagram");
  text(s, bullets([
    "My modules: M1, M3, M4, M8",
    "M4 feeds recognitions into M3",
    "M3 exposes a read interface to Shino's M7",
    "M8 exposes retrieval to Shino's M6",
  ], 15), { x: M, y: TOP + 0.2, w: 3.6, h: 4.8 });
  addDiagram(s, "02-module-diagram.png", { x: M + 3.9, y: TOP, w: CW - 3.9, h: 5.1 },
    "Module diagram of the eight SmartClass modules and the interfaces between them.");
  notes(s,
    "The arrows are real calls in the code. The two interfaces to Shino's modules are " +
    "documented in docs/interfaces.md and checked by tests.",
    [
      ["How is the interface to Shino tested?", "tests/test_docs_interfaces.py checks the " +
        "documented signatures and events against the code, so the document cannot drift."],
    ]);
}

// ---------- 9-16. Evidence: screenshots Yew Sing inserts by hand ----------
// Each frame is a marked slot (dashed box) with a caption that says which screen to capture and
// which requirements it proves. Test accounts only: no real face, card, course material or key.
function evidenceSlide(title, frames, say, qa) {
  const s = slideIn("dev");
  heading(s, "04 · SYSTEM DEVELOPMENT", title);
  const gap = 0.25;
  const phoneW = 2.7;
  const phones = frames.filter((f) => f.kind === "phone").length;
  const webs = frames.length - phones;
  const webW = webs ? (CW - gap * (frames.length - 1) - phones * phoneW) / webs : 0;
  let x = M;
  frames.forEach((f) => {
    const colW = f.kind === "phone" ? phoneW : webW;
    const fw = f.kind === "phone" ? 1.62 : colW;
    shotFrame(s, x + (colW - fw) / 2, TOP, fw, 3.4,
      `${f.kind === "phone" ? "Phone" : "Browser"}: ${f.screen}`);
    text(s, [
      { text: f.screen, options: { bold: true, fontSize: 13, breakLine: true } },
      { text: f.show, options: { fontSize: 12, breakLine: true } },
      { text: f.fr, options: { fontSize: 11, bold: true, color: P.tealMid } },
    ], { x, y: TOP + 3.55, w: colW, h: 1.55 });
    x += colW + gap;
  });
  notes(s, say, qa);
}

evidenceSlide("M1 · Sign-in and face enrolment (student app)", [
  { kind: "phone", screen: "Login",
    show: "Sign in with the SPeCTRUM (Moodle) username and password; the role comes from Moodle",
    fr: "FR-101, FR-102, FR-106" },
  { kind: "phone", screen: "Face consent",
    show: "The PDPA notice the student must accept before any face is captured",
    fr: "FR-109" },
  { kind: "phone", screen: "Face capture",
    show: "Guided selfies from several angles, then the matric card photo",
    fr: "FR-110, FR-111" },
  { kind: "phone", screen: "Face enrolment status",
    show: "Not enrolled, pending review, active or rejected with the reason; Withdraw consent",
    fr: "FR-114, FR-115, FR-116" },
],
  "Walk the student's path: sign in with the Moodle account, accept the consent, take the " +
  "selfies and the card photo, then see the status. Use a test account and a generated face, " +
  "never a real student's card.",
  [
    ["What happens to the photos?", "Only the face embeddings are kept. The selfies and card " +
      "photo are deleted once the decision is made (NFR-01, NFR-02)."],
    ["What if the automatic check fails?", "The submission goes to the lecturer's " +
      "verification queue (next slide), where the selfie and card are shown side by side."],
  ]);

evidenceSlide("M1 · Review, accounts and Moodle sync (lecturer web and admin area)", [
  { kind: "web", screen: "Face verification queue",
    show: "Selfie and matric card side by side with the OCR result and similarity score; Approve or Reject with a reason",
    fr: "FR-111, FR-113" },
  { kind: "web", screen: "Admin accounts",
    show: "All accounts with deactivate or reactivate, create admin, reset a student's face data",
    fr: "FR-103, FR-108, FR-117" },
  { kind: "web", screen: "Admin audit log",
    show: "Face decisions, consent changes, deactivations and role changes with who and when",
    fr: "FR-118" },
  { kind: "web", screen: "Admin Moodle sync",
    show: "Courses, enrolments and lecturer assignments pulled from Moodle, with the last result",
    fr: "FR-104" },
],
  "These screens are in the lecturer app opened in a browser; the admin ones need the admin " +
  "sign-in. Blur or use fake names if any real name shows.",
  [
    ["Why is there no separate admin website?", "The old admin dashboard was retired; the " +
      "admin needs only four screens, so they live in the lecturer web app with one code base."],
    ["How often does Moodle sync?", "On login, on request, and on a schedule every 15 minutes."],
  ]);

evidenceSlide("M3 · Running a class (lecturer web app)", [
  { kind: "web", screen: "Class detail",
    show: "Weekly schedule, and the Start now, Extend and End early controls",
    fr: "FR-220, FR-221" },
  { kind: "web", screen: "Live session",
    show: "Present, Late and not-yet-recognised students with counts, updating without a refresh",
    fr: "FR-301, FR-303, FR-305" },
  { kind: "web", screen: "Override a status",
    show: "Change a student to Excused with a reason; the sync status chip shows pending, then synced",
    fr: "FR-304, FR-311" },
],
  "Show a class from start to finish: the schedule, a session going live as students are " +
  "recognised, and an override with its reason.",
  [
    ["What if nobody turns up?", "The session waits for the lecturer to confirm held or not " +
      "held, so nobody is wrongly marked Absent (FR-317)."],
    ["Is every override recorded?", "Yes: who, old status, new status, reason and time."],
  ]);

evidenceSlide("M3 · History, reports and Moodle sync", [
  { kind: "phone", screen: "Student attendance",
    show: "Own history per session and the attendance rate per course",
    fr: "FR-306, FR-307, FR-308" },
  { kind: "web", screen: "Attendance report",
    show: "A session or date-range report with the CSV export",
    fr: "FR-309" },
  { kind: "web", screen: "Moodle Attendance page",
    show: "The same session in the local Moodle (SPeCTRUM), with the statuses copied across",
    fr: "FR-310, FR-311" },
  { kind: "web", screen: "Sync conflict",
    show: "A status changed in Moodle shown next to SmartClass's value; the lecturer chooses",
    fr: "FR-316" },
],
  "Left to right: what the student sees, what the lecturer exports, and the proof that the " +
  "attendance reached Moodle.",
  [
    ["How is the attendance rate worked out?", "(Present + Late) divided by (closed sessions " +
      "minus Excused), so Late counts as attended and Excused does not count against the " +
      "student."],
    ["What if Moodle is down?", "The attendance is kept, the sync status shows failed, and it " +
      "is retried with backoff until it succeeds."],
  ]);

evidenceSlide("M4 · Camera at the door and device setup", [
  { kind: "web", screen: "Camera client running",
    show: "Terminal output of python -m device_client: faces detected and crops sent with the device key",
    fr: "FR-402, FR-409" },
  { kind: "web", screen: "Admin devices",
    show: "Camera devices with room, online or offline heartbeat, and Regenerate key",
    fr: "FR-408" },
  { kind: "web", screen: "Live session as a face is recognised",
    show: "A student turns Present (or Late) after 3 matching frames; use a test student",
    fr: "FR-403, FR-404, FR-405" },
],
  "The camera client only detects faces and sends crops. The server does the recognising, so " +
  "the enrolled embeddings never leave it. Hide the device key in the terminal capture.",
  [
    ["Why 3 frames?", "A student is confirmed only after being matched in 3 consecutive " +
      "frames, which cuts false matches from one bad frame. It is configurable."],
    ["Does it work without a Raspberry Pi?", "Yes: the same client runs on a laptop webcam " +
      "(FR-409). The Pi field run is still to do."],
  ]);

evidenceSlide("M4 · Feedback and the \"I'm here\" flag", [
  { kind: "phone", screen: "Attendance recorded",
    show: "The student's phone says attendance was recorded (or Late)",
    fr: "FR-406" },
  { kind: "phone", screen: "\"I'm here\" flag",
    show: "A student who was not recognised flags during an open session",
    fr: "FR-314" },
  { kind: "web", screen: "Lecturer flag alert",
    show: "The flag with the student's name and matric number, and the closest unmatched face with its similarity; Confirm or Reject with a reason",
    fr: "FR-315, FR-407" },
],
  "This is the safety net for a missed recognition: the student flags, the lecturer checks the " +
  "evidence in the room and decides. The lecturer never has to identify a face from memory.",
  [
    ["What if a student flags falsely?", "The lecturer sees the closest unmatched face and its " +
      "similarity, can reject with a reason, and the decision is audited."],
    ["What happens to unmatched faces?", "They are kept only as evidence for a flag and deleted " +
      "once resolved or after the retention period (FR-410)."],
  ]);

evidenceSlide("M8 · Cited chat (student app)", [
  { kind: "phone", screen: "Ask a question",
    show: "An answer from the course materials with numbered citations (file and page)",
    fr: "FR-805" },
  { kind: "phone", screen: "Beyond the materials",
    show: "A question the materials do not cover, answered and labelled as general knowledge",
    fr: "FR-806" },
  { kind: "phone", screen: "Cited PDF",
    show: "Tapping a citation opens the PDF at the cited page",
    fr: "FR-809" },
  { kind: "phone", screen: "Saved chats",
    show: "The chat list with rename and delete; a follow-up question that uses the history",
    fr: "FR-808" },
],
  "Use the synthetic test course, not real lecturer material. The point is that every claim " +
  "has a citation the student can open.",
  [
    ["How do you stop the AI making things up?", "It answers from retrieved passages with " +
      "citations; if the materials do not cover the question it says so and labels the " +
      "answer as general knowledge."],
    ["Which LLM is used?", "Gemini or DeepSeek through one adapter; the provider is set by " +
      "environment variables."],
  ]);

evidenceSlide("M8 · Study tools and lecturer view", [
  { kind: "phone", screen: "Summary and flashcards",
    show: "A summary with citations, then flashcards for the same topic",
    fr: "FR-810, FR-811" },
  { kind: "phone", screen: "Practice questions",
    show: "A practice question with the answer and the cited source",
    fr: "FR-811" },
  { kind: "web", screen: "Material sync status",
    show: "The lecturer's materials marked indexed, no text, unsupported or error; Sync button",
    fr: "FR-801, FR-803, FR-804" },
  { kind: "web", screen: "Question trends and Before class",
    show: "Anonymised topics asked by 3 or more students, and the summary of what to revisit",
    fr: "FR-813, FR-816" },
],
  "Two phone screens for the student's study tools, then the lecturer's side: the materials " +
  "the assistant is reading, and the anonymised trends.",
  [
    ["Can the lecturer read a student's chat?", "No. Only topics asked by at least 3 different " +
      "students are shown (FR-813)."],
    ["What if a PDF is scanned?", "It is marked no extractable text, so the lecturer knows the " +
      "assistant cannot use it."],
  ]);

// ---------- 15. Test levels ----------
{
  const s = slideIn("test");
  heading(s, "05 · TESTING AND EVALUATION", "Tests at every level");
  const labels = ["Backend unit", "App unit", "API + database", "With Moodle", "Live LLM"];
  s.addChart(pres.charts.BAR, [{ name: "Tests", labels, values: [212, 115, 513, 14, 28] }], {
    x: M, y: TOP, w: 7.6, h: 4.9, barDir: "bar", chartColors: [P.tealMid],
    catAxisOrientation: "maxMin",
    showValue: true, dataLabelPosition: "outEnd", dataLabelColor: P.ink, dataLabelFontSize: 12,
    dataLabelFontFace: BODY,
    catAxisLabelFontFace: BODY, catAxisLabelFontSize: 14, catAxisLabelColor: P.ink,
    valAxisHidden: true, valGridLine: { style: "none" }, catGridLine: { style: "none" },
    showLegend: false, showTitle: true, title: "Automated tests per level",
    titleFontFace: BODY, titleFontSize: 14, titleColor: P.ink, objectName: "test-chart",
  });
  const stats = [
    ["767", "backend tests", "unit, API + database, Moodle and live LLM"],
    ["16", "Maestro flows", "phone end-to-end on an Android emulator (8 student, 8 lecturer)"],
    ["11", "Playwright specs", "lecturer web app and admin area"],
  ];
  const sx = M + 8.0;
  stats.forEach(([n, label, why], i) => {
    const y = TOP + i * 1.6;
    card(s, sx, y, CW - 8.0, 1.4, P.mist, `test-stat-${i}`);
    text(s, n, { x: sx + 0.25, y, w: 1.6, h: 1.4, fontFace: HEAD, fontSize: 40, bold: true,
      color: P.teal, valign: "middle" });
    text(s, [
      { text: label, options: { bold: true, fontSize: 16, breakLine: true } },
      { text: why, options: { fontSize: 13, color: P.grey } },
    ], { x: sx + 1.85, y: y + 0.2, w: CW - 8.0 - 2.05, h: 1.1 });
  });
  notes(s,
    "Normal tests never call Moodle or the LLM: they use fakes or recorded real model answers, " +
    "so they are fast and repeatable. The live LLM suite runs against the real model on a " +
    "synthetic course whenever the AI code or prompts change.",
    [
      ["How do you test an AI whose answers change?", "Live tests check structure and " +
        "grounding (valid citations, cited passage contains the key term, off-topic labelled " +
        "general), not exact wording, on a synthetic course we wrote ourselves."],
      ["How do you test face recognition without real faces?", "Generated images and " +
        "InsightFace's bundled sample images; no student photo is ever committed (PDPA)."],
      ["What is the coverage?", "Every FR in the report names its test or E2E flow."],
    ]);
}

// ---------- 16. Results + sample cases ----------
{
  const s = slideIn("test");
  heading(s, "05 · TESTING AND EVALUATION", "Latest results and sample test cases");
  table(s, ["Run", "Date", "Result"], [
    ["Fast checks (lint, backend, app unit)", "14 Nov", chip("725 backend passed (767 with Moodle and live); apps 61 + 54", "ok")],
    ["Live LLM suite", "14 Nov", chip("28 passed", "ok")],
    ["Playwright (lecturer web)", "13 Nov", chip("29 passed", "ok")],
  ], { colW: [5.0, 1.4, CW - 6.4], rowH: 0.45, fontSize: 13 });
  table(s, ["Requirement", "Test case", "Expected", "Result"], [
    ["FR-101, NFR-36", "Sign in while Moodle is down", "503, no account created", chip("Pass", "ok")],
    ["FR-116, NFR-03", "Student withdraws face consent", "Embeddings deleted, audited",
      chip("Pass", "ok")],
    ["FR-301", "Recognised after the late threshold", "Status Late", chip("Pass", "ok")],
    ["FR-310, NFR-32", "Moodle down during attendance sync", "Retried with backoff until synced",
      chip("Pass", "ok")],
    ["FR-403", "Real face of a student not in the course", "Not recorded", chip("Pass", "ok")],
    ["FR-813, NFR-09", "Topic asked by only 2 students", "Hidden from lecturer trends",
      chip("Pass", "ok")],
  ], { y: TOP + 2.05, colW: [2.0, 4.6, 4.3, CW - 10.9], rowH: 0.42, fontSize: 13 });
  notes(s,
    "The report lists 15 test cases with the automated test that proves each one; these are " +
    "six of them.",
    [
      ["Were the Maestro flows re-run recently?", "Each flow passed when its screen was built " +
        "(9 to 13 November); I re-run all of them before the demo."],
      ["What failed along the way?", "For example the practice questions marked every pick " +
        "wrong because the model answered with a letter; the server now maps letters to the " +
        "option and a test covers it."],
    ]);
}

// ---------- 17. Error handling ----------
{
  const s = slideIn("test");
  heading(s, "05 · TESTING AND EVALUATION", "Error handling");
  table(s, ["Failure", "What the user sees", "What the system does"], [
    ["SPeCTRUM (Moodle) down at sign-in", "\"SPeCTRUM is not reachable right now\" (503)",
      "No account created or changed"],
    ["Moodle down during attendance sync", "Sync status failed, then synced",
      "Attendance kept; retried with backoff"],
    ["Poor enrolment photo", "A specific retake message (blurry, no face)",
      "Nothing stored; lecturer review after repeats"],
    ["LLM down or slow", "A clear error in the chat (503)", "Nothing half-saved; other modules work"],
    ["LLM daily quota used up", "Same clear error", "Not retried; per-minute limits are retried"],
    ["Camera loses the server", "Device shows offline", "Client logs and retries"],
  ], { colW: [3.4, 4.5, CW - 7.9], rowH: 0.62, fontSize: 14 });
  notes(s,
    "Each row has an automated test named in the report (for example " +
    "test_moodle_down_gives_503 and test_llm_unavailable_is_503_and_nothing_saved).",
    [
      ["What if the face model fails to load?", "Face endpoints answer 503 'Face recognition " +
        "model not loaded'; sign-in, attendance viewing and the assistant keep working."],
      ["What if one course's materials fail to sync?", "That material shows 'error' to the " +
        "lecturer; the other courses still sync."],
    ]);
}

// ---------- 18. Evaluation still to run ----------
{
  const s = slideIn("test");
  heading(s, "05 · TESTING AND EVALUATION", "Evaluation before the final demo");
  const evals = [
    ["Step 1", "Raspberry Pi run", "Frame rate (NFR-14) and recognition time (NFR-13) at the door"],
    ["Step 2", "Full class run", "Timetable opens the class; Present, Late, flag, override, Moodle check"],
    ["Step 3", "AI answer quality", "Q&A evaluation set: correctness and citation support (NFR-25/26)"],
    ["Step 4", "Small UAT", "Classmates and a lecturer try both apps with a task list"],
  ];
  const w4 = (CW - 0.9) / 4;
  evals.forEach(([id, name, what], i) => {
    const x = M + i * (w4 + 0.3);
    card(s, x, TOP + 0.2, w4, 3.6, P.mist, `eval-${id}`);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x + 0.3, y: TOP + 0.5, w: 1.0, h: 0.45,
      rectRadius: 0.1, fill: { color: P.amber }, line: { color: P.amber } });
    text(s, id, { x: x + 0.3, y: TOP + 0.5, w: 1.0, h: 0.45, align: "center",
      valign: "middle", fontSize: 14, bold: true });
    text(s, name, { x: x + 0.3, y: TOP + 1.2, w: w4 - 0.6, h: 0.5, fontFace: HEAD,
      fontSize: 18, bold: true });
    text(s, what, { x: x + 0.3, y: TOP + 1.8, w: w4 - 0.6, h: 1.8, fontSize: 14 });
  });
  text(s, "UAT runs on a server with installable Android apps, so testers need no laptop.",
    { x: M, y: TOP + 4.15, w: CW, h: 0.5, fontSize: 15, color: P.grey });
  notes(s,
    "Honest status: the system is built; these runs produce the numbers for the evaluation " +
    "chapter.",
    [
      ["How will you measure face recognition accuracy?", "In the class run (T48): students " +
        "walk in, and I count correct, missed and wrong recognitions against who was there."],
      ["How many UAT users?", "A few classmates and a lecturer, each with a task list; results " +
        "go into docs/testing/uat.md."],
    ]);
}

// ---------- 19. AP1 feedback ----------
// Slide numbers in the last column refer to this deck; test_docs_slides.py checks them.
{
  const s = slideIn("ap1");
  heading(s, "06 · AP1 FEEDBACK", "AP1 feedback and what was done");
  table(s, ["Panel comment at AP1", "What was done", "Where to see it"], [
    ["Quiz and content management overlap with SPeCTRUM (Dr. Hema, Dr. Nazean)",
      "• Content management dropped: materials are read from SPeCTRUM.\n" +
      "• Quiz (Shino's M6) drafts questions from the course's own materials; my AI assistant " +
      "adds weak-topic help on its results.", "Slide 2"],
    ["Unclear what is added on top of SPeCTRUM (Dr. Nazean)",
      "• SPeCTRUM stays the source of accounts, courses and materials; attendance is written " +
      "back to it.\n" +
      "• SmartClass adds face attendance at the door and an AI assistant that answers from the " +
      "course materials with citations.", "Slides 3, 12"],
    ["Why register faces when SPeCTRUM has student profiles (Dr. Nazean)",
      "• Profiles and enrolments come from SPeCTRUM, so no second sign-up.\n" +
      "• Face data needs separate PDPA consent and clear photos, so students enrol once: " +
      "3 selfies checked against their matric card.", "Slides 14, 15 (M1)"],
    ["Show how devices link to the software (Dr. Hema)",
      "• System architecture diagram: camera device, apps, backend, SPeCTRUM and the AI service.",
      "Slide 12"],
    ["Rearrange modules, clear division, requirements per module (Dr. Hema)",
      "• Proposal revised to 8 modules, 4 per student.\n" +
      "• Requirements renumbered per module (FR-1xx, 3xx, 4xx, 8xx), each with a status.",
      "Slides 2, 4 to 9, 13"],
    ["Compare with smart building energy systems (Dr. Nazean)",
      "• IoT environment control was dropped from the scope, so energy management is no longer " +
      "part of the system.", "Slides 2, 3"],
  ], { colW: [3.4, 6.7, CW - 10.1], rowH: [0.4, 0.85, 0.85, 0.9, 0.55, 0.8, 0.7], fontSize: 11 });
  notes(s,
    "Go through each AP1 comment and what changed because of it. The last column points to the " +
    "slide in this deck that shows it.",
    [
      ["Did you act on every comment?", "Yes. The two about overlap with SPeCTRUM were handled " +
        "by dropping content management and reading materials from SPeCTRUM; the energy " +
        "comparison became unnecessary when IoT control was dropped."],
      ["Why are there 8 modules now?", "The proposal was revised in November 2026 into eight " +
        "modules with four per student, each with its own numbered requirements."],
    ]);
}

// ---------- 20. Next steps ----------
{
  const s = slideIn("end", "TITLE_DARK");
  s.addText("Next steps", { placeholder: "title" });
  s.addText(bullets([
    "Raspberry Pi run and full class run",
    "Finalise the AI Q&A evaluation set",
    "UAT server with installable apps, then a small UAT",
    "Quiz-based AI features once Shino's Module 6 is ready (FR-820 to FR-824)",
  ], 20), { placeholder: "body" });
  notes(s,
    "Close with what is left and ask for questions.",
    [
      ["Will you finish on time?", "All four modules are built; the remaining work is " +
        "measurement and UAT, planned before the final demo."],
      ["What is the biggest risk?", "The Pi frame rate and recognition at the door in real " +
        "light; the laptop webcam is the backup device (FR-409)."],
    ]);
}

pres.writeFile({ fileName: OUT }).then((f) => console.log(`wrote ${f}`));

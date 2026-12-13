const STRINGS = {
  he: {
    dir: "rtl",
    title: "Zernio לדוגמה",
    cases: "מקרים של Zernio ו-WhatsApp",
    rejectNextTemplate: "WhatsApp ידחה את התבנית הבאה",
    verdictsByPollOnly: "תשובות על תבניות בלי webhook: השרת בודק בעצמו",
    busyNextSend: "השליחה הבאה: \"יותר מדי בקשות\" (429)",
    blockNextSend: "השליחה הבאה: הנמען חסם הודעות שיווקיות (131050)",
    quiet: "זמני שקט",
    keepQuietTimes: "לשמור על זמני השקט של ישראל",
    quietNow: "עכשיו זמן שקט בישראל.",
    notQuietNow: "עכשיו לא זמן שקט בישראל.",
    quietOff: "כשזה כבוי, ההודעות יוצאות בכל שעה, כדי שאפשר לנסות מתי שרוצים.",
    outbox: "ההודעות ב-CRM",
    optOuts: "רשימת ההסרה",
    none: "אין",
    openMessages: "הודעות בדשבורד",
    openChat: "צ'אט הבדיקה (שם \"איפוס הכול\")",
    sends: "נשלחו, החדשה למעלה",
    templates: "תבניות",
    noSends: "עוד לא נשלחה הודעה.",
    noTemplates: "עוד לא נשלחה תבנית לבדיקה.",
    to: "אל",
    template: "תבנית",
    values: "ערכים",
    file: "הקובץ",
    refused: (why) => `לא נשלחה: ${why}`,
    fileProblem: (problem) => `הקובץ לא נטען: ${problem}`,
    delivered: "נמסרה",
    read: "נקראה",
    failed: (code) => `נכשלה (${code})`,
    inCrm: (status, failure) => `ב-CRM: ${status}${failure ? ` (${failure})` : ""}`,
    notInCrm: "לא בתור של ה-CRM: שליחת בדיקה",
    replyStop: "להשיב \"הסר\"",
    replied: (text) => `השיב: ${text}`,
    status: { PENDING: "בבדיקה", APPROVED: "אושרה", REJECTED: "נדחתה" },
    sample: (type, size) => `קובץ לדוגמה: ${type}, ${size} בתים`,
    deleted: "נמחקה",
    reasons: { "whatsapp-block": "חסם ב-WhatsApp", "replied-stop": "השיב הסר", office: "המשרד" },
    alarm: (lines) => `אזעקה: ${lines.join(" · ")}`,
    actionFailed: "הפעולה נכשלה. נסו שוב.",
  },
  en: {
    dir: "ltr",
    title: "Zernio stand-in",
    cases: "Zernio's and WhatsApp's cases",
    rejectNextTemplate: "WhatsApp rejects the next template",
    verdictsByPollOnly: "Template verdicts without the webhook: the server checks by itself",
    busyNextSend: "The next send: \"too many requests\" (429)",
    blockNextSend: "The next send: the person blocked marketing messages (131050)",
    quiet: "Quiet times",
    keepQuietTimes: "Keep to Israel's quiet times",
    quietNow: "It's a quiet time in Israel now.",
    notQuietNow: "It isn't a quiet time in Israel now.",
    quietOff: "While this is off, messages go out at any hour, so the flow can be tried whenever.",
    outbox: "Messages in the CRM",
    optOuts: "Opt-out list",
    none: "None",
    openMessages: "Messages in the dashboard",
    openChat: "Test chat (\"Reset everything\" is there)",
    sends: "Sent, newest first",
    templates: "Templates",
    noSends: "No message sent yet.",
    noTemplates: "No template sent for review yet.",
    to: "To",
    template: "Template",
    values: "Values",
    file: "File",
    refused: (why) => `Not sent: ${why}`,
    fileProblem: (problem) => `The file didn't load: ${problem}`,
    delivered: "Delivered",
    read: "Read",
    failed: (code) => `Failed (${code})`,
    inCrm: (status, failure) => `In the CRM: ${status}${failure ? ` (${failure})` : ""}`,
    notInCrm: "Not in the CRM's queue: a test send",
    replyStop: "Reply \"הסר\"",
    replied: (text) => `Replied: ${text}`,
    status: { PENDING: "In review", APPROVED: "Approved", REJECTED: "Rejected" },
    sample: (type, size) => `Sample file: ${type}, ${size} bytes`,
    deleted: "Deleted",
    reasons: { "whatsapp-block": "blocked on WhatsApp", "replied-stop": "replied stop", office: "the office" },
    alarm: (lines) => `Alarm: ${lines.join(" · ")}`,
    actionFailed: "That didn't work. Try again.",
  },
};

const TOGGLES = [
  ["t-reject", "rejectNextTemplate"],
  ["t-poll", "verdictsByPollOnly"],
  ["t-busy", "busyNextSend"],
  ["t-block", "blockNextSend"],
  ["t-quiet", "keepQuietTimes"],
];

const $ = (id) => document.getElementById(id);
const ui = { data: null, rendered: "", lang: "he" };
try {
  if (localStorage.getItem("passport-sandbox-lang") === "en") ui.lang = "en";
} catch {
  // Storage off: Hebrew.
}
const t = () => STRINGS[ui.lang];

async function api(path, body) {
  const init = body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = await fetch(`/sandbox/zernio${path}`, init);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function time(iso) {
  return new Date(iso).toLocaleString(ui.lang === "he" ? "he-IL" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** A file link as a path on this page's own address: the server serves its files to its own address only. */
function filePath(link) {
  try {
    return new URL(link).pathname;
  } catch {
    return null;
  }
}

function sendCard(send) {
  const s = t();
  const card = element("article", send.refused ? "card refused" : "card");
  const head = element("div", "card-head");
  const to = element("strong", "", `${s.to} `);
  to.append(element("bdi", "", `+${send.to}`));
  head.append(to, element("span", "when", time(send.at)));
  card.append(head);
  const meta = element("div", "meta-row");
  meta.append(element("span", "", `${s.template}: ${send.template} (${send.language})`));
  if (send.params.length > 0) meta.append(element("span", "", `${s.values}: ${send.params.join(" · ")}`));
  card.append(meta);
  if (send.refused) {
    card.append(element("span", "tag bad", s.refused(send.refused)));
    return card;
  }

  const bubble = element("div", "wa");
  if (send.header) {
    const path = filePath(send.header.link);
    if (path && send.header.mimeType?.startsWith("image/")) {
      const image = element("img");
      image.src = path;
      image.alt = "";
      bubble.append(image);
    }
    const link = element("a", "", `${s.file}: ${send.header.link}`);
    link.href = path ?? "#";
    link.target = "_blank";
    link.rel = "noopener";
    link.dir = "ltr";
    bubble.append(link);
    if (send.header.problem) bubble.append(element("span", "tag bad", s.fileProblem(send.header.problem)));
  }
  bubble.append(element("p", "wa-text", send.text ?? ""));
  if (send.footer) bubble.append(element("p", "wa-footer", send.footer));
  card.append(bubble);

  const status = element("div", "meta-row");
  for (const receipt of send.receipts) {
    if (receipt.startsWith("failed ")) status.append(element("span", "tag bad", s.failed(receipt.slice("failed ".length))));
    else status.append(element("span", "tag good", s[receipt] ?? receipt));
  }
  status.append(element("span", "tag", send.crm ? s.inCrm(send.crm.status, send.crm.failure) : s.notInCrm));
  for (const text of send.replies) status.append(element("span", "tag warn", s.replied(text)));
  card.append(status);

  const reply = element("button", "ghost", s.replyStop);
  reply.type = "button";
  reply.addEventListener("click", () => {
    void attempt(async () => {
      await api("/reply", { messageId: send.id, text: "הסר" });
      await refresh();
    });
  });
  card.append(reply);
  return card;
}

function templateCard(template) {
  const s = t();
  const card = element("article", "card");
  const head = element("div", "card-head");
  const tone = template.status === "APPROVED" ? "good" : template.status === "REJECTED" ? "bad" : "warn";
  head.append(element("strong", "", template.name), element("span", `tag ${tone}`, s.status[template.status] ?? template.status));
  if (template.deletedAt) head.append(element("span", "tag", s.deleted));
  head.append(element("span", "when", time(template.createdAt)));
  card.append(head);
  if (template.header) card.append(element("div", "meta-row", s.sample(template.header.mimeType, template.header.size)));
  const bubble = element("div", "wa");
  bubble.append(element("p", "wa-text", template.body));
  if (template.footer) bubble.append(element("p", "wa-footer", template.footer));
  card.append(bubble);
  return card;
}

function list(id, lines) {
  $(id).replaceChildren(...(lines.length > 0 ? lines : [t().none]).map((line) => element("li", "", line)));
}

function render(force = false) {
  const data = ui.data;
  if (!data) return;
  const snapshot = JSON.stringify(data);
  if (!force && snapshot === ui.rendered) return;
  ui.rendered = snapshot;
  const s = t();
  $("alarm").hidden = data.alarms.length === 0;
  $("alarm").textContent = data.alarms.length > 0 ? s.alarm(data.alarms) : "";
  for (const [id, key] of TOGGLES) $(id).checked = Boolean(data.toggles[key]);
  $("quiet-now").textContent = `${data.quietNow ? s.quietNow : s.notQuietNow}${data.toggles.keepQuietTimes ? "" : ` ${s.quietOff}`}`;
  $("dashboard").href = `${data.dashboardUrl}/api/sandbox/enter?to=${encodeURIComponent("/greetings/messages")}`;
  list("outbox", data.outbox.map((row) => `${row.status}${row.failure ? ` (${row.failure})` : ""}: ${row.n}`));
  list("opt-outs", data.optOuts.map((row) => `+${row.phone} · ${s.reasons[row.reason] ?? row.reason}`));
  $("sends").replaceChildren(...(data.sends.length > 0 ? data.sends.map(sendCard) : [element("p", "empty", s.noSends)]));
  $("templates").replaceChildren(...(data.templates.length > 0 ? [...data.templates].reverse().map(templateCard) : [element("p", "empty", s.noTemplates)]));
}

function applyStrings() {
  const s = t();
  document.documentElement.lang = ui.lang;
  document.documentElement.dir = s.dir;
  for (const node of document.querySelectorAll("[data-t]")) node.textContent = s[node.dataset.t];
  $("lang").textContent = ui.lang === "he" ? "English" : "עברית";
  render(true);
}

async function refresh() {
  ui.data = await api("/state");
  render(true);
}

/** Runs a request from a button; on failure, says so and shows the sandbox's real state again. */
async function attempt(action) {
  try {
    await action();
  } catch {
    alert(t().actionFailed);
    await refresh().catch(() => undefined);
  }
}

async function poll() {
  try {
    ui.data = await api("/state");
    render();
  } catch {
    // The sandbox is restarting; the next poll tries again.
  }
  setTimeout(poll, 1000);
}

for (const [id, key] of TOGGLES) {
  $(id).addEventListener("change", (event) => {
    void attempt(async () => {
      await api("/toggles", { [key]: event.target.checked });
      await refresh();
    });
  });
}

$("lang").addEventListener("click", () => {
  ui.lang = ui.lang === "he" ? "en" : "he";
  try {
    localStorage.setItem("passport-sandbox-lang", ui.lang);
  } catch {
    // Storage off: the choice lasts until the page reloads.
  }
  applyStrings();
});

applyStrings();
void poll();

import { SAMPLES, sampleDataUrl } from "./samples.js";

const STRINGS = {
  he: {
    dir: "rtl",
    title: "ארגז חול לבוט הדרכונים",
    customers: "לקוחות",
    name: "שם",
    phone: "טלפון (לא חובה)",
    add: "לקוח חדש",
    cases: "מקרים של GreenAPI",
    failDownload: "ההורדה הבאה תיכשל",
    expireLink: "הקישור הבא לקובץ יפוג",
    backdate: "ההודעה הבאה נשלחה לפני יומיים",
    redeliver: "שליחה חוזרת של ההודעה האחרונה",
    openDashboard: "פתיחת הדשבורד",
    openZernio: "Zernio: הודעות שנשלחו",
    reset: "איפוס הכול",
    resetConfirm: "למחוק את כל השיחות, הדרכונים והלקוחות ולהחזיר את לקוחות הדוגמה?",
    asFile: "כקובץ",
    send: "שליחה",
    textPlaceholder: "הודעה",
    samples: "תמונות לדוגמה:",
    noPhone: "בלי מספר",
    noKey: "אין מפתח AI: הוסיפו OPENROUTER_API_KEY לקובץ Server/sandbox/.env והפעילו מחדש. בינתיים כל תמונה תיכשל בקריאה.",
    ronit: "רונית",
    backdated: "נשלחה לפני יומיים",
    sendFailed: "השליחה נכשלה",
    actionFailed: "הפעולה נכשלה. נסו שוב.",
    remove: "הסרה",
    queued: "בתור של GreenAPI",
    ignored: "הבוט לא קרא את התמונה",
    ignoredOld: "הבוט לא קרא: ההודעה ישנה מ-24 שעות",
    waiting: "התקבלה, ממתינה להורדה",
    retry: (time) => `ההורדה נכשלה, ניסיון נוסף ב-${time}`,
    gaveUp: "ההורדה נכשלה סופית, בלי תשובה",
    reading: "בקריאה",
    readFailed: "הקריאה נכשלה, ננסה שוב בעוד כמה דקות",
    filed: { matched: (name) => `נשמר בכרטיס של ${name}`, "new-card": (name) => `נפתח כרטיס חדש: ${name}` },
    review: "נשמר לבדיקת המשרד: כמה כרטיסים באותו שם",
    unreadable: (reason) => `לא הצלחנו לקרוא: ${reason}`,
    reasons: { "mrz-unverified": "השורות שבתחתית לא נקראו", "low-confidence": "הצילום לא ברור מספיק", "no-name": "השם לא נקרא" },
    notPassport: "לא דרכון, בלי תשובה",
    replySent: "התשובה נשלחה",
    replyPending: "התשובה בדרך",
    replySkipped: { "asked-recently": "בלי בקשה נוספת: כבר ביקשנו בשעה האחרונה", "window-closed": "בלי תשובה: עברו 24 שעות" },
    replyFailed: (code) => `התשובה נכשלה (${code}) ולא תישלח שוב`,
    replyNone: "בלי תשובה: קריאה בלבד",
    alarm: (calls) => `אזעקה: השרת קרא ל-GreenAPI מחוץ לחמש פעולות הקריאה: ${calls.join(", ")}`,
    openCard: "פתיחת הכרטיס",
    openInbox: "לתיבת הדרכונים",
    sampleNames: {
      specimen: "דרכון לדוגמה (Utopia)",
      israeli: "הדרכון של ישראל ישראלי",
      shared: "שרה לוי (שם של שני כרטיסים)",
      blurred: "דרכון מטושטש",
      cropped: "דרכון בלי השורות למטה",
      idCard: "תעודת זהות",
      ordinary: "תמונה רגילה",
    },
  },
  en: {
    dir: "ltr",
    title: "Passport bot sandbox",
    customers: "Customers",
    name: "Name",
    phone: "Phone (optional)",
    add: "New customer",
    cases: "GreenAPI's edge cases",
    failDownload: "The next download fails",
    expireLink: "The next file link expires",
    backdate: "The next message is 2 days old",
    redeliver: "Queue the last message again",
    openDashboard: "Open the dashboard",
    openZernio: "Zernio: messages sent",
    reset: "Reset everything",
    resetConfirm: "Delete every chat, passport and customer, and bring back the sample customers?",
    asFile: "As a file",
    send: "Send",
    textPlaceholder: "Message",
    samples: "Sample photos:",
    noPhone: "No number",
    noKey: "No AI key: add OPENROUTER_API_KEY to Server/sandbox/.env and start again. Until then every photo fails to be read.",
    ronit: "Ronit",
    backdated: "sent 2 days ago",
    sendFailed: "Sending failed",
    actionFailed: "That didn't work. Try again.",
    remove: "Remove",
    queued: "In GreenAPI's queue",
    ignored: "The bot didn't read it",
    ignoredOld: "The bot didn't read it: older than 24 hours",
    waiting: "Received, waiting to download",
    retry: (time) => `Download failed, trying again at ${time}`,
    gaveUp: "Download failed for good, no reply",
    reading: "Reading",
    readFailed: "Reading failed, tried again in a few minutes",
    filed: { matched: (name) => `Filed on ${name}'s card`, "new-card": (name) => `New card opened: ${name}` },
    review: "Kept for the office: several cards have this name",
    unreadable: (reason) => `Couldn't read it: ${reason}`,
    reasons: { "mrz-unverified": "the two bottom lines didn't read", "low-confidence": "the photo isn't clear enough", "no-name": "the name didn't read" },
    notPassport: "Not a passport, no reply",
    replySent: "Reply sent",
    replyPending: "Reply on its way",
    replySkipped: { "asked-recently": "No second request: already asked within the hour", "window-closed": "No reply: 24 hours have passed" },
    replyFailed: (code) => `Reply failed (${code}) and won't be sent again`,
    replyNone: "No reply: read-only",
    alarm: (calls) => `Alarm: the server called GreenAPI outside the five read methods: ${calls.join(", ")}`,
    openCard: "Open the card",
    openInbox: "Passport inbox",
    sampleNames: {
      specimen: "Specimen passport (Utopia)",
      israeli: "Israel Israeli's passport",
      shared: "Sara Levi (two cards' name)",
      blurred: "Blurred passport",
      cropped: "Passport without its bottom lines",
      idCard: "ID card",
      ordinary: "Ordinary photo",
    },
  },
};

const $ = (id) => document.getElementById(id);
const ui = { data: null, rendered: "", conversationId: null, pending: [], lang: "he", stickToBottom: true };
try {
  if (localStorage.getItem("passport-sandbox-lang") === "en") ui.lang = "en";
} catch {
  // Storage off: Hebrew.
}
const t = () => STRINGS[ui.lang];

async function api(path, body) {
  const init = body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = await fetch(`/sandbox${path}`, init);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function time(iso) {
  const date = new Date(iso);
  const today = date.toDateString() === new Date().toDateString();
  const options = today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
  return date.toLocaleString(ui.lang === "he" ? "he-IL" : "en-GB", options);
}

const initial = (name) => (name.trim()[0] ?? "?").toUpperCase();
const enterUrl = (to) => `${ui.data.dashboardUrl}/api/sandbox/enter?to=${encodeURIComponent(to)}`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function outcome(view) {
  const s = t();
  const line = element("figcaption");
  const add = (text, tone = "") => line.append(element("span", `step ${tone}`, text));
  const link = (text, to) => {
    const anchor = element("a", "", text);
    anchor.href = enterUrl(to);
    anchor.target = "_blank";
    anchor.rel = "noopener";
    line.append(anchor);
  };
  const reply = (r) => {
    if (r.state === "none") add(s.replyNone, "muted");
    else if (r.state === "sent") add(s.replySent, "good");
    else if (r.state === "pending") add(s.replyPending, "wait");
    else if (r.state === "skipped") add(s.replySkipped[r.why] ?? r.why, "muted");
    else add(s.replyFailed(r.code), "bad");
  };
  switch (view.stage) {
    case "queued": add(s.queued, "wait"); break;
    case "ignored": add(view.old ? s.ignoredOld : s.ignored, "muted"); break;
    case "waiting": add(s.waiting, "wait"); break;
    case "retry": add(s.retry(time(view.at)), "bad"); break;
    case "gave-up": add(s.gaveUp, "bad"); break;
    case "reading": add(s.reading, "wait"); break;
    case "read-failed": add(s.readFailed, "bad"); break;
    case "filed": add(s.filed[view.result](view.name), "good"); link(s.openCard, `/customers/${view.customerId}`); reply(view.reply); break;
    case "review": add(s.review, "warn"); link(s.openInbox, "/customers"); reply(view.reply); break;
    case "unreadable": add(s.unreadable(s.reasons[view.reason] ?? view.reason), "warn"); link(s.openInbox, "/customers"); reply(view.reply); break;
    case "not-passport": add(s.notPassport, "muted"); break;
    default: break;
  }
  return line;
}

function photoFigure(photo) {
  const figure = element("figure", photo.asFile ? "photo sent-as-file" : "photo");
  const image = element("img");
  image.src = `/sandbox/media/${photo.mediaId}`;
  image.alt = t().sampleNames[photo.label] ?? photo.label ?? "";
  figure.append(image);
  if (photo.asFile) figure.append(element("span", "file-tag", t().asFile));
  figure.append(outcome(photo.view));
  return figure;
}

function bubble(message) {
  const node = element("div", message.from === "customer" ? "msg out" : "msg in");
  if (message.from === "ronit") node.append(element("div", "msg-who", t().ronit));
  for (const photo of message.photos) node.append(photoFigure(photo));
  if (message.text) {
    const text = element("p", "msg-text", message.text);
    text.dir = "auto";
    node.append(text);
  }
  node.append(element("div", "msg-meta", [message.backdated ? t().backdated : null, time(message.at)].filter(Boolean).join(" · ")));
  return node;
}

function renderConversations() {
  $("convos").replaceChildren(
    ...ui.data.conversations.map((conversation) => {
      const item = element("li");
      const button = element("button", conversation.id === ui.conversationId ? "convo active" : "convo");
      button.type = "button";
      const text = element("span", "convo-text");
      const phone = element("span", "convo-phone", conversation.phone ? `+${conversation.phone}` : t().noPhone);
      phone.dir = "ltr";
      text.append(element("span", "convo-name", conversation.name), phone);
      button.append(element("span", "avatar small", initial(conversation.name)), text);
      button.addEventListener("click", () => {
        ui.conversationId = conversation.id;
        ui.stickToBottom = true;
        render(true);
      });
      item.append(button);
      return item;
    }),
  );
}

function renderThread() {
  const thread = $("thread");
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
  thread.replaceChildren(...ui.data.messages.filter((message) => message.conversationId === ui.conversationId).map(bubble));
  if (atBottom || ui.stickToBottom) thread.scrollTop = thread.scrollHeight;
  ui.stickToBottom = false;
}

function render(force = false) {
  if (!ui.data) return;
  const snapshot = JSON.stringify([ui.data, ui.conversationId, ui.lang]);
  if (!force && snapshot === ui.rendered) return;
  ui.rendered = snapshot;
  if (!ui.data.conversations.some((conversation) => conversation.id === ui.conversationId)) {
    ui.conversationId = ui.data.conversations[0]?.id ?? null;
  }
  const conversation = ui.data.conversations.find((candidate) => candidate.id === ui.conversationId);
  $("who").textContent = conversation?.name ?? "";
  $("phone").textContent = conversation?.phone ? `+${conversation.phone}` : t().noPhone;
  $("avatar").textContent = initial(conversation?.name ?? "");
  $("t-download").checked = ui.data.toggles.failNextDownload;
  $("t-expire").checked = ui.data.toggles.expireNextLink;
  $("t-backdate").checked = ui.data.toggles.backdateNext;
  $("banner").hidden = ui.data.aiKey;
  $("banner").textContent = t().noKey;
  $("alarm").hidden = ui.data.alarms.length === 0;
  $("alarm").textContent = ui.data.alarms.length ? t().alarm(ui.data.alarms) : "";
  $("dashboard").href = enterUrl("/");
  renderConversations();
  renderThread();
}

function renderSamples() {
  const buttons = SAMPLES.map((sample) => {
    const button = element("button", "sample", t().sampleNames[sample.key]);
    button.type = "button";
    button.addEventListener("click", () => addPending({ dataUrl: sampleDataUrl(sample), label: sample.key }));
    return button;
  });
  $("samples").replaceChildren(element("span", "samples-label", t().samples), ...buttons);
}

function addPending(item) {
  ui.pending.push(item);
  renderPending();
}

function renderPending() {
  $("pending").replaceChildren(
    ...ui.pending.map((item, index) => {
      const chip = element("div", "chip");
      const image = element("img");
      image.src = item.dataUrl;
      image.alt = t().sampleNames[item.label] ?? item.label ?? "";
      const remove = element("button", "", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", t().remove);
      remove.addEventListener("click", () => {
        ui.pending.splice(index, 1);
        renderPending();
      });
      chip.append(image, remove);
      return chip;
    }),
  );
  $("pending").hidden = ui.pending.length === 0;
}

function readFiles(files) {
  for (const file of files) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) continue;
    const reader = new FileReader();
    reader.onload = () => addPending({ dataUrl: String(reader.result), label: file.name });
    reader.readAsDataURL(file);
  }
}

function applyStrings() {
  const s = t();
  document.documentElement.lang = ui.lang;
  document.documentElement.dir = s.dir;
  for (const node of document.querySelectorAll("[data-t]")) node.textContent = s[node.dataset.t];
  for (const node of document.querySelectorAll("[data-ph]")) node.placeholder = s[node.dataset.ph];
  $("text").placeholder = s.textPlaceholder;
  $("lang").textContent = ui.lang === "he" ? "English" : "עברית";
  renderSamples();
  renderPending();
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

$("composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("text").value.trim();
  if (!ui.conversationId || (!text && ui.pending.length === 0)) return;
  const photos = ui.pending.map((item) => ({ dataUrl: item.dataUrl, label: item.label, asFile: $("as-file").checked }));
  $("send").disabled = true;
  try {
    await api("/messages", { conversationId: ui.conversationId, text, photos });
    ui.pending = [];
    renderPending();
    $("text").value = "";
    ui.stickToBottom = true;
    await refresh();
  } catch {
    alert(t().sendFailed);
  } finally {
    $("send").disabled = false;
  }
});

$("new-convo").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("new-convo").querySelector("button");
  button.disabled = true;
  await attempt(async () => {
    const { conversation } = await api("/conversations", { name: $("new-name").value.trim(), phone: $("new-phone").value.trim() });
    $("new-name").value = "";
    $("new-phone").value = "";
    ui.conversationId = conversation.id;
    await refresh();
  });
  button.disabled = false;
});

for (const [id, key] of [["t-download", "failNextDownload"], ["t-expire", "expireNextLink"], ["t-backdate", "backdateNext"]]) {
  $(id).addEventListener("change", (event) => {
    void attempt(() => api("/toggles", { [key]: event.target.checked }));
  });
}

$("redeliver").addEventListener("click", () => {
  void attempt(async () => {
    await api("/redeliver", {});
    await refresh();
  });
});

$("reset").addEventListener("click", () => {
  if (!confirm(t().resetConfirm)) return;
  void attempt(async () => {
    await api("/reset", {});
    ui.conversationId = null;
    await refresh();
  });
});

$("lang").addEventListener("click", () => {
  ui.lang = ui.lang === "he" ? "en" : "he";
  try {
    localStorage.setItem("passport-sandbox-lang", ui.lang);
  } catch {
    // Storage off: the choice lasts until the page reloads.
  }
  applyStrings();
});

$("file").addEventListener("change", (event) => {
  readFiles(event.target.files);
  event.target.value = "";
});
$("chat").addEventListener("dragover", (event) => event.preventDefault());
$("chat").addEventListener("drop", (event) => {
  event.preventDefault();
  readFiles(event.dataTransfer.files);
});

applyStrings();
void poll();

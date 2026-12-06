// Made-up documents for trying the passport bot. None is a real person's: the first is ICAO 9303's
// "Utopia" specimen, and the Israeli names are the usual placeholders.

const W = 1400;
const H = 980;
const MRZ_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** ICAO 9303 check digit: weights 7, 3, 1; digits as themselves, A–Z as 10–35, "<" as 0. */
function checkDigit(field) {
  let sum = 0;
  for (let i = 0; i < field.length; i += 1) {
    const value = field[i] === "<" ? 0 : MRZ_CHARS.indexOf(field[i]);
    sum += value * [7, 3, 1][i % 3];
  }
  return String(sum % 10);
}

/** A passport's two machine-readable lines (TD3), with correct check digits. Dates are YYMMDD. */
function mrzLines({ surname, givenNames, number, nationality, birth, sex, expiry }) {
  const pad = (value, length) => (value + "<".repeat(length)).slice(0, length);
  const withCheck = (value) => value + checkDigit(value);
  const documentNumber = withCheck(pad(number, 9));
  const birthDate = withCheck(birth);
  const expiryDate = withCheck(expiry);
  const personal = withCheck(pad("", 14));
  const composite = checkDigit(documentNumber + birthDate + expiryDate + personal);
  const names = `${surname.replace(/ /g, "<")}<<${givenNames.replace(/ /g, "<")}`;
  return [pad(`P<${nationality}${names}`, 44), documentNumber + nationality + birthDate + sex + expiryDate + personal + composite];
}

const SPECIMEN = {
  paper: ["#f3efe2", "#dfe9ef"],
  header: "UTOPIA · PASSPORT",
  headerHe: null,
  fields: [
    ["Type / Code / Passport No.", "P   UTO   L898902C3"],
    ["Surname", "ERIKSSON"],
    ["Given names", "ANNA MARIA"],
    ["Nationality", "UTOPIAN"],
    ["Date of birth / Sex", "12 AUG 1974    F"],
    ["Place of birth", "ZENITH"],
    ["Date of issue / Date of expiry", "16 APR 2024    15 APR 2034"],
  ],
  mrz: { surname: "ERIKSSON", givenNames: "ANNA MARIA", number: "L898902C3", nationality: "UTO", birth: "740812", sex: "F", expiry: "340415" },
};

function israeli(person) {
  return {
    paper: ["#eef3f7", "#dce6f0"],
    header: "STATE OF ISRAEL · PASSPORT",
    headerHe: "מדינת ישראל · דרכון",
    fields: [
      ["Type / Code / Passport No.", `P   ISR   ${person.number}`],
      ["Surname / שם משפחה", `${person.surname} / ${person.surnameHe}`],
      ["Given names / שם פרטי", `${person.given} / ${person.givenHe}`],
      ["Nationality / אזרחות", "ISRAELI / ישראלית"],
      ["Date of birth / Sex", `${person.birthText}    ${person.sex}`],
      ["Place of birth", person.place],
      ["Date of issue / Date of expiry", `${person.issueText}    ${person.expiryText}`],
    ],
    mrz: { surname: person.surname, givenNames: person.given, number: person.number, nationality: "ISR", birth: person.birth, sex: person.sex, expiry: person.expiry },
  };
}

const ISRAEL = israeli({
  surname: "ISRAELI", surnameHe: "ישראלי", given: "ISRAEL", givenHe: "ישראל", number: "40000001",
  birth: "850321", birthText: "21 MAR 1985", sex: "M", issueText: "10 JAN 2022", expiry: "320109", expiryText: "09 JAN 2032", place: "JERUSALEM",
});
const SARA = israeli({
  surname: "LEVI", surnameHe: "לוי", given: "SARA", givenHe: "שרה", number: "40000002",
  birth: "900702", birthText: "02 JUL 1990", sex: "F", issueText: "01 MAY 2023", expiry: "330430", expiryText: "30 APR 2033", place: "HAIFA",
});

function canvas(width = W, height = H) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  const ctx = element.getContext("2d");
  ctx.direction = "ltr";
  ctx.textAlign = "left";
  return { element, ctx };
}

function roundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function table(ctx, width, height) {
  const wood = ctx.createLinearGradient(0, 0, width, height);
  wood.addColorStop(0, "#c9b59a");
  wood.addColorStop(1, "#a88f70");
  ctx.fillStyle = wood;
  ctx.fillRect(0, 0, width, height);
}

function card(ctx, x, y, width, height, colors) {
  const paper = ctx.createLinearGradient(x, y, x + width, y + height);
  paper.addColorStop(0, colors[0]);
  paper.addColorStop(1, colors[1]);
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  roundedRect(ctx, x, y, width, height, 20);
  ctx.fillStyle = paper;
  ctx.fill();
  ctx.restore();
}

function portrait(ctx, x, y, width, height) {
  ctx.fillStyle = "#cdd6de";
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = "#8d9ba8";
  ctx.beginPath();
  ctx.arc(x + width / 2, y + height * 0.38, width * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.beginPath();
  ctx.ellipse(x + width / 2, y + height * 1.02, width * 0.46, height * 0.42, 0, Math.PI, 0);
  ctx.fill();
  ctx.restore();
}

function monospaced(ctx, text, x, y, width) {
  const step = width / text.length;
  ctx.textAlign = "center";
  for (let i = 0; i < text.length; i += 1) ctx.fillText(text[i], x + step * (i + 0.5), y);
  ctx.textAlign = "left";
}

/** A passport's data page, its two machine-readable lines included. */
function passport(doc) {
  const { element, ctx } = canvas();
  table(ctx, W, H);
  const x = 50;
  const y = 50;
  const width = W - 100;
  const height = H - 100;
  card(ctx, x, y, width, height, doc.paper);

  ctx.strokeStyle = "rgba(40, 80, 120, 0.07)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 36; i += 1) {
    ctx.beginPath();
    ctx.ellipse(x + width * 0.66, y + height * 0.42, 90 + i * 14, 40 + i * 7, 0.25, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = "#1c3a57";
  ctx.font = "bold 40px Arial, sans-serif";
  ctx.fillText(doc.header, x + 44, y + 72);
  if (doc.headerHe) {
    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.fillText(doc.headerHe, x + width - 44, y + 72);
    ctx.direction = "ltr";
    ctx.textAlign = "left";
  }

  portrait(ctx, x + 44, y + 120, 300, 380);

  let fieldY = y + 132;
  for (const [label, value] of doc.fields) {
    ctx.fillStyle = "#4b6378";
    ctx.font = "22px Arial, sans-serif";
    ctx.fillText(label, x + 390, fieldY);
    ctx.fillStyle = "#0f1a24";
    ctx.font = "bold 34px Arial, sans-serif";
    ctx.fillText(value, x + 390, fieldY + 38);
    fieldY += 78;
  }

  const [line1, line2] = mrzLines(doc.mrz);
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.fillRect(x, y + height - 200, width, 176);
  ctx.fillStyle = "#000";
  ctx.font = "bold 40px 'Courier New', Courier, monospace";
  monospaced(ctx, line1, x + 44, y + height - 120, width - 88);
  monospaced(ctx, line2, x + 44, y + height - 52, width - 88);
  return element;
}

/** A made-up Israeli ID card: not a passport, so the bot should say nothing. */
function idCard() {
  const { element, ctx } = canvas();
  table(ctx, W, H);
  const x = 230;
  const y = 190;
  const width = 940;
  const height = 600;
  card(ctx, x, y, width, height, ["#eaf4ec", "#d6e8f1"]);
  ctx.fillStyle = "#1c3a57";
  ctx.font = "bold 34px Arial, sans-serif";
  ctx.fillText("STATE OF ISRAEL · IDENTITY CARD", x + 40, y + 64);
  portrait(ctx, x + 40, y + 110, 220, 280);
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.font = "bold 38px Arial, sans-serif";
  ctx.fillText("מדינת ישראל · תעודת זהות", x + width - 40, y + 120);
  const fields = [["מספר זהות", "000000018"], ["שם משפחה", "כהן"], ["שם פרטי", "דנה"], ["תאריך לידה", "14.02.1992"], ["מקום לידה", "תל אביב"]];
  let fieldY = y + 190;
  for (const [label, value] of fields) {
    ctx.fillStyle = "#4b6378";
    ctx.font = "24px Arial, sans-serif";
    ctx.fillText(label, x + width - 40, fieldY);
    ctx.fillStyle = "#0f1a24";
    ctx.font = "bold 34px Arial, sans-serif";
    ctx.fillText(value, x + width - 300, fieldY);
    fieldY += 70;
  }
  return element;
}

/** An ordinary photo: a beach. */
function ordinaryPhoto() {
  const { element, ctx } = canvas();
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.6);
  sky.addColorStop(0, "#5aa0e6");
  sky.addColorStop(1, "#cfe6f7");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#ffd25e";
  ctx.beginPath();
  ctx.arc(W * 0.78, H * 0.22, 80, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2f7fb8";
  ctx.fillRect(0, H * 0.56, W, H * 0.44);
  ctx.fillStyle = "#e8d39b";
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.quadraticCurveTo(W * 0.45, H * 0.68, W, H * 0.84);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  return element;
}

function blurred(source) {
  const { element, ctx } = canvas(source.width, source.height);
  ctx.filter = "blur(7px)";
  ctx.drawImage(source, 0, 0);
  return element;
}

/** The top of a photo only: a passport with its two bottom lines cut off. */
function cropped(source, keep = 0.72) {
  const height = Math.round(source.height * keep);
  const { element, ctx } = canvas(source.width, height);
  ctx.drawImage(source, 0, 0, source.width, height, 0, 0, source.width, height);
  return element;
}

export const SAMPLES = [
  { key: "specimen", draw: () => passport(SPECIMEN) },
  { key: "israeli", draw: () => passport(ISRAEL) },
  { key: "shared", draw: () => passport(SARA) },
  { key: "blurred", draw: () => blurred(passport(SPECIMEN)) },
  { key: "cropped", draw: () => cropped(passport(SPECIMEN)) },
  { key: "idCard", draw: () => idCard() },
  { key: "ordinary", draw: () => ordinaryPhoto() },
];

/** A sample as a JPEG data URL, as a phone camera sends one. */
export function sampleDataUrl(sample) {
  return sample.draw().toDataURL("image/jpeg", 0.9);
}

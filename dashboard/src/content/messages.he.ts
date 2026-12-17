import type { FileProblem } from "../data/rules";
import type { LeftOut, MediaKind, MessageStats, MessageStatus } from "../data/types";

/** Copy for custom messages: the list, the editor and its send card, and the "don't send messages" switch on cards. */
export const messagesCopy = {
  title: "הודעות",
  soft: "הודעות WhatsApp לכמה אנשים בבת אחת",
  newMessage: "הודעה חדשה",
  /** A new message's title until it gets its own, with today's date: "הודעה חדשה · 11.12.2026". */
  defaultTitle: (date: string) => `הודעה חדשה · ${date}`,
  /** The title of a message opened from the leads board for the leads picked there. */
  leadsTitle: (count: number) => (count === 1 ? "הודעה לליד אחד" : `הודעה ל-${count} לידים`),
  createFailed: "לא הצלחנו לפתוח הודעה חדשה. אפשר לנסות שוב.",

  /** A message's step, as a tag. */
  status: {
    draft: "טיוטה",
    "in-review": "ממתינה ל-WhatsApp",
    "awaiting-approval": "ממתינה לאישור",
    scheduled: "מתוזמנת",
    sending: "בשליחה",
    completed: "נשלחה",
    stopped: "נעצרה",
  } satisfies Record<MessageStatus, string>,

  /** The steps above the editor (MESSAGE_STEPS). */
  steps: {
    write: "כתיבה",
    approve: "אישור",
    sending: "שליחה",
    sent: "נשלחה",
  },
  /** The Sending step of a message that was stopped. */
  stoppedStep: "נעצרה",
  stepsLabel: "שלבי ההודעה",

  list: {
    label: "ההודעות",
    columns: {
      title: "כותרת",
      audience: "למי",
      status: "שלב",
      results: "תוצאות",
      actions: "פעולות",
    },
    /** Once it goes out: "נשלחו 120 · נקראו 80 · לא נשלחו 3". */
    results: (sent: string, read: string, failed: string) => `נשלחו ${sent} · נקראו ${read} · לא נשלחו ${failed}`,
    goesAt: (date: string, time: string) => `תצא ב-${date} · ${time}`,
    notYet: "עוד לא יצאה",
    empty: "עוד אין הודעות. הודעה חדשה נפתחת כטיוטה.",
    delete: (title: string) => `מחיקת ${title}`,
  },

  editor: {
    title: "הודעה",
    /** The breadcrumb's label for screen readers. */
    breadcrumb: "מיקום",
    back: "חזרה להודעות",
    backToList: "לכל ההודעות",
    notFound: "ההודעה לא נמצאה. אולי היא נמחקה.",
    titlePart: "כותרת",
    whoPart: "מי מקבל",
    textPart: "ההודעה",
    whenPart: "מתי",
    titleLabel: "כותרת ההודעה",
    titleNote: "רק המשרד רואה את הכותרת.",
    titleSaved: "הכותרת נשמרה",
    titleEmpty: "צריך כותרת, עד 80 תווים.",
    titleFailed: "הכותרת לא נשמרה. אפשר לנסות שוב.",
    textLabel: "נוסח ההודעה",
    textPlaceholder: "כאן כותבים את ההודעה",
    tokens: { firstName: "שם פרטי", groupName: "שם הקבוצה" },
    length: (count: string, limit: string) => `${count} מתוך ${limit} תווים`,
    /** Under the text: the ready template takes it as one paragraph (readyText). */
    paragraphNote: "WhatsApp שולח את הטקסט כפסקה אחת: ירידות שורה הופכות לרווחים.",
    groupNameMisplaced: "את שם הקבוצה אפשר לשים רק בהודעה לטיסה או לקבוצה אחת, בלי נמענים נוספים.",
    /** The advertisement switch: which of the ready templates' two wordings the message goes out in. */
    ad: {
      label: "פרסומת",
      note: "כשהמתג דולק, ההודעה נפתחת בשורה פרסומת ומזמינה להירשם, ובסופה השולח ואיך מסירים את עצמם מהרשימה. כשהוא כבוי, זה עדכון ענייני שמזמין לשאול שאלות. מכבים רק בעדכון כזה, כמו שעת טיסה לנוסעים בה.",
    },
    save: "שמירה",
    saved: "השינויים נשמרו",
    savedBackToWriting: "השינויים נשמרו. ההודעה חזרה לכתיבה, וצריך ללחוץ שוב על המשך לאישור.",
    savedBackToApproval: "השינויים נשמרו. ההודעה חזרה לאישור.",
    saveFailed: "השינויים לא נשמרו. אפשר לנסות שוב.",
    unsaved: "יש שינויים שלא נשמרו",
    allSaved: (relative: string) => `נשמר ${relative}`,
    locked: "רק משתמשים עם הרשאה מלאה לברכות כותבים ושולחים הודעות.",
    closed: "ההודעה כבר יצאה לדרך, ולכן אי אפשר לשנות אותה.",
    overLimit: "ההודעה ארוכה מדי. צריך לקצר אותה לפני השמירה.",
  },

  when: {
    label: "מתי שולחים",
    approved: "ברגע שתאושר",
    at: "בתאריך ושעה",
    day: "תאריך",
    time: "שעה",
    quietNote:
      "לא שולחים בין 22:00 ל-08:00, משישי ב-13:00 עד שבת ב-21:00, ומ-13:00 בערב חג עד 21:00 ביומו האחרון. מועד שנופל בזמן כזה מחכה עד שהוא נגמר.",
    quietUntil: (date: string, time: string) => `השליחה תתחיל ב-${date} · ${time}, כשייגמר הזמן שבו לא שולחים.`,
  },

  audience: {
    allCustomers: "כל הלקוחות",
    groups: "טיסות וקבוצות",
    noGroups: "אין טיסות או קבוצות פעילות.",
    groupsFailed: "לא הצלחנו לטעון את הטיסות והקבוצות.",
    groupsLocked: "טיסות וקבוצות פתוחות רק למשתמשים עם הרשאה ללקוחות.",
    leads: "לידים לפי שלב",
    picked: "נבחרו ידנית",
    remove: (name: string) => `הסרת ${name}`,
    /** Someone picked by hand whose name didn't come with the message. */
    someone: "נמען",
    hiddenPeople: (count: number) => (count === 1 ? "ועוד אדם אחד שהתפקיד שלך לא מציג." : `ועוד ${count} אנשים שהתפקיד שלך לא מציג.`),
    /** Who it goes to, in one line (audienceLine). */
    words: {
      allCustomers: "כל הלקוחות",
      leads: (statuses: string) => `לידים: ${statuses}`,
      people: (count: number) => (count === 1 ? "אדם אחד" : `${count} אנשים`),
      nobody: "עוד לא נבחרו נמענים",
    },
    /** The live count under the audience. */
    count: {
      label: "יקבלו את ההודעה",
      none: "אחרי שבוחרים נמענים, כאן יופיע כמה יקבלו את ההודעה.",
      failed: "לא הצלחנו לספור את הנמענים. אפשר לנסות שוב.",
      leftOutLabel: "לא יקבלו:",
      leftOut: {
        noPhone: (count: string) => `${count} בלי מספר תקין`,
        optedOut: (count: string) => `${count} ביקשו לא לקבל הודעות`,
        noFirstName: (count: string) => `${count} בלי שם פרטי`,
        duplicates: (count: string) => `${count} כבר ברשימה`,
      } satisfies Record<keyof LeftOut, (count: string) => string>,
      days: (days: number) => (days <= 1 ? "השליחה תסתיים ביום אחד." : `השליחה תימשך כ-${days} ימים.`),
      dailyLimit: (limit: string) => `WhatsApp מאפשר לפנות ל-${limit} מספרים ביום.`,
    },
    /** Adding people by hand. */
    picker: {
      label: "חיפוש לקוחות ולידים",
      placeholder: "שם או טלפון",
      keepTyping: "אפשר לחפש לפי שם או טלפון.",
      searching: "מחפשים…",
      failed: "החיפוש לא הצליח. אפשר לנסות שוב.",
      none: (term: string) => `לא נמצאו תוצאות ל״${term}״`,
      customers: "לקוחות",
      leads: "לידים",
      add: (name: string) => `הוספת ${name}`,
      added: (name: string) => `${name} כבר ברשימה`,
    },
  },

  media: {
    attach: "צירוף תמונה, סרטון או PDF",
    replace: "החלפת הקובץ",
    remove: "הסרת הקובץ",
    uploading: "מעלים…",
    limits: "תמונה JPEG או PNG עד 5MB, סרטון MP4 עד 16MB, או PDF עד 16MB. קובץ אחד להודעה.",
    off: "צירוף קבצים עוד לא הופעל. אפשר לשלוח הודעה בלי קובץ.",
    attached: "הקובץ צורף",
    attachedBackToWriting: "הקובץ צורף. ההודעה חזרה לכתיבה, וצריך ללחוץ שוב על המשך לאישור.",
    removed: "הקובץ הוסר",
    removedBackToWriting: "הקובץ הוסר. ההודעה חזרה לכתיבה, וצריך ללחוץ שוב על המשך לאישור.",
    attachFailed: "הקובץ לא צורף. אפשר לנסות שוב.",
    removeFailed: "הקובץ לא הוסר. אפשר לנסות שוב.",
    problems: {
      type: "אפשר לצרף רק תמונת JPEG או PNG, סרטון MP4 או PDF.",
      empty: "הקובץ ריק.",
      size: "הקובץ גדול מדי: תמונה עד 5MB, סרטון או PDF עד 16MB.",
    } satisfies Record<FileProblem, string>,
    kinds: {
      image: "תמונה",
      video: "סרטון",
      document: "PDF",
    } satisfies Record<MediaKind, string>,
  },

  preview: {
    title: "תצוגה מקדימה",
    /** The first name the preview fills in: made up, the same in both languages because the messages are Hebrew. */
    sampleName: "שרה",
    empty: "הנוסח יופיע כאן",
    /** Under the preview while the advertisement switch has an unsaved change: the server sends the saved wording's lines. */
    frameOnSave: "שורות הפתיחה והסיום יתעדכנו אחרי השמירה.",
  },

  /** The send card: on to approval, test, approve, follow it going out, stop, send again. */
  send: {
    title: "שליחה",
    recipients: "נמענים",
    when: "מועד",
    whenApproved: "ברגע שתאושר",
    whenAt: (date: string, time: string) => `${date} · ${time}`,
    rate: "קצב",
    rateValue: (messages: string, minutes: string) => `${messages} הודעות כל ${minutes} דקות`,
    days: "משך משוער",
    daysValue: (days: number) => (days <= 1 ? "יום אחד" : `כ-${days} ימים`),

    /** The draft's button: nothing goes to WhatsApp, so nothing asks first. */
    submit: "המשך לאישור",
    /** After it, by where it took the message (afterSubmit). */
    submitted: "ההודעה מוכנה לאישור. אפשר לשלוח בדיקה אלייך.",
    submittedWaiting: "ההודעה ממתינה ל-WhatsApp ותתקדם לבד.",
    submitFailed: "ההודעה לא המשיכה לאישור. אפשר לנסות שוב.",
    /** A message waiting for WhatsApp's first approval of the ready templates. */
    waiting: "WhatsApp מאשר את תבניות ההודעות בפעם הראשונה. זה קורה פעם אחת ויכול לקחת עד יום. ההודעה תתקדם לבד.",

    test: "שליחת בדיקה אליי",
    testTitle: "לשלוח לך הודעת בדיקה?",
    testBody: "ההודעה תגיע לוואטסאפ שלך עם הקובץ ושורות הפתיחה והסיום, בדיוק כמו שהנמענים יראו אותה.",
    testConfirm: "שליחת בדיקה",
    testSent: "הבדיקה נשלחה לוואטסאפ שלך",
    testFailed: "הבדיקה לא נשלחה. אפשר לנסות שוב.",
    needsTest: "לפני האישור צריך לשלוח בדיקה אלייך ולראות שהכול נראה טוב.",
    tested: "הבדיקה יצאה אלייך. אם הכול נראה טוב, אפשר לאשר.",
    saveFirst: "יש שינויים שלא נשמרו. צריך לשמור אותם קודם.",
    stillSaving: "שינוי עוד נשמר. אפשר להמשיך כשהוא יסתיים.",

    approve: "אישור שליחה",
    approveTitle: (title: string, count: number, formatted: string) =>
      count === 1 ? `לשלוח את ״${title}״ לאדם אחד?` : `לשלוח את ״${title}״ ל-${formatted} אנשים?`,
    approveNow: (rate: string) => `השליחה תתחיל עכשיו, ${rate}.`,
    approveAt: (date: string, time: string, rate: string) => `השליחה תתחיל ב-${date} · ${time}, ${rate}.`,
    approveConfirm: "אישור ושליחה",
    approved: "ההודעה אושרה לשליחה",
    approveFailed: "האישור לא נשמר. אפשר לנסות שוב.",
    approvedNote: (date: string, time: string) => `אושרה. השליחה תתחיל ב-${date} · ${time}.`,

    stop: "עצירת השליחה",
    stopTitle: "לעצור את השליחה?",
    stopBody: "מי שעוד לא קיבלו את ההודעה לא יקבלו אותה. מה שכבר יצא נשאר.",
    stopConfirm: "עצירה",
    stopped: "השליחה נעצרה",
    stopFailed: "השליחה לא נעצרה. אפשר לנסות שוב.",
    stoppedNote: (date: string, time: string, who: string | null) =>
      who ? `השליחה נעצרה ב-${date} · ${time}, על ידי ${who}.` : `השליחה נעצרה ב-${date} · ${time}.`,

    resend: "שליחה חוזרת למי שלא קיבלו",
    resendTitle: "לשלוח שוב למי שלא קיבלו?",
    resendBody: "ההודעה תצא שוב רק למי שאפשר לנסות שוב. היא לא תצא למי שאינם בוואטסאפ, חסמו או ביקשו להסיר, וגם לא למי שייתכן שכבר קיבלו אותה.",
    resendConfirm: "שליחה חוזרת",
    resent: "ההודעה חזרה לתור למי שלא קיבלו",
    resendFailed: "השליחה החוזרת לא הצליחה. אפשר לנסות שוב.",

    stats: {
      waiting: "ממתינות",
      sent: "נשלחו",
      delivered: "נמסרו",
      read: "נקראו",
      failed: "לא נשלחו",
      skipped: "לא יצאו",
    } satisfies Record<keyof MessageStats, string>,

    /** What stands in the way of sending (sendNotice). */
    notConnected: "WhatsApp עוד לא מחובר למערכת. אפשר לכתוב ולשמור הודעות, ולהמשיך איתן לאישור כשהחיבור יופעל.",
    notSending: "WhatsApp מחובר, אבל השליחה עדיין כבויה. הודעה שאושרה תצא כשהשליחה תופעל.",
    /** The ready template that messages like this one share isn't approved now: refused, paused or disabled. */
    rejected: (reason: string | null) =>
      reason
        ? `התבנית של WhatsApp להודעות כמו זו לא מאושרת כרגע (${reason}), ולכן אי אפשר להמשיך איתה לאישור.`
        : "התבנית של WhatsApp להודעות כמו זו לא מאושרת כרגע, ולכן אי אפשר להמשיך איתה לאישור.",
    paused: "WhatsApp השהה את התבנית של הודעות כמו זו, ולכן ההודעה לא יוצאת בינתיים. כשההשהיה תוסר, השליחה תמשיך.",
    disabled: "WhatsApp השבית את התבנית של הודעות כמו זו, ולכן ההודעה לא תצא.",
    nobody: "אף אחד לא יקבל את ההודעה כרגע. כדאי לבדוק את הנמענים.",
    locked: "רק משתמשים עם הרשאה מלאה לברכות שולחים, מאשרים ועוצרים הודעות.",
  },

  remove: {
    button: "מחיקה",
    title: (title: string) => `למחוק את ״${title}״?`,
    body: "ההודעה והקובץ שלה יימחקו, ואי אפשר לבטל את זה.",
    confirm: "מחיקה",
    done: (title: string) => `״${title}״ נמחקה`,
    failed: "ההודעה לא נמחקה. אפשר לנסות שוב.",
  },

  /** The API's refusals, by code as errorCode words them ("MESSAGE_SENT" is "message-sent"). */
  errors: {
    "message-sent": "ההודעה כבר יצאה לדרך, ולכן אי אפשר לשנות אותה.",
    "send-time-passed": "המועד שנבחר כבר עבר. כדאי לבחור מועד מאוחר יותר.",
    "placeholder-not-allowed": "את שם הקבוצה אפשר לשים רק בהודעה לטיסה או לקבוצה אחת, בלי נמענים נוספים.",
    "whatsapp-not-connected": "WhatsApp עוד לא מחובר למערכת.",
    "wrong-stage": "ההודעה כבר בשלב אחר. כדאי לרענן את העמוד.",
    "empty-message": "אי אפשר להמשיך לאישור עם הודעה ריקה.",
    "empty-audience": "אף אחד לא יקבל את ההודעה. כדאי לבחור נמענים.",
    "too-long": "הנוסח ארוך מדי. אפשר עד 800 תווים.",
    "changed-meanwhile": "ההודעה השתנתה בינתיים. כדאי להסתכל עליה שוב.",
    "whatsapp-error": "WhatsApp לא ענה. אפשר לנסות שוב בעוד כמה דקות.",
    "ready-templates-missing": "WhatsApp עוד לא מוכן להודעות. אפשר לנסות שוב בעוד כמה דקות.",
    "ready-template-unusable": "התבנית של WhatsApp להודעות כמו זו לא מאושרת כרגע, ולכן אי אפשר להמשיך איתה לאישור.",
    "not-reviewed": "WhatsApp עוד לא אישר את תבניות ההודעות.",
    "needs-test": "לפני האישור צריך לשלוח בדיקה אלייך.",
    "missing-value": "חסר ערך לאחד השדות בהודעת הבדיקה.",
    "no-test-number": "כדי לקבל בדיקה, צריך להוסיף את מספר הוואטסאפ שלך בפרטים האישיים.",
    "number-not-allowed": "המספר שלך עוד לא פתוח לשליחות בוואטסאפ במערכת.",
    "test-too-soon": "בדיקה יצאה הרגע. אפשר לשלוח עוד אחת בעוד חצי דקה.",
    "test-limit": "היום כבר יצאו 10 בדיקות. אפשר לשלוח עוד מחר.",
    "not-sending": "ההודעה כבר לא בשליחה.",
    "nothing-to-resend": "אין למי לשלוח שוב. ההודעה לא תצא שוב למי שאינם בוואטסאפ, חסמו או ביקשו להסיר, וגם לא למי שייתכן שכבר קיבלו אותה.",
    "files-off": "צירוף קבצים עוד לא הופעל.",
    "unsupported-file": "אפשר לצרף רק תמונת JPEG או PNG, סרטון MP4 או PDF.",
    "empty-file": "הקובץ ריק.",
    "file-too-large": "הקובץ גדול מדי: תמונה עד 5MB, סרטון או PDF עד 16MB.",
    "file-not-what-it-says": "הקובץ לא נראה כמו הסוג שלו. כדאי לשמור אותו מחדש ולנסות שוב.",
    "bad-upload": "הקובץ לא הגיע בשלמותו. אפשר לנסות שוב.",
    "cant-delete": "הודעה שאושרה לשליחה כבר אי אפשר למחוק. אפשר לעצור אותה.",
    "no-access": "התפקיד שלך לא מאפשר לשנות את האנשים שנבחרו ידנית.",
    "rate-limited": "יותר מדי פעולות בזמן קצר. אפשר לנסות שוב בעוד דקה.",
  } as Record<string, string>,

  /** The switch on a lead's or a customer's card. */
  optOut: {
    label: "לא לשלוח הודעות",
    on: "המספר לא יקבל הודעות, ברכות לחגים וברכות יום הולדת.",
    off: "המספר מקבל הודעות וברכות.",
    turnedOn: (name: string) => `${name}: לא שולחים הודעות`,
    turnedOff: (name: string) => `${name}: ההודעות חזרו`,
    noNumber: "לליד הזה אין מספר שאפשר לשלוח אליו הודעות.",
    failed: "השינוי לא נשמר. אפשר לנסות שוב.",
    lockedLeads: "רק משתמשים עם הרשאה מלאה ללידים משנים את זה.",
    lockedCustomers: "רק משתמשים עם הרשאה מלאה ללקוחות משנים את זה.",
  },
} as const;

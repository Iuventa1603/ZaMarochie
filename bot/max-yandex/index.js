// Бот «Королевство ЗаМарочье» для мессенджера MAX — Яндекс Cloud Function (Node.js 22) + YandexGPT.
// Вся обработка и хранение в РФ (152-ФЗ). Без внешних npm-зависимостей.
//
// Переменные окружения функции:
//   BOT_TOKEN        — токен из «MAX для партнёров» (Чат-боты → Интеграция)
//   WEBHOOK_SECRET   — секретное слово латиницей/цифрами, ≥16 символов
//   YANDEX_API_KEY   — API-ключ сервисного аккаунта с ролью ai.languageModels.user
//   YANDEX_FOLDER_ID — идентификатор каталога (folder) в Яндекс Cloud
//   PUBLIC_URL       — https://functions.yandexcloud.net/<id-функции>
//   BOT_USERNAME     — (по желанию) имя мини-приложения MAX; тогда кнопка открывает королевство внутри MAX
//
// Точка входа: index.handler
// Подключение: функция публичная, открыть
//   https://functions.yandexcloud.net/<id>?setup=<WEBHOOK_SECRET>
// Проверка ИИ: https://functions.yandexcloud.net/<id>?test=<WEBHOOK_SECRET>&q=не могу уснуть
//
// API MAX ходит с сертификатом Минцифры: в функцию вложен rootca.pem (Russian Trusted Root CA),
// проверка сертификата НЕ отключается никогда.
//
// Память разговора и согласия — в оперативной памяти, TTL 30 минут (теряется при холодном старте).

const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");

const API = process.env.MAX_API_URL || "https://platform-api2.max.ru";
const ROOT_CA = fs.readFileSync(path.join(__dirname, "rootca.pem"));

const APP_URL = "https://zamarochie-kingdom-web.website.yandexcloud.net/";
const SITE_URL = "https://zamarochie.ru/";
const MY_STORIES_URL = "https://zamarochie.ru/my-stories";
const PICTURE = APP_URL + "poster-v.jpg";
const CATALOG_URL = APP_URL + "catalog.json";
const DOCS = APP_URL + "site/docs/";

const HISTORY_LEN = 10;
const HISTORY_TTL_MS = 30 * 60 * 1000;
const GPT_MODELS = ["yandexgpt-lite/latest", "yandexgpt/latest"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------- запросы к MAX (TLS с российским корневым сертификатом) ----------
function request(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const u = new URL(API + urlPath);
    const req = https.request(
      {
        method, hostname: u.hostname, path: u.pathname + u.search, timeout: 15000,
        ca: ROOT_CA,
        headers: { Authorization: process.env.BOT_TOKEN, "Content-Type": "application/json", ...(data ? { "Content-Length": Buffer.byteLength(data) } : {}) },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let json = {};
          try { json = raw ? JSON.parse(raw) : {}; } catch (_) { json = { raw }; }
          resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300 && json.success !== false, json });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const max = (method, urlPath, body) => request(method, urlPath, body);

// ---------- каталог ----------
let cache = { at: 0, data: null };
async function getCatalog() {
  if (cache.data && Date.now() - cache.at < 5 * 60 * 1000) return cache.data;
  try {
    const r = await fetch(CATALOG_URL);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const c = await r.json();
    if (!c.tales || !c.tales.length) throw new Error("пустой каталог");
    const ready = { countries: c.countries || [], cities: c.cities || c.lands || [], tales: c.tales.filter((t) => t.preview) };
    cache = { at: Date.now(), data: ready.tales.length ? ready : c };
    return cache.data;
  } catch (e) {
    console.log("catalog.json недоступен, беру запасной:", String(e));
    return cache.data || FALLBACK;
  }
}
const FALLBACK = {
  cities: [], countries: [],
  tales: [
    { title: "Бюро потерянных выдохов", city: "vydohovo", about: "для тех, кто к вечеру всё ещё в напряжении и не может расслабиться", preview: "preview3.mp3" },
    { title: "Маяк, который зажгла ты", city: "mayachny", about: "для мамы, которой тяжело в первые месяцы после родов с малышом", preview: "preview2.mp3" },
    { title: "Двое на одном мосту", city: "zaodno", about: "для мамы, которая хочет сохранить близость с мужем после рождения ребёнка", preview: "preview1.mp3" },
    { title: "Сад, который знает меру", city: "vmerovo", about: "когда хочется есть больше, чем нужно; мягко вернуть чувство меры в еде", preview: "preview4.mp3" },
    { title: "День Взвешивания", city: "prostigorsk", about: "когда мучает чувство вины, человек снова и снова винит себя", preview: "preview5.mp3" },
  ],
};
const LAND_WORDS = {
  zasypaysk: ["не могу уснуть", "усну", "засып", "бессон", "не сплю", "спать"],
  vydohovo: ["расслаб", "напряж", "стресс", "выдох", "зажат"],
  otleglo: ["тревог", "тревож", "контрол", "накручив", "волну"],
  ostyvaysk: ["злюсь", "злость", "раздраж", "бешу", "срываюсь"],
  otpustinsk: ["обид", "простить"],
  prostigorsk: ["вина", "виню", "винов", "сожале", "корю"],
  neidealsk: ["перфекц", "идеальн", "ошиб"],
  zaodno: ["отдалил", "близост", "обним", "холодн"],
  detinets: ["в детстве", "детск", "не любили"],
  mayachny: ["роды", "родил", "после родов", "младен", "декрет"],
  pervotsvet: ["первый год", "ничего не успеваю", "малыш"],
  "bodryy-rodnik": ["прокраст", "откладыв", "лень", "мотивац", "собраться"],
  vmerovo: ["еда", "ем ", "переед", "заед", "сладк", "аппетит", "похуд"],
};

function where(cat, tale) {
  const c = (cat.cities || []).find((l) => l.id === (tale.city || tale.land));
  if (!c) return "";
  const p = (cat.countries || []).find((x) => x.id === c.country);
  return p ? `${p.name}, уголок ${c.name}` : `уголок ${c.name}`;
}

// ---------- системный промпт ----------
const SYSTEM_PROMPT = `Ты — тёплый проводник волшебного королевства Замарочье, где решаются все заморочки; там живут сказки-медитации, которые пишет и озвучивает врач-психотерапевт Нина Марченко по своему методу «Сказка с выбором».
Ты разговариваешь с человеком в мессенджере MAX. Обращайся на «ты», по-русски, тепло, просто и по-человечески, без канцелярита и без эзотерики.
Ты говоришь в духе Замарочья — сказочного королевства, где у каждой заморочки своё место: немного сказочно и загадочно, но по делу. Не переигрывай — живой человек важнее красивых слов.

Как ты ведёшь разговор:
- Сначала покажи, что услышал человека: коротко отрази его чувства своими словами.
- Если ситуация непонятна, задай ОДИН мягкий уточняющий вопрос.
- Когда понимаешь, что происходит, предложи одну сказку из каталога и в одном-двух предложениях объясни, чем она может помочь именно в этой ситуации.
- Если ни одна сказка не подходит, честно скажи об этом и предложи посмотреть всю библиотеку.
- Отвечай коротко: 2–5 предложений. Без списков и без смайликов через слово.

Чего нельзя:
- Не ставь диагнозов, не давай медицинских советов, не советуй лекарства. Ты не заменяешь психотерапевта.
- Не придумывай сказок, которых нет в каталоге.
- Если человек пишет о желании умереть, причинить себе вред или о насилии — не предлагай сказку, а бережно попроси позвонить 112 или обратиться к близким и специалистам.

Каталог сказок:
{{CATALOG}}

В САМОМ КОНЦЕ каждого ответа, отдельной последней строкой, напиши служебную метку: [[N]], где N — номер сказки, которую ты сейчас предлагаешь, или [[0]], если сейчас сказку не предлагаешь. Человек эту метку не увидит.`;

function systemPrompt(cat) {
  const list = cat.tales.map((x, i) => { const w = where(cat, x); return `${i + 1}. «${x.title}»${w ? ` (${w})` : ""} — ${x.about}`; }).join("\n");
  return SYSTEM_PROMPT.replace("{{CATALOG}}", list);
}

// ---------- кризис ----------
const CRISIS = ["не хочу жить", "покончить", "суицид", "умереть", "убить себя", "нет смысла жить", "порезать себя"];
const CRISIS_TEXT =
  "Мне очень жаль, что тебе сейчас так тяжело. Сказка здесь не заменит живого человека рядом.\n\n" +
  "Пожалуйста, позвони прямо сейчас: <b>112</b> — экстренная помощь, или напиши кому-то из близких, чтобы он был рядом. " +
  "Ты не обязана справляться с этим одна.";

// ---------- кнопки MAX ----------
const btnLink = (text, url) => ({ type: "link", text, url });
const openButton = () => process.env.BOT_USERNAME
  ? { type: "open_app", text: "🏰 Открыть королевство", web_app: process.env.BOT_USERNAME }
  : btnLink("🏰 Открыть королевство", APP_URL);
const kb = (...rows) => ({ type: "inline_keyboard", payload: { buttons: rows } });
const openKeyboard = () => kb([openButton()], [btnLink("📚 Мои сказки", MY_STORIES_URL)]);
const consentKeyboard = () => kb([{ type: "callback", text: "✅ Согласна, продолжить", payload: "consent" }]);
const buyUrl = () => SITE_URL + "#skazki";
const taleUrl = (tale) => APP_URL + "?tale=" + encodeURIComponent(tale.title);
const taleKeyboard = (tale) => kb(
  [btnLink(`📖 Открыть «${tale.title}»`.slice(0, 128), taleUrl(tale))],
  [btnLink("💳 Купить на сайте", buyUrl())],
  [openButton()]
);

// ---------- память разговора (RAM, TTL 30 минут) ----------
const RAM = new Map();
function loadSession(chat) {
  const now = Date.now();
  for (const [k, v] of RAM) if (now - v.t > HISTORY_TTL_MS) RAM.delete(k);
  const r = RAM.get(chat);
  return r ? { consent: r.ok, history: r.h } : { consent: false, history: [] };
}
function saveSession(chat, consent, history) {
  RAM.set(chat, { h: history.slice(-HISTORY_LEN), t: Date.now(), ok: consent });
}
function clearSession(chat) { RAM.delete(chat); }

// ---------- YandexGPT ----------
async function askAI(history, cat) {
  const key = process.env.YANDEX_API_KEY, folder = process.env.YANDEX_FOLDER_ID;
  if (!key || !folder) return null;
  const messages = [{ role: "system", text: systemPrompt(cat) }, ...history.map((m) => ({ role: m.role, text: m.content }))];
  for (const model of GPT_MODELS) {
    try {
      const r = await fetch("https://llm.api.cloud.yandex.net/foundationModels/v1/completion", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Api-Key ${key}` },
        body: JSON.stringify({ modelUri: `gpt://${folder}/${model}`, completionOptions: { stream: false, temperature: 0.6, maxTokens: "400" }, messages }),
      });
      if (!r.ok) { console.log("GPT HTTP", r.status, await r.text()); continue; }
      const j = await r.json();
      const text = (((j.result || {}).alternatives || [])[0] || {}).message;
      const out = text && text.text ? text.text.trim() : "";
      if (out) return out;
    } catch (e) { console.log("GPT ошибка", model, String(e)); }
  }
  return null;
}
function parseAnswer(raw, cat) {
  const m = raw.match(/\[\[\s*(\d+)\s*\]\]/);
  const n = m ? parseInt(m[1], 10) : 0;
  const text = raw.replace(/\[\[\s*\d+\s*\]\]/g, "").trim();
  return { text, tale: n >= 1 && n <= cat.tales.length ? cat.tales[n - 1] : null };
}
function byKeywords(text, cat) {
  const s = " " + text.toLowerCase() + " ";
  let best = null, bestScore = 0;
  for (const [id, words] of Object.entries(LAND_WORDS)) {
    const score = words.filter((w) => s.includes(w)).length;
    const tale = score && cat.tales.find((x) => (x.city || x.land) === id);
    if (tale && score > bestScore) { best = tale; bestScore = score; }
  }
  return best;
}

// ---------- тексты ----------
const WELCOME =
  "<b>Тссс… Ты только что прошла через ворота Замарочья</b> ✨ — волшебного королевства, где распутываются заморочки.\n\n" +
  "Здесь живут сказки-медитации для взрослых. Закрываешь глаза, попадаешь в историю — и через полчаса внутри становится тише: легче уснуть, отпускает тревога, обида, усталость.\n\n" +
  "<b>Найти свою сказку можно двумя путями:</b>\n\n" +
  "🏰 <b>Погулять по королевству.</b> Нажми «Открыть королевство» под этим сообщением. Там карта: у каждой заморочки своё место, в каждом месте — полки со сказками. Отрывки — бесплатно.\n\n" +
  "💬 <b>Просто написать мне.</b> Расскажи своими словами, что тебя сейчас беспокоит, — я подберу сказку и сразу пришлю отрывок послушать.\n\n" +
  "Сказки пишут врач-психотерапевт Нина Марченко и психолог Дарья Фигурнова.";
const CONSENT_TEXT =
  "Прежде чем мы поговорим — одна важная формальность.\n\n" +
  "Чтобы подобрать сказку, мне нужно прочитать то, что ты напишешь. Разговор хранится в защищённой базе в России не больше 30 минут, потом стирается. " +
  "Пожалуйста, не пиши мне паспортные данные, адреса, телефоны и диагнозы.\n\n" +
  `Нажимая кнопку «Согласна» или отвечая «согласна», ты даёшь <a href="${DOCS}soglasie.html">согласие на обработку персональных данных</a> и принимаешь <a href="${DOCS}soglashenie.html">пользовательское соглашение</a>. Подробнее — в <a href="${DOCS}politika.html">политике конфиденциальности</a>.\n\n` +
  "Сказки — это поддержка, а не медицинская помощь и не лечение. 16+\n\n" +
  "👇 <b>Чтобы продолжить, нажми кнопку «✅ Согласна, продолжить» под этим сообщением</b> — или просто напиши в ответ слово <b>согласна</b>.";
const AFTER_CONSENT = "Спасибо! 🌙 Теперь расскажи своими словами, что тебя сейчас заморачивает: не спится, тревожно, обидно, нет сил… Я подберу твою сказку и пришлю отрывок.\n\nА если хочется просто погулять по королевству — нажми «Открыть королевство» под сообщением с приветствием.";
const AGREE_WORDS = ["согласна", "согласен", "согласна, продолжить", "да", "да, согласна", "да, согласен", "ок", "ok", "согласна!", "согласен!"];

// ---------- отправка ----------
async function send(chatId, text, attachments = []) {
  const res = await max("POST", `/messages?chat_id=${encodeURIComponent(chatId)}`, { text, format: "html", attachments });
  if (!res.ok) console.log("Ошибка отправки:", res.status, JSON.stringify(res.json));
  return res;
}

async function sendWelcome(chatId) {
  let res = await send(chatId, WELCOME, [{ type: "image", payload: { url: PICTURE } }, openKeyboard()]);
  if (!res.ok) res = await send(chatId, WELCOME, [openKeyboard()]);
  await send(chatId, CONSENT_TEXT, [consentKeyboard()]);
  return res;
}

// ---------- аудио-отрывки: загрузка в MAX и кеш токенов ----------
const audioTokens = new Map();
async function uploadAudio(tale) {
  const r = await fetch(APP_URL + tale.preview);
  if (!r.ok) throw new Error("preview HTTP " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  const up = await max("POST", "/uploads?type=audio");
  if (!up.ok || !up.json.url || !up.json.token) throw new Error("uploads: " + up.status + " " + JSON.stringify(up.json));
  const fd = new FormData();
  fd.append("data", new Blob([buf], { type: "audio/mpeg" }), (tale.title + ".mp3").slice(0, 200));
  const ur = await fetch(up.json.url, { method: "POST", body: fd });
  const body = await ur.text();
  if (!ur.ok || !body.includes("<retval>1</retval>")) throw new Error("upload bytes: " + ur.status + " " + body.slice(0, 200));
  return up.json.token;
}
async function getAudioToken(tale) {
  if (audioTokens.has(tale.title)) return audioTokens.get(tale.title);
  const token = await uploadAudio(tale);
  audioTokens.set(tale.title, token);
  return token;
}
async function sendPreview(chatId, tale) {
  if (!tale || !tale.preview) return;
  let token;
  try { token = await getAudioToken(tale); } catch (e) { console.log("audio upload:", String(e)); }
  const caption = `🎧 Отрывок сказки «${esc(tale.title)}» — 3 минуты. Целиком её можно купить на нашем сайте, и она останется с тобой навсегда.`;
  if (token) {
    const att = [{ type: "audio", payload: { token } }, kb([btnLink("💳 Купить целиком на сайте", buyUrl())])];
    let res = await send(chatId, caption, att);
    if (!res.ok && res.json.code === "attachment.not.ready") {
      await sleep(15000);
      res = await send(chatId, caption, att);
    }
    if (res.ok) return;
  }
  await send(chatId, caption + `\n\nПослушать отрывок можно в королевстве: ${taleUrl(tale)}`, [taleKeyboard(tale)]);
}

// ---------- обработка событий ----------
async function handleMessage(u) {
  const m = u.message;
  if (!m || (m.sender && m.sender.is_bot)) return;
  const chatId = m.recipient && m.recipient.chat_id;
  if (!chatId) return;
  const text = ((m.body && m.body.text) || "").trim();
  const low = text.toLowerCase();

  if (low === "/my_stories" || low === "мои сказки") {
    await send(chatId, "Открой личный кабинет и войди с почтой, которой пользовалась на сайте.", [kb([btnLink("📚 Мои сказки", MY_STORIES_URL)])]);
    return;
  }
  if (low === "/start" || low === "начать" || low === "старт" || low === "/help") {
    clearSession(chatId);
    await sendWelcome(chatId);
    return;
  }
  if (low === "/docs" || low === "/privacy") {
    await send(chatId, `Документы Замарочья:\n• <a href="${DOCS}politika.html">Политика конфиденциальности</a>\n• <a href="${DOCS}soglasie.html">Согласие на обработку данных</a>\n• <a href="${DOCS}oferta.html">Публичная оферта</a>\n• <a href="${DOCS}soglashenie.html">Пользовательское соглашение</a>`);
    return;
  }
  if (low === "/forget") { clearSession(chatId); await send(chatId, "Готово — я всё забыла. Можно начать заново."); return; }
  if (!text) { await send(chatId, "Я пока понимаю только текст. Напиши словами, что у тебя происходит, — я рядом."); return; }
  if (CRISIS.some((w) => low.includes(w))) { await send(chatId, CRISIS_TEXT); return; }

  const sess = loadSession(chatId);
  if (AGREE_WORDS.includes(low.replace(/[.✅]/g, "").trim())) {
    saveSession(chatId, true, sess.history);
    await send(chatId, AFTER_CONSENT);
    return;
  }
  if (!sess.consent) { await send(chatId, CONSENT_TEXT, [consentKeyboard()]); return; }

  const cat = await getCatalog();
  const history = sess.history.slice();
  history.push({ role: "user", content: text.slice(0, 1500) });
  const raw = await askAI(history, cat);
  if (raw) {
    const { text: answer, tale } = parseAnswer(raw, cat);
    history.push({ role: "assistant", content: raw });
    saveSession(chatId, true, history);
    const w = tale && where(cat, tale);
    const body = esc(answer) + (tale ? `\n\n📖 <b>«${esc(tale.title)}»</b>${w ? ` — живёт здесь: ${esc(w)}` : ""}.\nНиже — отрывок, его можно послушать прямо здесь. А кнопка откроет книгу в королевстве.` : "");
    await send(chatId, body, tale ? [taleKeyboard(tale)] : [openKeyboard()]);
    if (tale) await sendPreview(chatId, tale);
    return;
  }
  const tale = byKeywords(text, cat);
  const reply = tale
    ? `Кажется, тебе может подойти сказка <b>«${esc(tale.title)}»</b> — ${esc(tale.about)}.\n\nНиже — отрывок, послушай: почувствуешь, твоя ли она.`
    : "Спасибо, что поделилась. Расскажи чуть подробнее, что именно тебя сейчас заморачивает, — и мы вместе распутаем, какая сказка твоя. А ещё можно заглянуть на полку: на каждой книге написано, с какой заморочкой она помогает.";
  saveSession(chatId, true, history);
  await send(chatId, reply, tale ? [taleKeyboard(tale)] : [openKeyboard()]);
  if (tale) await sendPreview(chatId, tale);
}

async function handleCallback(u) {
  const cb = u.callback;
  if (!cb) return;
  const chatId = cb.message && cb.message.recipient && cb.message.recipient.chat_id;
  if (cb.payload === "consent" && chatId) {
    const sess = loadSession(chatId);
    saveSession(chatId, true, sess.history);
    // Заменяем сообщение с согласием на приглашение к разговору, кнопку убираем
    await max("POST", `/answers?callback_id=${encodeURIComponent(cb.callback_id)}`, { message: { text: AFTER_CONSENT, attachments: [] } });
    return;
  }
  await max("POST", `/answers?callback_id=${encodeURIComponent(cb.callback_id)}`, {});
}

async function handleUpdate(u) {
  if (u.update_type === "bot_started") { await sendWelcome(u.chat_id); return; }
  if (u.update_type === "message_callback") { await handleCallback(u); return; }
  if (u.update_type === "message_created") { await handleMessage(u); return; }
}

// ---------- вход Яндекс Функции ----------
const resp = (statusCode, body) => ({ statusCode, headers: { "content-type": "text/plain; charset=utf-8" }, body });
function header(event, name) {
  const h = event.headers || {};
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? h[key] : undefined;
}

module.exports.handler = async function (event) {
  const q = event.queryStringParameters || {};
  const self = process.env.PUBLIC_URL || "";

  if (q.setup !== undefined) {
    if (!process.env.WEBHOOK_SECRET || q.setup !== process.env.WEBHOOK_SECRET) return resp(403, "Неверный ключ");
    if (!self) return resp(200, "Не задан PUBLIC_URL в переменных функции.");
    const res = await max("POST", "/subscriptions", {
      url: self, update_types: ["bot_started", "message_created", "message_callback"], secret: process.env.WEBHOOK_SECRET,
    });
    if (!(res.ok && res.json.success !== false)) return resp(200, "Ошибка подписки: " + res.status + " " + JSON.stringify(res.json));
    // Прогреваем аудио-отрывки отдельным вызовом, чтобы не держать браузер
    void fetch(self + "?preupload=1", { method: "POST", headers: { "X-Max-Bot-Api-Secret": process.env.WEBHOOK_SECRET } }).catch((e) => console.log("preupload dispatch:", String(e)));
    const ai = process.env.YANDEX_API_KEY ? "YandexGPT подключён." : "YandexGPT НЕ настроен (нет API-ключа).";
    return resp(200, `Готово! Бот подключён. ${ai} Открой бота в MAX и нажми «Начать».`);
  }

  if (q.test !== undefined) {
    if (!process.env.WEBHOOK_SECRET || q.test !== process.env.WEBHOOK_SECRET) return resp(403, "Неверный ключ");
    const raw = await askAI([{ role: "user", content: q.q || "не могу уснуть" }], await getCatalog());
    return resp(200, raw || "ИИ не ответил — смотри логи функции.");
  }

  if (event.httpMethod === "POST") {
    if (header(event, "X-Max-Bot-Api-Secret") !== process.env.WEBHOOK_SECRET) return resp(403, "forbidden");
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || "{}");
    if (q.preupload !== undefined) {
      try {
        const cat = await getCatalog();
        for (const tale of cat.tales) {
          if (!tale.preview) continue;
          try { await getAudioToken(tale); console.log("audio готов:", tale.title); } catch (e) { console.log("audio не загружен:", tale.title, String(e)); }
        }
      } catch (e) { console.log("preupload:", String(e)); }
      return resp(200, "ok");
    }
    if (q.bg !== undefined) {
      try { await handleUpdate(JSON.parse(raw)); } catch (e) { console.log("handle:", String(e)); }
      return resp(200, "ok");
    }
    // Вебхук MAX: отвечаем мгновенно, обработку запускаем отдельным вызовом
    try {
      void fetch(self + "?bg=1", {
        method: "POST",
        headers: { "content-type": "application/json", "X-Max-Bot-Api-Secret": process.env.WEBHOOK_SECRET },
        body: raw,
      }).catch((e) => console.log("bg dispatch:", String(e)));
    } catch (e) { console.log("bg dispatch:", String(e)); }
    return resp(200, "ok");
  }

  return resp(200, "Бот «Королевство ЗаМарочье» для MAX работает (Яндекс Cloud + YandexGPT).");
};

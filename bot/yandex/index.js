// Телеграм-бот «Замарочье» — Яндекс Cloud Function (Node.js 22) + YandexGPT.
// Порт Cloudflare-воркера: вся обработка и хранение в РФ (152-ФЗ, локализация).
//
// Переменные окружения функции (Settings → переменные):
//   BOT_TOKEN        — токен от @BotFather
//   WEBHOOK_SECRET   — секретное слово латиницей/цифрами, ≥16 символов
//   YANDEX_API_KEY   — API-ключ сервисного аккаунта с ролью ai.languageModels.user
//   YANDEX_FOLDER_ID — идентификатор каталога (folder) в Яндекс Cloud
//   YDB_ENDPOINT     — например grpcs://ydb.serverless.yandexcloud.net:2135
//   YDB_DATABASE     — например /ru-central1/b1g.../etn...
//   (сервисный аккаунт функции должен иметь роль editor на БД YDB)
//
// Точка входа: index.handler
// Подключение: сделать функцию публичной, открыть
//   https://functions.yandexcloud.net/<id>?setup=<WEBHOOK_SECRET>
// Проверка ИИ:  https://functions.yandexcloud.net/<id>?test=<WEBHOOK_SECRET>&q=не могу уснуть
//
// Память разговора и согласие хранятся в YDB не более 30 минут (TTL), в РФ.
// Если YDB не настроена — запасной режим в оперативной памяти (теряется при холодном старте).

const APP_URL = "https://zamarochie-kingdom-web.website.yandexcloud.net/";
const SITE_URL = "https://zamarochie.ru/"; // исправлено: было sweetly-organic-geranium.tilda.ws
const MY_STORIES_URL = "https://zamarochie.ru/my-stories";
const PICTURE = APP_URL + "poster-v.jpg";
const CATALOG_URL = APP_URL + "catalog.json";
const DOCS = APP_URL + "site/docs/";

const HISTORY_LEN = 10;
const HISTORY_TTL_MS = 30 * 60 * 1000;
const GPT_MODELS = ["yandexgpt-lite/latest", "yandexgpt/latest"];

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
Ты разговариваешь с человеком в Телеграме. Обращайся на «ты», по-русски, тепло, просто и по-человечески, без канцелярита и без эзотерики.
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

// ---------- кнопки ----------
const myStoriesButton = { text: "📚 Мои сказки", url: MY_STORIES_URL };
const openButton = (text = "Открыть дверь") => ({ inline_keyboard: [[{ text, web_app: { url: APP_URL } }], [myStoriesButton]] });
const buyUrl = () => SITE_URL + "#skazki";
const taleUrl = (tale) => APP_URL + "?tale=" + encodeURIComponent(tale.title);
function taleButtons(cat, tale) {
  return { inline_keyboard: [
    [{ text: `📖 Открыть «${tale.title}»`, web_app: { url: taleUrl(tale) } }],
    [{ text: "💳 Купить на сайте", url: buyUrl() }],
    [{ text: "🏰 Погулять по королевству", web_app: { url: APP_URL } }],
  ] };
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return r.json();
}

// ---------- память разговора (YDB, TTL 30 минут; запас — RAM) ----------
const RAM = new Map();
let ydb = null;
async function getYdb() {
  if (ydb) return ydb;
  if (!process.env.YDB_ENDPOINT || !process.env.YDB_DATABASE) return null;
  try {
    const { Driver, getCredentialsFromEnv, Types, withRetries } = require("ydb-sdk");
    // В функции задаётся YDB_METADATA_CREDENTIALS=1 → авторизация через сервисный аккаунт функции
    const driver = new Driver({ endpoint: process.env.YDB_ENDPOINT, database: process.env.YDB_DATABASE, authService: getCredentialsFromEnv() });
    if (!(await driver.ready(10000))) { console.log("YDB driver not ready"); return null; }
    ydb = { driver, Types, withRetries };
    return ydb;
  } catch (e) { console.log("YDB недоступна, режим RAM:", String(e)); return null; }
}
function ramGet(chat) {
  const now = Date.now();
  for (const [k, v] of RAM) if (now - v.t > HISTORY_TTL_MS) RAM.delete(k);
  return RAM.get(chat);
}
async function loadSession(chat) {
  const db = await getYdb();
  if (db) {
    try {
      const { Types, withRetries } = db;
      const rows = await withRetries(() => db.driver.tableClient.withSession(async (s) => {
        const q = `--!syntax_v1
DECLARE $c AS Uint64; SELECT consent, history FROM bot_sessions WHERE chat_id=$c;`;
        const { resultSets } = await s.executeQuery(q, { $c: { type: Types.UINT64, value: String(chat) } });
        const rs = resultSets[0];
        if (!rs || !rs.rows || !rs.rows.length) return null;
        const row = rs.rows[0];
        return { consent: !!row.consent, history: row.history ? JSON.parse(row.history) : [] };
      }));
      if (rows) return rows;
      return { consent: false, history: [] };
    } catch (e) { console.log("YDB read:", String(e)); }
  }
  const r = ramGet(chat);
  return r ? { consent: r.ok, history: r.h } : { consent: false, history: [] };
}
async function saveSession(chat, consent, history) {
  const h = history.slice(-HISTORY_LEN);
  const db = await getYdb();
  if (db) {
    try {
      const { Types, withRetries } = db;
      await withRetries(() => db.driver.tableClient.withSession(async (s) => {
        const q = `--!syntax_v1
DECLARE $c AS Uint64; DECLARE $ok AS Bool; DECLARE $h AS Utf8; DECLARE $t AS Timestamp;
UPSERT INTO bot_sessions (chat_id, consent, history, updated_at) VALUES ($c, $ok, $h, $t);`;
        await s.executeQuery(q, {
          $c: { type: Types.UINT64, value: String(chat) },
          $ok: { type: Types.BOOL, value: consent },
          $h: { type: Types.UTF8, value: JSON.stringify(h) },
          $t: { type: Types.TIMESTAMP, value: String(Date.now() * 1000) },
        });
      }));
      return;
    } catch (e) { console.log("YDB write:", String(e)); }
  }
  RAM.set(chat, { h, t: Date.now(), ok: consent });
}
async function clearSession(chat) {
  RAM.delete(chat);
  const db = await getYdb();
  if (db) {
    try {
      const { Types, withRetries } = db;
      await withRetries(() => db.driver.tableClient.withSession(async (s) => {
        await s.executeQuery(`--!syntax_v1
DECLARE $c AS Uint64; DELETE FROM bot_sessions WHERE chat_id=$c;`, { $c: { type: Types.UINT64, value: String(chat) } });
      }));
    } catch (e) { console.log("YDB delete:", String(e)); }
  }
}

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
  "👇 <b>Чтобы продолжить, нажми кнопку «✅ Согласна, продолжить» внизу экрана</b> — или просто напиши в ответ слово <b>согласна</b>.";
const AGREE = "✅ Согласна, продолжить";
const consentButtons = { keyboard: [[{ text: AGREE }]], resize_keyboard: true, is_persistent: true, input_field_placeholder: "Нажми «Согласна» или напиши «согласна»" };
const AGREE_WORDS = ["согласна", "согласен", "согласна, продолжить", "да", "да, согласна", "да, согласен", "ок", "ok", "согласна!", "согласен!"];
const AFTER_CONSENT = "Спасибо! 🌙 Теперь расскажи своими словами, что тебя сейчас заморачивает: не спится, тревожно, обидно, нет сил… Я подберу твою сказку и пришлю отрывок.\n\nА если хочется просто погулять по королевству — кнопка «Открыть библиотеку» слева от поля ввода.";

// ---------- обработка ----------
async function sendPreview(chat, tale) {
  if (!tale || !tale.preview) return;
  await tg("sendChatAction", { chat_id: chat, action: "upload_voice" });
  await tg("sendAudio", {
    chat_id: chat, audio: APP_URL + tale.preview, title: tale.title, performer: "Нина Марченко · Замарочье",
    caption: `🎧 Отрывок сказки «${esc(tale.title)}» — 3 минуты. Целиком её можно купить на нашем сайте, и она останется с тобой навсегда.`, parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "💳 Купить целиком на сайте", url: buyUrl() }]] },
  });
}

async function handle(update) {
  const msg = update.message;
  if (!msg || !msg.chat) return;
  const chat = msg.chat.id;
  const text = (msg.text || "").trim();
  const low = text.toLowerCase();

  if (msg.chat.type === "private" && (low === "/my_stories" || low === "мои сказки")) {
    await tg("sendMessage", { chat_id: chat, text: "Открой личный кабинет и войди с почтой, которой пользовалась на сайте.", reply_markup: { inline_keyboard: [[myStoriesButton]] } });
    return;
  }
  if (text.startsWith("/start") || text === "/help") {
    await clearSession(chat);
    const sent = await tg("sendPhoto", { chat_id: chat, photo: PICTURE, caption: WELCOME, parse_mode: "HTML", reply_markup: openButton("🏰 Открыть королевство") });
    if (!sent.ok) await tg("sendMessage", { chat_id: chat, text: WELCOME, parse_mode: "HTML", reply_markup: openButton() });
    await tg("sendMessage", { chat_id: chat, text: CONSENT_TEXT, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: consentButtons });
    return;
  }
  if (text === "/docs" || text === "/privacy") {
    await tg("sendMessage", { chat_id: chat, parse_mode: "HTML", disable_web_page_preview: true, text: `Документы Замарочья:\n• <a href="${DOCS}politika.html">Политика конфиденциальности</a>\n• <a href="${DOCS}soglasie.html">Согласие на обработку данных</a>\n• <a href="${DOCS}oferta.html">Публичная оферта</a>\n• <a href="${DOCS}soglashenie.html">Пользовательское соглашение</a>` });
    return;
  }
  if (text === "/forget") { await clearSession(chat); await tg("sendMessage", { chat_id: chat, text: "Готово — я всё забыла. Можно начать заново." }); return; }
  if (!text) { await tg("sendMessage", { chat_id: chat, text: "Я пока понимаю только текст. Напиши словами, что у тебя происходит, — я рядом." }); return; }
  if (CRISIS.some((w) => low.includes(w))) { await tg("sendMessage", { chat_id: chat, text: CRISIS_TEXT, parse_mode: "HTML" }); return; }

  const sess = await loadSession(chat);
  if (text === AGREE || AGREE_WORDS.includes(low.replace(/[.✅]/g, "").trim())) {
    await saveSession(chat, true, sess.history);
    await tg("sendMessage", { chat_id: chat, text: AFTER_CONSENT, reply_markup: { remove_keyboard: true } });
    return;
  }
  if (!sess.consent) { await tg("sendMessage", { chat_id: chat, text: CONSENT_TEXT, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: consentButtons }); return; }

  await tg("sendChatAction", { chat_id: chat, action: "typing" });
  const cat = await getCatalog();
  const history = sess.history.slice();
  history.push({ role: "user", content: text.slice(0, 1500) });
  const raw = await askAI(history, cat);
  if (raw) {
    const { text: answer, tale } = parseAnswer(raw, cat);
    history.push({ role: "assistant", content: raw });
    await saveSession(chat, true, history);
    const w = tale && where(cat, tale);
    const body = esc(answer) + (tale ? `\n\n📖 <b>«${esc(tale.title)}»</b>${w ? ` — живёт здесь: ${esc(w)}` : ""}.\nНиже — отрывок, его можно послушать прямо здесь. А кнопка откроет книгу в королевстве.` : "");
    await tg("sendMessage", { chat_id: chat, text: body, parse_mode: "HTML", ...(tale ? { reply_markup: taleButtons(cat, tale) } : {}) });
    if (tale) await sendPreview(chat, tale);
    return;
  }
  const tale = byKeywords(text, cat);
  const reply = tale
    ? `Кажется, тебе может подойти сказка <b>«${esc(tale.title)}»</b> — ${esc(tale.about)}.\n\nНиже — отрывок, послушай: почувствуешь, твоя ли она.`
    : "Спасибо, что поделилась. Расскажи чуть подробнее, что именно тебя сейчас заморачивает, — и мы вместе распутаем, какая сказка твоя. А ещё можно заглянуть на полку: на каждой книге написано, с какой заморочкой она помогает.";
  await saveSession(chat, true, history);
  await tg("sendMessage", { chat_id: chat, text: reply, parse_mode: "HTML", reply_markup: tale ? taleButtons(cat, tale) : openButton("Открыть королевство") });
  if (tale) await sendPreview(chat, tale);
}

async function handleCallback(q) {
  const chat = q.message && q.message.chat && q.message.chat.id;
  await tg("answerCallbackQuery", { callback_query_id: q.id });
  if (q.data === "ok" && chat) { const s = await loadSession(chat); await saveSession(chat, true, s.history); await tg("sendMessage", { chat_id: chat, text: AFTER_CONSENT }); return; }
  const m = /^p:(\d+)$/.exec(q.data || "");
  if (!chat || !m) return;
  const cat = await getCatalog();
  const tale = cat.tales[+m[1]];
  if (!tale || !tale.preview) return;
  await sendPreview(chat, tale);
}

// ---------- вход Яндекс Функции ----------
const resp = (statusCode, body, headers) => ({ statusCode, headers: { "content-type": "text/plain; charset=utf-8", ...(headers || {}) }, body });
function header(event, name) {
  const h = event.headers || {};
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? h[key] : undefined;
}

module.exports.handler = async function (event) {
  const q = event.queryStringParameters || {};
  const origin = `https://functions.yandexcloud.net/${process.env.FUNCTION_ID || ""}`;

  if (q.setup !== undefined) {
    if (!process.env.WEBHOOK_SECRET || q.setup !== process.env.WEBHOOK_SECRET) return resp(403, "Неверный ключ");
    const hook = q.url || origin;
    const res = await tg("setWebhook", { url: hook, secret_token: process.env.WEBHOOK_SECRET, allowed_updates: ["message", "callback_query"] });
    const ai = process.env.YANDEX_API_KEY ? "YandexGPT подключён." : "YandexGPT НЕ настроен (нет API-ключа).";
    return resp(200, res.ok ? `Готово! Бот подключён. ${ai} Память разговора — YDB, 30 минут, РФ. Открой бота в Телеграме и нажми Start.` : "Ошибка: " + JSON.stringify(res));
  }
  if (q.test !== undefined) {
    if (!process.env.WEBHOOK_SECRET || q.test !== process.env.WEBHOOK_SECRET) return resp(403, "Неверный ключ");
    const raw = await askAI([{ role: "user", content: q.q || "не могу уснуть" }], await getCatalog());
    return resp(200, raw || "ИИ не ответил — смотри логи функции.");
  }
  if (q.tg !== undefined) {
    if (!process.env.WEBHOOK_SECRET || q.tg !== process.env.WEBHOOK_SECRET) return resp(403, "Неверный ключ");
    const t = Date.now();
    try {
      const r = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/getMe`);
      const j = await r.json();
      return resp(200, `telegram getMe ok=${j.ok} secs=${((Date.now() - t) / 1000).toFixed(2)}`);
    } catch (e) {
      return resp(200, `telegram getMe FAIL secs=${((Date.now() - t) / 1000).toFixed(2)} err=${String(e && e.cause || e)}`);
    }
  }
  if (event.httpMethod === "POST") {
    if (header(event, "X-Telegram-Bot-Api-Secret-Token") !== process.env.WEBHOOK_SECRET) return resp(403, "forbidden");
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || "{}");
      const update = JSON.parse(raw);
      if (update.callback_query) await handleCallback(update.callback_query);
      else await handle(update);
    } catch (e) { console.log("handle:", String(e)); }
    return resp(200, "ok");
  }
  return resp(200, "Бот «Замарочье» работает (Яндекс Cloud + YandexGPT).");
};
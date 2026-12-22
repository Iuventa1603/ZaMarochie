// Бот «Замарочье» для мессенджера MAX — функция Яндекс Облака (Cloud Functions, Node.js 22).
// На «Начать» присылает приветствие с кнопкой в библиотеку,
// на любое сообщение подсказывает подходящую сказку.
//
// Переменные окружения (в настройках версии функции), в код их не вписывать:
//   BOT_TOKEN      — токен бота из «MAX для партнёров» (Чат-боты → Интеграция → Получить токен)
//   WEBHOOK_SECRET — секретное слово латиницей/цифрами, не короче 16 символов
//   BOT_USERNAME   — (по желанию) публичное имя бота в MAX; когда к боту подключено
//                    мини-приложение, кнопка будет открывать библиотеку прямо внутри MAX
//
// Точка входа: index.handler
// Подключение: функция публичная, один раз открыть в браузере
//   https://functions.yandexcloud.net/<id-функции>?setup=<WEBHOOK_SECRET>

const https = require("node:https");

const API = process.env.MAX_API_URL || "https://platform-api2.max.ru";
const APP_URL = "https://zamarochie-kingdom-web.website.yandexcloud.net/";
const MY_STORIES_URL = "https://zamarochie.ru/my-stories";
const PICTURE = APP_URL + "poster-v.jpg";

const WELCOME =
  "<b>Тебя здесь уже ждут.</b>\n\n" +
  "Добро пожаловать в Замарочье — мир сказок-медитаций. Для каждой жизненной ситуации здесь есть своя сказка: " +
  "когда не спится, тревожно, тяжело после родов, мучает чувство вины или хочется вернуть себе чувство меры.\n\n" +
  "Нажми «Открыть дверь» — за ней полка с книгами. Выбери свою и послушай отрывок бесплатно.\n\n" +
  "А если не знаешь, с чего начать, просто напиши мне, что тебя сейчас беспокоит, — я подскажу сказку.";

// Подбор сказки по словам из сообщения
const TALES = [
  { t: "Ночной настройщик", w: ["сон", "спать", "усну", "засып", "бессон", "не сплю", "ночь", "ночью"] },
  { t: "Бюро потерянных выдохов", w: ["расслаб", "напряж", "устал", "выдох", "зажат"] },
  { t: "Небо держится само", w: ["тревог", "тревож", "страх", "боюсь", "контрол", "волну", "паник"] },
  { t: "Маяк, который зажгла ты", w: ["роды", "родил", "после родов", "малыш", "младен", "декрет"] },
  { t: "Мастерская Первого Года", w: ["первый год", "мама", "мамой", "ребён", "ребен"] },
  { t: "Двое на одном мосту", w: ["муж", "пара", "отношен", "близост", "ссор", "супруг"] },
  { t: "Сад, который знает меру", w: ["еда", "ем ", "есть много", "переед", "похуд", "вес", "сладк", "аппетит"] },
  { t: "День Взвешивания", w: ["вина", "виню", "винов", "стыд", "сожале"] },
];

// Если человеку очень плохо — не продаём сказку, а даём живую помощь
const CRISIS = ["не хочу жить", "покончить", "суицид", "умереть", "убить себя", "нет смысла жить"];
const CRISIS_TEXT =
  "Мне очень жаль, что тебе сейчас так тяжело. Сказка здесь не заменит живого человека рядом.\n\n" +
  "Пожалуйста, позвони прямо сейчас: <b>112</b> — экстренная помощь, или напиши кому-то из близких, чтобы он был рядом. " +
  "Ты не обязана справляться с этим одна.";

// ---------- запросы к MAX ----------
// С июля 2026 API MAX работает с сертификатом Минцифры. Если среда его не знает,
// запрос повторяется без проверки сертификата (и это пишется в логи).
const CERT_ERRORS = ["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "CERT_UNTRUSTED", "DEPTH_ZERO_SELF_SIGNED_CERT"];
let insecure = false;

function request(method, path, body, allowInsecure) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const u = new URL(API + path);
    const req = https.request(
      {
        method, hostname: u.hostname, path: u.pathname + u.search, timeout: 8000,
        rejectUnauthorized: !allowInsecure,
        headers: { Authorization: process.env.BOT_TOKEN, "Content-Type": "application/json", ...(data ? { "Content-Length": Buffer.byteLength(data) } : {}) },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let json = {};
          try { json = raw ? JSON.parse(raw) : {}; } catch (_) { json = { raw }; }
          resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, json });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

async function max(method, path, body) {
  try {
    return await request(method, path, body, insecure);
  } catch (e) {
    if (!insecure && CERT_ERRORS.includes(e.code)) {
      console.log("Сертификат MAX не распознан средой, повторяю без проверки:", e.code);
      insecure = true;
      return request(method, path, body, true);
    }
    throw e;
  }
}

// ---------- сообщения ----------
const myStoriesButton = { type: "link", text: "Мои сказки", url: MY_STORIES_URL };

function keyboard(text) {
  if (!text) return { type: "inline_keyboard", payload: { buttons: [[myStoriesButton]] } };
  const button = process.env.BOT_USERNAME
    ? { type: "open_app", text, web_app: process.env.BOT_USERNAME }
    : { type: "link", text, url: APP_URL };
  return { type: "inline_keyboard", payload: { buttons: [[button], [myStoriesButton]] } };
}

async function send(chatId, text, opts = {}) {
  const attachments = [];
  if (opts.picture) attachments.push({ type: "image", payload: { url: PICTURE } });
  if (opts.button || opts.myStories) attachments.push(keyboard(opts.button));
  const path = `/messages?chat_id=${encodeURIComponent(chatId)}`;
  let res = await max("POST", path, { text, format: "html", attachments });
  if (!res.ok && opts.picture) {
    console.log("Картинка не отправилась, шлю без неё:", JSON.stringify(res.json));
    res = await max("POST", path, { text, format: "html", attachments: attachments.filter((a) => a.type !== "image") });
  }
  if (!res.ok) console.log("Ошибка отправки:", res.status, JSON.stringify(res.json));
  return res;
}

function pickTale(text) {
  const s = " " + text.toLowerCase() + " ";
  return TALES.find((x) => x.w.some((w) => s.includes(w)));
}

// Мужское царство: локации, сказки которых пока пишутся
const MEN_PLACES = [
  {
    t: "Мост согласия", land: "dvoe",
    w: ["мост согласия", "ссора", "ссоры", "поссорились", "ревность", "измена", "доверие", "недоверие", "отдалились", "мириться", "помириться", "конфликт в паре"],
    d: "В мужском царстве есть локация «Мост согласия» с подлокациями «Два кирпича», «Фонарь беседы» и «Мешочек с золотыми монетами» — про дистанцию в паре, ссоры по кругу и доверие после обмана.",
  },
  {
    t: "Приют чужестранца", land: "otdyh",
    w: ["приют чужестранца", "выгорание", "перегрузка", "перегруз", "нет сил", "сил не осталось", "устал", "усталость", "напряжение", "не могу расслабиться", "не могу отдохнуть", "передышка"],
    d: "В мужском царстве есть локация «Приют чужестранца» с подлокациями «Деревянный настил», «Свёрнутый парус» и «Крытый причал» — про напряжение в теле, выгорание и умение заканчивать рабочий день.",
  },
];
function pickPlace(text) {
  const s = " " + text.toLowerCase() + " ";
  return MEN_PLACES.find((x) => x.w.some((w) => s.includes(w)));
}

async function handleUpdate(u) {
  if (u.update_type === "bot_started") {
    await send(u.chat_id, WELCOME, { picture: true, button: "Открыть дверь" });
    return;
  }
  if (u.update_type !== "message_created" || !u.message) return;
  const m = u.message;
  if (m.sender && m.sender.is_bot) return;
  const chatId = m.recipient && m.recipient.chat_id;
  const text = ((m.body && m.body.text) || "").trim();
  const low = text.toLowerCase();
  if (!chatId) return;

  if (low === "/my_stories" || low === "мои сказки") {
    await send(chatId, "Открой личный кабинет и войди с почтой, которой пользовалась на сайте.", { myStories: true });
    return;
  }
  if (low === "/start" || low === "начать" || low === "старт" || low === "/help") {
    await send(chatId, WELCOME, { picture: true, button: "Открыть дверь" });
    return;
  }
  if (CRISIS.some((w) => low.includes(w))) {
    await send(chatId, CRISIS_TEXT);
    return;
  }
  const tale = text && pickTale(text);
  const place = !tale && text && pickPlace(text);
  const reply = tale
    ? `Кажется, тебе может подойти сказка <b>«${tale.t}»</b>. Открой библиотеку, найди её на полке и послушай отрывок — почувствуешь, твоя ли она.`
    : place
      ? `${place.d} Сказки этой локации уже пишутся. Посмотреть локацию на сайте: https://zamarochie-kingdom-web.website.yandexcloud.net/index.html?kingdom=men&place=${place.land}`
      : "Спасибо, что поделилась. Загляни в библиотеку: на каждой книге написано, с какой ситуацией она помогает. Начни с той, что отзовётся.";
  await send(chatId, reply, { button: "Открыть библиотеку" });
}

// ---------- вход функции ----------
const answer = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "text/plain; charset=utf-8" }, body });

function header(event, name) {
  const h = event.headers || {};
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? h[key] : undefined;
}

module.exports.handler = async function (event, context) {
  const q = event.queryStringParameters || {};

  // Одноразовая настройка: подписать бота на адрес этой функции
  if (q.setup !== undefined) {
    if (q.setup !== process.env.WEBHOOK_SECRET) return answer(403, "Неверный ключ");
    const hook = `https://functions.yandexcloud.net/${context.functionName}`;
    try {
      const res = await max("POST", "/subscriptions", {
        url: hook, update_types: ["bot_started", "message_created"], secret: process.env.WEBHOOK_SECRET,
      });
      return answer(200, res.ok && res.json.success !== false
        ? "Готово! Бот подключён. Открой его в MAX и нажми «Начать»."
        : "Ошибка: " + res.status + " " + JSON.stringify(res.json));
    } catch (e) {
      return answer(200, "Ошибка связи с MAX: " + (e.code || e.message));
    }
  }

  // События от MAX
  if (event.httpMethod === "POST") {
    if (header(event, "X-Max-Bot-Api-Secret") !== process.env.WEBHOOK_SECRET) return answer(403, "forbidden");
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "{}";
      await handleUpdate(JSON.parse(raw));
    } catch (e) {
      console.log(e);
    }
    return answer(200, "ok");
  }

  return answer(200, "Бот «Замарочье» работает.");
};

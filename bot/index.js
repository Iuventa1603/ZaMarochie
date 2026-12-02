// Телеграм-бот «Заморочье» — функция Яндекс Облака (Cloud Functions, Node.js).
// Отвечает на /start приветствием с кнопкой, которая открывает библиотеку,
// а на любое сообщение подсказывает подходящую сказку.
//
// Переменные окружения (в настройках версии функции), в код их не вписывать:
//   BOT_TOKEN      — токен от @BotFather
//   WEBHOOK_SECRET — любое слово латиницей, например skazki2026
//
// Точка входа: index.handler
// Подключение: сделать функцию публичной и один раз открыть в браузере
//   https://functions.yandexcloud.net/<id-функции>?setup=<WEBHOOK_SECRET>

const APP_URL = "https://iuventa1603.github.io/ZaMarochie/";
const PICTURE = APP_URL + "poster-v.jpg";

const WELCOME =
  "<b>Тебя здесь уже ждут.</b>\n\n" +
  "Добро пожаловать в Заморочье — мир сказок-медитаций. Для каждой жизненной ситуации здесь есть своя сказка: " +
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

const openButton = (text = "Открыть дверь") => ({
  inline_keyboard: [[{ text, web_app: { url: APP_URL } }]],
});

async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

function pickTale(text) {
  const s = " " + text.toLowerCase() + " ";
  return TALES.find((x) => x.w.some((w) => s.includes(w)));
}

async function handleUpdate(update) {
  const msg = update.message;
  if (!msg || !msg.chat) return;
  const chat = msg.chat.id;
  const text = (msg.text || "").trim();
  const low = text.toLowerCase();

  if (text.startsWith("/start") || text === "/help") {
    const sent = await tg("sendPhoto", {
      chat_id: chat, photo: PICTURE, caption: WELCOME, parse_mode: "HTML", reply_markup: openButton(),
    });
    if (!sent.ok) {
      await tg("sendMessage", { chat_id: chat, text: WELCOME, parse_mode: "HTML", reply_markup: openButton() });
    }
    return;
  }

  if (CRISIS.some((w) => low.includes(w))) {
    await tg("sendMessage", { chat_id: chat, text: CRISIS_TEXT, parse_mode: "HTML" });
    return;
  }

  const tale = text && pickTale(text);
  const reply = tale
    ? `Кажется, тебе может подойти сказка <b>«${tale.t}»</b>. Открой библиотеку, найди её на полке и послушай отрывок — почувствуешь, твоя ли она.`
    : "Спасибо, что поделилась. Загляни в библиотеку: на каждой книге написано, с какой ситуацией она помогает. Начни с той, что отзовётся.";
  await tg("sendMessage", { chat_id: chat, text: reply, parse_mode: "HTML", reply_markup: openButton("Открыть библиотеку") });
}

const text = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "text/plain; charset=utf-8" }, body });

function header(event, name) {
  const h = event.headers || {};
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? h[key] : undefined;
}

module.exports.handler = async function (event, context) {
  const q = event.queryStringParameters || {};

  // Одноразовая настройка: привязать бота к адресу этой функции
  if (q.setup !== undefined) {
    if (q.setup !== process.env.WEBHOOK_SECRET) return text(403, "Неверный ключ");
    const hook = q.url || `https://functions.yandexcloud.net/${context.functionName}`;
    const res = await tg("setWebhook", { url: hook, secret_token: process.env.WEBHOOK_SECRET, allowed_updates: ["message"] });
    return text(200, res.ok ? "Готово! Бот подключён. Открой его в Телеграме и нажми Start." : "Ошибка: " + JSON.stringify(res));
  }

  // Сообщения от Телеграма
  if (event.httpMethod === "POST") {
    if (header(event, "X-Telegram-Bot-Api-Secret-Token") !== process.env.WEBHOOK_SECRET) return text(403, "forbidden");
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "{}";
      await handleUpdate(JSON.parse(raw));
    } catch (e) {
      console.log(e);
    }
    return text(200, "ok");
  }

  return text(200, "Бот «Заморочье» работает.");
};

// Телеграм-бот «Заморочье» — Cloudflare Worker со встроенным ИИ (Workers AI).
// Бот ведёт живой разговор: бережно отвечает, может задать уточняющий вопрос
// и, когда понимает ситуацию, советует сказку из каталога с кнопкой в библиотеку.
// Если ИИ недоступен, сказка подбирается по ключевым словам.
//
// Секреты (Settings → Variables and Secrets), в код их не вписывать:
//   BOT_TOKEN      — токен от @BotFather
//   WEBHOOK_SECRET — секретное слово латиницей и цифрами, не короче 16 символов
// Привязки (Settings → Bindings):
//   AI  — Workers AI
//   MEM — KV namespace (память разговора; без неё бот помнит только последнее сообщение)
//
// Подключение: после публикации один раз открыть в браузере
//   https://<адрес-воркера>/setup?key=<WEBHOOK_SECRET>

const APP_URL = "https://iuventa1603.github.io/ZaMarochie/";
const PICTURE = APP_URL + "poster-v.jpg";
// Сначала большая модель (лучше понимает русский), при сбое — модель поменьше
const AI_MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct"];
const HISTORY_LEN = 10;                 // сколько последних реплик помнить
const HISTORY_TTL = 60 * 60 * 24 * 7;   // память живёт неделю

const WELCOME =
  "<b>Знакомо, когда голова крутит одно и то же, а распутать никак?</b>\n\n" +
  "Тссс… Тогда ты пришла по адресу. Ты только что перешла границу Заморочья.\n\n" +
  "Сюда стекаются все заморочки на свете — и здесь же они распутываются. Не советами и не лекциями, а сказками. " +
  "Ты закрываешь глаза, попадаешь в мир, где никогда не была, сама выбираешь, как поступить, — " +
  "и что-то внутри тихонько встаёт на место.\n\n" +
  "За дверью уже ждёт полка с книгами. Одна из них — про тебя.\n\n" +
  "Толкни дверь 👇 или просто расскажи мне, что тебя сейчас заморачивает, — и я найду твою сказку.";

// Каталог берётся из того же файла, что и библиотека (catalog.json на GitHub),
// поэтому новые сказки появляются и в боте, и в мини-приложении одновременно.
const CATALOG_URL = APP_URL + "catalog.json";

// Ключевые слова для запасного подбора без ИИ — по землям
const LAND_WORDS = {
  zatrevozhye: ["тревог", "тревож", "страх", "боюсь", "контрол", "волну", "паник"],
  zabessonye: ["сон", "спать", "усну", "засып", "бессон", "не сплю", "ночью"],
  otdohnovye: ["расслаб", "напряж", "устал", "выдох", "зажат", "выгор"],
  zaobidye: ["обид", "злюсь", "злость", "раздраж", "простить"],
  otpustye: ["вина", "виню", "винов", "стыд", "сожале", "корю"],
  samotsvetye: ["неувер", "недостаточн", "сравнива", "самооцен", "не нрав"],
  pereputye: ["выбор", "выбрать", "решени", "перемен", "не знаю чего"],
  zaodno: ["муж", "пара", "отношен", "близост", "ссор", "супруг", "обним", "ревн"],
  zarazluchye: ["расстал", "развод", "бросил", "утрат", "умер", "горе", "тоск"],
  zaodinochye: ["одинок", "одна", "никто не понимает", "друзей нет"],
  kolybelye: ["роды", "родил", "после родов", "малыш", "младен", "декрет", "беремен"],
  merye: ["еда", "ем ", "переед", "похуд", "вес", "сладк", "аппетит", "заед"],
  zadumye: ["прокраст", "откладыва", "лень", "нет сил начать", "работ", "деньг"],
};

// Запасной каталог — если catalog.json вдруг недоступен
const FALLBACK = {
  lands: [],
  tales: [
    { title: "Бюро потерянных выдохов", land: "otdohnovye", about: "для тех, кто к вечеру всё ещё в напряжении и не может расслабиться" },
    { title: "Небо держится само", land: "zatrevozhye", about: "когда тревожно; для тех, кто привык всё держать на себе и боится отпустить контроль" },
    { title: "Маяк, который зажгла ты", land: "kolybelye", about: "для мамы, которой тяжело в первые месяцы после родов с малышом" },
    { title: "Двое на одном мосту", land: "zaodno", about: "для мамы, которая хочет сохранить близость с мужем после рождения ребёнка; отношения в паре" },
    { title: "Сад, который знает меру", land: "merye", about: "когда хочется есть больше, чем нужно; мягко вернуть чувство меры в еде без запретов" },
    { title: "День Взвешивания", land: "otpustye", about: "когда мучает чувство вины, человек снова и снова винит себя" },
  ],
};

let cache = { at: 0, data: null };
async function getCatalog() {
  if (cache.data && Date.now() - cache.at < 5 * 60 * 1000) return cache.data;
  try {
    const r = await fetch(CATALOG_URL, { cf: { cacheTtl: 300 } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const c = await r.json();
    if (!c.tales || !c.tales.length) throw new Error("пустой каталог");
    // советуем только записанные сказки (у которых уже есть отрывок)
    const ready = { lands: c.lands || [], tales: c.tales.filter((t) => t.preview) };
    cache = { at: Date.now(), data: ready.tales.length ? ready : c };
    return cache.data;
  } catch (e) {
    console.log("catalog.json недоступен, беру запасной:", String(e));
    return cache.data || FALLBACK;
  }
}

function systemPrompt(cat) {
  const landName = (id) => (cat.lands.find((l) => l.id === id) || {}).name;
  const list = cat.tales.map((x, i) => `${i + 1}. «${x.title}»${landName(x.land) ? ` (земля ${landName(x.land)})` : ""} — ${x.about}`).join("\n");
  return SYSTEM_PROMPT.replace("{{CATALOG}}", list);
}

const SYSTEM_PROMPT = `Ты — тёплый проводник Заморочья, страны сказок-медитаций, которые пишет и озвучивает врач-психотерапевт Нина Марченко по своему методу «Сказка с выбором».
Ты разговариваешь с человеком в Телеграме. Обращайся на «ты», по-русски, тепло, просто и по-человечески, без канцелярита и без эзотерики.
Ты говоришь в духе Заморочья — страны, где распутываются заморочки: немного сказочно и загадочно, но по делу. Можно сказать «давай распутаем», «твоя сказка уже ждёт на полке». Не переигрывай — живой человек важнее красивых слов.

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

// Если человеку очень плохо — не продаём сказку, а даём живую помощь
const CRISIS = ["не хочу жить", "покончить", "суицид", "умереть", "убить себя", "нет смысла жить", "порезать себя"];
const CRISIS_TEXT =
  "Мне очень жаль, что тебе сейчас так тяжело. Сказка здесь не заменит живого человека рядом.\n\n" +
  "Пожалуйста, позвони прямо сейчас: <b>112</b> — экстренная помощь, или напиши кому-то из близких, чтобы он был рядом. " +
  "Ты не обязана справляться с этим одна.";

const openButton = (text = "Открыть дверь") => ({
  inline_keyboard: [[{ text, web_app: { url: APP_URL } }]],
});

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

// ---------- память разговора ----------
async function loadHistory(env, chat) {
  if (!env.MEM) return [];
  try { return JSON.parse((await env.MEM.get(`h:${chat}`)) || "[]"); } catch { return []; }
}
async function saveHistory(env, chat, history) {
  if (!env.MEM) return;
  try { await env.MEM.put(`h:${chat}`, JSON.stringify(history.slice(-HISTORY_LEN)), { expirationTtl: HISTORY_TTL }); } catch (e) { console.log("Память:", e); }
}
async function clearHistory(env, chat) {
  if (env.MEM) { try { await env.MEM.delete(`h:${chat}`); } catch {} }
}

// ---------- ИИ ----------
async function askAI(env, history, cat) {
  if (!env.AI) return null;
  const messages = [{ role: "system", content: systemPrompt(cat) }, ...history];
  for (const model of AI_MODELS) {
    try {
      const res = await env.AI.run(model, { messages, max_tokens: 400, temperature: 0.6 });
      const text = ((res && res.response) || "").trim();
      if (text) return text;
      console.log("Пустой ответ от", model);
    } catch (e) {
      console.log("Ошибка модели", model, String(e));
    }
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
  const land = Object.keys(LAND_WORDS).find((id) => LAND_WORDS[id].some((w) => s.includes(w)));
  return land ? cat.tales.find((x) => x.land === land) || null : null;
}

// ---------- обработка сообщений ----------
async function handle(update, env) {
  const msg = update.message;
  if (!msg || !msg.chat) return;
  const chat = msg.chat.id;
  const text = (msg.text || "").trim();
  const low = text.toLowerCase();

  if (text.startsWith("/start") || text === "/help") {
    await clearHistory(env, chat);
    const sent = await tg(env, "sendPhoto", {
      chat_id: chat, photo: PICTURE, caption: WELCOME, parse_mode: "HTML", reply_markup: openButton(),
    });
    if (!sent.ok) {
      await tg(env, "sendMessage", { chat_id: chat, text: WELCOME, parse_mode: "HTML", reply_markup: openButton() });
    }
    return;
  }
  if (!text) {
    await tg(env, "sendMessage", { chat_id: chat, text: "Я пока понимаю только текст. Напиши словами, что у тебя происходит, — я рядом." });
    return;
  }

  if (CRISIS.some((w) => low.includes(w))) {
    await tg(env, "sendMessage", { chat_id: chat, text: CRISIS_TEXT, parse_mode: "HTML" });
    return;
  }

  await tg(env, "sendChatAction", { chat_id: chat, action: "typing" });

  const cat = await getCatalog();
  const history = await loadHistory(env, chat);
  history.push({ role: "user", content: text.slice(0, 1500) });

  const raw = await askAI(env, history, cat);
  if (raw) {
    const { text: answer, tale } = parseAnswer(raw, cat);
    history.push({ role: "assistant", content: raw });
    await saveHistory(env, chat, history);
    const body = esc(answer) + (tale ? `\n\n📖 <b>«${esc(tale.title)}»</b> — найди её на полке и послушай отрывок.` : "");
    await tg(env, "sendMessage", {
      chat_id: chat, text: body, parse_mode: "HTML",
      ...(tale ? { reply_markup: openButton("Открыть библиотеку") } : {}),
    });
    return;
  }

  // Запасной вариант без ИИ
  const tale = byKeywords(text, cat);
  const reply = tale
    ? `Кажется, тебе может подойти сказка <b>«${esc(tale.title)}»</b> — ${esc(tale.about)}.\n\nОткрой библиотеку, найди её на полке и послушай отрывок — почувствуешь, твоя ли она.`
    : "Спасибо, что поделилась. Расскажи чуть подробнее, что именно тебя сейчас заморачивает, — и мы вместе распутаем, какая сказка твоя. А ещё можно заглянуть на полку: на каждой книге написано, с какой заморочкой она помогает.";
  await tg(env, "sendMessage", { chat_id: chat, text: reply, parse_mode: "HTML", reply_markup: openButton("Открыть библиотеку") });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Одноразовая настройка: привязать бота к этому адресу
    if (url.pathname === "/setup") {
      if (!env.WEBHOOK_SECRET || url.searchParams.get("key") !== env.WEBHOOK_SECRET) return new Response("Неверный ключ", { status: 403 });
      const res = await tg(env, "setWebhook", {
        url: `${url.origin}/hook`, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message"],
      });
      const ai = env.AI ? "ИИ подключён." : "ИИ НЕ подключён.";
      const mem = env.MEM ? "Память подключена." : "Память НЕ подключена.";
      return new Response(res.ok ? `Готово! Бот подключён. ${ai} ${mem} Открой его в Телеграме и нажми Start.` : "Ошибка: " + JSON.stringify(res),
        { headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    // Проверка ИИ: /test?key=<WEBHOOK_SECRET>&q=текст
    if (url.pathname === "/test") {
      if (!env.WEBHOOK_SECRET || url.searchParams.get("key") !== env.WEBHOOK_SECRET) return new Response("Неверный ключ", { status: 403 });
      const q = url.searchParams.get("q") || "не могу уснуть";
      const raw = await askAI(env, [{ role: "user", content: q }], await getCatalog());
      return new Response(raw ? raw : "ИИ не ответил — смотри логи (Observability).", { headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    if (url.pathname === "/hook" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      const update = await request.json().catch(() => ({}));
      // отвечаем Телеграму сразу, а разговор ведём в фоне
      ctx.waitUntil(handle(update, env).catch((e) => console.log(e)));
      return new Response("ok");
    }

    return new Response("Бот «Заморочье» работает.", { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

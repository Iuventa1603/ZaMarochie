// Телеграм-бот «Замарочье» — Cloudflare Worker со встроенным ИИ (Workers AI).
// Бот ведёт живой разговор: бережно отвечает, может задать уточняющий вопрос
// и, когда понимает ситуацию, советует сказку из каталога с кнопкой в библиотеку.
// Если ИИ недоступен, сказка подбирается по ключевым словам.
//
// Секреты (Settings → Variables and Secrets), в код их не вписывать:
//   BOT_TOKEN      — токен от @BotFather
//   WEBHOOK_SECRET — секретное слово латиницей и цифрами, не короче 16 символов
// Привязки (Settings → Bindings):
//   AI  — Workers AI
//   MEM — KV namespace (только служебная отметка настройки; переписку бот НЕ сохраняет — держит в оперативной памяти до 30 минут)
//
// Подключение: после публикации один раз открыть в браузере
//   https://<адрес-воркера>/setup?key=<WEBHOOK_SECRET>

const APP_URL = "https://zamarochie-kingdom-web.website.yandexcloud.net/";
const MY_STORIES_URL = "https://zamarochie.ru/my-stories";
const PICTURE = APP_URL + "poster-v.jpg";
// Сначала большая модель (лучше понимает русский), при сбое — модель поменьше
const AI_MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct"];
const HISTORY_LEN = 10;                 // сколько последних реплик помнить
const HISTORY_TTL = 30 * 60 * 1000;     // разговор помним 30 минут — только в оперативной памяти, на диск ничего не пишем

const WELCOME =
  "<b>Тссс… Ты только что прошла через ворота Замарочья</b> ✨ — волшебного королевства, где распутываются заморочки.\n\n" +
  "Здесь живут сказки-медитации для взрослых. Закрываешь глаза, попадаешь в историю — и через полчаса внутри становится тише: легче уснуть, отпускает тревога, обида, усталость.\n\n" +
  "<b>Найти свою сказку можно двумя путями:</b>\n\n" +
  "🏰 <b>Погулять по королевству.</b> Нажми «Открыть королевство» под этим сообщением или кнопку «Открыть библиотеку» слева от поля ввода. Там карта: у каждой заморочки своё место, в каждом месте — полки со сказками. Отрывки — бесплатно.\n\n" +
  "💬 <b>Просто написать мне.</b> Расскажи своими словами, что тебя сейчас беспокоит, — я подберу сказку и сразу пришлю отрывок послушать.\n\n" +
  "Сказки пишут врач-психотерапевт Нина Марченко и психолог Дарья Фигурнова.";

// Каталог берётся из того же файла, что и библиотека (catalog.json на GitHub),
// поэтому новые сказки появляются и в боте, и в мини-приложении одновременно.
const CATALOG_URL = APP_URL + "catalog.json";

// Ключевые слова для запасного подбора без ИИ — по землям
const LAND_WORDS = {
  zasypaysk: ["не могу уснуть", "усну", "засып", "бессон", "не сплю", "спать"],
  "nochnye-mysli": ["ночью", "просыпаюсь", "мысли крутятся"],
  "sladkie-sny": ["кошмар", "сны", "снится"],
  vydohovo: ["расслаб", "напряж", "стресс", "выдох", "зажат"],
  podzaryadsk: ["выгор", "нет сил", "устал", "вымотан"],
  otleglo: ["тревог", "тревож", "контрол", "накручив", "волну"],
  hrabrov: ["страх", "боюсь", "фобия"],
  "bez-paniki": ["паник"],
  ostyvaysk: ["злюсь", "злость", "раздраж", "бешу", "срываюсь"],
  otpustinsk: ["обид", "простить"],
  prostigorsk: ["вина", "виню", "винов", "сожале", "корю"],
  "bez-styda": ["стыд", "стыдно"],
  svetleevo: ["грусть", "грустно", "хандр", "тоскливо"],
  solnechny: ["апати", "ничего не хочется", "пустот"],
  "sama-sebe-tsenna": ["неувер", "недостаточн", "самооцен"],
  neidealsk: ["перфекц", "идеальн", "ошиб"],
  smelovo: ["осужд", "что подумают", "сравнива"],
  netushki: ["отказ", "сказать нет", "угожда", "пользуются"],
  zaodno: ["отдалил", "близост", "обним", "холодн"],
  mirilovo: ["ссор", "ругаем", "конфликт с муж"],
  doverinsk: ["ревн", "измен", "не довер"],
  polovinkino: ["не могу встретить", "одна", "нет мужчины", "найти пару"],
  otbolelo: ["расстал", "развод", "бросил", "ушёл", "ушел"],
  "svetlaya-pamyat": ["умер", "умерла", "смерть", "утрат", "горе", "похорон"],
  rodniki: ["мама не", "отец", "родител", "папа"],
  poladinsk: ["свекров", "родн", "тёща", "теща"],
  detinets: ["в детстве", "детск", "не любили"],
  ozhidansk: ["беремен", "жду ребёнка", "жду ребенка", "страх родов"],
  mayachny: ["роды", "родил", "после родов", "младен", "декрет"],
  pervotsvet: ["первый год", "ничего не успеваю", "малыш"],
  podrastaysk: ["подрост", "воспитан", "каприз"],
  terpenie: ["срываюсь на дет", "плохая мать", "кричу на"],
  vstrechino: ["одинок", "никто не понимает", "друзей нет"],
  razgovorsk: ["стесня", "трудно общаться", "знакомиться"],
  poladyevo: ["коллег", "начальник", "в коллективе"],
  pereputye: ["выбор", "выбрать", "решени", "не знаю чего"],
  novoselye: ["переезд", "переехал", "эмигр"],
  novolunie: ["перемен", "кризис", "возраст"],
  "bodryy-rodnik": ["прокраст", "откладыва", "лень", "мотивац", "собраться"],
  prizvanyevo: ["работ", "призван", "своё дело", "свое дело"],
  izobilsk: ["деньг", "денег", "нехватк", "кредит"],
  brosaysk: ["курить", "курю", "бросить", "привычк"],
  oflaynovo: ["телефон", "соцсет", "залипа"],
  hvatilovo: ["покупк", "трачу", "шопинг"],
  vdohnovensk: ["вдохнов", "творч"],
  mechtagrad: ["мечт"],
  vmerovo: ["еда", "ем ", "переед", "заед", "сладк", "аппетит", "похуд"],
  zerkalsk: ["внешност", "тело не", "отражени", "вес"],
  tselebsk: ["болит", "болезн", "диагноз", "психосомат"],
};

// Запасной каталог — если catalog.json вдруг недоступен
const FALLBACK = {
  cities: [],
  tales: [
    { title: "Бюро потерянных выдохов", city: "vydohovo", about: "для тех, кто к вечеру всё ещё в напряжении и не может расслабиться" },
    { title: "Небо держится само", city: "otleglo", about: "когда тревожно; для тех, кто привык всё держать на себе и боится отпустить контроль" },
    { title: "Маяк, который зажгла ты", city: "mayachny", about: "для мамы, которой тяжело в первые месяцы после родов с малышом" },
    { title: "Двое на одном мосту", city: "zaodno", about: "для мамы, которая хочет сохранить близость с мужем после рождения ребёнка; отношения в паре" },
    { title: "Сад, который знает меру", city: "vmerovo", about: "когда хочется есть больше, чем нужно; мягко вернуть чувство меры в еде без запретов" },
    { title: "День Взвешивания", city: "prostigorsk", about: "когда мучает чувство вины, человек снова и снова винит себя" },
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
    const ready = { countries: c.countries || [], cities: c.cities || c.lands || [], tales: c.tales.filter((t) => t.preview) };
    cache = { at: Date.now(), data: ready.tales.length ? ready : c };
    return cache.data;
  } catch (e) {
    console.log("catalog.json недоступен, беру запасной:", String(e));
    return cache.data || FALLBACK;
  }
}

// где живёт сказка: «Башня Сладкого Сна, уголок Засыпайск»
function where(cat, tale) {
  const c = (cat.cities || []).find((l) => l.id === (tale.city || tale.land));
  if (!c) return "";
  const p = (cat.countries || []).find((x) => x.id === c.country);
  return p ? `${p.name}, уголок ${c.name}` : `уголок ${c.name}`;
}

function systemPrompt(cat) {
  const list = cat.tales.map((x, i) => { const w = where(cat, x); return `${i + 1}. «${x.title}»${w ? ` (${w})` : ""} — ${x.about}`; }).join("\n");
  const men = (cat.menPlaces || []).map(p => `• ${p.title}: ${(p.corners || []).map(c => c.title).join(", ")} — записи готовятся; локация на сайте: ${APP_URL}index.html?kingdom=men&place=${p.id}`).join("\n");
  const menBlock = men ? `\n\nМужское царство (локации, сказки которых пока пишутся):\n${men}\nЕсли запрос про мужские отношения, ссоры, ревность или недоверие, а записанной сказки на это нет — честно скажи, что сказки царства пишутся, и дай ссылку на подходящую локацию из этого списка.` : "";
  return SYSTEM_PROMPT.replace("{{CATALOG}}", list + menBlock);
}

const SYSTEM_PROMPT = `Ты — тёплый проводник волшебного королевства Замарочье, где решаются все заморочки; там живут сказки-медитации, которые пишет и озвучивает врач-психотерапевт Нина Марченко по своему методу «Сказка с выбором».
Ты разговариваешь с человеком в Телеграме. Обращайся на «ты», по-русски, тепло, просто и по-человечески, без канцелярита и без эзотерики.
Ты говоришь в духе Замарочья — сказочного королевства, где у каждой заморочки своё место (Замок с Королевской библиотекой, Башня Сладкого Сна, Мельница «Всё Перемелется», Грот Утешения, Таверна «Добрая Компания» и другие; внутри мест есть уголки): немного сказочно и загадочно, но по делу. Можно сказать «давай распутаем», «твоя сказка уже ждёт на полке». Не переигрывай — живой человек важнее красивых слов.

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

const myStoriesButton = { text: "📚 Мои сказки", url: MY_STORIES_URL };

const openButton = (text = "Открыть дверь") => ({
  inline_keyboard: [[{ text, web_app: { url: APP_URL } }], [myStoriesButton]],
});

// кнопки под предложенной сказкой: открыть сразу книгу, послушать отрывок прямо здесь, погулять по королевству
// купить можно только на сайте: в Телеграме цифровые товары разрешено продавать лишь за Stars
const SITE_URL = "https://sweetly-organic-geranium.tilda.ws/";
const buyUrl = (tale) => SITE_URL + "?tale=" + encodeURIComponent(tale.title);
const taleUrl = (tale) => APP_URL + "?tale=" + encodeURIComponent(tale.title);
function taleButtons(cat, tale) {
  const i = cat.tales.indexOf(tale);
  const rows = [[{ text: `📖 Открыть «${tale.title}»`, web_app: { url: taleUrl(tale) } }]];
  rows.push([{ text: "💳 Купить на сайте", url: buyUrl(tale) }]);
  rows.push([{ text: "🏰 Погулять по королевству", web_app: { url: APP_URL } }]);
  return { inline_keyboard: rows };
}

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
// Режим «ничего не хранит»: переписка живёт только в оперативной памяти воркера,
// пока идёт разговор, и стирается через 30 минут тишины (или раньше, при перезапуске).
// В базы, файлы и хранилища ничего не записывается.
const RAM = new Map(); // chat -> { h: [...], t: время, ok: дал согласие }
function ramGet(chat) {
  const now = Date.now();
  for (const [k, v] of RAM) if (now - v.t > HISTORY_TTL) RAM.delete(k);
  return RAM.get(chat);
}
async function loadHistory(env, chat) { const r = ramGet(chat); return r ? r.h.slice() : []; }
async function saveHistory(env, chat, history) {
  const r = ramGet(chat) || { ok: true };
  RAM.set(chat, { h: history.slice(-HISTORY_LEN), t: Date.now(), ok: r.ok });
}
async function clearHistory(env, chat) { RAM.delete(chat); if (env.MEM) { try { await env.MEM.delete(`h:${chat}`); } catch {} } }
const hasConsent = (chat) => { const r = ramGet(chat); return !!(r && r.ok); };
const setConsent = (chat) => { const r = ramGet(chat); RAM.set(chat, { h: r ? r.h : [], t: Date.now(), ok: true }); };

const DOCS = APP_URL + "site/docs/";
const CONSENT_TEXT =
  "Прежде чем мы поговорим — одна важная формальность.\n\n" +
  "Чтобы подобрать сказку, мне нужно прочитать то, что ты напишешь. Я ничего не сохраняю: разговор помню, только пока он идёт, а потом сразу забываю. " +
  "Пожалуйста, не пиши мне паспортные данные, адреса, телефоны и диагнозы.\n\n" +
  `Нажимая кнопку «Согласна» или отвечая «согласна», ты даёшь <a href="${DOCS}soglasie.html">согласие на обработку персональных данных</a> и принимаешь <a href="${DOCS}soglashenie.html">пользовательское соглашение</a>. Подробнее — в <a href="${DOCS}politika.html">политике конфиденциальности</a>.\n\n` +
  "Сказки — это поддержка, а не медицинская помощь и не лечение. 16+\n\n" +
  "👇 <b>Чтобы продолжить, нажми кнопку «✅ Согласна, продолжить» внизу экрана</b> — или просто напиши в ответ слово <b>согласна</b>.";
const AGREE = "✅ Согласна, продолжить";
const consentButtons = { keyboard: [[{ text: AGREE }]], resize_keyboard: true, is_persistent: true, input_field_placeholder: "Нажми «Согласна» или напиши «согласна»" };
const AGREE_WORDS = ["согласна", "согласен", "согласна, продолжить", "да", "да, согласна", "да, согласен", "ок", "ok", "согласна!", "согласен!"];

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
  // город, где совпало больше всего слов, и только если в нём есть записанная сказка
  let best = null, bestScore = 0;
  for (const [id, words] of Object.entries(LAND_WORDS)) {
    const score = words.filter((w) => s.includes(w)).length;
    const tale = score && cat.tales.find((x) => (x.city || x.land) === id);
    if (tale && score > bestScore) { best = tale; bestScore = score; }
  }
  return best;
}

// ---------- обработка сообщений ----------
async function handle(update, env) {
  const msg = update.message;
  if (!msg || !msg.chat) return;
  const chat = msg.chat.id;
  const text = (msg.text || "").trim();
  const low = text.toLowerCase();

  if (msg.chat.type === "private" && (low === "/my_stories" || low === "мои сказки")) {
    await tg(env, "sendMessage", {
      chat_id: chat,
      text: "Открой личный кабинет и войди с почтой, которой пользовалась на сайте.",
      reply_markup: { inline_keyboard: [[myStoriesButton]] },
    });
    return;
  }

  if (text.startsWith("/start") || text === "/help") {
    await clearHistory(env, chat);
    const sent = await tg(env, "sendPhoto", {
      chat_id: chat, photo: PICTURE, caption: WELCOME, parse_mode: "HTML", reply_markup: openButton("🏰 Открыть королевство"),
    });
    if (!sent.ok) {
      await tg(env, "sendMessage", { chat_id: chat, text: WELCOME, parse_mode: "HTML", reply_markup: openButton() });
    }
    await tg(env, "sendMessage", { chat_id: chat, text: CONSENT_TEXT, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: consentButtons });
    return;
  }
  if (text === "/docs" || text === "/privacy") {
    await tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML", disable_web_page_preview: true,
      text: `Документы Замарочья:\n• <a href="${DOCS}politika.html">Политика конфиденциальности</a>\n• <a href="${DOCS}soglasie.html">Согласие на обработку данных</a>\n• <a href="${DOCS}oferta.html">Публичная оферта</a>\n• <a href="${DOCS}soglashenie.html">Пользовательское соглашение</a>` });
    return;
  }
  if (text === "/forget") {
    await clearHistory(env, chat);
    await tg(env, "sendMessage", { chat_id: chat, text: "Готово — я всё забыла. Можно начать заново." });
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

  if (text === AGREE || AGREE_WORDS.includes(low.replace(/[.✅]/g, "").trim())) {
    setConsent(chat);
    await tg(env, "sendMessage", { chat_id: chat, text: "Спасибо! 🌙 Теперь расскажи своими словами, что тебя сейчас заморачивает: не спится, тревожно, обидно, нет сил… Я подберу твою сказку и пришлю отрывок.\n\nА если хочется просто погулять по королевству — кнопка «Открыть библиотеку» слева от поля ввода.", reply_markup: { remove_keyboard: true } });
    return;
  }
  // без согласия текст человека не обрабатываем
  if (!hasConsent(chat)) {
    await tg(env, "sendMessage", { chat_id: chat, text: CONSENT_TEXT, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: consentButtons });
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
    const w = tale && where(cat, tale);
    const body = esc(answer) + (tale ? `\n\n📖 <b>«${esc(tale.title)}»</b>${w ? ` — живёт здесь: ${esc(w)}` : ""}.\nНиже — отрывок, его можно послушать прямо здесь. А кнопка откроет книгу в королевстве.` : "");
    await tg(env, "sendMessage", {
      chat_id: chat, text: body, parse_mode: "HTML",
      ...(tale ? { reply_markup: taleButtons(cat, tale) } : {}),
    });
    if (tale) await sendPreview(env, chat, tale);
    return;
  }

  // Запасной вариант без ИИ
  const tale = byKeywords(text, cat);
  const reply = tale
    ? `Кажется, тебе может подойти сказка <b>«${esc(tale.title)}»</b> — ${esc(tale.about)}.\n\nНиже — отрывок, послушай: почувствуешь, твоя ли она.`
    : "Спасибо, что поделилась. Расскажи чуть подробнее, что именно тебя сейчас заморачивает, — и мы вместе распутаем, какая сказка твоя. А ещё можно заглянуть на полку: на каждой книге написано, с какой заморочкой она помогает.";
  await tg(env, "sendMessage", { chat_id: chat, text: reply, parse_mode: "HTML", reply_markup: tale ? taleButtons(cat, tale) : openButton("Открыть королевство") });
  if (tale) await sendPreview(env, chat, tale);
}

// отрывок присылаем сразу аудиосообщением — без кнопок, которые требуют отдельной настройки Телеграма
async function sendPreview(env, chat, tale) {
  if (!tale || !tale.preview) return;
  await tg(env, "sendChatAction", { chat_id: chat, action: "upload_voice" });
  await tg(env, "sendAudio", {
    chat_id: chat, audio: APP_URL + tale.preview, title: tale.title, performer: "Нина Марченко · Замарочье",
    caption: `🎧 Отрывок сказки «${esc(tale.title)}» — 3 минуты. Целиком её можно купить на нашем сайте, и она останется с тобой навсегда.`, parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "💳 Купить целиком на сайте", url: buyUrl(tale) }]] },
  });
}

// старые кнопки (если у кого-то остались в чате)
async function handleCallback(q, env) {
  const chat = q.message && q.message.chat && q.message.chat.id;
  await tg(env, "answerCallbackQuery", { callback_query_id: q.id });
  if (q.data === "ok" && chat) {
    setConsent(chat);
    await tg(env, "sendMessage", { chat_id: chat, text: "Спасибо! 🌙 Теперь расскажи своими словами, что тебя сейчас заморачивает: не спится, тревожно, обидно, нет сил… Я подберу твою сказку и пришлю отрывок.\n\nА если хочется просто погулять по королевству — кнопка «Открыть библиотеку» слева от поля ввода." });
    return;
  }
  const m = /^p:(\d+)$/.exec(q.data || "");
  if (!chat || !m) return;
  const cat = await getCatalog();
  const tale = cat.tales[+m[1]];
  if (!tale || !tale.preview) return;
  await tg(env, "sendChatAction", { chat_id: chat, action: "upload_voice" });
  const sent = await tg(env, "sendAudio", {
    chat_id: chat, audio: APP_URL + tale.preview, title: tale.title, performer: "Нина Марченко · Замарочье",
    caption: `🎧 Отрывок сказки «${esc(tale.title)}» — 3 минуты. Целиком её можно купить на нашем сайте, и она останется с тобой навсегда.`, parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: `📖 Открыть «${tale.title}»`, web_app: { url: taleUrl(tale) } }], [{ text: "💳 Купить целиком на сайте", url: buyUrl(tale) }]] },
  });
  if (!sent.ok) await tg(env, "sendMessage", { chat_id: chat, text: "Не получилось прислать отрывок — открой сказку кнопкой выше, там он тоже есть." });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Одноразовая настройка: привязать бота к этому адресу
    if (url.pathname === "/setup") {
      if (!env.WEBHOOK_SECRET || url.searchParams.get("key") !== env.WEBHOOK_SECRET) return new Response("Неверный ключ", { status: 403 });
      const res = await tg(env, "setWebhook", {
        url: `${url.origin}/hook`, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message", "callback_query"],
      });
      const ai = env.AI ? "ИИ подключён." : "ИИ НЕ подключён.";
      const mem = "Переписка не сохраняется (режим «ничего не хранит»).";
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
      // один раз сам разрешаем Телеграму присылать нажатия кнопок («Послушать отрывок здесь») — без ручной настройки
      ctx.waitUntil((async () => {
        try {
          if (env.MEM && (await env.MEM.get("wh:cb"))) return;
          const r = await tg(env, "setWebhook", { url: `${url.origin}/hook`, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message", "callback_query"] });
          if (r.ok && env.MEM) await env.MEM.put("wh:cb", "1");
        } catch (e) { console.log("webhook", e); }
      })());
      // отвечаем Телеграму сразу, а разговор ведём в фоне
      const job = update.callback_query ? handleCallback(update.callback_query, env) : handle(update, env);
      ctx.waitUntil(job.catch((e) => console.log(e)));
      return new Response("ok");
    }

    return new Response("Бот «Замарочье» работает.", { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

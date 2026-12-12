const CHANNEL_ID = "@TatiliFars";
const CHANNEL_URL = "https://t.me/TatiliFars";

// لیست کامل ۳۷ شهر/شهرستان استان فارس
const FARS_ALL_CITIES = [
  "شیراز", "مرودشت", "جهرم",
  "فسا", "کازرون", "لار",
  "داراب", "آباده", "فیروزآباد",
  "نورآباد ممسنی", "لامرد", "نی‌ریز",
  "اقلید", "استهبان", "سپیدان",
  "زرین‌دشت", "گراش", "صفاشهر",
  "کوار", "فراشبند", "خنج",
  "قیر و کارزین", "مهر", "رستم",
  "ارسنجان", "خرامه", "سروستان",
  "پاسارگاد", "بوانات", "سرچهان",
  "بختگان", "بیضا", "زرقان",
  "کوه‌چنار", "اوز", "خفر",
  "جویم",
];

const DEFAULT_STATUS = "🟢 طبق روال عادی حضوری است (تا این لحظه اطلاعیه تعطیلی صادر نشده).";

async function tg(token, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false }));
}

async function getCityData(env) {
  if (!env.BOT_KV) return { updatedAt: "", defaultStatus: DEFAULT_STATUS, cities: {} };
  try {
    const raw = await env.BOT_KV.get("fars_city_status");
    if (raw) return JSON.parse(raw);
  } catch {}
  return { updatedAt: "", defaultStatus: DEFAULT_STATUS, cities: {} };
}

function buildCitiesKeyboard(page = 0) {
  const perPage = 18;
  const start = page * perPage;
  const slice = FARS_ALL_CITIES.slice(start, start + perPage);
  const rows = [];

  for (let i = 0; i < slice.length; i += 3) {
    rows.push(
      slice.slice(i, i + 3).map((city) => ({
        text: `📍 ${city}`,
        callback_data: `city:${FARS_ALL_CITIES.indexOf(city)}`,
      }))
    );
  }

  const navRow = [];
  if (page > 0) navRow.push({ text: "⬅️ صفحه قبل", callback_data: `page:${page - 1}` });
  if (start + perPage < FARS_ALL_CITIES.length) {
    navRow.push({ text: "صفحه بعد ➡️", callback_data: `page:${page + 1}` });
  }
  if (navRow.length) rows.push(navRow);

  rows.push([{ text: "📢 عضویت در کانال تعطیلی فارس", url: CHANNEL_URL }]);
  return { inline_keyboard: rows };
}

function formatCityReply(cityName, data) {
  const status = data.cities?.[cityName] || data.defaultStatus || DEFAULT_STATUS;
  const updatedLine = data.updatedAt ? `\n🕒 آخرین بروزرسانی: ${data.updatedAt}` : "";
  return `📍 <b>وضعیت مدارس ${cityName}</b>\n\n${status}${updatedLine}\n\n🌐 تعطیلی مدارس شیراز و فارس\n🆔 ${CHANNEL_ID}`;
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response("OK");

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Bad Request", { status: 400 });
    }

    const token = env.PUBLIC_BOT_TOKEN;
    if (!token) return new Response("Missing Token", { status: 500 });

    // کلیک روی دکمه‌ها
    if (update.callback_query) {
      const cb = update.callback_query;
      const chatId = cb.message?.chat?.id;
      const msgId = cb.message?.message_id;
      const dataStr = cb.data || "";

      if (dataStr.startsWith("page:")) {
        const page = Number(dataStr.split(":")[1]) || 0;
        await tg(token, "editMessageReplyMarkup", {
          chat_id: chatId,
          message_id: msgId,
          reply_markup: buildCitiesKeyboard(page),
        });
        await tg(token, "answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("OK");
      }

      if (dataStr.startsWith("city:")) {
        const idx = Number(dataStr.split(":")[1]);
        const cityName = FARS_ALL_CITIES[idx];
        if (cityName) {
          const cityData = await getCityData(env);
          await tg(token, "editMessageText", {
            chat_id: chatId,
            message_id: msgId,
            text: formatCityReply(cityName, cityData),
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [
                [{ text: "🔙 انتخاب شهر دیگر", callback_data: "page:0" }],
                [{ text: "📢 عضویت در تعطیلی فارس", url: CHANNEL_URL }],
              ],
            },
          });
        }
        await tg(token, "answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("OK");
      }

      return new Response("OK");
    }

    // پیام متنی یا /start
    const msg = update.message;
    if (!msg?.text) return new Response("OK");
    const chatId = msg.chat.id;
    const text = msg.text.trim();

    if (text === "/start") {
      await tg(token, "sendMessage", {
        chat_id: chatId,
        text: "👋 سلام! برای دیدن وضعیت تعطیلی مدارس، شهر خودت رو از لیست زیر انتخاب کن (یا اسمش رو تایپ کن):",
        reply_markup: buildCitiesKeyboard(0),
      });
      return new Response("OK");
    }

    // جستجوی مستقیم اسم شهر با تایپ کاربر
    const foundCity = FARS_ALL_CITIES.find((c) => c === text || c.includes(text));
    if (foundCity) {
      const cityData = await getCityData(env);
      await tg(token, "sendMessage", {
        chat_id: chatId,
        text: formatCityReply(foundCity, cityData),
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [{ text: "📋 لیست همه شهرها", callback_data: "page:0" }],
            [{ text: "📢 عضویت در تعطیلی فارس", url: CHANNEL_URL }],
          ],
        },
      });
    } else {
      await tg(token, "sendMessage", {
        chat_id: chatId,
        text: "شهر مورد نظرت رو از دکمه‌های زیر انتخاب کن:",
        reply_markup: buildCitiesKeyboard(0),
      });
    }

    return new Response("OK");
  },
};

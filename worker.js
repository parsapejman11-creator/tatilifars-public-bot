const CITIES = [
  "شیراز", "مرودشت", "جهرم", "فسا", "کازرون", "لارستان", "داراب", "فیروزآباد",
  "ممسنی", "نی‌ریز", "آباده", "اقلید", "لامرد", "سپیدان", "استهبان", "زرین‌دشت",
  "قیر و کارزین", "کوار", "خرامه", "گراش", "خنج", "مهر", "فراشبند", "ارسنجان",
  "خرم‌بید", "بوانات", "پاسارگاد", "رستم", "سروستان", "بیضا", "زرقان", "کوه‌چنار",
  "اوز", "بختگان", "سرچهان", "جویم", "خفر"
];

const KV_KEY = "fars_cities_status";
const DEFAULT_STATUS = "✅ بر اساس آخرین اطلاعات، مدارس این شهرستان دایر و بر روال عادی است.";

function normalize(str) {
  return (str || "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function findCity(input) {
  const norm = normalize(input);
  return CITIES.find(c => normalize(c) === norm) || null;
}

function buildCitiesKeyboard() {
  const keyboard = [];
  for (let i = 0; i < CITIES.length; i += 3) {
    keyboard.push(
      CITIES.slice(i, i + 3).map(city => ({
        text: city,
        callback_data: `city:${city}`
      }))
    );
  }
  return { inline_keyboard: keyboard };
}

async function getStatuses(env) {
  const raw = await env.BOT_KV.get(KV_KEY);
  return raw ? JSON.parse(raw) : {};
}

async function saveStatuses(env, data) {
  await env.BOT_KV.put(KV_KEY, JSON.stringify(data));
}

async function tg(env, method, body) {
  return fetch(`https://api.telegram.org/bot${env.PUBLIC_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

function formatCityMessage(city, statuses) {
  const status = statuses[city] || DEFAULT_STATUS;
  return `📍 <b>وضعیت مدارس شهرستان ${city}:</b>\n\n${status}\n\n🆔 @TatiliFars`;
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Bot is running!");
    }

    const update = await request.json();

    // ۱. کلیک روی دکمه‌های شیشه‌ای شهرها
    if (update.callback_query) {
      const cb = update.callback_query;
      const chatId = cb.message.chat.id;
      const data = cb.data || "";

      if (data.startsWith("city:")) {
        const city = data.slice(5);
        const statuses = await getStatuses(env);
        await tg(env, "answerCallbackQuery", { callback_query_id: cb.id });
        await tg(env, "sendMessage", {
          chat_id: chatId,
          text: formatCityMessage(city, statuses),
          parse_mode: "HTML"
        });
      }
      return new Response("OK");
    }

    // ۲. پیام‌های متنی
    const msg = update.message;
    if (!msg || !msg.text) return new Response("OK");

    const chatId = msg.chat.id;
    const userId = String(msg.from.id);
    const text = msg.text.trim();
    const isAdmin = env.ADMIN_ID && userId === String(env.ADMIN_ID).trim();

    // دستورات اختصاصی ادمین
    if (isAdmin) {
      if (text === "/admin") {
        await tg(env, "sendMessage", {
          chat_id: chatId,
          text:
            "🛠 <b>دستورات مدیریت ربات:</b>\n\n" +
            "• تغییر یک شهر:\n<code>/setcity شیراز مدارس تا ۳۰ آذر غیرحضوری است</code>\n\n" +
            "• تغییر کل استان:\n<code>/setall مدارس کل استان تا ۳۰ آذر غیرحضوری است</code>\n\n" +
            "• عادی کردن یک شهر:\n<code>/resetcity شیراز</code>\n\n" +
            "• عادی کردن کل استان:\n<code>/resetcities</code>",
          parse_mode: "HTML"
        });
        return new Response("OK");
      }

      if (text.startsWith("/setall ")) {
        const statusText = text.slice(8).trim();
        if (!statusText) return new Response("OK");
        const statuses = {};
        for (const c of CITIES) statuses[c] = statusText;
        await saveStatuses(env, statuses);
        await tg(env, "sendMessage", {
          chat_id: chatId,
          text: `✅ وضعیت <b>هر ۳۷ شهرستان فارس</b> ثبت شد:\n\n${statusText}`,
          parse_mode: "HTML"
        });
        return new Response("OK");
      }

      if (text.startsWith("/setcity ")) {
        const rest = text.slice(9).trim();
        const normRest = normalize(rest);
        // پیدا کردن اسم شهر در ابتدای دستور (با پشتیبانی از شهرهای چندکلمه‌ای مثل قیر و کارزین)
        const matchedCity = CITIES.find(c => {
          const nc = normalize(c);
          return normRest === nc || normRest.startsWith(nc + " ");
        });

        if (!matchedCity) {
          await tg(env, "sendMessage", {
            chat_id: chatId,
            text: "❌ اسم شهر درست نیست. مثال:\n<code>/setcity شیراز مدارس فردا غیرحضوری است</code>",
            parse_mode: "HTML"
          });
          return new Response("OK");
        }

        const normCity = normalize(matchedCity);
        const statusText = normRest.slice(normCity.length).trim();
        if (!statusText) {
          await tg(env, "sendMessage", {
            chat_id: chatId,
            text: "❌ متن وضعیت رو بعد از اسم شهر بنویس.",
            parse_mode: "HTML"
          });
          return new Response("OK");
        }

        const statuses = await getStatuses(env);
        statuses[matchedCity] = statusText;
        await saveStatuses(env, statuses);
        await tg(env, "sendMessage", {
          chat_id: chatId,
          text: `✅ وضعیت <b>${matchedCity}</b> آپدیت شد:\n\n${statusText}`,
          parse_mode: "HTML"
        });
        return new Response("OK");
      }

      if (text.startsWith("/resetcity ")) {
        const cityInput = text.slice(11).trim();
        const matchedCity = findCity(cityInput);
        if (!matchedCity) {
          await tg(env, "sendMessage", {
            chat_id: chatId,
            text: "❌ اسم شهر پیدا نشد."
          });
          return new Response("OK");
        }
        const statuses = await getStatuses(env);
        delete statuses[matchedCity];
        await saveStatuses(env, statuses);
        await tg(env, "sendMessage", {
          chat_id: chatId,
          text: `✅ وضعیت <b>${matchedCity}</b> به حالت عادی برگشت.`,
          parse_mode: "HTML"
        });
        return new Response("OK");
      }

      if (text === "/resetcities") {
        await saveStatuses(env, {});
        await tg(env, "sendMessage", {
          chat_id: chatId,
          text: "✅ وضعیت کل استان به حالت عادی برگشت."
        });
        return new Response("OK");
      }
    }

    // شروع ربات برای همه کاربران
    if (text === "/start") {
      await tg(env, "sendMessage", {
        chat_id: chatId,
        text:
          "سلام! 👋\n" +
          "برای استعلام وضعیت تعطیلی مدارس، شهرستان خودت رو از لیست زیر انتخاب کن یا اسمش رو تایپ کن و بفرست 👇\n\n" +
          "🆔 @TatiliFars",
        reply_markup: buildCitiesKeyboard()
      });
      return new Response("OK");
    }

    // جستجوی متنی اسم شهر
    const city = findCity(text);
    if (city) {
      const statuses = await getStatuses(env);
      await tg(env, "sendMessage", {
        chat_id: chatId,
        text: formatCityMessage(city, statuses),
        parse_mode: "HTML"
      });
    } else {
      await tg(env, "sendMessage", {
        chat_id: chatId,
        text: "❓ شهر مورد نظر پیدا نشد. لطفاً از لیست زیر انتخاب کن یا اسم دقیق شهرستان رو بفرست:",
        reply_markup: buildCitiesKeyboard()
      });
    }

    return new Response("OK");
  }
};

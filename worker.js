const CITIES = [
  "شیراز", "مرودشت", "جهرم", "فسا", "کازرون", "لارستان", "داراب", "فیروزآباد",
  "ممسنی", "نی‌ریز", "آباده", "اقلید", "لامرد", "سپیدان", "استهبان", "زرین‌دشت",
  "قیر و کارزین", "کوار", "خرامه", "گراش", "خنج", "مهر", "فراشبند", "ارسنجان",
  "خرم‌بید", "بوانات", "پاسارگاد", "رستم", "سروستان", "بیضا", "زرقان", "کوه‌چنار",
  "اوز", "بختگان", "سرچهان", "جویم", "خفر"
];

const KV_KEY = "fars_cities_status";
const TG_USERS_KEY = "fars_bot_users";
const BALE_USERS_KEY = "fars_bale_users";
const DEFAULT_STATUS = "✅ بر اساس آخرین اطلاعات، مدارس این شهرستان دایر و بر روال عادی است.";

const STATUS_CACHE_TTL = 10 * 60 * 1000; // کش ۱۰ دقیقه‌ای در رم برای کاهش مصرف KV
let statusCache = { data: null, ts: 0 };
const seenUsers = new Set();
const memRateMap = new Map();

function checkRateLimit(key, maxPerMin = 12) {
  const now = Date.now();
  const rec = memRateMap.get(key) || { count: 0, ts: now };
  if (now - rec.ts > 60000) {
    rec.count = 1;
    rec.ts = now;
  } else {
    rec.count += 1;
  }
  memRateMap.set(key, rec);
  return rec.count <= maxPerMin;
}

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
  return CITIES.find((c) => normalize(c) === norm) || null;
}

function buildCitiesKeyboard() {
  const keyboard = [];
  for (let i = 0; i < CITIES.length; i += 3) {
    keyboard.push(
      CITIES.slice(i, i + 3).map((city) => ({
        text: city,
        callback_data: `city:${city}`,
      }))
    );
  }
  return { inline_keyboard: keyboard };
}

async function getStatuses(env, forceFresh = false) {
  if (!forceFresh && statusCache.data && Date.now() - statusCache.ts < STATUS_CACHE_TTL) {
    return statusCache.data;
  }
  if (!env.BOT_KV) return statusCache.data || {};
  try {
    const raw = await env.BOT_KV.get(KV_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    statusCache = { data: parsed, ts: Date.now() };
    return parsed;
  } catch {
    return statusCache.data || {};
  }
}

async function saveStatuses(env, data) {
  statusCache = { data, ts: Date.now() };
  if (!env.BOT_KV) throw new Error("حافظه BOT_KV به ورکر وصل نیست!");
  await env.BOT_KV.put(KV_KEY, JSON.stringify(data));
}

async function getUsers(env, key) {
  if (!env.BOT_KV) return [];
  try {
    const raw = await env.BOT_KV.get(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

async function registerUser(env, key, chatId) {
  if (!env.BOT_KV) return;
  const cacheKey = `${key}:${chatId}`;
  if (seenUsers.has(cacheKey)) return;
  seenUsers.add(cacheKey);

  try {
    const users = await getUsers(env, key);
    if (!users.includes(chatId)) {
      users.push(chatId);
      await env.BOT_KV.put(key, JSON.stringify(users));
    }
  } catch {}
}

async function apiCall(platform, env, method, body) {
  const baseUrl =
    platform === "bale"
      ? `https://tapi.bale.ai/bot${env.BALE_BOT_TOKEN}`
      : `https://api.telegram.org/bot${env.PUBLIC_BOT_TOKEN}`;

  const payload = { ...body };
  if (platform === "bale" && payload.parse_mode === "HTML" && payload.text) {
    payload.text = payload.text.replace(/<\/?(b|code)>/g, "");
    delete payload.parse_mode;
  }

  try {
    const res = await fetch(`${baseUrl}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch {
    return { ok: false };
  }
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

    const url = new URL(request.url);
    const isBale = url.pathname === "/bale";
    const platform = isBale ? "bale" : "telegram";
    const usersKey = isBale ? BALE_USERS_KEY : TG_USERS_KEY;

    if (!isBale && env.WEBHOOK_SECRET) {
      const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
      if (secret !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 403 });
      }
    }

    let chatId = null;
    try {
      const update = await request.json();

      if (update.callback_query) {
        const cb = update.callback_query;
        if (!cb.message || cb.message.chat?.type !== "private") return new Response("OK");

        chatId = cb.message.chat.id;
        if (!checkRateLimit(`${platform}:${chatId}`, 15)) {
          await apiCall(platform, env, "answerCallbackQuery", { callback_query_id: cb.id });
          return new Response("OK");
        }

        const data = cb.data || "";
        await registerUser(env, usersKey, chatId);

        if (data.startsWith("city:")) {
          const city = data.slice(5);
          const statuses = await getStatuses(env);
          await apiCall(platform, env, "answerCallbackQuery", { callback_query_id: cb.id });
          await apiCall(platform, env, "sendMessage", {
            chat_id: chatId,
            text: formatCityMessage(city, statuses),
            parse_mode: "HTML",
          });
        }
        return new Response("OK");
      }

      const msg = update.message;
      if (!msg || !msg.text || msg.chat?.type !== "private") return new Response("OK");

      chatId = msg.chat.id;
      const userId = String(msg.from?.id || chatId);
      const text = msg.text.trim();
      const isAdmin = !isBale && env.ADMIN_ID && userId === String(env.ADMIN_ID).trim();

      if (!isAdmin && !checkRateLimit(`${platform}:${chatId}`, 12)) {
        return new Response("OK");
      }

      await registerUser(env, usersKey, chatId);

      if (isAdmin) {
        if (text === "/admin") {
          await apiCall("telegram", env, "sendMessage", {
            chat_id: chatId,
            text:
              "🛠 <b>دستورات مدیریت ربات (تلگرام + بله):</b>\n\n" +
              "📢 ارسال اطلاعیه همگانی:\n<code>/send متن اطلاعیه شما</code>\n\n" +
              "👥 آمار کاربران ربات:\n<code>/users</code>\n\n" +
              "🏙 تغییر یک شهر:\n<code>/setcity شیراز مدارس فردا غیرحضوری است</code>\n\n" +
              "🗺 تغییر کل استان:\n<code>/setall مدارس کل استان تا ۳۰ آذر غیرحضوری است</code>\n\n" +
              "♻️ عادی کردن یک شهر:\n<code>/resetcity شیراز</code>\n\n" +
              "♻️ عادی کردن کل استان:\n<code>/resetcities</code>",
            parse_mode: "HTML",
          });
          return new Response("OK");
        }

        if (text === "/users") {
          const tgUsers = await getUsers(env, TG_USERS_KEY);
          const baleUsers = await getUsers(env, BALE_USERS_KEY);
          await apiCall("telegram", env, "sendMessage", {
            chat_id: chatId,
            text:
              `👥 <b>آمار کاربران ثبت‌شده:</b>\n\n` +
              `🔹 تلگرام: <b>${tgUsers.length}</b> نفر\n` +
              `🔹 بله: <b>${baleUsers.length}</b> نفر\n` +
              `📊 مجموع: <b>${tgUsers.length + baleUsers.length}</b> نفر`,
            parse_mode: "HTML",
          });
          return new Response("OK");
        }

        if (text === "/send" || text.startsWith("/send ")) {
          const notice = text.slice(5).trim();
          if (!notice) {
            await apiCall("telegram", env, "sendMessage", {
              chat_id: chatId,
              text: "❌ متن اطلاعیه رو بعد از دستور بنویس. مثال:\n<code>/send اطلاعیه فوری: مدارس فردا غیرحضوری است.</code>",
              parse_mode: "HTML",
            });
            return new Response("OK");
          }

          const tgUsers = await getUsers(env, TG_USERS_KEY);
          const baleUsers = await getUsers(env, BALE_USERS_KEY);
          let tgSent = 0,
            baleSent = 0;

          for (const uid of tgUsers) {
            const res = await apiCall("telegram", env, "sendMessage", {
              chat_id: uid,
              text: `📢 <b>اطلاعیه فوری:</b>\n\n${notice}\n\n🆔 @TatiliFars`,
              parse_mode: "HTML",
            });
            if (res.ok) tgSent++;
          }

          if (env.BALE_BOT_TOKEN) {
            for (const uid of baleUsers) {
              const res = await apiCall("bale", env, "sendMessage", {
                chat_id: uid,
                text: `📢 <b>اطلاعیه فوری:</b>\n\n${notice}\n\n🆔 @TatiliFars`,
                parse_mode: "HTML",
              });
              if (res.ok) baleSent++;
            }
          }

          await apiCall("telegram", env, "sendMessage", {
            chat_id: chatId,
            text: `✅ اطلاعیه ارسال شد.\n\n📬 تلگرام: <b>${tgSent}</b>\n📬 بله: <b>${baleSent}</b>`,
            parse_mode: "HTML",
          });
          return new Response("OK");
        }

        if (text === "/setall" || text.startsWith("/setall ")) {
          const statusText = text.slice(7).trim();
          if (!statusText) {
            await apiCall("telegram", env, "sendMessage", {
              chat_id: chatId,
              text: "❌ متن وضعیت رو بعد از دستور بنویس. مثال:\n<code>/setall مدارس کل استان تا ۳۰ آذر غیرحضوری است</code>",
              parse_mode: "HTML",
            });
            return new Response("OK");
          }
          const statuses = {};
          for (const c of CITIES) statuses[c] = statusText;
          await saveStatuses(env, statuses);
          await apiCall("telegram", env, "sendMessage", {
            chat_id: chatId,
            text: `✅ وضعیت <b>هر ۳۷ شهرستان فارس</b> (در تلگرام و بله) ثبت شد:\n\n${statusText}`,
            parse_mode: "HTML",
          });
          return new Response("OK");
        }

        if (text.startsWith("/setcity ")) {
          const rest = text.slice(9).trim();
          const normRest = normalize(rest);
          const matchedCity = CITIES.find((c) => {
            const nc = normalize(c);
            return normRest === nc || normRest.startsWith(nc + " ");
          });

          if (!matchedCity) {
            await apiCall("telegram", env, "sendMessage", {
              chat_id: chatId,
              text: "❌ اسم شهر درست نیست. مثال:\n<code>/setcity شیراز مدارس فردا غیرحضوری است</code>",
              parse_mode: "HTML",
            });
            return new Response("OK");
          }

          const normCity = normalize(matchedCity);
          const statusText = normRest.slice(normCity.length).trim();
          if (!statusText) {
            await apiCall("telegram", env, "sendMessage", {
              chat_id: chatId,
              text: "❌ متن وضعیت رو بعد از اسم شهر بنویس.",
              parse_mode: "HTML",
            });
            return new Response("OK");
          }

          const statuses = await getStatuses(env, true);
          statuses[matchedCity] = statusText;
          await saveStatuses(env, statuses);
          await apiCall("telegram", env, "sendMessage", {
            chat_id: chatId,
            text: `✅ وضعیت <b>${matchedCity}</b> (در تلگرام و بله) آپدیت شد:\n\n${statusText}`,
            parse_mode: "HTML",
          });
          return new Response("OK");
        }

        if (text.startsWith("/resetcity ")) {
          const cityInput = text.slice(11).trim();
          const matchedCity = findCity(cityInput);
          if (!matchedCity) {
            await apiCall("telegram", env, "sendMessage", {
              chat_id: chatId,
              text: "❌ اسم شهر پیدا نشد.",
            });
            return new Response("OK");
          }
          const statuses = await getStatuses(env, true);
          delete statuses[matchedCity];
          await saveStatuses(env, statuses);
          await apiCall("telegram", env, "sendMessage", {
            chat_id: chatId,
            text: `✅ وضعیت <b>${matchedCity}</b> به حالت عادی برگشت.`,
            parse_mode: "HTML",
          });
          return new Response("OK");
        }

        if (text === "/resetcities") {
          await saveStatuses(env, {});
          await apiCall("telegram", env, "sendMessage", {
            chat_id: chatId,
            text: "✅ وضعیت کل استان به حالت عادی برگشت.",
          });
          return new Response("OK");
        }
      }

      if (text === "/start") {
        await apiCall(platform, env, "sendMessage", {
          chat_id: chatId,
          text:
            "سلام! 👋\n" +
            "برای استعلام وضعیت تعطیلی مدارس، شهرستان خودت رو از لیست زیر انتخاب کن یا اسمش رو تایپ کن و بفرست 👇\n\n" +
            "🔒 حریم خصوصی: این ربات هیچ دسترسی به دوربین، میکروفون، موقعیت مکانی (GPS) یا اطلاعات شخصی شما ندارد.\n" +
            "🆔 @TatiliFars",
          reply_markup: buildCitiesKeyboard(),
        });
        return new Response("OK");
      }

      const city = findCity(text);
      if (city) {
        const statuses = await getStatuses(env);
        await apiCall(platform, env, "sendMessage", {
          chat_id: chatId,
          text: formatCityMessage(city, statuses),
          parse_mode: "HTML",
        });
      } else {
        await apiCall(platform, env, "sendMessage", {
          chat_id: chatId,
          text: "❓ شهر مورد نظر پیدا نشد. لطفاً از لیست زیر انتخاب کن یا اسم دقیق شهرستان رو بفرست:",
          reply_markup: buildCitiesKeyboard(),
        });
      }
    } catch (err) {
      if (chatId) {
        await apiCall(platform, env, "sendMessage", {
          chat_id: chatId,
          text: `⚠️ خطا در ربات:\n${err.message}`,
        });
      }
    }

    return new Response("OK");
  },
};

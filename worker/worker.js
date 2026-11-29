/**
 * Cloudflare Worker: приймає заявку з форми сайту й надсилає її власнику в Telegram.
 *
 * Навіщо окремий сервер: щоб надіслати повідомлення, потрібен токен бота.
 * Код сайту публічний — токен там вкрали б. Тут він зберігається як секрет Cloudflare
 * і в код не потрапляє.
 *
 * Налаштування в Cloudflare (Settings → Variables and Secrets):
 *   BOT_TOKEN        — секрет: токен бота від @BotFather
 *   CHAT_ID          — секрет: Telegram ID власника, якому приходять заявки
 *   ALLOWED_ORIGINS  — звичайна змінна: адреси сайтів, яким дозволено надсилати форму,
 *                      через кому, напр. https://xdddvslch-byte.github.io,http://127.0.0.1:5500
 */

// Та сама перевірка номера, що й на сайті та в боті
const MOBILE_CODES = ["50", "66", "75", "95", "99", "67", "68", "77", "96", "97", "98", "63", "73", "93", "91", "92", "94", "89"];

function normalizeUaPhone(raw) {
  if (typeof raw !== "string" || !/^[\d\s\-()+]+$/.test(raw.trim())) return null;
  const digits = raw.replace(/\D/g, "");
  let national;
  if (digits.length === 12 && digits.startsWith("380")) national = digits.slice(3);
  else if (digits.length === 10 && digits.startsWith("0")) national = digits.slice(1);
  else return null;
  return MOBILE_CODES.includes(national.slice(0, 2)) ? "+380" + national : null;
}

// Telegram розуміє HTML-розмітку, тож символи < > & у тексті клієнта треба «знешкодити»,
// інакше хтось вставить у форму свою розмітку чи посилання.
const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const clean = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// Дата візиту: формат РРРР-ММ-ДД, не раніше вчора (запас на часові пояси) і не пізніше ніж за 31 день
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + "T00:00:00Z").getTime();
  if (Number.isNaN(day)) return false;
  const now = Date.now();
  return day >= now - 2 * 864e5 && day <= now + 31 * 864e5;
}

// CORS: браузер дозволить сайту прочитати відповідь, лише якщо сервер скаже,
// що цьому сайту можна. Чужі сайти отримають відмову.
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const headers = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
  if (allowed.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return { headers, originAllowed: allowed.includes(origin) };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8" },
  });
}

export default {
  async fetch(request, env) {
    const { headers, originAllowed } = corsHeaders(request, env);

    // 1. Браузер перед POST спершу «питає дозволу» запитом OPTIONS
    if (request.method === "OPTIONS") {
      return new Response(null, { status: originAllowed ? 204 : 403, headers });
    }
    if (request.method !== "POST") {
      return json({ ok: false, error: "Дозволено лише POST" }, 405, headers);
    }
    if (!originAllowed) {
      return json({ ok: false, error: "Цьому сайту не дозволено надсилати заявки" }, 403, headers);
    }

    // 2. Читаємо дані заявки
    let data;
    try {
      data = await request.json();
    } catch {
      return json({ ok: false, error: "Неправильний формат даних" }, 400, headers);
    }

    // 3. Пастка для ботів: справжні люди це поле не бачать і не заповнюють
    if (clean(data.website, 100)) {
      return json({ ok: true }, 200, headers); // боту кажемо «ок», але нічого не надсилаємо
    }

    // 4. Перевіряємо ще раз: перевірці на сайті довіряти не можна, її легко обійти
    const name = clean(data.name, 50);
    const phone = normalizeUaPhone(data.phone);
    const car = clean(data.car, 60);
    const works = clean(data.works, 1000);
    const date = data.date;

    if (name.length < 2) return json({ ok: false, error: "Вкажіть ім'я" }, 400, headers);
    if (!phone) return json({ ok: false, error: "Неправильний номер телефону" }, 400, headers);
    if (!validDate(date)) return json({ ok: false, error: "Неправильна дата" }, 400, headers);

    // 5. Формуємо повідомлення для власника
    const [y, m, d] = date.split("-");
    const text = [
      "🔧 <b>Нова заявка з сайту</b>",
      "",
      `👤 ${escapeHtml(name)}`,
      `📞 ${phone}`,
      car ? `🚗 ${escapeHtml(car)}` : null,
      `📅 Бажана дата: ${d}.${m}.${y}`,
      works ? `\n📝 ${escapeHtml(works)}` : null,
    ].filter((line) => line !== null).join("\n");

    // 6. Надсилаємо в Telegram
    const tg = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.CHAT_ID, text, parse_mode: "HTML" }),
    });

    if (!tg.ok) {
      // Деталі помилки пишемо в журнал Cloudflare, а клієнту — лише загальне повідомлення
      console.log("Telegram error", tg.status, await tg.text());
      return json({ ok: false, error: "Не вдалося надіслати заявку" }, 502, headers);
    }
    return json({ ok: true }, 200, headers);
  },
};

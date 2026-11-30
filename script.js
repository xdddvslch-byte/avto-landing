// ===== Дані: змінюйте тут, сторінка оновиться сама =====
// Ціни демонстраційні: за роботу на легковому авто, без запчастин.
// every — орієнтовний інтервал у км для калькулятора ТО (null = не залежить від пробігу)
const SERVICES = [
  { id: "diag",   name: "Комп'ютерна діагностика",        time: "30 хв",  price: 500,  every: 30000 },
  { id: "oil",    name: "Заміна мастила й фільтра",        time: "40 хв",  price: 450,  every: 10000 },
  { id: "pads",   name: "Заміна гальмівних колодок (вісь)", time: "1 год",  price: 700,  every: 40000 },
  { id: "align",  name: "Розвал-сходження",                time: "1 год",  price: 800,  every: 20000 },
  { id: "tires",  name: "Шиномонтаж (комплект)",           time: "40 хв",  price: 900,  every: null },
  { id: "susp",   name: "Діагностика ходової",             time: "30 хв",  price: 400,  every: 20000 },
  { id: "to",     name: "Планове ТО",                      time: "2 год",  price: 1500, every: null },
];

// Коефіцієнт до ціни залежно від типу авто
const CAR_CLASSES = [
  { id: "sedan",     name: "Легкове",     k: 1.0 },
  { id: "suv",       name: "Кросовер",    k: 1.2 },
  { id: "van",       name: "Мікроавтобус", k: 1.4 },
];

// Контакти: змінюєте тут — і оновлюються всі кнопки на сторінці (телефон, Telegram, Viber)
const CONTACTS = {
  phone: "+380000000000",                            // для посилань: лише + і цифри
  phoneText: "+380 00 000 00 00",                     // як номер показується на сторінці
  telegram: "https://t.me/+380000000000",           // або https://t.me/username
  viber: "viber://chat?number=%2B380000000000",       // %2B — це закодований «+»
};

// Адреса Cloudflare Worker, який пересилає заявки власнику в Telegram.
// Порожній рядок = демо-режим: форма лише показує підтвердження й нікуди не надсилає.
const FORM_ENDPOINT = "https://gvynt-form.xdddvslch.workers.dev";

// Підставляємо контакти в усі елементи з атрибутом data-contact
document.querySelectorAll("[data-contact]").forEach((link) => {
  const type = link.dataset.contact;          // "phone", "telegram" або "viber"
  if (type === "phone") link.href = "tel:" + CONTACTS.phone;
  else if (CONTACTS[type]) link.href = CONTACTS[type];
});
// І текст номера, який бачить людина
document.querySelectorAll("[data-phone-text]").forEach((el) => {
  el.textContent = CONTACTS.phoneText;
});
// Нерозривні пробіли (\u00A0), щоб номер не розривався на два рядки
const phoneNoBreak = CONTACTS.phoneText.replace(/ /g, "\u00A0");

// ===== Допоміжні функції =====
const fmt = (n) => Math.round(n).toLocaleString("uk-UA") + " грн";
const $ = (sel) => document.querySelector(sel);

// Та сама перевірка, що й у Telegram-боті: тільки українські мобільні номери
const MOBILE_CODES = ["50", "66", "75", "95", "99", "67", "68", "77", "96", "97", "98", "63", "73", "93", "91", "92", "94", "89"];
function normalizeUaPhone(raw) {
  if (!raw || !/^[\d\s\-()+]+$/.test(raw.trim())) return null;
  const digits = raw.replace(/\D/g, "");
  let national;
  if (digits.length === 12 && digits.startsWith("380")) national = digits.slice(3);
  else if (digits.length === 10 && digits.startsWith("0")) national = digits.slice(1);
  else return null;
  return MOBILE_CODES.includes(national.slice(0, 2)) ? "+380" + national : null;
}

// Чи просив користувач менше руху (налаштування системи)
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// ===== Прайс =====
$("#price-body").innerHTML = SERVICES.map((s) => `
  <tr><td>${s.name}</td><td>${s.time}</td><td class="num">від ${fmt(s.price)}</td></tr>
`).join("");

// Ціна й час діагностики в блоці «Що входить» — теж із SERVICES
const diag = SERVICES.find((s) => s.id === "diag");
$("#diag-price").textContent = fmt(diag.price);
$("#diag-time").textContent = `${diag.time}, легкове авто`;

// ===== Калькулятор-наряд =====
$("#car-class").innerHTML = CAR_CLASSES.map((c, i) => `
  <label><input type="radio" name="car-class" value="${c.id}" ${i === 0 ? "checked" : ""}>${c.name}</label>
`).join("");

// --i — порядковий номер рядка: CSS бере його для затримки появи
$("#work-list").innerHTML = SERVICES.map((s, i) => `
  <li style="--i:${i}">
    <label class="work-item">
      <input type="checkbox" name="work" value="${s.id}">
      <span>${s.name}</span>
      <span class="work-price" data-id="${s.id}"></span>
    </label>
  </li>
`).join("");

$("#ticket-no").textContent = String(Math.floor(Math.random() * 9000) + 1000);

function currentClass() {
  const id = document.querySelector('input[name="car-class"]:checked').value;
  return CAR_CLASSES.find((c) => c.id === id);
}
const currentK = () => currentClass().k;

function selectedServices() {
  return [...document.querySelectorAll('input[name="work"]:checked')]
    .map((el) => SERVICES.find((s) => s.id === el.value));
}

const calcTotal = () => selectedServices().reduce((sum, s) => sum + s.price * currentK(), 0);

// ===== Лічильник суми =====
// shownTotal — число, яке зараз видно на екрані (під час анімації воно дробове).
let shownTotal = 0;
let frameId = null;

function animateTotal(to) {
  const out = $("#total");
  cancelAnimationFrame(frameId);           // якщо попередня анімація ще йде — зупиняємо
  if (reduceMotion.matches) {              // менше руху: одразу фінальна сума
    shownTotal = to;
    out.textContent = fmt(to);
    return;
  }
  const from = shownTotal;
  const start = performance.now();
  const duration = 400;                    // мс
  function step(now) {
    const t = Math.min((now - start) / duration, 1);  // прогрес від 0 до 1
    const eased = 1 - Math.pow(1 - t, 3);             // спершу швидко, наприкінці повільно
    shownTotal = from + (to - from) * eased;
    out.textContent = fmt(shownTotal);
    if (t < 1) frameId = requestAnimationFrame(step);
  }
  frameId = requestAnimationFrame(step);
}

function updateTicket() {
  const k = currentK();
  // ціни в рядках наряду з урахуванням типу авто
  document.querySelectorAll(".work-price").forEach((el) => {
    const s = SERVICES.find((x) => x.id === el.dataset.id);
    el.textContent = fmt(s.price * k);
  });

  const chosen = selectedServices();
  const total = calcTotal();
  animateTotal(total);
  $("#total-live").textContent = chosen.length ? `Вартість робіт: ${fmt(total)}` : "";
  $("#cta-total").textContent = chosen.length ? ` · ${fmt(total)}` : "";
  $("#to-booking").disabled = chosen.length === 0;
  $("#total-note").textContent = chosen.length === 0
    ? "Позначте хоча б одну роботу."
    : `${chosen.length} ${plural(chosen.length, ["робота", "роботи", "робіт"])}. Запчастини оплачуються окремо, остаточну ціну погоджуємо після діагностики.`;
}

function plural(n, [one, few, many]) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

$("#calc").addEventListener("change", updateTicket);

// ===== Калькулятор ТО за пробігом =====
const TO_STEP = 10000; // ТО проходять кожні 10 000 км

function pickByMileage() {
  const input = $("#mileage");
  const note = $("#mileage-note");
  const km = Number(input.value.replace(/\D/g, "")); // «87 000» → 87000

  if (!km || km < 500 || km > 1500000) {
    note.textContent = "Вкажіть пробіг у кілометрах, наприклад 87 000.";
    note.classList.add("is-error");
    input.focus();
    return;
  }
  note.classList.remove("is-error");

  // Найближче ТО: округлюємо пробіг угору до кратного 10 000 (87 000 → 90 000)
  const milestone = Math.ceil(km / TO_STEP) * TO_STEP;
  // Робота потрібна, якщо пробіг ТО ділиться на її інтервал без остачі
  const due = SERVICES.filter((s) => s.every && milestone % s.every === 0);

  document.querySelectorAll('input[name="work"]').forEach((box) => {
    box.checked = due.some((s) => s.id === box.value);
  });
  updateTicket();

  const kmText = milestone.toLocaleString("uk-UA");
  const list = due.map((s) => s.name.toLowerCase()).join(", ");
  note.textContent = `Найближче ТО — ${kmText} км: ${list}. Це орієнтовний регламент: точні інтервали для вашого авто — у сервісній книжці.`;
}

// Кнопка має type="submit", тож Enter у полі пробігу теж запускає підбір.
// preventDefault() зупиняє стандартну відправку форми, яка перезавантажила б сторінку.
$("#calc").addEventListener("submit", (e) => {
  e.preventDefault();
  pickByMileage();
});
updateTicket();

// Кнопка «Записатися з цим нарядом» переносить роботи у форму.
// Суму беремо з розрахунку, а не з екрана: під час анімації там проміжне число.
function moveTicketToForm() {
  const lines = selectedServices().map((s) => `• ${s.name}`);
  $("#f-works").value = `Тип авто: ${currentClass().name}\n${lines.join("\n")}\nОрієнтовно: ${fmt(calcTotal())}`;
  $("#booking").scrollIntoView();
  $("#f-name").focus({ preventScroll: true });
}
$("#to-booking").addEventListener("click", moveTicketToForm);

// Нижня панель на телефоні: якщо роботи вже вибрані — теж переносимо наряд
$("#mobile-book").addEventListener("click", (e) => {
  if (selectedServices().length === 0) return; // звичайний перехід до форми
  e.preventDefault();
  moveTicketToForm();
});

// Ховаємо нижню панель, коли форма запису на екрані — щоб не закривала кнопку
const mobileCta = $("#mobile-cta");
new IntersectionObserver(([entry]) => {
  mobileCta.classList.toggle("is-hidden", entry.isIntersecting);
}).observe($("#booking"));

// ===== Форма запису =====
const dateInput = $("#f-date");
const today = new Date();
// дата у форматі РРРР-ММ-ДД за місцевим часом (toISOString дав би дату за UTC)
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
dateInput.min = iso(today);
dateInput.max = iso(new Date(today.getTime() + 30 * 864e5));

function setError(input, errorEl, message) {
  input.setAttribute("aria-invalid", message ? "true" : "false");
  errorEl.textContent = message;
  return !message;
}

$("#booking-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const name = $("#f-name");
  const phone = $("#f-phone");
  const button = form.querySelector('button[type="submit"]');
  const formError = $("#form-error");
  formError.textContent = "";

  // 1. Перевірка в браузері: швидка підказка клієнту, ще до відправки
  const okName = setError(name, $("#e-name"),
    name.value.trim().length >= 2 ? "" : "Вкажіть ім'я — щонайменше 2 літери.");
  const normalized = normalizeUaPhone(phone.value);
  const okPhone = setError(phone, $("#e-phone"),
    normalized ? "" : "Вкажіть український мобільний номер, наприклад 067 123 45 67.");
  const okDate = setError(dateInput, $("#e-date"),
    dateInput.value ? "" : "Оберіть дату візиту.");

  if (!(okName && okPhone && okDate)) {
    document.querySelector('[aria-invalid="true"]').focus();
    return;
  }

  // 2. Відправка на сервер (якщо адресу Worker вказано)
  if (FORM_ENDPOINT) {
    button.disabled = true;
    const buttonText = button.textContent;
    button.textContent = "Надсилаємо…";
    try {
      const response = await fetch(FORM_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.value,
          phone: normalized,
          car: $("#f-car").value,
          date: dateInput.value,
          works: $("#f-works").value,
          website: form.website.value, // пастка для ботів, у людей завжди порожня
        }),
        signal: AbortSignal.timeout(10000), // не чекаємо довше 10 секунд
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Сервер не прийняв заявку");
      }
    } catch (err) {
      formError.textContent = `Не вдалося надіслати заявку. Перевірте інтернет або зателефонуйте нам: ${phoneNoBreak}.`;
      console.error("Помилка відправки форми:", err);
      return;
    } finally {
      // finally виконується в будь-якому разі: і після успіху, і після помилки
      button.disabled = false;
      button.textContent = buttonText;
    }
  }

  // 3. Успіх: показуємо підтвердження
  const date = new Date(dateInput.value).toLocaleDateString("uk-UA", { day: "numeric", month: "long" });
  const success = $("#form-success");
  $("#form-success-text").textContent = `Заявку прийнято. Передзвонимо на ${normalized} і підтвердимо візит ${date}.`;
  success.hidden = false;
  // перезапуск анімації: прибрали клас, змусили браузер «помітити» це, додали знову
  success.classList.remove("is-shown");
  void success.offsetWidth;
  success.classList.add("is-shown");
  form.reset();
  updateTicket();
});

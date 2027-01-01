const SHOWS = new Set([
  "katyhoroshku",
  "try-molodtsi",
  "vydatni-tantsiury"
]);

const SHOW_NAMES = {
  "katyhoroshku": "Котигорошко",
  "try-molodtsi": "Три молодці",
  "vydatni-tantsiury": "Видатні танцюристи"
};

const VIP_PRICE = 800;
const STANDARD_PRICE = 650;
const ADMIN_EMAIL = "tymofii.tyshko@gmail.com";

const PROMO_CODES = {
  CIRCUS2027: 100,
  CIRCUS2026: 10,
  VITALII: 1
};

function seatPrice(seatNumber) {
  return seatNumber <= 5 ? VIP_PRICE : STANDARD_PRICE;
}

function seatType(seatNumber) {
  return seatNumber <= 5 ? "VIP" : "Звичайне";
}

function send(res, status, data) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).send(JSON.stringify(data));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

async function sendBookingEmail(details) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;

  if (!apiKey || !from) {
    console.error("Resend не налаштовано: відсутній RESEND_API_KEY або RESEND_FROM.");
    return false;
  }

  const ticketsHtml = details.bookings.map(ticket => `
    <li>${escapeHtml(SHOW_NAMES[ticket.show_id])} — ${seatType(ticket.seat_number)} місце №${ticket.seat_number} — ${seatPrice(ticket.seat_number)} грн</li>
  `).join("");

  const ticketsText = details.bookings.map(ticket =>
    `${SHOW_NAMES[ticket.show_id]} — ${seatType(ticket.seat_number)} місце №${ticket.seat_number} — ${seatPrice(ticket.seat_number)} грн`
  ).join("\n");

  const promoText = details.promoCode || "Не використовувався";

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: [ADMIN_EMAIL],
        subject: "🎪 Нове бронювання — Mega circus",
        html: `
          <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
            <h1>🎪 Mega circus</h1>
            <h2>Нове бронювання!</h2>
            <p><b>Ім'я відвідувача:</b> ${escapeHtml(details.visitorName)}</p>
            <p><b>Заброньовані місця:</b></p>
            <ul>${ticketsHtml}</ul>
            <hr>
            <p>Сума до знижки: ${details.subtotal} грн</p>
            <p>Знижка: ${details.discount} грн</p>
            <p><b>Разом: ${details.total} грн</b></p>
            <p>Промокод: ${escapeHtml(promoText)}</p>
          </div>
        `,
        text: `Нове бронювання Mega circus\n\nІм'я: ${details.visitorName}\n\nМісця:\n${ticketsText}\n\nСума до знижки: ${details.subtotal} грн\nЗнижка: ${details.discount} грн\nРазом: ${details.total} грн\nПромокод: ${promoText}`
      })
    });

    const result = await response.json().catch(() => null);
    if (!response.ok) {
      console.error("Помилка Resend:", response.status, result);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Не вдалося надіслати лист через Resend:", error);
    return false;
  }
}

module.exports = async (req, res) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    return send(res, 500, { error: "Не налаштовано підключення до бази даних." });
  }

  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return send(res, 405, { error: "Метод не підтримується." });
  }

  const body = typeof req.body === "string"
    ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })()
    : (req.body || {});

  const baseUrl = url.replace(/\/$/, "");
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json"
  };

  try {
    if (req.method === "GET") {
      const showId = String(req.query?.show_id || "");
      if (!SHOWS.has(showId)) {
        return send(res, 400, { error: "Оберіть виставу зі списку." });
      }

      const query = new URLSearchParams({
        select: "seat_number",
        show_id: `eq.${showId}`,
        order: "seat_number.asc"
      });

      const response = await fetch(`${baseUrl}/rest/v1/bookings?${query.toString()}`, { headers });
      const data = await response.json().catch(() => null);

      if (!response.ok) {
        return send(res, 500, { error: "Помилка читання бронювань. Перевір таблицю bookings." });
      }
      return send(res, 200, { bookings: data || [] });
    }

    const visitorName = String(body.visitor_name || "").trim();
    const promoCode = String(body.promo_code || "").trim().toUpperCase();
    const bookings = body.bookings;

    if (visitorName.length < 1 || visitorName.length > 60) {
      return send(res, 400, { error: "Ім’я має містити від 1 до 60 символів." });
    }
    if (!Array.isArray(bookings) || bookings.length < 1 || bookings.length > 24) {
      return send(res, 400, { error: "Додай від 1 до 24 квитків." });
    }
    if (promoCode && !Object.prototype.hasOwnProperty.call(PROMO_CODES, promoCode)) {
      return send(res, 400, { error: "Промокод неправильний." });
    }

    const normalized = [];
    for (const item of bookings) {
      const showId = String(item?.show_id || "");
      const seat = Number(item?.seat_number);

      if (!SHOWS.has(showId)) {
        return send(res, 400, { error: "У кошику є невідома вистава." });
      }
      if (!Number.isInteger(seat) || seat < 1 || seat > 8) {
        return send(res, 400, { error: "У кошику є неправильний номер місця." });
      }
      normalized.push({ show_id: showId, seat_number: seat });
    }

    const unique = new Set(normalized.map(x => `${x.show_id}:${x.seat_number}`));
    if (unique.size !== normalized.length) {
      return send(res, 400, { error: "У кошику є повторювані місця." });
    }

    // Ціна обчислюється на сервері: місця 1–5 VIP, 6–8 звичайні.
    const subtotal = normalized.reduce((sum, item) => sum + seatPrice(item.seat_number), 0);
    const discountPercent = promoCode ? PROMO_CODES[promoCode] : 0;
    const discount = promoCode === "VITALII"
      ? Math.min(1, subtotal)
      : Math.round(subtotal * discountPercent / 100);
    const total = subtotal - discount;

    const response = await fetch(`${baseUrl}/rest/v1/rpc/create_circus_bookings`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_bookings: normalized,
        p_visitor_name: visitorName,
        p_promo_code: null
      })
    });

    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const errorCode = result?.code || "";
      if (response.status === 409 || errorCode === "23505") {
        return send(res, 409, { error: "Одне з обраних місць уже зайняте. Онови місця та спробуй ще раз." });
      }
      if (errorCode === "22023") {
        return send(res, 400, { error: "Перевір дані замовлення." });
      }
      return send(res, 500, { error: "Не вдалося зберегти бронювання. Перевір налаштування Supabase." });
    }

    const data = Array.isArray(result) ? result[0] : result;

    const emailSent = await sendBookingEmail({
      visitorName,
      bookings: normalized,
      subtotal,
      discount,
      total,
      promoCode
    });

    return send(res, 201, {
      ok: true,
      tickets: data?.tickets || [],
      subtotal,
      discount,
      total,
      promo_code: promoCode || null,
      discount_percent: discountPercent,
      email_sent: emailSent
    });
  } catch (error) {
    console.error("Помилка API бронювання:", error);
    return send(res, 500, { error: "Помилка з’єднання з базою даних." });
  }
};

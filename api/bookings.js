
const SHOWS = new Set([
  "katyhoroshku",
  "try-molodtsi",
  "vydatni-tantsiury"
]);

const TICKET_PRICE = 650;
const PROMO_CODE = "CIRCUS2027";

function send(res, status, data) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).send(JSON.stringify(data));
}

module.exports = async (req, res) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    return send(res, 500, {
      error: "Не налаштовано підключення до бази даних."
    });
  }

  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return send(res, 405, { error: "Метод не підтримується." });
  }

  const body = typeof req.body === "string"
    ? (() => {
        try { return JSON.parse(req.body); }
        catch { return {}; }
      })()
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
        return send(res, 400, {
          error: "Оберіть виставу зі списку."
        });
      }

      const query = new URLSearchParams({
        select: "seat_number",
        show_id: `eq.${showId}`,
        order: "seat_number.asc"
      });

      const response = await fetch(
        `${baseUrl}/rest/v1/bookings?${query.toString()}`,
        { headers }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        return send(res, 500, {
          error: "Помилка читання бронювань. Перевір таблицю bookings."
        });
      }

      return send(res, 200, { bookings: data || [] });
    }

    const visitorName = String(body.visitor_name || "").trim();
    const promoCode = String(body.promo_code || "").trim();
    const bookings = body.bookings;

    if (visitorName.length < 1 || visitorName.length > 60) {
      return send(res, 400, {
        error: "Ім’я має містити від 1 до 60 символів."
      });
    }

    if (!Array.isArray(bookings) || bookings.length < 1 || bookings.length > 24) {
      return send(res, 400, {
        error: "Додай від 1 до 24 квитків."
      });
    }

    if (promoCode && promoCode !== PROMO_CODE) {
      return send(res, 400, {
        error: "Промокод неправильний."
      });
    }

    const normalized = [];

    for (const item of bookings) {
      const showId = String(item?.show_id || "");
      const seat = Number(item?.seat_number);

      if (!SHOWS.has(showId)) {
        return send(res, 400, {
          error: "У кошику є невідома вистава."
        });
      }

      if (!Number.isInteger(seat) || seat < 1 || seat > 8) {
        return send(res, 400, {
          error: "У кошику є неправильний номер місця."
        });
      }

      normalized.push({
        show_id: showId,
        seat_number: seat
      });
    }

    const unique = new Set(
      normalized.map(x => `${x.show_id}:${x.seat_number}`)
    );

    if (unique.size !== normalized.length) {
      return send(res, 400, {
        error: "У кошику є повторювані місця."
      });
    }

    const response = await fetch(
      `${baseUrl}/rest/v1/rpc/create_circus_bookings`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          p_bookings: normalized,
          p_visitor_name: visitorName,
          p_promo_code: promoCode || null
        })
      }
    );

    const result = await response.json().catch(() => null);

    if (!response.ok) {
      const errorCode = result?.code || "";

      if (response.status === 409 || errorCode === "23505") {
        return send(res, 409, {
          error: "Одне з обраних місць уже зайняте. Онови місця та спробуй ще раз."
        });
      }

      if (errorCode === "22023") {
        return send(res, 400, {
          error: "Перевір дані замовлення або промокод."
        });
      }

      return send(res, 500, {
        error: "Не вдалося зберегти бронювання. Перевір налаштування Supabase."
      });
    }

    const data = Array.isArray(result) ? result[0] : result;

    return send(res, 201, {
      ok: true,
      tickets: data?.tickets || [],
      subtotal: data?.subtotal ?? normalized.length * TICKET_PRICE,
      discount: data?.discount ?? 0,
      total: data?.total ?? normalized.length * TICKET_PRICE
    });
  } catch (error) {
    return send(res, 500, {
      error: "Помилка з’єднання з базою даних."
    });
  }
};

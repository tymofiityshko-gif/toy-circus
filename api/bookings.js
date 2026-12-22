const SHOWS = new Set([
  "katyhoroshku",
  "try-molodtsi",
  "vydatni-tantsiury"
]);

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

  const showId = String(
    req.method === "GET"
      ? (req.query?.show_id || "")
      : (body.show_id || "")
  );

  if (!SHOWS.has(showId)) {
    return send(res, 400, {
      error: "Оберіть виставу зі списку."
    });
  }

  const baseUrl = url.replace(/\/$/, "");
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json"
  };

  try {
    if (req.method === "GET") {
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
        return send(res, response.status, {
          error: "Помилка читання бронювань. Перевір структуру таблиці bookings."
        });
      }

      return send(res, 200, { bookings: data || [] });
    }

    if (req.method === "POST") {
      const seat = Number(body.seat_number);
      const name = String(body.visitor_name || "").trim();

      if (!Number.isInteger(seat) || seat < 1 || seat > 8) {
        return send(res, 400, {
          error: "Неправильний номер місця."
        });
      }

      if (name.length < 1 || name.length > 60) {
        return send(res, 400, {
          error: "Ім’я має містити від 1 до 60 символів."
        });
      }

      const response = await fetch(`${baseUrl}/rest/v1/bookings`, {
        method: "POST",
        headers: {
          ...headers,
          Prefer: "return=minimal"
        },
        body: JSON.stringify({
          show_id: showId,
          seat_number: seat,
          visitor_name: name
        })
      });

      if (response.status === 409) {
        return send(res, 409, {
          error: "Це місце на цю виставу вже зайняте."
        });
      }

      if (!response.ok) {
        const errorText = await response.text();

        if (errorText.includes("23505")) {
          return send(res, 409, {
            error: "Це місце на цю виставу вже зайняте."
          });
        }

        return send(res, response.status, {
          error: "Не вдалося зберегти бронювання. Перевір налаштування таблиці."
        });
      }

      return send(res, 201, { ok: true });
    }
  } catch (error) {
    return send(res, 500, {
      error: "Помилка з’єднання з базою даних."
    });
  }
};

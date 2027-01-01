const crypto = require("crypto");

const SHOWS = [
  { id: "katyhoroshku", name: "Котигорошко" },
  { id: "try-molodtsi", name: "Три молодці" },
  { id: "vydatni-tantsiury", name: "Видатні танцюристи" }
];

function send(res, status, data) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Vary", "Origin");
  return res.status(status).send(JSON.stringify(data));
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { error: "Метод не підтримується." });
  }

  const adminPassword = process.env.ADMIN_PASSWORD;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!adminPassword || !supabaseUrl || !serviceKey) {
    return send(res, 503, {
      error: "Статистика ще не налаштована. Додай ADMIN_PASSWORD і SUPABASE_SERVICE_ROLE_KEY у змінні Vercel."
    });
  }

  const body = typeof req.body === "string"
    ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })()
    : (req.body || {});

  if (!safeEqual(body.password || "", adminPassword)) {
    return send(res, 401, { error: "Неправильний пароль." });
  }

  try {
    const baseUrl = supabaseUrl.replace(/\/$/, "");
    const query = new URLSearchParams({
      select: "show_id,seat_number",
      limit: "5000"
    });
    const response = await fetch(`${baseUrl}/rest/v1/bookings?${query}`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    });
    const rows = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(rows)) {
      console.error("Помилка статистики Supabase:", response.status, rows);
      return send(res, 500, { error: "Не вдалося прочитати бронювання з Supabase. Перевір структуру таблиці bookings." });
    }

    const shows = SHOWS.map(show => {
      const seats = rows.filter(row => row.show_id === show.id);
      const revenue = seats.reduce((sum, row) => {
        const seat = Number(row.seat_number);
        return sum + (seat >= 1 && seat <= 5 ? 800 : 650);
      }, 0);
      return { id: show.id, name: show.name, seats: seats.length, revenue };
    });

    const totalSeats = rows.length;
    const totalRevenue = shows.reduce((sum, show) => sum + show.revenue, 0);
    return send(res, 200, {
      totalSeats,
      totalRevenue,
      shows,
      note: "Сума — номінальна вартість місць до знижок; таблиця bookings не зберігає суму фактичного списання."
    });
  } catch (error) {
    console.error("Помилка API статистики:", error);
    return send(res, 500, { error: "Помилка з’єднання з базою даних." });
  }
};

const crypto = require("crypto");

const SHOWS = new Set([
  "katyhoroshku",
  "try-molodtsi",
  "vydatni-tantsiury"
]);

const COOKIE_NAME = "toy_admin_session";
const SESSION_DURATION = 8 * 60 * 60 * 1000;

function send(res, status, data) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).send(JSON.stringify(data));
}

function parseBody(req) {
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }

  return req.body || {};
}

function safeEqual(a, b) {
  const first = Buffer.from(String(a));
  const second = Buffer.from(String(b));

  if (first.length !== second.length) return false;

  return crypto.timingSafeEqual(first, second);
}

function sign(value, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(value)
    .digest("base64url");
}

function createSession(secret) {
  const payload = Buffer.from(JSON.stringify({
    exp: Date.now() + SESSION_DURATION
  })).toString("base64url");

  return `${payload}.${sign(payload, secret)}`;
}

function verifySession(token, secret) {
  if (!token || typeof token !== "string") return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const [payload, signature] = parts;
  const expected = sign(payload, secret);

  if (!safeEqual(signature, expected)) return false;

  try {
    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    );

    return Number.isFinite(data.exp) && data.exp > Date.now();
  } catch {
    return false;
  }
}

function getCookie(req, name) {
  const cookieHeader = req.headers.cookie || "";

  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;

    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();

    if (key === name) return value;
  }

  return "";
}

function setSessionCookie(res, token) {
  const secure = process.env.VERCEL === "1" ? "; Secure" : "";

  res.setHeader("Set-Cookie",
    `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DURATION / 1000}${secure}`
  );
}

function clearSessionCookie(res) {
  const secure = process.env.VERCEL === "1" ? "; Secure" : "";

  res.setHeader("Set-Cookie",
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`
  );
}

function originIsAllowed(req) {
  const origin = req.headers.origin;

  // Якщо Origin відсутній, запит не приймаємо.
  if (!origin) return false;

  try {
    const originUrl = new URL(origin);
    const host = req.headers["x-forwarded-host"] || req.headers.host;

    return Boolean(host) && originUrl.host === host;
  } catch {
    return false;
  }
}

function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Не налаштовано серверне підключення до бази даних.");
  }

  return {
    baseUrl: url.replace(/\/$/, ""),
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json"
    }
  };
}

async function supabaseRequest(path, options = {}) {
  const config = getSupabaseConfig();

  const response = await fetch(
    `${config.baseUrl}/rest/v1/${path}`,
    {
      ...options,
      headers: {
        ...config.headers,
        ...(options.headers || {})
      }
    }
  );

  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Помилка бази даних: ${response.status}`);
  }

  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

module.exports = async (req, res) => {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.ADMIN_SESSION_SECRET;

  if (!password) {
    return send(res, 500, {
      error: "Не налаштовано ADMIN_PASSWORD."
    });
  }

  if (!secret || secret.length < 32) {
    return send(res, 500, {
      error: "ADMIN_SESSION_SECRET має містити щонайменше 32 символи."
    });
  }

  const action = String(req.query?.action || "");
  const body = parseBody(req);

  // Вхід і вихід — POST-запити.
  if (req.method === "POST" && !originIsAllowed(req)) {
    return send(res, 403, {
      error: "Запит відхилено."
    });
  }

  // Вхід адміністратора.
  if (action === "login") {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return send(res, 405, { error: "Метод не підтримується." });
    }

    const enteredPassword = String(body.password || "");

    if (!safeEqual(enteredPassword, password)) {
      return send(res, 401, {
        error: "Неправильний пароль."
      });
    }

    const token = createSession(secret);
    setSessionCookie(res, token);

    return send(res, 200, { ok: true });
  }

  // Вихід адміністратора.
  if (action === "logout") {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return send(res, 405, { error: "Метод не підтримується." });
    }

    clearSessionCookie(res);
    return send(res, 200, { ok: true });
  }

  // Усі інші дії потребують чинної сесії.
  const token = getCookie(req, COOKIE_NAME);

  if (!verifySession(token, secret)) {
    return send(res, 401, {
      error: "Потрібно увійти в адмінпанель."
    });
  }

  try {
    // Перегляд бронювань.
    if (action === "list" && req.method === "GET") {
      const showId = String(req.query?.show_id || "");

      if (showId && !SHOWS.has(showId)) {
        return send(res, 400, {
          error: "Невідома вистава."
        });
      }

      const params = new URLSearchParams({
        select: "id,show_id,seat_number,visitor_name,created_at",
        order: "created_at.desc"
      });

      if (showId) {
        params.set("show_id", `eq.${showId}`);
      }

      const bookings = await supabaseRequest(
        `bookings?${params.toString()}`
      );

      return send(res, 200, {
        bookings: bookings || []
      });
    }

    // Видалення одного бронювання.
    if (action === "delete" && req.method === "POST") {
      const id = String(body.id || "").trim();

      if (!id || id.length > 100) {
        return send(res, 400, {
          error: "Неправильний ID бронювання."
        });
      }

      const params = new URLSearchParams({
        id: `eq.${id}`
      });

      await supabaseRequest(
        `bookings?${params.toString()}`,
        {
          method: "DELETE",
          headers: {
            Prefer: "return=minimal"
          }
        }
      );

      return send(res, 200, { ok: true });
    }

    // Очищення бронювань однієї вистави або всіх вистав.
    if (action === "clear" && req.method === "POST") {
      const deleteAll = body.all === true;
      const showId = String(body.show_id || "");

      if (!deleteAll && !SHOWS.has(showId)) {
        return send(res, 400, {
          error: "Оберіть виставу для очищення."
        });
      }

      const params = new URLSearchParams();

      if (deleteAll) {
        // Видаляємо всі записи таблиці, де id не є NULL.
        params.set("id", "not.is.null");
      } else {
        params.set("show_id", `eq.${showId}`);
      }

      await supabaseRequest(
        `bookings?${params.toString()}`,
        {
          method: "DELETE",
          headers: {
            Prefer: "return=minimal"
          }
        }
      );

      return send(res, 200, { ok: true });
    }

    if (action === "list" || action === "delete" || action === "clear") {
      res.setHeader("Allow", action === "list" ? "GET" : "POST");
      return send(res, 405, {
        error: "Метод не підтримується."
      });
    }

    return send(res, 404, {
      error: "Такої дії не існує."
    });
  } catch (error) {
    return send(res, 500, {
      error: "Не вдалося виконати дію. Перевір налаштування бази даних."
    });
  }
};

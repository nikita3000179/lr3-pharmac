import { Hono } from "hono"; // маршрути
import { validator } from "hono/validator"; // перевірка параметрів і тіла
import { z } from "zod"; // опис схем
import { userFromRequest } from "./auth.js"; // перевірка ID token у Firebase (ЛР2)
const PAGE_SIZE = 5; // «На сторінці» для В12
const FORMS = ["таблетки", "сироп", "мазь", "краплі"];
// Дата РРРР-ММ-ДД, що існує в календарі (2026-02-30 відхиляється).
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s).toISOString().slice(0, 10) === s;
const DateStr = z.string().refine((s) => { try { return isDate(s); } catch { return false; } }, "очікується дата РРРР-ММ-ДД");
// Схеми тіла POST: усі поля обов'язкові й мають свій тип і межі. owner_uid необов'язковий: його значення бере сервер з токена.
const Medicine = z.object({
  name: z.string().min(1),
  form: z.enum(FORMS),
  dose_mg: z.number().min(0.1).max(2000),
  price: z.number().min(1).max(20000),
  prescription: z.boolean(),
  expires_on: DateStr,
  stock: z.number().int().min(0).max(10000),
  owner_uid: z.string().optional(),
});
const Sale = z.object({
  sold_on: DateStr,
  qty: z.number().int().min(1).max(100),
  total: z.number().min(0).max(200000),
});
// Схеми параметрів адреси.
const ListQuery = z.object({
  form: z.enum(FORMS),
  expires_before: DateStr,
  limit: z.coerce.number().int().min(1).max(100).default(PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
  cursor: z.string().regex(/^\d{4}-\d{2}-\d{2}_\d+$/, "очікується РРРР-ММ-ДД_id").optional(),
}).refine((q) => !(q.cursor && q.offset > 0), { message: "cursor і offset разом не можна", path: ["cursor"] });
// medicine_id необов'язковий: з ним статистика лише по одному препарату (потрібен доступ до нього).
const StatsQuery = z.object({ stock_below: z.coerce.number().int().min(0), medicine_id: z.coerce.number().int().min(1).optional() });
// from і to необов'язкові: без них беруться всі продажі препарату.
const SalesQuery = z.object({ from: DateStr.default("0000-01-01"), to: DateStr.default("9999-12-31") })
  .refine((q) => q.from <= q.to, { message: "from не може бути пізніше за to", path: ["from"] });
// Перевірка за схемою; на помилку відповідь 400 з назвою першого неправильного поля.
const valid = (target, schema) => validator(target, (value, c) => {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    return c.json({ error: `${issue.path.join(".")}: ${issue.message}` }, 400);
  }
  return result.data;
});
// Рядок бази як об'єкт відповіді: prescription 0/1 -> false/true.
const med = (r) => ({ ...r, prescription: r.prescription === 1 });
const app = new Hono();
// Жодну відповідь API не зберігає кеш: вона залежить від токена.
app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("cache-control", "no-store");
});
// Кожен маршрут API лише з дійсним ID token; uid з токена маршрути беруть через c.get("uid").
app.use("/api/*", async (c, next) => {
  const user = await userFromRequest(c.req.raw, c.env);
  if (!user.uid) return c.json({ error: user.error }, user.status);
  c.set("uid", user.uid);
  await next();
});
// Модератор: uid є в таблиці roles з роллю moderator.
app.use("/api/*", async (c, next) => {
  const role = await c.env.DB.prepare("SELECT role FROM roles WHERE uid = ?").bind(c.get("uid")).first();
  c.set("moderator", role?.role === "moderator");
  await next();
});
const isMod = (c) => (c.get("moderator") ? 1 : 0); // 1/0 для підстановки в SQL
// Відмова для препарату: 404, якщо його немає; 403, якщо він чужий і користувач не модератор; null, якщо доступ є.
const deny = (c, m) => (!m ? c.json({ error: "препарату немає" }, 404)
  : m.owner_uid === c.get("uid") || c.get("moderator") ? null
  : c.json({ error: "чужий препарат" }, 403));
// Запит 1: препарати заданої форми з терміном придатності до заданої дати (включно),
// за expires_on за спаданням. Лише свої записи; модератор бачить усі.
// Сторінки: за зсувом (offset) або за курсором (cursor).
app.get("/api/medicines", valid("query", ListQuery), async (c) => {
  const q = c.req.valid("query");
  let sql = "SELECT * FROM medicines WHERE form = ? AND expires_on <= ? AND (owner_uid = ? OR ?)";
  const args = [q.form, q.expires_before, c.get("uid"), isMod(c)];
  if (q.cursor) { // курсор: останній показаний (expires_on, id); беремо те, що за ним у порядку сортування
    const [d, id] = q.cursor.split("_");
    // Верхня межа діапазону індексу зсувається до дати курсора, тож база не читає рядки попередніх сторінок;
    // id потрібен лише для рядків із тією самою датою.
    args[1] = d < q.expires_before ? d : q.expires_before;
    sql += " AND (expires_on < ? OR id < ?)";
    args.push(d, Number(id));
  }
  // id упорядковує препарати з однаковим expires_on, щоб сторінки не повторювалися.
  sql += " ORDER BY expires_on DESC, id DESC LIMIT ?";
  args.push(q.limit);
  if (!q.cursor) { sql += " OFFSET ?"; args.push(q.offset); }
  const res = await c.env.DB.prepare(sql).bind(...args).all();
  const items = res.results.map(med);
  c.header("x-read-count", String(res.meta.rows_read)); // рядків, прочитаних базою
  const full = items.length === q.limit;
  const last = items.at(-1);
  return c.json({
    items,
    next_offset: full && !q.cursor ? q.offset + q.limit : null,
    next_cursor: full ? `${last.expires_on}_${last.id}` : null,
  });
});
// Препарат з :id у адресі (або з заданим id) чи null (нечислове id теж дає null).
async function getMedicine(c, id = c.req.param("id")) {
  id = String(id);
  if (!/^\d+$/.test(id)) return null;
  return await c.env.DB.prepare("SELECT * FROM medicines WHERE id = ?").bind(Number(id)).first();
}
// Запит 2: кількість рецептурних препаратів із залишком нижче заданого.
// Рахуються лише записи, доступні користувачеві (модератору всі); з medicine_id лише один препарат.
app.get("/api/medicines/stats", valid("query", StatsQuery), async (c) => {
  const q = c.req.valid("query");
  let sql = "SELECT COUNT(*) AS n FROM medicines WHERE prescription = 1 AND stock < ? AND (owner_uid = ? OR ?)";
  const args = [q.stock_below, c.get("uid"), isMod(c)];
  if (q.medicine_id !== undefined) {
    const denied = deny(c, await getMedicine(c, q.medicine_id));
    if (denied) return denied;
    sql += " AND id = ?";
    args.push(q.medicine_id);
  }
  const res = await c.env.DB.prepare(sql).bind(...args).all();
  c.header("x-read-count", String(res.meta.rows_read));
  return c.json({ stock_below: q.stock_below, ...(q.medicine_id !== undefined && { medicine_id: q.medicine_id }), count: res.results[0].n });
});
app.get("/api/medicines/:id", async (c) => {
  const m = await getMedicine(c);
  const denied = deny(c, m);
  return denied ?? c.json(med(m));
});
// Запит 3: продажі препарату за період (включно), від найбільшої суми. Без from і to усі продажі.
app.get("/api/medicines/:id/sales", valid("query", SalesQuery), async (c) => {
  const m = await getMedicine(c);
  const denied = deny(c, m);
  if (denied) return denied;
  const q = c.req.valid("query");
  const res = await c.env.DB.prepare(
    "SELECT id, medicine_id, sold_on, qty, total FROM sales WHERE medicine_id = ? AND sold_on BETWEEN ? AND ? ORDER BY total DESC, id ASC",
  ).bind(m.id, q.from, q.to).all();
  c.header("x-read-count", String(res.meta.rows_read));
  return c.json({ items: res.results });
});
// POST на колекцію створює рядок з id, який призначає база; власник лише з токена.
app.post("/api/medicines", valid("json", Medicine), async (c) => {
  const b = c.req.valid("json");
  // Інший owner_uid у тілі — спроба створити запис від імені іншого користувача.
  if (b.owner_uid !== undefined && b.owner_uid !== c.get("uid")) return c.json({ error: "owner_uid не ваш" }, 403);
  const row = await c.env.DB.prepare(
    "INSERT INTO medicines (name, form, dose_mg, price, prescription, expires_on, stock, owner_uid) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
  ).bind(b.name, b.form, b.dose_mg, b.price, b.prescription ? 1 : 0, b.expires_on, b.stock, c.get("uid")).first();
  return c.json(med(row), 201);
});
app.post("/api/medicines/:id/sales", valid("json", Sale), async (c) => {
  const m = await getMedicine(c);
  const denied = deny(c, m);
  if (denied) return denied;
  const b = c.req.valid("json");
  const row = await c.env.DB.prepare(
    "INSERT INTO sales (medicine_id, sold_on, qty, total) VALUES (?, ?, ?, ?) RETURNING *",
  ).bind(m.id, b.sold_on, b.qty, b.total).first();
  return c.json(row, 201);
});
// Методи, яких в API немає: 405. Невідома адреса: 404.
app.on(["PUT", "PATCH", "DELETE"], "/api/*", (c) => c.json({ error: "метод не підтримується" }, 405));
app.notFound((c) => c.json({ error: "адреси немає" }, 404));
// HTTPException (наприклад, 400 від validator) віддає свою відповідь, решта помилок це 500.
app.onError((err, c) => {
  if (typeof err.getResponse === "function") return err.getResponse();
  console.error(err);
  return c.json({ error: "внутрішня помилка" }, 500);
});
export default app;

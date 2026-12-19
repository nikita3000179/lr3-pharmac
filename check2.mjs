// Перевірка ЛР2 (В12, аптека, «власник + модератор»).
// Запуск: node check2.mjs <BASE> <apiKey>   напр.: node check2.mjs http://localhost:8787 AIza...
// Створює (або входить) трьох тестових користувачів alice, bob, mod; паролі зберігає в .test-users.json.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";

const [BASE, API_KEY] = process.argv.slice(2);
if (!BASE || !API_KEY) { console.error("node check2.mjs <BASE> <apiKey>"); process.exit(2); }
const AUTH = process.env.AUTH_URL ?? "https://identitytoolkit.googleapis.com/v1"; // AUTH_URL лише для тестів
const DB = "lr1-pharmacy";
const LIST = "form=таблетки&expires_before=2099-12-31&limit=100";
const NEW_MED = (tag) => ({ name: `Перевірка ЛР2 ${tag}`, form: "таблетки", dose_mg: 5, price: 50, prescription: true, expires_on: "2098-12-31", stock: 1 });
const NEW_SALE = { sold_on: "2026-10-05", qty: 3, total: 150 };

// .test-users.json має бути в .gitignore: у ньому паролі.
const ignore = existsSync(".gitignore") ? readFileSync(".gitignore", "utf8") : "";
if (!/^\.test-users\.json\s*$/m.test(ignore)) { console.error(".test-users.json немає в .gitignore"); process.exit(2); }

const FILE = ".test-users.json";
const users = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
for (const n of ["alice", "bob", "mod"]) users[n] ??= { email: `${n}@example.com`, password: randomBytes(9).toString("base64url") + "Aa1" };
writeFileSync(FILE, JSON.stringify(users, null, 2));

async function firebase(method, body) {
  const r = await fetch(`${AUTH}/accounts:${method}?key=${API_KEY}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, returnSecureToken: true }) });
  return { ok: r.ok, data: await r.json() };
}
async function login(name) {
  const u = users[name];
  let r = await firebase("signUp", { email: u.email, password: u.password });
  if (!r.ok && r.data.error?.message === "EMAIL_EXISTS") r = await firebase("signInWithPassword", { email: u.email, password: u.password });
  if (!r.ok) {
    const m = r.data.error?.message;
    console.error(`вхід ${name}: ${m}` + (m === "OPERATION_NOT_ALLOWED" ? " (увімкніть Email/Password у Firebase Authentication)" : ""));
    process.exit(2);
  }
  return { token: r.data.idToken, uid: r.data.localId };
}
const T = {}; for (const n of ["alice", "bob", "mod"]) T[n] = await login(n);
// ЛР3: node check2.mjs <адреса> <apiKey> --token <ім'я> друкує ID token користувача (його читає rc.mjs) і завершується.
const tokenFlag = process.argv.indexOf("--token");
if (tokenFlag > 0) { console.log(T[process.argv[tokenFlag + 1]].token); process.exit(0); }

let pass = 0, total = 0;
async function call(method, path, token, body) {
  const r = await fetch(encodeURI(BASE + path), { method, headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: r.status, cc: r.headers.get("cache-control"), json, text };
}
// Перевірка: очікуваний код, no-store і (необов'язково) умова на тіло.
async function check(name, method, path, token, body, want, test) {
  total++;
  const r = await call(method, path, token, body);
  let why = "";
  if (r.status !== want) why = `(очікувався код ${want}) ${r.text.slice(0, 100)}`;
  else if (r.cc !== "no-store") why = `(cache-control: ${r.cc}, очікувався no-store)`;
  else if (test && !test(r.json)) why = `(у відповіді не те) ${r.text.slice(0, 100)}`;
  if (!why) pass++;
  console.log(`${why ? "✘" : "✔"} ${name}: ${method} ${path.slice(0, 40)} → ${r.status} ${why}`);
  return r.json;
}
const ids = (j) => (j?.items ?? []).map((x) => x.id);

console.log(`uid модератора mod@example.com: ${T.mod.uid}`);
const where = /localhost|127\.0\.0\.1/.test(BASE) ? "--local" : "--remote";
console.log(`Додати в roles: npx wrangler d1 execute ${DB} ${where} --command "INSERT OR REPLACE INTO roles (uid, role) VALUES ('${T.mod.uid}', 'moderator')"`);

const A = T.alice.token, B = T.bob.token, M = T.mod.token;
await check("без токена", "GET", `/api/medicines?${LIST}`, null, null, 401);
await check("без токена: один", "GET", "/api/medicines/1", null, null, 401);
await check("без токена: POST", "POST", "/api/medicines", null, NEW_MED("x"), 401);
await check("хибний токен", "GET", `/api/medicines?${LIST}`, "garbage", null, 401);
const a = await check("alice створює своє", "POST", "/api/medicines", A, NEW_MED("alice"), 201, (j) => j.owner_uid === T.alice.uid);
const b = await check("bob створює своє", "POST", "/api/medicines", B, NEW_MED("bob"), 201, (j) => j.owner_uid === T.bob.uid);
await check("alice: чужий owner_uid у тілі", "POST", "/api/medicines", A, { ...NEW_MED("x"), owner_uid: T.bob.uid }, 403);
await check("alice: свій owner_uid у тілі", "POST", "/api/medicines", A, { ...NEW_MED("alice2"), owner_uid: T.alice.uid }, 201);
await check("alice: список лише свої", "GET", `/api/medicines?${LIST}`, A, null, 200, (j) => ids(j).includes(a?.id) && !ids(j).includes(b?.id) && j.items.every((x) => x.owner_uid === T.alice.uid));
await check("alice читає своє", "GET", `/api/medicines/${a?.id}`, A, null, 200);
await check("alice читає чуже", "GET", `/api/medicines/${b?.id}`, A, null, 403);
await check("bob читає чуже", "GET", `/api/medicines/${a?.id}`, B, null, 403);
await check("неіснуючий препарат", "GET", "/api/medicines/999999999", A, null, 404);
await check("alice додає продаж своєму", "POST", `/api/medicines/${a?.id}/sales`, A, NEW_SALE, 201);
await check("alice додає продаж чужому", "POST", `/api/medicines/${b?.id}/sales`, A, NEW_SALE, 403);
await check("alice: продажі свого", "GET", `/api/medicines/${a?.id}/sales`, A, null, 200, (j) => j.items.length >= 1);
await check("alice: продажі чужого", "GET", `/api/medicines/${b?.id}/sales`, A, null, 403);
await check("alice: stats", "GET", "/api/medicines/stats?stock_below=100000", A, null, 200, (j) => j.count >= 1);
await check("alice: stats чужого", "GET", `/api/medicines/stats?stock_below=100000&medicine_id=${b?.id}`, A, null, 403);
await check("alice: PATCH не підтримується", "PATCH", `/api/medicines/${a?.id}`, A, {}, 405);
await check("mod читає чужий", "GET", `/api/medicines/${b?.id}`, M, null, 200);
await check("mod: список усіх", "GET", `/api/medicines?${LIST}`, M, null, 200, (j) => ids(j).includes(a?.id) && ids(j).includes(b?.id));
await check("mod додає продаж чужому", "POST", `/api/medicines/${b?.id}/sales`, M, NEW_SALE, 201);
await check("mod: stats чужого", "GET", `/api/medicines/stats?stock_below=100000&medicine_id=${b?.id}`, M, null, 200);

console.log(`Пройшло ${pass} з ${total}`);
process.exit(pass === total ? 0 : 1);

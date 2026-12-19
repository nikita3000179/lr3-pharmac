// Запит до API: node req.mjs GET|POST <url> [json-тіло]. Друкує код, cache-control, x-read-count і тіло.
// Токен ідентичності береться зі змінної оточення ID_TOKEN (її задають командою $env:ID_TOKEN = Get-Clipboard).
const [method, url, body] = process.argv.slice(2);
const headers = { "content-type": "application/json" };
if (process.env.ID_TOKEN) headers.authorization = `Bearer ${process.env.ID_TOKEN}`;
const r = await fetch(url, { method, headers, body });
console.log(r.status, "cache-control:", r.headers.get("cache-control") ?? "-", "x-read-count:", r.headers.get("x-read-count") ?? "-");
console.log(await r.text());

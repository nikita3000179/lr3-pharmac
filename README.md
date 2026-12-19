# ЛР2, варіант В12 — «Аптека» (Cloudflare Workers + D1, JavaScript)

**Адреса API:** https://lr1-pharmacy.nikita3000179.workers.dev
**Сторінка входу:** https://lr1-pharmacy.nikita3000179.workers.dev/login
**Репозиторій:** https://github.com/nikita3000179/lr2-pharmac

Платформа: Cloudflare Workers + Cloudflare D1. Мова: JavaScript (Hono, zod).
Автентифікація: Firebase Authentication (вхід через Google на `/login`).
Модель доступу: **власник + модератор**.

ЛР2 будується на ЛР1: той самий Worker, та сама адреса й база даних. Спільний секрет `ADMIN_TOKEN` прибрано (секрет видалено з Worker), кожен запит несе токен ідентичності Firebase.

## Як це працює

1. Користувач входить на `/login` через Google, Firebase видає ID token (діє 1 годину).
2. Запит до API несе заголовок `Authorization: Bearer <ID token>`.
3. `src/auth.js` надсилає токен у Firebase (`accounts:lookup`): Firebase перевіряє підпис, проєкт і користувача та повертає `uid`. Строк дії `exp` модуль перевіряє сам. Без дійсного токена відповідь 401.
4. Код API за `uid` застосовує модель доступу:
   - звичайний користувач бачить і змінює лише свої записи (`owner_uid` = його `uid`), чужі дають 403;
   - модератор (його `uid` є в таблиці `roles` з роллю `moderator`) бачить і змінює все;
   - `owner_uid` береться лише з перевіреного токена; інше значення в тілі POST дає 403.
5. Кожна відповідь API має `Cache-Control: no-store`, бо залежить від того, хто питає.

Роль модератора записує лише власник проєкту командою `wrangler d1 execute`; маршруту, що записує ролі, в API немає.

## Таблиця доступу

| Маршрут | Без токена | Власник | Інший користувач | Модератор |
|---|---|---|---|---|
| `GET /api/medicines` (запит 1) | 401 | 200, лише свої | 200, лише свої | 200, усі |
| `POST /api/medicines` | 401 | 201 (власник із токена) | 201 (свій запис); з чужим `owner_uid` у тілі 403 | 201; з чужим `owner_uid` у тілі 403 |
| `GET /api/medicines/stats` (запит 2) | 401 | 200, лише по своїх | 200, лише по своїх; з чужим `medicine_id` 403 | 200, по всіх |
| `GET /api/medicines/:id` | 401 | 200 | 403 (404, якщо немає) | 200 (404, якщо немає) |
| `GET /api/medicines/:id/sales` (запит 3) | 401 | 200 | 403 (404, якщо немає) | 200 (404, якщо немає) |
| `POST /api/medicines/:id/sales` | 401 | 201 | 403 | 201 |
| `PUT`, `PATCH`, `DELETE` `/api/*` | 401 | 405 | 405 | 405 |

Помилка параметрів чи тіла запиту: 400 з назвою поля (після перевірки токена).

## Запити

**Запит 1.** Препарати заданої форми з терміном придатності до заданої дати, за `expires_on` за спаданням:
`GET /api/medicines?form=таблетки&expires_before=2026-12-31&limit=5&offset=0`
- `form` (обов'язковий): таблетки, сироп, мазь, краплі.
- `expires_before` (обов'язковий): `РРРР-ММ-ДД`, включно.
- `limit` (за замовчуванням 5, 1…100), `offset` (за замовчуванням 0); додатково `cursor=РРРР-ММ-ДД_id`.
- Відповідь: `items`, `next_offset`, `next_cursor`; заголовок `x-read-count`.

**Запит 2.** Кількість рецептурних препаратів із залишком нижче заданого:
`GET /api/medicines/stats?stock_below=100`
- `stock_below` (обов'язковий): ціле від 0, строго `stock < stock_below`.
- `medicine_id` (необов'язковий): рахувати лише один препарат (потрібен доступ до нього).
- Рахуються лише записи, доступні користувачеві; модератору всі.

**Запит 3.** Продажі препарату за період, від найбільшої суми:
`GET /api/medicines/:id/sales?from=2026-01-01&to=2026-03-31`
- `from`, `to` (необов'язкові): межі включно; без них беруться всі продажі.

## Тіло POST

`POST /api/medicines`: `name`, `form`, `dose_mg` (0,1…2000), `price` (1…20000), `prescription` (логічне), `expires_on`, `stock` (0…10000); `owner_uid` необов'язковий і може бути лише власним.
`POST /api/medicines/:id/sales`: `sold_on`, `qty` (1…100), `total` (0…200000).

## Старі дані

Препарати з ЛР1 мають `owner_uid = NULL`: їх бачить лише модератор.

## Запуск і перевірка

```
npm install
npx wrangler d1 execute lr1-pharmacy --local --file=schema-lr2.sql   # owner_uid і roles
npx wrangler dev                                                       # http://localhost:8787, /login
node check2.mjs http://localhost:8787 <apiKey>                         # 24 з 24
```

Модератор у `roles`: команду з рядка `Додати в roles:` виводу `check2.mjs` виконати без змін (`--local` чи `--remote`).

Розгортання: `npx wrangler d1 execute lr1-pharmacy --remote --file=schema-lr2.sql`, `npx wrangler deploy`, `npx wrangler secret delete ADMIN_TOKEN`, потім `node check2.mjs https://lr1-pharmacy.nikita3000179.workers.dev <apiKey>`.

`apiKey` Firebase лежить у `wrangler.jsonc` (`FIREBASE_API_KEY`) і не є секретом. Паролі тестових користувачів `alice`, `bob`, `mod` зберігає `.test-users.json` (у `.gitignore`).

## ЛР3. API як контейнер на Render

Той самий API (код `src/` з ЛР2 без змін) запускається як контейнер: адаптер `server.mjs` слухає порт з `PORT`, дані D1 замінює файл SQLite (`db-sqlite.js`), параметр Remote Config читає `remote-config.js`.

- Адреса сервісу Render: https://<назва>.onrender.com (вписати після розгортання)
- Перевірка стану: `GET /readyz` (200 без токена)
- Значення картки В12 у `config.env`: PORT 5000 (на Render 10000), перевірка стану `/readyz`, параметр `default_sort` (`expires_on` за замовчуванням, `name` за умовою `language = de`), маршрут списку `/api/medicines`
- Секрети лише змінними середовища Render: `GCP_SA_KEY` (ключ Firebase Admin SDK), `MODERATOR_UIDS` (uid користувача mod)
- Worker з ЛР2: https://lr1-pharmacy.nikita3000179.workers.dev

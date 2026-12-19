-- Схема бази Cloudflare D1 (SQLite) для варіанта В12 «Аптека».
DROP TABLE IF EXISTS sales;
DROP TABLE IF EXISTS medicines;
CREATE TABLE medicines (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL,
  form         TEXT    NOT NULL CHECK (form IN ('таблетки', 'сироп', 'мазь', 'краплі')),
  dose_mg      REAL    NOT NULL CHECK (dose_mg BETWEEN 0.1 AND 2000),
  price        REAL    NOT NULL CHECK (price BETWEEN 1 AND 20000),
  prescription INTEGER NOT NULL CHECK (prescription IN (0, 1)),
  expires_on   TEXT    NOT NULL,
  stock        INTEGER NOT NULL CHECK (stock BETWEEN 0 AND 10000)
);
CREATE TABLE sales (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  medicine_id INTEGER NOT NULL REFERENCES medicines (id) ON DELETE CASCADE,
  sold_on     TEXT    NOT NULL,
  qty         INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 100),
  total       REAL    NOT NULL CHECK (total BETWEEN 0 AND 200000)
);
-- Запит 1: форма (рівність), expires_on (діапазон і сортування), id (порядок за рівних дат).
CREATE INDEX idx_medicines_form_expires ON medicines (form, expires_on, id);
-- Запит 2: рецептурні (рівність) із залишком нижче заданого (діапазон).
CREATE INDEX idx_medicines_rx_stock ON medicines (prescription, stock);
-- Запит 3: продажі препарату (рівність) за період (діапазон).
CREATE INDEX idx_sales_medicine_date ON sales (medicine_id, sold_on);

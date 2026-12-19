-- uid власника з ID token. Рядки ЛР1 отримують NULL: власника в них немає (їх бачить лише модератор).
ALTER TABLE medicines ADD COLUMN owner_uid TEXT;
-- Ролі користувачів: API їх лише читає; модератора додає власник проєкту командою wrangler d1 execute.
CREATE TABLE IF NOT EXISTS roles (
  uid  TEXT PRIMARY KEY, -- uid користувача Firebase
  role TEXT NOT NULL     -- moderator
);

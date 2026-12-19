// Початкові дані через POST власного API: node seed.mjs <BASE> [препаратів] [продажів на препарат]
const [base, nMed = "300", perMed = "3"] = process.argv.slice(2);
const FORMS = ["таблетки", "сироп", "мазь", "краплі"];
const NAMES = ["Аспірин", "Парацетамол", "Ібупрофен", "Амоксицилін", "Лоратадин", "Омепразол", "Метформін", "Цетиризин"];
const headers = { "content-type": "application/json", authorization: `Bearer ${process.env.ID_TOKEN}` };
const post = async (path, body) => {
  const r = await fetch(base + path, { method: "POST", headers, body: JSON.stringify(body) });
  if (r.status !== 201) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
const day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 864e5).toISOString().slice(0, 10);
let meds = 0, sales = 0;
for (let i = 0; i < +nMed; i++) {
  const m = await post("/api/medicines", {
    name: `${NAMES[i % NAMES.length]} ${i + 1}`,
    form: FORMS[i % 4],
    dose_mg: 5 + (i * 7) % 500,
    price: 20 + (i * 13) % 900,
    prescription: i % 3 === 0,
    expires_on: day(60 + (i * 37) % 1000),
    stock: (i * 53) % 400,
  });
  meds++;
  for (let j = 0; j < +perMed; j++) {
    const qty = 1 + ((i + j) % 10);
    await post(`/api/medicines/${m.id}/sales`, { sold_on: day((i * 11 + j * 29) % 330), qty, total: qty * m.price });
    sales++;
  }
}
console.log(`створено ${meds} препаратів і ${sales} продажів`);

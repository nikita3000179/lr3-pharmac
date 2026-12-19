// uid користувача з ID token: токен перевіряє сам Firebase Authentication (accounts:lookup).
const AUTH_URL = "https://identitytoolkit.googleapis.com/v1"; // env.AUTH_URL — лише в тестах викладача

export async function userFromRequest(request, env) {
  const idToken = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
  const r = await fetch(`${env.AUTH_URL ?? AUTH_URL}/accounts:lookup?key=${env.FIREBASE_API_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  const data = await r.json();
  if (!r.ok) return { status: 401, error: `потрібен дійсний ID token: ${data.error?.message}` };
  // Строк lookup не перевіряє: exp береться з вмісту токена, підпис якого Firebase уже перевірив.
  const { exp } = JSON.parse(atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  if (exp * 1000 <= Date.now()) return { status: 401, error: "потрібен дійсний ID token: строк дії минув" };
  return { uid: data.users[0].localId }; // localId — uid користувача
}

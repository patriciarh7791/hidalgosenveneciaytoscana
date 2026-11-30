// Tricount compartido · Netlify Function + Netlify Blobs
// GET    /api/expenses          → lista de gastos (la crea con los datos iniciales la primera vez)
// POST   /api/expenses          → añade un gasto
// PUT    /api/expenses?id=XXX   → modifica un gasto
// DELETE /api/expenses?id=XXX   → elimina un gasto
// Si existe la variable de entorno TRICOUNT_PIN, las escrituras exigen la cabecera x-pin con ese valor.
import { getStore } from "@netlify/blobs";

const PAYERS = ["Patri", "Víctor"];
const STATUSES = ["Pagado", "Estimado", "Pendiente"];
const DEFAULTS = [
  { name: "Vuelos Ryanair", amount: 143.34, payer: "Patri", status: "Pagado" },
  { name: "Tren Florencia → Pisa", amount: 19.60, payer: "Patri", status: "Pagado" },
  { name: "FlixBus Venecia → Florencia", amount: 36.47, payer: "Víctor", status: "Pagado" },
  { name: "Apartamento Florencia (PLUS Florence)", amount: 173.69, payer: "Patri", status: "Estimado" },
  { name: "Alojamiento Venecia (Locanda delle Acque)", amount: null, payer: "Víctor", status: "Pendiente" }
];

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

class InputError extends Error {}

function clean(input, base) {
  const out = { ...base };
  if ("name" in input) {
    const n = String(input.name ?? "").trim().slice(0, 120);
    if (!n) throw new InputError("El concepto no puede estar vacío");
    out.name = n;
  }
  if ("amount" in input) {
    if (input.amount === null || input.amount === "") out.amount = null;
    else {
      const a = Number(input.amount);
      if (!Number.isFinite(a) || a < 0 || a > 100000) throw new InputError("Importe no válido");
      out.amount = Math.round(a * 100) / 100;
    }
  }
  if ("payer" in input) {
    if (!PAYERS.includes(input.payer)) throw new InputError("Pagador no válido");
    out.payer = input.payer;
  }
  if ("status" in input) {
    if (!STATUSES.includes(input.status)) throw new InputError("Estado no válido");
    out.status = input.status;
  }
  return out;
}

async function readBody(req) {
  try { return await req.json(); } catch { throw new InputError("Petición no válida"); }
}

export default async (req) => {
  const store = getStore({ name: "tricount-italia", consistency: "strong" });
  const pin = (process.env.TRICOUNT_PIN || "").trim();
  const id = new URL(req.url).searchParams.get("id");

  try {
    if (req.method === "GET") {
      if (!(await store.get("meta/seeded"))) {
        await Promise.all(DEFAULTS.map((d, i) =>
          store.setJSON(`exp/init-${i + 1}`, { ...d, id: `init-${i + 1}`, created: i + 1 })));
        await store.set("meta/seeded", "1");
      }
      const { blobs } = await store.list({ prefix: "exp/" });
      const items = (await Promise.all(blobs.map(b => store.get(b.key, { type: "json" }))))
        .filter(Boolean)
        .sort((a, b) => a.created - b.created);
      return json({ expenses: items, pinRequired: Boolean(pin) });
    }

    if (pin && (req.headers.get("x-pin") || "").trim() !== pin) {
      return json({ error: "PIN incorrecto" }, 401);
    }

    if (req.method === "POST") {
      const body = await readBody(req);
      if (!("name" in body)) throw new InputError("El concepto no puede estar vacío");
      const rec = clean(body, { amount: null, payer: "Patri", status: "Pagado" });
      rec.created = Date.now();
      rec.id = `${rec.created.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await store.setJSON(`exp/${rec.id}`, rec);
      return json({ expense: rec }, 201);
    }

    if (!id || !/^[\w-]{1,64}$/.test(id)) return json({ error: "Falta el id del gasto" }, 400);
    const key = `exp/${id}`;
    const current = await store.get(key, { type: "json" });
    if (!current) return json({ error: "Ese gasto ya no existe" }, 404);

    if (req.method === "PUT") {
      const updated = clean(await readBody(req), current);
      await store.setJSON(key, updated);
      return json({ expense: updated });
    }
    if (req.method === "DELETE") {
      await store.delete(key);
      return json({ ok: true });
    }
    return json({ error: "Método no permitido" }, 405);
  } catch (err) {
    if (err instanceof InputError) return json({ error: err.message }, 400);
    console.error(err);
    return json({ error: "Error del servidor" }, 500);
  }
};

export const config = { path: "/api/expenses" };

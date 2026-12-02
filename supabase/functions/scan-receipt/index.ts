// סריקת קבלה עם AI: מקבלת נתיב של קובץ שכבר הועלה ל-Storage,
// שולחת אותו ל-Gemini ומחזירה את הפרטים כ-JSON.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const MODELS = [Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-flash-latest"];
// שמות העסק: קבלה שהעסק הזה הנפיק = הכנסה
const BUSINESS = Deno.env.get("BUSINESS_NAMES") || "YOYO MOLDS, יויו מולדס, מרגלית דידי, Margalit Didi";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const CATEGORIES = {
  expense: ["ציוד ומחשבים", "תוכנות ומנויים", "אחסון ודומיין", "פרסום ושיווק", "הכשרות ולימודים", "טלפון ואינטרנט", "נסיעות", "ציוד משרדי", "שירותים מקצועיים", "עמלות בנק וסליקה", "אחר"],
  income: ["מכירת תבניות ומוצרים", "מכירת קורס", "שירות / ייעוץ", "אחר"],
};
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) return json({ error: "GEMINI_API_KEY is not set" }, 500);

    // לקוח שפועל בשם המשתמש המחובר, כך שחוקי האבטחה חלים גם כאן
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: member } = await sb.rpc("is_member");
    if (member !== true) return json({ error: "not a member" }, 403);

    const { path, kind } = await req.json();
    if (!path || typeof path !== "string") return json({ error: "missing path" }, 400);
    const mode: "expense" | "income" | "auto" = kind === "income" ? "income" : kind === "expense" ? "expense" : "auto";

    const { data: file, error: dlErr } = await sb.storage.from("receipts").download(path);
    if (dlErr || !file) return json({ error: "cannot read file" }, 404);
    if (file.size > 20 * 1024 * 1024) return json({ error: "file too large" }, 413);

    const type = file.type || (path.endsWith(".pdf") ? "application/pdf" : "image/jpeg");
    const data = encodeBase64(new Uint8Array(await file.arrayBuffer()));
    if (!TYPES.includes(type)) return json({ error: "unsupported file type: " + type }, 415);

    const prompt = `This is a receipt / invoice of a small Israeli business, usually in Hebrew.
The business that uses this app is: ${BUSINESS}.
Decide the direction:
- "income": the document was ISSUED BY that business (its name/logo is the issuer at the top) to a customer.
- "expense": the document was issued by another business (a supplier) TO that business or its owner.
${mode === "auto" ? "" : `The user says this is ${mode === "income" ? "INCOME" : "an EXPENSE"}; use that unless the document clearly shows otherwise.`}
Answer with ONLY a JSON object:
{
  "kind": "income" | "expense",
  "date": "YYYY-MM-DD",          // document date
  "amount": number,              // final total actually paid, incl. VAT
  "currency": "ILS" | "USD" | "EUR" | other ISO code,
  "party": string,               // income: the CUSTOMER name (never ${BUSINESS}). expense: the SUPPLIER name.
  "doc_number": string | null,   // receipt / invoice number
  "payment_method": one of ["אשראי","העברה בנקאית","ביט / פייבוקס","מזומן","צ׳ק","הוראת קבע","אחר"] or null,
  "category": for income one of ${JSON.stringify(CATEGORIES.income)}, for expense one of ${JSON.stringify(CATEGORIES.expense)},
  "description": string          // short Hebrew description of what was sold / bought, max 8 words
}
Use null for anything you cannot read. Do not guess numbers.`;

    let r: Response | null = null;
    for (const model of MODELS) {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ inline_data: { mime_type: type, data } }, { text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      });
      if (r.ok || ![404, 429, 500, 503].includes(r.status)) break; // דגם לא זמין / עמוס? מנסים את הבא
    }
    if (!r || !r.ok) return json({ error: "AI error " + r?.status, detail: (await r?.text())?.slice(0, 300) }, 502);
    const out = await r.json();
    const text: string = (out.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return json({ error: "could not parse AI answer" }, 502);
    const p = JSON.parse(m[0]);

    const k: "expense" | "income" = p.kind === "income" || p.kind === "expense" ? p.kind : (mode === "income" ? "income" : "expense");
    const amount = typeof p.amount === "number" ? p.amount : Number(String(p.amount ?? "").replace(/[^\d.]/g, ""));
    const date = /^\d{4}-\d{2}-\d{2}$/.test(p.date ?? "") ? p.date : null;
    return json({
      kind: k,
      date,
      amount: Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) / 100 : null,
      currency: p.currency ?? "ILS",
      party: p.party ?? null,
      doc_number: p.doc_number ?? null,
      payment_method: p.payment_method ?? null,
      category: CATEGORIES[k].includes(p.category) ? p.category : null,
      description: p.description ?? null,
    });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});

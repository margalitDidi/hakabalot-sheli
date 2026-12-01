// גיבוי קבלה לגוגל דרייב: לוקחת רישום, מורידה את הקובץ שלו מ-Storage
// ושולחת אותו לסקריפט של Google Apps Script שרץ בחשבון הגוגל של המשתמשת.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MIME: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic" };
const clean = (s: string) => s.replace(/[\\/:*?"<>|\n\r\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("DRIVE_SCRIPT_URL");
    const secret = Deno.env.get("DRIVE_SECRET");
    if (!url || !secret) return json({ error: "drive backup is not configured" }, 500);

    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: member } = await sb.rpc("is_member");
    if (member !== true) return json({ error: "not a member" }, 403);

    const { id, force } = await req.json();
    if (!id) return json({ error: "missing id" }, 400);
    const { data: row, error } = await sb.from("transactions").select("*").eq("id", id).single();
    if (error || !row) return json({ error: "not found" }, 404);
    if (!row.file_path) return json({ skipped: "no file" });
    if (row.drive_file_id && !force) return json({ ok: true, id: row.drive_file_id, already: true });

    const { data: file, error: dlErr } = await sb.storage.from("receipts").download(row.file_path);
    if (dlErr || !file) return json({ error: "cannot read file" }, 404);

    const ext = (row.file_path.split(".").pop() || "jpg").toLowerCase();
    const [year, month] = String(row.tx_date).split("-");
    const kindHe = row.kind === "income" ? "הכנסה" : "הוצאה";
    const name = clean(`${row.tx_date} ${kindHe} ${row.party ?? ""} ${row.amount ?? ""}`) + ` (${String(row.id).slice(0, 4)}).${ext}`;
    const description = [row.description, row.category, row.doc_number ? `מס׳ ${row.doc_number}` : null].filter(Boolean).join(" · ");

    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        secret, year, month, name, description,
        mime: file.type || MIME[ext] || "application/octet-stream",
        data: encodeBase64(new Uint8Array(await file.arrayBuffer())),
      }),
      redirect: "follow",
    });
    const text = await r.text();
    let out: { ok?: boolean; id?: string; error?: string };
    try { out = JSON.parse(text); } catch { return json({ error: "bad response from Google", status: r.status, detail: text.slice(0, 200) }, 502); }
    if (!out.ok || !out.id) return json({ error: out.error || "drive error" }, 502);

    await sb.from("transactions").update({ drive_file_id: out.id }).eq("id", id);
    return json({ ok: true, id: out.id });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});

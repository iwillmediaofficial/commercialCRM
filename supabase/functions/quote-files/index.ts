// Pictures for the customer's quote page (no sign-in): the company logo and the
// product pictures on that one quote. The link token is the only key; drafts and
// unknown links get nothing. Links last 10 minutes.
//
// POST { token } -> { logo, images: { [image_path]: url } }
import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const R2_ACCOUNT_ID = Deno.env.get("R2_ACCOUNT_ID");
const R2_ACCESS_KEY_ID = Deno.env.get("R2_ACCESS_KEY_ID");
const R2_SECRET_ACCESS_KEY = Deno.env.get("R2_SECRET_ACCESS_KEY");
const R2_BUCKET = Deno.env.get("R2_BUCKET");

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const r2 = R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET
  ? new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, service: "s3", region: "auto" })
  : null;

async function signedGet(key: string) {
  const path = key.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${R2_BUCKET}/${path}`);
  url.searchParams.set("X-Amz-Expires", "600");
  const signed = await r2!.sign(new Request(url, { method: "GET" }), { aws: { signQuery: true } });
  return signed.url;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { ok: false });
  const empty = { ok: true, logo: null, images: {} };
  if (!r2) return reply(200, empty);
  try {
    const { token } = await req.json();
    if (typeof token !== "string" || !/^[0-9a-f]{40,64}$/.test(token)) return reply(200, empty);
    const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const { data: q } = await db.from("quotes").select("id, workspace_id, status, template").eq("share_token", token).maybeSingle();
    if (!q || q.status === "draft") return reply(200, empty);
    const own = (k: string | null | undefined) => (k && k.startsWith(`${q.workspace_id}/`) ? k : null);
    const { data: s } = await db.from("workspace_settings").select("logo_path").eq("workspace_id", q.workspace_id).maybeSingle();
    const images: Record<string, string> = {};
    if (q.template === "pictures") {
      const { data: items } = await db.from("quote_items").select("image_path, show_image").eq("quote_id", q.id);
      for (const i of items ?? []) {
        const k = own(i.image_path);
        if (k && i.show_image && !images[k]) images[k] = await signedGet(k);
      }
    }
    const logo = own(s?.logo_path);
    return reply(200, { ok: true, logo: logo ? await signedGet(logo) : null, images });
  } catch (e) {
    console.error(e);
    return reply(200, empty);
  }
});

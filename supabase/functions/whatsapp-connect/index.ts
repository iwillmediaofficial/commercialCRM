// "Connect WhatsApp": finishes Meta's Embedded Signup for a company.
//
// The browser runs Meta's signup popup (FB.login with our configuration) and
// sends us the one-time code plus the WhatsApp account and number the owner
// picked. Here we:
//   1. check, as the signed-in person, that they may connect for this company
//   2. swap the code for a token for their WhatsApp account
//   3. confirm the number belongs to that account and read its details
//   4. subscribe our app to the account (so messages reach our webhook)
//   5. register the number for the Cloud API (sets a 6-digit PIN we keep)
//   6. give our system user access, so the shared token can send for it
//   7. save the number for the company (token kept in the private schema)
//
// POST { workspace_id, code, waba_id?, phone_number_id? }  with the person's Authorization header
//
// Secrets: WHATSAPP_APP_SECRET, WHATSAPP_ACCESS_TOKEN (shared system user token)
// Optional: WHATSAPP_APP_ID, WHATSAPP_SYSTEM_USER_ID
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const APP_ID = Deno.env.get("WHATSAPP_APP_ID") ?? "1878962099960229";
const APP_SECRET = Deno.env.get("WHATSAPP_APP_SECRET") ?? "";
const SHARED_TOKEN = Deno.env.get("WHATSAPP_ACCESS_TOKEN") ?? "";
// System user "IWILLCRM" in the Iwillfly business portfolio.
const SYSTEM_USER_ID = Deno.env.get("WHATSAPP_SYSTEM_USER_ID") ?? "61597878582998";
const GRAPH = "https://graph.facebook.com/v23.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

type GraphResult = { ok: boolean; status: number; data: Record<string, any> };

async function graph(path: string, token: string, init: { method?: string; body?: unknown } = {}): Promise<GraphResult> {
  try {
    const res = await fetch(`${GRAPH}/${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && !data?.error, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: { error: { message: (e as Error).message } } };
  }
}

const errMsg = (r: GraphResult) =>
  r.data?.error?.error_user_msg ?? r.data?.error?.error_data?.details ?? r.data?.error?.message ?? `Meta said ${r.status}`;

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9]{5,30}$/.test(v);

function randomPin() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 1_000_000).padStart(6, "0");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { ok: false, message: "Use POST." });

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return reply(401, { ok: false, message: "Sign in again." });
  if (!APP_SECRET) return reply(503, { ok: false, message: "WhatsApp is not set up yet (missing app secret)." });

  let input: { workspace_id?: string; code?: string; waba_id?: string; phone_number_id?: string };
  try {
    input = await req.json();
  } catch {
    return reply(400, { ok: false, message: "Bad request." });
  }
  if (!input.workspace_id || typeof input.code !== "string" || !input.code || input.code.length > 2000) {
    return reply(400, { ok: false, message: "Bad request." });
  }

  // 1. May this person connect for this company?
  const asUser = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData } = await asUser.auth.getUser();
  const userId = userData?.user?.id;
  if (!userId) return reply(401, { ok: false, message: "Sign in again." });
  const { error: canErr } = await asUser.rpc("wa_can_connect", { p_ws: input.workspace_id });
  if (canErr) return reply(403, { ok: false, message: canErr.message });

  // 2. Code -> token for the client's WhatsApp account.
  const exUrl = new URL(`${GRAPH}/oauth/access_token`);
  exUrl.searchParams.set("client_id", APP_ID);
  exUrl.searchParams.set("client_secret", APP_SECRET);
  exUrl.searchParams.set("code", input.code);
  let bizToken = "";
  let expiresAt: string | null = null;
  try {
    const res = await fetch(exUrl);
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out?.access_token) {
      return reply(400, { ok: false, message: `Meta did not accept the sign-in: ${out?.error?.message ?? res.status}. Please try again.` });
    }
    bizToken = out.access_token;
    if (typeof out.expires_in === "number" && out.expires_in > 0) {
      expiresAt = new Date(Date.now() + out.expires_in * 1000).toISOString();
    }
  } catch (e) {
    return reply(502, { ok: false, message: `Could not reach Meta: ${(e as Error).message}` });
  }

  // Which WhatsApp account? Prefer what the popup told us; otherwise ask Meta
  // which accounts this token was granted.
  let wabaId = isId(input.waba_id) ? input.waba_id : null;
  if (!wabaId) {
    const dbg = await graph(
      `debug_token?input_token=${encodeURIComponent(bizToken)}`,
      `${APP_ID}|${APP_SECRET}`,
    );
    const scopes: { scope: string; target_ids?: string[] }[] = dbg.data?.data?.granular_scopes ?? [];
    wabaId = scopes.find((s) => s.scope === "whatsapp_business_management")?.target_ids?.find(isId) ?? null;
    if (!expiresAt && typeof dbg.data?.data?.expires_at === "number" && dbg.data.data.expires_at > 0) {
      expiresAt = new Date(dbg.data.data.expires_at * 1000).toISOString();
    }
  }
  if (!wabaId) return reply(400, { ok: false, message: "No WhatsApp account was shared. Please run Connect WhatsApp again and finish every step." });

  // 3. The number must be in that account.
  const phones = await graph(
    `${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,status,code_verification_status`,
    bizToken,
  );
  if (!phones.ok) return reply(400, { ok: false, message: `Could not read the WhatsApp account: ${errMsg(phones)}` });
  const list: Record<string, any>[] = phones.data?.data ?? [];
  const phone = isId(input.phone_number_id)
    ? list.find((p) => p.id === input.phone_number_id)
    : list.length === 1 ? list[0] : null;
  if (!phone) {
    return reply(400, {
      ok: false,
      message: list.length > 1
        ? "That WhatsApp account has more than one number. Please run Connect WhatsApp again and pick one number."
        : "The number was not found in the shared WhatsApp account.",
    });
  }
  const phoneNumberId = String(phone.id);
  const warnings: string[] = [];

  // 4. Messages to this account reach our webhook.
  const sub = await graph(`${wabaId}/subscribed_apps`, bizToken, { method: "POST" });
  if (!sub.ok) return reply(400, { ok: false, message: `Could not link the WhatsApp account to IWILLCRM: ${errMsg(sub)}` });

  // 5. Register for the Cloud API. A number that is already registered (for
  //    example reconnecting) can fail here harmlessly, so this only warns.
  const pin = randomPin();
  const reg = await graph(`${phoneNumberId}/register`, bizToken, {
    method: "POST",
    body: { messaging_product: "whatsapp", pin },
  });
  if (!reg.ok) warnings.push(`Number registration: ${errMsg(reg)}`);

  // 6. Let our system user (the shared token) work with this account, then
  //    check the shared token really can read the number.
  if (SYSTEM_USER_ID) {
    const assign = await graph(
      `${wabaId}/assigned_users?user=${SYSTEM_USER_ID}&tasks=${encodeURIComponent(JSON.stringify(["MANAGE"]))}`,
      bizToken,
      { method: "POST" },
    );
    if (!assign.ok) warnings.push(`System user access: ${errMsg(assign)}`);
  }
  let sharedOk = false;
  if (SHARED_TOKEN) {
    const check = await graph(`${phoneNumberId}?fields=id`, SHARED_TOKEN);
    sharedOk = check.ok;
  }

  // 7. Save it.
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: numberId, error: saveErr } = await admin.rpc("wa_save_connected_number", {
    p_ws: input.workspace_id,
    p_user: userId,
    p_phone_number_id: phoneNumberId,
    p_waba_id: wabaId,
    p_display_phone: phone.display_phone_number ?? null,
    p_verified_name: phone.verified_name ?? null,
    p_token: bizToken,
    p_expires_at: expiresAt,
    p_pin: reg.ok ? pin : null,
    p_shared_token_ok: sharedOk,
  });
  if (saveErr) return reply(400, { ok: false, message: saveErr.message });

  if (!sharedOk && expiresAt) {
    warnings.push("IWILLCRM can send from this number until the Meta token expires; reconnect before then.");
  }
  if (warnings.length) console.warn("whatsapp-connect", input.workspace_id, phoneNumberId, warnings.join(" | "));

  return reply(200, {
    ok: true,
    number_id: numberId,
    phone_number_id: phoneNumberId,
    display_phone: phone.display_phone_number ?? null,
    verified_name: phone.verified_name ?? null,
    shared_token_ok: sharedOk,
    warnings,
  });
});

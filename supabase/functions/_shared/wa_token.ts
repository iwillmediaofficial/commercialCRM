// Which Meta token sends from a WhatsApp number.
//
// Numbers in our own Meta account, and client numbers our system user was
// given access to during "Connect WhatsApp", use the shared
// WHATSAPP_ACCESS_TOKEN. A client number our system user could not be added
// to uses the token Meta gave for that client's account (kept in the private
// schema; wa_number_token returns it only while it is valid).
import { createClient } from "npm:@supabase/supabase-js@2";

export async function tokenForNumber(phoneNumberId: string): Promise<string> {
  const shared = Deno.env.get("WHATSAPP_ACCESS_TOKEN") ?? "";
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data } = await admin.rpc("wa_number_token", { p_phone_number_id: phoneNumberId });
    if (typeof data === "string" && data) return data;
  } catch {
    /* fall back to the shared token */
  }
  return shared;
}

import { useEffect, useRef, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { Alert, Button } from "../../../components/ui";

// "Connect WhatsApp": Meta's Embedded Signup popup. The owner signs in to
// Facebook, picks or creates their business and WhatsApp account, and verifies
// their number. Meta gives us a one-time code; the whatsapp-connect Edge
// Function swaps it for access and links the number to this company.

const APP_ID = "1878962099960229"; // Meta app "IWILLCRM" (public)
const CONFIG_ID = "2684495092021630"; // Facebook Login for Business: WhatsApp Embedded Signup
const SDK_VERSION = "v23.0";

type FbLoginResponse = { authResponse?: { code?: string } | null; status?: string };
type FbSdk = {
  init: (o: Record<string, unknown>) => void;
  login: (cb: (r: FbLoginResponse) => void, o: Record<string, unknown>) => void;
};
declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

let sdkPromise: Promise<FbSdk> | null = null;
function loadSdk(): Promise<FbSdk> {
  if (window.FB) return Promise.resolve(window.FB);
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<FbSdk>((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB!.init({ appId: APP_ID, autoLogAppEvents: true, xfbml: false, version: SDK_VERSION });
      resolve(window.FB!);
    };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/en_US/sdk.js";
    s.async = true;
    s.defer = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => {
      sdkPromise = null;
      reject(new Error("Could not load Facebook sign-in. Check your connection or ad blocker and try again."));
    };
    document.body.appendChild(s);
  });
  return sdkPromise;
}

const isFacebook = (origin: string) => {
  try {
    return new URL(origin).hostname.endsWith("facebook.com");
  } catch {
    return false;
  }
};

async function errorText(error: unknown, fallback: string) {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const b = await ctx.json();
      if (b?.message) return String(b.message);
    } catch {
      /* fall through */
    }
  }
  return fallback;
}

export default function ConnectWhatsApp({ workspaceId, onConnected, label = "Connect WhatsApp" }: {
  workspaceId: string;
  onConnected: () => void;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // What the popup tells us the owner picked (arrives as a message event).
  const picked = useRef<{ waba_id?: string; phone_number_id?: string }>({});
  const cancelled = useRef<string | null>(null);

  useEffect(() => {
    loadSdk().catch(() => {}); // warm up, so the popup opens straight from the click
    const onMessage = (e: MessageEvent) => {
      if (!isFacebook(e.origin)) return;
      let msg: { type?: string; event?: string; data?: Record<string, string> } | null = null;
      try {
        msg = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (msg?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (msg.event === "FINISH" || msg.event === "FINISH_ONLY_WABA") {
        picked.current = { waba_id: msg.data?.waba_id, phone_number_id: msg.data?.phone_number_id };
      } else if (msg.event === "CANCEL") {
        cancelled.current = msg.data?.current_step ?? "cancelled";
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const finish = async (code: string) => {
    const { data, error } = await supabase.functions.invoke("whatsapp-connect", {
      body: { workspace_id: workspaceId, code, ...picked.current },
    });
    if (error || !data?.ok) {
      setErr(await errorText(error, data?.message ?? "Could not connect WhatsApp. Please try again."));
      return;
    }
    const name = [data.display_phone, data.verified_name].filter(Boolean).join(" · ");
    setDone(`Connected ${name || "your number"}. New WhatsApp chats will appear here.`);
    onConnected();
  };

  const start = async () => {
    setErr(null);
    setDone(null);
    picked.current = {};
    cancelled.current = null;
    let FB: FbSdk;
    try {
      FB = await loadSdk();
    } catch (e) {
      setErr((e as Error).message);
      return;
    }
    setBusy(true);
    // FB.login must not be given an async callback.
    FB.login(
      (res) => {
        const code = res.authResponse?.code;
        if (!code) {
          setBusy(false);
          setErr(cancelled.current ? "Connect WhatsApp was closed before it finished." : "Facebook sign-in was cancelled.");
          return;
        }
        finish(code).finally(() => setBusy(false));
      },
      {
        config_id: CONFIG_ID,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, featureType: "", sessionInfoVersion: "3" },
      },
    );
  };

  return (
    <div className="space-y-2">
      <Button onClick={start} disabled={busy}>{busy ? "Connecting…" : label}</Button>
      {err && <Alert tone="error">{err}</Alert>}
      {done && <Alert tone="success">{done}</Alert>}
    </div>
  );
}

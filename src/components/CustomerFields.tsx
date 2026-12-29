import { useEffect, useState } from "react";
import { Link } from "react-router";
import { supabase } from "../lib/supabase";
import { useWorkspace } from "../lib/workspace";
import { INDUSTRIES, KERALA_DISTRICTS, phoneKey } from "../lib/kerala";
import { Field, Input } from "./ui";

export type ExtraFields = { whatsapp: string; name_ml: string; district: string; locality: string; pincode: string; industry: string };

export function extraFrom(r: Partial<Record<keyof ExtraFields, string | null>> | null | undefined): ExtraFields {
  return {
    whatsapp: r?.whatsapp ?? "",
    name_ml: r?.name_ml ?? "",
    district: r?.district ?? "",
    locality: r?.locality ?? "",
    pincode: r?.pincode ?? "",
    industry: r?.industry ?? "",
  };
}

export function extraRow(v: ExtraFields) {
  const t = (s: string) => s.trim() || null;
  return { whatsapp: t(v.whatsapp), name_ml: t(v.name_ml), district: t(v.district), locality: t(v.locality), pincode: t(v.pincode), industry: t(v.industry) };
}

export function extraError(v: ExtraFields) {
  if (v.pincode.trim() && !/^[0-9]{6}$/.test(v.pincode.trim())) return "PIN code must be 6 digits.";
  return "";
}

// WhatsApp number, Malayalam name, district, locality, PIN and industry.
export function CustomerFieldsInputs({ v, onChange, phone, nameLabel = "Name in Malayalam" }: { v: ExtraFields; onChange: (v: ExtraFields) => void; phone?: string; nameLabel?: string }) {
  const set = (k: keyof ExtraFields) => (e: { target: { value: string } }) => onChange({ ...v, [k]: e.target.value });
  return (
    <>
      <Field label="WhatsApp number" hint={phone ? "Leave empty if it's the same as the phone." : undefined}>
        <Input type="tel" value={v.whatsapp} onChange={set("whatsapp")} placeholder={phone || undefined} />
      </Field>
      <Field label={nameLabel} hint="Optional. Printed on estimates and invoices.">
        <Input lang="ml" value={v.name_ml} onChange={set("name_ml")} />
      </Field>
      <Field label="District">
        <Input list="kerala-districts" value={v.district} onChange={set("district")} placeholder="Pick or type" />
        <datalist id="kerala-districts">
          {KERALA_DISTRICTS.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </Field>
      <Field label="Locality / town">
        <Input value={v.locality} onChange={set("locality")} />
      </Field>
      <Field label="PIN code">
        <Input inputMode="numeric" maxLength={6} value={v.pincode} onChange={set("pincode")} />
      </Field>
      <Field label="Industry">
        <Input list="industries" value={v.industry} onChange={set("industry")} placeholder="Pick or type" />
        <datalist id="industries">
          {INDUSTRIES.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </Field>
    </>
  );
}

type Dup = { kind: string; id: string; name: string; status: string; owner: string | null };

// Warns while typing when a lead or client already has this phone or email.
export function DuplicateWarning({ phone, whatsapp, email, exclude }: { phone: string; whatsapp?: string; email: string; exclude?: string | null }) {
  const { workspace } = useWorkspace();
  const [dups, setDups] = useState<Dup[]>([]);
  const p = phoneKey(phone) || phoneKey(whatsapp);
  const e = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) ? email.trim().toLowerCase() : "";
  useEffect(() => {
    if (!p && !e) return setDups([]);
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc("find_duplicates", { p_ws: workspace.id, p_phone: p || null, p_email: e || null, p_exclude: exclude ?? null });
      setDups(data ?? []);
    }, 400);
    return () => clearTimeout(t);
  }, [p, e, exclude, workspace.id]);
  if (!dups.length) return null;
  return (
    <div className="rounded-md bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200 sm:col-span-2">
      Already in the CRM with this phone or email:{" "}
      {dups.map((d, i) => (
        <span key={d.kind + d.id}>
          {i > 0 && ", "}
          <Link className="font-medium underline" to={`/w/${workspace.slug}/${d.kind === "lead" ? "leads" : "clients"}?open=${d.id}`} target="_blank">
            {d.name}
          </Link>{" "}
          ({d.kind === "lead" ? `lead, ${d.status.replace("_", " ")}` : "client"})
        </span>
      ))}
    </div>
  );
}

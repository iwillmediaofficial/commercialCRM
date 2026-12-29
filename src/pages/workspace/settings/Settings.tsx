import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { DEFAULT_REMINDER } from "../payments/shared";
import { supabase, type Tables } from "../../../lib/supabase";
import type { Json } from "../../../lib/database.types";
import { useWorkspace } from "../../../lib/workspace";
import { ImagePicker } from "../../../components/Files";
import { Alert, Button, Card, Field, Input, Select, Spinner, Textarea } from "../../../components/ui";
import LeadQuestionsEditor from "./LeadQuestionsEditor";
import BranchesEditor from "./BranchesEditor";
import NextNumbers from "./NextNumbers";
import { UpiQr } from "../../../components/UpiQr";
import { GST_STATUS, stateName, useGstStates } from "../../../lib/gst";
import { DEFAULT_STAGE_LABEL, STAGES, applyStageLabels } from "../leads/leadShared";

type Settings = Tables<"workspace_settings">;

// Text fields edited as strings; empty means "not set".
const TEXT_FIELDS = [
  "company_name", "legal_name", "address", "city", "state", "postal_code", "country", "phone", "email", "website",
  "gstin", "pan", "invoice_prefix", "invoice_footer", "bank_details", "gst_status", "state_code", "upi_id", "upi_name",
  "quote_terms", "quote_template",
] as const;
type TextField = (typeof TEXT_FIELDS)[number];

const NUMBER_FIELDS = ["default_tax_rate", "default_payment_terms_days", "recurring_lead_days", "quote_valid_days"] as const;
type NumberField = (typeof NUMBER_FIELDS)[number];

const RULES: [string, string, string][] = [
  ["task_assigned", "Task assigned", "Tell people when a work item is assigned to them."],
  ["due_date_reminders", "Due date reminders", "Remind assignees the day before and on the day a work item is due."],
  ["lead_assigned", "Lead assigned", "Tell people when a lead is assigned to them."],
  ["follow_up_reminders", "Follow-up reminders", "Remind people when a lead's follow-up is due, and send each person a 9 AM summary of the day's follow-ups."],
  ["billing_alerts", "Billing alerts", "Tell admins about overdue invoices and new recurring invoices."],
  ["renewal_reminders", "Subscription renewal reminders", "Remind admins before the CRM subscription ends."],
  ["team_board_digest", "Team board daily digest", "Send each person one alert at 9:30 AM with the new notes, mentions and announcements on the Team board they haven't seen yet."],
  ["expiry_reminders", "Asset & document expiry reminders", "Remind the owner, admins and the chosen person 30, 7 and 1 day before a document, asset date or domain expires, on the day, then weekly until renewed."],
];

type Form = Record<TextField, string> & Record<NumberField, string> & {
  rules: Record<string, boolean>;
  staff_manual_time: boolean;
  number_by_fy: boolean;
  number_by_branch: boolean;
  reminder_before_days: string;
  reminder_on_due: boolean;
  reminder_after_days: string;
  reminder_message: string;
  stage_labels: Record<string, string>;
};

function toForm(s: Settings): Form {
  const f = {} as Form;
  for (const k of TEXT_FIELDS) f[k] = (s[k] as string | null) ?? "";
  for (const k of NUMBER_FIELDS) f[k] = String(s[k] ?? "");
  const stored = (s.notification_rules && typeof s.notification_rules === "object" && !Array.isArray(s.notification_rules)
    ? s.notification_rules
    : {}) as Record<string, unknown>;
  // Rules are on unless switched off.
  f.rules = Object.fromEntries(RULES.map(([k]) => [k, stored[k] !== false]));
  f.staff_manual_time = !!s.staff_manual_time;
  f.number_by_fy = !!s.number_by_fy;
  f.number_by_branch = !!s.number_by_branch;
  f.reminder_before_days = s.reminder_before_days == null ? "" : String(s.reminder_before_days);
  f.reminder_on_due = s.reminder_on_due ?? true;
  f.reminder_after_days = (s.reminder_after_days ?? []).join(", ");
  f.reminder_message = s.reminder_message ?? "";
  const sl = (s.stage_labels && typeof s.stage_labels === "object" && !Array.isArray(s.stage_labels) ? s.stage_labels : {}) as Record<string, unknown>;
  f.stage_labels = Object.fromEntries(STAGES.map((st) => [st.key, typeof sl[st.key] === "string" ? (sl[st.key] as string) : ""]));
  return f;
}

export default function WorkspaceSettings() {
  const { workspace, isAdmin, role, canWrite, hasModule } = useWorkspace();
  const supportView = role === null;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [numberVersion, setNumberVersion] = useState(0);
  const states = useGstStates();

  useEffect(() => {
    if (!isAdmin && !supportView) return;
    (async () => {
      const { data, error } = await supabase.from("workspace_settings").select("*").eq("workspace_id", workspace.id).maybeSingle();
      if (error) setError(error.message);
      setSettings(data);
      if (data) setForm(toForm(data));
      setLoading(false);
    })();
  }, [workspace.id, isAdmin, supportView]);

  if (!isAdmin && !supportView) {
    return (
      <Card title="Settings">
        <Alert tone="info">Workspace settings are managed by your company's owner and admins. Ask them if something needs changing.</Alert>
      </Card>
    );
  }
  if (loading) return <Spinner />;
  if (!settings || !form) return <Alert>{error || "Settings for this workspace could not be found."}</Alert>;

  const readOnly = !canWrite;
  const set = (k: TextField | NumberField, v: string) => {
    setSaved(false);
    setForm({ ...form, [k]: v });
  };
  const text = (k: TextField, label: string, props: { type?: string; hint?: string; maxLength?: number; placeholder?: string } = {}) => (
    <Field label={label} hint={props.hint}>
      <Input
        type={props.type ?? "text"}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        disabled={readOnly}
        value={form[k]}
        onChange={(e) => set(k, e.target.value)}
      />
    </Field>
  );
  const num = (k: NumberField, label: string, props: { min?: number; max?: number; step?: string; hint?: string } = {}) => (
    <Field label={label} hint={props.hint}>
      <Input
        type="number"
        required
        min={props.min}
        max={props.max}
        step={props.step ?? "1"}
        disabled={readOnly}
        value={form[k]}
        onChange={(e) => set(k, e.target.value)}
      />
    </Field>
  );

  async function saveLogo(key: string | null) {
    setError("");
    const { error } = await supabase.from("workspace_settings").update({ logo_path: key }).eq("workspace_id", workspace.id);
    if (error) return setError(error.message);
    setSettings((s) => (s ? { ...s, logo_path: key } : s));
    window.dispatchEvent(new Event("workspace-logo-changed"));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form || !settings) return;
    setError("");
    setSaved(false);
    setSaving(true);
    const blank = (s: string) => s.trim() || null;
    const existing = (settings.notification_rules && typeof settings.notification_rules === "object" && !Array.isArray(settings.notification_rules)
      ? settings.notification_rules
      : {}) as Record<string, unknown>;
    const { data, error } = await supabase
      .from("workspace_settings")
      .update({
        company_name: blank(form.company_name),
        legal_name: blank(form.legal_name),
        address: blank(form.address),
        city: blank(form.city),
        state: form.state_code ? stateName(states, form.state_code) || blank(form.state) : blank(form.state),
        state_code: form.state_code || null,
        gst_status: form.gst_status || "regular",
        upi_id: blank(form.upi_id),
        upi_name: blank(form.upi_name),
        number_by_fy: form.number_by_fy,
        number_by_branch: form.number_by_branch,
        postal_code: blank(form.postal_code),
        country: blank(form.country),
        phone: blank(form.phone),
        email: blank(form.email),
        website: blank(form.website),
        gstin: blank(form.gstin.toUpperCase()),
        pan: blank(form.pan.toUpperCase()),
        default_tax_rate: Number(form.default_tax_rate),
        invoice_prefix: form.invoice_prefix.trim(),
        default_payment_terms_days: Number(form.default_payment_terms_days),
        invoice_footer: blank(form.invoice_footer),
        bank_details: blank(form.bank_details),
        recurring_lead_days: Number(form.recurring_lead_days),
        quote_valid_days: Number(form.quote_valid_days) || 0,
        quote_terms: blank(form.quote_terms),
        quote_template: form.quote_template || "standard",
        reminder_before_days: form.reminder_before_days === "" ? null : Math.min(30, Math.max(1, Number(form.reminder_before_days) || 1)),
        reminder_on_due: form.reminder_on_due,
        reminder_after_days: [...new Set(form.reminder_after_days.split(/[^0-9]+/).map(Number).filter((n) => n > 0 && n <= 365))].sort((a, b) => a - b),
        reminder_message: blank(form.reminder_message),
        stage_labels: Object.fromEntries(Object.entries(form.stage_labels).map(([k, v]) => [k, v.trim().slice(0, 30)]).filter(([, v]) => v)) as Json,
        notification_rules: { ...existing, ...form.rules } as Json,
        staff_manual_time: form.staff_manual_time,
      })
      .eq("workspace_id", workspace.id)
      .select()
      .single();
    setSaving(false);
    if (error) return setError(error.message);
    setSettings(data);
    setForm(toForm(data));
    applyStageLabels(data.stage_labels);
    setSaved(true);
    setNumberVersion((v) => v + 1);
  }

  return (
    <div className="space-y-4">
    <form className="space-y-4" onSubmit={save}>
      {readOnly && (
        <Alert tone="warning">
          {supportView ? "Support view: settings are read-only." : "Settings are read-only until the subscription is renewed."}
        </Alert>
      )}

      <Section title="Company profile" hint="Shown on your invoices.">
        {text("company_name", "Company name")}
        {text("legal_name", "Legal name", { hint: "If different from the company name" })}
        <div className="sm:col-span-2">
          <Field label="Address">
            <Textarea rows={2} disabled={readOnly} value={form.address} onChange={(e) => set("address", e.target.value)} />
          </Field>
        </div>
        {text("city", "City")}
        <Field label="State" hint="Used for GST (CGST + SGST or IGST).">
          <Select disabled={readOnly} value={form.state_code} onChange={(e) => set("state_code", e.target.value)}>
            <option value="">{form.state ? `${form.state} (choose from the list)` : "Choose a state…"}</option>
            {states.map((st) => (
              <option key={st.code} value={st.code}>{st.name} ({st.code})</option>
            ))}
          </Select>
        </Field>
        {text("postal_code", "PIN code", { maxLength: 10 })}
        {text("country", "Country")}
        {text("phone", "Phone", { type: "tel" })}
        {text("email", "Email", { type: "email" })}
        {text("website", "Website", { placeholder: "example.com" })}
        <div className="sm:col-span-2">
          <ImagePicker
            workspaceId={workspace.id}
            entityType="workspace"
            entityId={workspace.id}
            label="Company logo"
            value={settings.logo_path}
            disabled={readOnly}
            onChange={saveLogo}
          />
          <p className="mt-1 text-xs text-slate-500">Shown on invoices, lead forms and at the top of the app. Saved right away.</p>
        </div>
      </Section>

      <Section title="Tax (GST)">
        <Field label="GST registration">
          <Select disabled={readOnly} value={form.gst_status} onChange={(e) => set("gst_status", e.target.value)}>
            {GST_STATUS.map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </Select>
          <span className="mt-1 block text-xs text-slate-500">{GST_STATUS.find(([k]) => k === form.gst_status)?.[2]}</span>
        </Field>
        {text("gstin", "GSTIN", { maxLength: 15, placeholder: "32AAAAA0000A1Z5" })}
        {text("pan", "PAN", { maxLength: 10, placeholder: "AAAAA0000A" })}
        {num("default_tax_rate", "Default GST rate (%)", { min: 0, max: 100, step: "0.01", hint: "Used for new invoice lines." })}
        <Field label="Currency" hint="All amounts are in Indian Rupees.">
          <Input disabled value={`${settings.currency} (₹)`} />
        </Field>
      </Section>

      <Card title="Document numbers">
        <div className="space-y-3">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" disabled={readOnly} checked={form.number_by_fy} onChange={(e) => { setSaved(false); setForm({ ...form, number_by_fy: e.target.checked }); }} />
            <span>
              <span className="font-medium text-slate-700">Start again from 0001 every financial year (1 April)</span>
              <span className="block text-xs text-slate-500">Numbers look like INV/26-27/0001. GST needs each number to be used only once in a financial year.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" disabled={readOnly} checked={form.number_by_branch} onChange={(e) => { setSaved(false); setForm({ ...form, number_by_branch: e.target.checked }); }} />
            <span>
              <span className="font-medium text-slate-700">Separate numbers for each branch</span>
              <span className="block text-xs text-slate-500">Adds the branch code, e.g. INV/KOC/26-27/0001. Only matters once you add branches below.</span>
            </span>
          </label>
          <div className="max-w-xs">
            {text("invoice_prefix", "Invoice prefix", { placeholder: "INV" })}
          </div>
          <NextNumbers workspaceId={workspace.id} version={numberVersion} canEdit={!readOnly} dirty={form.number_by_fy !== settings.number_by_fy || form.number_by_branch !== settings.number_by_branch || form.invoice_prefix !== (settings.invoice_prefix ?? "")} />
        </div>
      </Card>

      <Section title="Invoicing">
        {num("default_payment_terms_days", "Payment due in (days)", { min: 0, hint: "Default due date for new invoices." })}
        {num("recurring_lead_days", "Create recurring invoices (days before)", {
          min: 0,
          max: 60,
          hint: "How many days before the billing date a recurring invoice is prepared.",
        })}
        <div className="sm:col-span-2">
          <Field label="Bank details for payment" hint="Account name, number, IFSC, UPI ID. Printed on invoices.">
            <Textarea rows={3} disabled={readOnly} value={form.bank_details} onChange={(e) => set("bank_details", e.target.value)} />
          </Field>
        </div>
        {text("upi_id", "UPI ID for payments", { placeholder: "yourname@okhdfcbank", hint: "Prints a scan-to-pay QR code on invoices." })}
        {text("upi_name", "Name shown in UPI apps", { placeholder: "Company name" })}
        {form.upi_id.trim() && /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/.test(form.upi_id.trim()) && (
          <div className="flex items-center gap-3 sm:col-span-2">
            <UpiQr upiId={form.upi_id.trim()} payee={form.upi_name.trim() || form.company_name.trim()} size={112} />
            <p className="text-xs text-slate-500">Scan this with any UPI app to check it opens a payment to the right account. On invoices the amount is filled in.</p>
          </div>
        )}
        <div className="sm:col-span-2">
          <Field label="Invoice footer" hint="For example: thank-you note or terms.">
            <Textarea rows={2} disabled={readOnly} value={form.invoice_footer} onChange={(e) => set("invoice_footer", e.target.value)} />
          </Field>
        </div>
      </Section>

      <Section title="Estimates & pro forma">
        {num("quote_valid_days", "Valid for (days)", { min: 0, max: 365, hint: "Sets the Valid until date on new estimates. 0 = no end date." })}
        <Field label="Default layout" hint="Can be changed on each estimate.">
          <Select disabled={readOnly} value={form.quote_template} onChange={(e) => set("quote_template", e.target.value)}>
            <option value="standard">Standard</option>
            <option value="pictures">With pictures (from products)</option>
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Default terms" hint="Filled in on new estimates. For example delivery time, advance and warranty.">
            <Textarea rows={3} disabled={readOnly} value={form.quote_terms} onChange={(e) => set("quote_terms", e.target.value)} />
          </Field>
        </div>
      </Section>

      <Section title="Lead stage names" hint="Rename the six lead stages to match how your team talks. Leave a box empty to keep the standard name. Won and Lost still count as won and lost in reports.">
        {STAGES.map((st) => (
          <Field key={st.key} label={DEFAULT_STAGE_LABEL[st.key]}>
            <Input maxLength={30} disabled={readOnly} value={form.stage_labels[st.key] ?? ""} placeholder={DEFAULT_STAGE_LABEL[st.key]}
              onChange={(e) => setForm({ ...form, stage_labels: { ...form.stage_labels, [st.key]: e.target.value } })} />
          </Field>
        ))}
      </Section>

      <Section title="Payment reminders" hint="The Payments page lists invoices that need a reminder; tap WhatsApp to send it.">
        <Field label="Days before the due date" hint="Leave empty for none.">
          <Input type="number" min={1} max={30} disabled={readOnly} value={form.reminder_before_days} onChange={(e) => setForm({ ...form, reminder_before_days: e.target.value })} />
        </Field>
        <Field label="Days after the due date" hint="Comma separated, e.g. 3, 7, 15">
          <Input disabled={readOnly} value={form.reminder_after_days} onChange={(e) => setForm({ ...form, reminder_after_days: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" disabled={readOnly} checked={form.reminder_on_due} onChange={(e) => setForm({ ...form, reminder_on_due: e.target.checked })} /> Also remind on the due date
        </label>
        <div className="sm:col-span-2">
          <Field label="Message" hint="You can use {client}, {invoice}, {amount}, {due}, {when}, {upi} and {company}. Leave empty for the standard message.">
            <Textarea rows={3} disabled={readOnly} value={form.reminder_message} placeholder={DEFAULT_REMINDER} onChange={(e) => setForm({ ...form, reminder_message: e.target.value })} />
          </Field>
        </div>
      </Section>

      <Card title="Time tracking">
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            disabled={readOnly}
            checked={form.staff_manual_time}
            onChange={(e) => {
              setSaved(false);
              setForm({ ...form, staff_manual_time: e.target.checked });
            }}
          />
          <span>
            <span className="font-medium text-slate-700">Staff can add and edit time by hand</span>
            <span className="block text-xs text-slate-500">When off, staff log time only with the timer, and only owners and admins can add or change entries.</span>
          </span>
        </label>
      </Card>

      <Card title="In-app notifications">
        <p className="mb-3 text-sm text-slate-500">Choose which alerts appear in the bell for your team. Nothing is sent by email.</p>
        <div className="space-y-3">
          {RULES.map(([key, label, hint]) => (
            <label key={key} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                disabled={readOnly}
                checked={form.rules[key]}
                onChange={(e) => {
                  setSaved(false);
                  setForm({ ...form, rules: { ...form.rules, [key]: e.target.checked } });
                }}
              />
              <span>
                <span className="font-medium text-slate-700">{label}</span>
                <span className="block text-xs text-slate-500">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </Card>

      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">Settings saved.</Alert>}
      {!readOnly && (
        <div className="flex justify-end">
          <Button disabled={saving}>{saving ? "Saving…" : "Save settings"}</Button>
        </div>
      )}
    </form>
    <BranchesEditor workspaceId={workspace.id} readOnly={readOnly} pro={hasModule("sales_pro")} onChange={() => setNumberVersion((v) => v + 1)} />
    {hasModule("leads") && <LeadQuestionsEditor workspaceId={workspace.id} initial={settings.lead_questions} readOnly={readOnly} />}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Card title={title}>
      {hint && <p className="-mt-2 mb-3 text-sm text-slate-500">{hint}</p>}
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </Card>
  );
}

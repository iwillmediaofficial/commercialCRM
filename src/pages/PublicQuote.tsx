import { useEffect, useRef, useState, type FormEvent } from "react";
import { useParams } from "react-router";
import { supabase } from "../lib/supabase";
import { Alert, Button, Field, Input, Textarea } from "../components/ui";
import { QuoteDocument, DOC_LABEL, quoteNo, type Quote, type QuoteItem } from "./workspace/quotes/shared";
import type { Settings } from "./workspace/invoices/shared";
import type { Branch } from "../lib/branches";
import type { GstState } from "../lib/gst";

type Party = { name: string; nameMl: string | null; person: string | null; address: string | null; phone: string | null; email: string | null; gstin: string | null } | null;
type Data = {
  quote: Quote;
  items: QuoteItem[];
  settings: Partial<Settings>;
  branch: Partial<Branch> | null;
  states: GstState[];
  party: Party;
  prepared_by: string | null;
  expired: boolean;
  comments: { kind: string; name: string | null; body: string; at: string }[];
};

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 10mm; }
  .no-print { display: none !important; }
  .quote-doc { font-size: 10.5pt; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

// The page a customer opens from the link we send them. No sign-in.
export default function PublicQuote() {
  const { token = "" } = useParams();
  const [data, setData] = useState<Data | null | undefined>(undefined);
  const [art, setArt] = useState<{ logo: string | null; images: Record<string, string> }>({ logo: null, images: {} });

  async function load() {
    const { data: d } = await supabase.rpc("public_quote", { p_token: token });
    setData((d as unknown as Data) ?? null);
  }
  useEffect(() => {
    load();
    supabase.functions
      .invoke("quote-files", { body: { token } })
      .then(({ data: a }) => a?.ok && setArt({ logo: a.logo ?? null, images: a.images ?? {} }))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (data) document.title = `${DOC_LABEL[data.quote.doc_type] ?? "Estimate"} ${quoteNo(data.quote)} · ${data.settings.legal_name || data.settings.company_name || ""}`;
  }, [data]);

  if (data === undefined) return <div className="p-10 text-center text-slate-500">Loading…</div>;
  if (data === null)
    return (
      <div className="mx-auto max-w-md p-10 text-center">
        <h1 className="text-lg font-semibold">This link isn't available</h1>
        <p className="mt-2 text-sm text-slate-600">It may have been typed wrong, or it was withdrawn. Please ask the sender for a fresh link.</p>
      </div>
    );

  const q = data.quote;
  const label = DOC_LABEL[q.doc_type] ?? "Estimate";
  const company = data.settings.legal_name || data.settings.company_name || "";
  const open = q.status === "sent" && !data.expired;

  return (
    <div className="min-h-screen bg-slate-100 py-6">
      <style>{PRINT_CSS}</style>
      <div className="mx-auto max-w-4xl space-y-4 px-3">
        <div className="no-print flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-slate-600">
            {label} from <span className="font-medium text-slate-800">{company}</span>
          </div>
          <Button variant="secondary" onClick={() => window.print()}>Print / Save PDF</Button>
        </div>

        {q.status === "accepted" && (
          <div className="no-print"><Alert tone="success">Accepted{q.accepted_name ? ` by ${q.accepted_name}` : ""}. Thank you! {company} will be in touch.</Alert></div>
        )}
        {q.status === "declined" && (
          <div className="no-print"><Alert tone="warning">You declined this{q.decline_reason ? `: ${q.decline_reason}` : "."} Thank you for letting us know.</Alert></div>
        )}
        {q.status !== "accepted" && q.status !== "declined" && data.expired && (
          <div className="no-print"><Alert tone="warning">This {label.toLowerCase()} has expired. Please ask {company} for a fresh one.</Alert></div>
        )}

        <div className="overflow-x-auto rounded-lg bg-white p-4 shadow-sm sm:p-8">
          <div className="min-w-[600px]">
            <QuoteDocument
              quote={q}
              items={data.items}
              party={data.party}
              settings={data.settings as Settings}
              branch={(data.branch as Branch) ?? null}
              states={data.states}
              preparedBy={data.prepared_by ?? undefined}
              logoUrl={art.logo}
              imageUrls={art.images}
            />
          </div>
        </div>

        {open && <Decide token={token} label={label} onDone={load} />}
        <Comments token={token} comments={data.comments} company={company} onSent={load} />
        <p className="no-print pb-6 text-center text-xs text-slate-400">Sent with IWILLCRM</p>
      </div>
    </div>
  );
}

function Decide({ token, label, onDone }: { token: string; label: string; onDone: () => void }) {
  const [mode, setMode] = useState<"" | "accept" | "decline">("");
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [reason, setReason] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (mode === "accept" && name.trim().length < 2) return setError("Type your name.");
    if (mode === "accept" && !agree) return setError(`Tick the box to accept the ${label.toLowerCase()}.`);
    setBusy(true);
    const { error } = await supabase.rpc("public_quote_decide", {
      p_token: token,
      p_decision: mode === "accept" ? "accepted" : "declined",
      p_name: name,
      p_signature: mode === "accept" ? signature : null,
      p_reason: mode === "decline" ? reason : null,
    });
    setBusy(false);
    if (error) return setError(error.message);
    onDone();
  }

  if (!mode)
    return (
      <div className="no-print flex flex-wrap justify-center gap-3 rounded-lg bg-white p-4 shadow-sm">
        <Button onClick={() => setMode("accept")}>Accept</Button>
        <Button variant="secondary" onClick={() => setMode("decline")}>Decline</Button>
      </div>
    );

  return (
    <form onSubmit={submit} className="no-print space-y-3 rounded-lg bg-white p-4 shadow-sm">
      <h2 className="font-semibold">{mode === "accept" ? `Accept this ${label.toLowerCase()}` : `Decline this ${label.toLowerCase()}`}</h2>
      {error && <Alert>{error}</Alert>}
      <Field label="Your name">
        <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="name" />
      </Field>
      {mode === "accept" ? (
        <>
          <div>
            <div className="mb-1 text-sm font-medium text-slate-700">Signature (optional)</div>
            <SignaturePad onChange={setSignature} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            I accept this {label.toLowerCase()}, its prices and its terms.
          </label>
        </>
      ) : (
        <Field label="Reason (optional)">
          <Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Price, timing, went with another option" />
        </Field>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => setMode("")}>Back</Button>
        <Button variant={mode === "decline" ? "danger" : undefined} disabled={busy}>{busy ? "Sending…" : mode === "accept" ? "Accept" : "Decline"}</Button>
      </div>
    </form>
  );
}

function SignaturePad({ onChange }: { onChange: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * e.currentTarget.width, ((e.clientY - r.top) / r.height) * e.currentTarget.height];
  };
  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const [x, y] = pos(e);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#0f172a";
    ctx.beginPath();
    ctx.moveTo(x, y);
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const [x, y] = pos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setEmpty(false);
  }
  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    if (ref.current && !empty) onChange(ref.current.toDataURL("image/png"));
  }
  function clear() {
    const c = ref.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    setEmpty(true);
    onChange(null);
  }
  return (
    <div>
      <canvas
        ref={ref}
        width={500}
        height={150}
        className="h-[120px] w-full max-w-[400px] touch-none rounded-md bg-white ring-1 ring-slate-300"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={up}
      />
      <button type="button" className="mt-1 text-xs text-slate-600 hover:underline" onClick={clear}>Clear</button>
    </div>
  );
}

function Comments({ token, comments, company, onSent }: { token: string; comments: Data["comments"]; company: string; onSent: () => void }) {
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!body.trim()) return setError("Write your message first.");
    setBusy(true);
    const { error } = await supabase.rpc("public_quote_comment", { p_token: token, p_name: name, p_body: body });
    setBusy(false);
    if (error) return setError(error.message);
    setBody("");
    setSent(true);
    onSent();
  }

  return (
    <div className="no-print space-y-3 rounded-lg bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Questions or changes?</h2>
      {comments.length > 0 && (
        <ul className="space-y-2 text-sm">
          {comments.map((c, i) => (
            <li key={i} className={`rounded-md px-3 py-2 ${c.kind === "customer" ? "bg-slate-50" : "bg-brand-50"}`}>
              <span className="font-medium">{c.kind === "customer" ? c.name || "You" : c.name ? `${c.name} (${company})` : company}</span>
              <span className="ml-2 text-xs text-slate-500">{new Date(c.at).toLocaleString("en-IN")}</span>
              <div className="whitespace-pre-line">{c.body}</div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="space-y-2">
        {error && <Alert>{error}</Alert>}
        {sent && !error && <p className="text-sm text-green-700">Sent. {company} will reply here or call you.</p>}
        <div className="grid gap-2 sm:grid-cols-[200px_1fr]">
          <Input value={name} maxLength={120} placeholder="Your name" onChange={(e) => setName(e.target.value)} />
          <Textarea rows={2} maxLength={2000} value={body} placeholder="Ask a question or request a change" onChange={(e) => setBody(e.target.value)} />
        </div>
        <div className="flex justify-end">
          <Button variant="secondary" disabled={busy}>{busy ? "Sending…" : "Send"}</Button>
        </div>
      </form>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { supabase, type Tables } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { useAuth } from "../../../lib/auth";
import { useLiveTable } from "../../../lib/realtime";
import { useMembers, nameOf } from "../../../lib/members";
import { useBranches } from "../../../lib/branches";
import { date, downloadCsv, inr, MODE_LABEL, MODES, type PaymentMode } from "../../../lib/format";
import { Attachments } from "../../../components/Files";
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, Select, Spinner, Textarea } from "../../../components/ui";

type Expense = Tables<"expenses">;
type Recurring = Tables<"recurring_expenses">;

export const EXPENSE_CATEGORIES = [
  "Rent", "Salaries", "Electricity", "Internet & phone", "Travel", "Fuel", "Food & tea", "Office supplies", "Printing & stationery",
  "Repairs & maintenance", "Advertising", "Software & subscriptions", "Bank charges", "Professional fees", "Taxes & fees", "Purchases", "Transport", "Other",
];

const STATUS: Record<string, [string, string]> = {
  pending: ["Waiting for approval", "bg-amber-100 text-amber-800"],
  approved: ["Approved", "bg-green-100 text-green-700"],
  rejected: ["Rejected", "bg-red-100 text-red-700"],
};

const todayIst = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const monthStart = () => todayIst().slice(0, 8) + "01";

export default function Expenses() {
  const { hasModule } = useWorkspace();
  if (!hasModule("invoicing"))
    return (
      <Card title="Expenses">
        <p className="text-sm text-slate-500">Expenses are part of invoicing, which is not in your current plan.</p>
      </Card>
    );
  return <ExpenseList />;
}

function ExpenseList() {
  const { workspace, isAdmin, canWrite, role, hasModule } = useWorkspace();
  const admin = isAdmin || role === null;
  const people = useMembers(workspace.id);
  const { branches } = useBranches(workspace.id);
  const [rows, setRows] = useState<Expense[] | null>(null);
  const [error, setError] = useState("");
  const [f, setF] = useState({ from: monthStart(), to: todayIst(), status: "", category: "", branch: "", q: "" });
  const [editing, setEditing] = useState<Expense | "new" | null>(null);
  const [tab, setTab] = useState<"list" | "recurring">("list");
  const [params, setParams] = useSearchParams();

  const load = useCallback(async () => {
    let q = supabase.from("expenses").select("*").eq("workspace_id", workspace.id).order("expense_date", { ascending: false }).order("created_at", { ascending: false }).limit(3000);
    if (f.from) q = q.gte("expense_date", f.from);
    if (f.to) q = q.lte("expense_date", f.to);
    const { data, error } = await q;
    if (error) setError(error.message);
    setRows(data ?? []);
  }, [workspace.id, f.from, f.to]);
  useEffect(() => {
    load();
  }, [load]);
  useLiveTable("expenses", `workspace_id=eq.${workspace.id}`, load);

  // ?open=<id> from an alert.
  const openId = params.get("open");
  useEffect(() => {
    if (!openId) return;
    (async () => {
      const { data } = await supabase.from("expenses").select("*").eq("id", openId).maybeSingle();
      if (data) setEditing(data);
      setParams((p) => {
        p.delete("open");
        return p;
      }, { replace: true });
    })();
  }, [openId, setParams]);

  const s = f.q.trim().toLowerCase();
  const shown = (rows ?? []).filter(
    (r) =>
      (!f.status || r.status === f.status) &&
      (!f.category || r.category === f.category) &&
      (!f.branch || (f.branch === "none" ? !r.branch_id : r.branch_id === f.branch)) &&
      (!s || [r.category, r.vendor, r.description, r.reference_no].some((v) => v?.toLowerCase().includes(s))),
  );
  const categories = useMemo(() => [...new Set([...(rows ?? []).map((r) => r.category), ...EXPENSE_CATEGORIES])].sort(), [rows]);
  const sum = (list: Expense[]) => list.reduce((t, r) => t + Number(r.amount), 0);
  const approved = shown.filter((r) => r.status === "approved");
  const pending = (rows ?? []).filter((r) => r.status === "pending");
  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? "";

  function exportCsv() {
    downloadCsv(
      "expenses.csv",
      ["Date", "Category", "Vendor", "Vendor GSTIN", "Description", "Branch", "Mode", "Reference", "Amount", "GST included", "Status", "Submitted by", "Reviewed by", "Review note"],
      shown.map((r) => [r.expense_date, r.category, r.vendor, r.vendor_gstin, r.description, branchName(r.branch_id), MODE_LABEL[r.method], r.reference_no, r.amount, r.tax_amount, STATUS[r.status]?.[0], nameOf(people, r.submitted_by), nameOf(people, r.reviewed_by), r.review_note]),
    );
  }

  return (
    <>
      {error && <Alert>{error}</Alert>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Tile label="Approved in these dates" value={inr(sum(approved))} />
        <Tile label={`Waiting for approval (${pending.length})`} value={inr(sum(pending))} tone="text-amber-700" />
        <Tile label="GST paid in approved" value={inr(approved.reduce((t, r) => t + Number(r.tax_amount), 0))} />
      </div>

      {admin && (
        <div className="flex gap-1 border-b border-slate-200">
          {(
            [
              ["list", "Expenses"],
              ["recurring", "Recurring (rent, salaries…)"],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === k ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-slate-500"}`}>
              {l}
            </button>
          ))}
        </div>
      )}

      {tab === "recurring" && admin ? (
        <RecurringList categories={categories} />
      ) : (
        <Card
          title={admin ? "Expenses" : "My expenses"}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={exportCsv} disabled={!shown.length}>Export CSV</Button>
              {canWrite && (admin || hasModule("sales_pro")) && <Button onClick={() => setEditing("new")}>{admin ? "Add expense" : "Claim an expense"}</Button>}
            </div>
          }
        >
          {!admin && (
            <p className="mb-3 text-sm text-slate-500">
              {hasModule("sales_pro") ? "Add what you spent for the company with a photo of the bill. An owner or admin approves it." : "Expense claims by staff are part of the Pro Agency and Enterprise plans. Ask an owner or admin to add expenses."}
            </p>
          )}
          <div className="mb-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From" />
            <Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To" />
            <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status">
              <option value="">All statuses</option>
              {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
            </Select>
            <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category">
              <option value="">All categories</option>
              {categories.map((c) => <option key={c}>{c}</option>)}
            </Select>
            {branches.length > 0 ? (
              <Select value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value })} aria-label="Branch">
                <option value="">All branches</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                <option value="none">No branch</option>
              </Select>
            ) : <span className="hidden lg:block" />}
            <Input placeholder="Search vendor or note" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </div>
          {admin && pending.length > 0 && !f.status && (
            <div className="mb-3">
              <Alert tone="warning">
                {pending.length} expense{pending.length === 1 ? " is" : "s are"} waiting for your approval.{" "}
                <button className="font-medium underline" onClick={() => setF({ ...f, status: "pending", from: "", to: "" })}>Show them</button>
              </Alert>
            </div>
          )}
          {rows === null ? (
            <Spinner />
          ) : shown.length === 0 ? (
            <Empty>{rows.length ? "Nothing matches these filters." : "No expenses in these dates."}</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2">Date</th>
                    <th className="py-2">Category</th>
                    <th className="py-2">Vendor / note</th>
                    <th className="py-2">Mode</th>
                    {admin && <th className="py-2">By</th>}
                    <th className="py-2 text-right">Amount</th>
                    <th className="py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map((r) => (
                    <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setEditing(r)}>
                      <td className="py-2">{date(r.expense_date)}</td>
                      <td className="py-2">
                        {r.category}
                        {r.recurring_id && <div className="text-xs text-slate-500">Recurring</div>}
                      </td>
                      <td className="py-2">
                        <div>{r.vendor || "–"}</div>
                        {r.description && <div className="line-clamp-1 text-xs text-slate-500">{r.description}</div>}
                      </td>
                      <td className="py-2">{MODE_LABEL[r.method]}</td>
                      {admin && <td className="py-2">{nameOf(people, r.submitted_by) || "–"}</td>}
                      <td className="py-2 text-right tabular-nums">{inr(r.amount)}</td>
                      <td className="py-2 text-right"><Badge tone={STATUS[r.status]?.[1]}>{STATUS[r.status]?.[0]}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {editing && (
        <ExpenseModal
          expense={editing === "new" ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={(e) => {
            load();
            setEditing(e);
          }}
          onDeleted={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

function ExpenseModal({ expense, categories, onClose, onSaved, onDeleted }: { expense: Expense | null; categories: string[]; onClose: () => void; onSaved: (e: Expense) => void; onDeleted: () => void }) {
  const { workspace, isAdmin, canWrite } = useWorkspace();
  const { session } = useAuth();
  const me = session?.user.id;
  const people = useMembers(workspace.id);
  const { branches } = useBranches(workspace.id);
  const mine = !expense || expense.submitted_by === me;
  const editable = canWrite && (isAdmin || (mine && (!expense || expense.status === "pending")));
  const [v, setV] = useState({
    expense_date: expense?.expense_date ?? todayIst(),
    category: expense?.category ?? "",
    vendor: expense?.vendor ?? "",
    vendor_gstin: expense?.vendor_gstin ?? "",
    description: expense?.description ?? "",
    branch_id: expense?.branch_id ?? "",
    amount: expense ? String(expense.amount) : "",
    tax_amount: expense && Number(expense.tax_amount) ? String(expense.tax_amount) : "",
    method: (expense?.method ?? "cash") as PaymentMode,
    reference_no: expense?.reference_no ?? "",
  });
  const [note, setNote] = useState(expense?.review_note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const openBranches = branches.filter((b) => b.is_active || b.id === v.branch_id);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    const amount = Number(v.amount);
    const tax = Number(v.tax_amount) || 0;
    if (!v.category.trim()) return setError("Pick or type a category.");
    if (!(amount > 0)) return setError("Enter the amount paid.");
    if (tax < 0 || tax > amount) return setError("The GST part can't be more than the amount.");
    const gstin = v.vendor_gstin.trim().toUpperCase();
    if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) return setError("The vendor's GSTIN should be 15 characters.");
    setBusy(true);
    const row = {
      expense_date: v.expense_date,
      category: v.category.trim(),
      vendor: v.vendor.trim() || null,
      vendor_gstin: gstin || null,
      description: v.description.trim() || null,
      branch_id: v.branch_id || null,
      amount,
      tax_amount: tax,
      method: v.method,
      reference_no: v.reference_no.trim() || null,
    };
    const res = expense
      ? await supabase.from("expenses").update(row).eq("id", expense.id).select().single()
      : await supabase.from("expenses").insert({ ...row, workspace_id: workspace.id, submitted_by: me }).select().single();
    setBusy(false);
    if (res.error) return setError(res.error.message);
    onSaved(res.data);
  }

  async function decide(status: "approved" | "rejected" | "pending") {
    if (!expense) return;
    if (status === "rejected" && !note.trim()) return setError("Write why it was rejected, so the person knows.");
    setBusy(true);
    const { data, error } = await supabase.from("expenses").update({ status, review_note: note.trim() || null }).eq("id", expense.id).select().single();
    setBusy(false);
    if (error) return setError(error.message);
    onSaved(data);
  }

  async function remove() {
    if (!expense) return;
    setBusy(true);
    const { error } = await supabase.from("expenses").delete().eq("id", expense.id);
    setBusy(false);
    if (error) return setError(error.message);
    onDeleted();
  }

  return (
    <Modal title={expense ? `${expense.category} · ${inr(expense.amount)}` : isAdmin ? "Add expense" : "Claim an expense"} onClose={onClose} wide>
      <form className="space-y-4" onSubmit={save}>
        {error && <Alert>{error}</Alert>}
        {expense && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={STATUS[expense.status]?.[1]}>{STATUS[expense.status]?.[0]}</Badge>
            <span className="text-slate-500">
              By {nameOf(people, expense.submitted_by) || "–"}
              {expense.reviewed_by && ` · ${expense.status === "approved" ? "approved" : "reviewed"} by ${nameOf(people, expense.reviewed_by)}`}
              {expense.reviewed_at && ` on ${date(expense.reviewed_at)}`}
            </span>
          </div>
        )}
        {expense?.review_note && !isAdmin && <Alert tone={expense.status === "rejected" ? "warning" : "info"}>Note from the admin: {expense.review_note}</Alert>}
        <fieldset disabled={!editable} className="grid gap-3 sm:grid-cols-2">
          <Field label="Date">
            <Input type="date" required value={v.expense_date} max={todayIst()} onChange={set("expense_date")} />
          </Field>
          <Field label="Category">
            <Input list="expense-categories" required value={v.category} maxLength={60} onChange={set("category")} placeholder="Pick or type" />
            <datalist id="expense-categories">
              {categories.map((c) => <option key={c} value={c} />)}
            </datalist>
          </Field>
          <Field label="Amount paid (₹)" hint="The full amount, GST included.">
            <Input type="number" min="0.01" step="0.01" required value={v.amount} onChange={set("amount")} />
          </Field>
          <Field label="GST in it (₹)" hint="Optional. From the bill, for your accountant.">
            <Input type="number" min="0" step="0.01" value={v.tax_amount} onChange={set("tax_amount")} />
          </Field>
          <Field label="Paid by">
            <Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as PaymentMode })}>
              {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </Field>
          <Field label="Reference" hint="Optional, e.g. UPI ref or cheque no.">
            <Input value={v.reference_no} maxLength={100} onChange={set("reference_no")} />
          </Field>
          <Field label="Vendor / paid to">
            <Input value={v.vendor} maxLength={120} onChange={set("vendor")} />
          </Field>
          <Field label="Vendor GSTIN" hint="Optional">
            <Input value={v.vendor_gstin} maxLength={15} onChange={set("vendor_gstin")} />
          </Field>
          {openBranches.length > 0 && (
            <Field label="Branch">
              <Select value={v.branch_id} onChange={set("branch_id")}>
                <option value="">No branch</option>
                {openBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
          )}
          <div className="sm:col-span-2">
            <Field label="Note">
              <Textarea rows={2} maxLength={1000} value={v.description} onChange={set("description")} />
            </Field>
          </div>
        </fieldset>

        {expense ? (
          <Attachments
            workspaceId={workspace.id}
            entityType="expense"
            entityId={expense.id}
            title="Bill photo or PDF"
            ignoreSwitch
            maxMb={10}
            canUpload={editable}
            canDelete={(file) => editable && (file.uploaded_by === me || isAdmin)}
          />
        ) : (
          <p className="text-xs text-slate-500">Save first, then add the bill photo or PDF.</p>
        )}

        {isAdmin && canWrite && expense && (
          <div className="space-y-2 rounded-md bg-slate-50 p-3 ring-1 ring-slate-200">
            <Field label="Note to the person (optional; needed to reject)">
              <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
              {expense.status !== "rejected" && <Button type="button" variant="secondary" disabled={busy} onClick={() => decide("rejected")}>Reject</Button>}
              {expense.status !== "approved" && <Button type="button" disabled={busy} onClick={() => decide("approved")}>Approve</Button>}
              {expense.status !== "pending" && <Button type="button" variant="secondary" disabled={busy} onClick={() => decide("pending")}>Back to waiting</Button>}
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
          {expense && editable &&
            (confirmDelete ? (
              <Button type="button" variant="danger" disabled={busy} onClick={remove}>Yes, delete it</Button>
            ) : (
              <Button type="button" variant="danger" onClick={() => setConfirmDelete(true)}>Delete</Button>
            ))}
          <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
          {editable && <Button disabled={busy}>{busy ? "Saving…" : expense ? "Save changes" : isAdmin ? "Save" : "Send for approval"}</Button>}
        </div>
      </form>
    </Modal>
  );
}

function RecurringList({ categories }: { categories: string[] }) {
  const { workspace, canWrite } = useWorkspace();
  const { branches } = useBranches(workspace.id);
  const [rows, setRows] = useState<Recurring[] | null>(null);
  const [editing, setEditing] = useState<Recurring | "new" | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from("recurring_expenses").select("*").eq("workspace_id", workspace.id).order("is_active", { ascending: false }).order("day_of_month");
    setRows(data ?? []);
  }, [workspace.id]);
  useEffect(() => {
    load();
  }, [load]);
  const monthly = (rows ?? []).filter((r) => r.is_active).reduce((t, r) => t + Number(r.amount), 0);

  return (
    <Card title="Recurring expenses" actions={canWrite && <Button onClick={() => setEditing("new")}>Add recurring</Button>}>
      <p className="mb-3 text-sm text-slate-500">
        Rent, salaries and other fixed costs are added as approved expenses on their day each month (early morning). Active ones add up to {inr(monthly)} a month.
      </p>
      {rows === null ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty>No recurring expenses yet.</Empty>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setEditing(r)} className="grid w-full grid-cols-[1fr_auto] gap-2 py-2 text-left hover:bg-slate-50 sm:px-2">
                <span>
                  <span className="font-medium">{r.category}</span>
                  {r.vendor && <span className="text-slate-500"> · {r.vendor}</span>}
                  <span className="block text-xs text-slate-500">
                    Day {r.day_of_month} of every month · {MODE_LABEL[r.method]}
                    {r.branch_id && ` · ${branches.find((b) => b.id === r.branch_id)?.name ?? ""}`}
                    {r.is_active ? ` · next ${date(r.next_date)}` : " · paused"}
                  </span>
                </span>
                <span className="tabular-nums">{inr(r.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <RecurringModal
          row={editing === "new" ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </Card>
  );
}

function nextDateFor(day: number) {
  const t = todayIst();
  const [y, m] = t.split("-").map(Number);
  const thisMonth = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (thisMonth >= t) return thisMonth;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function RecurringModal({ row, categories, onClose, onSaved }: { row: Recurring | null; categories: string[]; onClose: () => void; onSaved: () => void }) {
  const { workspace, canWrite } = useWorkspace();
  const { branches } = useBranches(workspace.id);
  const [v, setV] = useState({
    category: row?.category ?? "",
    vendor: row?.vendor ?? "",
    description: row?.description ?? "",
    amount: row ? String(row.amount) : "",
    tax_amount: row && Number(row.tax_amount) ? String(row.tax_amount) : "",
    method: (row?.method ?? "bank_transfer") as PaymentMode,
    day_of_month: String(row?.day_of_month ?? 1),
    branch_id: row?.branch_id ?? "",
    is_active: row?.is_active ?? true,
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    const amount = Number(v.amount);
    const tax = Number(v.tax_amount) || 0;
    const day = Number(v.day_of_month);
    if (!v.category.trim()) return setError("Pick or type a category.");
    if (!(amount > 0)) return setError("Enter the amount.");
    if (tax > amount) return setError("The GST part can't be more than the amount.");
    if (!(day >= 1 && day <= 28)) return setError("Pick a day from 1 to 28.");
    setBusy(true);
    const base = {
      category: v.category.trim(), vendor: v.vendor.trim() || null, description: v.description.trim() || null, amount, tax_amount: tax,
      method: v.method, day_of_month: day, branch_id: v.branch_id || null, is_active: v.is_active,
    };
    const dayChanged = !row || row.day_of_month !== day || (!row.is_active && v.is_active);
    const res = row
      ? await supabase.from("recurring_expenses").update({ ...base, ...(dayChanged ? { next_date: nextDateFor(day) } : {}) }).eq("id", row.id)
      : await supabase.from("recurring_expenses").insert({ ...base, workspace_id: workspace.id, next_date: nextDateFor(day) });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    onSaved();
  }

  return (
    <Modal title={row ? `Recurring: ${row.category}` : "Add recurring expense"} onClose={onClose}>
      <form className="space-y-3" onSubmit={save}>
        {error && <Alert>{error}</Alert>}
        <fieldset disabled={!canWrite} className="grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <Input list="expense-categories-r" required value={v.category} maxLength={60} onChange={set("category")} />
            <datalist id="expense-categories-r">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Paid to">
            <Input value={v.vendor} maxLength={120} onChange={set("vendor")} />
          </Field>
          <Field label="Amount (₹)">
            <Input type="number" min="0.01" step="0.01" required value={v.amount} onChange={set("amount")} />
          </Field>
          <Field label="GST in it (₹)">
            <Input type="number" min="0" step="0.01" value={v.tax_amount} onChange={set("tax_amount")} />
          </Field>
          <Field label="Day of the month" hint="1 to 28">
            <Input type="number" min={1} max={28} required value={v.day_of_month} onChange={set("day_of_month")} />
          </Field>
          <Field label="Paid by">
            <Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as PaymentMode })}>
              {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </Field>
          {branches.length > 0 && (
            <Field label="Branch">
              <Select value={v.branch_id} onChange={set("branch_id")}>
                <option value="">No branch</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
          )}
          <div className="sm:col-span-2">
            <Field label="Note">
              <Input value={v.description} maxLength={1000} onChange={set("description")} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={v.is_active} onChange={(e) => setV({ ...v, is_active: e.target.checked })} /> Active (untick to pause)
          </label>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
          {canWrite && <Button disabled={busy}>{busy ? "Saving…" : "Save"}</Button>}
        </div>
      </form>
    </Modal>
  );
}

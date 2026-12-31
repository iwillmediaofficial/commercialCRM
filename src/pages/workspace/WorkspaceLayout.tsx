import { useEffect, useState } from "react";
import { applyStageLabels } from "./leads/leadShared";
import { Link, Navigate, Outlet, useLocation, useNavigate, useParams } from "react-router";
import { supabase, type Tables } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { STATUS_LABEL, type WorkspaceStatus } from "../../lib/status";
import { WorkspaceContext, type WorkspaceCtx } from "../../lib/workspace";
import { Alert, Spinner } from "../../components/ui";
import { TimerBar } from "../../components/TimerBar";
import { InstallBanner } from "../../components/InstallApp";
import { NotificationBell } from "../../components/NotificationBell";
import { StoredImage } from "../../components/Files";
import { Icon } from "../../components/icons";
import { AppShell, UserMenu, type NavGroup } from "../../components/AppShell";
import { WorkspaceSearch } from "../../components/Search";
import { date, daysLeft } from "../../lib/format";
import { ContactLogProvider } from "./leads/ContactPrompt";

function endOfToday() {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

export default function WorkspaceLayout() {
  const { slug } = useParams();
  const { memberships, isPlatformAdmin, session } = useAuth();
  const me = session?.user.id ?? "";
  const [ctx, setCtx] = useState<WorkspaceCtx | null>(null);
  const [missing, setMissing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [supportError, setSupportError] = useState("");
  const navigate = useNavigate();
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [counts, setCounts] = useState({ newLeads: 0, dueWork: 0, dueFollowUps: 0, waUnread: 0 });
  const { pathname } = useLocation();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: ws } = await supabase.from("workspaces").select("*, plan:plans(*)").eq("slug", slug ?? "").maybeSingle();
      if (cancelled) return;
      if (!ws) return setMissing(true);
      const memberRole = memberships.find((m) => m.workspace_id === ws.id)?.role ?? null;
      const [{ data: status }, { data: settings }, { data: open }] = await Promise.all([
        supabase.rpc("workspace_status", { ws: ws.id }),
        supabase.from("workspace_settings").select("logo_path, stage_labels").eq("workspace_id", ws.id).maybeSingle(),
        // The Super Admin acting as this company's owner.
        !memberRole && isPlatformAdmin
          ? supabase.from("support_sessions").select("expires_at").eq("workspace_id", ws.id)
              .is("ended_at", null).gt("expires_at", new Date().toISOString())
              .order("started_at", { ascending: false }).limit(1).maybeSingle()
          : { data: null },
      ]);
      if (cancelled) return;
      setLogoPath(settings?.logo_path ?? null);
      applyStageLabels(settings?.stage_labels);
      const { plan, ...workspace } = ws as Tables<"workspaces"> & { plan: Tables<"plans"> | null };
      const support = open ? { until: open.expires_at } : null;
      const role = memberRole ?? (support ? "owner" : null);
      const s = (status ?? "expired") as WorkspaceStatus;
      const isAdmin = role === "owner" || role === "admin";
      setCtx({
        workspace,
        plan,
        role,
        status: s,
        support,
        isAdmin,
        canWrite: role !== null && ["trial", "active", "grace"].includes(s),
        hasModule: (m) => Boolean(plan?.modules.includes(m)),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, memberships, isPlatformAdmin, reloadKey]);

  // Full access ends by itself after a few hours; drop back to read-only then.
  const supportUntil = ctx?.support?.until;
  useEffect(() => {
    if (!supportUntil) return;
    const ms = new Date(supportUntil).getTime() - Date.now();
    const t = window.setTimeout(() => setReloadKey((k) => k + 1), Math.max(ms, 0) + 1000);
    return () => window.clearTimeout(t);
  }, [supportUntil]);

  async function startSupport() {
    if (!ctx) return;
    const { error } = await supabase.rpc("admin_start_support", { p_workspace_id: ctx.workspace.id });
    if (error) return setSupportError(error.message);
    setSupportError("");
    setReloadKey((k) => k + 1);
  }

  async function endSupport() {
    await supabase.rpc("admin_end_support");
    navigate("/admin");
  }

  // Settings saves a new logo right away; pick it up without a reload.
  const workspaceId = ctx?.workspace.id;
  useEffect(() => {
    if (!workspaceId) return;
    const reload = async () => {
      const { data } = await supabase.from("workspace_settings").select("logo_path").eq("workspace_id", workspaceId).maybeSingle();
      setLogoPath(data?.logo_path ?? null);
    };
    window.addEventListener("workspace-logo-changed", reload);
    return () => window.removeEventListener("workspace-logo-changed", reload);
  }, [workspaceId]);

  // Sidebar badges: leads still in "New", and open tasks due today or earlier.
  // Refreshed whenever you move between pages.
  const hasLeads = ctx?.hasModule("leads");
  const hasWork = ctx?.hasModule("work");
  const hasWhatsApp = !!(hasLeads && ctx?.workspace.whatsapp_enabled);
  useEffect(() => {
    if (!workspaceId) return;
    const today = new Date().toLocaleDateString("en-CA");
    Promise.all([
      hasLeads
        ? supabase.from("leads").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("stage", "new")
        : null,
      hasWork
        ? supabase.from("work_items").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId)
            .neq("status", "completed").lte("due_date", today)
        : null,
      // Your own follow-ups due by the end of today.
      hasLeads && me
        ? supabase.from("leads").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId)
            .eq("assigned_to", me).not("stage", "in", "(won,lost)").lte("follow_up_at", endOfToday())
        : null,
      // WhatsApp chats with unread messages that this person can see.
      hasWhatsApp
        ? supabase.from("wa_chats").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).gt("unread_count", 0)
        : null,
    ]).then(([l, w, f, wa]) =>
      setCounts({ newLeads: l?.count ?? 0, dueWork: w?.count ?? 0, dueFollowUps: f?.count ?? 0, waUnread: wa?.count ?? 0 }),
    );
  }, [workspaceId, hasLeads, hasWork, hasWhatsApp, pathname, me]);

  // Staff with the "Can see ad report" switch get the Ad spend vs leads report.
  const [adReportForStaff, setAdReportForStaff] = useState(false);
  const isAdminNow = ctx?.isAdmin;
  useEffect(() => {
    if (!workspaceId || !hasLeads || isAdminNow) return setAdReportForStaff(false);
    supabase.rpc("can_view_ad_reports", { ws: workspaceId }).then(({ data }) => setAdReportForStaff(data === true));
  }, [workspaceId, hasLeads, isAdminNow]);

  if (missing) return <Navigate to="/" replace />;
  if (!ctx) return <Spinner />;

  const support = isPlatformAdmin && (!ctx.role || !!ctx.support);
  const admin = ctx.isAdmin || support;
  const groups: NavGroup[] = [
    {
      items: [
        { to: "", label: "Dashboard", icon: "dashboard", end: true },
        { to: "board", label: "Team board", icon: "note" },
      ],
    },
    {
      label: "Sales",
      items: [
        ctx.hasModule("leads") && { to: "leads", label: "Leads", icon: "leads", badge: counts.newLeads },
        hasWhatsApp && { to: "whatsapp", label: "WhatsApp", icon: "chat", badge: counts.waUnread },
        ctx.hasModule("leads") && { to: "follow-ups", label: "Follow-ups", icon: "phone", badge: counts.dueFollowUps },
        ctx.hasModule("leads") && admin && { to: "lead-forms", label: "Lead forms", icon: "forms" },
        ctx.hasModule("leads") && admin && { to: "lead-links", label: "Lead links", icon: "link" },
        ctx.hasModule("leads") && admin && { to: "lead-assignment", label: "Lead assignment", icon: "swap" },
        ctx.hasModule("leads") && admin && { to: "response-times", label: "Response times", icon: "time" },
        ctx.hasModule("leads") && admin && { to: "ad-campaigns", label: "Ad campaigns", icon: "megaphone" },
        ctx.hasModule("leads") && (admin || adReportForStaff) && { to: "ad-report", label: "Ad spend vs leads", icon: "chart" },
        { to: "clients", label: "Clients", icon: "clients" },
      ],
    },
    {
      label: "Delivery",
      items: [
        ctx.hasModule("work") && { to: "work", label: "Work board", icon: "work", badge: counts.dueWork },
        ctx.hasModule("work") && { to: "time", label: "Time", icon: "time" },
      ],
    },
    {
      label: "Money",
      items: [
        ctx.hasModule("invoicing") && { to: "estimates", label: "Estimates", icon: "estimate" },
        ctx.hasModule("invoicing") && admin && { to: "invoices", label: "Invoices", icon: "invoice" },
        ctx.hasModule("invoicing") && admin && { to: "payments", label: "Payments", icon: "rupee" },
        ctx.hasModule("invoicing") && { to: "expenses", label: "Expenses", icon: "wallet" },
        ctx.hasModule("invoicing") && { to: "products", label: "Products & services", icon: "box" },
        ctx.hasModule("invoicing") && admin && { to: "recurring", label: "Recurring billing", icon: "recurring" },
        ctx.hasModule("invoicing") && admin && { to: "calendar", label: "Billing calendar", icon: "calendar" },
        ctx.hasModule("ad_funds") && admin && { to: "ad-funds", label: "Ad funds", icon: "megaphone" },
        admin && { to: "reports", label: "Reports", icon: "dashboard" },
      ],
    },
    {
      label: "Company",
      items: [
        { to: "team", label: "Team", icon: "team" },
        { to: "assets", label: "Assets & documents", icon: "folder" },
        admin && { to: "settings", label: "Settings", icon: "settings" },
        ctx.isAdmin && { to: "billing", label: "Subscription", icon: "card" },
      ],
    },
  ]
    .map((g) => ({ ...g, items: g.items.filter(Boolean) }))
    .filter((g) => g.items.length > 0) as NavGroup[];

  const multi = memberships.length > 1;
  const brand = (
    <Link to={multi ? "/" : ""} className="flex items-center gap-3 rounded-xl p-1.5 transition hover:bg-white/5" title={multi ? "Switch company" : undefined}>
      {logoPath ? (
        <StoredImage storageKey={logoPath} className="h-10 w-10 shrink-0 rounded-xl bg-white object-cover" />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-500 text-lg font-bold text-white">
          {ctx.workspace.name.trim()[0]?.toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-white">{ctx.workspace.name}</span>
        <span className="block text-xs text-slate-400">{ctx.support ? "Super Admin as owner" : ctx.role ? "Workspace" : "Viewing as Super Admin"}</span>
      </span>
      {multi && <Icon name="chevrons" className="h-4 w-4 shrink-0 text-slate-500" />}
    </Link>
  );

  const left = daysLeft(ctx.workspace.valid_until);
  const planCard = (
    <Link
      to={ctx.isAdmin ? "billing" : ""}
      className="block rounded-xl bg-white/[0.04] p-3.5 ring-1 ring-white/10 transition hover:bg-white/[0.07]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-semibold text-white">{ctx.plan?.name ?? "No plan"}</span>
        <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${PLAN_TONE[ctx.status]}`}>{STATUS_LABEL[ctx.status].replace(" (read-only)", "")}</span>
      </div>
      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-brand-gradient" style={{ width: `${Math.max(4, Math.min(100, (left / 30) * 100))}%` }} />
      </div>
      <div className="mt-2 flex justify-between gap-2 text-[11px] text-slate-400">
        <span>{left >= 0 ? "Renews" : "Ended"} {date(ctx.workspace.valid_until)}</span>
        <span>{left >= 0 ? `${left} day${left === 1 ? "" : "s"} left` : "Renew now"}</span>
      </div>
    </Link>
  );

  return (
    <WorkspaceContext.Provider value={ctx}>
      <ContactLogProvider>
      <AppShell
        brand={brand}
        groups={groups}
        sidebarFooter={planCard}
        search={<WorkspaceSearch />}
        right={
          <>
            {ctx.hasModule("work") && ctx.role && !ctx.support && <TimerBar />}
            <NotificationBell workspace={ctx.workspace} />
            <UserMenu roleLabel={ctx.support ? "Super Admin (as owner)" : ctx.role ?? "Super Admin"} />
          </>
        }
      >
        {subscriptionBanner()}
        <InstallBanner />
        <Outlet />
      </AppShell>
      </ContactLogProvider>
    </WorkspaceContext.Provider>
  );

  function subscriptionBanner() {
    if (!ctx) return null;
    const until = new Date(ctx.workspace.valid_until).toLocaleDateString();
    if (ctx.support)
      return (
        <div className="mb-4 rounded-xl bg-amber-100 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-300">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Acting as owner of {ctx.workspace.name}.</strong> You can change anything the owner can. Every change is logged
              in the Super Admin audit log. Full access ends at {new Date(ctx.support.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
              {!["trial", "active", "grace"].includes(ctx.status) && " This company's subscription has ended, so it is read-only for the owner too."}
            </span>
            <button className="rounded-lg bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-800" onClick={endSupport}>
              Exit company
            </button>
          </div>
        </div>
      );
    if (ctx.role === null)
      return (
        <Alert tone="info">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>You are viewing {ctx.workspace.name} as Super Admin. Nothing can be changed in this view.</span>
            <span className="flex flex-wrap items-center gap-3">
              {isPlatformAdmin && (
                <button className="font-semibold text-brand-700 underline" onClick={startSupport}>Switch to full access</button>
              )}
              <Link className="font-medium underline" to="/admin">Exit to Super Admin</Link>
            </span>
          </div>
          {supportError && <div className="mt-1 text-red-700">{supportError}</div>}
        </Alert>
      );
    if (ctx.status === "grace") return <Alert tone="warning">The subscription ended on {until}. Renew soon to keep editing.</Alert>;
    if (ctx.status === "expired") return <Alert>The subscription ended on {until}. Everything is read-only until it is renewed.</Alert>;
    if (ctx.status === "suspended") return <Alert>This company is suspended. Contact support.</Alert>;
    if (ctx.status === "trial") return <Alert tone="info">Trial until {until}.</Alert>;
    return null;
  }
}

const PLAN_TONE: Record<WorkspaceStatus, string> = {
  trial: "bg-sky-400/15 text-sky-300",
  active: "bg-emerald-400/15 text-emerald-300",
  grace: "bg-amber-400/15 text-amber-300",
  expired: "bg-red-400/15 text-red-300",
  suspended: "bg-slate-400/15 text-slate-300",
};

import { lazy, Suspense, type ReactNode } from "react";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { AuthProvider, useAuth } from "./lib/auth";
import { Spinner } from "./components/ui";
import Login from "./pages/auth/Login";
import Signup from "./pages/auth/Signup";
import Reset from "./pages/auth/Reset";
import Home from "./pages/Home";
import RouteError from "./components/RouteError";

// Pages load on demand so the first visit downloads only what it shows.
const AdminLayout = lazy(() => import("./pages/admin/AdminLayout"));
const Companies = lazy(() => import("./pages/admin/Companies"));
const Renewals = lazy(() => import("./pages/admin/Renewals"));
const Plans = lazy(() => import("./pages/admin/Plans"));
const Payments = lazy(() => import("./pages/admin/Payments"));
const AuditLog = lazy(() => import("./pages/admin/AuditLog"));
const AdminSettings = lazy(() => import("./pages/admin/Settings"));
const WorkspaceLayout = lazy(() => import("./pages/workspace/WorkspaceLayout"));
const Dashboard = lazy(() => import("./pages/workspace/Dashboard"));
const Team = lazy(() => import("./pages/workspace/Team"));
const Billing = lazy(() => import("./pages/workspace/Billing"));
const Leads = lazy(() => import("./pages/workspace/leads/Leads"));
const LeadForms = lazy(() => import("./pages/workspace/leads/LeadForms"));
const FollowUps = lazy(() => import("./pages/workspace/leads/FollowUps"));
const LeadAssignment = lazy(() => import("./pages/workspace/leads/LeadAssignment"));
const LeadImport = lazy(() => import("./pages/workspace/leads/LeadImport"));
const LeadLinks = lazy(() => import("./pages/workspace/leads/LeadLinks"));
const ResponseTimes = lazy(() => import("./pages/workspace/leads/ResponseTimes"));
const WhatsAppInbox = lazy(() => import("./pages/workspace/whatsapp/Inbox"));
const WhatsAppAssistant = lazy(() => import("./pages/workspace/whatsapp/AssistantSettings"));
const Clients = lazy(() => import("./pages/workspace/clients/Clients"));
const Work = lazy(() => import("./pages/workspace/work/Work"));
const Timesheets = lazy(() => import("./pages/workspace/time/Timesheets"));
const Invoices = lazy(() => import("./pages/workspace/invoices/Invoices"));
const Recurring = lazy(() => import("./pages/workspace/invoices/Recurring"));
const Quotes = lazy(() => import("./pages/workspace/quotes/Quotes"));
const Reports = lazy(() => import("./pages/workspace/reports/Reports"));
const CustomerPayments = lazy(() => import("./pages/workspace/payments/Payments"));
const Expenses = lazy(() => import("./pages/workspace/expenses/Expenses"));
const Products = lazy(() => import("./pages/workspace/products/Products"));
const BillingCalendar = lazy(() => import("./pages/workspace/invoices/Calendar"));
const AdFunds = lazy(() => import("./pages/workspace/adfunds/AdFunds"));
const AdCampaigns = lazy(() => import("./pages/workspace/ads/AdCampaigns"));
const AdReport = lazy(() => import("./pages/workspace/ads/AdReport"));
const Assets = lazy(() => import("./pages/workspace/assets/Assets"));
const TeamBoard = lazy(() => import("./pages/workspace/board/TeamBoard"));
const WorkspaceSettings = lazy(() => import("./pages/workspace/settings/Settings"));
const PublicForm = lazy(() => import("./pages/PublicForm"));
const PublicQuote = lazy(() => import("./pages/PublicQuote"));
const Landing = lazy(() => import("./pages/public/Landing"));
const Terms = lazy(() => import("./pages/public/Terms"));
const Privacy = lazy(() => import("./pages/public/Privacy"));
const SubscriptionInvoice = lazy(() => import("./pages/SubscriptionInvoice"));
const Errors = lazy(() => import("./pages/admin/Errors"));

// Signed-in people go to their company; visitors see the landing page.
function Root() {
  const { loading, session } = useAuth();
  if (loading) return <Spinner />;
  return session ? <Home /> : <Landing />;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { loading, session } = useAuth();
  if (loading) return <Spinner />;
  if (!session) return <Navigate to="/login" replace />;
  return children;
}

const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      { path: "/login", element: <Login /> },
      { path: "/signup", element: <Signup /> },
      { path: "/reset", element: <Reset /> },
      { path: "/f/:slug", element: <PublicForm /> },
      { path: "/q/:token", element: <PublicQuote /> },
      { path: "/form/:slug", element: <PublicForm /> },
      { path: "/terms", element: <Terms /> },
      { path: "/privacy", element: <Privacy /> },
      { path: "/", element: <Root /> },
      { path: "/invoice/subscription/:id", element: <RequireAuth><SubscriptionInvoice /></RequireAuth> },
      {
        path: "/admin",
        element: <RequireAuth><AdminLayout /></RequireAuth>,
        children: [
          { index: true, element: <Companies /> },
          { path: "renewals", element: <Renewals /> },
          { path: "payments", element: <Payments /> },
          { path: "plans", element: <Plans /> },
          { path: "audit", element: <AuditLog /> },
          { path: "settings", element: <AdminSettings /> },
          { path: "errors", element: <Errors /> },
        ],
      },
      {
        path: "/w/:slug",
        element: <RequireAuth><WorkspaceLayout /></RequireAuth>,
        children: [
          { index: true, element: <Dashboard /> },
          { path: "leads", element: <Leads /> },
          { path: "follow-ups", element: <FollowUps /> },
          { path: "lead-assignment", element: <LeadAssignment /> },
          { path: "lead-import", element: <LeadImport /> },
          { path: "lead-links", element: <LeadLinks /> },
          { path: "response-times", element: <ResponseTimes /> },
          { path: "lead-forms", element: <LeadForms /> },
          { path: "whatsapp", element: <WhatsAppInbox /> },
          { path: "whatsapp/assistant", element: <WhatsAppAssistant /> },
          { path: "clients", element: <Clients /> },
          { path: "work", element: <Work /> },
          { path: "time", element: <Timesheets /> },
          { path: "invoices", element: <Invoices /> },
          { path: "products", element: <Products /> },
          { path: "estimates", element: <Quotes /> },
          { path: "payments", element: <CustomerPayments /> },
          { path: "expenses", element: <Expenses /> },
          { path: "reports", element: <Reports /> },
          { path: "recurring", element: <Recurring /> },
          { path: "calendar", element: <BillingCalendar /> },
          { path: "ad-funds", element: <AdFunds /> },
          { path: "ad-campaigns", element: <AdCampaigns /> },
          { path: "ad-report", element: <AdReport /> },
          { path: "assets", element: <Assets /> },
          { path: "board", element: <TeamBoard /> },
          { path: "settings", element: <WorkspaceSettings /> },
          { path: "team", element: <Team /> },
          { path: "billing", element: <Billing /> },
        ],
      },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

export default function App() {
  return (
    <AuthProvider>
      <Suspense fallback={<Spinner />}>
        <RouterProvider router={router} />
      </Suspense>
    </AuthProvider>
  );
}

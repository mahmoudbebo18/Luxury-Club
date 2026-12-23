import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { FEATURES } from './lib/features';
import { LangProvider, useT } from './i18n';
import { AuthProvider, RequireAdmin, RequireAuth, RequireMember } from './auth/AuthProvider';
import { ToastProvider } from './components/Toast';
import { ConfirmProvider } from './components/Modal';
import { EmptyState } from './components/States';
import { PageLoader } from './components/PageLoader';
import { AppLayout } from './layout/AppLayout';
import { AuthLayout } from './pages/auth/AuthShell';
import { AdminLayout } from './pages/admin/AdminLayout';
import { ScrollToTop } from './layout/ScrollToTop';
import { WhatsAppChat } from './components/WhatsAppChat';

const Login = lazy(() => import('./pages/auth/Login'));
const Register = lazy(() => import('./pages/auth/Register'));
const Forgot = lazy(() => import('./pages/auth/Forgot'));
const Reset = lazy(() => import('./pages/auth/Reset'));
const Dashboard = lazy(() => import('./pages/account/Dashboard'));
const Billing = lazy(() => import('./pages/account/Billing'));
const PaymentResult = lazy(() => import('./pages/account/PaymentResult'));
const Profile = lazy(() => import('./pages/account/Profile'));
const MemberActivities = lazy(() => import('./pages/account/Activities'));
const MemberServices = lazy(() => import('./pages/account/Services'));
const Ambassador = lazy(() => import('./pages/account/Ambassador'));
const Checkin = lazy(() => import('./pages/account/Checkin'));
const ManualEntry = lazy(() => import('./pages/scan/ManualEntry'));
const MemberCheck = lazy(() => import('./pages/scan/MemberCheck'));
const Overview = lazy(() => import('./pages/admin/Overview'));
const Members = lazy(() => import('./pages/admin/Members'));
const MemberDetail = lazy(() => import('./pages/admin/MemberDetail'));
const Partners = lazy(() => import('./pages/admin/Partners'));
const Coupons = lazy(() => import('./pages/admin/Coupons'));
const Redemptions = lazy(() => import('./pages/admin/Redemptions'));
const AdminActivities = lazy(() => import('./pages/admin/Activities'));
const ActivityDetail = lazy(() => import('./pages/admin/ActivityDetail'));
const Ambassadors = lazy(() => import('./pages/admin/Ambassadors'));
const AdminServices = lazy(() => import('./pages/admin/Services'));
const Emails = lazy(() => import('./pages/admin/Emails'));
const Payments = lazy(() => import('./pages/admin/Payments'));
const Settings = lazy(() => import('./pages/admin/Settings'));

function NotFound() {
  const { t, lang } = useT();
  return (
    <div className="container page">
      <EmptyState
        icon="search"
        title={t('common.notFound')}
        action={<a className="btn btn-primary btn-sm" href={lang === 'en' ? '/index-en' : '/'}>{t('common.home')}</a>}
      >
        {t('common.notFoundLead')}
      </EmptyState>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <LangProvider>
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>
              <Suspense fallback={<PageLoader />}>
                <Routes>
                  <Route element={<AuthLayout />}>
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />
                    <Route path="/forgot" element={<Forgot />} />
                    <Route path="/reset" element={<Reset />} />
                  </Route>
                  <Route element={<AppLayout />}>
                    <Route path="/account" element={<RequireMember><Dashboard /></RequireMember>} />
                    <Route path="/account/billing" element={<RequireMember><Billing /></RequireMember>} />
                    <Route path="/payment/result" element={<PaymentResult />} />
                    <Route path="/account/profile" element={<RequireAuth><Profile /></RequireAuth>} />
                    <Route path="/account/activities" element={FEATURES.activities ? <RequireMember><MemberActivities /></RequireMember> : <Navigate to="/account" replace />} />
                    <Route path="/account/services" element={FEATURES.services ? <RequireMember><MemberServices /></RequireMember> : <Navigate to="/account" replace />} />
                    <Route path="/account/ambassador" element={FEATURES.ambassador ? <RequireMember><Ambassador /></RequireMember> : <Navigate to="/account" replace />} />
                    <Route path="/account/checkin/:id" element={FEATURES.activities ? <RequireMember><Checkin /></RequireMember> : <Navigate to="/account" replace />} />
                    <Route path="/m" element={<ManualEntry />} />
                    <Route path="/m/:code" element={<MemberCheck />} />
                    <Route path="/app" element={<Navigate to="/account" replace />} />
                    <Route path="/app.html" element={<Navigate to="/account" replace />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>
                  <Route path="/admin" element={<RequireAdmin><AdminLayout /></RequireAdmin>}>
                    <Route index element={<Overview />} />
                    <Route path="members" element={<Members />} />
                    <Route path="payments" element={<Payments />} />
                    <Route path="members/:id" element={<MemberDetail />} />
                    <Route path="partners" element={<Partners />} />
                    <Route path="coupons" element={<Coupons />} />
                    <Route path="redemptions" element={<Redemptions />} />
                    <Route path="activities" element={<AdminActivities />} />
                    <Route path="activities/:id" element={<ActivityDetail />} />
                    <Route path="services" element={<AdminServices />} />
                    <Route path="ambassadors" element={<Ambassadors />} />
                    <Route path="emails" element={<Emails />} />
                    <Route path="settings" element={<Settings />} />
                  </Route>
                </Routes>
              </Suspense>
              <WhatsAppChat />
            </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </LangProvider>
    </BrowserRouter>
  );
}

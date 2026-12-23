import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProtectedRoute } from './components/ProtectedRoute';
import { TestEnvironmentBanner } from './components/TestEnvironmentBanner';
import { AuthProvider } from './contexts/AuthContext';
import { SiteSettingsProvider } from './contexts/SiteSettingsContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { AdminPanel } from './pages/AdminPanel';
import { CompleteProfilePage } from './pages/CompleteProfilePage';
import { InviteAcceptPage } from './pages/InviteAcceptPage';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { PolicyPage } from './pages/PolicyPage';
import { SignupPage } from './pages/SignupPage';
import { StatusPage } from './pages/StatusPage';
import { TenantPanel } from './pages/TenantPanel';
import { WidgetCallPage } from './pages/WidgetCallPage';
import { applyPageSeo } from './lib/seoUtils';

function PrivateRouteSeoGuard() {
  const { pathname } = useLocation();
  useEffect(() => {
    const isPrivate =
      pathname === '/login' ||
      pathname === '/signup' ||
      pathname === '/complete-profile' ||
      pathname === '/widget' ||
      pathname.startsWith('/invite') ||
      pathname.startsWith('/app') ||
      pathname.startsWith('/admin');
    if (isPrivate) {
      applyPageSeo({
        title: 'Xona — অ্যাকাউন্ট পোর্টাল',
        description: 'Xona (জোনা) AI কল সেন্টার অ্যাকাউন্ট ও কন্ট্রোল প্যানেল।',
        canonicalPath: pathname,
        noIndex: true,
      });
    }
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <SiteSettingsProvider>
          <AuthProvider>
            <BrowserRouter>
              <PrivateRouteSeoGuard />
              <TestEnvironmentBanner />
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/pricing" element={<LandingPage initialSection="pricing" />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />
                <Route path="/complete-profile" element={<CompleteProfilePage />} />
                <Route path="/status" element={<StatusPage />} />
                <Route path="/privacy" element={<PolicyPage type="privacy" />} />
                <Route path="/terms" element={<PolicyPage type="terms" />} />
                <Route path="/refund" element={<PolicyPage type="refund" />} />
                <Route path="/invite/:token" element={<InviteAcceptPage />} />
                <Route path="/widget" element={<WidgetCallPage />} />

                <Route
                  path="/app/:tab?/:subtab?"
                  element={
                    <ProtectedRoute>
                      <TenantPanel />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/*"
                  element={
                    <ProtectedRoute>
                      <TenantPanel />
                    </ProtectedRoute>
                  }
                />

                <Route
                  path="/admin/:tab?/:subtab?"
                  element={
                    <ProtectedRoute requireSuperAdmin>
                      <AdminPanel />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin/*"
                  element={
                    <ProtectedRoute requireSuperAdmin>
                      <AdminPanel />
                    </ProtectedRoute>
                  }
                />

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
          </AuthProvider>
        </SiteSettingsProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

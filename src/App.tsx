import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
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

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <SiteSettingsProvider>
          <AuthProvider>
            <BrowserRouter>
              <TestEnvironmentBanner />
              <Routes>
                <Route path="/" element={<LandingPage />} />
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
                  path="/app"
                  element={
                    <ProtectedRoute>
                      <TenantPanel />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/:tab"
                  element={
                    <ProtectedRoute>
                      <TenantPanel />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/:tab/:subtab"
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
                  path="/admin"
                  element={
                    <ProtectedRoute requireSuperAdmin>
                      <AdminPanel />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin/:tab"
                  element={
                    <ProtectedRoute requireSuperAdmin>
                      <AdminPanel />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin/:tab/:subtab"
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

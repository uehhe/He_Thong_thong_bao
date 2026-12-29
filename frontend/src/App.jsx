import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/common/ProtectedRoute.jsx';
import { AdminLayout } from './components/layout/AdminLayout.jsx';
import { AuthProvider } from './contexts/AuthContext.jsx';
import { ToastProvider } from './contexts/ToastContext.jsx';
import { CampaignCreatePage } from './pages/CampaignCreatePage.jsx';
import { CampaignDetailPage } from './pages/CampaignDetailPage.jsx';
import { CampaignListPage } from './pages/CampaignListPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { RecipientImportPage } from './pages/RecipientImportPage.jsx';
import { RecipientsPage } from './pages/RecipientsPage.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />

            <Route element={<ProtectedRoute />}>
              <Route element={<AdminLayout />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/recipients" element={<RecipientsPage />} />
                <Route path="/recipients/import" element={<RecipientImportPage />} />
                <Route path="/campaigns" element={<CampaignListPage />} />
                <Route path="/campaigns/new" element={<CampaignCreatePage />} />
                <Route path="/campaigns/:id" element={<CampaignDetailPage />} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

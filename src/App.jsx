import React, { Suspense, lazy, useEffect } from 'react';
import { useAuth, AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { MobileLayout } from './components/layout/MobileLayout';
import { LoginScreen } from './components/auth/LoginScreen';

const loadAdminPanel = () =>
  import('./components/admin/AdminPanel').then(m => ({ default: m.AdminPanel }));
const loadStudentPanel = () =>
  import('./components/student/StudentPanel').then(m => ({ default: m.StudentPanel }));
const loadNapiWidget = () =>
  import('./components/napi/NapiWidget').then(m => ({ default: m.NapiWidget }));
const loadNapiChatModal = () =>
  import('./components/napi/NapiChatModal').then(m => ({ default: m.NapiChatModal }));
const loadAccessibilityModal = () =>
  import('./components/common/AccessibilityModal').then(m => ({ default: m.AccessibilityModal }));

const AdminPanel = lazy(loadAdminPanel);
const StudentPanel = lazy(loadStudentPanel);
const NapiWidget = lazy(loadNapiWidget);
const NapiChatModal = lazy(loadNapiChatModal);
const AccessibilityModal = lazy(loadAccessibilityModal);

// Precarga en segundo plano los paneles post-login mientras el usuario escribe sus credenciales
export const preloadAuthenticatedViews = () => {
  loadStudentPanel().catch(() => {});
  loadAdminPanel().catch(() => {});
  loadNapiWidget().catch(() => {});
};

const MainContent = () => {
  const { activeView } = useAuth();

  useEffect(() => {
    if (activeView === 'landing') {
      const timer = setTimeout(() => {
        preloadAuthenticatedViews();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [activeView]);

  return (
    <MobileLayout>
      {activeView === 'landing' && <LoginScreen />}
      <Suspense fallback={<div className="flex-1" />}>
        {activeView === 'admin'   && <AdminPanel />}
        {activeView === 'student' && <StudentPanel />}
        {activeView !== 'landing' && (
          <>
            <NapiWidget />
            <NapiChatModal />
          </>
        )}
        <AccessibilityModal />
      </Suspense>
    </MobileLayout>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <MainContent />
      </AuthProvider>
    </ThemeProvider>
  );
}

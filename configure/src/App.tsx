// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { lazy, Suspense } from 'react';
import { Header } from './components/layout/Header';
import { SettingsLayout } from './components/SettingsLayout';
import { AdminProvider } from './contexts/AdminContext';
import { SaveProvider } from './contexts/SaveContext';
import { Toaster } from "@/components/ui/sonner";
import { useConfig } from './contexts/ConfigContext';
import { SectionErrorBoundary } from './components/settings/SectionErrorBoundary';
import { isOwnPage } from './lib/ownPage';
import { joinSlug } from './lib/ownSignIn';

const LazyOwnPage = lazy(() => import('./components/dashboard/OwnPage'));
const LazyJoinPage = lazy(() => import('./components/join/JoinPage'));

function AppContent() {
  const { config } = useConfig();
  const isDashboardMode = !!(window as any).DASHBOARD_MODE;

  if (isDashboardMode) {
    return (
      <div className="dark min-h-screen w-full bg-background text-foreground">
        <SettingsLayout />
        <Toaster />
      </div>
    );
  }

  return (
    <SaveProvider>
      <div className="dark min-h-screen w-full bg-background text-foreground">
        <div className="w-full px-4 sm:px-6 lg:px-8">
          <Header />

          {config.apiKeys.customDescriptionBlurb && (
            <div
              className="mb-6 p-4 bg-black border rounded-lg"
              dangerouslySetInnerHTML={{ __html: config.apiKeys.customDescriptionBlurb }}
            />
          )}

          <SettingsLayout />
        </div>
        <Toaster />
      </div>
    </SaveProvider>
  );
}

function App() {
  const blank = <main className="min-h-screen w-full bg-[#0a0b0d]" />;
  const slug = joinSlug();
  if (slug) {
    return (
      <SectionErrorBoundary label="Your profile" fallback={blank}>
        <Suspense fallback={blank}>
          <LazyJoinPage slug={slug} />
        </Suspense>
      </SectionErrorBoundary>
    );
  }
  if (isOwnPage()) {
    return (
      <SectionErrorBoundary label="Your viewing page" fallback={blank}>
        <Suspense fallback={blank}>
          <LazyOwnPage />
        </Suspense>
      </SectionErrorBoundary>
    );
  }
  return (
    <AdminProvider>
      <AppContent />
    </AdminProvider>
  );
}

export default App;


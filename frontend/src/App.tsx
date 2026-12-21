import { Suspense, lazy } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute, PublicOnlyRoute } from './components/auth/ProtectedRoute';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/shared/ErrorBoundary';
import { LoadingSpinner } from './components/ui';
import { AuthProvider } from './context/AuthContext';
import { appQueryClient } from './lib/queryClient';

const LoginPage = lazy(() =>
  import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazy(() =>
  import('./pages/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const OverviewPage = lazy(() =>
  import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);
const WorkflowStudioPage = lazy(() => import('./pages/WorkflowStudioPage'));
const WorkflowRunDetailPage = lazy(() => import('./pages/WorkflowRunDetailPage'));
const AgentsPage = lazy(() => import('./pages/AgentsPage'));
const KnowledgeBasesPage = lazy(() => import('./pages/KnowledgeBasesPage'));
const KnowledgeBaseDetailPage = lazy(() => import('./pages/KnowledgeBaseDetailPage'));
const ExecutionsPage = lazy(() => import('./pages/ExecutionsPage'));
const WorkbenchPage = lazy(() => import('./pages/WorkbenchPage'));
const GuidePage = lazy(() => import('./pages/GuidePage'));

function RouteLoadingFallback({ label }: { label: string }) {
  return (
    <div className="flex min-h-[280px] items-center justify-center">
      <LoadingSpinner size="md" label={label} />
    </div>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={appQueryClient}>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route
                path="/login"
                element={
                  <PublicOnlyRoute>
                    <Suspense fallback={<RouteLoadingFallback label="Loading sign in…" />}>
                      <LoginPage />
                    </Suspense>
                  </PublicOnlyRoute>
                }
              />
              <Route
                path="/register"
                element={
                  <PublicOnlyRoute>
                    <Suspense fallback={<RouteLoadingFallback label="Loading registration…" />}>
                      <RegisterPage />
                    </Suspense>
                  </PublicOnlyRoute>
                }
              />
              <Route
                element={
                  <ProtectedRoute>
                    <AppShell />
                  </ProtectedRoute>
                }
              >
              <Route
                path="/"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading Workspace Overview…" />}>
                    <OverviewPage />
                  </Suspense>
                }
              />
              <Route
                path="/workflows"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading Workflow workspace…" />}>
                    <WorkflowStudioPage />
                  </Suspense>
                }
              />
              <Route
                path="/workflows/runs/:runId"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading Workflow Run Monitor…" />}>
                    <WorkflowRunDetailPage />
                  </Suspense>
                }
              />
              <Route
                path="/agents"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading Agents Studio…" />}>
                    <AgentsPage />
                  </Suspense>
                }
              />
              <Route
                path="/knowledge-bases"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading Knowledge Bases…" />}>
                    <KnowledgeBasesPage />
                  </Suspense>
                }
              />
              <Route
                path="/knowledge-bases/:knowledgeBaseId"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading Knowledge Base details…" />}>
                    <KnowledgeBaseDetailPage />
                  </Suspense>
                }
              />
              <Route
                path="/executions"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading Activity History…" />}>
                    <ExecutionsPage />
                  </Suspense>
                }
              />
              <Route
                path="/workbench"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading AI Workbench…" />}>
                    <WorkbenchPage />
                  </Suspense>
                }
              />
              <Route
                path="/guide"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading Help Center…" />}>
                    <GuidePage />
                  </Suspense>
                }
              />
              <Route
                path="*"
                element={
                  <Suspense fallback={<RouteLoadingFallback label="Loading…" />}>
                    <NotFoundPage />
                  </Suspense>
                }
              />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;

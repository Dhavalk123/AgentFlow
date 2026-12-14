import { Suspense, lazy } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/shared/ErrorBoundary';
import { LoadingSpinner } from './components/ui';
import { appQueryClient } from './lib/queryClient';
import { NotFoundPage } from './pages/NotFoundPage';
import { OverviewPage } from './pages/OverviewPage';

const WorkflowStudioPage = lazy(() => import('./pages/WorkflowStudioPage'));
const WorkflowRunDetailPage = lazy(() => import('./pages/WorkflowRunDetailPage'));
const AgentsPage = lazy(() => import('./pages/AgentsPage'));
const KnowledgeBasesPage = lazy(() => import('./pages/KnowledgeBasesPage'));
const KnowledgeBaseDetailPage = lazy(() => import('./pages/KnowledgeBaseDetailPage'));
const ExecutionsPage = lazy(() => import('./pages/ExecutionsPage'));
const WorkbenchPage = lazy(() => import('./pages/WorkbenchPage'));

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
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<OverviewPage />} />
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
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;

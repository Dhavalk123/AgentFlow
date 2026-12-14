import { Suspense, lazy } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/shared/ErrorBoundary';
import { LoadingSpinner } from './components/ui';
import { appQueryClient } from './lib/queryClient';
import { AgentsPage } from './pages/AgentsPage';
import { ExecutionsPage } from './pages/ExecutionsPage';
import { KnowledgeBaseDetailPage } from './pages/KnowledgeBaseDetailPage';
import { KnowledgeBasesPage } from './pages/KnowledgeBasesPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OverviewPage } from './pages/OverviewPage';
import { WorkbenchPage } from './pages/WorkbenchPage';

const WorkflowStudioPage = lazy(() => import('./pages/WorkflowStudioPage'));
const WorkflowRunDetailPage = lazy(() => import('./pages/WorkflowRunDetailPage'));

function WorkflowRouteFallback() {
  return (
    <div className="flex min-h-[280px] items-center justify-center">
      <LoadingSpinner size="md" label="Loading Workflow workspace…" />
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
                  <Suspense fallback={<WorkflowRouteFallback />}>
                    <WorkflowStudioPage />
                  </Suspense>
                }
              />
              <Route
                path="/workflows/runs/:runId"
                element={
                  <Suspense fallback={<WorkflowRouteFallback />}>
                    <WorkflowRunDetailPage />
                  </Suspense>
                }
              />
              <Route path="/agents" element={<AgentsPage />} />
              <Route path="/knowledge-bases" element={<KnowledgeBasesPage />} />
              <Route
                path="/knowledge-bases/:knowledgeBaseId"
                element={<KnowledgeBaseDetailPage />}
              />
              <Route path="/executions" element={<ExecutionsPage />} />
              <Route path="/workbench" element={<WorkbenchPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;

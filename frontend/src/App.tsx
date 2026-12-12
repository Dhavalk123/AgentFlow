import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/shared/ErrorBoundary';
import { appQueryClient } from './lib/queryClient';
import { AgentsPage } from './pages/AgentsPage';
import { ExecutionsPage } from './pages/ExecutionsPage';
import { KnowledgeBaseDetailPage } from './pages/KnowledgeBaseDetailPage';
import { KnowledgeBasesPage } from './pages/KnowledgeBasesPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OverviewPage } from './pages/OverviewPage';
import { WorkbenchPage } from './pages/WorkbenchPage';
import { WorkflowRunDetailPage } from './pages/WorkflowRunDetailPage';
import { WorkflowStudioPage } from './pages/WorkflowStudioPage';

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={appQueryClient}>
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/workflows" element={<WorkflowStudioPage />} />
              <Route path="/workflows/runs/:runId" element={<WorkflowRunDetailPage />} />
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

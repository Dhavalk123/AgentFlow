import { Database } from 'lucide-react';
import { PlaceholderModuleNotice } from '../components/shared/PlaceholderModuleNotice';
import { PageHeader } from '../components/ui';

export function KnowledgeBasesPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Bases"
        description="Manage persistent pgvector knowledge bases, PDF/TXT ingestion, semantic search, and grounded RAG Q&A."
      />

      <PlaceholderModuleNotice
        icon={Database}
        moduleTitle="Persistent Knowledge Bases & RAG Workspace"
        plannedPhase="Phase 13C"
        summary="Organize document collections, upload PDF/TXT files into Neon pgvector, test semantic retrieval, and inspect grounded answers."
        capabilities={[
          'Create, inspect, and delete persistent knowledge bases.',
          'Ingest single PDF or UTF-8 TXT documents (max 5 MB, 100 PDF pages, 200 chunks) with configurable chunkSize and overlap.',
          'Execute cosine similarity search across 3072-dim embeddings with topK and minScore filtering.',
          'Ask grounded questions with interactive [Source N] citation highlighting and insufficientContext detection.',
        ]}
        endpoints={[
          { method: 'GET', path: '/api/knowledge-bases', purpose: 'List knowledge bases with document and chunk counts.' },
          { method: 'POST', path: '/api/knowledge-bases', purpose: 'Create a new persistent knowledge base.' },
          { method: 'POST', path: '/api/knowledge-bases/{kbId}/documents', purpose: 'Upload, clean, chunk, and embed a PDF/TXT file.' },
          { method: 'POST', path: '/api/knowledge-bases/{kbId}/search', purpose: 'Run exact pgvector cosine similarity search.' },
          { method: 'POST', path: '/api/knowledge-bases/{kbId}/ask', purpose: 'Generate cited RAG answer grounded in stored chunks.' },
        ]}
      />
    </div>
  );
}

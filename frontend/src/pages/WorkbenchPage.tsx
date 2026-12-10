import { FlaskConical } from 'lucide-react';
import { PlaceholderModuleNotice } from '../components/shared/PlaceholderModuleNotice';
import { PageHeader } from '../components/ui';

export function WorkbenchPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Workbench"
        description="Developer sandbox for foundational LLM calls, prompt rendering, extraction, chunking, and stateless RAG."
      />

      <PlaceholderModuleNotice
        icon={FlaskConical}
        moduleTitle="Foundational AI Primitives Sandbox"
        plannedPhase="Phase 13F"
        summary="Test individual AI core modules directly against backend contracts prior to composing agents or workflows."
        capabilities={[
          'Prompt generation tester with systemInstruction support and registered prompt template preview.',
          'Summarization and typed JSON field extraction (string, number, boolean).',
          'Stateless document processing (PDF/TXT), character chunk inspection, embedding vectors, and stateless RAG Q&A.',
        ]}
        endpoints={[
          { method: 'POST', path: '/api/llm/generate', purpose: 'Direct Gemini text generation.' },
          { method: 'GET', path: '/api/prompts/templates', purpose: 'Inspect registered prompt templates.' },
          { method: 'POST', path: '/api/summarize', purpose: 'Summarize text with word-count metrics.' },
          { method: 'POST', path: '/api/extract', purpose: 'Typed structured JSON extraction.' },
          { method: 'POST', path: '/api/documents/process', purpose: 'Parse PDF/TXT and inspect generated chunks.' },
          { method: 'POST', path: '/api/rag/ask', purpose: 'Stateless RAG Q&A from supplied text or chunks.' },
        ]}
      />
    </div>
  );
}

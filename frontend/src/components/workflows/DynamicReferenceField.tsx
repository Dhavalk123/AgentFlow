import { useId, useMemo, useState } from 'react';
import { Braces, ChevronDown, ChevronRight, Link2 } from 'lucide-react';
import {
  getSuggestedOutputFields,
  type OutputFieldSuggestion,
} from '../../lib/workflowUtils';
import type { WorkflowNodeSchema } from '../../types/api';

export interface ReferenceOption {
  token: string;
  label: string;
  sourceLabel: string;
}

export function buildPredecessorReferenceOptions(
  predecessorNodes: WorkflowNodeSchema[],
  inputNode?: WorkflowNodeSchema,
): ReferenceOption[] {
  const options: ReferenceOption[] = [];

  if (inputNode) {
    const inputFields = getSuggestedOutputFields(inputNode);
    for (const item of inputFields) {
      options.push({
        token: `{{${item.path}}}`,
        label: item.label,
        sourceLabel: 'Workflow Input',
      });
    }
    if (inputFields.length === 0) {
      options.push({
        token: '{{input.text}}',
        label: 'Input field example (customize field name)',
        sourceLabel: 'Workflow Input',
      });
    }
  }

  for (const node of predecessorNodes) {
    if (node.type === 'input') continue;
    const suggestions: OutputFieldSuggestion[] = getSuggestedOutputFields(node);
    for (const s of suggestions) {
      options.push({
        token: `{{${s.path}}}`,
        label: s.label,
        sourceLabel: node.label || node.id,
      });
    }
  }

  return options;
}

export interface ReferencePickerButtonProps {
  predecessorNodes: WorkflowNodeSchema[];
  inputNode?: WorkflowNodeSchema;
  onInsert: (token: string, mode: 'replace' | 'append') => void;
  insertMode?: 'replace' | 'append';
  buttonLabel?: string;
}

export function ReferencePickerButton({
  predecessorNodes,
  inputNode,
  onInsert,
  insertMode = 'append',
  buttonLabel = 'Insert Info From Step',
}: ReferencePickerButtonProps) {
  const [open, setOpen] = useState(false);
  const [customPath, setCustomPath] = useState('');

  const options = useMemo(
    () => buildPredecessorReferenceOptions(predecessorNodes, inputNode),
    [predecessorNodes, inputNode],
  );

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md border border-[#C7D2FE] bg-[#EEF2FF] px-2.5 py-1 text-[11px] font-medium text-[#4338CA] hover:bg-[#E0E7FF] cursor-pointer"
      >
        <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{buttonLabel}</span>
        {open ? (
          <ChevronDown className="h-3 w-3" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3 w-3" aria-hidden="true" />
        )}
      </button>

      {open ? (
        <div className="rounded-xl border border-[#CBD5E1] bg-[#FFFFFF] p-2.5 shadow-md space-y-2 text-xs">
          <div className="text-[11px] text-[#475569] font-medium">
            Available strict predecessor outputs &amp; workflow inputs:
          </div>

          <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
            {options.map((opt) => (
              <button
                key={opt.token}
                type="button"
                onClick={() => {
                  onInsert(opt.token, insertMode);
                  setOpen(false);
                }}
                className="w-full flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-left hover:border-[#635BDB] hover:bg-[#EEF2FF] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#1E293B] truncate">
                    {opt.label}
                  </div>
                  <div className="font-mono text-[10px] text-[#5145CD] truncate">
                    {opt.token}
                  </div>
                </div>
                <span className="shrink-0 text-[10px] text-[#64748B]">{opt.sourceLabel}</span>
              </button>
            ))}
          </div>

          <div className="pt-1.5 border-t border-[#E2E8F0] space-y-1.5">
            <div className="text-[10px] text-[#64748B]">
              Manual nested path (e.g. <code className="font-mono text-[#334155]">nodes.step1.output.data.score</code>):
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                aria-label="Custom dynamic reference path"
                name="customReferencePath"
                value={customPath}
                onChange={(e) => setCustomPath(e.target.value)}
                placeholder="nodes.step_id.output.field"
                className="flex-1 min-w-0 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 font-mono text-[11px] text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#635BDB]"
              />
              <button
                type="button"
                disabled={!customPath.trim()}
                onClick={() => {
                  const cleaned = customPath.trim().replace(/^\{+|\}+$/g, '');
                  if (cleaned) {
                    onInsert(`{{${cleaned}}}`, insertMode);
                    setCustomPath('');
                    setOpen(false);
                  }
                }}
                className="rounded-md bg-[#635BDB] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#5145CD] disabled:opacity-50 cursor-pointer"
              >
                Insert
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export type TypedValueKind = 'reference_or_text' | 'number' | 'boolean' | 'json';

export function detectTypedValueKind(val: unknown): TypedValueKind {
  if (typeof val === 'number') return 'number';
  if (typeof val === 'boolean') return 'boolean';
  if (typeof val === 'object' && val !== null) return 'json';
  return 'reference_or_text';
}

export interface TypedValueEditorProps {
  label: string;
  value: unknown;
  onChange: (nextValue: unknown) => void;
  predecessorNodes: WorkflowNodeSchema[];
  inputNode?: WorkflowNodeSchema;
  placeholder?: string;
  multiline?: boolean;
  hint?: string;
}

export function TypedValueEditor({
  label,
  value,
  onChange,
  predecessorNodes,
  inputNode,
  placeholder,
  multiline = false,
  hint,
}: TypedValueEditorProps) {
  const [kind, setKind] = useState<TypedValueKind>(() => detectTypedValueKind(value));
  const [jsonDraft, setJsonDraft] = useState<string>(() =>
    typeof value === 'object' && value !== null ? JSON.stringify(value, null, 2) : 'null',
  );
  const [jsonError, setJsonError] = useState<string | null>(null);
  const valueControlId = useId();

  const handleKindChange = (nextKind: TypedValueKind) => {
    setKind(nextKind);
    setJsonError(null);
    if (nextKind === 'reference_or_text') {
      onChange(
        typeof value === 'string'
          ? value
          : value === undefined || value === null
            ? ''
            : String(value),
      );
    } else if (nextKind === 'number') {
      const parsed = typeof value === 'number' ? value : Number(value);
      onChange(Number.isFinite(parsed) ? parsed : 0);
    } else if (nextKind === 'boolean') {
      onChange(Boolean(value === true || value === 'true'));
    } else {
      const serialized =
        typeof value === 'object' && value !== null
          ? JSON.stringify(value, null, 2)
          : JSON.stringify(value ?? {}, null, 2);
      setJsonDraft(serialized);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={valueControlId} className="text-xs font-medium text-[#334155]">
          {label}
        </label>
        <select
          aria-label={`${label} value type`}
          value={kind}
          onChange={(e) => handleKindChange(e.target.value as TypedValueKind)}
          className="rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-0.5 text-[11px] text-[#334155] focus:outline-none focus:border-[#635BDB]"
        >
          <option value="reference_or_text">Text / Reference (&#123;&#123;...&#125;&#125;)</option>
          <option value="number">Number (Strict)</option>
          <option value="boolean">Boolean (True/False)</option>
          <option value="json">Structured JSON</option>
        </select>
      </div>

      {kind === 'number' ? (
        <input
          id={valueControlId}
          type="number"
          step="any"
          value={typeof value === 'number' && Number.isFinite(value) ? String(value) : '0'}
          onChange={(e) => {
            const num = Number(e.target.value);
            onChange(Number.isFinite(num) ? num : 0);
          }}
          className="w-full h-9 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 font-mono text-sm text-[#1E293B] focus:outline-none focus:border-[#635BDB]"
        />
      ) : kind === 'boolean' ? (
        <select
          id={valueControlId}
          value={value === true ? 'true' : 'false'}
          onChange={(e) => onChange(e.target.value === 'true')}
          className="w-full h-9 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-sm text-[#1E293B] focus:outline-none focus:border-[#635BDB]"
        >
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      ) : kind === 'json' ? (
        <div className="space-y-1">
          <div className="flex items-center gap-1 text-[10px] text-[#64748B]">
            <Braces className="h-3 w-3" aria-hidden="true" />
            <span>Valid JSON array, object, string, or null</span>
          </div>
          <textarea
            id={valueControlId}
            rows={3}
            value={jsonDraft}
            onChange={(e) => {
              const raw = e.target.value;
              setJsonDraft(raw);
              try {
                const parsed = JSON.parse(raw);
                setJsonError(null);
                onChange(parsed);
              } catch {
                setJsonError('Must be valid JSON.');
              }
            }}
            className="w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] p-2.5 font-mono text-xs text-[#1E293B] focus:outline-none focus:border-[#635BDB]"
          />
          {jsonError ? <p className="text-[11px] text-[#BE123C]">{jsonError}</p> : null}
        </div>
      ) : multiline ? (
        <textarea
          id={valueControlId}
          rows={3}
          value={typeof value === 'string' ? value : value == null ? '' : String(value)}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] p-2.5 text-xs text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#635BDB]"
        />
      ) : (
        <input
          id={valueControlId}
          type="text"
          value={typeof value === 'string' ? value : value == null ? '' : String(value)}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="w-full h-9 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-xs text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#635BDB]"
        />
      )}

      {kind === 'reference_or_text' ? (
        <ReferencePickerButton
          predecessorNodes={predecessorNodes}
          inputNode={inputNode}
          insertMode="append"
          onInsert={(token) => {
            const current = typeof value === 'string' ? value : '';
            onChange(current ? `${current}${current.endsWith(' ') ? '' : ' '}${token}` : token);
          }}
        />
      ) : null}

      {hint ? <p className="text-[11px] text-[#64748b]">{hint}</p> : null}
    </div>
  );
}

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useCreateKnowledgeBase } from '../../hooks/useKnowledgeBases';
import {
  MAX_KB_DESCRIPTION_LENGTH,
  MAX_KB_NAME_LENGTH,
  validateKbCreateInput,
} from '../../lib/knowledgeBaseUtils';
import type { KnowledgeBaseResponse } from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import { Button, Input, Modal, Textarea } from '../ui';

export interface CreateKnowledgeBaseModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (created: KnowledgeBaseResponse) => void;
}

export function CreateKnowledgeBaseModal({
  open,
  onClose,
  onCreated,
}: CreateKnowledgeBaseModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string;
    description?: string;
  }>({});

  const createMutation = useCreateKnowledgeBase();

  useEffect(() => {
    if (!open) {
      setName('');
      setDescription('');
      setFieldErrors({});
      createMutation.reset();
    }
  }, [open]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (createMutation.isPending) {
      return;
    }

    const validation = validateKbCreateInput(name, description);
    setFieldErrors(validation.errors);
    if (!validation.valid) {
      return;
    }

    try {
      const created = await createMutation.mutateAsync({
        name: validation.trimmedName,
        description: validation.trimmedDescription,
      });
      onCreated(created);
      onClose();
    } catch {
      // Error surfaced cleanly by createMutation.error via FriendlyErrorCard.
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!createMutation.isPending) {
          onClose();
        }
      }}
      title="Create Knowledge Base"
      description="Group related PDF or TXT documents into a searchable collection for Smart Search and Ask Your Documents."
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            disabled={createMutation.isPending}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="create-kb-form"
            variant="primary"
            size="sm"
            loading={createMutation.isPending}
          >
            Create Knowledge Base
          </Button>
        </>
      }
    >
      <form id="create-kb-form" noValidate onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-xl border border-[#DDD6FE] bg-[#EDE9FE]/45 px-3.5 py-2.5 text-[11px] text-[#4C1D95] leading-relaxed">
          <span className="font-semibold">Workflow:</span> 1. Name your collection → 2. Upload
          PDF or TXT files → 3. Search passages &amp; ask cited questions.
        </div>

        {createMutation.isError ? (
          <FriendlyErrorCard
            error={createMutation.error}
            resourceLabel="Knowledge base creation"
          />
        ) : null}

        <Input
          label="Name"
          required
          placeholder="e.g., Product Engineering Docs"
          value={name}
          maxLength={MAX_KB_NAME_LENGTH + 20}
          disabled={createMutation.isPending}
          error={fieldErrors.name}
          hint={`${name.trim().length} / ${MAX_KB_NAME_LENGTH} characters`}
          onChange={(e) => {
            setName(e.target.value);
            if (fieldErrors.name) {
              setFieldErrors((prev) => ({ ...prev, name: undefined }));
            }
          }}
        />

        <Textarea
          label="Description (Optional)"
          placeholder="Describe what documents live here and what questions AI should answer from them."
          value={description}
          rows={3}
          disabled={createMutation.isPending}
          error={fieldErrors.description}
          hint={`${description.trim().length} / ${MAX_KB_DESCRIPTION_LENGTH} characters`}
          onChange={(e) => {
            setDescription(e.target.value);
            if (fieldErrors.description) {
              setFieldErrors((prev) => ({ ...prev, description: undefined }));
            }
          }}
        />
      </form>
    </Modal>
  );
}

import { AlertTriangle } from 'lucide-react';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import { Button, Modal } from '../ui';

export interface DeleteConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  isDeleting: boolean;
  error?: unknown;
  title: string;
  targetName: string;
  consequences: string;
  confirmLabel: string;
}

export function DeleteConfirmModal({
  open,
  onClose,
  onConfirm,
  isDeleting,
  error,
  title,
  targetName,
  consequences,
  confirmLabel,
}: DeleteConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={() => {
        if (!isDeleting) {
          onClose();
        }
      }}
      title={title}
      description="This permanent action cannot be undone."
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            disabled={isDeleting}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            loading={isDeleting}
            onClick={() => {
              void onConfirm();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        {error ? (
          <FriendlyErrorCard error={error} resourceLabel="Deletion" />
        ) : null}

        <div className="flex items-start gap-2.5 rounded-lg border border-[rgba(244,63,94,0.28)] bg-[rgba(244,63,94,0.08)] p-3.5 text-[#fecdd3]">
          <AlertTriangle
            className="h-4 w-4 text-[#f43f5e] shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-1.5 leading-relaxed">
            <p className="font-semibold text-[#ffe4e6] break-words">{targetName}</p>
            <p>{consequences}</p>
          </div>
        </div>
      </div>
    </Modal>
  );
}

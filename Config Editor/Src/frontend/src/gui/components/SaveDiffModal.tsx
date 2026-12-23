import { useMemo, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { collapseDiff, diffLines, diffStats } from '../diff.ts';
import '../gui.css';

interface SaveDiffModalProps {
  opened: boolean;
  onClose: () => void;
  before: string;
  after: string;
  fileName: string;
  onSave: () => Promise<void>;
}

const MARKERS = { add: '+', remove: '-', same: ' ' } as const;

export default function SaveDiffModal({ opened, onClose, before, after, fileName, onSave }: SaveDiffModalProps) {
  const { addToast } = useToast();
  const [saving, setSaving] = useState(false);
  const [full, setFull] = useState(false);

  const lines = useMemo(() => (opened ? diffLines(before, after) : []), [opened, before, after]);
  const stats = useMemo(() => diffStats(lines), [lines]);
  const rows = useMemo(() => (full ? lines : collapseDiff(lines, 3)), [lines, full]);

  const close = () => {
    if (!saving) {
      onClose();
    }
  };

  const confirm = async () => {
    if (saving || before === after) {
      return;
    }

    setSaving(true);

    try {
      await onSave();
      onClose();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={close} title={`Save ${fileName}`} size='xl'>
      <div className='cegui-header'>
        <span className='cegui-dim'>
          +{stats.added} -{stats.removed}
        </span>
        <Button size='compact-xs' variant='default' onClick={() => setFull((value) => !value)}>
          {full ? 'Show changes only' : 'Show full file'}
        </Button>
      </div>
      <div className='cegui-diff' style={{ marginTop: 8 }}>
        {stats.added + stats.removed === 0 && <div className='cegui-diff-skip'>No changes</div>}
        {rows.map((row, index) =>
          'skipped' in row ? (
            <div key={`skip-${index}`} className='cegui-diff-skip'>
              {row.skipped} unchanged lines
            </div>
          ) : (
            <div key={`${row.oldLine}:${row.newLine}:${index}`} className='cegui-diff-line' data-kind={row.kind}>
              <span>{row.oldLine ?? ''}</span>
              <span>{row.newLine ?? ''}</span>
              <span>{MARKERS[row.kind]}</span>
              <span>{row.text}</span>
            </div>
          ),
        )}
      </div>
      <ModalFooter>
        <Button loading={saving} disabled={before === after} onClick={confirm}>
          Save
        </Button>
        <Button variant='default' disabled={saving} onClick={close}>
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
}

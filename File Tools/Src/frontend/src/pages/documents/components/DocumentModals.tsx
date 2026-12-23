import {
  faArrowDown,
  faArrowUp,
  faFilePdf,
  faRotateLeft,
  faRotateRight,
  faScissors,
  faTrash,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import { type DragEvent, useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import { IMAGE_EXTENSIONS } from '../../../shared/lib/formats.ts';
import { useExtTranslations } from '../../../translations.ts';
import { assemblePdf, exportPdf, getPdfPages, imagesToPdf, type PdfPage } from '../api/api.ts';
import { baseName, directoryOf, joinPath, pdfNameFor, useDocumentTools } from '../stores/store.ts';

const isImage = (path: string) => IMAGE_EXTENSIONS.has(path.slice(path.lastIndexOf('.') + 1).toLowerCase());

function useOutputName(initial: string) {
  const [name, setName] = useState(initial);
  const trimmed = name.trim();
  const valid = /\.pdf$/i.test(trimmed) && !trimmed.includes('/') && trimmed.length > 4;
  return { name, setName, trimmed, valid };
}

function ExportModal({ file }: { file: string }) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const server = useServerStore((state) => state.server.uuid);
  const { close, onDone } = useDocumentTools();
  const output = useOutputName(pdfNameFor(file));
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    const target = joinPath(directoryOf(file), output.trimmed);

    try {
      await exportPdf(server, file, target);
      addToast(t('documents.pdf.created', { name: output.trimmed }), 'success');
      onDone?.(target);
      close();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={close} title={t('documents.pdf.exportTitle', {})}>
      <Text size='sm' c='dimmed' mb='sm'>
        {t('documents.pdf.exportText', { file: baseName(file) })}
      </Text>
      <TextInput
        label={t('documents.pdf.name', {})}
        value={output.name}
        error={output.valid || !output.name ? undefined : t('documents.pdf.nameRule', {})}
        onChange={(event) => output.setName(event.currentTarget.value)}
        onKeyDown={(event) => event.key === 'Enter' && output.valid && !busy && run()}
      />
      <ModalFooter>
        <Button
          leftSection={<FontAwesomeIcon icon={faFilePdf} />}
          disabled={!output.valid}
          loading={busy}
          onClick={run}
        >
          {t('documents.pdf.create', {})}
        </Button>
        <Button variant='default' onClick={close}>
          {t('documents.cancel', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

function CombineModal({ files: initial }: { files: string[] }) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const server = useServerStore((state) => state.server.uuid);
  const { close, onDone } = useDocumentTools();
  const [files, setFiles] = useState(initial);
  const [pageSize, setPageSize] = useState<'a4' | 'image'>('a4');
  const output = useOutputName('combined.pdf');
  const [busy, setBusy] = useState(false);
  const allImages = files.every(isImage);

  const move = (index: number, delta: number) =>
    setFiles((current) => {
      const next = current.slice();
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item);

      return next;
    });

  const run = async () => {
    setBusy(true);
    const target = joinPath(directoryOf(files[0]), output.trimmed);

    try {
      if (allImages) {
        await imagesToPdf(server, files, target, pageSize);
      } else {
        await assemblePdf(
          server,
          files,
          files.map((_, source) => ({ source, page: 0, rotate: 0 })),
          target,
        );
      }
      addToast(t('documents.pdf.created', { name: output.trimmed }), 'success');
      onDone?.(target);
      close();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={close} title={t('documents.pdf.combineTitle', {})}>
      <Text size='sm' c='dimmed' mb='sm'>
        {t('documents.pdf.combineText', {})}
      </Text>
      <div className='ft-doc-list'>
        {files.map((file, index) => (
          <div key={file} className='ft-doc-list-row'>
            <span className='ft-doc-list-number'>{index + 1}</span>
            <span className='ft-doc-list-name' title={file}>
              {baseName(file)}
            </span>
            <ActionIcon variant='subtle' color='gray' size='sm' disabled={index === 0} onClick={() => move(index, -1)}>
              <FontAwesomeIcon icon={faArrowUp} />
            </ActionIcon>
            <ActionIcon
              variant='subtle'
              color='gray'
              size='sm'
              disabled={index === files.length - 1}
              onClick={() => move(index, 1)}
            >
              <FontAwesomeIcon icon={faArrowDown} />
            </ActionIcon>
            <ActionIcon
              variant='subtle'
              color='gray'
              size='sm'
              disabled={files.length <= 1}
              onClick={() => setFiles((current) => current.filter((entry) => entry !== file))}
            >
              <FontAwesomeIcon icon={faXmark} />
            </ActionIcon>
          </div>
        ))}
      </div>
      {allImages && (
        <SegmentedControl
          mt='sm'
          fullWidth
          value={pageSize}
          onChange={(value) => setPageSize(value as 'a4' | 'image')}
          data={[
            { value: 'a4', label: t('documents.pdf.pageA4', {}) },
            { value: 'image', label: t('documents.pdf.pageImage', {}) },
          ]}
        />
      )}
      <TextInput
        mt='sm'
        label={t('documents.pdf.name', {})}
        value={output.name}
        error={output.valid || !output.name ? undefined : t('documents.pdf.nameRule', {})}
        onChange={(event) => output.setName(event.currentTarget.value)}
      />
      <ModalFooter>
        <Button
          leftSection={<FontAwesomeIcon icon={faFilePdf} />}
          disabled={!output.valid || !files.length}
          loading={busy}
          onClick={run}
        >
          {t('documents.pdf.combine', {})}
        </Button>
        <Button variant='default' onClick={close}>
          {t('documents.cancel', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

interface PageItem {
  page: number;
  rotate: number;
  selected: boolean;
  info: PdfPage;
}

function hasPageChanges(pages: PageItem[] | null, originalCount: number): boolean {
  if (!pages?.length) {
    return false;
  }

  return pages.length !== originalCount || pages.some((item, index) => item.page !== index + 1 || item.rotate !== 0);
}

const paperName = (info: PdfPage) => {
  const [w, h] = [Math.round(Math.min(info.width, info.height)), Math.round(Math.max(info.width, info.height))];
  if (Math.abs(w - 595) <= 2 && Math.abs(h - 842) <= 2) {
    return 'A4';
  }
  if (Math.abs(w - 612) <= 2 && Math.abs(h - 792) <= 2) {
    return 'Letter';
  }
  if (Math.abs(w - 420) <= 2 && Math.abs(h - 595) <= 2) {
    return 'A5';
  }

  return `${Math.round(info.width * 0.3528)} × ${Math.round(info.height * 0.3528)} mm`;
};

function PagesModal({ file }: { file: string }) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const server = useServerStore((state) => state.server.uuid);
  const { close, onDone } = useDocumentTools();
  const [originalCount, setOriginalCount] = useState(0);
  const [pages, setPages] = useState<PageItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const copyName = useOutputName(pdfNameFor(file, '-edited'));

  useEffect(() => {
    const controller = new AbortController();
    getPdfPages(server, file, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) {
          return;
        }

        setOriginalCount(list.length);
        setPages(list.map((info, index) => ({ page: index + 1, rotate: 0, selected: false, info })));
      })
      .catch((error) => !controller.signal.aborted && setFailed(httpErrorToHuman(error)));

    return () => controller.abort();
  }, [server, file]);

  const selected = pages?.filter((item) => item.selected) ?? [];
  const update = (fn: (items: PageItem[]) => PageItem[]) => setPages((current) => (current ? fn(current) : current));
  const rotate = (index: number | null, delta: number) =>
    update((items) =>
      items.map((item, i) =>
        (index === null ? item.selected : i === index) ? { ...item, rotate: (item.rotate + delta + 360) % 360 } : item,
      ),
    );

  const write = async (label: string, picks: PageItem[], target: string) => {
    setBusy(label);

    try {
      await assemblePdf(
        server,
        [file],
        picks.map((item) => ({ source: 0, page: item.page, rotate: item.rotate })),
        target,
      );
      addToast(t('documents.pdf.saved', { name: baseName(target) }), 'success');
      onDone?.(target);

      return true;
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const split = async () => {
    if (!pages) {
      return;
    }

    setBusy('split');

    try {
      for (const [index, item] of pages.entries()) {
        const target = joinPath(directoryOf(file), pdfNameFor(file, `-${index + 1}`));
        await assemblePdf(server, [file], [{ source: 0, page: item.page, rotate: item.rotate }], target);
      }

      addToast(t('documents.pdf.splitDone', { count: pages.length }), 'success');
      onDone?.(directoryOf(file));
      close();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const onDragOver = (event: DragEvent, index: number) => {
    event.preventDefault();
    if (dragged === null || dragged === index) {
      return;
    }

    update((items) => {
      const next = items.slice();
      const [item] = next.splice(dragged, 1);
      next.splice(index, 0, item);

      return next;
    });
    setDragged(index);
  };

  return (
    <Modal opened onClose={close} title={t('documents.pdf.pagesTitle', { file: baseName(file) })} size='xl'>
      {failed ? (
        <Text c='red'>{failed}</Text>
      ) : !pages ? (
        <Spinner.Centered />
      ) : (
        <>
          <div className='ft-pdf-tools'>
            <Button
              size='xs'
              variant='default'
              onClick={() =>
                update((items) => items.map((item) => ({ ...item, selected: selected.length !== items.length })))
              }
            >
              {selected.length === pages.length ? t('documents.pdf.selectNone', {}) : t('documents.pdf.selectAll', {})}
            </Button>
            <Button
              size='xs'
              variant='default'
              disabled={!selected.length}
              leftSection={<FontAwesomeIcon icon={faRotateLeft} />}
              onClick={() => rotate(null, -90)}
            >
              {t('documents.pdf.rotateLeft', {})}
            </Button>
            <Button
              size='xs'
              variant='default'
              disabled={!selected.length}
              leftSection={<FontAwesomeIcon icon={faRotateRight} />}
              onClick={() => rotate(null, 90)}
            >
              {t('documents.pdf.rotateRight', {})}
            </Button>
            <Button
              size='xs'
              variant='default'
              color='red'
              disabled={!selected.length || selected.length === pages.length}
              leftSection={<FontAwesomeIcon icon={faTrash} />}
              onClick={() => update((items) => items.filter((item) => !item.selected))}
            >
              {t('documents.pdf.remove', {})}
            </Button>
            <span className='ft-word-spacer' />
            <Text size='xs' c='dimmed'>
              {t('documents.pdf.dragHint', {})}
            </Text>
          </div>
          <div className='ft-pdf-pages'>
            {pages.map((item, index) => {
              const turned = item.rotate % 180 !== 0;
              const ratio = turned ? item.info.height / item.info.width : item.info.width / item.info.height;
              return (
                <div
                  key={`${item.page}-${index}`}
                  className={classNames(
                    'ft-pdf-page',
                    item.selected && 'ft-pdf-page-selected',
                    dragged === index && 'ft-pdf-page-dragging',
                  )}
                  draggable
                  onDragStart={() => setDragged(index)}
                  onDragOver={(event) => onDragOver(event, index)}
                  onDragEnd={() => setDragged(null)}
                  onClick={() =>
                    update((items) =>
                      items.map((entry, i) => (i === index ? { ...entry, selected: !entry.selected } : entry)),
                    )
                  }
                >
                  <div className='ft-pdf-sheet' style={{ aspectRatio: ratio }}>
                    <span className='ft-pdf-page-number'>{item.page}</span>
                  </div>
                  <div className='ft-pdf-page-meta'>
                    <span>{paperName(item.info)}</span>
                    <span className='ft-pdf-page-actions'>
                      <Tooltip label={t('documents.pdf.rotateLeft', {})}>
                        <ActionIcon
                          variant='subtle'
                          color='gray'
                          size='xs'
                          onClick={(event) => (event.stopPropagation(), rotate(index, -90))}
                        >
                          <FontAwesomeIcon icon={faRotateLeft} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label={t('documents.pdf.rotateRight', {})}>
                        <ActionIcon
                          variant='subtle'
                          color='gray'
                          size='xs'
                          onClick={(event) => (event.stopPropagation(), rotate(index, 90))}
                        >
                          <FontAwesomeIcon icon={faRotateRight} />
                        </ActionIcon>
                      </Tooltip>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className='ft-pdf-save'>
            <TextInput
              className='ft-pdf-save-name'
              size='sm'
              label={t('documents.pdf.copyName', {})}
              value={copyName.name}
              error={copyName.valid || !copyName.name ? undefined : t('documents.pdf.nameRule', {})}
              onChange={(event) => copyName.setName(event.currentTarget.value)}
            />
            <Button
              variant='default'
              disabled={!copyName.valid || !!busy}
              loading={busy === 'copy'}
              onClick={async () => {
                const picks = selected.length ? selected : pages;
                if (await write('copy', picks, joinPath(directoryOf(file), copyName.trimmed))) {
                  close();
                }
              }}
            >
              {selected.length ? t('documents.pdf.extract', {}) : t('documents.pdf.saveCopy', {})}
            </Button>
          </div>
        </>
      )}
      <ModalFooter>
        <Button
          disabled={!hasPageChanges(pages, originalCount) || !!busy}
          loading={busy === 'save'}
          onClick={async () => {
            if (pages && (await write('save', pages, file))) {
              close();
            }
          }}
        >
          {t('documents.save', {})}
        </Button>
        <Button
          variant='default'
          leftSection={<FontAwesomeIcon icon={faScissors} />}
          disabled={!pages || pages.length < 2 || !!busy}
          loading={busy === 'split'}
          onClick={split}
        >
          {t('documents.pdf.split', {})}
        </Button>
        <Button variant='default' onClick={close}>
          {t('documents.cancel', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export default function DocumentModals() {
  const tool = useDocumentTools((state) => state.tool);
  if (!tool) {
    return null;
  }
  if (tool.kind === 'export') {
    return <ExportModal key={tool.file} file={tool.file} />;
  }
  if (tool.kind === 'combine') {
    return <CombineModal key={tool.files.join('\n')} files={tool.files} />;
  }

  return <PagesModal key={tool.file} file={tool.file} />;
}

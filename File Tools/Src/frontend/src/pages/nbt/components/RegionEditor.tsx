import classNames from 'classnames';
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { NbtError, type NbtTag } from '../lib/nbt.ts';
import {
  type ChunkDocument,
  decodeChunk,
  encodeRegionChanges,
  REGION_SIZE,
  type RegionChunks,
  regionCoordinates,
} from '../lib/region.ts';
import NbtTree from './NbtTree.tsx';

type ChunkState =
  | { status: 'loading' }
  | { status: 'ready'; document: ChunkDocument; edited?: boolean }
  | { status: 'error'; message: string };

interface RegionEditorProps {
  fileName: string;
  chunks: RegionChunks;
  readOnly?: boolean;
  saveButton: ReactNode;
  onChange: (encode: () => Promise<Uint8Array>) => void;
}

export default function RegionEditor({ fileName, chunks, readOnly, saveButton, onChange }: RegionEditorProps) {
  const { t, tItem } = useExtTranslations();
  const [selected, setSelected] = useState<number | null>(() => {
    const first = chunks.findIndex(Boolean);
    return first >= 0 ? first : null;
  });
  const [states, setStates] = useState<Map<number, ChunkState>>(() => new Map());
  const pending = useRef(new Map<number, ChunkDocument>());
  const encoded = useRef(chunks);
  const coordinates = regionCoordinates(fileName);
  const present = useMemo(() => chunks.filter(Boolean).length, [chunks]);

  const [oldest, newest] = useMemo(() => {
    let low = Infinity;
    let high = -Infinity;
    for (const chunk of chunks) {
      if (!chunk?.timestamp) {
        continue;
      }

      low = Math.min(low, chunk.timestamp);
      high = Math.max(high, chunk.timestamp);
    }

    return [low, high];
  }, [chunks]);

  const messageFor = (error: unknown) => {
    if (!(error instanceof Error)) {
      return String(error);
    }
    if (error instanceof NbtError) {
      switch (error.message) {
        case 'external':
        case 'lz4':
        case 'unknownCompression':
        case 'tooLarge':
          return t(`nbt.region.${error.message}`, {});
      }
    }

    return error.message;
  };

  useEffect(() => {
    if (selected === null || states.has(selected)) {
      return;
    }

    const chunk = chunks[selected];
    if (!chunk) {
      return;
    }

    setStates((current) => new Map(current).set(selected, { status: 'loading' }));
    decodeChunk(chunk)
      .then((document) => setStates((current) => new Map(current).set(selected, { status: 'ready', document })))
      .catch((error) =>
        setStates((current) => new Map(current).set(selected, { status: 'error', message: messageFor(error) })),
      );
  }, [chunks, selected, states]);

  const worldChunk = (x: number, z: number) =>
    coordinates ? [coordinates[0] * REGION_SIZE + x, coordinates[1] * REGION_SIZE + z] : [x, z];

  const savedText = (timestamp: number) =>
    timestamp
      ? t('nbt.region.saved', { date: new Date(timestamp * 1000).toLocaleString() })
      : t('nbt.region.never', {});

  const editChunk = (index: number, document: ChunkDocument, root: NbtTag) => {
    const next = { ...document, root };
    setStates((current) => new Map(current).set(index, { status: 'ready', document: next, edited: true }));
    pending.current.set(index, next);
    onChange(async () => {
      const result = await encodeRegionChanges(encoded.current, pending.current);
      encoded.current = result.chunks;
      return result.bytes;
    });
  };

  const selectedChunk = selected !== null ? encoded.current[selected] : null;
  const state = selected !== null ? states.get(selected) : undefined;

  const cells = [];
  for (let index = 0; index < REGION_SIZE * REGION_SIZE; index++) {
    const chunk = encoded.current[index];
    const cell = states.get(index);
    const [x, z] = worldChunk(index % REGION_SIZE, Math.floor(index / REGION_SIZE));
    const age = chunk && newest > oldest ? (chunk.timestamp - oldest) / (newest - oldest) : 1;
    cells.push(
      <button
        key={index}
        type='button'
        disabled={!chunk}
        className={classNames(
          'ft-nbt-chunk',
          chunk && 'ft-nbt-chunk-present',
          selected === index && 'ft-nbt-chunk-selected',
          cell?.status === 'ready' && cell.edited && 'ft-nbt-chunk-edited',
        )}
        style={chunk ? ({ '--ft-chunk-strength': (0.35 + 0.65 * age).toFixed(2) } as CSSProperties) : undefined}
        title={chunk ? `${t('nbt.region.chunk', { x, z })}\n${savedText(chunk.timestamp)}` : undefined}
        aria-label={t('nbt.region.chunk', { x, z })}
        onClick={() => setSelected(index)}
      />,
    );
  }

  const [selectedX, selectedZ] =
    selected !== null ? worldChunk(selected % REGION_SIZE, Math.floor(selected / REGION_SIZE)) : [0, 0];

  const renderChunk = () => {
    if (!present) {
      return (
        <Text c='dimmed' className='ft-nbt-message'>
          {t('nbt.region.empty', {})}
        </Text>
      );
    }
    if (selected === null || !state) {
      return (
        <Text c='dimmed' className='ft-nbt-message'>
          {t('nbt.region.pick', {})}
        </Text>
      );
    }
    if (state.status === 'loading') {
      return <Spinner.Centered />;
    }
    if (state.status === 'error') {
      return (
        <Text c='dimmed' className='ft-nbt-message'>
          {state.message}
        </Text>
      );
    }

    return (
      <NbtTree
        key={selected}
        rootName={state.document.name}
        root={state.document.root}
        readOnly={readOnly}
        status={<span>{t(`nbt.${state.document.compression}`, {})}</span>}
        onChange={(root) => editChunk(selected, state.document, root)}
      />
    );
  };

  return (
    <div className='ft-nbt-region'>
      <div className='ft-nbt-region-side'>
        <div>
          <Text fw={500}>
            {coordinates ? t('nbt.region.title', { x: coordinates[0], z: coordinates[1] }) : fileName}
          </Text>
          <Text size='xs' c='dimmed'>
            {tItem('nbtChunk', present)}
          </Text>
        </div>
        <div className='ft-nbt-grid'>{cells}</div>
        {saveButton}
        {selectedChunk && (
          <div>
            <Text size='sm' fw={500}>
              {t('nbt.region.chunk', { x: selectedX, z: selectedZ })}
              {state?.status === 'ready' && state.edited && (
                <span className='ft-nbt-edited-badge'>{t('nbt.region.edited', {})}</span>
              )}
            </Text>
            <Text size='xs' c='dimmed'>
              {savedText(selectedChunk.timestamp)}
            </Text>
          </div>
        )}
      </div>
      <div className='ft-nbt-region-main'>{renderChunk()}</div>
    </div>
  );
}

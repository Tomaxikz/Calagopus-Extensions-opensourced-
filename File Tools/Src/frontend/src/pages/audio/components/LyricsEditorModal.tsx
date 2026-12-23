import { faBackward, faPause, faPlay, faStopwatch } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Group } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import TextArea from '@/elements/input/TextArea.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import Text from '@/elements/typography/Text.tsx';
import { formatTime } from '../../../shared/lib/formats.ts';
import { useExtTranslations } from '../../../translations.ts';
import { type AudioEngine, useAudioTime } from '../hooks/useAudioEngine.ts';
import { formatTimestamp, parseLyrics, stripTimestamps } from '../lib/lrc.ts';

interface LyricsEditorModalProps {
  opened: boolean;
  onClose: () => void;
  initial: string;
  engine: AudioEngine;
  songTime: () => number;
  saveFileName: string | null;
  onApply: (text: string) => void;
  onSave: (text: string) => Promise<void>;
  onSearchOnline?: () => Promise<string | null>;
  searchingOnline?: boolean;
}

export default function LyricsEditorModal({
  opened,
  onClose,
  initial,
  engine,
  songTime,
  saveFileName,
  onApply,
  onSave,
  onSearchOnline,
  searchingOnline = false,
}: LyricsEditorModalProps) {
  const { t } = useExtTranslations();
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const time = useAudioTime(opened ? engine.audio : null, engine.playing, 0.01, engine.timingRef);
  const synced = parseLyrics(text).synced;

  useEffect(() => {
    if (opened) {
      setText(initial);
    }
  }, [opened, initial]);

  const stamp = () => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }

    const value = textarea.value;
    const cursor = textarea.selectionStart;
    const lineStart = value.lastIndexOf('\n', cursor - 1) + 1;
    const newline = value.indexOf('\n', cursor);
    const lineEnd = newline === -1 ? value.length : newline;
    const line = `${formatTimestamp(songTime())}${stripTimestamps(value.slice(lineStart, lineEnd))}`;
    const next = value.slice(0, lineStart) + line + value.slice(lineEnd);
    const caret = Math.min(next.length, lineStart + line.length + 1);
    setText(next);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
      const lineHeight = parseFloat(getComputedStyle(textarea).lineHeight) || 20;
      const row = next.slice(0, caret).split('\n').length - 1;
      textarea.scrollTop = Math.max(0, row * lineHeight - textarea.clientHeight / 2);
    });
  };

  const clearStamps = () => setText(text.split('\n').map(stripTimestamps).join('\n'));

  const searchOnline = async () => {
    const found = await onSearchOnline?.();
    if (found) {
      setText(found);
    }
  };

  const apply = () => {
    onApply(text);
    onClose();
  };

  const save = async () => {
    setSaving(true);

    try {
      await onSave(text);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('audio.lyricsEditor.title', {})} size='xl'>
      <Text size='sm' c='dimmed' mb='sm'>
        {t('audio.lyricsEditor.help', {})}
      </Text>

      <Group gap='xs' mb='sm' wrap='nowrap'>
        <ActionIcon variant='default' size='lg' onClick={() => engine.skip(-3)}>
          <FontAwesomeIcon icon={faBackward} />
        </ActionIcon>
        <ActionIcon variant='filled' size='lg' onClick={engine.toggle}>
          <FontAwesomeIcon icon={engine.playing ? faPause : faPlay} />
        </ActionIcon>
        <Text ff='monospace' size='sm' w={110}>
          {formatTime(time)} / {formatTime(engine.duration)}
        </Text>
        <Button leftSection={<FontAwesomeIcon icon={faStopwatch} />} onClick={stamp}>
          {t('audio.lyricsEditor.stamp', { time: formatTimestamp(time) })}
        </Button>
        {onSearchOnline && (
          <Button variant='default' loading={searchingOnline} onClick={searchOnline}>
            {t('audio.lyricsEditor.searchOnline', {})}
          </Button>
        )}
        <Button variant='default' onClick={clearStamps}>
          {t('audio.lyricsEditor.clearStamps', {})}
        </Button>
        <Text size='xs' c={synced ? 'green' : 'dimmed'} ml='auto'>
          {synced ? t('audio.lyricsEditor.synced', {}) : t('audio.lyricsEditor.plain', {})}
        </Text>
      </Group>

      <TextArea
        ref={textareaRef}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            stamp();
          }
        }}
        placeholder={t('audio.lyricsEditor.placeholder', {})}
        autosize
        minRows={14}
        maxRows={22}
        styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
      />

      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('audio.cancel', {})}
        </Button>
        <Button variant='default' onClick={apply}>
          {t('audio.lyricsEditor.apply', {})}
        </Button>
        {saveFileName && (
          <Button loading={saving} onClick={save}>
            {t('audio.lyricsEditor.save', { file: saveFileName })}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}

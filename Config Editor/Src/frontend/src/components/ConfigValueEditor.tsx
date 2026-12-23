import { faCodeBranch, faList, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Group, Stack } from '@mantine/core';
import { useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import CollapsibleSection from '@/elements/CollapsibleSection.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextArea from '@/elements/input/TextArea.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import type { ConfigValue } from '../lib/types.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  label: string;
  value: ConfigValue;
  onChange: (value: ConfigValue) => void;
  onRemove?: () => void;
  level?: number;
}

function isRecord(value: ConfigValue): value is Record<string, ConfigValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function setArrayItem(values: ConfigValue[], index: number, value: ConfigValue): ConfigValue[] {
  return values.map((item, currentIndex) => (currentIndex === index ? value : item));
}

function defaultArrayValue(values: ConfigValue[]): ConfigValue {
  const sample = values.at(-1);

  if (typeof sample === 'boolean') {
    return false;
  }

  if (typeof sample === 'number') {
    return 0;
  }

  if (Array.isArray(sample)) {
    return [];
  }

  if (sample && isRecord(sample)) {
    return {};
  }

  if (sample === null) {
    return null;
  }

  return '';
}

function RemoveButton({ onRemove }: { onRemove?: () => void }) {
  const { t } = useExtTranslations();

  if (!onRemove) {
    return null;
  }

  return (
    <Tooltip label={t('button.removeItem', {})}>
      <ActionIcon color='red' variant='subtle' onClick={onRemove}>
        <FontAwesomeIcon icon={faTrash} />
      </ActionIcon>
    </Tooltip>
  );
}

export default function ConfigValueEditor({ label, value, onChange, onRemove, level = 0 }: Props) {
  const { t } = useExtTranslations();
  const [expanded, setExpanded] = useState(true);
  const sectionClassName = level > 0 ? 'ce-minw0' : 'ce-minw0 ce-span2';

  if (Array.isArray(value)) {
    const addItem = () => {
      const item = defaultArrayValue(value);
      onChange([...value, item]);
    };

    return (
      <CollapsibleSection
        icon={<FontAwesomeIcon icon={faList} />}
        title={`${label} · ${t('label.array', {})} ${value.length}`}
        enabled={expanded}
        onToggle={setExpanded}
        className={sectionClassName}
      >
        <Stack gap='xs'>
          <Group gap='xs' justify='space-between' wrap='nowrap'>
            <Button variant='light' onClick={addItem}>
              <FontAwesomeIcon icon={faPlus} className='ce-icon-gap' />
              {t('button.addItem', {})}
            </Button>
            <RemoveButton onRemove={onRemove} />
          </Group>
          {value.map((item, index) => (
            <ConfigValueEditor
              key={index}
              label={`[${index}]`}
              value={item}
              level={level + 1}
              onChange={(nextValue) => onChange(setArrayItem(value, index, nextValue))}
              onRemove={() => onChange(value.filter((_, itemIndex) => itemIndex !== index))}
            />
          ))}
        </Stack>
      </CollapsibleSection>
    );
  }

  if (isRecord(value)) {
    const entries = Object.entries(value);

    return (
      <CollapsibleSection
        icon={<FontAwesomeIcon icon={faCodeBranch} />}
        title={`${label} · ${t('label.object', {})} ${entries.length}`}
        enabled={expanded}
        onToggle={setExpanded}
        className={sectionClassName}
      >
        <Stack gap='xs'>
          <Group justify='end'>
            <RemoveButton onRemove={onRemove} />
          </Group>
          {entries.map(([key, item]) => (
            <ConfigValueEditor
              key={key}
              label={key}
              value={item}
              level={level + 1}
              onChange={(nextValue) => onChange({ ...value, [key]: nextValue })}
            />
          ))}
        </Stack>
      </CollapsibleSection>
    );
  }

  function renderScalar(inputValue: string | number | boolean | null) {
    if (inputValue === null) {
      return <TextInput label={label} value={t('label.null', {})} readOnly />;
    }

    if (typeof inputValue === 'boolean') {
      return <Switch label={label} checked={inputValue} onChange={(event) => onChange(event.currentTarget.checked)} />;
    }

    if (typeof inputValue === 'number') {
      return (
        <NumberInput
          label={label}
          value={inputValue}
          onChange={(next) => onChange(typeof next === 'number' ? next : Number(next) || 0)}
        />
      );
    }

    if (inputValue.length > 80 || inputValue.includes('\n')) {
      return (
        <TextArea
          label={label}
          value={inputValue}
          autosize
          minRows={4}
          maxRows={12}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      );
    }

    return <TextInput label={label} value={inputValue} onChange={(event) => onChange(event.currentTarget.value)} />;
  }

  return (
    <Group align='end' gap='xs' wrap='nowrap'>
      <div className='ce-minw0-grow'>{renderScalar(value)}</div>
      <RemoveButton onRemove={onRemove} />
    </Group>
  );
}

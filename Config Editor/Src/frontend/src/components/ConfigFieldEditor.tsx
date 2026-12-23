import NumberInput from '@/elements/input/NumberInput.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextArea from '@/elements/input/TextArea.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import type { ConfigValue, ParsedField } from '../lib/types.ts';
import ConfigValueEditor from './ConfigValueEditor.tsx';

interface Props {
  field: ParsedField;
  setFieldValue: (field: ParsedField, value: ConfigValue) => void;
  values?: Record<string, ConfigValue>;
}

function numberValue(value: ConfigValue): number | string {
  if (typeof value === 'number') {
    return value;
  }

  if (typeof value !== 'string') {
    return '';
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : '';
}

export default function ConfigFieldEditor({ field, setFieldValue, values }: Props) {
  const dirty = values !== undefined && Object.hasOwn(values, field.id);
  const value = dirty ? values[field.id] : field.value;
  const label = field.path.length > 1 ? field.path.slice(1).join('.') : field.label;
  const wide = field.kind === 'long_text' || field.kind === 'object';
  const fieldClassName = `${wide ? 'ce-span2 ' : ''}ce-minw0 ce-field${dirty ? ' ce-field-dirty' : ''}`;

  let input;
  switch (field.kind) {
    case 'object':
      input = <ConfigValueEditor label={label} value={value} onChange={(next) => setFieldValue(field, next)} />;
      break;
    case 'boolean':
      input = (
        <Switch
          label={label}
          checked={Boolean(value)}
          onChange={(event) => setFieldValue(field, event.currentTarget.checked)}
        />
      );
      break;
    case 'number':
      input = (
        <NumberInput
          label={label}
          value={numberValue(value)}
          onChange={(next) => setFieldValue(field, typeof next === 'number' ? next : Number(next) || 0)}
        />
      );
      break;
    case 'long_text':
      input = (
        <TextArea
          label={label}
          value={String(value)}
          autosize
          minRows={4}
          maxRows={12}
          onChange={(event) => setFieldValue(field, event.currentTarget.value)}
        />
      );
      break;
    default:
      input = (
        <TextInput
          label={label}
          value={String(value)}
          onChange={(event) => setFieldValue(field, event.currentTarget.value)}
        />
      );
  }

  return <div className={fieldClassName}>{input}</div>;
}

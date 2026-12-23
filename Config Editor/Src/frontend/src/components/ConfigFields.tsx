import { Group, ScrollArea, Text } from '@mantine/core';
import Badge from '@/elements/data-display/Badge.tsx';
import Divider from '@/elements/layout/Divider.tsx';
import type { ConfigValue, ParsedField } from '../lib/types.ts';
import type { FieldGroup } from '../types/configEditor.ts';
import ConfigFieldEditor from './ConfigFieldEditor.tsx';

interface Props {
  disabled?: boolean;
  groups: FieldGroup[];
  setFieldValue: (field: ParsedField, value: ConfigValue) => void;
  values: Record<string, ConfigValue>;
}

type FieldBlock = 'toggle' | 'input' | 'wide';

const BLOCKS: { kind: FieldBlock; className: string }[] = [
  { kind: 'toggle', className: 'ce-toggle-grid' },
  { kind: 'input', className: 'ce-field-grid' },
  { kind: 'wide', className: 'ce-wide-list' },
];

function fieldBlock(field: ParsedField): FieldBlock {
  if (field.kind === 'boolean') {
    return 'toggle';
  }
  if (field.kind === 'long_text' || field.kind === 'object') {
    return 'wide';
  }

  return 'input';
}

export default function ConfigFields({ disabled, groups, setFieldValue, values }: Props) {
  return (
    <ScrollArea className='ce-scroll' type='auto'>
      <fieldset className='ce-fields' disabled={disabled}>
        {groups.map((group) => (
          <section key={group.key} className='ce-minw0'>
            <Group justify='space-between' gap='sm' wrap='nowrap' mb='xs'>
              <Text fw={600} truncate>
                {group.label}
              </Text>
              <Badge size='sm' variant='light' className='ce-shrink0'>
                {group.fields.length}
              </Badge>
            </Group>
            <Divider mb='md' />
            <div className='ce-group-body'>
              {BLOCKS.map(({ kind, className }) => {
                const fields = group.fields.filter((field) => fieldBlock(field) === kind);
                if (fields.length === 0) {
                  return null;
                }

                return (
                  <div key={kind} className={className}>
                    {fields.map((field) => (
                      <ConfigFieldEditor key={field.id} field={field} setFieldValue={setFieldValue} values={values} />
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </fieldset>
    </ScrollArea>
  );
}

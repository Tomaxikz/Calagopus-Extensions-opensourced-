import Button from '@/elements/buttons/Button.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import { hasPartLabel } from '../../parts/fileTools.ts';
import { type Part, useParts } from '../../sdk/parts.tsx';

export default function PartTextMenu({
  part,
  label,
  onChoose,
}: {
  part: Part<string>;
  label: string;
  onChoose: (text: string) => void;
}) {
  const choices = useParts(window.extensionContext, part).filter(hasPartLabel);
  if (!choices.length) {
    return null;
  }

  return (
    <Menu position='bottom-start' returnFocus={false}>
      <Menu.Target>
        <Button size='compact-xs' variant='subtle'>
          {label}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        {choices.map(({ id, label, value }) => (
          <Menu.Item key={id} onClick={() => onChoose(value)}>
            {label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

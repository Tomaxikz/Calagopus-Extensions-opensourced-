import Card from '@/elements/data-display/Card.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Text from '@/elements/typography/Text.tsx';
import { IMPORT_PANEL } from '../../parts.ts';
import { PartBoundary, useParts } from '../../sdk/parts.tsx';

export default function ImportPanels({ serverUuid }: { serverUuid: string }) {
  const panels = useParts(window.extensionContext, IMPORT_PANEL);

  return panels.map(({ id, label, value: { component: Panel } }) => (
    <PartBoundary key={id}>
      <Card px='lg' py='lg'>
        <Stack gap='md'>
          <Text fw={600} size='md'>
            {label}
          </Text>
          <Panel serverUuid={serverUuid} />
        </Stack>
      </Card>
    </PartBoundary>
  ));
}

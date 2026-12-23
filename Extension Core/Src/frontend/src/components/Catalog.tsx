import { Anchor, Text, Title } from '@mantine/core';
import Card from '@/elements/data-display/Card.tsx';
import { catalog } from '../catalog.ts';

export function Catalog() {
  return (
    <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-3'>
      {catalog.map((item) => (
        <Card key={item.id} px='lg' py='md'>
          <div className='flex h-full flex-col gap-1'>
            <Title order={5}>{item.name}</Title>
            <Text size='sm'>{item.description}</Text>
            <Text size='xs' c='dimmed' className='mt-auto pt-2'>
              Needs {item.permissions}
            </Text>
            {item.source && (
              <Anchor size='sm' href={item.source} target='_blank' rel='noreferrer'>
                Source and releases
              </Anchor>
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}

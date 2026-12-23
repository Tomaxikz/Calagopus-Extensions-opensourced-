import { faCircleNodes, faHouse, faPuzzlePiece } from '@fortawesome/free-solid-svg-icons';
import AdminContentContainer from '@/elements/containers/AdminContentContainer.tsx';
import SubNavigation from '@/elements/navigation/SubNavigation.tsx';
import type { PartRegistry } from '../partRegistry.ts';
import type { Registration } from '../sdk/contract.ts';
import { managerPath, managerTitle } from '../routes.tsx';
import { Catalog } from './Catalog.tsx';
import { Compatibility } from './Compatibility.tsx';
import { Home } from './Home.tsx';

interface ManagerProps {
  entries: Registration[];
  enabled: boolean;
  parts: PartRegistry;
}

export function Manager({ entries, enabled, parts }: ManagerProps) {
  return (
    <AdminContentContainer title={managerTitle}>
      <SubNavigation
        baseUrl={'/admin' + managerPath}
        items={[
          {
            name: 'Home',
            path: '/',
            icon: faHouse,
            element: <Home entries={entries} enabled={enabled} />,
          },
          {
            name: 'Compatibility',
            path: '/compatibility',
            icon: faCircleNodes,
            element: <Compatibility entries={entries} parts={parts} />,
          },
          { name: 'Catalog', path: '/catalog', icon: faPuzzlePiece, element: <Catalog /> },
          ...entries.map(({ slug, name, component: Page, permission, icon }) => ({
            name,
            path: '/' + slug,
            icon: icon ?? faPuzzlePiece,
            permission,
            element: <Page />,
          })),
        ]}
      />
    </AdminContentContainer>
  );
}

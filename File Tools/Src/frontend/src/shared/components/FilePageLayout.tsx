import { type ReactNode, useEffect } from 'react';
import ServerContentContainer from '@/elements/containers/ServerContentContainer.tsx';
import Title from '@/elements/typography/Title.tsx';
import FileBreadcrumbs from '@/pages/server/files/FileBreadcrumbs.tsx';
import { useFileManager } from '@/providers/FileManagerProvider.tsx';

export default function FilePageLayout({
  title,
  directory,
  path,
  action,
  children,
}: {
  title: string;
  directory: string;
  path: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const setBrowsingDirectory = useFileManager((state) => state.setBrowsingDirectory);
  useEffect(() => {
    setBrowsingDirectory(directory);
  }, [directory, setBrowsingDirectory]);

  return (
    <ServerContentContainer
      hideTitleComponent
      fullscreen
      title={title}
      registry={window.extensionContext.extensionRegistry.pages.server.files.editorContainer}
    >
      <div className='flex flex-wrap justify-between items-center gap-2 lg:pt-6 px-4 lg:px-6 lg:pb-0'>
        <Title className='truncate! min-w-0 text-lg! sm:text-[2.125rem]!'>{title}</Title>
        {action}
      </div>
      <div className='flex justify-between w-full py-2 lg:py-4'>
        <FileBreadcrumbs inFileEditor path={path} />
      </div>
      {children}
    </ServerContentContainer>
  );
}

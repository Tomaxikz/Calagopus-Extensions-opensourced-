import { Group, Stack, Text } from '@mantine/core';
import { useRef, useState } from 'react';
import addExtension from '@/api/admin/extensions/manage/addExtension.ts';
import rebuildExtensions from '@/api/admin/extensions/manage/rebuildExtensions.ts';
import { axiosInstance, httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Alert from '@/elements/feedback/Alert.tsx';

const CORE_ARCHIVE_NAME = 'dev_tomaxikz_extensioncore.c7s.zip';

interface CoreInstallButtonProps {
  label: string;
  packageName: string;
  expectedVersion?: string;
  onStaged: () => void;
}

type InstallState =
  | { phase: 'ready' }
  | { phase: 'license'; file: File; terms: string }
  | { phase: 'retry' }
  | { phase: 'queued'; buildId: number };

async function downloadArchive(packageName: string, expectedVersion?: string) {
  const response = await axiosInstance.get<Blob>(
    `/api/admin/extensions/${encodeURIComponent(packageName)}/core-archive`,
    { responseType: 'blob' },
  );

  if (expectedVersion && response.headers['x-core-version'] !== expectedVersion) {
    throw new Error('The Core release changed. Check for updates again.');
  }

  return new File([response.data], CORE_ARCHIVE_NAME, { type: 'application/zip' });
}

export function CoreInstallButton({ label, packageName, expectedVersion, onStaged }: CoreInstallButtonProps) {
  const [state, setState] = useState<InstallState>({ phase: 'ready' });
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');

  // A ref blocks double-clicks before the button renders its loading state.
  const inFlightRef = useRef(false);

  async function queueRebuild() {
    setProgress('Queuing rebuild');

    try {
      const { buildId } = await rebuildExtensions(false);
      setState({ phase: 'queued', buildId });
    } catch (err) {
      // The upload succeeded. A retry only needs to queue the rebuild.
      setState({ phase: 'retry' });
      throw err;
    }

    onStaged();
  }

  async function uploadArchive(file: File, acceptLicense: boolean) {
    setProgress('Uploading Core archive');

    const result = await addExtension(file, acceptLicense);
    if (result.needsLicenseAcceptance) {
      const terms = result.extension.metadataToml.licenseText ?? 'Review the release license.';
      setState({ phase: 'license', file, terms });
      return;
    }

    await queueRebuild();
  }

  async function handleInstall() {
    if (inFlightRef.current || state.phase === 'queued') {
      return;
    }

    inFlightRef.current = true;
    setError('');

    try {
      switch (state.phase) {
        case 'ready': {
          setProgress('Downloading Core archive');
          const file = await downloadArchive(packageName, expectedVersion);
          await uploadArchive(file, false);
          break;
        }
        case 'license':
          await uploadArchive(state.file, true);
          break;
        case 'retry':
          await queueRebuild();
          break;
      }
    } catch (err) {
      setError(httpErrorToHuman(err));
    } finally {
      inFlightRef.current = false;
      setProgress('');
    }
  }

  function handleCancelReview() {
    setState({ phase: 'ready' });
    setError('');
  }

  if (state.phase === 'queued') {
    return (
      <Text size='sm' c='teal' role='status'>
        Rebuild #{state.buildId} queued
      </Text>
    );
  }

  let action = label;

  if (state.phase === 'license') {
    action = 'Accept license and rebuild';
  }
  if (state.phase === 'retry') {
    action = 'Retry panel rebuild';
  }

  return (
    <Stack gap='xs' maw='100%'>
      {state.phase === 'license' && (
        <Alert title='Release license' color='gray'>
          <Text size='sm' className='max-h-48 overflow-auto whitespace-pre-wrap break-words' tabIndex={0}>
            {state.terms}
          </Text>
        </Alert>
      )}
      {error && (
        <Alert color='red' title={state.phase === 'retry' ? 'Core uploaded, rebuild failed' : 'Installation failed'}>
          {error}
        </Alert>
      )}
      <Group gap='xs'>
        <Button size='xs' loading={!!progress} onClick={handleInstall}>
          {action}
        </Button>
        {state.phase === 'license' && (
          <Button size='xs' variant='subtle' disabled={!!progress} onClick={handleCancelReview}>
            Cancel
          </Button>
        )}
      </Group>
      {progress && (
        <Text size='xs' c='dimmed' role='status'>
          {progress}
        </Text>
      )}
    </Stack>
  );
}

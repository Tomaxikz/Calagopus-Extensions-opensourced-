import { Button, Text } from '@mantine/core';
import { useRef, useState } from 'react';
import addExtension from '@/api/admin/extensions/manage/addExtension.ts';
import rebuildExtensions from '@/api/admin/extensions/manage/rebuildExtensions.ts';
import { axiosInstance, httpErrorToHuman } from '@/api/axios.ts';

export function CoreInstallButton({
  label,
  packageName,
  expectedVersion,
  onStaged,
}: {
  label: string;
  packageName: string;
  expectedVersion?: string;
  onStaged: () => void;
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [license, setLicense] = useState<{ file: File; text: string } | null>(null);
  const [uploaded, setUploaded] = useState(false);
  const [queued, setQueued] = useState(false);

  async function install() {
    if (lock.current || queued) {
      return;
    }

    lock.current = true;
    setBusy(true);
    let staged = uploaded;

    try {
      if (!staged) {
        let file = license?.file;
        if (!file) {
          setMessage('Downloading Extension Core on the panel…');
          const response = await axiosInstance.get<Blob>(
            '/api/admin/extensions/' + encodeURIComponent(packageName) + '/core-archive',
            { responseType: 'blob' },
          );
          if (expectedVersion && response.headers['x-core-version'] !== expectedVersion) {
            throw new Error('A different Core release is now available. Refresh the update check.');
          }

          file = new File([response.data], 'dev_tomaxikz_extensioncore.c7s.zip', { type: 'application/zip' });
        }

        setMessage('Uploading the verified archive…');
        const result = await addExtension(file, !!license);
        if (result.needsLicenseAcceptance) {
          setLicense({ file, text: result.extension.metadataToml.licenseText ?? 'Review the release license.' });
          setMessage('');
          return;
        }

        staged = true;
        setUploaded(true);
        setLicense(null);
      }

      setMessage('Starting the panel rebuild…');
      const build = await rebuildExtensions(false);
      setQueued(true);
      setMessage('Panel rebuild queued (#' + build.buildId + ').');
      onStaged();
    } catch (err) {
      setMessage((staged ? 'Core was uploaded. Rebuild request failed. ' : '') + httpErrorToHuman(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {license && <Text style={{ whiteSpace: 'pre-wrap' }}>{license.text}</Text>}
      <Button w='fit-content' loading={busy} disabled={queued} onClick={() => void install()}>
        {queued ? 'Rebuild queued' : uploaded ? 'Retry panel rebuild' : license ? 'Accept license and rebuild' : label}
      </Button>
      {license && (
        <Button
          disabled={busy}
          variant='subtle'
          onClick={() => {
            setLicense(null);
            setMessage('');
          }}
        >
          Cancel
        </Button>
      )}
      {message && <Text role='status'>{message}</Text>}
    </>
  );
}

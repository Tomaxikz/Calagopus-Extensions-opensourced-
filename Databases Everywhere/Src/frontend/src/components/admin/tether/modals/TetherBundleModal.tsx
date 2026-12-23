import { faDownload, faKey } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import CopyOnClick from '@/elements/CopyOnClick.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import Code from '@/elements/typography/Code.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { TetherBundle, TetherNode } from '../../../../api/contracts/tetherSchemas.ts';
import { dbevQueryKeys } from '../../../../api/queryKeys.ts';
import { getTetherYaml, issueTetherBundle } from '../../../../api/tether.ts';
import translations from '../../../../translations.ts';

function download(name: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/x-pem-file' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

const baseName = (path: string) => path.split('/').pop() ?? path;

export default function TetherBundleModal({
  node,
  hasAuthority,
  canUpdate,
  onClose,
  onIssued,
}: {
  node: TetherNode;
  hasAuthority: boolean;
  canUpdate: boolean;
  onClose: () => void;
  onIssued: () => void;
}) {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  // The private key exists only here, in memory, until the modal closes.
  const [bundle, setBundle] = useState<TetherBundle | null>(null);
  const [issuing, setIssuing] = useState(false);

  const yaml = useQuery({
    queryKey: dbevQueryKeys.adminTetherYaml(node.uuid),
    queryFn: () => getTetherYaml(node.uuid),
    enabled: bundle === null,
    gcTime: 0,
    retry: false,
  });

  const issue = async () => {
    if (issuing || !canUpdate) {
      return;
    }
    setIssuing(true);
    try {
      setBundle(await issueTetherBundle(node.uuid));
      addToast(t('tether.bundle.issued', {}), 'success');
      onIssued();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setIssuing(false);
    }
  };

  const shownYaml = bundle?.yaml ?? yaml.data;

  return (
    <Modal opened onClose={onClose} size='xl' title={t('tether.bundle.title', { node: node.name })}>
      <Stack>
        <Text size='sm' c='dimmed'>
          {t('tether.bundle.yamlDescription', {})}
        </Text>
        <div>
          <Text size='xs' fw={600} c='dimmed' mb={4}>
            {t('tether.bundle.yamlTitle', {})}
          </Text>
          {yaml.isPending && !bundle ? (
            <Spinner.Centered />
          ) : yaml.error && !bundle ? (
            <Alert color='red'>{httpErrorToHuman(yaml.error)}</Alert>
          ) : (
            <CopyOnClick content={shownYaml ?? ''} className='block w-full text-left'>
              <Code block className='whitespace-pre-wrap break-all max-h-[40vh] overflow-auto'>
                {shownYaml}
              </Code>
            </CopyOnClick>
          )}
        </div>

        <Card px='lg' py='md'>
          <Stack gap='sm'>
            {!hasAuthority ? (
              <Text size='sm' c='dimmed'>
                {t('tether.bundle.needsAuthority', {})}
              </Text>
            ) : bundle ? (
              <>
                <Alert color='yellow'>{t('tether.bundle.keyOnce', {})}</Alert>
                {[
                  { path: bundle.ca_path, contents: bundle.ca_pem },
                  { path: bundle.cert_path, contents: bundle.cert_pem },
                  { path: bundle.key_path, contents: bundle.key_pem },
                ].map((file) => (
                  <Group key={file.path} justify='space-between' wrap='nowrap'>
                    <Text size='xs' ff='monospace' className='truncate'>
                      {file.path}
                    </Text>
                    <Button
                      size='xs'
                      variant='default'
                      leftSection={<FontAwesomeIcon icon={faDownload} />}
                      onClick={() => download(baseName(file.path), file.contents)}
                    >
                      {t('tether.bundle.download', { file: baseName(file.path) })}
                    </Button>
                  </Group>
                ))}
              </>
            ) : (
              <>
                <Text size='sm' c='dimmed'>
                  {t('tether.bundle.issueDescription', {})}
                </Text>
                {canUpdate && (
                  <div>
                    <Button
                      leftSection={<FontAwesomeIcon icon={faKey} />}
                      loading={issuing}
                      disabled={Boolean(yaml.error)}
                      onClick={() => void issue()}
                    >
                      {node.bundle_issued_at ? t('tether.bundle.reissue', {}) : t('tether.bundle.issue', {})}
                    </Button>
                  </div>
                )}
              </>
            )}
          </Stack>
        </Card>
      </Stack>
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('common.close', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

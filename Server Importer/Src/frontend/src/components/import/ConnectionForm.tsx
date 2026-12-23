import { Grid } from '@mantine/core';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import PasswordInput from '@/elements/input/PasswordInput.tsx';
import Select from '@/elements/input/Select.tsx';
import TextArea from '@/elements/input/TextArea.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Code from '@/elements/typography/Code.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { AuthMethod, Protocol, TestResult } from '../../api/importer.ts';
import type { ConnState } from '../../types/importer.ts';
import { connectionTestMessage, DEFAULT_PORTS, normalizeHost } from '../../lib/connection.ts';

function getFingerprintToPin(value: ConnState, testResult: TestResult | null) {
  const fingerprint = testResult?.fingerprint;

  if (value.protocol === 'ftp' || !testResult?.ok || !fingerprint) {
    return null;
  }

  return fingerprint !== value.fingerprint ? fingerprint : null;
}

export default function ConnectionForm({
  value,
  onChange,
  testResult,
  canTest,
  testing,
  onTest,
  onPin,
}: {
  value: ConnState;
  onChange: (patch: Partial<ConnState>) => void;
  testResult: TestResult | null;
  canTest: boolean;
  testing: boolean;
  onTest: () => void;
  onPin: (fingerprint: string) => void;
}) {
  const ftp = value.protocol === 'ftp';
  const fingerprintToPin = getFingerprintToPin(value, testResult);

  const normalizeHostOnBlur = () => {
    const normalized = normalizeHost(value);

    if (normalized !== value) {
      onChange({
        host: normalized.host,
        protocol: normalized.protocol,
        port: normalized.port,
      });
    }
  };

  return (
    <Stack gap='md' style={{ flex: 1 }}>
      <Grid gap='sm'>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Select
            label='Protocol'
            data={[
              { value: 'sftp', label: 'SFTP' },
              { value: 'ftp', label: 'FTP' },
              { value: 'scp', label: 'SCP' },
            ]}
            value={value.protocol}
            onChange={(protocol) => protocol && onChange({ protocol: protocol as Protocol })}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Select
            label='Authentication'
            disabled={ftp}
            data={[
              { value: 'password', label: 'Password' },
              { value: 'ssh_key', label: 'SSH key' },
            ]}
            value={value.authMethod}
            onChange={(authMethod) => authMethod && onChange({ authMethod: authMethod as AuthMethod })}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 8 }}>
          <TextInput
            label='Host'
            placeholder='example.com or sftp://example.com:22'
            value={value.host}
            onBlur={normalizeHostOnBlur}
            onChange={(e) => onChange({ host: e.currentTarget.value })}
            autoComplete='off'
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 4 }}>
          <NumberInput
            label='Port'
            value={value.port}
            min={1}
            max={65535}
            allowDecimal={false}
            allowNegative={false}
            onChange={(port) => onChange({ port: typeof port === 'number' ? port : DEFAULT_PORTS[value.protocol] })}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <TextInput
            label='Username'
            value={value.username}
            onChange={(e) => onChange({ username: e.currentTarget.value })}
            autoComplete='off'
          />
        </Grid.Col>
        {value.authMethod === 'password' ? (
          <Grid.Col span={{ base: 12, sm: 6 }}>
            <PasswordInput
              label='Password'
              placeholder={value.hasPassword ? 'Saved password' : undefined}
              value={value.password}
              onChange={(e) => onChange({ password: e.currentTarget.value })}
              autoComplete='new-password'
            />
          </Grid.Col>
        ) : (
          <>
            <Grid.Col span={{ base: 12, sm: 6 }}>
              <PasswordInput
                label='Key passphrase'
                placeholder={value.hasPassphrase ? 'Saved passphrase' : undefined}
                value={value.passphrase}
                onChange={(e) => onChange({ passphrase: e.currentTarget.value })}
                autoComplete='new-password'
              />
            </Grid.Col>
            <Grid.Col span={12}>
              <TextArea
                label='Private key'
                rows={4}
                placeholder={value.hasSshKey ? 'Saved private key' : '-----BEGIN OPENSSH PRIVATE KEY-----'}
                value={value.sshKey}
                onChange={(e) => onChange({ sshKey: e.currentTarget.value })}
                autoComplete='off'
                spellCheck={false}
              />
            </Grid.Col>
          </>
        )}
      </Grid>
      {ftp && (
        <Text size='xs' c='dimmed'>
          FTP is unencrypted and cannot verify the host. Links are skipped, files are checked by size and the server
          cannot be wiped.
        </Text>
      )}
      <Group align='center' gap='sm' wrap='wrap' mt='auto' pt='xs'>
        <Button variant='default' disabled={!canTest} loading={testing} onClick={onTest}>
          Test connection
        </Button>
        {testResult && (
          <Group gap='xs' wrap='wrap' style={{ minWidth: 0 }}>
            <Badge color={testResult.ok ? 'green' : 'red'}>{testResult.ok ? 'Connected' : 'Failed'}</Badge>
            <Text size='sm' c='dimmed'>
              {connectionTestMessage(testResult)}
            </Text>
            {fingerprintToPin && (
              <Group gap='xs' wrap='nowrap' style={{ maxWidth: '100%' }}>
                <Code style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {fingerprintToPin}
                </Code>
                <Button variant='light' size='compact-sm' onClick={() => onPin(fingerprintToPin)}>
                  Pin
                </Button>
              </Group>
            )}
          </Group>
        )}
      </Group>
    </Stack>
  );
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Switch from '@/elements/input/Switch.tsx';
import { useAdminCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { subwaySurfersSettingsQuery, updateSubwaySurfersSettings } from '../api/settings.ts';
import { useExtTranslations } from '../translations.ts';

export function SubwaySurfersSettingsPage() {
  const { t: tExt } = useExtTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const canManage = useAdminCan('extensions.manage');

  const settingsQuery = useQuery(subwaySurfersSettingsQuery);
  const [draftEnabled, setDraftEnabled] = useState<boolean | null>(null);

  const savedSettings = settingsQuery.data;
  const enabled = draftEnabled ?? savedSettings?.enabled ?? true;

  const saveSettings = useMutation({
    mutationFn: updateSubwaySurfersSettings,

    onSuccess: async (settings) => {
      // An earlier background read can finish after the write and restart the player.
      const { queryKey } = subwaySurfersSettingsQuery;
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, settings);
      setDraftEnabled(null);

      addToast(tExt('toast.saved', {}), 'success');
    },

    onError: (error) => addToast(tExt('toast.saveFailed', { reason: httpErrorToHuman(error) }), 'error'),
  });

  const controlsDisabled = !canManage || settingsQuery.isPending || saveSettings.isPending;

  function canSave() {
    if (controlsDisabled) {
      return false;
    }
    if (!savedSettings) {
      // Saving the draft is still possible after a failed read.
      return true;
    }

    return enabled !== savedSettings.enabled;
  }

  return (
    <Card className='mt-4 max-w-xl'>
      <div className='flex flex-col gap-4'>
        <div>
          <h2 className='text-lg font-medium'>{tExt('pages.admin.settings.title', {})}</h2>
          <p className='mt-1 text-sm text-(--mantine-color-dimmed)'>{tExt('pages.admin.settings.description', {})}</p>
        </div>

        {settingsQuery.isError && (
          <p role='alert' className='whitespace-pre-line'>
            {tExt('pages.admin.settings.loadFailed', { reason: httpErrorToHuman(settingsQuery.error) })}
          </p>
        )}

        <Switch
          checked={enabled}
          description={tExt(
            canManage ? 'pages.admin.settings.enabledDescription' : 'pages.admin.settings.readOnly',
            {},
          )}
          disabled={controlsDisabled}
          label={tExt('pages.admin.settings.enabledLabel', {})}
          onChange={(event) => {
            const checked = event.currentTarget.checked;
            setDraftEnabled(checked === savedSettings?.enabled ? null : checked);
          }}
        />

        <div className='flex justify-end'>
          <Button
            disabled={!canSave()}
            loading={saveSettings.isPending}
            onClick={() => saveSettings.mutate({ enabled })}
          >
            {tExt(saveSettings.isPending ? 'button.saving' : 'button.save', {})}
          </Button>
        </div>
      </div>
    </Card>
  );
}

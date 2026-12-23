import Select from '@/elements/input/Select.tsx';
import { useFileManagerApi } from '@/stores/fileManager.ts';
import { type IconPack, iconPacks } from '../../../shared/api/settings.ts';
import { preloadActivePack, useFileToolsStore } from '../../../shared/stores/settings.ts';
import { useExtTranslations } from '../../../translations.ts';

export default function UserIconPackSetting() {
  const { t } = useExtTranslations();
  const fileManager = useFileManagerApi();
  const allowed = useFileToolsStore((state) => state.settings.icons.allow_user_choice && state.settings.features.icons);
  const adminPack = useFileToolsStore((state) => state.settings.icons.pack);
  const userPack = useFileToolsStore((state) => state.userPack);
  const setUserPack = useFileToolsStore((state) => state.setUserPack);

  if (!allowed) {
    return null;
  }

  return (
    <Select
      label={t('icons.userPack', {})}
      value={userPack ?? 'inherit'}
      comboboxProps={{ withinPortal: false }}
      data={[
        { value: 'inherit', label: t('icons.inherit', { pack: t(`icons.packs.${adminPack}`, {}) }) },
        ...iconPacks.map((pack) => ({ value: pack, label: t(`icons.packs.${pack}`, {}) })),
      ]}
      onChange={(value) => {
        setUserPack(!value || value === 'inherit' ? null : (value as IconPack));
        preloadActivePack().then(() => {
          const { browsingEntries, setBrowsingEntries } = fileManager.getState();
          setBrowsingEntries({ ...browsingEntries, data: browsingEntries.data.map((entry) => ({ ...entry })) });
        });
      }}
    />
  );
}

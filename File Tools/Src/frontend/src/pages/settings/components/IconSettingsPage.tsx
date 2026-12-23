import { faFolderTree, faIcons, faPlus, faTrash, faWandMagicSparkles } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { ColorInput, Group } from '@mantine/core';
import classNames from 'classnames';
import { useEffect, useMemo, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useAdminCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import {
  type FileToolsSettings,
  type FolderStyle,
  folderStyles,
  getAdminSettings,
  type IconPack,
  type IconRule,
  type ItemStyle,
  iconPacks,
  itemStyles,
} from '../../../shared/api/settings.ts';
import { findIconChoice, iconChoices } from '../../../shared/icons/catalog.ts';
import { isVendorPack, loadPack, packAttribution, usePackStore, vendorPacks } from '../../../shared/icons/packs.ts';
import { saveAdminSettings } from '../../../shared/stores/settings.ts';
import { useExtTranslations } from '../../../translations.ts';
import GitSettingsCard from '../../git/components/GitSettingsCard.tsx';
import FeatureSettingsCard from './FeatureSettingsCard.tsx';
import { IconPreviewList, IconStrip } from './IconPreview.tsx';

const choiceData = iconChoices.map((choice) => ({ value: choice.key, label: choice.label }));

export default function IconSettingsPage() {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const canUpdate = useAdminCan('settings.update');
  const [settings, setSettings] = useState<FileToolsSettings | null>(null);
  const [saving, setSaving] = useState(false);
  usePackStore((state) => state.loaded);

  useEffect(() => {
    vendorPacks.forEach(loadPack);
  }, []);

  useEffect(() => {
    getAdminSettings()
      .then(setSettings)
      .catch((error) => addToast(httpErrorToHuman(error), 'error'));
  }, []);

  const icons = settings?.icons;
  const setIcons = (patch: Partial<FileToolsSettings['icons']>) =>
    setSettings((current) => (current ? { ...current, icons: { ...current.icons, ...patch } } : current));

  const setGit = (patch: Partial<FileToolsSettings['git']>) =>
    setSettings((current) => (current ? { ...current, git: { ...current.git, ...patch } } : current));

  const setFeatures = (patch: Partial<FileToolsSettings['features']>) =>
    setSettings((current) => (current ? { ...current, features: { ...current.features, ...patch } } : current));

  const rulesValid = useMemo(() => {
    if (!icons) {
      return true;
    }

    return icons.rules.every(({ pattern, icon }) => pattern.trim() && findIconChoice(icon));
  }, [icons]);

  if (!settings || !icons) {
    return <Spinner.Centered />;
  }

  const setRule = (index: number, patch: Partial<IconRule>) =>
    setIcons({ rules: icons.rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)) });

  const addRule = () => {
    const rule: IconRule = { pattern: '', icon: 'file-code', color: null, folder: false };
    setIcons({ rules: [...icons.rules, rule] });
  };

  const save = async () => {
    setSaving(true);

    try {
      const rules = icons.rules.map((rule) => ({ ...rule, pattern: rule.pattern.trim() }));
      const saved = await saveAdminSettings({ ...settings, icons: { ...icons, rules } });

      setSettings(saved);
      addToast(t('icons.saved', {}), 'success');
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className='ft-icon-settings'>
      <FeatureSettingsCard
        value={settings.features}
        gitEnabled={settings.git.enabled}
        canUpdate={canUpdate}
        onChange={setFeatures}
        onGitChange={(enabled) => setGit({ enabled })}
      />

      <TitleCard title={t('icons.pack', {})} icon={<FontAwesomeIcon icon={faIcons} />}>
        <Text size='sm' c='dimmed' mb='md'>
          {t('icons.description', {})}
        </Text>
        <div className='ft-pack-grid'>
          {iconPacks.map((pack: IconPack) => (
            <button
              key={pack}
              type='button'
              disabled={!canUpdate}
              className={classNames('ft-pack-card', icons.pack === pack && 'ft-pack-card-active')}
              onClick={() => setIcons({ pack })}
            >
              <span className='ft-pack-name'>{t(`icons.packs.${pack}`, {})}</span>
              <span className='ft-pack-description'>{t(`icons.packDescriptions.${pack}`, {})}</span>
              <IconStrip pack={pack} icons={{ ...icons, rules: [] }} />
              {isVendorPack(pack) && packAttribution(pack) && (
                <span className='ft-pack-credit'>{packAttribution(pack)}</span>
              )}
            </button>
          ))}
        </div>

        <Group mt='lg' gap='xl' align='flex-start'>
          <Switch
            label={t('icons.folderIcons', {})}
            description={t('icons.folderIconsDescription', {})}
            checked={icons.folder_icons}
            disabled={!canUpdate}
            onChange={(e) => setIcons({ folder_icons: e.currentTarget.checked })}
          />
          <Switch
            label={t('icons.allowUserChoice', {})}
            description={t('icons.allowUserChoiceDescription', {})}
            checked={icons.allow_user_choice}
            disabled={!canUpdate}
            onChange={(e) => setIcons({ allow_user_choice: e.currentTarget.checked })}
          />
        </Group>

        <div className='ft-icon-options'>
          <div>
            <Text size='sm' fw={500}>
              {t('icons.folderStyle', {})}
            </Text>
            <Text size='xs' c='dimmed' mb={6}>
              {t('icons.folderStyleDescription', {})}
            </Text>
            <SegmentedControl
              disabled={!canUpdate || !icons.folder_icons}
              value={icons.folder_style}
              onChange={(value) => setIcons({ folder_style: value as FolderStyle })}
              data={folderStyles.map((style) => ({ value: style, label: t(`icons.folderStyles.${style}`, {}) }))}
            />
          </div>
          <div>
            <Text size='sm' fw={500}>
              {t('icons.itemStyle', {})}
            </Text>
            <Text size='xs' c='dimmed' mb={6}>
              {t('icons.itemStyleDescription', {})}
            </Text>
            <SegmentedControl
              disabled={!canUpdate}
              value={icons.item_style}
              onChange={(value) => setIcons({ item_style: value as ItemStyle })}
              data={itemStyles.map((style) => ({ value: style, label: t(`icons.itemStyles.${style}`, {}) }))}
            />
          </div>
        </div>
      </TitleCard>

      <div className='ft-icon-settings-columns'>
        <TitleCard title={t('icons.rules', {})} icon={<FontAwesomeIcon icon={faWandMagicSparkles} />}>
          <Text size='sm' c='dimmed' mb='md'>
            {t('icons.rulesDescription', {})}
          </Text>

          {icons.rules.length === 0 && (
            <Text size='sm' c='dimmed' mb='md'>
              {t('icons.noRules', {})}
            </Text>
          )}

          <div className='ft-rules'>
            {icons.rules.map((rule, index) => {
              const choice = findIconChoice(rule.icon);
              return (
                <div key={index} className='ft-rule'>
                  <TextInput
                    className='ft-rule-pattern'
                    aria-label={t('icons.pattern', {})}
                    placeholder={rule.folder ? 'world_*' : '.yml'}
                    value={rule.pattern}
                    disabled={!canUpdate}
                    error={!rule.pattern.trim()}
                    onChange={(e) => setRule(index, { pattern: e.currentTarget.value })}
                  />
                  <Select
                    className='ft-rule-icon'
                    aria-label={t('icons.icon', {})}
                    searchable
                    data={choiceData}
                    value={rule.icon}
                    disabled={!canUpdate}
                    leftSection={
                      choice ? (
                        <FontAwesomeIcon icon={choice.icon} style={rule.color ? { color: rule.color } : undefined} />
                      ) : undefined
                    }
                    renderOption={({ option }) => {
                      const optionChoice = findIconChoice(option.value);
                      return (
                        <Group gap='xs' wrap='nowrap'>
                          {optionChoice && <FontAwesomeIcon fixedWidth icon={optionChoice.icon} />}
                          <span>{option.label}</span>
                        </Group>
                      );
                    }}
                    onChange={(value) => value && setRule(index, { icon: value })}
                  />
                  <ColorInput
                    className='ft-rule-color'
                    aria-label={t('icons.color', {})}
                    placeholder={t('icons.color', {})}
                    format='hex'
                    value={rule.color ?? ''}
                    disabled={!canUpdate}
                    onChange={(value) => setRule(index, { color: /^#[0-9a-fA-F]{6}$/.test(value) ? value : null })}
                  />
                  <Tooltip label={t('icons.folder', {})}>
                    <ActionIcon
                      size='lg'
                      variant={rule.folder ? 'light' : 'default'}
                      disabled={!canUpdate}
                      onClick={() => setRule(index, { folder: !rule.folder })}
                    >
                      <FontAwesomeIcon icon={faFolderTree} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={t('icons.removeRule', {})}>
                    <ActionIcon
                      size='lg'
                      color='red'
                      variant='light'
                      disabled={!canUpdate}
                      onClick={() => setIcons({ rules: icons.rules.filter((_, i) => i !== index) })}
                    >
                      <FontAwesomeIcon icon={faTrash} />
                    </ActionIcon>
                  </Tooltip>
                </div>
              );
            })}
          </div>

          <Button
            mt='md'
            variant='default'
            leftSection={<FontAwesomeIcon icon={faPlus} />}
            disabled={!canUpdate || icons.rules.length >= 200}
            onClick={addRule}
          >
            {t('icons.addRule', {})}
          </Button>
        </TitleCard>

        <TitleCard title={t('icons.preview', {})} icon={<FontAwesomeIcon icon={faIcons} />}>
          <IconPreviewList pack={icons.pack} icons={icons} />
        </TitleCard>
      </div>

      <GitSettingsCard value={settings.git} canUpdate={canUpdate} onChange={setGit} />

      {canUpdate && (
        <Group justify='flex-end'>
          <Button loading={saving} disabled={!rulesValid} onClick={save}>
            {t('icons.save', {})}
          </Button>
        </Group>
      )}
    </div>
  );
}

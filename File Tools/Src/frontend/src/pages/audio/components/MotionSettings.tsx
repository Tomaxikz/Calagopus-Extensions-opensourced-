import { faWandMagicSparkles } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Slider } from '@mantine/core';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Switch from '@/elements/input/Switch.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { MOTION_MODES } from '../lib/motionRender.ts';
import { useMotionSettings } from '../lib/motionSettings.ts';

export default function MotionSettings() {
  const { t } = useExtTranslations();
  const options = useMotionSettings((store) => store.options);
  const update = useMotionSettings((store) => store.update);

  return (
    <Popover position='top' withArrow shadow='md' width={280}>
      <Popover.Target>
        <Tooltip label={t('audio.motion.title', {})}>
          <ActionIcon
            variant={options.mode === 'bars' ? 'subtle' : 'light'}
            color={options.mode === 'bars' ? 'gray' : undefined}
            size='lg'
          >
            <FontAwesomeIcon icon={faWandMagicSparkles} />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown>
        <Text size='xs' c='dimmed' mb={6}>
          {t('audio.motion.style', {})}
        </Text>
        <div className='ft-motion-modes'>
          {MOTION_MODES.map((mode) => (
            <Button
              key={mode}
              size='compact-xs'
              variant={options.mode === mode ? 'filled' : 'default'}
              onClick={() => update({ mode })}
            >
              {t(`audio.motion.modes.${mode}`, {})}
            </Button>
          ))}
        </div>
        <Text size='xs' c='dimmed' mt='sm' mb={6}>
          {t('audio.motion.intensity', {})} · {Math.round(options.intensity * 100)}%
        </Text>
        <Slider
          size='sm'
          min={0.4}
          max={1.6}
          step={0.05}
          value={options.intensity}
          label={(value) => `${Math.round(value * 100)}%`}
          onChange={(intensity) => update({ intensity })}
        />
        <div className='ft-motion-switches'>
          <Switch
            size='xs'
            label={t('audio.motion.dropEffects', {})}
            checked={options.dropEffects}
            onChange={(e) => update({ dropEffects: e.currentTarget.checked })}
          />
          <Switch
            size='xs'
            label={t('audio.motion.beatZoom', {})}
            checked={options.beatZoom}
            onChange={(e) => update({ beatZoom: e.currentTarget.checked })}
          />
          <Switch
            size='xs'
            label={t('audio.motion.beatNotes', {})}
            checked={options.beatNotes}
            onChange={(e) => update({ beatNotes: e.currentTarget.checked })}
          />
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}

import { faStar } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { MouseEvent } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { useExtTranslations } from '../translations.ts';

interface Props {
  className?: string;
  file: string;
  favorite: boolean;
  onToggle: (file: string, event?: MouseEvent) => void;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}

export default function FavoriteFileButton({ className, favorite, file, onToggle, size }: Props) {
  const { t } = useExtTranslations();

  return (
    <Tooltip label={favorite ? t('button.unfavorite', {}) : t('button.favorite', {})}>
      <ActionIcon
        className={className}
        size={size}
        variant='subtle'
        color={favorite ? 'yellow' : 'gray'}
        onClick={(event) => onToggle(file, event)}
      >
        <FontAwesomeIcon icon={faStar} />
      </ActionIcon>
    </Tooltip>
  );
}

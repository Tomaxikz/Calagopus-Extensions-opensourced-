import {
  faArrowPointer,
  faArrowRightLong,
  faArrowsRotate,
  faCrop,
  faEraser,
  faEyeDropper,
  faEyeSlash,
  faFont,
  faHand,
  faObjectGroup,
  faPaintbrush,
  faRing,
  faSlash,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { isShapeTool, SHAPE_TOOLS, TOOL_GROUPS, TOOL_SHORTCUTS, type ToolId } from '../lib/tools.ts';

export const TOOL_ICONS: Record<ToolId, IconDefinition> = {
  select: faArrowPointer,
  hand: faHand,
  crop: faCrop,
  straighten: faArrowsRotate,
  brush: faPaintbrush,
  eraser: faEraser,
  text: faFont,
  rect: faObjectGroup,
  ellipse: faRing,
  line: faSlash,
  arrow: faArrowRightLong,
  redact: faEyeSlash,
  eyedropper: faEyeDropper,
};

interface ToolbarProps {
  tool: ToolId;
  onTool: (tool: ToolId) => void;
}

export default function Toolbar({ tool, onTool }: ToolbarProps) {
  const { t } = useExtTranslations();
  const [shape, setShape] = useState<ToolId>(SHAPE_TOOLS[0]);
  useEffect(() => {
    if (isShapeTool(tool)) {
      setShape(tool);
    }
  }, [tool]);

  return (
    <>
      {TOOL_GROUPS.map((group) => (
        <div key={group[0]} className='ft-image-tool-group'>
          {(isShapeTool(group[0]) ? [shape] : group).map((id) => (
            <Tooltip key={id} label={`${t(`image.tools.${id}`, {})} (${TOOL_SHORTCUTS[id]})`} position='right'>
              <ActionIcon
                variant={tool === id ? 'filled' : 'subtle'}
                color={tool === id ? undefined : 'gray'}
                size='lg'
                aria-label={t(`image.tools.${id}`, {})}
                aria-pressed={tool === id}
                onClick={() => onTool(id)}
              >
                <FontAwesomeIcon icon={TOOL_ICONS[id]} />
              </ActionIcon>
            </Tooltip>
          ))}
        </div>
      ))}
    </>
  );
}

import {
  faArrowRightArrowLeft,
  faArrowsLeftRight,
  faArrowsUpDown,
  faClone,
  faEllipsisVertical,
  faEyeDropper,
  faMinus,
  faPlus,
  faRotateLeft,
  faSwatchbook,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { ColorPicker, Slider } from '@mantine/core';
import { useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import UnstyledButton from '@/elements/buttons/UnstyledButton.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../../translations.ts';
import {
  hexToPixel,
  pixelToHex,
  SPRITE_BLENDS,
  type SpriteBlend,
  type SpriteLayer,
  TILE_FLIP_X,
  TILE_FLIP_Y,
  TILE_ID_MASK,
  type Tileset,
} from '../lib/model.ts';

export type TileMode = 'tiles' | 'pixels';

const tileImages = new WeakMap<Uint32Array, string>();

function tileUrl(tile: Uint32Array, width: number, height: number) {
  let url = tileImages.get(tile);
  if (!url) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const data = new Uint8ClampedArray(tile.buffer.slice(0)) as Uint8ClampedArray<ArrayBuffer>;
    canvas.getContext('2d')?.putImageData(new ImageData(data, width, height), 0, 0);
    url = canvas.toDataURL();
    tileImages.set(tile, url);
  }

  return url;
}

export function ColorSlot({
  value,
  label,
  onChange,
}: {
  value: number;
  label: string;
  onChange: (pixel: number) => void;
}) {
  const hex = pixelToHex(value);
  const [draft, setDraft] = useState<string | null>(null);
  const full = hex.length === 7 ? `${hex}ff` : hex;
  return (
    <Popover position='bottom-start' withinPortal shadow='md' onClose={() => setDraft(null)}>
      <Popover.Target>
        <Tooltip label={`${label} ${hex}`}>
          <UnstyledButton className='ft-sprite-slot' aria-label={label}>
            <span style={{ background: `#${full.slice(1)}` }} />
          </UnstyledButton>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown className='ft-image-chip-dropdown'>
        <ColorPicker
          size='sm'
          format='hexa'
          value={full}
          onChange={(color) => {
            const pixel = hexToPixel(color);
            if (pixel !== null) {
              onChange(pixel);
            }
          }}
        />
        <TextInput
          size='xs'
          aria-label={label}
          value={draft ?? hex}
          onChange={(event) => {
            const next = event.currentTarget.value.trim();
            setDraft(next);
            const pixel = hexToPixel(next);
            if (pixel !== null) {
              onChange(pixel);
            }
          }}
          onBlur={() => setDraft(null)}
        />
      </Popover.Dropdown>
    </Popover>
  );
}

interface SpritePanelProps {
  primary: number;
  secondary: number;
  onPrimary: (pixel: number) => void;
  onSecondary: (pixel: number) => void;
  onSwap: () => void;
  palette: number[];
  paletteIndex: number;
  onPaletteIndex: (index: number) => void;
  onPalette: (palette: number[]) => void;
  onPaletteFromSprite: () => void;
  onDefaultPalette: () => void;
  layer: SpriteLayer | undefined;
  onLayer: (patch: Partial<SpriteLayer>) => void;
  onPreviewOpacity: (opacity: number) => void;
  tileset: Tileset | null;
  tile: number;
  onTile: (tile: number) => void;
  tileMode: TileMode;
  onTileMode: (mode: TileMode) => void;
  onAddTile: (copy: boolean) => void;
  readOnly: boolean;
}

export default function SpritePanel(props: SpritePanelProps) {
  const { t } = useExtTranslations();
  const { palette, paletteIndex, layer, tileset, readOnly } = props;
  const selectedTile = props.tile & TILE_ID_MASK;

  const icon = (
    label: string,
    iconDef: Parameters<typeof FontAwesomeIcon>[0]['icon'],
    onClick: () => void,
    disabled = false,
    active = false,
  ) => (
    <Tooltip label={label}>
      <ActionIcon
        size='sm'
        variant={active ? 'filled' : 'default'}
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        onClick={onClick}
      >
        <FontAwesomeIcon icon={iconDef} />
      </ActionIcon>
    </Tooltip>
  );

  return (
    <div className='ft-image-side-scroll ft-sprite-panel'>
      <section className='ft-sprite-section'>
        <Text size='xs' fw={600} c='dimmed'>
          {t('sprite.colors.title', {})}
        </Text>
        <div className='ft-sprite-slots'>
          <ColorSlot value={props.primary} label={t('sprite.colors.primary', {})} onChange={props.onPrimary} />
          <ColorSlot value={props.secondary} label={t('sprite.colors.secondary', {})} onChange={props.onSecondary} />
          {icon(t('sprite.colors.swap', {}), faArrowRightArrowLeft, props.onSwap)}
          <Text size='xs' c='dimmed' className='ft-sprite-slot-hex'>
            {pixelToHex(props.primary)}
          </Text>
        </div>
        <div className='ft-sprite-palette' role='listbox' aria-label={t('sprite.colors.palette', {})}>
          {palette.map((pixel, index) => (
            <UnstyledButton
              key={index}
              className='ft-sprite-swatch'
              role='option'
              aria-selected={index === paletteIndex}
              data-selected={index === paletteIndex}
              title={`${pixelToHex(pixel)}\n${t('sprite.colors.hint', {})}`}
              style={{ background: pixelToHex(pixel) }}
              onClick={() => {
                props.onPaletteIndex(index);
                props.onPrimary(pixel);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                props.onSecondary(pixel);
              }}
            />
          ))}
        </div>
        <div className='ft-sprite-row'>
          {icon(
            t('sprite.colors.add', {}),
            faPlus,
            () => props.onPalette([...palette, props.primary]),
            readOnly || palette.length >= 256,
          )}
          {icon(
            t('sprite.colors.remove', {}),
            faMinus,
            () => props.onPalette(palette.filter((_, index) => index !== paletteIndex)),
            readOnly || paletteIndex < 0 || paletteIndex >= palette.length,
          )}
          <Menu position='bottom-start' withinPortal>
            <Menu.Target>
              <ActionIcon
                size='sm'
                variant='subtle'
                color='gray'
                aria-label={t('sprite.colors.more', {})}
                disabled={readOnly}
              >
                <FontAwesomeIcon icon={faEllipsisVertical} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faEyeDropper} />}
                disabled={paletteIndex < 0 || paletteIndex >= palette.length}
                onClick={() =>
                  props.onPalette(palette.map((pixel, index) => (index === paletteIndex ? props.primary : pixel)))
                }
              >
                {t('sprite.colors.replace', {})}
              </Menu.Item>
              <Menu.Item leftSection={<FontAwesomeIcon icon={faSwatchbook} />} onClick={props.onPaletteFromSprite}>
                {t('sprite.colors.fromSprite', {})}
              </Menu.Item>
              <Menu.Item leftSection={<FontAwesomeIcon icon={faRotateLeft} />} onClick={props.onDefaultPalette}>
                {t('sprite.colors.default', {})}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </div>
      </section>

      {layer && layer.kind !== 'group' && (
        <section className='ft-sprite-section'>
          <Text size='xs' fw={600} c='dimmed'>
            {t('sprite.layers.properties', { name: layer.name })}
          </Text>
          <div className='ft-image-field'>
            <Text size='xs' c='dimmed' className='ft-sprite-label'>
              {t('sprite.layers.opacity', {})}
            </Text>
            <Slider
              className='ft-sprite-slider'
              min={0}
              max={100}
              label={null}
              disabled={readOnly}
              value={Math.round(layer.opacity * 100)}
              onChange={(value) => props.onPreviewOpacity(value / 100)}
              onChangeEnd={(value) => props.onLayer({ opacity: value / 100 })}
            />
            <Text size='xs' className='ft-image-field-value'>
              {Math.round(layer.opacity * 100)}%
            </Text>
          </div>
          <Select
            size='xs'
            label={t('sprite.layers.blend', {})}
            value={layer.blend}
            disabled={readOnly || layer.background}
            data={SPRITE_BLENDS.map((value) => ({ value, label: t(`sprite.blends.${value}`, {}) }))}
            onChange={(value) => value && props.onLayer({ blend: value as SpriteBlend })}
          />
        </section>
      )}

      {tileset && (
        <section className='ft-sprite-section'>
          <Text size='xs' fw={600} c='dimmed'>
            {t('sprite.tiles.title', { width: tileset.tileWidth, height: tileset.tileHeight })}
          </Text>
          <SegmentedControl
            fullWidth
            size='xs'
            value={props.tileMode}
            onChange={(value) => props.onTileMode(value as TileMode)}
            data={[
              { value: 'tiles', label: t('sprite.tiles.placeTiles', {}) },
              { value: 'pixels', label: t('sprite.tiles.editPixels', {}) },
            ]}
          />
          <Text size='xs' c='dimmed'>
            {props.tileMode === 'tiles' ? t('sprite.tiles.tilesHint', {}) : t('sprite.tiles.pixelsHint', {})}
          </Text>
          <div className='ft-sprite-tiles' role='listbox' aria-label={t('sprite.tiles.list', {})}>
            {tileset.tiles.map((tile, index) => (
              <UnstyledButton
                key={index}
                className='ft-sprite-tile'
                role='option'
                aria-selected={index === selectedTile}
                data-selected={index === selectedTile}
                title={
                  index === 0
                    ? t('sprite.tiles.empty', {})
                    : t('sprite.tiles.number', { number: index - 1 + tileset.baseIndex })
                }
                onClick={() => props.onTile((props.tile & ~TILE_ID_MASK) | index)}
              >
                {index > 0 && <img alt='' src={tileUrl(tile, tileset.tileWidth, tileset.tileHeight)} />}
              </UnstyledButton>
            ))}
          </div>
          <div className='ft-sprite-row'>
            {icon(t('sprite.tiles.add', {}), faPlus, () => props.onAddTile(false), readOnly)}
            {icon(
              t('sprite.tiles.duplicate', {}),
              faClone,
              () => props.onAddTile(true),
              readOnly || selectedTile === 0,
            )}
            {icon(
              t('sprite.tiles.flipX', {}),
              faArrowsLeftRight,
              () => props.onTile(props.tile ^ TILE_FLIP_X),
              false,
              !!(props.tile & TILE_FLIP_X),
            )}
            {icon(
              t('sprite.tiles.flipY', {}),
              faArrowsUpDown,
              () => props.onTile(props.tile ^ TILE_FLIP_Y),
              false,
              !!(props.tile & TILE_FLIP_Y),
            )}
          </div>
        </section>
      )}
    </div>
  );
}

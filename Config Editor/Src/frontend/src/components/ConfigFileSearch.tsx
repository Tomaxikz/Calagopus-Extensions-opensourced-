import { faMagnifyingGlass, faStar } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Combobox, Group, Loader, Text, useCombobox } from '@mantine/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import searchFiles from '@/api/server/files/searchFiles.ts';
import Badge from '@/elements/data-display/Badge.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { configSearchResults, fileLabel, formatFromPath, parentDirectory } from '../lib/configEditor.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  serverUuid: string;
  favoriteFiles: string[];
  recentFiles: string[];
  onOpen: (file: string) => void;
}

function escapeGlob(query: string): string {
  return query.replace(/[\\*?[\]{}]/g, '\\$&');
}

function FileOption({ file, favorite }: { file: string; favorite?: boolean }) {
  const format = formatFromPath(file);

  return (
    <Combobox.Option value={file}>
      <Group gap='sm' wrap='nowrap'>
        {favorite && <FontAwesomeIcon icon={faStar} className='ce-search-star' />}
        <Text size='sm' fw={500} className='ce-shrink0'>
          {fileLabel(file)}
        </Text>
        <Text size='xs' c='dimmed' truncate className='ce-minw0-grow'>
          {parentDirectory(file)}
        </Text>
        {format && (
          <Badge size='xs' variant='light' className='ce-shrink0'>
            {format}
          </Badge>
        )}
      </Group>
    </Combobox.Option>
  );
}

export default function ConfigFileSearch({ serverUuid, favoriteFiles, recentFiles, onOpen }: Props) {
  const { t } = useExtTranslations();
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const trimmed = query.trim();
    const current = ++requestId.current;
    setResults([]);
    setError(null);
    setLoading(trimmed !== '');
    if (trimmed === '') {
      return;
    }

    const timeout = window.setTimeout(() => {
      searchFiles(serverUuid, {
        root: '/',
        pathFilter: { include: [`**/*${escapeGlob(trimmed)}*`], exclude: [], caseInsensitive: true },
        sizeFilter: null,
        contentFilter: null,
      })
        .then((response) => {
          if (current === requestId.current) {
            setResults(configSearchResults(response));
          }
        })
        .catch((err) => {
          if (current === requestId.current) {
            setError(httpErrorToHuman(err));
          }
        })
        .finally(() => {
          if (current === requestId.current) {
            setLoading(false);
          }
        });
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [query, serverUuid]);

  useEffect(() => {
    if (results.length > 0) {
      combobox.selectFirstOption();
    }
  }, [results]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], .monaco-editor')) {
        return;
      }

      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const favoriteSet = useMemo(() => new Set(favoriteFiles), [favoriteFiles]);
  const recent = useMemo(
    () => recentFiles.filter((file) => !favoriteSet.has(file)).slice(0, 8),
    [recentFiles, favoriteSet],
  );

  const searching = query.trim() !== '';

  const open = (file: string) => {
    onOpen(file);
    setQuery('');
    combobox.closeDropdown();
    inputRef.current?.blur();
  };

  function renderSearchResults() {
    if (error) {
      return <Combobox.Empty>{error}</Combobox.Empty>;
    }

    if (results.length > 0) {
      return results.map((file) => <FileOption key={file} file={file} favorite={favoriteSet.has(file)} />);
    }

    return <Combobox.Empty>{loading ? t('search.searching', {}) : t('search.noResults', {})}</Combobox.Empty>;
  }

  return (
    <Combobox store={combobox} onOptionSubmit={open} withinPortal position='bottom-start'>
      <Combobox.Target>
        <TextInput
          ref={inputRef}
          className='ce-search-box'
          placeholder={t('search.placeholder', {})}
          aria-label={t('search.placeholder', {})}
          leftSection={<FontAwesomeIcon icon={faMagnifyingGlass} />}
          rightSection={loading ? <Loader size='xs' /> : <span className='ce-search-key'>/</span>}
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            combobox.openDropdown();
          }}
          onFocus={() => combobox.openDropdown()}
          onClick={() => combobox.openDropdown()}
          onBlur={() => combobox.closeDropdown()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setQuery('');
              inputRef.current?.blur();
            }
          }}
        />
      </Combobox.Target>

      <Combobox.Dropdown>
        <Combobox.Options mah='min(26rem, 60vh)' style={{ overflowY: 'auto' }}>
          {searching ? (
            renderSearchResults()
          ) : favoriteFiles.length === 0 && recent.length === 0 ? (
            <Combobox.Empty>{t('search.hint', {})}</Combobox.Empty>
          ) : (
            <>
              {favoriteFiles.length > 0 && (
                <Combobox.Group label={t('label.favorites', {})}>
                  {favoriteFiles.map((file) => (
                    <FileOption key={file} file={file} favorite />
                  ))}
                </Combobox.Group>
              )}
              {recent.length > 0 && (
                <Combobox.Group label={t('search.recent', {})}>
                  {recent.map((file) => (
                    <FileOption key={file} file={file} />
                  ))}
                </Combobox.Group>
              )}
            </>
          )}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}

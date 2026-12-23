import { faCheck, faCopy, faLink } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { type ComponentProps, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import getFileContent from '@/api/server/files/getFileContent.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { useServerStore } from '@/stores/server.ts';
import { useExtTranslations } from '../../../translations.ts';
import {
  createSlugger,
  decodeLink,
  frontMatterPairs,
  hasScheme,
  imageMime,
  resolvePath,
  splitFrontMatter,
  splitHash,
} from '../lib/markdown.ts';

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  position?: { start: { line: number } };
}

function textOf(node: HastNode | undefined): string {
  if (!node) {
    return '';
  }
  if (node.type === 'text') {
    return node.value ?? '';
  }

  return (node.children ?? []).map(textOf).join('');
}

const rehypeSourceLines = (offset: number) => () => (tree: HastNode) => {
  for (const node of tree.children ?? []) {
    if (node.type === 'element' && node.position) {
      node.properties = { ...node.properties, dataLine: node.position.start.line + offset };
    }
  }
};

const rehypeHeadingIds = () => (tree: HastNode) => {
  const slug = createSlugger();
  const visit = (node: HastNode) => {
    if (node.type === 'element' && node.tagName && /^h[1-6]$/.test(node.tagName)) {
      node.properties = { ...node.properties, id: slug(textOf(node)) };
      return;
    }

    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
};

let highlighter: Promise<typeof import('highlight.js').default> | null = null;
const loadHighlighter = () => {
  highlighter ??= import('highlight.js/lib/common').then((module) => module.default);
  return highlighter;
};

const LANGUAGE_ALIASES: Record<string, string> = {
  properties: 'ini',
  toml: 'ini',
  conf: 'ini',
  cfg: 'ini',
  hocon: 'ini',
  env: 'bash',
  dotenv: 'bash',
  console: 'shell',
};

function CodeBlock({ code, language, line }: { code: string; language: string; line?: unknown }) {
  const { t } = useExtTranslations();
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!language || code.length > 200000) {
      setHtml(null);
      return;
    }

    loadHighlighter().then((hljs) => {
      if (cancelled) {
        return;
      }

      const known = hljs.getLanguage(language) ? language : LANGUAGE_ALIASES[language];
      setHtml(
        known && hljs.getLanguage(known) ? hljs.highlight(code, { language: known, ignoreIllegals: true }).value : null,
      );
    });

    return () => {
      cancelled = true;
    };
  }, [code, language]);

  const copy = () => {
    navigator.clipboard
      ?.writeText(code)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  return (
    <div className='ft-md-code' data-line={line as number | undefined}>
      <div className='ft-md-code-bar'>
        <span>{language}</span>
        <Tooltip label={copied ? t('markdown.copied', {}) : t('markdown.copy', {})}>
          <ActionIcon size='sm' variant='subtle' color='gray' onClick={copy}>
            <FontAwesomeIcon icon={copied ? faCheck : faCopy} />
          </ActionIcon>
        </Tooltip>
      </div>
      <pre>
        {html !== null ? (
          <code className={`hljs language-${language}`} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <code className='hljs'>{code}</code>
        )}
      </pre>
    </div>
  );
}

function ServerImage({ path, alt, ...rest }: { path: string } & ComponentProps<'img'>) {
  const server = useServerStore((state) => state.server.uuid);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let created: string | null = null;
    let cancelled = false;
    setUrl(null);
    setFailed(false);
    getFileContent(server, path)
      .then((blob) => {
        if (cancelled) {
          return;
        }

        const mime = imageMime(path);
        const typed = mime ? new Blob([blob], { type: mime }) : blob;
        created = URL.createObjectURL(typed);
        setUrl(created);
      })
      .catch(() => !cancelled && setFailed(true));

    return () => {
      cancelled = true;
      if (created) {
        URL.revokeObjectURL(created);
      }
    };
  }, [server, path]);

  if (failed) {
    return <span className='ft-md-missing-image'>{alt || path}</span>;
  }
  if (!url) {
    return <span className='ft-md-image-loading' />;
  }

  return <img {...rest} src={url} alt={alt ?? ''} loading='lazy' />;
}

function FrontMatter({ text }: { text: string }) {
  const pairs = frontMatterPairs(text);
  if (!pairs) {
    return (
      <pre className='ft-md-front-matter-raw'>
        <code>{text}</code>
      </pre>
    );
  }

  return (
    <table className='ft-md-front-matter'>
      <tbody>
        {pairs.map(([key, value]) => (
          <tr key={key}>
            <th>{key}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface MarkdownViewProps {
  source: string;
  directory: string;
  onOpenPath: (path: string) => void;
  onToggleTask?: (line: number) => void;
}

export default function MarkdownView({ source, directory, onOpenPath, onToggleTask }: MarkdownViewProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const { frontMatter, body, offset } = useMemo(() => splitFrontMatter(source), [source]);

  const scrollToId = (id: string) => {
    const escaped = CSS.escape(id);
    const target = bodyRef.current?.querySelector(
      `[id="${escaped}"], [id="user-content-${escaped}"], [name="user-content-${escaped}"]`,
    );
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const heading =
    (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
    ({ node: _node, children, id = '', ...rest }: { node?: unknown; children?: ReactNode; id?: string }) => {
      return (
        <Tag {...rest} id={id}>
          <a
            href={`#${id}`}
            className='ft-md-anchor'
            aria-hidden='true'
            tabIndex={-1}
            onClick={(event) => {
              event.preventDefault();
              scrollToId(id);
            }}
          >
            <FontAwesomeIcon icon={faLink} />
          </a>
          {children}
        </Tag>
      );
    };

  const components: Components = {
    h1: heading('h1'),
    h2: heading('h2'),
    h3: heading('h3'),
    h4: heading('h4'),
    h5: heading('h5'),
    h6: heading('h6'),
    a: ({ node: _node, href, children, ...rest }) => {
      if (!href) {
        return <a {...rest}>{children}</a>;
      }
      if (href.startsWith('#')) {
        return (
          <a
            {...rest}
            href={href}
            onClick={(event: MouseEvent) => {
              event.preventDefault();
              scrollToId(decodeLink(href.slice(1)));
            }}
          >
            {children}
          </a>
        );
      }
      if (hasScheme(href)) {
        return (
          <a {...rest} href={href} target='_blank' rel='noopener noreferrer'>
            {children}
          </a>
        );
      }

      const { path } = splitHash(href);
      const target = resolvePath(directory, path || '.');
      return (
        <a
          {...rest}
          href={href}
          title={target}
          onClick={(event: MouseEvent) => {
            event.preventDefault();
            onOpenPath(target);
          }}
        >
          {children}
        </a>
      );
    },

    img: ({ node: _node, src, alt, ...rest }) => {
      if (typeof src !== 'string' || !src) {
        return null;
      }
      if (/^(https?:|data:image\/)/i.test(src)) {
        return <img {...rest} src={src} alt={alt ?? ''} loading='lazy' referrerPolicy='no-referrer' />;
      }
      if (hasScheme(src)) {
        return <span className='ft-md-missing-image'>{alt || src}</span>;
      }

      return <ServerImage {...rest} path={resolvePath(directory, splitHash(src).path)} alt={alt} />;
    },

    pre: ({ node }) => {
      const code = (node as HastNode | undefined)?.children?.find((child) => child.tagName === 'code');
      const classes = (code?.properties?.className as string[] | undefined) ?? [];
      const language = classes.find((name) => name.startsWith('language-'))?.slice('language-'.length) ?? '';
      return (
        <CodeBlock
          code={textOf(code).replace(/\n$/, '')}
          language={language.toLowerCase()}
          line={node?.properties?.dataLine}
        />
      );
    },

    table: ({ node: _node, children, ...rest }) => (
      <div className='ft-md-table' data-line={(rest as Record<string, unknown>)['data-line'] as number | undefined}>
        <table>{children}</table>
      </div>
    ),

    input: ({ node: _node, type, checked, ...rest }) => {
      if (type !== 'checkbox') {
        return <input {...rest} type={type} />;
      }

      return (
        <input
          type='checkbox'
          checked={!!checked}
          disabled={!onToggleTask}
          className='ft-md-task'
          onChange={() => undefined}
        />
      );
    },

    li: ({ node, children, ...rest }) => {
      const line = (node as HastNode | undefined)?.position?.start.line;
      return (
        <li
          {...rest}
          onChange={(event) => {
            const target = event.target;
            if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') {
              return;
            }
            if (target.closest('li') !== event.currentTarget) {
              return;
            }

            if (line !== undefined) {
              onToggleTask?.(line + offset);
            }
          }}
        >
          {children}
        </li>
      );
    },
  };

  return (
    <div ref={bodyRef} className='ft-md-body'>
      {frontMatter !== null && <FrontMatter text={frontMatter} />}
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw, rehypeSanitize, rehypeHeadingIds, rehypeSourceLines(offset)]}
        components={components}
      >
        {body}
      </Markdown>
    </div>
  );
}

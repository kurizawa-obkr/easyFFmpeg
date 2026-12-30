import { useEffect, useRef, useState } from 'react';

const COPYRIGHT_YEAR = '2026';
const APP_VERSION = 'v0.1.0 Alpha';
const AUTHOR_NAME = 'Obanazawa Kuri';
const AUTHOR_URL = 'https://github.com/kurizawa-obkr';
const PROJECT_LICENSE = 'MIT License';
const PROJECT_LICENSE_URL = 'https://opensource.org/license/mit/';

interface OpenSourceItem {
  name: string;
  version?: string;
  url: string;
  license: string;
}

const OPEN_SOURCE_GROUPS: Array<{ title: string; items: OpenSourceItem[] }> = [
  {
    title: '媒体处理',
    items: [
      {
        name: 'FFmpeg / ffprobe',
        version: '9.0.2',
        url: 'https://github.com/FFmpeg/FFmpeg',
        license: 'GPL-3.0',
      },
      {
        name: 'waifu2x-ncnn-vulkan',
        version: '20250915',
        url: 'https://github.com/nihui/waifu2x-ncnn-vulkan',
        license: 'MIT',
      },
      {
        name: 'ncnn',
        url: 'https://github.com/Tencent/ncnn',
        license: 'BSD-3-Clause',
      },
      {
        name: 'MusicKey CLI',
        version: '1.0.0',
        url: 'https://github.com/Xiaowu-0916/music-key',
        license: 'MIT',
      },
    ],
  },
  {
    title: '字体',
    items: [
      {
        name: 'LXGW Bright',
        url: 'https://github.com/lxgw/LxgwBright',
        license: 'SIL OFL 1.1',
      },
      {
        name: 'Sarasa Fixed SC',
        url: 'https://github.com/be5invis/Sarasa-Gothic',
        license: 'SIL OFL 1.1',
      },
      {
        name: 'Sarasa UI SC',
        url: 'https://github.com/be5invis/Sarasa-Gothic',
        license: 'SIL OFL 1.1',
      },
    ],
  },
  {
    title: '前端',
    items: [
      {
        name: 'React / React DOM',
        version: '19',
        url: 'https://github.com/facebook/react',
        license: 'MIT',
      },
      {
        name: 'Vite',
        version: '6',
        url: 'https://github.com/vitejs/vite',
        license: 'MIT',
      },
      {
        name: 'Tailwind CSS',
        version: '3',
        url: 'https://github.com/tailwindlabs/tailwindcss',
        license: 'MIT',
      },
      {
        name: 'TypeScript',
        version: '5',
        url: 'https://github.com/microsoft/TypeScript',
        license: 'Apache-2.0',
      },
    ],
  },
  {
    title: '后端',
    items: [
      {
        name: 'Express',
        version: '4',
        url: 'https://github.com/expressjs/express',
        license: 'MIT',
      },
      {
        name: 'Multer',
        version: '2',
        url: 'https://github.com/expressjs/multer',
        license: 'MIT',
      },
    ],
  },
  {
    title: '运行时',
    items: [
      {
        name: 'Node.js',
        version: '20+',
        url: 'https://github.com/nodejs/node',
        license: 'MIT',
      },
    ],
  },
].map((group) => ({
  ...group,
  items: [...group.items].sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  ),
}));

export default function AboutMenu() {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const open = hovered || focused || pinned;

  function closePanel() {
    setHovered(false);
    setFocused(false);
    setPinned(false);
    if (
      document.activeElement instanceof HTMLElement &&
      rootRef.current?.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
  }

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        closePanel();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePanel();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  function handleButtonClick() {
    if (pinned) {
      closePanel();
      return;
    }
    setPinned(true);
  }

  return (
    <div
      ref={rootRef}
      className="relative flex w-fit max-w-full items-center justify-end justify-self-end gap-1"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') setHovered(false);
      }}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
    >
      <span className="hidden -translate-x-[5px] text-[clamp(8px,2.2vw,10px)] leading-none text-gray-500 min-[360px]:inline-block">
        {APP_VERSION}
      </span>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="about-copyright-panel"
        onClick={handleButtonClick}
        className="whitespace-nowrap rounded-full border border-[var(--cyan-600)] bg-white px-2 py-1 text-xs text-[var(--cyan-600)] transition hover:bg-cyan-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-600/40 focus-visible:ring-offset-2"
      >
        关于
      </button>

      <div
        id="about-copyright-panel"
        role="dialog"
        aria-label="版权与开源信息"
        aria-hidden={!open}
        tabIndex={-1}
        className={`absolute right-0 top-full z-50 w-80 max-w-[calc(100vw-2rem)] pt-2 transition-[opacity,transform,visibility] duration-200 ease-out ${
          open
            ? 'visible translate-y-0 opacity-100 pointer-events-auto'
            : 'invisible translate-y-1 opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex max-h-[min(70vh,32rem)] flex-col rounded-2xl border border-teal-600/20 bg-white p-4 text-left shadow-lift">
          <div className="min-h-0 overflow-y-auto overscroll-contain pr-1">
          <h2 id="about-title" className="text-sm text-teal-900">
            关于 easyFFmpeg
          </h2>
          <p className="mt-2 text-xs leading-5 text-teal-900/75">
            © {COPYRIGHT_YEAR}{' '}
            <a
              href={AUTHOR_URL}
              target="_blank"
              rel="noreferrer"
              className="text-teal-900 underline decoration-teal-600/30 underline-offset-2 transition hover:text-teal-600"
            >
              {AUTHOR_NAME}
            </a>
          </p>
          <p className="mt-0.5 text-[11px] leading-5 text-teal-900/55">
            <a
              href={PROJECT_LICENSE_URL}
              target="_blank"
              rel="noreferrer"
              className="transition hover:text-teal-600"
            >
              {PROJECT_LICENSE}
            </a>
          </p>

          <div className="my-3 border-t border-[var(--cyan-100)]" />

          <p className="text-[11px] text-teal-900">
            使用的开源内容
          </p>
          <div className="mt-2 space-y-3">
            {OPEN_SOURCE_GROUPS.map((group) => (
              <div key={group.title}>
                <p className="text-[10px] uppercase tracking-[0.14em] text-teal-900/45">
                  {group.title}
                </p>
                <ul className="mt-1 space-y-1">
                  {group.items.map((item) => (
                    <li
                      key={`${group.title}-${item.name}`}
                      className="flex items-baseline justify-between gap-3 text-[11px] leading-5"
                    >
                      <span className="flex min-w-0 items-baseline gap-1">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="min-w-0 truncate text-teal-900/80 underline decoration-teal-600/20 underline-offset-2 transition hover:text-teal-600 hover:decoration-teal-600/60"
                        >
                          {item.name}
                        </a>
                        {item.version && (
                          <span className="shrink-0 text-[10px] text-teal-900/45">
                            {item.version}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-[10px] text-teal-900/55">
                        {item.license}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

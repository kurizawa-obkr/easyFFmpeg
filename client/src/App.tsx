/**
 * 单页 UI：按媒体类别分 Tab 的多文件批处理界面。
 *
 * 关键约束：
 * - 操作卡片来自 GET /api/operations；
 * - 表单由 ParamSchema 递归渲染；
 * - showIf 只做机械条件比较；
 * - 每个 Tab 独立保存操作、参数、总进度和结果。
 */

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, ReactNode } from 'react';
import {
  deleteFile,
  downloadUrl,
  getConfig,
  getJob,
  getOperations,
  previewOutputName,
  resolveOperationSchema,
  runJob,
  saveLastOptions,
  uploadFile,
} from './api';
import AboutMenu from './AboutMenu';
import {
  DEFAULT_OUTPUT_NAME_TEMPLATE,
  TAB_LABELS,
  TAB_ORDER,
  aggregateProgress,
  compatibleFiles,
  createEmptyTabs,
  currentBatchFile,
  defaultOutputNameTemplate,
  fileDedupeKey,
  fileSupportsOperation,
  hasActiveFiles,
  operationDefaults,
  phaseForFiles,
  reconcileTab,
} from './batch';
import type {
  QueuedFile,
  TabState,
  TabsState,
  UploadFailure,
} from './batch';
import type {
  Job,
  MediaType,
  Operation,
  OperationCategory,
  ParamSchema,
  ParamValue,
  ParamValues,
  SavedTabOptions,
  UploadResponse,
} from './types';

const CATEGORY_LABELS: Record<OperationCategory, string> = {
  audio: '音频',
  video: '视频',
  image: '图片',
  other: '其他',
};

const CATEGORY_ORDER: OperationCategory[] = ['audio', 'video', 'image', 'other'];
const UPLOAD_CONCURRENCY = 4;

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '未知大小';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function fileKind(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot + 1).toUpperCase() : 'FILE';
}

const CODEC_LABELS: Record<string, string> = {
  mp3: 'MP3',
  aac: 'AAC',
  alac: 'ALAC',
  flac: 'FLAC',
  opus: 'Opus',
  vorbis: 'Vorbis',
  h264: 'H.264',
  hevc: 'H.265',
  vp9: 'VP9',
  av1: 'AV1',
  mpeg4: 'MPEG-4',
  ape: 'APE',
};

const OUTPUT_CODECS: Record<string, string> = {
  mp3: 'MP3',
  wav: 'PCM',
  flac: 'FLAC',
  m4a: 'AAC',
  aac: 'AAC',
  ogg: 'Vorbis',
  opus: 'Opus',
  mp4: 'H.264',
  mkv: 'H.264',
  webm: 'VP9',
  mov: 'H.264',
  avi: 'H.264',
  ts: 'H.264',
};

function codecLabel(codec: string | undefined): string | null {
  const value = (codec ?? '').toLowerCase();
  if (!value) return null;
  if (value.startsWith('pcm_')) return 'PCM';
  return CODEC_LABELS[value] ?? value.toUpperCase();
}

function inputCodec(upload: UploadResponse): string | null {
  const media = upload.media;
  if (media.kind === 'image') return null;
  const video = media.streams.find(
    (stream) => stream.type === 'video' && !stream.attachedPic,
  );
  return codecLabel(video?.codec ?? media.audio?.codec);
}

function outputCodec(filename: string, mediaType: MediaType): string | null {
  if (mediaType === 'image') return null;
  return OUTPUT_CODECS[filename.slice(filename.lastIndexOf('.') + 1).toLowerCase()] ?? null;
}

function fileSummary(format: string, codec: string | null, size: number): string {
  return `${format}${codec ? ` (${codec})` : ''} · ${formatSize(size)}`;
}

function sourceSummary(upload: UploadResponse): string {
  return fileSummary(fileKind(upload.filename), inputCodec(upload), upload.size);
}

function mediaTypeOf(upload: UploadResponse): MediaType {
  if (upload.media.mediaType) return upload.media.mediaType;
  if (upload.media.kind === 'image') return 'image';
  return upload.media.streams.some(
    (stream) => stream.type === 'video' && !stream.attachedPic,
  )
    ? 'video'
    : 'audio';
}

function isParamVisible(param: ParamSchema, values: ParamValues): boolean {
  if (!param.showIf || param.showIf.length === 0) return true;
  return param.showIf.every((condition) => {
    const expected = condition.equals;
    return Array.isArray(expected)
      ? expected.includes(values[condition.key])
      : values[condition.key] === expected;
  });
}

function groupOperations(operations: Operation[]) {
  const groups = new Map<OperationCategory, Operation[]>();
  for (const operation of operations) {
    const list = groups.get(operation.category) ?? [];
    list.push(operation);
    groups.set(operation.category, list);
  }
  return CATEGORY_ORDER.filter((category) => groups.has(category)).map((category) => ({
    category,
    operations: groups.get(category) ?? [],
  }));
}

function Spinner({ className = '' }: { className?: string }) {
  return (
    <svg
      className={`h-4 w-4 animate-spin ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-90"
        fill="currentColor"
        d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4Z"
      />
    </svg>
  );
}

function FilePreview({ file, label }: { file: QueuedFile; label: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="relative min-h-14 w-14 shrink-0 self-stretch overflow-hidden rounded-xl border border-[var(--cyan-500)] bg-white">
      {failed ? (
        <span className="absolute inset-0 flex items-center justify-center text-[10px] tracking-wide text-teal-900">
          {label}
        </span>
      ) : (
        <img
          src={`/api/files/${file.upload.fileId}/thumbnail`}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </div>
  );
}

function FadeOut({ show, children }: { show: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(show);
  const [visible, setVisible] = useState(show);

  useEffect(() => {
    let frame = 0;
    let timer = 0;
    if (show) {
      setMounted(true);
      frame = window.requestAnimationFrame(() => setVisible(true));
    } else {
      setVisible(false);
      timer = window.setTimeout(() => setMounted(false), 200);
    }
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      if (timer) window.clearTimeout(timer);
    };
  }, [show]);

  if (!mounted) return null;

  return (
    <div
      className={`space-y-6 transition-opacity ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      style={{
        transitionDuration: '200ms',
        transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      {children}
    </div>
  );
}

function ProgressBar({ value }: { value: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-cyan-100">
      <div
        className="h-full rounded-full bg-gradient-to-r from-cyan-300 to-cyan-600 transition-[width] duration-500"
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

function TabStatusSummary({
  files,
  mediaType,
  lastOverall,
}: {
  files: QueuedFile[];
  mediaType: MediaType;
  lastOverall: number;
}) {
  const file = currentBatchFile(files);
  const phase = phaseForFiles(files);
  const liveOverall = Math.round(aggregateProgress(files));
  const overall = Math.max(liveOverall, lastOverall);
  const progressHint =
    overall === 0
      ? '无任务'
      : overall >= 100
        ? '完成'
        : phase === 'working' && file
          ? `正在处理：${file.upload.filename}`
          : '';
  const reports = files
    .filter((item) => item.status === 'error' || item.status === 'blocked')
    .map((item) => ({
      key: item.key,
      text: `${item.upload.filename}：${item.error ?? (item.status === 'blocked' ? '当前操作不支持该文件' : '处理失败')}`,
      kind: item.status === 'error' ? ('error' as const) : ('warning' as const),
    }));

  return (
    <section
      className="card relative p-5 sm:p-6"
      aria-live="polite"
      data-overall-progress={overall}
    >
      <span className="card-corner-label">{TAB_LABELS[mediaType]}总进度</span>
      <div className="mt-1">
        <ProgressBar value={overall} />
        <div className="mt-1.5 flex items-center justify-between gap-3 text-xs text-teal-900/75">
          <span className="min-w-0 truncate">{progressHint}</span>
          <span className="shrink-0">{overall}%</span>
        </div>
        {reports.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-xs leading-5">
            {reports.map((report) => (
              <li
                key={report.key}
                title={report.text}
                className={`truncate ${
                  report.kind === 'error' ? 'text-red-600' : 'text-amber-600'
                }`}
              >
                {report.text}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

type TabIndicatorState =
  | 'idle'
  | 'working'
  | 'done-unseen'
  | 'done-seen'
  | 'error-unseen'
  | 'error-seen';

function tabIndicatorState(
  files: QueuedFile[],
  seen: boolean,
  active: boolean,
): TabIndicatorState {
  if (hasActiveFiles(files)) return 'working';
  const hasError = files.some(
    (file) => file.status === 'error' || file.status === 'blocked',
  );
  const terminal = phaseForFiles(files) === 'done';
  const viewed = seen || active;
  if (hasError) return viewed ? 'error-seen' : 'error-unseen';
  if (terminal) return viewed ? 'done-seen' : 'done-unseen';
  return 'idle';
}

function applySavedOptionsToTab(tab: TabState, saved: SavedTabOptions): TabState {
  const operation = saved.operationId
    ? tab.operations.find(
        (candidate) => candidate.id === saved.operationId && !candidate.unavailable,
      )
    : undefined;
  if (!operation) return tab;

  const values = operationDefaults(operation);
  for (const param of operation.params) {
    if (param.disabled) continue;
    const value = saved.values?.[param.key];
    if (value !== undefined) values[param.key] = value;
  }
  const savedTemplate = saved.outputNameTemplate;
  const outputNameTemplate =
    savedTemplate === undefined
      ? tab.outputNameTemplate
      : tab.mediaType !== 'audio' &&
          savedTemplate === DEFAULT_OUTPUT_NAME_TEMPLATE
        ? defaultOutputNameTemplate(tab.mediaType)
        : savedTemplate;
  return {
    ...tab,
    selectedId: operation.id,
    values,
    outputNameTemplate,
    previewName: '',
    previewError: null,
  };
}

export default function App() {
  const [tabs, setTabs] = useState<TabsState>(createEmptyTabs);
  const [activeTab, setActiveTab] = useState<MediaType>('audio');
  const [uploading, setUploading] = useState(false);
  const [uploadFailures, setUploadFailures] = useState<UploadFailure[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedOptions, setSavedOptions] = useState<
    Partial<Record<MediaType, SavedTabOptions>> | null
  >(null);
  const [seenTabs, setSeenTabs] = useState<Record<MediaType, boolean>>({
    audio: false,
    video: false,
    image: false,
  });

  const inputRef = useRef<HTMLInputElement>(null);
  const autoDownloadedRef = useRef<Set<string>>(new Set());
  const savedAppliedRef = useRef<Set<MediaType>>(new Set());

  useEffect(() => {
    let alive = true;
    getConfig()
      .then((config) => {
        if (alive) setSavedOptions(config.lastOptions);
      })
      .catch((configError) => {
        console.warn('读取配置文件失败', configError);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!savedOptions || uploading) return;
    setTabs((current) => {
      let changed = false;
      const next: TabsState = { ...current };
      for (const type of TAB_ORDER) {
        if (savedAppliedRef.current.has(type)) continue;
        const tab = current[type];
        if (tab.operations.length === 0) continue;
        const saved = savedOptions[type];
        if (!saved) {
          savedAppliedRef.current.add(type);
          continue;
        }
        const applied = applySavedOptionsToTab(tab, saved);
        savedAppliedRef.current.add(type);
        if (applied !== tab) {
          next[type] = applied;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [savedOptions, tabs, uploading]);

  useEffect(() => {
    setSeenTabs((previous) => {
      let next = previous;
      let changed = false;
      for (const type of TAB_ORDER) {
        if (hasActiveFiles(tabs[type].files) && previous[type]) {
          if (!changed) next = { ...previous };
          next[type] = false;
          changed = true;
        }
      }
      if (
        phaseForFiles(tabs[activeTab].files) === 'done' &&
        !previous[activeTab]
      ) {
        if (!changed) next = { ...previous };
        next[activeTab] = true;
        changed = true;
      }
      return changed ? next : previous;
    });
  }, [tabs, activeTab]);

  useEffect(() => {
    setTabs((current) => {
      let changed = false;
      const next: TabsState = { ...current };
      for (const type of TAB_ORDER) {
        const tab = current[type];
        if (phaseForFiles(tab.files) !== 'done') continue;
        const finalOverall = Math.round(aggregateProgress(tab.files));
        if (tab.pending.length > 0) {
          const reconciled = reconcileTab(
            { ...tab, files: [], pending: [] },
            tab.pending,
            false,
          );
          next[type] = {
            ...reconciled,
            pending: [],
            lastOverall: finalOverall,
          };
          changed = true;
        } else if (tab.lastOverall !== finalOverall) {
          next[type] = { ...tab, lastOverall: finalOverall };
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [tabs]);

  const activeTabState = tabs[activeTab];
  const activePhase = phaseForFiles(activeTabState.files);
  const activeSelected =
    activeTabState.operations.find((operation) => operation.id === activeTabState.selectedId) ??
    null;
  const activeCompatible = activeSelected
    ? compatibleFiles(activeTabState.files, activeSelected)
    : [];
  const activeIncompatible = activeSelected
    ? activeTabState.files.filter(
        (file) => !fileSupportsOperation(file, activeSelected),
      )
    : [];
  const activeFirstCompatible = activeCompatible[0];
  const activeBlocked = activeTabState.files.length - activeCompatible.length;

  const tabsWorking = TAB_ORDER.some((type) => hasActiveFiles(tabs[type].files));
  const busy = uploading || submitting || tabsWorking;
  const activeControlsDisabled = activePhase !== 'idle' || submitting || uploading;
  const canSubmit =
    !activeControlsDisabled &&
    Boolean(activeSelected) &&
    activeCompatible.length > 0;

  const activeGrouped = groupOperations(activeTabState.operations);
  const visibleParams = activeSelected
    ? activeSelected.params.filter((param) => isParamVisible(param, activeTabState.values))
    : [];

  // 轮询所有 Tab 的活跃 job；音频/视频/图片批次可同时推进。
  useEffect(() => {
    const active: Array<{ tab: MediaType; key: string; jobId: string }> = [];
    for (const type of TAB_ORDER) {
      for (const file of tabs[type].files) {
        if (
          file.jobId &&
          (file.status === 'queued' || file.status === 'running')
        ) {
          active.push({ tab: type, key: file.key, jobId: file.jobId });
        }
      }
    }
    if (active.length === 0) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const updates = await Promise.all(
          active.map(async (entry): Promise<{
            tab: MediaType;
            key: string;
            jobId: string;
            job?: Job;
            jobError?: string;
          }> => {
            try {
              const job = await getJob(entry.jobId);
              return { ...entry, job };
            } catch (pollError) {
              return {
                ...entry,
                jobError:
                  pollError instanceof Error ? pollError.message : '获取作业状态失败',
              };
            }
          }),
        );
        if (cancelled) return;

        setTabs((current) => {
          const next: TabsState = { ...current };
          for (const update of updates) {
            const tab = next[update.tab];
            const files = tab.files.map((file) => {
              if (file.key !== update.key || file.jobId !== update.jobId) return file;
              if (update.jobError) {
                return { ...file, status: 'error' as const, progress: 100, error: update.jobError };
              }
              const job = update.job;
              if (!job) return file;
              if (job.status === 'done') {
                return {
                  ...file,
                  status: 'done' as const,
                  progress: 100,
                  indeterminate: false,
                  outputName: job.outputName,
                  outputSizeBytes: job.outputSizeBytes,
                };
              }
              if (job.status === 'error') {
                return {
                  ...file,
                  status: 'error' as const,
                  progress: 100,
                  indeterminate: false,
                  error: job.error ?? '处理失败',
                };
              }
              return {
                ...file,
                status: job.status,
                progress: job.progress ?? 0,
                indeterminate: job.indeterminate,
                runningMessage: job.runningMessage,
              };
            });
            next[update.tab] = { ...tab, files };
          }
          return next;
        });
      })();
    }, 700);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tabs]);

  // 完成后自动触发浏览器下载；每个 job 只触发一次。
  useEffect(() => {
    for (const type of TAB_ORDER) {
      for (const file of tabs[type].files) {
        if (file.status !== 'done' || !file.jobId) continue;
        if (autoDownloadedRef.current.has(file.jobId)) continue;
        autoDownloadedRef.current.add(file.jobId);

        const link = document.createElement('a');
        link.href = downloadUrl(file.jobId);
        if (file.outputName) link.download = file.outputName;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
    }
  }, [tabs]);

  // 每个 Tab 独立的输出文件名预览；只使用当前 Tab 的第一个兼容文件。
  useEffect(() => {
    const tab = tabs[activeTab];
    const shouldPreview =
      activePhase === 'idle' &&
      !submitting &&
      !uploading &&
      tab.selectedId &&
      activeFirstCompatible;

    if (!shouldPreview) {
      setTabs((current) => {
        const currentTab = current[activeTab];
        if (!currentTab.previewName && !currentTab.previewError) return current;
        return {
          ...current,
          [activeTab]: { ...currentTab, previewName: '', previewError: null },
        };
      });
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      previewOutputName(
        activeFirstCompatible.upload.fileId,
        activeTabState.selectedId!,
        activeTabState.values,
        activeTabState.outputNameTemplate,
        controller.signal,
      )
        .then((result) => {
          if (cancelled) return;
          setTabs((current) => ({
            ...current,
            [activeTab]: {
              ...current[activeTab],
              previewName: result.preview,
              previewError: null,
            },
          }));
        })
        .catch((previewFailure: unknown) => {
          if (cancelled) return;
          if (previewFailure instanceof DOMException && previewFailure.name === 'AbortError') {
            return;
          }
          setTabs((current) => ({
            ...current,
            [activeTab]: {
              ...current[activeTab],
              previewName: '',
              previewError:
                previewFailure instanceof Error ? previewFailure.message : '无法生成预览',
            },
          }));
        });
    }, 220);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    activeTab,
    activePhase,
    submitting,
    uploading,
    activeFirstCompatible?.upload.fileId,
    activeTabState.selectedId,
    activeTabState.values,
    activeTabState.outputNameTemplate,
  ]);

  // 当前 Tab 的动态 options；每个 Tab 的物品选择互不影响。
  useEffect(() => {
    const tab = tabs[activeTab];
    if (
      activePhase !== 'idle' ||
      submitting ||
      uploading ||
      !tab.selectedId ||
      !activeFirstCompatible
    ) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      resolveOperationSchema(
        activeFirstCompatible.upload.fileId,
        tab.selectedId!,
        tab.values,
      )
        .then((resolved) => {
          if (cancelled) return;
          setTabs((current) => {
            const currentTab = current[activeTab];
            if (currentTab.selectedId !== resolved.id) return current;

            const operations = currentTab.operations.map((operation) =>
              operation.id === resolved.id ? resolved : operation,
            );
            let values = currentTab.values;
            let changed = false;
            const nextValues = { ...values };

            for (const param of resolved.params) {
              if (!isParamVisible(param, values)) continue;
              if (param.type !== 'select' || !param.options) continue;
              const available = param.options
                .filter((option) => !option.disabled)
                .map((option) => option.value);
              if (available.length === 0) continue;
              const value = String(values[param.key] ?? '');
              if (available.includes(value)) continue;
              const fallback = available.includes(String(param.default))
                ? param.default
                : available[0];
              if (fallback !== undefined) {
                nextValues[param.key] = fallback as ParamValue;
                changed = true;
              }
            }
            if (changed) values = nextValues;

            return {
              ...current,
              [activeTab]: { ...currentTab, operations, values },
            };
          });
        })
        .catch(() => {
          // schema 刷新失败不阻塞提交，最终仍由服务端校验。
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activeTab,
    activePhase,
    submitting,
    uploading,
    activeFirstCompatible?.upload.fileId,
    activeTabState.selectedId,
    activeTabState.values,
  ]);

  async function handleFiles(incoming: File[]) {
    if (!incoming.length || uploading) return;

    setUploading(true);
    setError(null);
    setUploadFailures([]);

    const failures: UploadFailure[] = [];
    let configOptions = savedOptions;
    if (!configOptions) {
      try {
        const config = await getConfig();
        configOptions = config.lastOptions;
        setSavedOptions(configOptions);
      } catch (configError) {
        console.warn('读取配置文件失败', configError);
      }
    }
    const replaceTabs = new Set(
      TAB_ORDER.filter((type) => phaseForFiles(tabs[type].files) === 'done'),
    );
    const replacedTabs = new Set<MediaType>();
    const seenKeys = new Set<string>();
    for (const type of TAB_ORDER) {
      if (replaceTabs.has(type)) continue;
      for (const file of tabs[type].files) seenKeys.add(file.key);
      for (const file of tabs[type].pending) seenKeys.add(file.key);
    }

    const candidates: File[] = [];
    for (const file of incoming) {
      const key = fileDedupeKey(file);
      if (seenKeys.has(key)) {
        failures.push({ filename: file.name, error: '重复文件，已忽略' });
        continue;
      }
      seenKeys.add(key);
      candidates.push(file);
    }
    let firstNewType: MediaType | null = null;

    try {
      let cursor = 0;
      const worker = async () => {
        while (true) {
          const index = cursor;
          cursor += 1;
          if (index >= candidates.length) return;
          const file = candidates[index]!;
          const key = fileDedupeKey(file);

          try {
            const uploaded = await uploadFile(file);
            let operations = uploaded.operations;
            if (!operations) {
              try {
                operations = await getOperations(uploaded.fileId);
              } catch (operationError) {
                await deleteFile(uploaded.fileId).catch(() => {});
                throw operationError;
              }
            }

            const mediaType = mediaTypeOf(uploaded);
            const queued: QueuedFile = {
              key,
              upload: uploaded,
              operations,
              status: 'ready',
            };

            setTabs((current) => {
              const next: TabsState = { ...current };
              const tab = next[mediaType];
              const tabBusy =
                hasActiveFiles(tab.files) ||
                tab.pending.length > 0 ||
                (submitting && mediaType === activeTab);
              if (tabBusy) {
                next[mediaType] = {
                  ...tab,
                  pending: [...tab.pending, queued],
                  lastOverall: Math.max(
                    tab.lastOverall,
                    Math.round(aggregateProgress(tab.files)),
                  ),
                };
                return next;
              }

              const replace =
                replaceTabs.has(mediaType) && !replacedTabs.has(mediaType);
              if (replace) replacedTabs.add(mediaType);
              const files = replace ? [queued] : [...tab.files, queued];
              const reconciled = reconcileTab(tab, files, false);
              const saved = configOptions?.[mediaType];
              const applied =
                saved && !savedAppliedRef.current.has(mediaType)
                  ? applySavedOptionsToTab(reconciled, saved)
                  : reconciled;
              next[mediaType] = applied;
              if (applied !== reconciled) {
                savedAppliedRef.current.add(mediaType);
              }
              return next;
            });

            if (!firstNewType) {
              firstNewType = mediaType;
              const activeHasContent =
                activeTabState.files.length > 0 ||
                activeTabState.pending.length > 0;
              if (!tabsWorking && !submitting && !activeHasContent) {
                setActiveTab(mediaType);
              }
            }
          } catch (uploadError) {
            failures.push({
              filename: file.name,
              error: uploadError instanceof Error ? uploadError.message : '上传失败',
            });
          }
        }
      };

      const workerCount = Math.min(UPLOAD_CONCURRENCY, candidates.length);
      await Promise.all(
        Array.from({ length: workerCount }, () => worker()),
      );

      setUploadFailures(failures);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function handleRemoveFile(type: MediaType, fileKey: string) {
    if (busy) return;
    const file = tabs[type].files.find((candidate) => candidate.key === fileKey);
    if (!file || file.status !== 'ready') return;

    setTabs((current) => {
      const tab = current[type];
      const files = tab.files.filter((candidate) => candidate.key !== fileKey);
      const lastOverall =
        files.length === 0 && tab.pending.length === 0 ? 0 : tab.lastOverall;
      return {
        ...current,
        [type]: { ...reconcileTab(tab, files), lastOverall },
      };
    });

    try {
      await deleteFile(file.upload.fileId);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : '删除文件失败');
    }
  }

  function selectOperation(operation: Operation) {
    if (activeControlsDisabled) return;
    if (operation.unavailable) {
      setError(
        `「${operation.label}」当前不可用：${
          operation.unavailableReason ?? '缺少运行依赖'
        }`,
      );
      return;
    }
    setTabs((current) => {
      const tab = current[activeTab];
      return {
        ...current,
        [activeTab]: {
          ...tab,
          selectedId: operation.id,
          values: Object.fromEntries(
            operation.params.map((param) => [param.key, param.default as ParamValue]),
          ),
          previewName: '',
          previewError: null,
        },
      };
    });
    setError(null);
  }

  function setValue(key: string, value: ParamValue) {
    setTabs((current) => {
      const tab = current[activeTab];
      return {
        ...current,
        [activeTab]: { ...tab, values: { ...tab.values, [key]: value } },
      };
    });
  }

  function setTemplate(value: string) {
    setTabs((current) => {
      const tab = current[activeTab];
      return {
        ...current,
        [activeTab]: { ...tab, outputNameTemplate: value },
      };
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const tabType = activeTab;
    const tab = tabs[tabType];
    const operation = tab.operations.find((item) => item.id === tab.selectedId);
    if (
      !operation ||
      phaseForFiles(tab.files) !== 'idle' ||
      submitting ||
      uploading
    ) {
      return;
    }

    const compatible = compatibleFiles(tab.files, operation);
    if (compatible.length === 0) {
      setError('当前操作没有可处理的兼容文件');
      return;
    }

    setSubmitting(true);
    setError(null);
    setTabs((current) => ({
      ...current,
      [tabType]: { ...current[tabType], lastOverall: 0 },
    }));

    const nextSaved: Partial<Record<MediaType, SavedTabOptions>> = {
      ...(savedOptions ?? {}),
      [tabType]: {
        operationId: operation.id,
        values: tab.values,
        outputNameTemplate: tab.outputNameTemplate,
      },
    };
    setSavedOptions(nextSaved);
    void saveLastOptions(nextSaved).catch((saveError) => {
      console.warn('保存上次选项失败', saveError);
    });

    const outcomes = new Map<string, Partial<QueuedFile>>();
    const cleanupIds: string[] = [];
    for (const file of tab.files) {
      if (!fileSupportsOperation(file, operation)) {
        outcomes.set(file.key, {
          status: 'blocked',
          error: `当前操作不支持 ${fileKind(file.upload.filename)} 文件`,
        });
        cleanupIds.push(file.upload.fileId);
      }
    }

    try {
      for (const file of compatible) {
        try {
          const { jobId } = await runJob(
            file.upload.fileId,
            operation.id,
            tab.values,
            tab.outputNameTemplate,
          );
          outcomes.set(file.key, {
            status: 'queued',
            jobId,
            progress: 0,
            indeterminate: false,
            error: undefined,
          });
        } catch (runError) {
          outcomes.set(file.key, {
            status: 'error',
            progress: 100,
            error: runError instanceof Error ? runError.message : '提交任务失败',
          });
          cleanupIds.push(file.upload.fileId);
        }
      }

      setTabs((current) => {
        const currentTab = current[tabType];
        const files = currentTab.files.map((file) => {
          const outcome = outcomes.get(file.key);
          return outcome ? { ...file, ...outcome } : file;
        });
        return {
          ...current,
          [tabType]: { ...currentTab, files, lastOverall: 0 },
        };
      });

      void Promise.allSettled(
        cleanupIds.map((fileId) => deleteFile(fileId)),
      );
    } finally {
      setSubmitting(false);
    }
  }

  function renderParam(param: ParamSchema) {
    const value = activeTabState.values[param.key];
    const options = param.options ?? [];
    const selectedOption = options.find((option) => option.value === String(value));
    const allOptionsDisabled = options.length > 0 && options.every((option) => option.disabled);
    const disabled = activeControlsDisabled || param.disabled === true;
    const fieldId = `param-${param.key}`;

    return (
      <div
        key={param.key}
        className={param.type === 'boolean' ? 'sm:col-span-2' : undefined}
      >
        {param.type === 'boolean' ? (
          <label
            htmlFor={fieldId}
            className={`flex items-start gap-3 rounded-xl border border-[var(--cyan-200)] bg-white p-3.5 transition ${
              param.disabled
                ? 'cursor-not-allowed opacity-50'
                : 'cursor-pointer hover:border-[var(--cyan-500)]'
            }`}
          >
            <input
              id={fieldId}
              type="checkbox"
              className="peer sr-only"
              checked={value === true}
              disabled={disabled}
              onChange={(event) => setValue(param.key, event.target.checked)}
            />
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--cyan-500)] bg-white text-[10px] text-cyan-600 transition peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-600/40 peer-focus-visible:ring-offset-2 ${
                value === true ? 'text-cyan-600' : 'text-transparent'
              }`}
              aria-hidden="true"
            >
              ✓
            </span>
            <span>
              <span className="block text-sm text-teal-900">{param.label}</span>
              {param.hint && (
                <span className="mt-0.5 block text-xs leading-5 text-teal-900/75">
                  {param.hint}
                </span>
              )}
            </span>
          </label>
        ) : (
          <>
            <label
              htmlFor={fieldId}
              className="mb-1.5 block text-sm text-teal-900"
            >
              {param.label}
            </label>

            {param.type === 'select' && (
              <div className="relative">
                <select
                  id={fieldId}
                  className="field-input peer appearance-none pr-9"
                  value={String(value ?? '')}
                  disabled={disabled || allOptionsDisabled}
                  onChange={(event) => setValue(param.key, event.target.value)}
                >
                  {options.map((option) => (
                    <option
                      key={option.value}
                      value={option.value}
                      disabled={option.disabled}
                    >
                      {option.label}
                    </option>
                  ))}
                </select>
                <span
                  className="pointer-events-none absolute right-3.5 top-1/2 flex -translate-y-1/2 flex-col gap-0.5 text-gray-500 peer-disabled:opacity-30"
                  aria-hidden="true"
                >
                  <svg viewBox="0 0 8 5" className="h-1 w-1.5 fill-current">
                    <path d="M4 0 8 5H0z" />
                  </svg>
                  <svg viewBox="0 0 8 5" className="h-1 w-1.5 fill-current">
                    <path d="M4 5 0 0h8z" />
                  </svg>
                </span>
              </div>
            )}

            {param.type === 'number' && (
              <input
                id={fieldId}
                type="number"
                className="field-input"
                value={typeof value === 'number' ? value : Number(value) || 0}
                min={param.min}
                max={param.max}
                step={param.step}
                disabled={disabled}
                onChange={(event) => {
                  const next = event.target.value;
                  setValue(param.key, next === '' ? (param.min ?? 0) : Number(next));
                }}
              />
            )}

            {param.type === 'text' && (
              <input
                id={fieldId}
                type="text"
                className="field-input"
                value={String(value ?? '')}
                disabled={disabled}
                onChange={(event) => setValue(param.key, event.target.value)}
              />
            )}

            {param.hint && (
              <p className="mt-1.5 text-xs leading-5 text-teal-900/75">{param.hint}</p>
            )}
            {selectedOption?.hint && (
              <p className="mt-1.5 text-xs leading-5 text-amber-600">
                {selectedOption.hint}
              </p>
            )}
          </>
        )}
      </div>
    );
  }

  const uploadDisabled = uploading;
  const activeFileCount = activeTabState.files.length;
  const activePendingCount = activeTabState.pending.length;
  const activeTabIndex = TAB_ORDER.indexOf(activeTab);
  const hasFileListContent =
    activeFileCount > 0 || activePendingCount > 0 || uploadFailures.length > 0;

  return (
    <div className="min-h-screen">
      <header
        data-layout="banner"
        className="border-b border-[var(--cyan-200)] bg-white"
      >
        <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-[clamp(1.25rem,4vw,2rem)] py-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="avatar-ring logo-mark flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-sm text-teal-900">
              <span className="inline-block -translate-y-0.5">ff</span>
            </div>
            <div className="min-w-0">
              <p className="title-mark truncate text-sm tracking-tight text-teal-900">
                easyFFmpeg
              </p>
            </div>
          </div>

          <div className="flex min-w-0 justify-center">
            <div
              className="tab"
              role="tablist"
              aria-label="媒体类型"
              style={{ '--tab-i': activeTabIndex } as CSSProperties}
            >
              {TAB_ORDER.map((type) => {
                const active = type === activeTab;
                const state = tabIndicatorState(
                  tabs[type].files,
                  seenTabs[type],
                  active,
                );
                return (
                  <button
                    key={type}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-tab={type}
                    data-tab-state={state}
                    onClick={() => {
                      if (phaseForFiles(tabs[type].files) === 'done') {
                        setSeenTabs((previous) =>
                          previous[type]
                            ? previous
                            : { ...previous, [type]: true },
                        );
                      }
                      setActiveTab(type);
                    }}
                    className={`tab-item${active ? ' is-active' : ''}`}
                  >
                    <span className="tab-indicator" aria-hidden="true">
                      <span className="tab-dot" />
                    </span>
                    {TAB_LABELS[type]}
                    <span className="tab-count">
                      {tabs[type].files.length + tabs[type].pending.length}
                    </span>
                  </button>
                );
              })}
              <span className="tab-underline" aria-hidden="true" />
            </div>
          </div>

          <AboutMenu />
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-[clamp(1.25rem,4vw,2rem)] pb-12 pt-6">
        <div className="grid gap-6 sm:grid-cols-[minmax(320px,380px)_minmax(0,1fr)]">
          <aside
            data-layout="queue"
            data-dropzone="true"
            aria-label="文件队列，可将文件拖放到此区域"
            onDragEnter={(event) => {
              event.preventDefault();
              if (!uploadDisabled && Array.from(event.dataTransfer.types).includes('Files')) {
                setDragActive(true);
              }
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setDragActive(false);
              }
            }}
            onDragOver={(event) => {
              event.preventDefault();
              if (!uploadDisabled) event.dataTransfer.dropEffect = 'copy';
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragActive(false);
              if (uploadDisabled) return;
              const files = Array.from(event.dataTransfer.files ?? []);
              if (files.length > 0) void handleFiles(files);
            }}
            className={`drop-box relative space-y-4 self-start transition ${
              dragActive ? 'is-drag-over' : ''
            }`}
          >
            <span className="drop-box-label">拖动到此处</span>
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 z-[2] flex items-center justify-center text-center text-[24px] leading-tight text-teal-600 transition-opacity duration-300 ease-out ${
                dragActive ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <span>
                松开
                <br />
                上传
              </span>
            </span>
            <input
              ref={inputRef}
              id="file-input"
              type="file"
              multiple
              className="hidden"
              disabled={uploadDisabled}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length > 0) void handleFiles(files);
              }}
            />
        <div className="flex items-center justify-center">
              <button
                type="button"
                data-action="upload"
                disabled={uploadDisabled}
                onClick={() => {
                  if (!uploadDisabled) inputRef.current?.click();
                }}
                className={`group inline-flex h-8 items-center justify-center gap-2 bg-transparent px-2 text-sm leading-none text-cyan-600 transition hover:text-cyan-300 ${
                  uploadDisabled ? 'cursor-not-allowed opacity-50' : ''
                }`}
              >
                {uploading ? (
                  <Spinner className="h-4 w-4 shrink-0 text-cyan-600 transition group-hover:text-cyan-300" />
                ) : (
                  <svg
                    className="h-4 w-4 shrink-0 text-cyan-600 transition group-hover:text-cyan-300"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"
                    />
                  </svg>
                )}
                <span>
                  {uploading ? '正在上传' : '上传文件'}
                </span>
              </button>
            </div>

            {error && (
              <div className="flex min-w-0 items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                <span className="min-w-0 flex-1 truncate" title={error}>
                  {error}
                </span>
              </div>
            )}

            <section
              className={`overflow-hidden ${
                hasFileListContent ? '' : 'hidden sm:block'
              }`}
            >
                <div className="divide-y divide-[var(--cyan-100)]">
                  {activePendingCount > 0 && (
                    <div className="px-5 py-2 text-xs leading-5 text-teal-900/65">
                      下一批：{activePendingCount} 个文件已暂存，当前批次结束后自动加入
                    </div>
                  )}
                  {activeFileCount > 0 &&
                    [...activeTabState.files].reverse().map((file) => {
                    const done =
                      file.status === 'done' && Boolean(file.outputName);
                    const displayName = done ? file.outputName! : file.upload.filename;
                    const displaySize = done
                      ? (file.outputSizeBytes ?? 0)
                      : file.upload.size;
                    const displayKind = fileKind(displayName);
                    const summary = done
                      ? fileSummary(displayKind, outputCodec(displayName, activeTab), displaySize)
                      : sourceSummary(file.upload);

                    return (
                      <div
                        key={file.key}
                        data-file-key={file.key}
                        data-file-status={file.status}
                        data-output-name={done ? file.outputName : undefined}
                        data-job-id={file.jobId}
                        className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${
                          done ? 'opacity-60 grayscale' : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-stretch gap-3">
                          <FilePreview file={file} label={displayKind} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="truncate text-sm text-teal-900">
                                {displayName}
                              </p>

                            </div>
                            <p className="mt-0.5 truncate font-mono text-xs text-teal-900/75">
                              {summary}
                            </p>
                            {(file.status === 'error' || file.status === 'blocked') && file.error && (
                              <p className="mt-1 break-all text-xs text-red-600">
                                {file.error}
                              </p>
                            )}
                          </div>
                        </div>

                        {file.status === 'ready' && (
                          <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                            <button
                              type="button"
                              className="btn-secondary px-3 py-1.5 text-xs hover:bg-cyan-500/80 hover:text-white"
                              disabled={busy}
                              onClick={() => void handleRemoveFile(activeTab, file.key)}
                            >
                              移除
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {uploadFailures.map((failure, index) => (
                    <div
                      key={`${failure.filename}-${index}`}
                      className="flex min-w-0 items-baseline gap-1 px-5 py-3 text-xs leading-5 text-amber-600"
                    >
                      <span
                        className="max-w-[45%] shrink-0 truncate "
                        title={failure.filename}
                      >
                        {failure.filename}
                      </span>
                      <span
                        className="min-w-0 flex-1 truncate"
                        title={failure.error}
                      >
                        ：{failure.error}
                      </span>
                    </div>
                  ))}
                  {!hasFileListContent && (
                    <div className="min-h-[88px] px-5 py-4" aria-hidden="true" />
                  )}
                </div>
            </section>

          </aside>

          <section data-layout="workspace" className="min-w-0 space-y-6">
            <TabStatusSummary
              files={activeTabState.files}
              mediaType={activeTab}
              lastOverall={activeTabState.lastOverall}
            />

            {activeFileCount === 0 && (
              <div
                data-params-placeholder="true"
                className="px-5 py-10 text-center text-sm leading-6 text-teal-900/75"
              >
                上传文件后，在这里选择操作并填写参数。
              </div>
            )}

            {activePhase !== 'idle' && activeFileCount > 0 && (
              <div className="px-5 py-10 text-center text-sm leading-6 text-teal-900/75">
                {activePhase === 'working'
                  ? '本 Tab 正在处理，参数已锁定；可在左侧队列查看当前文件。'
                  : '本 Tab 已完成；上传新文件可创建新批次。'}
              </div>
            )}

            <FadeOut
              key={activeTab}
              show={activePhase === 'idle' && activeFileCount > 0}
            >
            {activeFileCount > 0 && (
              <section>
                <div className="mb-4 flex items-end justify-between">
                  <div>
                    <h2 className="text-lg tracking-tight text-teal-900">
                      可用操作
                    </h2>
                  </div>
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--cyan-600)] bg-white text-[11px] text-[var(--cyan-600)]">
                    {activeTabState.operations.length}
                  </span>
                </div>

                {activeTabState.operations.length === 0 ? (
                  <div className="card px-5 py-8 text-center text-sm text-teal-900/75">
                    当前 Tab 没有可用操作。
                  </div>
                ) : (
                  <div className="space-y-5">
                    {activeGrouped.map((group) => (
                      <div key={group.category}>
                        <p className="mb-2 text-[11px] uppercase tracking-[0.15em] text-teal-900/65">
                          {CATEGORY_LABELS[group.category]}
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {group.operations.map((operation) => {
                            const active = operation.id === activeTabState.selectedId;
                            const supported = compatibleFiles(
                              activeTabState.files,
                              operation,
                            ).length;
                            return (
                              <button
                                type="button"
                                key={operation.id}
                                onClick={() => selectOperation(operation)}
                                disabled={activeControlsDisabled}
                                aria-disabled={operation.unavailable || activeControlsDisabled}
                                title={operation.unavailableReason}
                                data-operation-id={operation.id}
                                className={`card group p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${
                                  operation.unavailable
                                    ? 'cursor-not-allowed bg-white opacity-70'
                                    : 'hover:-translate-y-0.5 hover:border-[var(--cyan-200)] hover:bg-white'
                                } ${active ? 'border-[var(--cyan-500)] ring-2 ring-cyan-600/30' : ''}`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <p className="text-sm text-teal-900">
                                        {operation.label}
                                      </p>
                                      {operation.unavailable && (
                                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-700">
                                          不可用
                                        </span>
                                      )}
                                    </div>
                                    {operation.description && (
                                      <p className="mt-1 text-xs leading-5 text-teal-900/75">
                                        {operation.description}
                                      </p>
                                    )}
                                    {operation.unavailable && (
                                      <p
                                        className="mt-2 truncate rounded-lg bg-amber-50 px-2.5 py-2 text-[11px] leading-5 text-amber-700"
                                        title={operation.unavailableReason ?? '缺少运行依赖'}
                                      >
                                        点击查看原因：{operation.unavailableReason ?? '缺少运行依赖'}
                                      </p>
                                    )}
                                    <p className="mt-2 text-[11px] text-teal-900/75">
                                      可处理 {supported}/{activeTabState.files.length} 个文件
                                    </p>
                                  </div>
                                  <span
                                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] transition ${
                                      active
                                        ? 'border-[var(--cyan-500)] bg-white text-cyan-600'
                                        : 'border-[var(--cyan-500)] bg-white text-transparent'
                                    }`}
                                    aria-hidden="true"
                                  >
                                    {active ? '✓' : ''}
                                  </span>
                                </div>
                                <div className="mt-3 flex flex-wrap gap-1">
                                  {operation.accept.slice(0, 6).map((ext) => (
                                    <span
                                      key={ext}
                                      className="rounded-md border border-[var(--cyan-500)] bg-white px-1.5 py-0.5 text-[10px] text-teal-900/75"
                                    >
                                      {ext}
                                    </span>
                                  ))}
                                  {operation.accept.length > 6 && (
                                    <span className="rounded-md border border-[var(--cyan-500)] bg-white px-1.5 py-0.5 text-[10px] text-teal-900/75">
                                      +{operation.accept.length - 6}
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {activeSelected && activeTabState.files.length > 0 && (
              <section data-params-panel="true" className="card overflow-hidden">
                {activeIncompatible.length > 0 && (
                  <div className="m-4 mb-0 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700">
                    <p className="">
                      以下文件不支持当前操作，提交时会跳过：{activeIncompatible.length}
                    </p>
                    <ul className="mt-1 space-y-0.5">
                      {activeIncompatible.map((file) => (
                        <li
                          key={file.key}
                          className="truncate"
                          title={file.upload.filename}
                        >
                          {file.upload.filename}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="mx-5 border-b border-[var(--cyan-200)] py-4 sm:mx-6">
                  <p className="eyebrow mb-1.5">参数</p>
                  <h2 className="text-lg tracking-tight text-teal-900">
                    {activeSelected.label}
                  </h2>
                  {activeSelected.description && (
                    <p className="mt-1 text-xs leading-5 text-teal-900/75">
                      {activeSelected.description}
                    </p>
                  )}
                  <p className="mt-2 text-xs leading-5 text-teal-900/75">
                    本操作将处理 {activeCompatible.length} 个兼容文件
                    {activeBlocked > 0
                      ? `；另有 ${activeBlocked} 个文件类型不匹配，提交时会单独拦截。`
                      : '。'}
                  </p>
                </div>

                <form onSubmit={(event) => void handleSubmit(event)} className="p-5 sm:p-6">
                  <div className="mb-6">
                    <label
                      htmlFor="output-name-template"
                      className="mb-1.5 block text-sm text-teal-900"
                    >
                      输出文件名
                    </label>
                    <input
                      id="output-name-template"
                      type="text"
                      className="field-input bg-white font-mono text-xs"
                      value={activeTabState.outputNameTemplate}
                      maxLength={200}
                      disabled={activeControlsDisabled}
                      onChange={(event) => setTemplate(event.target.value)}
                    />
                    <p className="mt-2 text-xs leading-5 text-teal-900/75">
                      预览：
                      <span className="ml-1 break-all font-mono text-teal-900">
                        {activeTabState.previewName ||
                          (activeTabState.previewError ? '无法生成' : '正在生成…')}
                      </span>
                    </p>
                    <p className="mt-1 text-[11px] leading-5 text-teal-900/65">
                      默认模板：音频为 `%album artist% - %title%`，视频和图片为 `%filename%`（文件原名）；批量预览取当前 Tab 第一个兼容文件，其他文件逐个渲染。
                    </p>
                    {activeTabState.previewError && (
                      <p className="mt-1 text-[11px] leading-5 text-amber-600">
                        预览不可用：{activeTabState.previewError}
                      </p>
                    )}
                  </div>

                  {visibleParams.length === 0 ? (
                    <p className="text-sm text-teal-900/75">该操作没有可配置参数。</p>
                  ) : (
                    <div className="grid gap-5 sm:grid-cols-2">
                      {visibleParams.map((param) => renderParam(param))}
                    </div>
                  )}

                  <div className="mt-7 flex flex-col gap-3 border-t border-[var(--cyan-200)] pt-5 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs leading-5 text-teal-900/75">
                      参数只作用于当前 Tab；兼容文件逐个入队，不兼容文件会显示在队列中。
                    </p>
                    <button
                      type="submit"
                      className="btn-primary min-w-40"
                      disabled={!canSubmit}
                    >
                      {submitting ? (
                        <>
                          <Spinner />
                          提交中…
                        </>
                      ) : activeCompatible.length > 1 ? (
                        `开始处理 ${activeCompatible.length} 个文件`
                      ) : (
                        '开始处理'
                      )}
                    </button>
                  </div>
                </form>
              </section>
            )}
            </FadeOut>
          </section>
        </div>
      </main>
    </div>
  );
}

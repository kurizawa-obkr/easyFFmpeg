/**
 * 多文件 Tab 的纯数据模型与派生计算。
 *
 * 这里不依赖 React，便于保持 App.tsx 只做状态与渲染。
 */

import type {
  MediaType,
  Operation,
  ParamValues,
  UploadResponse,
} from './types';

export const TAB_ORDER: MediaType[] = ['audio', 'video', 'image'];

export const TAB_LABELS: Record<MediaType, string> = {
  audio: '音频',
  video: '视频',
  image: '图片',
};

export const DEFAULT_OUTPUT_NAME_TEMPLATE = '%album artist% - %title%';
export const DEFAULT_FILENAME_OUTPUT_TEMPLATE = '%filename%';

export function defaultOutputNameTemplate(mediaType: MediaType): string {
  return mediaType === 'audio'
    ? DEFAULT_OUTPUT_NAME_TEMPLATE
    : DEFAULT_FILENAME_OUTPUT_TEMPLATE;
}

export type FileStatus = 'ready' | 'queued' | 'running' | 'done' | 'error' | 'blocked';
export type TabPhase = 'idle' | 'working' | 'done';

export interface QueuedFile {
  key: string;
  upload: UploadResponse;
  /** 该文件在服务端实际可用的操作（已按扩展名等过滤）。 */
  operations: Operation[];
  status: FileStatus;
  jobId?: string;
  progress?: number;
  indeterminate?: boolean;
  runningMessage?: string;
  outputName?: string;
  outputSizeBytes?: number;
  error?: string;
}

export interface TabState {
  mediaType: MediaType;
  files: QueuedFile[];
  /** 当前批次处理中时新上传的文件，等当前批次结束后转入 files。 */
  pending: QueuedFile[];
  /** 最近一个已结束批次的最终进度；新批次提交前保持显示。 */
  lastOverall: number;
  operations: Operation[];
  selectedId: string | null;
  values: ParamValues;
  outputNameTemplate: string;
  previewName: string;
  previewError: string | null;
}

export type TabsState = Record<MediaType, TabState>;

export interface UploadFailure {
  filename: string;
  error: string;
}

export function createEmptyTab(mediaType: MediaType): TabState {
  return {
    mediaType,
    files: [],
    pending: [],
    lastOverall: 0,
    operations: [],
    selectedId: null,
    values: {},
    outputNameTemplate: defaultOutputNameTemplate(mediaType),
    previewName: '',
    previewError: null,
  };
}

export function createEmptyTabs(): TabsState {
  return {
    audio: createEmptyTab('audio'),
    video: createEmptyTab('video'),
    image: createEmptyTab('image'),
  };
}

export function fileDedupeKey(file: {
  name: string;
  size: number;
  lastModified: number;
}): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

export function operationDefaults(operation: Operation): ParamValues {
  const values: ParamValues = {};
  for (const param of operation.params) {
    values[param.key] = param.default as ParamValues[string];
  }
  return values;
}

/** 当前文件是否支持该操作（各文件 operations 已由后端按扩展名/文件类型过滤）。 */
export function fileSupportsOperation(file: QueuedFile, operation: Operation): boolean {
  return file.operations.some((candidate) => candidate.id === operation.id);
}

export function compatibleFiles(files: QueuedFile[], operation: Operation): QueuedFile[] {
  return files.filter((file) => fileSupportsOperation(file, operation));
}

/** 当前 Tab 中所有文件支持的操作并集，保留首次出现的顺序。 */
export function unionOperations(files: QueuedFile[]): Operation[] {
  const operations = new Map<string, Operation>();
  for (const file of files) {
    for (const operation of file.operations) {
      if (!operations.has(operation.id)) operations.set(operation.id, operation);
    }
  }
  return [...operations.values()];
}

export function hasActiveFiles(files: QueuedFile[]): boolean {
  return files.some((file) => file.status === 'queued' || file.status === 'running');
}

export function phaseForFiles(files: QueuedFile[]): TabPhase {
  if (hasActiveFiles(files)) return 'working';
  if (files.some((file) => ['done', 'error', 'blocked'].includes(file.status))) {
    return 'done';
  }
  return 'idle';
}

export function currentBatchFile(files: QueuedFile[]): QueuedFile | undefined {
  return (
    files.find((file) => file.status === 'running') ??
    files.find((file) => file.status === 'queued')
  );
}

/** 本 Tab 的加权总进度；blocked 文件不计入已提交文件。 */
export function aggregateProgress(files: QueuedFile[]): number {
  const attempted = files.filter((file) =>
    ['queued', 'running', 'done', 'error'].includes(file.status),
  );
  if (attempted.length === 0) return 0;

  const completed = attempted.filter((file) =>
    ['done', 'error'].includes(file.status),
  ).length;
  const running = attempted.find((file) => file.status === 'running');
  const runningFraction = (running?.progress ?? 0) / 100;

  return Math.max(
    0,
    Math.min(100, ((completed + runningFraction) / attempted.length) * 100),
  );
}

export function totalBytes(files: QueuedFile[]): number {
  return files.reduce((sum, file) => sum + (file.upload.size || 0), 0);
}

/**
 * 文件队列变化后重新计算操作并集。
 * resetSelection 用于“已完成的 Tab 被新一批文件替换”时清空旧选择。
 */
export function reconcileTab(
  tab: TabState,
  files: QueuedFile[],
  resetSelection = false,
): TabState {
  const union = unionOperations(files);
  // 保留已求值过的动态 schema；新增/删除文件不应把当前选项回退到默认值。
  const operations = union.map(
    (operation) =>
      tab.operations.find((existing) => existing.id === operation.id) ?? operation,
  );
  let selectedId = resetSelection ? null : tab.selectedId;
  let values = resetSelection ? {} : tab.values;

  let selected = selectedId
    ? operations.find((operation) => operation.id === selectedId)
    : undefined;
  if (!selected || selected.unavailable) {
    selected = operations.find((operation) => !operation.unavailable);
    selectedId = selected?.id ?? null;
    values = selected ? operationDefaults(selected) : {};
  }

  return {
    ...tab,
    files,
    operations,
    selectedId,
    values,
    previewName: '',
    previewError: null,
  };
}

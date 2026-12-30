/**
 * 与后端下发结构对齐的前端类型。
 * 前端不包含 default/options 的业务函数，只接收服务端求值后的纯数据。
 */

export interface StreamInfo {
  index: number;
  type: 'audio' | 'video' | 'subtitle';
  codec: string;
  sampleRate?: number;
  channels?: number;
  bitDepth?: number;
  bitrate?: number;
  attachedPic?: boolean;
}

export interface MediaInfo {
  kind: 'av' | 'image';
  /** 纯音频 / 含视频 / 纯图片；用于三个 Tab。 */
  mediaType: MediaType;
  formatName: string;
  /** 实际输入扩展名；解密后为真实音频扩展名。 */
  sourceExt?: string;
  durationSec: number;
  sizeBytes: number;
  streams: StreamInfo[];
  audio?: StreamInfo;
  /** kind === 'image' 时的尺寸、格式与 Alpha 信息。 */
  image?: {
    width: number;
    height: number;
    formatName: string;
    hasAlpha: boolean;
    animated?: boolean;
  };
  /** 合并 format 与音频流的标签，键为小写。 */
  metadata: Record<string, string>;
}

export type MediaType = 'audio' | 'video' | 'image';

export interface UploadResponse {
  fileId: string;
  filename: string;
  size: number;
  media: MediaInfo;
  /** 新版服务端会随上传一并返回已解析操作；旧服务端可回退 getOperations。 */
  operations?: Operation[];
}

export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
  hint?: string;
}

export interface ShowIfCondition {
  key: string;
  equals: unknown;
}

export type ParamType = 'select' | 'number' | 'text' | 'boolean';

export interface ParamSchema {
  key: string;
  label: string;
  type: ParamType;
  default: unknown;
  options?: Option[];
  min?: number;
  max?: number;
  step?: number;
  showIf?: ShowIfCondition[];
  disabled?: boolean;
  hint?: string;
}

export type OperationCategory = 'audio' | 'video' | 'image' | 'other';

export interface Operation {
  id: string;
  category: OperationCategory;
  label: string;
  description?: string;
  accept: string[];
  params: ParamSchema[];
  unavailable?: boolean;
  unavailableReason?: string;
  runningMessage?: string;
}

export type ParamValue = string | number | boolean;
export type ParamValues = Record<string, ParamValue>;

export interface SavedTabOptions {
  operationId?: string;
  values?: ParamValues;
  outputNameTemplate?: string;
}

export interface AppConfig {
  debug: boolean;
  lastOptions: Partial<Record<MediaType, SavedTabOptions>>;
}

export type JobStatus = 'queued' | 'running' | 'done' | 'error';

export interface Job {
  status: JobStatus;
  progress?: number;
  /** 外部 AI 进程无法上报百分比。 */
  indeterminate?: boolean;
  runningMessage?: string;
  error?: string;
  outputName?: string;
  outputSizeBytes?: number;
}

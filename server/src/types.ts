/**
 * 后端共享类型。
 *
 * 这些类型是前后端契约的一部分：
 * - MediaInfo 由 ffprobe 探测得到；
 * - Operation / ParamSchema 描述一个可注册的功能；
 * - 函数型 default / options 只存在于服务端，HTTP 返回前会被求值。
 */

export type StreamType = 'audio' | 'video' | 'subtitle';

/** 前端 Tab 与后端并发 lane 共用的媒体类别。 */
export type MediaType = 'audio' | 'video' | 'image';

/** 单条媒体流的基础信息。 */
export interface StreamInfo {
  /** ffprobe 的全局 stream index，用于精确 map。 */
  index: number;
  type: StreamType;
  codec: string;
  sampleRate?: number;
  channels?: number;
  /** PCM 类流常见的位深。 */
  bitDepth?: number;
  bitrate?: number;
  /** 是否为封面等 attached_pic 视频流。 */
  attachedPic?: boolean;
}

/** 纯图片源的附加信息；kind === 'image' 时存在。 */
export interface ImageInfo {
  width: number;
  height: number;
  /** 归一化后的格式名，例如 'png'、'jpeg'、'webp'、'bmp'、'tiff'。 */
  formatName: string;
  /** 源图是否包含透明通道。 */
  hasAlpha: boolean;
  /** 是否为动图；动图不开放白边裁剪。 */
  animated?: boolean;
}

/** 上传文件的完整探测结果。 */
export interface MediaInfo {
  /** 音视频还是纯图片。图片没有 audio 流，也不应触发“无音频”警告。 */
  kind: 'av' | 'image';
  /** 纯音频 / 含视频 / 纯图片；用于前端 Tab 和后端并发 lane。 */
  mediaType: MediaType;
  /** ffprobe 的 format_name，例如 'mp3'、'png_pipe'。 */
  formatName: string;
  /** 实际输入文件的扩展名；解密后为真实音频扩展名。 */
  sourceExt?: string;
  durationSec: number;
  sizeBytes: number;
  streams: StreamInfo[];
  /** 第一条音频流；没有音频流（包括图片）时为 undefined。 */
  audio?: StreamInfo;
  /** kind === 'image' 时的尺寸、格式与透明通道信息。 */
  image?: ImageInfo;
  /** 合并 format 与音频流的标签，键统一转为小写。 */
  metadata: Record<string, string>;
}

/** 构建参数时可读取的上下文。 */
export interface BuildCtx {
  input: MediaInfo;
}

export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
  hint?: string;
}

export type ParamType = 'select' | 'number' | 'text' | 'boolean';

/** 声明式条件显隐：数组内全部满足才显示。 */
export interface ShowIfCondition {
  key: string;
  equals: unknown;
}

export interface ParamSchema {
  key: string;
  label: string;
  type: ParamType;
  /** 可以是常量，也可以按源文件信息动态计算。 */
  default: unknown | ((ctx: BuildCtx) => unknown);
  /** 可以是常量数组，也可以按当前参数和源文件信息动态计算。 */
  options?: Option[] | ((params: Record<string, any>, ctx: BuildCtx) => Option[]);
  min?: number;
  max?: number;
  step?: number;
  showIf?: ShowIfCondition[];
  /** 为 true 或返回 true 时前端灰化该项。 */
  disabled?: boolean | ((ctx: BuildCtx) => boolean);
  hint?: string;
}

export type OperationCategory = 'audio' | 'video' | 'image' | 'other';

/**
 * 可选的第二阶段处理。
 *
 * 典型场景：waifu2x 只能输出整数倍尺寸，且不提供 JPEG 质量参数；
 * 需要精确尺寸或可控 JPEG 质量时，先让 AI 输出无损 PNG 中间文件，
 * 再用 FFmpeg 做缩放/最终编码。
 */
export interface OperationPostProcess {
  /** 第二阶段的输入（第一阶段输出）扩展名，例如 '.png'。 */
  intermediateExt: string;
  /** 第二阶段二进制；缺省为 ffmpeg。 */
  binary?: string;
  /** 当前参数是否需要第二阶段；缺省表示始终需要。 */
  needed?: (params: Record<string, any>, ctx: BuildCtx) => boolean;
  /** 第二阶段 argv，最后一项必须是最终 outputPath。 */
  buildArgs: (
    intermediatePath: string,
    outputPath: string,
    params: Record<string, any>,
    ctx: BuildCtx,
  ) => string[];
}

export interface Operation {
  /** 命名空间化 ID，例如 audio.convert。 */
  id: string;
  category: OperationCategory;
  label: string;
  description?: string;
  /** 接受的扩展名，统一小写并带点。 */
  accept: string[];
  params: ParamSchema[];
  /** 执行本次操作的逻辑二进制；缺省为 ffmpeg。 */
  binary?: string;
  /** 仅对上传时解密过的 NCM/QMC/KGM/KWM 文件可用。 */
  requiresEncryptedSource?: boolean;
  /** 可选第二阶段；见 OperationPostProcess。 */
  postProcess?: OperationPostProcess;
  /** 依赖缺失时仍保留操作卡片，但标记为不可用，避免整个服务启动失败。 */
  unavailable?: boolean;
  unavailableReason?: string;
  /** 外部 AI 进程无法上报百分比时，前端显示的说明文案。 */
  runningMessage?: string;
  /** 返回可读中文错误，null 表示通过。 */
  validate?: (params: Record<string, any>, ctx: BuildCtx) => string | null;
  /** 返回输出扩展名，带点，例如 '.mp3'。 */
  outputExt: (params: Record<string, any>, ctx: BuildCtx) => string;
  /** 只返回 argv 数组，绝不拼接 shell 字符串。 */
  buildArgs: (
    inputPath: string,
    outputPath: string,
    params: Record<string, any>,
    ctx: BuildCtx,
  ) => string[];
}

/** 服务端求值后下发给前端的参数结构。 */
export interface ResolvedParamSchema {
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

/** 服务端求值后下发给前端的操作结构。 */
export interface PublicOperation {
  id: string;
  category: OperationCategory;
  label: string;
  description?: string;
  accept: string[];
  params: ResolvedParamSchema[];
  unavailable?: boolean;
  unavailableReason?: string;
  runningMessage?: string;
}

export type JobStatus = 'queued' | 'running' | 'done' | 'error';

/** GET /api/jobs/:jobId 的公开响应。 */
export interface PublicJob {
  status: JobStatus;
  progress?: number;
  /** 无法解析百分比的外部进程（例如 waifu2x）使用不确定进度条。 */
  indeterminate?: boolean;
  runningMessage?: string;
  error?: string;
  outputName?: string;
  /** 完成后的输出文件大小；用于前端把源文件信息替换为输出文件信息。 */
  outputSizeBytes?: number;
}

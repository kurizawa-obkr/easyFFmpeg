/**
 * 集中维护格式、编码、容器与位深相关的常量。
 *
 * 新增编码兼容项、输出容器或 WAV 位深时，优先只改本文件，
 * 操作实现与前端都不需要感知具体映射。
 */

import type { MediaInfo, Option } from './types.js';

/** 音频互转操作可接受的源扩展名（能探测到音频流即可）。 */
export const AUDIO_CONVERT_ACCEPT = [
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.flac',
  '.ogg',
  '.opus',
  '.ape',
  '.mp4',
  '.mov',
  '.mkv',
];

/** 音轨提取操作可接受的含音轨容器。 */
export const AUDIO_EXTRACT_ACCEPT = [
  '.mp4',
  '.mov',
  '.mkv',
  '.avi',
  '.webm',
  '.ts',
  '.flv',
];

/** 视频去音轨操作可接受的视频容器。 */
export const VIDEO_REMOVE_AUDIO_ACCEPT = [
  '.mp4',
  '.mov',
  '.m4v',
  '.mkv',
  '.avi',
  '.webm',
  '.ts',
  '.flv',
  '.wmv',
];

/** 图片格式转换操作可接受的源扩展名。 */
export const IMAGE_CONVERT_ACCEPT = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
];

/** waifu2x 只保证 jpg / png / webp 的输入输出。 */
export const IMAGE_UPSCALE_ACCEPT = ['.jpg', '.jpeg', '.png', '.webp'];

/** 图片转换的目标格式。 */
export const IMAGE_TARGET_OPTIONS: Option[] = [
  { value: 'png', label: 'PNG（无损）' },
  { value: 'jpeg', label: 'JPEG（有损）' },
  { value: 'webp', label: 'WebP' },
  { value: 'bmp', label: 'BMP（无压缩）' },
];

/** 目标格式 → 输出扩展名。JPEG 统一使用 .jpg。 */
export const IMAGE_TARGET_EXT: Record<string, string> = {
  png: '.png',
  jpeg: '.jpg',
  webp: '.webp',
  bmp: '.bmp',
};

/** 源图格式名 → 可读名称。 */
const IMAGE_FORMAT_LABELS: Record<string, string> = {
  png: 'PNG',
  jpeg: 'JPEG',
  webp: 'WebP',
  bmp: 'BMP',
  tiff: 'TIFF',
  gif: 'GIF',
};

export function imageFormatLabel(formatName: string | undefined): string {
  const normalized = (formatName ?? '').toLowerCase();
  return IMAGE_FORMAT_LABELS[normalized] ?? (normalized ? normalized.toUpperCase() : '图片');
}

/**
 * 默认目标格式：源是 PNG 时转 JPEG，否则转 PNG。
 * 避免默认输出与输入完全相同，同时保证默认是无损/常用的目标。
 */
export function defaultImageTarget(sourceFormat: string | undefined): string {
  return (sourceFormat ?? '').toLowerCase() === 'png' ? 'jpeg' : 'png';
}

/**
 * 图片质量 → FFmpeg 编码器参数。
 *
 * JPEG 的 -q:v 使用 2–31 且数值越小质量越高，因此把面向用户的 1–100
 * 映射到 [31, 2]；WebP 的 -quality 是 0–100，数值越大质量越高，直接使用。
 * PNG/BMP 忽略 quality（BMP 无压缩；PNG 使用无损 zlib）。
 */
export function imageQualityArgs(
  format: string,
  quality: number,
  keepAlpha: boolean,
): string[] {
  switch (format) {
    case 'jpeg': {
      const qscale = Math.round(31 - ((quality - 1) / 99) * 29);
      return ['-c:v', 'mjpeg', '-q:v', String(qscale)];
    }
    case 'webp':
      return ['-c:v', 'libwebp', '-quality', String(quality)];
    case 'png':
      return keepAlpha
        ? ['-c:v', 'png']
        : ['-c:v', 'png', '-pix_fmt', 'rgb24'];
    case 'bmp':
      return ['-c:v', 'bmp'];
    default:
      throw new Error(`不支持的图片目标格式：${format}`);
  }
}

/**
 * 单帧图片输出参数。
 * image2 系 muxer（jpeg/png/bmp）用 -update 1 抑制“缺少序列模式”的警告；
 * WebP 有独立的 muxer，不能传 -update。
 */
export function singleImageOutputArgs(format: string): string[] {
  return format === 'webp' ? [] : ['-update', '1'];
}


/**
 * 音频互转的目标格式选项。
 * 当扩展名与编码名不同时，统一显示为「编码 (扩展名)」。
 */
export const AUDIO_FORMAT_OPTIONS: Option[] = [
  { value: 'mp3', label: 'MP3' },
  { value: 'wav', label: 'PCM (WAV)' },
  { value: 'flac', label: 'FLAC' },
  { value: 'm4a', label: 'AAC (M4A)' },
  { value: 'alac', label: 'ALAC (M4A)' },
];

/** 这些源编码已经是不可逆有损压缩。 */
const LOSSY_AUDIO_CODECS = new Set([
  'mp3',
  'mp2',
  'aac',
  'vorbis',
  'opus',
  'ac3',
  'eac3',
  'wmav1',
  'wmav2',
  'wmapro',
  'dts',
  'cook',
  'atrac3',
  'atrac3p',
  'speex',
]);

/** 目标的音频编码；WAV 使用 PCM 视为无损。 */
const LOSSY_TARGET_FORMATS = new Set(['mp3', 'm4a']);
const LOSSLESS_TARGET_FORMATS = new Set(['wav', 'flac', 'alac']);

/** 仅对明确已知的有损编码报告 true，未知编码不猜。 */
export function isLossyAudioCodec(codec: string | undefined): boolean {
  return LOSSY_AUDIO_CODECS.has(normalizeCodec(codec));
}

/**
 * 有损互转 / 有损转无损时的警告；其它组合返回 undefined。
 * 该文案会作为目标格式选项的 hint，显示在下拉框下方。
 */
export function audioConversionWarning(
  sourceCodec: string | undefined,
  targetFormat: string,
): string | undefined {
  if (!isLossyAudioCodec(sourceCodec)) return undefined;

  if (LOSSY_TARGET_FORMATS.has(targetFormat)) {
    return '警告：有损 → 有损，会再次压缩，音质会进一步下降。';
  }
  if (LOSSLESS_TARGET_FORMATS.has(targetFormat)) {
    return '警告：有损 → 无损，无损封装不会恢复已经丢失的音质。';
  }
  return undefined;
}

/** 目标格式选项；按源编码动态附加警告 hint。 */
export function audioFormatOptionsFor(sourceCodec: string | undefined): Option[] {
  return AUDIO_FORMAT_OPTIONS.map((option) => {
    const hint = audioConversionWarning(sourceCodec, option.value);
    return hint ? { ...option, hint } : { ...option };
  });
}

export const SAMPLE_RATE_OPTIONS: Option[] = [
  { value: 'auto', label: '自动（保持源）' },
  { value: '22050', label: '22050 Hz' },
  { value: '44100', label: '44100 Hz' },
  { value: '48000', label: '48000 Hz' },
];

export const CHANNEL_OPTIONS: Option[] = [
  { value: 'auto', label: '自动（保持源）' },
  { value: '1', label: '单声道 (1)' },
  { value: '2', label: '立体声 (2)' },
];

export const MP3_MODE_OPTIONS: Option[] = [
  { value: 'cbr', label: 'CBR（固定码率）' },
  { value: 'vbr', label: 'VBR（可变码率）' },
];

export const MP3_BITRATE_OPTIONS: Option[] = [
  { value: '128k', label: '128 kbps' },
  { value: '192k', label: '192 kbps' },
  { value: '320k', label: '320 kbps' },
];

export const AAC_BITRATE_OPTIONS: Option[] = [
  { value: '128k', label: '128 kbps' },
  { value: '192k', label: '192 kbps' },
  { value: '256k', label: '256 kbps' },
  { value: '320k', label: '320 kbps' },
];

/** FLAC 位深选项（FFmpeg 原生 FLAC 编码器可写出的真实位深）。 */
export const FLAC_BIT_DEPTH_OPTIONS: Option[] = [
  { value: 'auto', label: '自动（保持源）' },
  { value: '16', label: '16 bit' },
  { value: '24', label: '24 bit' },
  { value: '32', label: '32 bit（实验性）' },
];

/** FLAC 位深 → ffmpeg 参数。32bit 需要 -strict experimental。 */
export const FLAC_ENCODER_BY_BIT_DEPTH: Record<
  string,
  { sampleFormat: string; bitsPerRawSample?: string; experimental?: boolean }
> = {
  '16': { sampleFormat: 's16', bitsPerRawSample: '16' },
  '24': { sampleFormat: 's32', bitsPerRawSample: '24' },
  '32': { sampleFormat: 's32', bitsPerRawSample: '32', experimental: true },
};

/** ALAC 位深选项；输出仍使用 .m4a 扩展名。 */
export const ALAC_BIT_DEPTH_OPTIONS: Option[] = [
  { value: 'auto', label: '自动（保持源）' },
  { value: '16', label: '16 bit' },
  { value: '24', label: '24 bit' },
];

/** ALAC 位深 → ffmpeg -sample_fmt；auto 不强制 sample_fmt。 */
export const ALAC_SAMPLE_FMT_BY_BIT_DEPTH: Record<string, string> = {
  '16': 's16p',
  '24': 's32p',
};

/** WAV 位深选项。 */
export const WAV_BIT_DEPTH_OPTIONS: Option[] = [
  { value: 'auto', label: '自动（保持源）' },
  { value: '16', label: '16 bit' },
  { value: '24', label: '24 bit' },
  { value: '32f', label: '32 bit float' },
];

/** WAV 位深 → ffmpeg 编码器。 */
export const WAV_CODEC_BY_BIT_DEPTH: Record<string, string> = {
  '16': 'pcm_s16le',
  '24': 'pcm_s24le',
  '32f': 'pcm_f32le',
};

/**
 * 统一的「位深度」选项：参数 key 固定为 bitDepth，
 * 具体可选值随目标格式变化，避免出现 wavBitDepth / flacBitDepth 等重复命名。
 */
export function bitDepthOptionsForFormat(format: string): Option[] {
  if (format === 'wav') return WAV_BIT_DEPTH_OPTIONS;
  if (format === 'flac') return FLAC_BIT_DEPTH_OPTIONS;
  if (format === 'alac') return ALAC_BIT_DEPTH_OPTIONS;
  return [];
}

/** 从源探测信息中取出所有 attached_pic（封面）流的全局索引。 */
export function attachedPictureIndexes(media: MediaInfo): number[] {
  return media.streams
    .filter((stream) => stream.type === 'video' && stream.attachedPic)
    .map((stream) => stream.index);
}

/** audio.convert 的目标格式中，能够携带封面图的格式。 */
export const COVER_CAPABLE_CONVERT_FORMATS = new Set([
  'mp3',
  'm4a',
  'alac',
  'flac',
]);

/** audio.extract 的目标容器中，能够携带封面图的容器。 */
export const COVER_CAPABLE_EXTRACT_CONTAINERS = new Set([
  'mp3',
  'm4a',
  'mp4',
  'flac',
]);

/**
 * 保留容器级/音频流级元数据与封面图的通用 ffmpeg 参数。
 * 不覆盖任何用户标签；封面以 stream copy 方式搬运。
 */
export function metadataAndCoverArgs(
  media: MediaInfo,
  includeCover: boolean,
): string[] {
  const args = ['-map_metadata', '0', '-map_metadata:s:a:0', '0:s:a:0'];
  const covers = includeCover ? attachedPictureIndexes(media) : [];

  for (const index of covers) {
    args.push('-map', `0:${index}`);
  }
  if (covers.length > 0) {
    args.push('-c:v', 'copy', '-disposition:v', 'attached_pic');
  }

  return args;
}

/** 一个 stream copy 输出容器的完整描述。 */
export interface ContainerSpec {
  /** 前端下拉框的值，也用于 outputExt 联动。 */
  value: string;
  label: string;
  /** ffmpeg 的 -f 参数值。 */
  format: string;
  /** 输出文件扩展名（带点）。 */
  ext: string;
}

/** 所有可用容器的中央注册表；新增容器只需在此补一项。 */
export const CONTAINER_SPECS: Record<string, ContainerSpec> = {
  m4a: { value: 'm4a', label: 'M4A（MP4 封装）', format: 'mp4', ext: '.m4a' },
  mp4: { value: 'mp4', label: 'MP4', format: 'mp4', ext: '.mp4' },
  adts: { value: 'adts', label: 'AAC（ADTS）', format: 'adts', ext: '.aac' },
  mp3: { value: 'mp3', label: 'MP3', format: 'mp3', ext: '.mp3' },
  wav: { value: 'wav', label: 'WAV', format: 'wav', ext: '.wav' },
  mka: { value: 'mka', label: 'MKA（Matroska 音频）', format: 'matroska', ext: '.mka' },
  ogg: { value: 'ogg', label: 'Ogg', format: 'ogg', ext: '.ogg' },
  opus: { value: 'opus', label: 'Opus（Ogg 封装）', format: 'ogg', ext: '.opus' },
  flac: { value: 'flac', label: 'FLAC', format: 'flac', ext: '.flac' },
  ac3: { value: 'ac3', label: 'AC-3', format: 'ac3', ext: '.ac3' },
};

/**
 * 音频编码 → 可原样封装的容器列表（按优先级排序）。
 * 这是本项目的中央兼容表，新增编码只需增加一个分支。
 */
const CODEC_CONTAINERS: Record<string, string[]> = {
  aac: ['m4a', 'mp4', 'adts'],
  alac: ['m4a'],
  mp3: ['mp3'],
  flac: ['flac', 'mka'],
  opus: ['opus', 'ogg', 'mka'],
  vorbis: ['ogg', 'mka'],
  ac3: ['ac3', 'mka'],
  eac3: ['ac3', 'mka'],
};

const PCM_CONTAINERS = ['wav'];

/** 归一化编码名，避免大小写差异。 */
export function normalizeCodec(codec: string | undefined): string {
  return (codec ?? '').trim().toLowerCase();
}

/** 返回某个音频编码可原样封装的容器；未知编码返回空数组。 */
export function containersForCodec(codec: string | undefined): ContainerSpec[] {
  const normalized = normalizeCodec(codec);
  if (!normalized) return [];

  let values = CODEC_CONTAINERS[normalized];
  if (!values && normalized.startsWith('pcm_')) values = PCM_CONTAINERS;
  if (!values) return [];

  return values
    .map((value) => CONTAINER_SPECS[value])
    .filter((spec): spec is ContainerSpec => spec !== undefined);
}

/** 无兼容容器时，前端仍然需要至少一个禁选项来显示提示。 */
export function incompatibleContainerOption(allowFallback = false): Option {
  return {
    value: 'm4a',
    label: allowFallback ? 'M4A（自动转码为 AAC）' : 'M4A（需自动转码）',
    disabled: !allowFallback,
    hint: allowFallback
      ? '当前编码无兼容容器，将自动转码为 AAC(m4a)'
      : '该编码无兼容容器，请改用转换格式',
  };
}

/** 动态生成「封装格式」下拉框选项。 */
export function extractContainerOptions(
  codec: string | undefined,
  allowFallback = false,
): Option[] {
  const specs = containersForCodec(codec);
  if (specs.length === 0) return [incompatibleContainerOption(allowFallback)];
  return specs.map((spec) => ({ value: spec.value, label: spec.label }));
}

/** 默认容器 = 兼容表第一项；无兼容项时返回占位值。 */
export function defaultContainerForCodec(codec: string | undefined): string {
  return containersForCodec(codec)[0]?.value ?? 'm4a';
}

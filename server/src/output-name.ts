/**
 * 输出文件名模板渲染。
 *
 * 默认模板：
 * - 音频：%album artist% - %title%
 * - 视频/图片：%filename%（文件原名）
 * - 占位符从 ffprobe 标签读取；
 * - 缺失标签会变成空字符串；结果为空时回退为源文件名；
 * - 所有路径分隔符和 Windows 非法字符都会被安全化；
 * - 输出扩展名由 Operation 决定，自动追加（模板已带同扩展名则不重复）。
 */

import type { MediaInfo, MediaType } from './types.js';

export const DEFAULT_OUTPUT_NAME_TEMPLATE = '%album artist% - %title%';
export const DEFAULT_FILENAME_OUTPUT_TEMPLATE = '%filename%';

export function defaultOutputNameTemplate(mediaType: MediaType): string {
  return mediaType === 'audio'
    ? DEFAULT_OUTPUT_NAME_TEMPLATE
    : DEFAULT_FILENAME_OUTPUT_TEMPLATE;
}

const MAX_BASE_LENGTH = 120;

/** 读取标签，支持下划线/空格/无空格三种键名写法。 */
function lookupMetadata(
  metadata: Record<string, string>,
  rawKey: string,
  fallbackBase: string,
): string {
  const key = rawKey.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!key) return '';

  if (key === 'filename' || key === 'file name' || key === '源文件名') {
    return fallbackBase;
  }

  const candidates = new Set([
    key,
    key.replace(/ /g, '_'),
    key.replace(/ /g, ''),
  ]);

  // 专辑艺术家缺失时使用 artist 标签作为合理回退。
  if (key === 'album artist' || key === 'albumartist') {
    candidates.add('album artist');
    candidates.add('album_artist');
    candidates.add('albumartist');
    candidates.add('artist');
  }

  for (const candidate of candidates) {
    const value = metadata[candidate];
    if (value && value.trim()) return value;
  }

  return '';
}

/** 清理文件名主体：去掉非法字符、路径分隔符、首尾分隔符，并限制长度。 */
function sanitizeBase(value: string): string {
  let base = value
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s._-]+|[\s._-]+$/g, '')
    .slice(0, MAX_BASE_LENGTH)
    .replace(/[. ]+$/g, '');

  if (!base) return '';

  // Windows 保留设备名不能直接作为文件主名。
  const firstSegment = base.split('.')[0]?.toLowerCase() ?? '';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(firstSegment)) {
    base = `_${base}`;
  }

  return base;
}

/**
 * 渲染最终下载文件名。
 * @param template 用户输入模板，如 %album artist% - %title%
 * @param media 源文件探测信息
 * @param baseName 已去掉扩展名的文件名主体；内部点必须保留
 * @param outputExt Operation 决定的扩展名，如 .wav
 */
export function renderOutputName(
  template: string,
  media: MediaInfo,
  baseName: string,
  outputExt: string,
): string {
  const fallbackBase = sanitizeBase(baseName) || 'output';
  const metadata = media.metadata ?? {};

  const substituted = template.replace(/%([^%]+)%/g, (_match, rawKey: string) =>
    lookupMetadata(metadata, rawKey, fallbackBase),
  );

  // 无标签（例如默认模板渲染成 " - "）时回退到源文件名。
  let base = sanitizeBase(substituted) || fallbackBase;
  const extension = outputExt.toLowerCase();
  if (!base.toLowerCase().endsWith(extension)) {
    base += outputExt;
  }

  return base;
}

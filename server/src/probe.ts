/**
 * ffprobe 封装：用 spawn 直接调用系统 ffprobe，不经过 shell。
 */

import { spawn } from 'node:child_process';
import { open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { FFPROBE_BIN } from './binaries.js';
import type {
  ImageInfo,
  MediaInfo,
  StreamInfo,
  StreamType,
} from './types.js';

interface ProbeStream {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  sample_rate?: string | number;
  channels?: number;
  bits_per_raw_sample?: string;
  bits_per_sample?: number;
  bit_rate?: string;
  duration?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  nb_frames?: string | number;
  tags?: Record<string, string>;
  disposition?: {
    attached_pic?: number;
    [key: string]: number | undefined;
  };
}

interface ProbeFormat {
  format_name?: string;
  duration?: string;
  size?: string;
  bit_rate?: string;
  tags?: Record<string, string>;
}

interface ProbeJson {
  streams?: ProbeStream[];
  format?: ProbeFormat;
}

export class ProbeError extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message);
    this.name = 'ProbeError';
  }
}

function toNumber(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 只把正数作为可选元数据；ffprobe 常用 0 表示未知。 */
function toPositiveNumber(value: unknown): number | undefined {
  const parsed = toNumber(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function probeStreamType(value: string | undefined): StreamType | null {
  if (value === 'audio' || value === 'video' || value === 'subtitle') return value;
  return null;
}

/** 合并容器和音频流标签；键统一小写，方便 %album artist% 等占位符查找。 */
function collectMetadata(
  formatTags: Record<string, string> | undefined,
  audioTags: Record<string, string> | undefined,
): Record<string, string> {
  const metadata: Record<string, string> = {};

  for (const tags of [formatTags, audioTags]) {
    if (!tags) continue;
    for (const [key, value] of Object.entries(tags)) {
      const normalizedKey = key.trim().toLowerCase();
      if (normalizedKey && typeof value === 'string' && value.trim()) {
        // 音频流标签优先于容器标签。
        metadata[normalizedKey] = value;
      }
    }
  }

  return metadata;
}

/** 把 ffprobe 的一条流转换为统一结构；未知类型的流被忽略。 */
function mapStream(stream: ProbeStream, fallbackIndex: number): StreamInfo | null {
  const type = probeStreamType(stream.codec_type);
  if (!type) return null;

  const mapped: StreamInfo = {
    index: typeof stream.index === 'number' ? stream.index : fallbackIndex,
    type,
    codec: stream.codec_name ?? 'unknown',
  };

  if (type === 'audio') {
    mapped.sampleRate = toPositiveNumber(stream.sample_rate);
    mapped.channels = toPositiveNumber(stream.channels);
    mapped.bitDepth = toPositiveNumber(stream.bits_per_raw_sample ?? stream.bits_per_sample);
    mapped.bitrate = toPositiveNumber(stream.bit_rate);
  }

  if (type === 'video' && stream.disposition?.attached_pic === 1) {
    mapped.attachedPic = true;
  }

  return mapped;
}

/** ffprobe 对图片常用的“容器”名。 */
const IMAGE_FORMAT_NAMES = new Set([
  'image2',
  'image2pipe',
  'png_pipe',
  'apng',
  'jpeg_pipe',
  'webp_pipe',
  'bmp_pipe',
  'tiff_pipe',
  'gif',
  'gif_pipe',
]);

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
]);

/** 把 ffprobe 的 codec_name 归一化为界面使用的图片格式名。 */
function normalizeImageFormat(codec: string | undefined): string | undefined {
  const normalized = (codec ?? '').toLowerCase();
  if (normalized === 'mjpeg' || normalized === 'jpeg' || normalized === 'jpe') return 'jpeg';
  if (normalized === 'png' || normalized === 'webp' || normalized === 'bmp') {
    return normalized;
  }
  if (normalized === 'tiff') return 'tiff';
  if (normalized === 'gif') return 'gif';
  return undefined;
}

/** ffprobe 的 pix_fmt 是否直接表明存在透明通道。 */
function pixFmtHasAlpha(pixFmt: string | undefined): boolean {
  const value = (pixFmt ?? '').toLowerCase();
  if (!value) return false;
  return (
    /^(rgba|bgra|argb|abgr|ya\d*|yuva|gbrap|ayuv)/.test(value) ||
    /_(rgba|bgra|argb|abgr|ya\d*|yuva|gbrap|ayuv)/.test(value)
  );
}

/**
 * PNG 的 palette(索引色) 图可能通过 tRNS 声明透明色，而 ffprobe 只报告 pal8。
 * 读取 IHDR / tRNS 可以补上这一信息。
 */
async function pngHasAlpha(filePath: string): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(filePath, 'r');
    const header = Buffer.alloc(33);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < 33) return false;
    if (header.toString('hex', 0, 8) !== '89504e470d0a1a0a') return false;

    const colorType = header[25];
    if (colorType === 4 || colorType === 6) return true;
    if (colorType !== 3) return false;

    // 索引色 PNG：扫描 tRNS 块，出现 IDAT 后就不必再找。
    let offset = 8;
    const chunkHeader = Buffer.alloc(8);
    for (let guard = 0; guard < 2048; guard += 1) {
      const read = await handle.read(chunkHeader, 0, 8, offset);
      if (read.bytesRead < 8) return false;

      const length = chunkHeader.readUInt32BE(0);
      const type = chunkHeader.toString('ascii', 4, 8);
      if (type === 'tRNS') return true;
      if (type === 'IDAT' || type === 'IEND') return false;
      if (length > 64 * 1024 * 1024) return false;
      offset += 12 + length;
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** WebP 的 VP8X / VP8L 头里带有 alpha 标志。 */
async function webpHasAlpha(filePath: string): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(filePath, 'r');
    const header = Buffer.alloc(32);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < 21) return false;
    if (header.toString('ascii', 0, 4) !== 'RIFF') return false;
    if (header.toString('ascii', 8, 12) !== 'WEBP') return false;

    const chunk = header.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return ((header[20] ?? 0) & 0x10) !== 0;
    if (chunk === 'VP8L' && bytesRead >= 25) {
      // VP8L 的无损头：14 bit 宽 + 14 bit 高 + 1 bit alpha + 3 bit version。
      return ((header[24] ?? 0) & 0x10) !== 0;
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** APNG 的 acTL 控制块出现在 IDAT 之前。 */
async function pngIsAnimated(filePath: string): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(filePath, 'r');
    const header = Buffer.alloc(33);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < 33) return false;
    if (header.toString('hex', 0, 8) !== '89504e470d0a1a0a') return false;

    let offset = 8;
    const chunkHeader = Buffer.alloc(8);
    for (let guard = 0; guard < 2048; guard += 1) {
      const read = await handle.read(chunkHeader, 0, 8, offset);
      if (read.bytesRead < 8) return false;
      const length = chunkHeader.readUInt32BE(0);
      const type = chunkHeader.toString('ascii', 4, 8);
      if (type === 'acTL') return true;
      if (type === 'IDAT' || type === 'IEND') return false;
      if (length > 64 * 1024 * 1024) return false;
      offset += 12 + length;
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** 动画 WebP 的 VP8X 标志位或 ANIM 块。 */
async function webpIsAnimated(filePath: string): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(filePath, 'r');
    const header = Buffer.alloc(32);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < 21) return false;
    if (header.toString('ascii', 0, 4) !== 'RIFF') return false;
    if (header.toString('ascii', 8, 12) !== 'WEBP') return false;
    if (header.toString('ascii', 12, 16) === 'ANIM') return true;
    return header.toString('ascii', 12, 16) === 'VP8X' && ((header[20] ?? 0) & 0x02) !== 0;
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** 逐块解析 GIF，判断是否存在第二帧。 */
async function gifIsAnimated(filePath: string): Promise<boolean> {
  try {
    const data = await readFile(filePath);
    if (data.toString('ascii', 0, 3) !== 'GIF') return false;
    let p = 6;
    if (p + 7 > data.length) return false;
    const packed = data[p + 4] ?? 0;
    p += 7;
    if ((packed & 0x80) !== 0) p += 3 * (2 << (packed & 0x07));

    const skipSubBlocks = () => {
      while (p < data.length) {
        const size = data[p++] ?? 0;
        if (size === 0) return;
        p += size;
      }
    };

    let frames = 0;
    while (p < data.length) {
      const marker = data[p++] ?? 0x3b;
      if (marker === 0x3b) return false;
      if (marker === 0x21) {
        p += 1; // extension label
        skipSubBlocks();
        continue;
      }
      if (marker !== 0x2c) return false;
      frames += 1;
      if (frames > 1) return true;
      if (p + 9 > data.length) return false;
      const imagePacked = data[p + 8] ?? 0;
      p += 9;
      if ((imagePacked & 0x80) !== 0) p += 3 * (2 << (imagePacked & 0x07));
      p += 1; // LZW minimum code size
      skipSubBlocks();
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 判断一次探测结果是不是纯图片。
 *
 * 条件：没有音频/字幕流、恰好一条普通视频流，且容器或扩展名表明是图片。
 * 这样不会把“单帧但无音轨”的 mp4 误判成图片。
 */
async function detectImageInfo(
  filePath: string,
  formatName: string,
  rawStreams: ProbeStream[],
  streams: StreamInfo[],
): Promise<ImageInfo | null> {
  if (streams.some((stream) => stream.type === 'audio' || stream.type === 'subtitle')) {
    return null;
  }

  const videos = streams.filter((stream) => stream.type === 'video' && !stream.attachedPic);
  if (videos.length !== 1) return null;

  const video = videos[0]!;
  const raw = rawStreams.find((stream) => stream.index === video.index) ?? rawStreams[video.index];
  const format = formatName.toLowerCase();
  const ext = path.extname(filePath).toLowerCase();
  const imageFormat = normalizeImageFormat(raw?.codec_name);

  if (!IMAGE_FORMAT_NAMES.has(format) && !(IMAGE_EXTENSIONS.has(ext) && imageFormat)) {
    return null;
  }

  const width = toPositiveNumber(raw?.width);
  const height = toPositiveNumber(raw?.height);
  if (!width || !height) return null;

  const pixFmt = raw?.pix_fmt;
  let hasAlpha = pixFmtHasAlpha(pixFmt);
  if (!hasAlpha && imageFormat === 'png') hasAlpha = await pngHasAlpha(filePath);
  if (!hasAlpha && imageFormat === 'webp') hasAlpha = await webpHasAlpha(filePath);

  let animated = (toPositiveNumber(raw?.nb_frames) ?? 1) > 1;
  if (!animated && imageFormat === 'png') animated = await pngIsAnimated(filePath);
  if (!animated && imageFormat === 'webp') animated = await webpIsAnimated(filePath);
  if (!animated && (format === 'gif' || ext === '.gif')) {
    animated = await gifIsAnimated(filePath);
  }

  return {
    width,
    height,
    formatName: imageFormat ?? format.replace(/_pipe$/, '').replace(/^image2$/, 'image'),
    hasAlpha,
    animated,
  };
}


/**
 * 探测媒体文件。失败时抛出带 detail 的 ProbeError，路由层负责删除临时文件。
 */
export async function probeMedia(filePath: string): Promise<MediaInfo> {
  const args = [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ];

  const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(FFPROBE_BIN, args, { windowsHide: true });
      let out = '';
      let err = '';

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        out += chunk;
      });
      child.stderr.on('data', (chunk: string) => {
        err += chunk;
      });
      child.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          reject(
            new ProbeError(
              '未找到 ffprobe，请检查内置二进制或设置 FFPROBE_PATH',
              error.message,
            ),
          );
          return;
        }
        reject(new ProbeError('ffprobe 启动失败', error.message));
      });
      child.on('close', (code) => {
        if (code === 0) resolve({ stdout: out, stderr: err });
        else reject(new ProbeError('ffprobe 无法解析该文件', err.trim()));
      });
    },
  );

  let parsed: ProbeJson;
  try {
    parsed = JSON.parse(stdout) as ProbeJson;
  } catch {
    throw new ProbeError('ffprobe 返回了无法解析的 JSON', stderr.trim());
  }

  const streams = (parsed.streams ?? [])
    .map((stream, index) => mapStream(stream, index))
    .filter((stream): stream is StreamInfo => stream !== null);

  const format = parsed.format ?? {};
  const durationCandidates = [
    toNumber(format.duration),
    ...(parsed.streams ?? []).map((stream) => toNumber(stream.duration)),
  ].filter((value): value is number => value !== undefined && value > 0);

  let sizeBytes = toNumber(format.size) ?? 0;
  if (!sizeBytes) {
    try {
      sizeBytes = (await stat(filePath)).size;
    } catch {
      sizeBytes = 0;
    }
  }

  const firstAudioTags = (parsed.streams ?? []).find(
    (stream) => stream.codec_type === 'audio',
  )?.tags;

  const image = await detectImageInfo(
    filePath,
    format.format_name ?? 'unknown',
    parsed.streams ?? [],
    streams,
  );
  const mediaType = image
    ? 'image'
    : streams.some((stream) => stream.type === 'video' && !stream.attachedPic)
      ? 'video'
      : 'audio';

  return {
    kind: image ? 'image' : 'av',
    mediaType,
    formatName: format.format_name ?? 'unknown',
    sourceExt: path.extname(filePath).toLowerCase(),
    durationSec: image ? 0 : (durationCandidates[0] ?? 0),
    sizeBytes,
    streams,
    audio: streams.find((stream) => stream.type === 'audio'),
    image: image ?? undefined,
    metadata: collectMetadata(format.tags, firstAudioTags),
  };
}

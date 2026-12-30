/**
 * 音频目标格式的共享编码逻辑。
 *
 * audio.convert 使用完整参数；解密/音轨提取的 convert 模式只暴露目标格式，
 * 其它编码参数使用这里定义的默认值。
 */

import {
  ALAC_SAMPLE_FMT_BY_BIT_DEPTH,
  COVER_CAPABLE_CONVERT_FORMATS,
  FLAC_ENCODER_BY_BIT_DEPTH,
  WAV_CODEC_BY_BIT_DEPTH,
  metadataAndCoverArgs,
} from './formats.js';
import type { BuildCtx } from './types.js';

/** 各目标格式共用的默认编码参数。 */
export const DEFAULT_AUDIO_CONVERT_PARAMS: Record<string, unknown> = {
  sampleRate: 'auto',
  channels: 'auto',
  mp3Mode: 'cbr',
  mp3Bitrate: '192k',
  mp3Quality: 2,
  bitDepth: 'auto',
  aacBitrate: '192k',
};

/** mp3 源默认转 wav，其它源默认转 mp3。 */
export function defaultAudioTargetFormat(ctx: BuildCtx): string {
  return ctx.input.audio?.codec?.toLowerCase() === 'mp3' ? 'wav' : 'mp3';
}

/** 目标格式对应的输出扩展名。 */
export function audioTargetOutputExt(format: string): string {
  if (format === 'wav') return '.wav';
  if (format === 'flac') return '.flac';
  if (format === 'm4a' || format === 'alac') return '.m4a';
  return '.mp3';
}

/**
 * 构造音频重编码参数。
 * params 可以只包含 format，其余使用默认值；audio.convert 会传入完整参数。
 */
export function buildAudioConvertArgs(
  inputPath: string,
  outputPath: string,
  params: Record<string, any>,
  ctx: BuildCtx,
): string[] {
  const values = { ...DEFAULT_AUDIO_CONVERT_PARAMS, ...params };
  const args = ['-i', inputPath, '-map', '0:a:0'];

  args.push(
    ...metadataAndCoverArgs(
      ctx.input,
      COVER_CAPABLE_CONVERT_FORMATS.has(String(values.format)),
    ),
  );

  if (values.sampleRate !== 'auto') {
    args.push('-ar', String(values.sampleRate));
  }
  if (values.channels !== 'auto') {
    args.push('-ac', String(values.channels));
  }

  switch (values.format) {
    case 'mp3': {
      args.push('-c:a', 'libmp3lame');
      if (values.mp3Mode === 'vbr') {
        args.push('-q:a', String(values.mp3Quality));
      } else {
        args.push('-b:a', String(values.mp3Bitrate));
      }
      break;
    }
    case 'wav': {
      const sourceBits = ctx.input.audio?.bitDepth ?? 0;
      const autoCodec =
        sourceBits > 24
          ? 'pcm_f32le'
          : sourceBits > 16
            ? 'pcm_s24le'
            : 'pcm_s16le';
      const codec =
        values.bitDepth === 'auto'
          ? autoCodec
          : WAV_CODEC_BY_BIT_DEPTH[values.bitDepth];
      if (!codec) throw new Error(`不支持的 WAV 位深度：${values.bitDepth}`);
      args.push('-c:a', codec);
      break;
    }
    case 'flac': {
      const sourceBits = ctx.input.audio?.bitDepth ?? 0;
      const autoBits = sourceBits > 24 ? '32' : sourceBits > 16 ? '24' : '16';
      const requestedBits =
        values.bitDepth === 'auto' ? autoBits : String(values.bitDepth);
      const encoder = FLAC_ENCODER_BY_BIT_DEPTH[requestedBits];
      if (!encoder) throw new Error(`不支持的 FLAC 位深度：${requestedBits}`);

      args.push('-c:a', 'flac', '-sample_fmt', encoder.sampleFormat);
      if (encoder.bitsPerRawSample) {
        args.push('-bits_per_raw_sample', encoder.bitsPerRawSample);
      }
      if (encoder.experimental) {
        args.push('-strict', 'experimental');
      }
      break;
    }
    case 'm4a': {
      args.push('-c:a', 'aac', '-b:a', String(values.aacBitrate));
      break;
    }
    case 'alac': {
      args.push('-c:a', 'alac');
      if (values.bitDepth !== 'auto') {
        const sampleFormat = ALAC_SAMPLE_FMT_BY_BIT_DEPTH[values.bitDepth];
        if (!sampleFormat) {
          throw new Error(`不支持的 ALAC 位深度：${values.bitDepth}`);
        }
        args.push('-sample_fmt', sampleFormat);
      }
      break;
    }
    default:
      throw new Error(`不支持的目标格式：${values.format}`);
  }

  args.push('-progress', 'pipe:1', '-nostats', '-y', outputPath);
  return args;
}

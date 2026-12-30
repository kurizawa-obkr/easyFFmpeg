/**
 * audio.convert —— 音频格式互转（mp3 / wav / flac / m4a-AAC / m4a-ALAC）。
 *
 * 本文件演示的扩展点：
 * 1. 新增参数：在 params 里加一条 ParamSchema，前端会自动渲染；
 *    若参数只在某格式下生效，用声明式 showIf 控制显隐。
 * 2. 新增目标格式：增加 format 选项、在 outputExt / buildArgs 中补一个分支；
 *    格式相关的编码器、位深映射优先集中到 formats.ts。
 * 3. 新增字段的智能默认值：default 可写成 (ctx) => ...，
 *    由 GET /api/operations 在服务端按源文件探测结果求值。
 * 4. 新增枚举选项：options 既可以是常量数组，也可以是按 params/ctx 计算的函数；
 *    函数同样只在服务端执行，前端不会拿到业务函数。
 * 5. 扩展名与编码不同时，选项 label 采用「编码 (扩展名)」；
 *    例如 AAC/ALAC 都封装为 M4A，但编码和选项值不同。
 */

import {
  AAC_BITRATE_OPTIONS,
  ALAC_SAMPLE_FMT_BY_BIT_DEPTH,
  AUDIO_CONVERT_ACCEPT,
  CHANNEL_OPTIONS,
  FLAC_ENCODER_BY_BIT_DEPTH,
  MP3_BITRATE_OPTIONS,
  MP3_MODE_OPTIONS,
  SAMPLE_RATE_OPTIONS,
  WAV_CODEC_BY_BIT_DEPTH,
  audioFormatOptionsFor,
  bitDepthOptionsForFormat,
} from '../formats.js';
import {
  audioTargetOutputExt,
  buildAudioConvertArgs,
  defaultAudioTargetFormat,
} from '../audio-encode.js';
import type { BuildCtx, Operation } from '../types.js';

const operation: Operation = {
  id: 'audio.convert',
  category: 'audio',
  label: '音频格式转换',
  description:
    '在 MP3 / PCM (WAV) / FLAC / AAC (M4A) / ALAC (M4A) 之间互转，支持 APE 输入解码，可调整采样率、声道与编码参数。',
  accept: AUDIO_CONVERT_ACCEPT,

  params: [
    {
      key: 'format',
      label: '目标格式',
      type: 'select',
      default: defaultAudioTargetFormat,
      // 动态 options：按源编码附加“有损 → 有损 / 有损 → 无损”警告。
      options: (_params, ctx) => audioFormatOptionsFor(ctx.input.audio?.codec),
      hint: '源格式通过 ffprobe 自动识别',
    },
    {
      key: 'sampleRate',
      label: '采样率',
      type: 'select',
      default: 'auto',
      options: SAMPLE_RATE_OPTIONS,
    },
    {
      key: 'channels',
      label: '声道',
      type: 'select',
      default: 'auto',
      options: CHANNEL_OPTIONS,
    },
    {
      key: 'mp3Mode',
      label: 'MP3 码率模式',
      type: 'select',
      default: 'cbr',
      options: MP3_MODE_OPTIONS,
      showIf: [{ key: 'format', equals: 'mp3' }],
    },
    {
      key: 'mp3Bitrate',
      label: 'MP3 固定码率',
      type: 'select',
      default: '192k',
      options: MP3_BITRATE_OPTIONS,
      showIf: [
        { key: 'format', equals: 'mp3' },
        { key: 'mp3Mode', equals: 'cbr' },
      ],
    },
    {
      key: 'mp3Quality',
      label: 'MP3 VBR 质量',
      type: 'number',
      default: 2,
      min: 0,
      max: 9,
      step: 1,
      showIf: [
        { key: 'format', equals: 'mp3' },
        { key: 'mp3Mode', equals: 'vbr' },
      ],
      hint: 'VBR 质量，数字越小质量越高',
    },
    {
      key: 'bitDepth',
      label: '位深度',
      type: 'select',
      default: 'auto',
      // 单一参数 key；选项随目标格式变化，具体值由服务端求值。
      options: (params) => bitDepthOptionsForFormat(params.format),
      showIf: [{ key: 'format', equals: ['wav', 'flac', 'alac'] }],
      hint: '自动保持源位深；WAV 支持 16/24/32f，FLAC 16/24/32，ALAC 16/24，选项随目标格式变化',
    },
    {
      key: 'aacBitrate',
      label: 'AAC 码率',
      type: 'select',
      default: '192k',
      options: AAC_BITRATE_OPTIONS,
      showIf: [{ key: 'format', equals: 'm4a' }],
    },
  ],

  validate(params, ctx) {
    if (!ctx.input.audio) return '该文件不包含音频流';
    // 正常类型/枚举校验已由通用层完成，这里只做跨字段业务校验。
    if (
      params.format === 'wav' &&
      params.bitDepth !== 'auto' &&
      !WAV_CODEC_BY_BIT_DEPTH[params.bitDepth]
    ) {
      return `不支持的 WAV 位深度：${params.bitDepth}`;
    }
    if (
      params.format === 'flac' &&
      params.bitDepth !== 'auto' &&
      !FLAC_ENCODER_BY_BIT_DEPTH[params.bitDepth]
    ) {
      return `不支持的 FLAC 位深度：${params.bitDepth}`;
    }
    if (
      params.format === 'alac' &&
      params.bitDepth !== 'auto' &&
      !ALAC_SAMPLE_FMT_BY_BIT_DEPTH[params.bitDepth]
    ) {
      return `不支持的 ALAC 位深度：${params.bitDepth}`;
    }
    return null;
  },

  outputExt(params) {
    return audioTargetOutputExt(String(params.format));
  },

  buildArgs(inputPath, outputPath, params, ctx) {
    return buildAudioConvertArgs(inputPath, outputPath, params, ctx);
  },
};

export default operation;

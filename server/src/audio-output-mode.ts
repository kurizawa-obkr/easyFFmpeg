/**
 * 解密加密音频 / 提取视频音轨时共用的输出模式。
 *
 * - copy：stream copy，只换封装，不重编码；
 * - convert：按目标格式重新编码（参数使用 audio.convert 的默认值）。
 */

import {
  COVER_CAPABLE_EXTRACT_CONTAINERS,
  CONTAINER_SPECS,
  audioFormatOptionsFor,
  containersForCodec,
  defaultContainerForCodec,
  extractContainerOptions,
  metadataAndCoverArgs,
} from './formats.js';
import {
  audioTargetOutputExt,
  buildAudioConvertArgs,
  defaultAudioTargetFormat,
} from './audio-encode.js';
import type { BuildCtx, Operation, ParamSchema } from './types.js';

export const AUDIO_OUTPUT_MODE_OPTIONS = [
  { value: 'copy', label: 'Stream Copy（不重编码）' },
  { value: 'convert', label: '转换格式（重新编码）' },
];

/** 有兼容 copy 容器时默认 copy，否则只能转换。 */
export function defaultAudioOutputMode(ctx: BuildCtx): string {
  return containersForCodec(ctx.input.audio?.codec).length > 0 ? 'copy' : 'convert';
}

export function audioOutputModeOptions(ctx: BuildCtx) {
  const hasCopyContainer = containersForCodec(ctx.input.audio?.codec).length > 0;
  return AUDIO_OUTPUT_MODE_OPTIONS.map((option) =>
    option.value === 'copy' && !hasCopyContainer
      ? {
          ...option,
          disabled: true,
          hint: '当前音频编码没有可用的 stream copy 容器，请选择转换格式',
        }
      : { ...option },
  );
}

export function defaultCopyContainer(ctx: BuildCtx): string {
  return defaultContainerForCodec(ctx.input.audio?.codec);
}

export function copyContainerOptions(ctx: BuildCtx) {
  return extractContainerOptions(ctx.input.audio?.codec);
}

export function defaultConvertFormat(ctx: BuildCtx): string {
  return defaultAudioTargetFormat(ctx);
}

export function convertFormatOptions(ctx: BuildCtx) {
  return audioFormatOptionsFor(ctx.input.audio?.codec);
}

/** mode/container/format 三个声明式参数，两个操作复用。 */
export function audioOutputModeParams(): ParamSchema[] {
  return [
    {
      key: 'mode',
      label: '输出方式',
      type: 'select',
      default: defaultAudioOutputMode,
      options: (_params, ctx) => audioOutputModeOptions(ctx),
      hint: 'Stream Copy 保持原始编码；转换格式会重新编码',
    },
    {
      key: 'container',
      label: '封装格式',
      type: 'select',
      default: defaultCopyContainer,
      options: (_params, ctx) => copyContainerOptions(ctx),
      showIf: [{ key: 'mode', equals: 'copy' }],
      hint: '只列出与源编码兼容、可原样封装的容器',
    },
    {
      key: 'format',
      label: '目标格式',
      type: 'select',
      default: defaultConvertFormat,
      options: (_params, ctx) => convertFormatOptions(ctx),
      showIf: [{ key: 'mode', equals: 'convert' }],
      hint: '转换模式使用默认编码参数；需要细调请使用「音频格式转换」',
    },
  ];
}

export function validateAudioOutputMode(
  params: Record<string, any>,
  ctx: BuildCtx,
): string | null {
  if (!ctx.input.audio) return '该文件不包含音频流';
  if (params.mode === 'copy') {
    const allowed = containersForCodec(ctx.input.audio.codec).map((spec) => spec.value);
    if (allowed.length === 0) {
      return '当前音频编码没有可用的 stream copy 容器，请改用转换格式';
    }
    if (!allowed.includes(String(params.container))) {
      return `当前音频编码不能原样封装为 ${params.container}`;
    }
  }
  return null;
}

export function audioOutputModeExt(params: Record<string, any>, ctx: BuildCtx): string {
  if (params.mode === 'copy') {
    const spec = CONTAINER_SPECS[params.container];
    if (!spec) throw new Error(`不支持的封装格式：${params.container}`);
    return spec.ext;
  }
  return audioTargetOutputExt(String(params.format));
}

export function audioOutputModeArgs(
  inputPath: string,
  outputPath: string,
  params: Record<string, any>,
  ctx: BuildCtx,
): string[] {
  if (params.mode === 'copy') {
    const spec = CONTAINER_SPECS[params.container];
    if (!spec) throw new Error(`不支持的封装格式：${params.container}`);

    return [
      '-i',
      inputPath,
      '-map',
      '0:a:0',
      ...metadataAndCoverArgs(
        ctx.input,
        COVER_CAPABLE_EXTRACT_CONTAINERS.has(spec.value),
      ),
      '-c:a',
      'copy',
      '-f',
      spec.format,
      '-progress',
      'pipe:1',
      '-nostats',
      '-y',
      outputPath,
    ];
  }

  return buildAudioConvertArgs(inputPath, outputPath, params, ctx);
}

/** 供操作对象直接使用的默认实现。 */
export function audioOutputModeOperationParts(): Pick<
  Operation,
  'params' | 'validate' | 'outputExt' | 'buildArgs'
> {
  return {
    params: audioOutputModeParams(),
    validate: validateAudioOutputMode,
    outputExt: audioOutputModeExt,
    buildArgs: audioOutputModeArgs,
  };
}

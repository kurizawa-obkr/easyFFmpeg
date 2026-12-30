/**
 * image.convert —— 图片格式转换与可选缩放（FFmpeg 驱动）。
 *
 * 本文件演示的扩展点：
 * 1. 新增图片格式：在 formats.ts 的 IMAGE_TARGET_OPTIONS / IMAGE_TARGET_EXT /
 *    imageQualityArgs 中补一项，本文件通常只需要增加编码器参数分支；
 * 2. 新增质量参数映射：JPEG 的 -q:v（2–31，越小越好）与 WebP 的 -quality
 *    （0–100，越大越好）方向相反，统一封装在 formats.ts，避免操作层混用；
 * 3. 新增缩放等纯 FFmpeg 参数：在 params 增加 ParamSchema，在 buildArgs 中
 *    以 argv 数组追加，不经过 shell。
 */

import {
  IMAGE_CONVERT_ACCEPT,
  IMAGE_TARGET_EXT,
  IMAGE_TARGET_OPTIONS,
  defaultImageTarget,
  imageQualityArgs,
  singleImageOutputArgs,
} from '../formats.js';
import type { BuildCtx, Operation } from '../types.js';

const RESIZE_PATTERN = /^\d+(x\d*)?$/;

interface ParsedResize {
  width: string;
  height: string;
}

/** 把 1920x1080 / 1920x / 1920 解析为 FFmpeg scale 的宽高。 */
function parseResize(raw: string): ParsedResize | null {
  const value = raw.trim();
  if (!value) return null;
  if (!RESIZE_PATTERN.test(value)) return null;

  if (!value.includes('x')) {
    // 只给宽度时保持等比；与 “1920x” 行为一致。
    return { width: value, height: '-1' };
  }

  const [width, height = ''] = value.split('x');
  return { width: width!, height: height || '-1' };
}

function validateResize(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (!RESIZE_PATTERN.test(value)) {
    return '缩放尺寸格式错误，示例：1920x1080 或 1920x';
  }

  const parsed = parseResize(value);
  if (!parsed) return '缩放尺寸格式错误，示例：1920x1080 或 1920x';
  if (Number(parsed.width) <= 0 || (parsed.height !== '-1' && Number(parsed.height) <= 0)) {
    return '缩放尺寸必须大于 0';
  }
  return null;
}

const operation: Operation = {
  id: 'image.convert',
  category: 'image',
  label: '图片格式转换',
  description: '在 PNG / JPEG / WebP / BMP 之间转换，可设置质量、透明通道与等比缩放。',
  accept: IMAGE_CONVERT_ACCEPT,

  params: [
    {
      key: 'format',
      label: '目标格式',
      type: 'select',
      default: (ctx: BuildCtx) => defaultImageTarget(ctx.input.image?.formatName),
      options: IMAGE_TARGET_OPTIONS,
      hint: '源格式由 ffprobe 自动识别',
    },
    {
      key: 'quality',
      label: '质量',
      type: 'number',
      default: 100,
      min: 1,
      max: 100,
      step: 1,
      showIf: [{ key: 'format', equals: ['jpeg', 'webp'] }],
      hint: 'JPEG/WebP 有损质量，100 接近无损；PNG/BMP 忽略此参数',
    },
    {
      key: 'keepAlpha',
      label: '保留透明通道（源图含 Alpha 时有效）',
      type: 'boolean',
      default: true,
      showIf: [{ key: 'format', equals: ['png', 'webp'] }],
      hint: '关闭后 PNG 会丢弃 Alpha；JPEG/BMP 本身不支持透明通道',
    },
    {
      key: 'resize',
      label: '缩放尺寸',
      type: 'text',
      default: '',
      hint: '如需缩放请填写，格式 1920x1080 或 1920x；留空不缩放',
    },
  ],

  validate(params, ctx) {
    if (ctx.input.kind !== 'image' || !ctx.input.image) {
      return '该文件不是可识别的图片';
    }
    return validateResize(String(params.resize ?? ''));
  },

  outputExt(params) {
    const ext = IMAGE_TARGET_EXT[params.format];
    if (!ext) throw new Error(`不支持的图片目标格式：${params.format}`);
    return ext;
  },

  buildArgs(inputPath, outputPath, params, ctx) {
    // 数组 argv；-frames:v 1 确保即使源是动图也只输出一张静态图。
    const args = ['-i', inputPath, '-map', '0:v:0', '-frames:v', '1'];

    const resize = parseResize(String(params.resize ?? ''));
    if (resize) {
      args.push('-vf', `scale=${resize.width}:${resize.height}`);
    }

    const quality = Number(params.quality ?? 100);
    args.push(...imageQualityArgs(String(params.format), quality, params.keepAlpha === true));
    args.push(...singleImageOutputArgs(String(params.format)));
    args.push('-y', outputPath);
    return args;
  },
};

export default operation;

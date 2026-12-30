/**
 * image.upscale —— waifu2x-ncnn-vulkan 图片超分 / 降噪。
 *
 * 本文件演示的扩展点：
 * 1. 新增外部 AI 二进制：Operation 声明 binary（非 ffmpeg），server.ts 会把它
 *    解析成实际可执行文件，JobManager 用同一套队列 / 清理 / 错误捕获执行；
 * 2. 二进制或模型缺失：只把本操作标记为 unavailable 并给出原因，
 *    不影响服务启动，也不影响其它 Operation；
 * 3. 新增模型：在 waifu2x.ts 的 MODEL_DEFINITIONS 中加一项，目录探测与
 *    “模型未安装” disabled 状态自动生效；
 * 4. 外部进程没有百分比进度：声明 runningMessage，前端显示不确定进度条；
 * 5. 两阶段处理：waifu2x 只支持整数倍尺寸，也没有 JPEG 质量参数。需要精确
 *    尺寸或 JPEG 质量时，先用 AI 输出无损 PNG 中间文件，再由 FFmpeg 做
 *    scale / 最终编码；postProcess 由 Operation 声明，runner 不感知具体工具。
 */

import {
  IMAGE_UPSCALE_ACCEPT,
  imageQualityArgs,
  singleImageOutputArgs,
} from '../formats.js';
import {
  WAIFU2X_AVAILABLE,
  WAIFU2X_MAX_FACTOR,
  WAIFU2X_MODEL_OPTIONS,
  WAIFU2X_NOISE_OPTIONS,
  WAIFU2X_OUTPUT_EXT,
  WAIFU2X_OUTPUT_FORMAT_OPTIONS,
  WAIFU2X_RUNNING_MESSAGE,
  WAIFU2X_SCALE_OPTIONS,
  WAIFU2X_STANDARD_FACTORS,
  WAIFU2X_UNAVAILABLE_REASON,
  buildWaifu2xArgs,
  waifu2xModelPath,
} from '../waifu2x.js';
import type { ImageInfo, Operation } from '../types.js';

interface CustomSize {
  width?: number;
  height?: number;
}

interface ParsedCustomSize {
  size?: CustomSize;
  error?: string;
}

function parseDimension(
  raw: unknown,
  label: string,
): { value?: number; error?: string } {
  const text = String(raw ?? '').trim();
  if (!text) return {};
  if (!/^\d+$/.test(text)) return { error: `${label}必须是正整数` };

  const value = Number(text);
  if (!Number.isSafeInteger(value) || value <= 0) {
    return { error: `${label}必须是正整数` };
  }
  return { value };
}

function parseCustomSize(params: Record<string, any>): ParsedCustomSize {
  const width = parseDimension(params.customWidth, '宽度');
  if (width.error) return { error: width.error };
  const height = parseDimension(params.customHeight, '高度');
  if (height.error) return { error: height.error };

  if (width.value === undefined && height.value === undefined) {
    return { error: '自定义尺寸至少填写宽度或高度' };
  }
  return { size: { width: width.value, height: height.value } };
}

/** 选择满足目标尺寸的最小整数倍；不足 1 倍时使用 1。 */
function chooseUpscaleFactor(
  size: CustomSize,
  image: ImageInfo,
): { factor?: number; error?: string } {
  const ratios: number[] = [];
  if (size.width !== undefined) ratios.push(size.width / image.width);
  if (size.height !== undefined) ratios.push(size.height / image.height);

  const ratio = Math.max(0, ...ratios);
  if (ratio > WAIFU2X_MAX_FACTOR + 1e-9) {
    return {
      error:
        `目标尺寸超过 waifu2x 的 ${WAIFU2X_MAX_FACTOR}× 上限` +
        `（源图 ${image.width}×${image.height}，` +
        `最大 ${image.width * WAIFU2X_MAX_FACTOR}×${image.height * WAIFU2X_MAX_FACTOR}）`,
    };
  }

  // 目标宽高都不大于源图：兼容为“不放大”，只做 1× 推理，
  // 最终由后处理 scale 精确缩放到请求尺寸。
  if (ratio <= 1 + 1e-9) return { factor: 1 };

  return {
    factor: WAIFU2X_STANDARD_FACTORS.find((factor) => factor >= ratio) ?? 1,
  };
}

/** 自定义尺寸的最终 FFmpeg scale 表达式；只给一边时另一边保持等比。 */
function resizeFilter(size: CustomSize): string | undefined {
  if (size.width !== undefined && size.height !== undefined) {
    return `scale=${size.width}:${size.height}`;
  }
  if (size.width !== undefined) return `scale=${size.width}:-1`;
  if (size.height !== undefined) return `scale=-1:${size.height}`;
  return undefined;
}

/** JPEG 质量或自定义尺寸需要第二阶段（AI 输出无损 PNG 中间文件）。 */
function needsPostProcess(params: Record<string, any>): boolean {
  return params.scale === 'custom' || params.outputFormat === 'jpg';
}

function effectiveWaifuScale(
  params: Record<string, any>,
  image: ImageInfo,
): { scale?: string; error?: string } {
  if (params.scale !== 'custom') return { scale: String(params.scale ?? '2') };

  const parsed = parseCustomSize(params);
  if (parsed.error || !parsed.size) return { error: parsed.error ?? '自定义尺寸无效' };

  const chosen = chooseUpscaleFactor(parsed.size, image);
  if (chosen.error || chosen.factor === undefined) {
    return { error: chosen.error ?? '无法计算放大倍数' };
  }
  return { scale: String(chosen.factor) };
}

/** 默认模型取第一个已安装项，避免默认值本身是 disabled。 */
function defaultModel(): string {
  return (
    WAIFU2X_MODEL_OPTIONS.find((option) => !option.disabled)?.value ?? 'models-cunet'
  );
}

const operation: Operation = {
  id: 'image.upscale',
  category: 'image',
  label: 'waifu2x 超分放大',
  description: '使用 waifu2x-ncnn-vulkan 进行 AI 超分与降噪，可指定精确输出尺寸。',
  accept: IMAGE_UPSCALE_ACCEPT,
  binary: 'waifu2x-ncnn-vulkan',
  postProcess: {
    intermediateExt: '.png',
    needed: (params) => needsPostProcess(params),
    buildArgs(intermediatePath, outputPath, params) {
      const format = String(params.outputFormat ?? 'png');
      if (!WAIFU2X_OUTPUT_EXT[format]) {
        throw new Error(`不支持的 waifu2x 输出格式：${format}`);
      }

      const args = ['-i', intermediatePath, '-frames:v', '1'];

      if (params.scale === 'custom') {
        const parsed = parseCustomSize(params);
        if (parsed.error || !parsed.size) {
          throw new Error(parsed.error ?? '自定义尺寸无效');
        }
        const filter = resizeFilter(parsed.size);
        if (filter) args.push('-vf', filter);
      }

      if (format === 'jpg') {
        // 与 image.convert 共用同一套 1–100 → JPEG q:v 映射。
        args.push(...imageQualityArgs('jpeg', Number(params.quality ?? 100), true));
      } else if (format === 'webp') {
        // waifu2x 原生 WebP 是无损的；自定义尺寸时保持无损语义。
        args.push('-c:v', 'libwebp', '-lossless', '1');
      } else {
        args.push('-c:v', 'png');
      }

      args.push(...singleImageOutputArgs(format));
      args.push('-y', outputPath);
      return args;
    },
  },
  unavailable: !WAIFU2X_AVAILABLE,
  unavailableReason: WAIFU2X_UNAVAILABLE_REASON,
  runningMessage: WAIFU2X_RUNNING_MESSAGE,

  params: [
    {
      key: 'trimWhiteBorder',
      label: '先去除白边再放大',
      type: 'boolean',
      default: false,
      disabled: (ctx) => !ctx.input.image || ctx.input.image.animated === true,
      hint: '仅静态图片可用；自动裁掉四周整行/整列都是近白（RGB ≥ 240，兼容 JPEG）像素的边缘，再交给 waifu2x',
    },
    {
      key: 'scale',
      label: '放大倍数',
      type: 'select',
      default: '2',
      options: WAIFU2X_SCALE_OPTIONS,
      hint: '1 = 不放大仅降噪；8 以上建议配合降噪使用；自定义尺寸会先 AI 放大再精确缩放',
    },
    {
      key: 'customWidth',
      label: '宽度（像素）',
      type: 'text',
      default: '',
      showIf: [{ key: 'scale', equals: 'custom' }],
      hint: '只填宽或高时等比缩放，宽高都填时按指定尺寸；目标小于源图时按 1× 处理，最终缩放到目标尺寸',
    },
    {
      key: 'customHeight',
      label: '高度（像素）',
      type: 'text',
      default: '',
      showIf: [{ key: 'scale', equals: 'custom' }],
    },
    {
      key: 'noise',
      label: '降噪强度',
      type: 'select',
      default: '1',
      options: WAIFU2X_NOISE_OPTIONS,
      hint: '-1 = 不降噪，3 = 最强；动漫线条图推荐 1–2',
    },
    {
      key: 'model',
      label: '模型',
      type: 'select',
      default: defaultModel,
      options: WAIFU2X_MODEL_OPTIONS,
      hint: '模型目录不存在时该项会置灰',
    },
    {
      key: 'outputFormat',
      label: '输出格式',
      type: 'select',
      default: 'png',
      options: WAIFU2X_OUTPUT_FORMAT_OPTIONS,
      hint: 'PNG/WebP 无损且质量更好，WebP 体积更小；JPEG 有损',
    },
    {
      key: 'quality',
      label: 'JPEG 质量',
      type: 'number',
      default: 100,
      min: 1,
      max: 100,
      step: 1,
      showIf: [{ key: 'outputFormat', equals: 'jpg' }],
      hint: '1–100，数值越大质量越高；仅 JPEG 输出使用，默认 100',
    },
    {
      key: 'tta',
      label: 'TTA 模式（更慢，质量略优）',
      type: 'boolean',
      default: false,
      hint: '开启后会多次推理并取平均，耗时约增加 8 倍',
    },
    {
      key: 'cpuFallback',
      label: 'GPU 不可用时使用 CPU（极慢）',
      type: 'boolean',
      default: false,
      hint: '勾选后追加 -g -1；CPU 推理可能比 GPU 慢数十倍',
    },
  ],

  validate(params, ctx) {
    if (!WAIFU2X_AVAILABLE) {
      return WAIFU2X_UNAVAILABLE_REASON ?? 'waifu2x-ncnn-vulkan 当前不可用';
    }
    if (ctx.input.kind !== 'image' || !ctx.input.image) {
      return '该文件不是可识别的图片';
    }
    if (!waifu2xModelPath(String(params.model ?? ''))) {
      return `waifu2x 模型未安装：${params.model}`;
    }

    if (params.scale === 'custom') {
      const parsed = parseCustomSize(params);
      if (parsed.error || !parsed.size) {
        return parsed.error ?? '自定义尺寸无效';
      }
      const chosen = chooseUpscaleFactor(parsed.size, ctx.input.image);
      if (chosen.error) return chosen.error;
    }
    return null;
  },

  outputExt(params) {
    const ext = WAIFU2X_OUTPUT_EXT[params.outputFormat];
    if (!ext) throw new Error(`不支持的 waifu2x 输出格式：${params.outputFormat}`);
    return ext;
  },

  buildArgs(inputPath, outputPath, params, ctx) {
    const image = ctx.input.image;
    if (!image) throw new Error('该文件不是可识别的图片');

    const selected = effectiveWaifuScale(params, image);
    if (selected.error || !selected.scale) {
      throw new Error(selected.error ?? '无法计算放大倍数');
    }

    return buildWaifu2xArgs(inputPath, outputPath, {
      scale: selected.scale,
      noise: params.noise,
      model: params.model,
      // 有第二阶段时先输出无损 PNG，避免 JPEG 中间压缩。
      outputFormat: needsPostProcess(params) ? 'png' : params.outputFormat,
      tta: params.tta === true,
      cpuFallback: params.cpuFallback === true,
    });
  },
};

export default operation;

/**
 * waifu2x-ncnn-vulkan 集成。
 *
 * 这里集中维护：
 * - 可选外部二进制的可用性（缺失只禁用超分操作，不让服务启动失败）；
 * - model 目录探测与下拉选项；
 * - argv 拼装（全部为数组，不经过 shell）。
 *
 * 新增外部 AI 二进制时，可以参照本文件的“检测 + 参数拼装 + 可用性”三段式，
 * 并在 Operation 上声明 binary 字段；runner / JobManager 不需要感知具体工具。
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WAIFU2X_BINARY } from './binaries.js';
import type { Option } from './types.js';

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');
const PLATFORM_DIR = `${process.platform}-${process.arch}`;

export const WAIFU2X_SCALE_OPTIONS: Option[] = [
  { value: '1', label: '1×（仅降噪）' },
  { value: '2', label: '2×' },
  { value: '4', label: '4×' },
  { value: '8', label: '8×' },
  { value: '16', label: '16×' },
  { value: '32', label: '32×' },
  { value: 'custom', label: '自定义尺寸…' },
];

/** waifu2x 原生支持的整数放大倍数。 */
export const WAIFU2X_STANDARD_FACTORS = [1, 2, 4, 8, 16, 32] as const;
export const WAIFU2X_MAX_FACTOR = 32;

export const WAIFU2X_NOISE_OPTIONS: Option[] = [
  { value: '-1', label: '不降噪' },
  { value: '0', label: '0（轻微）' },
  { value: '1', label: '1（推荐）' },
  { value: '2', label: '2（较强）' },
  { value: '3', label: '3（最强）' },
];

export const WAIFU2X_OUTPUT_FORMAT_OPTIONS: Option[] = [
  { value: 'png', label: 'PNG（无损）' },
  { value: 'webp', label: 'WebP（无损，体积更小）' },
  { value: 'jpg', label: 'JPEG（有损）' },
];

export const WAIFU2X_OUTPUT_EXT: Record<string, string> = {
  png: '.png',
  webp: '.webp',
  jpg: '.jpg',
};

interface ModelDefinition {
  value: string;
  label: string;
}

const MODEL_DEFINITIONS: ModelDefinition[] = [
  { value: 'models-cunet', label: 'CUnet（通用，推荐）' },
  {
    value: 'models-upconv_7_anime_style_art_rgb',
    label: 'UpConv-7 Anime（动漫风格）',
  },
];

/** model 目录可以放在这些位置；按优先级排列并去重。 */
function modelRoots(): string[] {
  const roots: string[] = [];
  const add = (candidate: string | undefined) => {
    if (!candidate) return;
    const resolved = path.resolve(candidate);
    if (!roots.includes(resolved)) roots.push(resolved);
  };

  const envRoot = process.env.WAIFU2X_MODEL_DIR?.trim();
  if (envRoot) {
    add(envRoot);
    // 允许环境变量直接指向某个 model 目录（例如 .../models-cunet）。
    if (MODEL_DEFINITIONS.some((model) => path.basename(envRoot) === model.value)) {
      add(path.dirname(envRoot));
    }
  }

  if (WAIFU2X_BINARY.available) add(path.dirname(WAIFU2X_BINARY.path));
  add(path.join(SERVER_ROOT, 'bin', PLATFORM_DIR));
  add(path.join(SERVER_ROOT, 'bin'));
  add(path.join(PROJECT_ROOT, 'bin', PLATFORM_DIR));
  add(path.join(PROJECT_ROOT, 'bin'));
  add(path.join(SERVER_ROOT, 'models'));
  add(path.join(PROJECT_ROOT, 'models'));
  add(process.cwd());

  return roots;
}

function hasModelFiles(directory: string): boolean {
  return (
    existsSync(path.join(directory, 'scale2.0x_model.param')) ||
    existsSync(path.join(directory, 'noise0_scale2.0x_model.param')) ||
    existsSync(path.join(directory, 'noise0_model.param'))
  );
}

const MODEL_PATHS = new Map<string, string>();
for (const model of MODEL_DEFINITIONS) {
  for (const root of modelRoots()) {
    const candidate = path.join(root, model.value);
    if (existsSync(candidate) && hasModelFiles(candidate)) {
      MODEL_PATHS.set(model.value, candidate);
      break;
    }
  }
}

/** 每个静态模型选项都带 disabled/hint；模型目录不存在时前端自动置灰。 */
export const WAIFU2X_MODEL_OPTIONS: Option[] = MODEL_DEFINITIONS.map((model) => {
  const installed = MODEL_PATHS.has(model.value);
  return {
    value: model.value,
    label: model.label,
    disabled: !installed,
    hint: installed ? undefined : '模型未安装',
  };
});

const hasAnyModel = MODEL_PATHS.size > 0;

function unavailableReason(): string | undefined {
  if (!WAIFU2X_BINARY.available) {
    return '未检测到 waifu2x-ncnn-vulkan。请将发行版放到 server/bin/（含 models-* 目录），或加入系统 PATH。';
  }
  if (!hasAnyModel) {
    return '已找到 waifu2x-ncnn-vulkan，但缺少 models-cunet 等模型目录，无法执行推理。';
  }
  return undefined;
}

/** 手动请求的不可用原因；undefined 表示二进制和至少一个模型均可用。 */
export const WAIFU2X_UNAVAILABLE_REASON = unavailableReason();
export const WAIFU2X_AVAILABLE = WAIFU2X_UNAVAILABLE_REASON === undefined;

/** image.upscale 无法上报百分比时的前端提示。 */
export const WAIFU2X_RUNNING_MESSAGE = 'AI 推理中，可能需要数十秒…';

export function waifu2xModelPath(model: string): string | undefined {
  return MODEL_PATHS.get(model);
}

/** 读取真实 model 绝对路径；避免依赖服务进程的当前工作目录。 */
export function requireWaifu2xModelPath(model: string): string {
  const resolved = waifu2xModelPath(model);
  if (!resolved) throw new Error(`waifu2x 模型未安装：${model}`);
  return resolved;
}

export interface Waifu2xParams {
  scale?: string | number;
  noise?: string | number;
  model?: string;
  outputFormat?: string;
  tta?: boolean;
  cpuFallback?: boolean;
}

/**
 * 构造 waifu2x argv。
 * 最后一个参数必须是 outputPath，服务端会在入队前统一校验。
 */
export function buildWaifu2xArgs(
  inputPath: string,
  outputPath: string,
  params: Waifu2xParams,
): string[] {
  const modelPath = requireWaifu2xModelPath(String(params.model ?? 'models-cunet'));
  const format = String(params.outputFormat ?? 'png');
  if (!WAIFU2X_OUTPUT_EXT[format]) {
    throw new Error(`不支持的 waifu2x 输出格式：${format}`);
  }

  const args = [
    '-i',
    inputPath,
    '-s',
    String(params.scale ?? '2'),
    '-n',
    String(params.noise ?? '1'),
    '-m',
    modelPath,
    '-f',
    format,
  ];

  if (params.tta === true) args.push('-x');
  if (params.cpuFallback === true) args.push('-g', '-1');

  // 统一契约：输出路径必须是 argv 的最后一项，便于 server.ts 做机械校验。
  args.push('-o', outputPath);
  return args;
}

/** 启动日志与 /api/health 使用的可读状态。 */
export function waifu2xStatus() {
  return {
    available: WAIFU2X_AVAILABLE,
    binary: WAIFU2X_BINARY.path,
    source: WAIFU2X_BINARY.source,
    models: Object.fromEntries(
      MODEL_DEFINITIONS.map((model) => [model.value, MODEL_PATHS.get(model.value) ?? null]),
    ),
    reason: WAIFU2X_UNAVAILABLE_REASON ?? null,
  };
}

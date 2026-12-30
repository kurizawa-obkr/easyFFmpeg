/**
 * FFmpeg / ffprobe 可执行文件定位。
 *
 * 优先级：
 *   1. 环境变量 FFMPEG_PATH / FFPROBE_PATH（便于测试或替换版本）；
 *   2. server/bin/<platform>-<arch>/ 下的内置二进制；
 *   3. PATH 中的系统 ffmpeg / ffprobe（为其它平台兜底）。
 *
 * 当前仓库内置 Windows x64 版本，因此 Windows 用户无需安装 FFmpeg。
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLATFORM_DIR = `${process.platform}-${process.arch}`;
const EXE_SUFFIX = process.platform === 'win32' ? '.exe' : '';

export interface BinaryLocation {
  /** 实际传给 spawn 的路径或命令名。 */
  path: string;
  /** bundled = 使用仓库内置文件，env = 环境变量覆盖，path = 回退到系统 PATH。 */
  source: 'bundled' | 'env' | 'path';
}

/** waifu2x 等可选外部二进制：允许“缺失”而不影响服务启动。 */
export interface OptionalBinaryLocation {
  path: string;
  source: 'bundled' | 'env' | 'path' | 'missing';
  available: boolean;
  /** 启动时检查过的候选路径，便于 unavailableReason 提示。 */
  checkedPaths: string[];
}

/** 一次作业实际要执行的进程；indeterminate 表示无法解析百分比。 */
export interface OperationBinary {
  name: string;
  path: string;
  source: BinaryLocation['source'] | 'missing';
  available: boolean;
  indeterminate: boolean;
}

const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

function resolveBinary(
  name: 'ffmpeg' | 'ffprobe',
  environmentVariables: string[],
): BinaryLocation {
  for (const variable of environmentVariables) {
    const override = process.env[variable]?.trim();
    if (override) return { path: override, source: 'env' };
  }

  const bundled = path.join(
    SERVER_ROOT,
    'bin',
    PLATFORM_DIR,
    `${name}${EXE_SUFFIX}`,
  );
  if (existsSync(bundled)) return { path: bundled, source: 'bundled' };

  // 未找到内置文件时回退到系统 PATH，避免非 Windows 平台直接不可用。
  return { path: name, source: 'path' };
}

/** 不做 shell 调用，只在 PATH 目录中查找可执行文件。 */
function findOnPath(name: string): string | undefined {
  const pathValue = process.env.PATH ?? process.env.Path ?? '';
  const suffixes =
    process.platform === 'win32'
      ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')]
      : [''];

  for (const directory of pathValue.split(path.delimiter)) {
    const trimmed = directory.trim().replace(/^"|"$/g, '');
    if (!trimmed) continue;
    for (const suffix of suffixes) {
      const candidate = path.join(trimmed, `${name}${suffix.toLowerCase()}`);
      if (existsSync(candidate)) return candidate;
      if (suffix !== suffix.toLowerCase()) {
        const upper = path.join(trimmed, `${name}${suffix}`);
        if (existsSync(upper)) return upper;
      }
    }
  }
  return undefined;
}

/**
 * 解析可选外部二进制。
 * 除了内置目录，也支持用户把发行版放到项目根目录的 bin/ 下或加入 PATH。
 */
function resolveOptionalBinary(
  name: string,
  environmentVariables: string[],
): OptionalBinaryLocation {
  const checkedPaths: string[] = [];

  for (const variable of environmentVariables) {
    const override = process.env[variable]?.trim();
    if (!override) continue;
    checkedPaths.push(override);
    if (existsSync(override)) {
      return { path: override, source: 'env', available: true, checkedPaths };
    }
  }

  const bundledCandidates = [
    path.join(SERVER_ROOT, 'bin', PLATFORM_DIR, `${name}${EXE_SUFFIX}`),
    path.join(SERVER_ROOT, 'bin', PLATFORM_DIR, name, `${name}${EXE_SUFFIX}`),
    path.join(SERVER_ROOT, 'bin', `${name}${EXE_SUFFIX}`),
    path.join(PROJECT_ROOT, 'bin', PLATFORM_DIR, `${name}${EXE_SUFFIX}`),
    path.join(PROJECT_ROOT, 'bin', `${name}${EXE_SUFFIX}`),
  ];
  for (const candidate of bundledCandidates) {
    checkedPaths.push(candidate);
    if (existsSync(candidate)) {
      return { path: candidate, source: 'bundled', available: true, checkedPaths };
    }
  }

  const fromPath = findOnPath(name);
  if (fromPath) {
    return { path: fromPath, source: 'path', available: true, checkedPaths };
  }

  return { path: name, source: 'missing', available: false, checkedPaths };
}

export const FFMPEG_BINARY = resolveBinary('ffmpeg', ['FFMPEG_PATH', 'FFMPEG_BIN']);
export const FFPROBE_BINARY = resolveBinary('ffprobe', ['FFPROBE_PATH', 'FFPROBE_BIN']);

/** waifu2x-ncnn-vulkan：缺失时只禁用图片超分，不影响其它操作。 */
export const WAIFU2X_BINARY = resolveOptionalBinary('waifu2x-ncnn-vulkan', [
  'WAIFU2X_PATH',
  'WAIFU2X_BIN',
]);

/** MusicKey CLI：缺失时只禁用 NCM/QMC/KGM/KWM 上传解密。 */
export const MUSICKEY_BINARY = resolveOptionalBinary('MusicKey-CLI', [
  'MUSICKEY_PATH',
  'MUSICKEY_BIN',
]);

export const FFMPEG_BIN = FFMPEG_BINARY.path;
export const FFPROBE_BIN = FFPROBE_BINARY.path;
export const MUSICKEY_BIN = MUSICKEY_BINARY.path;

/** 把 Operation.binary（缺省 ffmpeg）解析为可 spawn 的进程。 */
export function resolveOperationBinary(name = 'ffmpeg'): OperationBinary {
  if (name === 'ffmpeg') {
    return {
      name,
      path: FFMPEG_BIN,
      source: FFMPEG_BINARY.source,
      available: true,
      indeterminate: false,
    };
  }

  if (name === 'waifu2x-ncnn-vulkan') {
    return {
      name,
      path: WAIFU2X_BINARY.path,
      source: WAIFU2X_BINARY.source,
      available: WAIFU2X_BINARY.available,
      indeterminate: true,
    };
  }

  throw new Error(`未知的外部二进制：${name}`);
}

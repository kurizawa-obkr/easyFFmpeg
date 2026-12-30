/**
 * 通用子进程运行器。
 *
 * - 只用 child_process.spawn 接收 argv 数组，shell 始终为 false；
 * - ffmpeg 从 stdout 的 -progress pipe:1 解析进度；
 * - 外部 AI 二进制（waifu2x）没有结构化进度，只保留 stderr 尾部；
 * - 作业失败时取 stderr 最后 10 行返回给前端。
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { FFMPEG_BIN } from './binaries.js';

const STDERR_BUFFER_LIMIT = 64 * 1024;
const STDOUT_BUFFER_LIMIT = 64 * 1024;

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly tail: string,
    readonly exitCode?: number | null,
    readonly binary?: string,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

/** 保持既有调用方兼容；FFmpeg 失败仍然是 ProcessError 的子类。 */
export class FfmpegError extends ProcessError {
  constructor(message: string, tail: string, exitCode?: number | null) {
    super(message, tail, exitCode, 'ffmpeg');
    this.name = 'FfmpegError';
  }
}

/** 取文本末尾若干非空行，用于 UI 的错误展示。 */
export function tailLines(text: string, count = 10): string {
  const lines = text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);

  return lines.slice(-count).join('\n');
}

export interface RunProcessOptions {
  /** 完整可执行路径，或 PATH 中的命令名。 */
  binary: string;
  /** UI 错误文案里的工具名，例如 FFmpeg / waifu2x-ncnn-vulkan。 */
  displayName?: string;
  args: string[];
  /** ffmpeg 源时长；<= 0 时不计算百分比。 */
  durationSec?: number;
  /** 是否解析 ffmpeg -progress 输出；外部二进制设为 false。 */
  parseProgress?: boolean;
  onProgress?: (percent: number) => void;
}

export interface RunProcessResult {
  stderrTail: string;
}

/**
 * 运行一次外部进程。
 * @param options 完整 argv（最后一项应为输出路径）
 */
export function runProcess(options: RunProcessOptions): Promise<RunProcessResult> {
  const {
    binary,
    displayName = path.basename(binary),
    args,
    durationSec = 0,
    parseProgress = true,
    onProgress,
  } = options;

  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true });
    let stderr = '';
    let stdoutBuffer = '';
    let settled = false;
    let lastPercent = -1;

    const emitProgress = (microseconds: number) => {
      if (!onProgress || durationSec <= 0 || !Number.isFinite(microseconds)) return;
      const percent = Math.max(
        0,
        Math.min(99, Math.round((microseconds / 1_000_000 / durationSec) * 100)),
      );
      if (percent !== lastPercent) {
        lastPercent = percent;
        onProgress(percent);
      }
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      if (!parseProgress) return;
      stdoutBuffer += chunk;
      if (stdoutBuffer.length > STDOUT_BUFFER_LIMIT) {
        stdoutBuffer = stdoutBuffer.slice(-STDOUT_BUFFER_LIMIT);
      }

      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop() ?? '';

      for (const line of lines) {
        const separator = line.indexOf('=');
        if (separator < 0) continue;
        const key = line.slice(0, separator).trim();
        const value = line.slice(separator + 1).trim();

        // ffmpeg 的 out_time_ms 字段历史上实际单位是微秒；
        // 新版还会同时输出 out_time_us，两者取其一即可。
        if (key === 'out_time_us' || key === 'out_time_ms') {
          emitProgress(Number(value));
        }
        if (key === 'progress' && value === 'end' && onProgress) {
          onProgress(100);
        }
      }
    });

    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > STDERR_BUFFER_LIMIT) {
        stderr = stderr.slice(-STDERR_BUFFER_LIMIT);
      }
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      if (error.code === 'ENOENT') {
        const hint =
          binary === FFMPEG_BIN
            ? '请检查内置二进制或设置 FFMPEG_PATH'
            : '请检查内置二进制、WAIFU2X_PATH 或系统 PATH';
        reject(new ProcessError(`未找到 ${displayName}，${hint}`, error.message, null, binary));
        return;
      }
      reject(new ProcessError(`${displayName} 启动失败`, error.message, null, binary));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      const tail = tailLines(stderr, 10);

      if (code === 0) {
        onProgress?.(100);
        resolve({ stderrTail: tail });
        return;
      }

      reject(
        new ProcessError(
          `${displayName} 执行失败${code === null ? '' : `（退出码 ${code}）`}`,
          tail,
          code,
          binary,
        ),
      );
    });
  });
}

/**
 * 运行一次 ffmpeg。
 * @param args 完整 argv（最后一项应为输出路径）
 * @param durationSec 源媒体时长，用于百分比计算
 */
export function runFfmpeg(
  args: string[],
  durationSec: number,
  onProgress?: (percent: number) => void,
): Promise<RunProcessResult> {
  return runProcess({
    binary: FFMPEG_BIN,
    displayName: 'FFmpeg',
    args,
    durationSec,
    parseProgress: true,
    onProgress,
  });
}

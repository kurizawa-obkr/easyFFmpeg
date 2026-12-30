/**
 * MusicKey CLI 集成：本地解密 NCM / QMC / KGM / KWM。
 *
 * 上传阶段把加密文件还原成普通音频，之后由 audio.unlock / audio.convert
 * 决定 Stream Copy 还是重新编码。MusicKey 是可选外部二进制；缺失时仅禁用
 * 加密上传，不影响普通音视频。
 */

import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG_BIN, MUSICKEY_BINARY } from './binaries.js';

/** 较长后缀必须放在前面，保证 .kgm.flac 先于 .flac 匹配。 */
export const ENCRYPTED_AUDIO_SUFFIXES = [
  '.kgm.flac',
  '.vpr.flac',
  '.qmcflac',
  '.qmcogg',
  '.mflac0',
  '.mflac',
  '.mgg0',
  '.mgg1',
  '.mggl',
  '.mgg',
  '.mmp4',
  '.bkcmp3',
  '.bkcm4a',
  '.bkcflac',
  '.bkcwav',
  '.bkcape',
  '.bkcogg',
  '.bkcwma',
  '.qmc0',
  '.qmc2',
  '.qmc3',
  '.qmc4',
  '.qmc6',
  '.qmc8',
  '.ncm',
  '.kgma',
  '.kgm',
  '.vpr',
  '.kwm',
  '.tkm',
  '.666c6163',
  '.6d7033',
  '.6f6767',
  '.6d3461',
  '.776176',
] as const;

const AUDIO_OUTPUT_EXTS = new Set([
  '.mp3',
  '.flac',
  '.m4a',
  '.mp4',
  '.ogg',
  '.opus',
  '.wav',
  '.aac',
  '.ape',
  '.mka',
  '.wma',
]);

const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;
const DECRYPT_TIMEOUT_MS = 5 * 60 * 1000;

export class MusicKeyError extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message);
    this.name = 'MusicKeyError';
  }
}

/** 返回匹配到的完整加密后缀；普通文件返回 undefined。 */
export function encryptedAudioSuffix(filename: string): string | undefined {
  const lower = filename.toLowerCase();
  return ENCRYPTED_AUDIO_SUFFIXES.find((suffix) => lower.endsWith(suffix));
}

export function isEncryptedAudioFilename(filename: string): boolean {
  return encryptedAudioSuffix(filename) !== undefined;
}

/** 去掉完整加密后缀，用于输出文件名回退。 */
export function encryptedOutputBaseName(filename: string): string {
  const suffix = encryptedAudioSuffix(filename);
  if (!suffix) return path.basename(filename, path.extname(filename));
  return path.basename(filename).slice(0, -suffix.length) || 'audio';
}

export function musicKeyStatus() {
  return {
    available: MUSICKEY_BINARY.available,
    path: MUSICKEY_BINARY.path,
    source: MUSICKEY_BINARY.source,
    checkedPaths: MUSICKEY_BINARY.checkedPaths,
  };
}

export const MUSICKEY_UNAVAILABLE_REASON = MUSICKEY_BINARY.available
  ? undefined
  : '未检测到 MusicKey-CLI。请将 MusicKey-CLI.exe 放入 server/bin/win32-x64/，或设置 MUSICKEY_BIN。';

interface MusicKeyJsonResult {
  output?: string | null;
  status?: string;
  note?: string;
}

interface MusicKeyJson {
  summary?: Record<string, number>;
  results?: MusicKeyJsonResult[];
}

export interface DecryptedAudio {
  /** 解密后的普通音频临时路径。 */
  path: string;
  /** 实际输出扩展名，例如 .flac。 */
  ext: string;
}

function runMusicKey(
  binary: string,
  args: string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      windowsHide: true,
      env: {
        ...process.env,
        // PyInstaller 单文件版需要可写的临时目录；同时把内置 FFmpeg 放进 PATH。
        TMP: cwd,
        TEMP: cwd,
        PATH: `${path.dirname(FFMPEG_BIN)}${path.delimiter}${process.env.PATH ?? ''}`,
      },
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, DECRYPT_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_CAPTURE_BYTES) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_CAPTURE_BYTES) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new MusicKeyError('MusicKey-CLI 启动失败', error.message));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new MusicKeyError('MusicKey 解密超时，请检查文件是否过大或已损坏'));
        return;
      }
      resolve({ stdout, stderr, code });
    });
  });
}

function parseJson(stdout: string): MusicKeyJson | undefined {
  const text = stdout.trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as MusicKeyJson;
  } catch {
    // 某些 Windows 控制台会给 JSON 前后附加提示；退化为首个 { 到最后一个 }。
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return undefined;
    try {
      return JSON.parse(text.slice(start, end + 1)) as MusicKeyJson;
    } catch {
      return undefined;
    }
  }
}

async function findAudioOutput(dir: string): Promise<string | undefined> {
  const entries = await readdir(dir, { withFileTypes: true });
  let best: { path: string; size: number } | undefined;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!AUDIO_OUTPUT_EXTS.has(ext)) continue;
    const candidate = path.join(dir, entry.name);
    const info = await stat(candidate);
    if (!best || info.size > best.size) best = { path: candidate, size: info.size };
  }
  return best?.path;
}

/**
 * 调用 MusicKey CLI 解密单个加密音频。
 * 调用方负责删除原始加密上传文件。
 */
export async function decryptEncryptedAudio(
  inputPath: string,
  filename: string,
  workRoot: string,
): Promise<DecryptedAudio> {
  const suffix = encryptedAudioSuffix(filename);
  if (!suffix) {
    throw new MusicKeyError('该文件不是受支持的加密音频格式');
  }
  if (!MUSICKEY_BINARY.available) {
    throw new MusicKeyError(MUSICKEY_UNAVAILABLE_REASON ?? 'MusicKey-CLI 不可用');
  }

  await mkdir(workRoot, { recursive: true });
  const workDir = await mkdtemp(path.join(workRoot, 'musickey-'));
  const inputCopy = path.join(workDir, `input${suffix}`);
  const outputDir = path.join(workDir, 'output');
  await mkdir(outputDir, { recursive: true });

  try {
    await copyFile(inputPath, inputCopy);

    const args = [inputCopy, '-o', outputDir, '--json', '--quiet', '--force'];
    const ekey = process.env.MUSICKEY_EKEY?.trim();
    const ekeyDb = process.env.MUSICKEY_EKEY_DB?.trim();
    if (ekey) args.push('--ekey', ekey);
    if (ekeyDb) args.push('--ekey-db', ekeyDb);

    const { stdout, stderr, code } = await runMusicKey(
      MUSICKEY_BINARY.path,
      args,
      workDir,
    );
    const parsed = parseJson(stdout);
    const okResult = parsed?.results?.find((item) => item.status === 'ok' && item.output);
    const failed = parsed?.results?.find((item) => item.status === 'failed');

    let produced: string | undefined;
    if (okResult?.output) {
      const resolved = path.resolve(okResult.output);
      const relative = path.relative(outputDir, resolved);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new MusicKeyError('MusicKey 返回了非法输出路径', okResult.output);
      }
      produced = resolved;
    } else {
      produced = await findAudioOutput(outputDir);
    }

    if (!produced) {
      const note = failed?.note ?? stderr.trim() ?? stdout.trim();
      throw new MusicKeyError(
        code === 0
          ? 'MusicKey 没有生成可识别的音频输出'
          : 'MusicKey 解密失败',
        note.slice(0, 2000),
      );
    }

    const info = await stat(produced);
    if (!info.isFile() || info.size === 0) {
      throw new MusicKeyError('MusicKey 输出为空文件');
    }

    const ext = path.extname(produced).toLowerCase();
    if (!AUDIO_OUTPUT_EXTS.has(ext)) {
      throw new MusicKeyError(`解密输出容器暂不支持：${ext || '(无扩展名)'}`);
    }

    const finalPath = path.join(workRoot, `${path.basename(workDir)}${ext}`);
    await rename(produced, finalPath);
    return { path: finalPath, ext };
  } catch (error) {
    if (error instanceof MusicKeyError) throw error;
    throw new MusicKeyError(
      'MusicKey 解密失败',
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

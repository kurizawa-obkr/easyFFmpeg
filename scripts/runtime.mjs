/**
 * 验收/构建脚本的共享路径与二进制解析。
 * 与后端一致：优先环境变量，其次 server/bin 内置文件，最后系统 PATH。
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURES = path.join(ROOT, '.test-artifacts');
export const OUTPUTS = path.join(FIXTURES, 'outputs');

const EXE_SUFFIX = process.platform === 'win32' ? '.exe' : '';
const BUNDLED_DIR = path.join(ROOT, 'server', 'bin', `${process.platform}-${process.arch}`);

function resolveTool(name, environmentVariables) {
  for (const variable of environmentVariables) {
    const value = process.env[variable]?.trim();
    if (value) return value;
  }

  const bundled = path.join(BUNDLED_DIR, `${name}${EXE_SUFFIX}`);
  if (existsSync(bundled)) return bundled;

  return name;
}

export const FFMPEG = resolveTool('ffmpeg', ['FFMPEG_BIN', 'FFMPEG_PATH']);
export const FFPROBE = resolveTool('ffprobe', ['FFPROBE_BIN', 'FFPROBE_PATH']);
export const WAIFU2X = resolveTool('waifu2x-ncnn-vulkan', [
  'WAIFU2X_BIN',
  'WAIFU2X_PATH',
]);

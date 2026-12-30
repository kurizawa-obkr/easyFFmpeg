/**
 * 裁剪静态图片四周“整行/整列都是纯白 #FFFFFF”的边缘。
 *
 * 解码首帧为 RGBA 后逐像素扫描，避免 FFmpeg cropdetect 的阈值误伤近白像素。
 * 只有 RGB 三个分量都达到近白阈值才视为白色，以兼容 JPEG 压缩误差。
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { unlink } from 'node:fs/promises';
import { FFMPEG_BIN } from './binaries.js';
import type { ImageInfo } from './types.js';

function runBinary(args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG_BIN, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(stderr || `ffmpeg exited with ${code}`));
      }
    });
  });
}

export interface TrimWhiteBorderResult {
  path: string;
  image: ImageInfo;
}

export async function trimWhiteBorder(
  inputPath: string,
  tmpDir: string,
  image: ImageInfo,
): Promise<TrimWhiteBorderResult | null> {
  const { width, height } = image;
  const raw = await runBinary([
    '-v',
    'error',
    '-i',
    inputPath,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    'pipe:1',
  ]);

  const expected = width * height * 4;
  if (width <= 0 || height <= 0 || raw.length < expected) return null;

  const isWhite = (x: number, y: number): boolean => {
    const offset = (y * width + x) * 4;
    return (
      (raw[offset] ?? 0) >= 240 &&
      (raw[offset + 1] ?? 0) >= 240 &&
      (raw[offset + 2] ?? 0) >= 240
    );
  };
  const rowWhite = (y: number): boolean => {
    for (let x = 0; x < width; x += 1) if (!isWhite(x, y)) return false;
    return true;
  };
  const columnWhite = (x: number, top: number, bottom: number): boolean => {
    for (let y = top; y <= bottom; y += 1) if (!isWhite(x, y)) return false;
    return true;
  };

  let top = 0;
  while (top < height && rowWhite(top)) top += 1;
  let bottom = height - 1;
  while (bottom >= top && rowWhite(bottom)) bottom -= 1;
  if (top > bottom) return null;

  let left = 0;
  while (left < width && columnWhite(left, top, bottom)) left += 1;
  let right = width - 1;
  while (right >= left && columnWhite(right, top, bottom)) right -= 1;
  if (left > right) return null;

  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  if (cropWidth === width && cropHeight === height) return null;

  const outputPath = path.join(tmpDir, `trim-${randomUUID()}.png`);
  try {
    await runBinary([
      '-v',
      'error',
      '-i',
      inputPath,
      '-frames:v',
      '1',
      '-vf',
      `crop=${cropWidth}:${cropHeight}:${left}:${top}`,
      '-y',
      outputPath,
    ]);
  } catch (error) {
    await unlink(outputPath).catch(() => {});
    throw error;
  }

  return {
    path: outputPath,
    image: {
      ...image,
      width: cropWidth,
      height: cropHeight,
      animated: false,
    },
  };
}

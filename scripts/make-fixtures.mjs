/**
 * 生成验收用测试媒体（默认使用仓库内置 ffmpeg）。
 *
 *   node scripts/make-fixtures.mjs
 */

import { spawn } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG, FIXTURES } from './runtime.mjs';

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, args, { windowsHide: true });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg 退出码 ${code}\n${stderr}`));
    });
  });
}

async function make(output, args) {
  console.log(`生成 ${path.basename(output)}`);
  await run(['-hide_banner', '-loglevel', 'error', '-y', ...args, output]);
}

await mkdir(FIXTURES, { recursive: true });

await make(path.join(FIXTURES, 'source.mp3'), [
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
  '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '192k',
]);

// 带标签文件，用于验证输出文件名模板与预览。
await make(path.join(FIXTURES, 'tagged.mp3'), [
  '-i', path.join(FIXTURES, 'source.mp3'),
  '-c:a', 'copy',
  '-metadata', 'title=Track Title',
  '-metadata', 'artist=Track Artist',
  '-metadata', 'album_artist=Album Artist',
  '-metadata', 'album=Test Album',
  '-metadata', 'date=2026',
  '-metadata', 'track=3/12',
  '-metadata', 'genre=Test Genre',
  '-metadata', 'comment=Hello Comment',
]);

await make(path.join(FIXTURES, 'cover.png'), [
  '-f', 'lavfi', '-i', 'color=c=0x7c3aed:s=500x500:d=1',
  '-frames:v', '1',
]);

await make(path.join(FIXTURES, 'tagged-cover.mp3'), [
  '-i', path.join(FIXTURES, 'tagged.mp3'),
  '-i', path.join(FIXTURES, 'cover.png'),
  '-map', '0:a', '-map', '1:v',
  '-c:a', 'copy', '-c:v', 'copy',
  '-id3v2_version', '3',
  '-disposition:v', 'attached_pic',
  '-metadata:s:v', 'title=Album cover',
  '-metadata:s:v', 'comment=Cover (front)',
  '-map_metadata', '0',
]);

await make(path.join(FIXTURES, 'tagged-cover.mp4'), [
  '-i', path.join(FIXTURES, 'tagged.mp3'),
  '-i', path.join(FIXTURES, 'cover.png'),
  '-map', '0:a', '-map', '1:v',
  '-c:a', 'aac', '-b:a', '192k',
  '-c:v', 'copy',
  '-disposition:v', 'attached_pic',
  '-map_metadata', '0',
]);

await make(path.join(FIXTURES, 'source.wav'), [
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=3',
  '-ac', '2', '-c:a', 'pcm_s16le',
]);

await make(path.join(FIXTURES, 'source24.wav'), [
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=3',
  '-ac', '2', '-c:a', 'pcm_s24le',
]);

await make(path.join(FIXTURES, 'source.m4a'), [
  '-f', 'lavfi', '-i', 'sine=frequency=550:sample_rate=44100:duration=4',
  '-ac', '2', '-c:a', 'aac', '-b:a', '192k',
]);

await make(path.join(FIXTURES, 'video-aac.mp4'), [
  '-f', 'lavfi', '-i', 'color=c=0x334155:s=640x360:d=5:r=25',
  '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=5',
  '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-shortest',
]);

await make(path.join(FIXTURES, 'video-mp3.mkv'), [
  '-f', 'lavfi', '-i', 'color=c=0x1d4ed8:s=640x360:d=4:r=25',
  '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=44100:duration=4',
  '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'libmp3lame', '-b:a', '192k', '-ac', '2', '-shortest',
]);

await make(path.join(FIXTURES, 'video-ac3.mp4'), [
  '-f', 'lavfi', '-i', 'color=c=0x7c3aed:s=640x360:d=3:r=25',
  '-f', 'lavfi', '-i', 'sine=frequency=770:sample_rate=48000:duration=3',
  '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'ac3', '-b:a', '192k', '-ac', '2', '-shortest',
]);

await make(path.join(FIXTURES, 'video-unsupported.mkv'), [
  '-f', 'lavfi', '-i', 'color=c=0x065f46:s=640x360:d=3:r=25',
  '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:duration=3',
  '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'wmav2', '-b:a', '128k', '-ac', '2', '-shortest',
]);

await make(path.join(FIXTURES, 'video-noaudio.mp4'), [
  '-f', 'lavfi', '-i', 'color=c=0x111827:s=320x180:d=2:r=25',
  '-c:v', 'mpeg4', '-q:v', '5', '-an',
]);

// ---- 图片验收 fixtures ----
// mandelbrot 细节丰富，PNG 体积明显大于 JPEG，适合验证有损压缩确实生效。
await make(path.join(FIXTURES, 'image-photo.png'), [
  '-f', 'lavfi', '-i', 'mandelbrot=size=1024x768:rate=1',
  '-frames:v', '1', '-update', '1',
]);

await make(path.join(FIXTURES, 'image-photo.jpg'), [
  '-i', path.join(FIXTURES, 'image-photo.png'),
  '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '3', '-update', '1',
]);

await make(path.join(FIXTURES, 'image-photo.bmp'), [
  '-i', path.join(FIXTURES, 'image-photo.png'),
  '-frames:v', '1', '-c:v', 'bmp', '-update', '1',
]);

// 透明背景 + 半透明色块，用于验证 Alpha 是否保留/丢弃。
await make(path.join(FIXTURES, 'image-alpha.png'), [
  '-f', 'lavfi', '-i', 'color=c=black@0.0:s=320x240,format=rgba',
  '-vf', 'drawbox=x=40:y=40:w=240:h=160:color=0x6366f1@0.8:t=fill',
  '-frames:v', '1', '-update', '1',
]);

await make(path.join(FIXTURES, 'image-upscale.png'), [
  '-f', 'lavfi', '-i', 'testsrc2=size=512x512:rate=1',
  '-frames:v', '1', '-update', '1',
]);

await copyFile(
  path.join(FIXTURES, 'source.mp3'),
  path.join(FIXTURES, 'source; semi space.mp3'),
);
await writeFile(path.join(FIXTURES, 'not-media.txt'), 'not a media file\n');

console.log(`完成：${FIXTURES}`);

/**
 * video.remove-audio —— 保留视频画面，删除全部音轨。
 *
 * 视频流使用 Stream Copy，避免任何重新编码；输出容器沿用源扩展名。
 */

import { VIDEO_REMOVE_AUDIO_ACCEPT } from '../formats.js';
import type { Operation } from '../types.js';

const operation: Operation = {
  id: 'video.remove-audio',
  category: 'video',
  label: '去除音轨',
  description: '保留视频画面和原始编码，删除全部音频轨；默认沿用源容器。',
  accept: VIDEO_REMOVE_AUDIO_ACCEPT,

  params: [],

  validate(_params, ctx) {
    const hasVideo = ctx.input.streams.some(
      (stream) => stream.type === 'video' && !stream.attachedPic,
    );
    if (!hasVideo) return '该文件不包含视频画面';
    const hasAudio = ctx.input.streams.some((stream) => stream.type === 'audio');
    if (!hasAudio) return '该视频没有音轨';
    return null;
  },

  outputExt(_params, ctx) {
    return ctx.input.sourceExt ?? '.mp4';
  },

  buildArgs(inputPath, outputPath, _params, ctx) {
    const args = [
      '-i',
      inputPath,
      '-map',
      '0:v',
      '-c:v',
      'copy',
      '-an',
      '-map_metadata',
      '0',
    ];
    if (['.mp4', '.mov', '.m4v'].includes(ctx.input.sourceExt ?? '')) {
      args.push('-movflags', '+faststart');
    }
    args.push('-y', outputPath);
    return args;
  },
};

export default operation;

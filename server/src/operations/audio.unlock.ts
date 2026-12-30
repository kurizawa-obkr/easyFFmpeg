/**
 * audio.unlock —— 对上传时已解密的 NCM/QMC/KGM/KWM 音频做最终输出。
 *
 * 上传阶段只负责把加密容器还原成普通音频；本操作让用户决定：
 * - Stream Copy：保持解密后的原始编码，不重编码；
 * - 转换格式：按目标格式重新编码。
 *
 * APE 等 FFmpeg 没有 muxer 的编码会自动禁用 copy，只保留转换。
 */

import { audioOutputModeOperationParts } from '../audio-output-mode.js';
import type { Operation } from '../types.js';

const operation: Operation = {
  id: 'audio.unlock',
  category: 'audio',
  label: '解密加密音频',
  description:
    '输出已解密的 NCM / QMC / KGM / KWM 音频；可选择 Stream Copy 保持原编码，或转换格式重新编码。',
  accept: [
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
  ],
  requiresEncryptedSource: true,
  ...audioOutputModeOperationParts(),
};

export default operation;

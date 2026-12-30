/**
 * audio.extract —— 从视频/容器中提取第一条音轨。
 *
 * 输出模式：
 * - Stream Copy：只换封装，音频包原样搬运；
 * - 转换格式：按目标格式重新编码。
 *
 * 无兼容 copy 容器时（例如某些编码），copy 会自动禁用并默认选择转换。
 */

import { audioOutputModeOperationParts } from '../audio-output-mode.js';
import { AUDIO_EXTRACT_ACCEPT } from '../formats.js';
import type { Operation } from '../types.js';

const operation: Operation = {
  id: 'audio.extract',
  category: 'audio',
  label: '视频音轨提取',
  description:
    '提取视频中的第一条音轨；可选择 Stream Copy 原样封装，或转换格式重新编码。',
  accept: AUDIO_EXTRACT_ACCEPT,
  ...audioOutputModeOperationParts(),
};

export default operation;

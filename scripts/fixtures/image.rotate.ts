/**
 * image.rotate —— 验收 9 使用的临时扩展操作。
 *
 * 该文件位于 scripts/fixtures，验收脚本会把它复制到
 * server/src/operations/image.rotate.ts，重新构建并重启服务，
 * 用于证明新增 Operation 不需要修改前端。
 */

import type { Operation } from '../types.js';

const operation: Operation = {
  id: 'image.rotate',
  category: 'image',
  label: '图片旋转',
  description: '临时扩展验收：使用 transpose 滤镜旋转 90° / 180° / 270°。',
  accept: ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff'],
  params: [
    {
      key: 'angle',
      label: '旋转角度',
      type: 'select',
      default: '90',
      options: [
        { value: '90', label: '顺时针 90°' },
        { value: '180', label: '180°' },
        { value: '270', label: '顺时针 270°' },
      ],
    },
  ],
  outputExt() {
    return '.png';
  },
  buildArgs(inputPath, outputPath, params) {
    const filter =
      params.angle === '180'
        ? 'transpose=1,transpose=1'
        : params.angle === '270'
          ? 'transpose=2'
          : 'transpose=1';
    return [
      '-i',
      inputPath,
      '-vf',
      filter,
      '-frames:v',
      '1',
      '-update',
      '1',
      '-y',
      outputPath,
    ];
  },
};

export default operation;

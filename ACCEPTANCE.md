# 验收报告

执行日期：2026-10-22  
目标：逐条验证题目中的 9 条验收标准，以及后续新增的 ALAC、FLAC、目标格式标签、输出文件名模板、启动器要求、图片分类 14 条、端口 6767、多文件 Tab 批处理 10 条、加密音频/APE/copy-convert 8 条与对应 UI 6 条验收，并附实际命令输出。

## 0. 验证环境与启动命令

- 操作系统：Windows x64
- Node.js：`v24.13.0`（项目 `engines` 要求 `>=20`）
- ffmpeg：`9.0.2-essentials_build-www.gyan.dev`
- ffprobe：`9.0.2-essentials_build-www.gyan.dev`
- waifu2x-ncnn-vulkan：`20250915`（Windows x64，内置）
- MusicKey CLI：`1.0.0`（Windows x64，内置，MIT）
- 二进制已内置：`server/bin/win32-x64/ffmpeg.exe`、`server/bin/win32-x64/ffprobe.exe`、`server/bin/win32-x64/waifu2x-ncnn-vulkan.exe`、`server/bin/win32-x64/MusicKey-CLI.exe`
- 启动验证时没有把 ffmpeg/ffprobe 加入 `PATH`，后端日志确认使用的是 `bundled` 二进制。
- GPU：AMD Radeon RX Vega 10；waifu2x 日志确认 Vulkan 设备可用。

一键启动（根目录双击或执行）：

```powershell
node .\scripts\launch.mjs
```

自动化验证时禁止自动打开浏览器：

```powershell
$env:NO_OPEN='1'
node .\scripts\launch.mjs
```

实际启动输出：

```text
[launch] 正在启动 easyFFmpeg：http://127.0.0.1:6767
[server] http://127.0.0.1:6767
[server] 已注册 5 个操作：audio.convert, audio.extract, audio.unlock, image.convert, image.upscale
[server] ffmpeg: C:\Projects\easyFFmpeg\server\bin\win32-x64\ffmpeg.exe (bundled)
[server] ffprobe: C:\Projects\easyFFmpeg\server\bin\win32-x64\ffprobe.exe (bundled)
[server] waifu2x: C:\Projects\easyFFmpeg\server\bin\win32-x64\waifu2x-ncnn-vulkan.exe (bundled)
[server] MusicKey: C:\Projects\easyFFmpeg\server\bin\win32-x64\MusicKey-CLI.exe (bundled)
[server] 临时目录：C:\Projects\easyFFmpeg\server\tmp
[launch] 服务已就绪，关闭此窗口或按 Ctrl+C 将停止服务。
[launch] NO_OPEN=1，跳过自动打开浏览器
```

启动后页面与 API 检查：

```text
UI_STATUS=200 BYTES=523
{"ok":true,"operations":["audio.convert","audio.extract","audio.unlock","image.convert","image.upscale"],"waifu2x":{"available":true,"source":"bundled","..."},"musicKey":{"available":true,"source":"bundled","..."}}
```

启动器与后端在同一 Node 进程中运行。结束启动器进程后检查端口：

```text
port6767_listeners=0
```

另一次不带 `NO_OPEN=1` 的启动输出了：

```text
[launch] 已在浏览器打开：http://127.0.0.1:6767
```

### SmartScreen / 未签名 .cmd 的绕行入口

根目录新增了 `easyFFmpeg.lnk`，目标与参数经 WScript API 核对为：

```text
TargetPath: C:\Program Files\nodejs\node.exe
Arguments:  "C:\Projects\easyFFmpeg\scripts\launch.mjs"
WorkingDir: C:\Projects\easyFFmpeg
```

`node.exe` 的 Authenticode 签名验证结果：

```text
Status: Valid
Signer: CN=OpenJS Foundation, O=OpenJS Foundation, ...
```

也就是说，双击快捷方式运行的是已签名 Node 二进制，而不是让资源管理器直接执行未签名的 `.cmd`。等价的 Node 启动命令已实测可用。当前自动化会话没有交互式桌面，无法用脚本模拟 Explorer 双击，因此快捷方式本身的鼠标双击需在桌面上最终确认；如果系统安全策略连快捷方式也拦截，则只能依赖可信代码签名证书或目录白名单。

还验证了「缺构建产物」路径：删除 `server/dist` 与 `client/dist` 后运行 `scripts/launch.mjs`，脚本自动执行 `npm run build`，随后启动成功并打印内置二进制路径。

测试媒体生成与端到端脚本同样默认使用内置二进制：

```powershell
node scripts/make-fixtures.mjs
node scripts/acceptance.mjs
```

原始完整输出保存在 [docs/acceptance-run.txt](docs/acceptance-run.txt)。

最终摘要（本脚本覆盖 1–7、9，并附带额外检查）：

```text
UI http://127.0.0.1:6767/ → HTTP 200 (523 bytes)

PASS  #1  mp3 → wav（24 bit / 48000Hz）
PASS  #2  wav → mp3（VBR quality 2）
PASS  #3  m4a → mp3（CBR 320k）
PASS  #4  mp3 → m4a（AAC 192k）
PASS  #5  mp4(AAC) → m4a 原样提取
PASS  #6  mkv(MP3) → mp3 原样提取
PASS  #7  兼容性 copy 拦截 + convert 模式（说明 AC3 规格冲突）
PASS  #9  非法参数 / shell 注入防护
PASS  #extra  无音频流校验
PASS  #extra2  上传类型与探测失败清理
PASS  #extra3  ALAC (M4A) 转换
PASS  #extra4  输出文件名模板与预览
PASS  #extra5  FLAC 32bit 转换
PASS  #extra6  转换保留元数据与封面
PASS  #extra7  提取保留元数据与封面

15/15 checks passed.
```

> 注意：第 7 条存在题目内部的规格冲突，脚本中的 PASS 表示「按兼容表实现 + 用真正不兼容的编码完成 copy 拦截/convert 验证」，**并不表示 AC3 返回了 400**。详见第 7 节。

---

## 1. mp3 → wav（24 bit / 48000Hz）

参数：`format=wav`、`bitDepth=24`、`sampleRate=48000`。其余参数由服务端默认值补全。

实际输出：

```json
{
  "format": "wav",
  "duration": 4,
  "sizeBytes": 1152102,
  "audio": {
    "codec": "pcm_s24le",
    "sampleRate": 48000,
    "channels": 2,
    "bitRate": 2304000,
    "bitDepth": 24
  },
  "videoStreams": 0,
  "output": "source.wav",
  "decode": "ok"
}
```

此外用 `ffmpeg -v error -i output -f null -` 完整解码通过。输出满足 `pcm_s24le` + `48000Hz`，可播放。

**结论：通过。**

---

## 2. wav → mp3（VBR quality 2）

参数：`format=mp3`、`mp3Mode=vbr`、`mp3Quality=2`。生成的 argv 含：

```text
-c:a libmp3lame -q:a 2
```

实际输出：

```json
{
  "format": "mp3",
  "duration": 3,
  "sizeBytes": 18586,
  "audio": {
    "codec": "mp3",
    "sampleRate": 44100,
    "channels": 2,
    "bitRate": 48952,
    "bitDepth": null
  },
  "encoder": "libmp3lame（由 buildArgs 指定）",
  "packetCount": 114,
  "distinctPacketSizes": 3,
  "decode": "ok"
}
```

**规格说明：**

- ffprobe 对 MP3 的 `codec_name` 始终显示 `mp3`，不会显示编码器名 `libmp3lame`；编码器由 argv 中的 `-c:a libmp3lame` 决定。
- ffprobe 9.0.2 对 MP3 的 `stream.bit_rate` 是**平均/估算值**，VBR 文件也会被填一个值（此处 48952）。即使加 `-write_xing 0`，ffprobe 仍会根据文件大小/时长估算，因此「VBR 时 bit_rate 字段必定缺失」在这个工具链上不成立。
- 用包大小验证 VBR 实质：114 个 MP3 帧出现 3 种不同大小（130/156/182 等），不是固定码率的恒定帧长。

**结论：实质通过（输出使用 libmp3lame VBR，帧大小可变）；题目对 ffprobe 字段的预期与 ffprobe 实际行为略有出入。**

---

## 3. m4a → mp3（CBR 320k）

参数：`format=mp3`、`mp3Mode=cbr`、`mp3Bitrate=320k`。

实际输出：

```json
{
  "format": "mp3",
  "duration": 4,
  "sizeBytes": 163146,
  "audio": {
    "codec": "mp3",
    "sampleRate": 44100,
    "channels": 2,
    "bitRate": 320000,
    "bitDepth": null
  },
  "videoStreams": 0,
  "output": "source.mp3"
}
```

`bit_rate` 与 320000 完全一致；完整解码通过。

**结论：通过。**

---

## 4. mp3 → m4a（AAC 192k）

参数：`format=m4a`、`aacBitrate=192k`。

实际输出：

```json
{
  "format": "mov,mp4,m4a,3gp,3g2,mj2",
  "duration": 4,
  "sizeBytes": 97909,
  "audio": {
    "codec": "aac",
    "sampleRate": 44100,
    "channels": 2,
    "bitRate": 191701,
    "bitDepth": null
  },
  "videoStreams": 0,
  "output": "source.m4a"
}
```

解码通过，AAC 码率约 192kbps。

**结论：通过。**

---

## 5. mp4(含 AAC) → m4a 原样提取

源文件音频：`aac` / 48000Hz / 2ch / 159756bps / 5.000s。

实际输出：

```json
{
  "source": {
    "codec": "aac",
    "sampleRate": 48000,
    "channels": 2,
    "bitrate": 159756,
    "duration": 5
  },
  "output": {
    "format": "mov,mp4,m4a,3gp,3g2,mj2",
    "duration": 5,
    "sizeBytes": 102044,
    "audio": {
      "codec": "aac",
      "sampleRate": 48000,
      "channels": 2,
      "bitRate": 159756,
      "bitDepth": null
    },
    "videoStreams": 0
  },
  "expectedBytesByBitrate": 99848,
  "sizeRatio": 1.022,
  "copyArgs": [
    "-i", "in.mp4",
    "-vn",
    "-map", "0:a:0",
    "-c:a", "copy",
    "-f", "mp4",
    "-progress", "pipe:1",
    "-nostats",
    "-y",
    "out.m4a"
  ],
  "outputName": "video-aac.m4a"
}
```

一致性：

- `codec_name`、`sample_rate`、`channels`、`duration` 全部与源音频流一致；
- 文件大小 102044B，源音频码率 × 时长估算 99848B，比例 1.022（约 2.2% 的容器开销）；
- `copyArgs` 中只有 `-c:a copy`，没有任何编码器、`-b:a`、`-ar`、`-ac` 或 `-q:a` 参数；
- 输出无视频流，完整解码通过。

**结论：通过。**

---

## 6. 源为 mp3 音轨的视频 → mp3 原样提取

源文件：`video-mp3.mkv`，音频 `mp3` / 44100Hz / 2ch / 192000bps。

实际输出：

```json
{
  "source": {
    "codec": "mp3",
    "sampleRate": 44100,
    "channels": 2,
    "bitrate": 192000
  },
  "output": {
    "format": "mp3",
    "duration": 4,
    "sizeBytes": 97845,
    "audio": {
      "codec": "mp3",
      "sampleRate": 44100,
      "channels": 2,
      "bitRate": 192000,
      "bitDepth": null
    },
    "videoStreams": 0
  },
  "sizeRatio": 1.019,
  "outputName": "video-mp3.mp3"
}
```

编码、采样率、声道一致；时长与源容器时长 4.0s 基本一致；大小比例 1.019；完整解码通过。

**结论：通过。**

---

## 7. 兼容性拦截（AC3 规格冲突说明）

### 7.1 题目内部冲突

题目同时要求：

1. `formats.ts` 兼容表包含 `ac3/eac3 → ac3, mka`；
2. 构造一个音频编码为 `ac3` 的视频，选择 copy 模式时接口返回 400「无法原样封装」。

只要 AC3 在兼容表内，它的下拉框就有可用项，`audio.extract.validate()` 不会返回错误，服务端就不可能返回 400。两条要求不能同时成立。

本实现选择**忠实执行兼容表**，因此 AC3 提取成功，而不是 400：

```json
{
  "specConflict": "兼容表包含 ac3/eac3 → ac3,mka，而验收 7 期望 AC3 返回 400；本实现忠实执行兼容表。",
  "ac3Copy": {
    "expected400": false,
    "actual": "success",
    "output": {
      "format": "ac3",
      "duration": 3.008,
      "sizeBytes": 72192,
      "audio": {
        "codec": "ac3",
        "sampleRate": 48000,
        "channels": 2,
        "bitRate": 192000,
        "bitDepth": null
      },
      "videoStreams": 0
    }
  }
}
```

### 7.2 用真正不兼容的编码验证拦截与转换模式

测试文件 `video-unsupported.mkv` 的音频编码为 `wmav2`，不在兼容表内。

选择 copy 模式：

```json
{
  "status": 400,
  "error": "当前音频编码没有可用的 stream copy 容器，请改用转换格式"
}
```

同时，`GET /api/operations` 中该文件的「封装格式」只有一个禁用选项，hint 为「该编码无兼容容器，请改用转换格式」；`mode=copy` 选项也标记为 disabled。

选择转换模式（目标 m4a）后成功输出 AAC(m4a)：

```json
{
  "format": "mov,mp4,m4a,3gp,3g2,mj2",
  "duration": 3.018594,
  "sizeBytes": 60497,
  "audio": {
    "codec": "aac",
    "sampleRate": 44100,
    "channels": 2,
    "bitRate": 155578,
    "bitDepth": null
  },
  "videoStreams": 0
}
```

**结论：copy 不可用时返回 400、改用 convert 模式成功；第 7 条按字面（AC3 → 400）不通过，原因是题目兼容表与验收条件互相矛盾。若要 AC3 强制转码，需要从兼容表删除 `ac3`，这会让实现偏离题目另一条硬性要求。**

---

## 8. 扩展性验证：新增 `audio.speed.ts`，前端零改动

### 操作步骤

1. 记录前端 5 个源文件哈希；
2. 新增 `server/src/operations/audio.speed.ts`；
3. 仅重启后端；
4. 确认 `/api/operations` 自动出现 `audio.speed`，并通过 UI 执行 1.5 倍速。

新增前后的操作列表：

```text
# 重启前
{"ok":true,"operations":["audio.convert","audio.extract"]}

# 新增文件并重启后
[server] 已注册 3 个操作：audio.convert, audio.extract, audio.speed
health.operations = [ 'audio.convert', 'audio.extract', 'audio.speed' ]
```

自动下发的 schema：

```json
{
  "id": "audio.speed",
  "category": "audio",
  "label": "音频变速",
  "description": "使用 atempo 滤镜在 1–2 倍之间变速，输出 192kbps MP3。",
  "accept": [".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".mp4", ".mov", ".mkv"],
  "params": [
    {
      "key": "speed",
      "label": "速度倍率",
      "type": "number",
      "default": 1.5,
      "min": 1,
      "max": 2,
      "step": 0.05,
      "hint": "1.0 为原速，2.0 为两倍速（atempo 范围 1–2）"
    }
  ]
}
```

实际运行结果（3 秒 wav，1.5 倍速）：

```json
{
  "operation": "audio.speed",
  "outputName": "source.mp3",
  "output": {
    "codec": "mp3",
    "duration": 2.000113,
    "sizeBytes": 49571
  },
  "expectedDuration": 2,
  "decode": "ok"
}
```

### 前端 0 改动证据

新增文件前后，`client/src` 五个文件的 SHA-256 完全一致：

```text
client/src/App.tsx      4b2e66216a0e1b2b0b19200436f120e965cce8b5c99c51b9655bf03b6dac436e
client/src/api.ts       6dc0ea182ec320372bf284fa9f8add4992cf00a08d5ff05434ad2da9a959ef93
client/src/types.ts     de89efa0f4d73f51d4c72f6c9b053712e9e0c6db976738c48d5b594dfe825850
client/src/main.tsx     8c9f8791b7df941efb1b1e10fdd916ca34d52ecc342f90e9c5bc742fc8628425
client/src/index.css    36702c41f9986e0084eaa527e9f728e40d5c7c6637dfc2fad177603b82299ebc
```

> 这是本次使用内置 FFmpeg 9.0.2、当前前端代码记录的哈希。新增 `audio.speed.ts` 前后哈希完全一致。

扩展验证期间**没有重新构建前端**，页面仍使用同一份 `client/dist`，但音频变速卡片和表单已由新 schema 自动渲染。浏览器截图：

![新增 audio.speed 后界面自动出现音频变速](docs/extension-audio-speed.png)

此外，浏览器端到端测试（Playwright + Edge）：

- 上传 `source.mp3` 后，操作卡片显示「音频格式转换」和自动新增的「音频变速」；
- 控制台错误：`[]`；
- 通过表单完成一次 WAV 转换，下载接口生成 `/api/jobs/<uuid>/download`；当前版本会在任务完成时自动调用该接口，不再显示下载按钮。

> 验证完成后临时删除了 `audio.speed.ts`，最终交付保持题目要求的两项操作；完整示例代码在 README 末尾。

**结论：通过（前端文件 0 改动）。**

---

## 9. 非法参数与 shell 注入防护

实际接口返回：

```json
{
  "badFormat": "参数「目标格式」的值“FLAC”不受支持，可选值：MP3、PCM (WAV)、FLAC、AAC (M4A)、ALAC (M4A)",
  "badQuality": "参数「MP3 VBR 质量」不能大于 9",
  "injectedFormat": "参数「目标格式」的值“mp3; touch pwned”不受支持，可选值：MP3、PCM (WAV)、FLAC、AAC (M4A)、ALAC (M4A)",
  "injectedRate": "参数「采样率」的值“48000; calc”不受支持，可选值：自动（保持源）、22050 Hz、44100 Hz、48000 Hz",
  "unknownOperation": "未知操作：audio.nope",
  "trickyFilenameJob": "source; semi space.wav",
  "inputCleanup": "HTTP 404（fileId 已随输入文件清理）",
  "shell": "spawn(FFMPEG_BIN, argv, { shell: false })；参数值不经过 cmd.exe/PowerShell"
}
```

- `format=FLAC`、`mp3Quality=99` 均返回 400 + 可读中文错误。
- 含 `;`、空格的参数值在枚举校验阶段被拒绝，不会进入 argv。
- 额外上传了文件名包含 `; ` 和空格的 `source; semi space.mp3`，转换成功；工作区中未出现 `pwned` 文件。
- 安全原因：`buildArgs` 返回 `string[]`，`runner.ts` 使用 `spawn(FFMPEG_BIN, args)`（默认 `shell: false`）。没有 `cmd.exe` / PowerShell 参与，分号、空格、引号只会被当成单个 argv 字符串，不会被解释为命令分隔符。

**结论：通过。**

---

## 额外检查

| 检查 | 结果 |
|---|---|
| 无音频流文件 | 上传成功并标记 `media.audio === undefined`；`audio.convert` 返回 400「该文件不包含音频流」 |
| 不支持的扩展名 `.txt` | 400「不支持的文件类型：.txt」，临时文件删除 |
| 扩展名合法但内容不是媒体（fake.mp3） | 400「无法识别该文件，请确认它是有效的音视频文件」，临时文件删除 |
| 输入清理 | 作业结束后 `GET /api/operations?fileId=` 返回 404，输入文件与内存记录均清理 |
| 输出文件名 | 随机临时路径，下载时使用安全化的 `outputName`；默认由标签模板生成 |
| 输出文件名模板 | 默认值为真实文本 `%album artist% - %title%`；服务端预览 `Album Artist - Track Title.wav`，最终 `outputName` 与预览一致 |
| 统一位深度参数 | key 固定为 `bitDepth`、label 为「位深度」；WAV/FLAC/ALAC 选项按目标格式动态求值 |
| 前端无控制台错误 | Playwright + Edge：`consoleErrors: []` |
| 进度解析 | 180 秒 WAV → MP3 320k，轮询观测到 `0 → 21 → 45 → 65 → 88 → 100` |
| ALAC (M4A) | 3 秒 16bit WAV → 24bit ALAC，输出仍为 `.m4a`，解码通过；24bit 源 auto → 24bit |
| 位深度（FLAC） | 显式 32bit 输出，ffprobe `bits_per_raw_sample=32`，解码通过 |
| 元数据保留（转换） | tagged-cover.mp3 → MP3/FLAC/M4A 后 title/artist/album_artist 完全一致；封面 PNG SHA-256 一致 |
| 元数据保留（提取） | tagged-cover.mp4 → M4A stream copy 后标签一致、封面 SHA-256 一致、音频参数不变 |

### ALAC (M4A) 无损转换

`format=alac`，`bitDepth=24`，输出扩展名仍为 `.m4a`。实际输出：

```json
{
  "format": "mov,mp4,m4a,3gp,3g2,mj2",
  "duration": 3,
  "sizeBytes": 316146,
  "audio": {
    "codec": "alac",
    "sampleRate": 44100,
    "channels": 2,
    "bitRate": 840746,
    "bitDepth": 24
  },
  "videoStreams": 0,
  "outputName": "source.m4a",
  "formatLabels": ["MP3", "PCM (WAV)", "FLAC", "AAC (M4A)", "ALAC (M4A)"],
  "bitDepthDefault": "auto",
  "auto24BitSource": {
    "codec": "alac",
    "bitDepth": 24,
    "outputName": "source24.m4a"
  },
  "decode": "ok"
}
```

- `AAC (M4A)` 与 `ALAC (M4A)` 的值分别是 `m4a` 与 `alac`，二者都输出 `.m4a`。
- 目标格式标签规则为「编码 (扩展名)」：`MP3`（编码与扩展名相同，保持原名）、`PCM (WAV)`、`FLAC`、`AAC (M4A)`、`ALAC (M4A)`。
- 本次同时验证了：
  - 16bit 源文件、显式 `bitDepth=24` → `bits_per_raw_sample=24`；
  - 24bit 源文件、默认 `bitDepth=auto` → 输出仍为 24bit，证明默认值会保持源位深。
- ALAC 是无损编码，不设置 `-b:a`；`24bit` 对应 `-sample_fmt s32p`，`16bit` 对应 `-sample_fmt s16p`。
- 完整解码通过。

### 输出文件名模板与预览

默认文本框值（真实 `value`，不是 placeholder）为 `%album artist% - %title%`。带标签文件 `tagged.mp3` 的实际结果：

```json
{
  "template": "%album artist% - %title%",
  "metadata": {
    "album_artist": "Album Artist",
    "title": "Track Title"
  },
  "preview": "Album Artist - Track Title.wav",
  "jobOutputName": "Album Artist - Track Title.wav",
  "fallbackPreview": "source.wav",
  "decode": "ok"
}
```

- 预览由 `POST /api/output-name/preview` 在服务端渲染，前端不解析标签；
- 任务完成后的 `outputName` 与预览完全一致；
- 另一个无标签的 `source.mp3` 使用同一模板时，预览回退为 `source.wav`；
- 目标扩展名自动追加，若模板已有同一扩展名则不重复；
- 浏览器 UI 测试确认文本框默认值、预览文本和最终下载名一致，`consoleErrors: []`。

![输出文件名模板与预览](docs/ui-filename-template.png)

转换完成后的最终文件名与预览保持一致：

![转换完成与下载](docs/ui-filename-done.png)

### FLAC 32bit

`format=flac`、`bitDepth=32`，实际输出：

```json
{
  "format": "flac",
  "duration": 3,
  "sizeBytes": 46200,
  "audio": {
    "codec": "flac",
    "sampleRate": 44100,
    "channels": 2,
    "bitRate": null,
    "bitDepth": 32
  },
  "videoStreams": 0,
  "outputName": "source.flac",
  "bitDepthDefault": "auto",
  "decode": "ok"
}
```

32bit FLAC 需要 `-strict experimental`，实现中使用该参数；ffprobe 确认 `bits_per_raw_sample=32`，并且完整解码通过。

### 元数据与封面保留

转换和 stream copy 提取都使用 `-map_metadata 0`、`-map_metadata:s:a:0 0:s:a:0`，并通过 attached_pic 的精确 stream index 映射封面，不再使用会删掉封面的 `-vn`。

转换测试源 `tagged-cover.mp3`：

```json
{
  "sourceTags": {
    "comment": "Hello Comment",
    "title": "Track Title",
    "artist": "Track Artist",
    "album_artist": "Album Artist",
    "album": "Test Album",
    "encoder": "Lavc63.1.",
    "track": "3/12",
    "genre": "Test Genre",
    "date": "2026"
  },
  "sourceCoverSha256": "222d1e0964bd4852f1ed8d440a907f1479bc39e10f28cbcda6fb47d96c942801",
  "outputs": [
    {
      "format": "mp3",
      "audioCodec": "mp3",
      "tags": {
        "title": "Track Title",
        "artist": "Track Artist",
        "album_artist": "Album Artist",
        "album": "Test Album",
        "date": "2026",
        "track": "3/12",
        "genre": "Test Genre",
        "comment": "Hello Comment"
      },
      "coverStream": "png",
      "coverSha256": "222d1e0964bd4852f1ed8d440a907f1479bc39e10f28cbcda6fb47d96c942801"
    },
    {
      "format": "flac",
      "audioCodec": "flac",
      "tags": {
        "title": "Track Title",
        "artist": "Track Artist",
        "album_artist": "Album Artist",
        "album": "Test Album",
        "date": "2026",
        "track": "3/12",
        "genre": "Test Genre",
        "comment": "Hello Comment"
      },
      "coverStream": "png",
      "coverSha256": "222d1e0964bd4852f1ed8d440a907f1479bc39e10f28cbcda6fb47d96c942801"
    },
    {
      "format": "m4a",
      "audioCodec": "aac",
      "tags": {
        "title": "Track Title",
        "artist": "Track Artist",
        "album_artist": "Album Artist",
        "album": "Test Album",
        "date": "2026",
        "track": "3/12",
        "genre": "Test Genre",
        "comment": "Hello Comment"
      },
      "coverStream": "png",
      "coverSha256": "222d1e0964bd4852f1ed8d440a907f1479bc39e10f28cbcda6fb47d96c942801"
    },
    {
      "format": "alac",
      "audioCodec": "alac",
      "tags": {
        "title": "Track Title",
        "artist": "Track Artist",
        "album_artist": "Album Artist",
        "album": "Test Album",
        "date": "2026",
        "track": "3/12",
        "genre": "Test Genre",
        "comment": "Hello Comment"
      },
      "coverStream": "png",
      "coverSha256": "222d1e0964bd4852f1ed8d440a907f1479bc39e10f28cbcda6fb47d96c942801"
    }
  ]
}
```

stream copy 提取测试源 `tagged-cover.mp4`：

```json
{
  "codec": "aac",
  "sampleRate": 44100,
  "channels": 2,
  "tags": {
    "title": "Track Title",
    "artist": "Track Artist",
    "album_artist": "Album Artist",
    "album": "Test Album",
    "date": "2026",
    "track": "3/12",
    "genre": "Test Genre",
    "comment": "Hello Comment"
  },
  "coverSha256": "222d1e0964bd4852f1ed8d440a907f1479bc39e10f28cbcda6fb47d96c942801",
  "outputName": "Album Artist - Track Title.m4a"
}
```

- 四个目标（MP3 / FLAC / AAC-M4A / ALAC-M4A）的封面 PNG SHA-256 与源封面完全一致，说明封面字节未被重编码或替换；
- 提取路径的音频编码、采样率、声道均与源一致；
- 仅复制 attached_pic，不会把正片视频流带进音频输出；
- 容器不支持封面时无法违背容器格式保存封面：目前转换目标 MP3/M4A-AAC/M4A-ALAC/FLAC 保留封面，WAV 不支持嵌入封面；提取目标 MP3/M4A/MP4/FLAC 保留封面，ADTS/WAV/Ogg 等不支持。WAV 的标签能力也受 INFO chunk 限制。
- FFmpeg 可能改写 `encoder`、`handler_name` 等技术性字段，这不属于用户标签；title/artist/album_artist/album/date/track/genre/comment 等用户元数据已逐一验证保持不变。

### 统一位深度参数与动态 options

- 参数 key 统一为 `bitDepth`，label 统一为「位深度」，不再出现 `wavBitDepth` / `flacBitDepth` / `alacBitDepth` 等带 codec 名称的字段；
- 通过 `showIf: [{ key: 'format', equals: ['wav','flac','alac'] }]` 统一显隐；
- `GET /api/operations` 初次返回时按默认目标格式求值；
- 参数变化后前端调用 `POST /api/operations/resolve` 重新求值动态 options；若旧值不在新选项里，前端机械回退到该参数 default；
- 实测：
  - WAV 选项：`auto / 16 / 24 / 32f`；
  - FLAC 选项：`auto / 16 / 24 / 32`；
  - ALAC 选项：`auto / 16 / 24`；
  - 切到 MP3 时位深度字段隐藏；
  - 浏览器控制台 `consoleErrors: []`。

### 无损位深能力的硬限制（与新增要求 4 的差异）

题目要求 FLAC 和 ALAC 支持 8–32 bit 的所有位深。实际验证 FFmpeg 9.0.2 原生编码器后确认：

| 编码器 | 实际可写出的位深 | 说明 |
|---|---|---|
| FLAC | 16 / 24 / 32 | 32 需 `-strict experimental`；请求 8/20 时被 FFmpeg 归一化为 16/24 |
| ALAC | 16 / 24 | 请求 8/20/32 时被 FFmpeg 归一化为 16/24 |

实测命令对照（`-strict experimental` + `-bits_per_raw_sample`）：

```text
FLAC request=8  -> s16,16
FLAC request=20 -> s32,24
FLAC request=32 -> s32,32
ALAC request=8  -> s16p,16
ALAC request=20 -> s32p,24
ALAC request=32 -> s32p,24
```

因此本实现只暴露编码器真实支持的位深选项，不做“显示选择 8bit、实际写成 16bit”的静默伪装。要真正覆盖 8–32 bit 全部位深，需要额外内置 reference FLAC / refalac 等外部编码器，超出当前「内置 FFmpeg + ffprobe」范围。

进度测试命令与输出：

```text
jobId 01f5ece6-9131-4327-919b-facd1ef25a19
final done progressSamples [ 0, 21, 45, 65, 88, 100 ]
```

`out_time_ms`（实际单位为微秒）经 `/ 1e6 / durationSec` 换算后与真实进度一致。

---

## 图片分类附加验收（14 条）

执行命令：

```powershell
node scripts/image-acceptance.mjs
```

脚本在 `127.0.0.1:8790` 启动独立测试服务，自行完成重启、二进制改名/恢复、
临时 `image.rotate.ts` 构建与清理；原始输出见
[docs/image-acceptance-run.txt](docs/image-acceptance-run.txt)。

### 结果汇总

| # | 验收项 | 结果 |
|---|---|---|
| 1 | PNG → JPEG，quality 90 | ✅ 可解码；`codec=mjpeg`；447408B → 111118B（24.8%） |
| 2 | JPEG → WebP，quality 85 | ✅ 可解码；`codec=webp`，`format=webp_pipe`，53142B |
| 3 | PNG（含 Alpha）→ PNG，keepAlpha=true | ✅ `pix_fmt=rgba`，透明通道保留 |
| 4 | PNG → BMP | ✅ 可解码；`codec=bmp`，`format=bmp_pipe` |
| 5 | waifu2x 2×（512×512） | ✅ 输出 1024×1024 PNG；`indeterminate=true` |
| 6 | waifu2x scale=1 + noise=2 | ✅ 输出仍为 512×512 |
| 7 | waifu2x 输出 WebP | ✅ `codec=webp`，`.webp`；158042B < 同内容 PNG 268064B |
| 8 | 二进制缺失降级 | ✅ `image.upscale.unavailable=true`；音频与 `image.convert` 正常；恢复后可用 |
| 9 | 新增 `image.rotate.ts` 前端 0 改动 | ✅ 图片分组自动出现；1024×768 → 768×1024；前端哈希不变 |
| 10 | 非法参数 / argv 无 shell | ✅ `1920xabc`、`1920x;echo PWNED`、`scale=3`、空自定义尺寸、非法宽度、超过 32× 均 400；runner 使用 argv spawn |
| 11 | 自定义尺寸只填宽度 | ✅ 512×512 源请求 700 宽 → 输出 700×700，等比缩放 |
| 12 | 自定义尺寸宽高都填 | ✅ 700×400 → 输出精确 700×400，不等比拉伸 |
| 13 | JPEG 质量默认 99 | ✅ schema 默认 99；`mjpeg`；quality 99 → 85029B，quality 10 → 27394B |
| 14 | 自定义尺寸小于源图 | ✅ 1024×768 源请求 400×300；`-s 1`、后处理 `scale=400:300`；输出精确 400×300 PNG |

**图片验收结果：`14/14 checks passed`。**

### 实际输出摘录

```text
测试服务 http://127.0.0.1:8790 → ok；操作：audio.convert, audio.extract, audio.unlock, image.convert, image.upscale

[1/14] PNG → JPEG（quality 90，有损体积下降）
  PASS
  {"sourceBytes":447408,"outputBytes":111118,"ratio":0.248,"codec":"mjpeg","size":"1024x768","outputName":"image-photo.jpg"}

[2/14] JPEG → WebP（quality 85）
  PASS
  {"codec":"webp","format":"webp_pipe","size":"1024x768","bytes":53142}

[3/14] PNG（含 Alpha）→ PNG 且保留透明通道
  PASS
  {"pixFmt":"rgba","size":"320x240","bytes":916}

[4/14] PNG → BMP
  PASS
  {"codec":"bmp","format":"bmp_pipe","bytes":2359350,"outputName":"image-photo.bmp"}

[5/14] waifu2x 2× 放大：512×512 → 1024×1024
  PASS
  {"input":"512x512","output":"1024x1024","bytes":268064,"indeterminate":true,"runningMessage":"AI 推理中，可能需要数十秒…"}

[6/14] waifu2x scale=1 + noise=2：只降噪、尺寸不变
  PASS
  {"scale":1,"noise":2,"size":"512x512","bytes":80820}

[7/14] waifu2x 输出 WebP：扩展名/编码均为 webp，且体积更小
  PASS
  {"codec":"webp","format":"webp_pipe","webpBytes":158042,"pngBytes":268064,"outputName":"image-upscale.webp"}

[11/14] waifu2x 自定义尺寸：只填宽度时等比缩放
  PASS
  {"requested":"700x(auto)","output":"700x700","bytes":121465}

[12/14] waifu2x 自定义尺寸：宽高都填时不等比缩放
  PASS
  {"requested":"700x400","output":"700x400","bytes":67147}

[13/14] waifu2x 输出 JPEG：质量默认 99，质量影响文件体积
  PASS
  {"defaultQuality":99,"codec":"mjpeg","quality99Bytes":85029,"quality10Bytes":27394,"outputName":"image-upscale.jpg"}

[14/14] waifu2x 自定义尺寸小于源图：1× + 缩放到目标尺寸
  PASS
  {"source":"1024x768","requested":"400x300","aiScale":"1","output":"400x300","bytes":99417}

[10/14] 非法参数 400 + argv 数组/无 shell 审计
  PASS
  {"resizeError":"缩放尺寸格式错误，示例：1920x1080 或 1920x",
   "shellLikeError":"缩放尺寸格式错误，示例：1920x1080 或 1920x",
   "scaleError":"参数「放大倍数」的值“3”不受支持，可选值：1×（仅降噪）、2×、4×、8×、16×、32×、自定义尺寸…",
   "emptyCustomError":"自定义尺寸至少填写宽度或高度",
   "badWidthError":"宽度必须是正整数",
   "tooLargeError":"目标尺寸超过 waifu2x 的 32× 上限（源图 512×512，最大 16384×16384）",
   "spawn":"spawn(binary, args, { shell: false default })"}

[9/14] 扩展性回归：临时 image.rotate 自动出现，前端 0 改动
  PASS
  {"operation":"image.rotate","category":"image","output":"768x1024",
   "clientHashes":{"App.tsx":"6ce2dca...","api.ts":"156c44f...","types.ts":"367b0ca..."},
   "frontendChanges":0}

[8/14] 二进制缺失降级：image.upscale unavailable，不影响音频/图片转换
  PASS
  {"waifu2xAvailable":false,
   "reason":"未检测到 waifu2x-ncnn-vulkan。请将发行版放到 server/bin/（含 models-* 目录），或加入系统 PATH。",
   "imageConvertAvailable":true,
   "audioOperations":["audio.convert","audio.extract"],
   "restored":true}
```

### #8 与 #9 的操作细节

- **#8 降级**：停止 8790 服务 → 把 `waifu2x-ncnn-vulkan.exe` 改名为 `.disabled` → 重启 →
  新上传图片，确认 `image.upscale` 仍返回但 `unavailable: true`、`unavailableReason` 可读；
  同时上传 `video-aac.mp4`，确认 `audio.convert` / `audio.extract` 仍可用 →
  恢复文件名并重启，`health.waifu2x.available=true`。
- **模型目录缺失**：额外把 `models-upconv_7_anime_style_art_rgb` 改名为 `.disabled` 后启动独立服务，
  `image.upscale` 仍可用、默认仍是 `models-cunet`，Anime 选项变为
  `{"disabled":true,"hint":"模型未安装"}`；恢复目录后重启即恢复。此检查不改变最终仓库状态。
- **#9 扩展**：把 [scripts/fixtures/image.rotate.ts](scripts/fixtures/image.rotate.ts)
  复制为 `server/src/operations/image.rotate.ts`，用 TypeScript 编译并重启；
  `GET /api/operations` 自动出现 `image.rotate`（category=`image`），实际旋转输出 768×1024；
  测试结束删除临时源文件与编译产物；前端 `App.tsx`、`api.ts`、`types.ts` 的 SHA-256 前后完全一致。
- **UI 验证**：用 Edge headless + CDP 实际打开页面、上传 `image-alpha.png`，断言
  `PNG · 320×240 · 含透明通道`、`图片` 分组、`图片格式转换`、`waifu2x 超分放大`、
  `含 Alpha` 均出现，且不出现「该文件不包含音频流」；随后上传 512×512 图，
  点击 waifu2x 卡片并提交，实际观察到「AI 推理中，可能需要数十秒…」、
  「不确定（外部 AI 进程）」动画进度条，完成后出现 `image-upscale.png` 下载卡片；
  浏览器 `Runtime.exceptionThrown` 为空。另在缺失二进制的独立服务上验证：
  `waifu2x` 卡片显示「不可用」和安装原因，点击后顶部错误区出现
  `操作「waifu2x 超分放大」当前不可用：未检测到 waifu2x-ncnn-vulkan`，
  同时 `image.convert` 仍可正常选择。
- **自定义尺寸 / JPEG 质量 UI**：把放大倍数切到「自定义尺寸…」后，宽度/高度输入框出现；
  输出格式切到 JPEG 后，`JPEG 质量` 输入框出现且默认值为 `99`。通过 UI 只填宽度 `700`、
  选择 JPEG 提交，实际下载 `ui-custom-700.jpg`，ffprobe 为 `mjpeg`、`700×700`，
  浏览器无异常。截图见
  [ui-image-source.png](docs/ui-image-source.png)、
  [ui-waifu2x-running.png](docs/ui-waifu2x-running.png)、
  [ui-waifu2x-custom.png](docs/ui-waifu2x-custom.png)、
  [ui-image-unavailable.png](docs/ui-image-unavailable.png)。
- **两阶段中间文件清理**：另运行一次自定义 PNG 任务，对比 `server/tmp` 前后文件集合，
  只新增最终输出 `.png` 一个文件；中间无损 PNG 已被 JobManager 删除，源 fileId 随后返回 404。
- **只填高度的对称验证**：额外以 `customHeight=600`、宽度留空提交，输出为 600×600，
  确认宽度/高度任一单边输入都会等比缩放。

---

## 多 Tab / 多文件附加验收（10 条）

执行命令：

```powershell
node scripts/tabs-acceptance.mjs
```

脚本假设主服务运行在 `http://127.0.0.1:6767`，使用 Edge headless + CDP
实际操作页面，原始输出见 [docs/tabs-acceptance-run.txt](docs/tabs-acceptance-run.txt)。

本版 UI 约束：页面为白色背景；品牌色为 `cyan-300` / `cyan-600` / `teal-900`；描边使用
`cyan-500`（主）、`cyan-100`（弱分隔）、`cyan-200`（中分隔），头像圈为
3px `#ffffff`；卡片阴影为 `0 2px 8px rgba(13,148,136,.08)`，头像阴影为
`0 4px 16px rgba(13,148,136,.18)`。Tab 为等宽文字，上下 padding 各 1em，选中态为
文字下方 teal-900 横线；运行中/已完成仅显示蓝/绿圆点，不显示字符。按钮 hover 背景变浅。

### 结果汇总

| # | 验收项 | 结果 |
|---|---|---|
| 1 | 混合类型分 Tab + 非法类型拦截 | ✅ 音频 1 / 视频 1 / 图片 2；`not-media.txt` 报“不支持的文件类型：.txt”，合法文件正常进入 |
| 2 | 音频/图片独立并发与徽标 | ✅ 音频 `done` 时图片仍 `working`，视频 `idle` 无标记 |
| 3 | 图片 Tab 总进度、自动下载与完成行 | ✅ 总进度 100%，`image-photo.png`/`image-upscale.png`/`source.wav` 自动落盘；尺寸正确；完成行显示输出大小、整行灰显、无下载按钮 |
| 4 | 音频 Tab 总进度、输出信息与自动下载 | ✅ 总进度 100%，完成行由 `source.mp3` 更新为 `source.wav`，输出 `pcm_s16le` 并自动下载 |
| 5 | 视频 Tab 音轨提取与自动下载 | ✅ `audio.extract` 独立完成，`video-aac.m4a` 自动下载，编码 `aac` |
| 6 | 同一 Tab 内逐文件类型拦截 | ✅ PNG 正常转换并自动下载，BMP 标记“已拦截 / 当前操作不支持 BMP 文件”，不产生下载 |
| 7 | 多文件拖放 | ✅ 一次 drop 两个 PNG，均进入图片 Tab |
| 8 | 浏览器异常 | ✅ `Runtime.exceptionThrown` 为空 |
| 9 | 双栏布局 / 关于 / 文案清理 | ✅ 左栏 tabs+上传+文件、右栏进度+参数；无清空全部；Hero/footer 文本不存在；关于按钮存在 |
| 10 | 三色配色、描边、阴影与极简 Tab | ✅ 白色页面；cyan-500 卡片/标签描边；cyan-100/200 分隔；白色 3px 头像圈；青调 soft/avatar 阴影；teal-900 下划线；蓝/绿圆点；hover 浅色化 |

**多 Tab 验收结果：`10/10 checks passed`。**

自动下载测试使用 CDP `Page.setDownloadBehavior` 指定下载目录，按实际落盘文件做 ffprobe；同时断言页面中 `a[href*="/download"]` 数量为 0，完成行带 `grayscale/opacity-60`，队列不再包含“文件队列”标题、文件总量或“输出：”行。

### 实际输出摘录

```text
PASS 左右分栏、左栏结构、关于按钮与文本清理:
  {"hasLeft":true,"hasRight":true,"columns":true,"hasTabs":true,"hasUpload":true,
   "progress":"0","progressBeforeParams":true,"about":"关于","clearAll":false,
   "hero":false,"footer":false}
PASS 三色配色、描边、阴影与极简 Tab:
  {"equalWidth":true,"background":"rgba(0, 0, 0, 0)","paddingTop":14,"paddingBottom":14,
   "font":14,"underlineColor":"rgb(19, 78, 74)","underlineWidth":40.1,"tabWidth":124,
   "idleDots":0,"body":"rgb(255, 255, 255)",
   "cardBorderColor":"rgb(6, 182, 212)","cardBorderWidth":"1px",
   "cardShadow":"rgba(13, 148, 136, 0.08) 0px 2px 8px 0px",
   "tabBarBorderColor":"rgb(165, 243, 252)",
   "avatarBorderColor":"rgb(255, 255, 255)","avatarBorderWidth":"3px",
   "avatarShadow":"rgba(13, 148, 136, 0.18) 0px 4px 16px 0px"}
PASS 混合类型按音频/视频/图片分 Tab，非法 .txt 被拦截: {"counts":{"audio":1,"video":1,"image":2}}
PASS 音频/图片批次独立并发，Tab 状态圆点正确: {"audio":"done","image":"working","video":"idle"}
PASS 图片 Tab 总进度 100%，完成后自动下载且尺寸正确:
  {"dimensions":["1024x1024","2048x1536"],"downloads":["image-photo.png","image-upscale.png","source.wav"]}
PASS 音频 Tab 总进度 100%，输出信息与自动下载正确: {"codec":"pcm_s16le"}
PASS 视频 Tab 独立完成音轨提取并自动下载: {"codec":"aac"}
PASS 同一 Tab 内 PNG 正常转换并自动下载、BMP 类型错误被拦截:
  {"blocked":true,"downloads":["image-photo.png"]}
PASS 拖放多个文件进入同一 Tab: {"files":["drop-a.png","drop-b.png"]}
PASS 浏览器无 JS 异常

10/10 checks passed
```

### 补充 API 检查

```text
source.mp3     → mediaType=audio
video-aac.mp4  → mediaType=video
image-photo.png→ mediaType=image

DELETE /api/files/:fileId（空闲）→ 204
DELETE 同一 fileId 再次调用     → 204
DELETE 活跃 job 的 fileId        → 409 {"error":"该文件仍有排队或运行中的作业，暂时不能删除"}

音频图片并发：
audioDoneWhileImageRunning=true
```

截图：

- [混合文件分 Tab](docs/ui-tabs-queue.png)
- [音频完成后图片仍在工作](docs/ui-tabs-parallel.png)
- [图片 Tab 总进度完成](docs/ui-tabs-done.png)
- [PNG 正常、BMP 被拦截](docs/ui-tabs-blocked.png)
- [多文件拖放](docs/ui-tabs-dnd.png)

---

## 加密音频 / APE / Copy-Convert 附加验收

执行命令：

```powershell
node scripts/unlock-acceptance.mjs
node scripts/unlock-ui-acceptance.mjs
```

前置：主服务运行在 `http://127.0.0.1:6767`；`.test-artifacts` 中已有
`unlock-*` 合成样本与 `sample.ape`。原始输出见
[docs/unlock-acceptance-run.txt](docs/unlock-acceptance-run.txt) 和
[docs/unlock-ui-acceptance-run.txt](docs/unlock-ui-acceptance-run.txt)。

### API 验收（8 条）

| # | 验收项 | 结果 |
|---|---|---|
| 1 | NCM 解密 | ✅ 默认 `audio.unlock` / `mode=copy`；输出 MP3 音频流 MD5 与明文一致；标签和 PNG 封面保留 |
| 2 | QMC v1 / v2 | ✅ `.qmc0` → MP3、`.mflac`（QMC v2 QTag）→ FLAC；音频流 MD5 均与明文一致 |
| 3 | KGM / KWM / 双后缀 | ✅ `.kgm`、`.kwm` 解密成功；`.kgm.flac` 输出基名为 `unlock-tone.mp3` |
| 4 | 解密后转换 | ✅ NCM → FLAC，`audio.unlock` 的 convert 模式可用 |
| 5 | 有损警告 | ✅ MP3/AAC 目标为“有损 → 有损”；WAV/FLAC/ALAC 为“有损 → 无损”；WAV/APE 源无警告 |
| 6 | 视频音轨 copy/convert | ✅ AAC copy 到 m4a；convert 到 MP3；`wmav2` 自动禁用 copy、默认 convert |
| 7 | APE 解码 | ✅ APE → FLAC，时长 60.48s，解码 PCM 哈希与直接 APE 解码一致 |
| 8 | 普通文件隔离 | ✅ 普通 MP3 不出现 `audio.unlock`；health 报告 MusicKey bundled |

### UI 验收（6 条）

| # | 验收项 | 结果 |
|---|---|---|
| 1 | NCM 默认 Stream Copy | ✅ 上传后默认 `mode=copy` |
| 2 | 解密转换有损互转警告 | ✅ 目标 MP3 时选框下方显示“有损 → 有损” |
| 3 | 解密转换有损转无损警告 | ✅ 目标 WAV 时显示“有损 → 无损” |
| 4 | APE 上传 | ✅ 可转换，且不显示有损警告 |
| 5 | 视频音轨提取模式 | ✅ 支持 copy/convert，convert + MP3 显示警告 |
| 6 | 浏览器异常 | ✅ `Runtime.exceptionThrown` 为空 |

**加密/APE API 验收：`8/8 checks passed`。UI 验收：`6/6 UI checks passed`。**

### 实际输出摘录

```text
[1] NCM 解密：默认 Stream Copy、标签/封面与 MD5
  PASS {"codec":"mp3","cover":"png","outputName":"unlock-tone.mp3"}
[2] QMC v1 / v2 解密与 Stream Copy
  PASS {"qmc1":"mp3","qmc2":"flac"}
[3] KGM / KWM / .kgm.flac 双后缀与输出基名
  PASS {"preview":"unlock-tone.mp3","outputName":"unlock-tone.mp3"}
[4] 解密后一键转换格式
  PASS {"codec":"flac"}
[5] 有损转换警告（音频转换 / 解密转换 / 音轨提取）
  PASS {"mp3":{"mp3":"警告：有损 → 有损，会再次压缩，音质会进一步下降。", ...}}
[6] 视频音轨提取的 Copy / Convert 模式
  PASS {"copy":"aac","convert":"mp3","noCopyFallback":"aac"}
[7] APE 解码到 FLAC / PCM 一致性
  PASS {"codec":"flac","duration":60.48,"pcm":"match"}
[8] MusicKey health 与普通文件隔离
  PASS {"musicKey":"bundled","normalIsolated":true}

8/8 checks passed
```

UI：

```text
PASS NCM 上传后默认 Stream Copy 模式: {"mode":"copy"}
PASS 解密转换模式显示有损警告: {"format":"mp3"}
PASS 解密转换模式显示有损转无损警告: {"format":"wav"}
PASS APE 上传后可转换且不显示有损警告
PASS 视频音轨提取支持 copy/convert 且显示警告
PASS 浏览器无 JS 异常

6/6 UI checks passed
```

截图：

- [解密音频的 Stream Copy / 转换格式](docs/ui-decrypt-modes.png)
- [有损 → 有损警告](docs/ui-lossy-warning.png)
- [APE 输入与转换](docs/ui-ape.png)
- [多 Tab 完成态](docs/ui-tabs-done.png)

### 依赖与样本说明

- NCM/QMC/KGM/KWM 解密由 [MusicKey CLI 1.0.0](https://github.com/Xiaowu-0916/music-key)（MIT）完成，
  内置 `server/bin/win32-x64/MusicKey-CLI.exe`，SHA-256 与许可证见
  [MusicKey-VERSION.txt](server/bin/MusicKey-VERSION.txt) / [MusicKey-LICENSE.txt](server/bin/MusicKey-LICENSE.txt)。
- 加密样本由 `scripts/make-unlock-fixtures.py` 使用 MusicKey 的 MIT `tests/builders.py`
  从合成 1 秒音频生成，不含版权内容。
- APE 样本来自 [samples.ffmpeg.org](https://samples.ffmpeg.org/A-codecs/lossless/luckynight.ape)，
  仅用于测试 `ffprobe`/FFmpeg 原生 `ape` 解码器。
- `opencodecs` 是 DirectShow 编解码包，未作为 Node 后端运行时依赖；APE 由内置 FFmpeg 9.0.2 原生解码。

**加密/APE 与 copy-convert 验收结论：通过。**

---

## 结论汇总

| # | 验收项 | 结果 |
|---|---|---|
| 1 | mp3 → wav 24bit/48kHz | ✅ 通过 |
| 2 | wav → mp3 VBR q2 | ✅ 通过（ffprobe `bit_rate` 为平均值，用帧大小验证 VBR） |
| 3 | m4a → mp3 CBR 320k | ✅ 通过 |
| 4 | mp3 → m4a AAC 192k | ✅ 通过 |
| 5 | mp4(AAC) → m4a 原样提取 | ✅ 通过 |
| 6 | mkv(MP3) → mp3 原样提取 | ✅ 通过 |
| 7 | AC3 兼容性拦截 | ⚠️ 规格冲突；copy 拦截/convert 模式用 `wmav2` 完整验证 |
| 8 | 新增操作前端零改动 | ✅ 通过 |
| 9 | 非法参数 / shell 注入 | ✅ 通过 |
| 新增 | ALAC (M4A) 无损转换 | ✅ 通过；编码 `alac`、扩展名 `.m4a`、默认位深 auto、24bit 源 auto 保持 24bit |
| 新增 | FLAC 16/24/32bit | ✅ 通过；32bit 实测 `bits_per_raw_sample=32` |
| 新增 | 输出文件名模板与预览 | ✅ 通过；默认真实文本、服务端预览、任务 outputName 一致 |
| 新增 | 统一「位深度」参数与动态选项 | ✅ 通过；key=bitDepth、label=位深度，WAV/FLAC/ALAC 选项动态切换 |
| 新增 | 启动入口统一为 `easyFFmpeg.lnk` / `scripts/launch.mjs` | ✅ 已清理旧 .cmd |
| 新增 | 关闭启动窗口停止整个服务 | ✅ 通过；结束后 6767 无监听进程 |
| 新增 | 转换/提取保留元数据与封面 | ✅ 通过；MP3/FLAC/M4A(AAC/ALAC) 与 stream copy 提取均校验标签和封面 SHA-256 |
| 新增 | 未签名 .cmd 拦截的绕行入口 | ⚠️ 已提供指向签名 node.exe 的 `easyFFmpeg.lnk` 并核对目标；等价命令实测通过，鼠标双击需桌面确认 |
| 新增 | FLAC/ALAC 覆盖 8–32 bit 所有位深 | ⚠️ 受 FFmpeg 编码器硬限制，无法完整实现；已写明并只暴露真实支持选项 |
| 图片 1 | PNG → JPEG quality 90 | ✅ `mjpeg`，体积降至 24.8% |
| 图片 2 | JPEG → WebP quality 85 | ✅ `webp` / `webp_pipe` |
| 图片 3 | PNG Alpha → PNG | ✅ `pix_fmt=rgba` |
| 图片 4 | PNG → BMP | ✅ `bmp` / `bmp_pipe` |
| 图片 5 | waifu2x 2× | ✅ 512×512 → 1024×1024 |
| 图片 6 | waifu2x 1× + noise 2 | ✅ 尺寸不变 |
| 图片 7 | waifu2x → WebP | ✅ 编码/扩展名正确，体积小于 PNG |
| 图片 8 | waifu2x 缺失降级 | ✅ unavailable，不影响音频/图片转换；恢复后可用 |
| 图片 9 | `image.rotate.ts` 扩展 | ✅ 自动出现且可用；前端哈希不变 |
| 图片 10 | 图片非法参数 / argv 审计 | ✅ 全部 400；spawn argv、无 shell |
| 图片 11 | waifu2x 自定义尺寸：只填宽度 | ✅ 700 宽 → 700×700，等比 |
| 图片 12 | waifu2x 自定义尺寸：宽高都填 | ✅ 700×400，不等比 |
| 图片 13 | waifu2x JPEG 质量默认 99 | ✅ `mjpeg`；q99 85029B > q10 27394B |
| 图片 14 | waifu2x 小尺寸自定义 | ✅ 1024×768 → 400×300，`-s 1` + `scale=400:300` |
| Tab 1 | 混合类型自动分 Tab + 非法类型拦截 | ✅ 音频/视频/图片分别 1/1/2，`.txt` 单独报错 |
| Tab 2 | 音频/图片独立并发 | ✅ 音频完成时图片仍工作中，视频 idle 无徽标 |
| Tab 3 | 图片 Tab 总进度/自动下载/完成行 | ✅ 100%，自动落盘 2 张图片；完成行输出信息+灰显、无下载按钮 |
| Tab 4 | 音频 Tab 总进度/自动下载 | ✅ 100%，`source.wav` 自动下载，`pcm_s16le` |
| Tab 5 | 视频 Tab 音轨提取/自动下载 | ✅ 独立完成，`video-aac.m4a` 自动下载，`aac` |
| Tab 6 | 同 Tab 内逐文件类型拦截 | ✅ PNG 成功并自动下载、BMP blocked 报错 |
| Tab 7 | 多文件拖放 | ✅ 两个文件一次 drop 进入图片 Tab |
| Tab 8 | 浏览器无异常 | ✅ `Runtime.exceptionThrown` 为空 |
| Tab 9 | 双栏布局 / 关于 / 文案清理 | ✅ 左栏 tabs+上传+文件，右栏进度+参数；无清空全部 |
| Tab 10 | 三色配色 / 描边 / 阴影 / 极简 Tab | ✅ cyan-500 主描边、cyan-100/200 分隔、白 3px 头像圈、青调阴影、teal-900 下划线、蓝/绿圆点、hover 浅色化 |
| 解密 1 | NCM 解密/封面/流复制 | ✅ MP3 MD5 与明文一致，封面保留 |
| 解密 2 | QMC v1/v2 | ✅ `.qmc0` → MP3、`.mflac` → FLAC |
| 解密 3 | KGM/KWM/双后缀 | ✅ 解密成功；`.kgm.flac` 输出基名正确 |
| 解密 4 | 解密后转换 | ✅ NCM → FLAC |
| 解密 5 | 有损警告 | ✅ 两种警告均出现；WAV/APE 无警告 |
| 解密 6 | 音轨 copy/convert | ✅ AAC copy、MP3 convert、无兼容编码自动转换 |
| 解密 7 | APE 解码 | ✅ APE → FLAC，PCM 哈希一致 |
| 解密 8 | MusicKey 隔离 | ✅ 普通文件不出现解密操作 |
| 解密 UI | 6 条 | ✅ 6/6 |

除第 7 条的字面条件与兼容表矛盾、FFmpeg 原生编码器无法真实写出 8/20bit（ALAC 还有 32bit），以及无交互桌面无法自动验证快捷方式鼠标双击外，其余验收项均实际运行通过。图片分类 14 条、多 Tab 10 条、加密/APE 8 条、加密/APE UI 6 条验收全部通过；音频回归仍为 15/15。


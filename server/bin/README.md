# 内置二进制

本项目在 Windows x64 上**无需安装 FFmpeg 或 waifu2x**。后端启动时会自动优先使用：

```text
server/bin/win32-x64/ffmpeg.exe
server/bin/win32-x64/ffprobe.exe
server/bin/win32-x64/waifu2x-ncnn-vulkan.exe
server/bin/win32-x64/MusicKey-CLI.exe
```

## 版本与来源

- 版本：FFmpeg / ffprobe `9.0.2-essentials_build`
- 来源：https://www.gyan.dev/ffmpeg/builds/ （essentials build）
- 构建信息：见 [FFMPEG-BUILD-INFO.txt](FFMPEG-BUILD-INFO.txt)
- 许可证：GNU General Public License v3，全文见 [FFMPEG-LICENSE.txt](FFMPEG-LICENSE.txt)
- 校验和：见 [win32-x64/SHA256SUMS.txt](win32-x64/SHA256SUMS.txt)

该构建启用了本项目使用的 `libmp3lame`、原生 AAC、`pcm_s16le`、`pcm_s24le`、`pcm_f32le`、AC-3、WMA 等编码器。

## MusicKey CLI（NCM / QMC / KGM / KWM 解密）

Windows x64 版本内置：

```text
server/bin/win32-x64/MusicKey-CLI.exe
```

- 版本：MusicKey `1.0.0`
- 来源：https://github.com/Xiaowu-0916/music-key
- 发行版：https://github.com/Xiaowu-0916/music-key/releases/tag/v1.0.0
- 许可证：MIT，全文见 [MusicKey-LICENSE.txt](MusicKey-LICENSE.txt)
- 版本/来源/校验和：见 [MusicKey-VERSION.txt](MusicKey-VERSION.txt)
- 支持格式：网易云 NCM；QQ 音乐 QMC v1/v2；酷狗 KGM / KGMA / VPR（含 `.kgm.flac` 双后缀）；
  酷我 KWM
- 该二进制是**可选依赖**：删除或改名后，加密文件上传会返回明确错误，
  普通音视频、图片和 APE 解码不受影响。
- PyInstaller 单文件版需要一个可写的临时目录；后端 spawn 时会把
  `TMP` / `TEMP` 指向 `server/tmp`，不依赖用户系统临时目录权限。

解析顺序：

1. `MUSICKEY_PATH` / `MUSICKEY_BIN`；
2. `server/bin/<platform>-<arch>/MusicKey-CLI(.exe)`（本项目内置位置）；
3. `server/bin/MusicKey-CLI(.exe)`；
4. 项目根目录的 `bin/`；
5. 系统 `PATH`。

部分 QMC v2 文件需要 EKey；可通过 `MUSICKEY_EKEY` 或
`MUSICKEY_EKEY_DB` 传给 MusicKey。

## 其它平台

二进制按 `<platform>-<arch>` 目录解析，例如：

```text
server/bin/linux-x64/ffmpeg
server/bin/linux-x64/ffprobe
server/bin/darwin-arm64/ffmpeg
server/bin/darwin-arm64/ffprobe
```

若对应平台没有内置文件，后端会回退到系统 `PATH`。也可以显式覆盖：

```bash
FFMPEG_PATH=/path/to/ffmpeg
FFPROBE_PATH=/path/to/ffprobe
```

`FFMPEG_BIN` / `FFPROBE_BIN` 也作为兼容别名被接受。环境变量优先级最高。

## waifu2x-ncnn-vulkan（图片超分）

Windows x64 版本同时内置：

```text
server/bin/win32-x64/waifu2x-ncnn-vulkan.exe
server/bin/win32-x64/vcomp140.dll
server/bin/win32-x64/models-cunet/
server/bin/win32-x64/models-upconv_7_anime_style_art_rgb/
```

- 版本：waifu2x-ncnn-vulkan `20250915`
- 来源：https://github.com/nihui/waifu2x-ncnn-vulkan/releases
- 许可证：MIT，全文见 [WAIFU2X-LICENSE.txt](WAIFU2X-LICENSE.txt)
- 上游使用说明：见 [WAIFU2X-README.md](WAIFU2X-README.md)
- 校验和：见 [win32-x64/SHA256SUMS.txt](win32-x64/SHA256SUMS.txt)
- 运行要求：可用的 Vulkan GPU 驱动（Intel / AMD / NVIDIA）。驱动过旧时可能崩溃；
  可在界面勾选 CPU 回退（`-g -1`），但会非常慢。
- 模型：CUnet 与 UpConv-7 Anime 两个目录随发行版提供；缺目录时对应选项置灰。
- 该二进制是**可选依赖**：删除或改名只会让 `image.upscale` 显示为 unavailable，
  不会导致服务启动失败，也不影响音频与 `image.convert`。

二进制解析顺序：

1. `WAIFU2X_PATH` / `WAIFU2X_BIN`；
2. `server/bin/<platform>-<arch>/waifu2x-ncnn-vulkan(.exe)`（本项目内置位置）；
3. `server/bin/waifu2x-ncnn-vulkan(.exe)`；
4. 项目根目录的 `bin/waifu2x-ncnn-vulkan(.exe)` 或 `bin/<platform>-<arch>/`；
5. 系统 `PATH`。

`WAIFU2X_MODEL_DIR` 可额外指定 model 目录的父目录（也可直接指向某个 `models-*` 目录）。

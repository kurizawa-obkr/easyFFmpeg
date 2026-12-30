# easyFFmpeg 项目级提示词

本文件是 DeepSeek Harness 工作区级 `AGENTS.md`，作为项目底层提示词自动加载。内容按工程协作、界面、上传队列、文件名、媒体工具、版本发布分类；`README.md` 面向最终用户。文末保留原 README 技术档案，原文档中与这些分类规范冲突的 UI/流程描述以本文件为准。

## 工程与协作约定

- 项目根目录：`C:\Users\Min_Zi_LRC\Desktop\Projects\easyFFmpeg`；要求 Node.js 20+。
- 修改 `client/src` 或 `server/src` 后必须重新构建：前端用 `npm --workspace client run build`，服务端用 `npm run build`，整体用 `npm run build`。
- 未经用户明确要求，不启动测试服务器、不运行占用端口的验收脚本；构建通过后由用户刷新页面验证。
- 执行方式优先最省 token；保持顶栏高度、Logo 和三个分项位置稳定，避免布局跳变。
- `README.md` 只写用户会用到的部分，别的不要写；开发者内容（API、数据结构、验收脚本、内部设计、维护约定）留在本文件。
- `server/tmp` 临时文件由服务端自动维护：启动清空上次进程遗留、输出 TTL 30 分钟、孤儿扫描 60 分钟（每 10 分钟）、未处理上传 TTL 2 小时；手工清空用 `npm run clean:tmp`；隔离临时目录用环境变量 `EASYFFMPEG_TMP_DIR`（`scripts/image-acceptance.mjs` 使用 `.test-artifacts/tmp`）；禁止把 `server/tmp` 纳入提交或分发。
- 项目是本地离线工具，不引入遥测；GitHub 外链只用于作者、项目许可证和开源署名。

## 界面与顶栏规范

- 顶栏是纯白 Banner，始终三列：左 Logo + `easyFFmpeg` 标题，中间 `音频 / 视频 / 图片`，右侧灰色版本号 + “关于”药丸。顶栏列结构不随横竖屏切换；左右内边距和 Tab 间距使用连续流体值。
- 主内容区 848px 以下单列、848px 及以上左右双栏；左侧队列，右侧总进度 + 操作/参数。
- 浏览器标签页和 Windows 快捷方式图标均使用 Logo：`client/public/favicon.ico`（`index.html` 以 `/favicon.ico` 引用）、`client/public/favicon.svg` 源文件、根目录 `easyFFmpeg.ico`。图标为白底、青色圆形边框、深青色 `ff`。
- 标题：`LXGW Bright Medium Italic`；Logo：`LXGW Bright` 粗斜体。除标题/Logo 外 UI 使用 `Sarasa UI SC`，文件参数摘要及输出文件名模板/预览使用 `Sarasa Fixed SC`；除标题/Logo 外为标准字重 400。
- 除输入框、文本域、下拉框、可编辑区域外，页面文字不可选择。文本框选中文字使用深青色背景 `teal-900`、白色文字。
- 版本号位于“关于”左侧，灰色，内容 `v0.1.0 Alpha`，比默认位置左移 5px；极窄视口（<360px）隐藏版本号避免挤压。
- “关于”药丸文字和边框使用 `var(--cyan-600)`（与“总进度”角标一致）；悬浮命中区域只包裹版本号和按钮，不覆盖顶栏右侧空白。
- 三个分项按钮悬浮时变浅灰；选中项保持高亮色。Tab 文件数包含待处理文件。
- 关于面板：支持鼠标悬浮、键盘聚焦和点击打开；面板为圆角矩形，定位在按钮下方，窄屏不溢出，内容在卡片内部滚动，滚动条不贴卡片边缘。面板支持外部点击与 Escape 关闭，访问链接可点击。
- 关于面板内容：版权 `© 2026 Obanazawa Kuri`（链接作者 GitHub）；许可证显示 `MIT License`（链接 MIT 许可证页），作者署名下方不再显示 `github.com/kurizawa-obkr`。所有开源项目名称直接链接到其 GitHub 页面；开源列表按“媒体处理 / 字体 / 前端 / 后端 / 运行时”分类，分类内按名称首字母不区分大小写排序。已删除底部的完整许可证说明段及其分隔线。
- 关于面板字体列表包含 LXGW Bright、Sarasa Fixed SC、Sarasa UI SC；许可证分别 SIL OFL 1.1。
- 操作卡片：未选中圆形边框与选中勾边框统一 `var(--cyan-500)`；选中勾为白底 + 青色圆边 + 青色 ✓；右上角“可用操作数”改为白底、青色边框的圆形徽标。操作卡片悬浮背景为白色；“移除”按钮悬浮与主按钮一致（`cyan-500/80` 背景、白色文字）。
- 参数控件：下拉框隐藏原生箭头，使用与数值微调框相同的灰色上下双三角箭头，位置对齐微调箭头；原生下拉箭头不显示。布尔参数隐藏原生复选框，使用与操作卡片选中勾一致的圆形：白底、青色圆边、青色 ✓；未选中为空圆。
- 参数调整卡片的上、下分隔线等宽（均相对卡片内缩相同距离），颜色统一 `cyan-200`。
- 输出文件名区域不再有独立卡片；字段直接放在表单中，保留纯间距和原有字段。
- 上述为对话中已确认的界面决策；未来修改不要回退这些行为，除非用户明确要求。

## 上传、队列与进度

- 三个 Tab 独立队列、独立操作/参数、独立进度；音频、视频、图片可同时处理。
- Tab 状态圆点六态：空闲灰、工作中蓝（深蓝到浅蓝呼吸）、完成未查看/已查看、错误未查看/已查看；工作圆点呼吸周期 2 秒。文件计数包含待处理文件。
- 每个 Tab 只保留一个总进度条；当前文件卡片、提交/完成计数卡片、不确定进度条均已移除。错误/警告以红/黄文字列在进度提示下方，保留内容。上传失败警告显示在文件列表内，不是独立卡片。
- 上传最多 4 个并发；`/api/upload` 响应直接附带可用操作，避免二次请求 operations。已经存在处理中 Tab 时仍可上传其它 Tab；只有当前上传批次未完成时禁用上传按钮。
- 同一处理中 Tab 新上传文件进入 `pending`，在队列顶部显示“下一批”提示；当前批次结束后自动转入文件列表，仍需用户确认参数并点击开始。待处理文件数计入 Tab 徽标。
- 进度条使用最近批次进度下限；上传/转入下一批不会降低显示进度，只有用户提交新批次时清零。只有当前 Tab 无内容且没有处理/提交时，首个上传文件才自动切换 Tab。
- 所有文件先上传；参数区顶部用红色卡片列出当前操作不支持的文件；提交时逐文件拦截，兼容文件正常处理。错误/警告与拦截信息均需保留。
- 完成文件自动触发浏览器下载；队列中未处理文件可用“移除”删除；处理中不允许移除。

## 输出文件名

- 音频默认 `%album artist% - %title%`；视频、图片默认 `%filename%`（文件原名）。旧配置中的视频/图片旧默认模板自动迁移为 `%filename%`；服务端省略模板时也按媒体类型选择默认值。
- 支持 `%album artist%`、`%title%`、`%artist%`、`%album%`、`%filename%` 等占位符；缺失标签回退源文件名；扩展名按目标格式自动追加；批量预览取当前 Tab 第一个兼容文件，其余文件逐个渲染。
- 帮助文字需明确区分音频与视频/图片的默认模板。

## 媒体操作与工具

- 当前操作：`audio.convert`（音频格式转换）、`audio.extract`（视频音轨提取）、`video.remove-audio`（去除音轨）、`audio.unlock`（本地解密 NCM/QMC/KGM/KWM）、`image.convert`（图片格式转换）、`image.upscale`（waifu2x 超分）。
- 音频/视频/图片功能互不阻塞；格式不兼容文件逐文件拦截。加密音频只处理用户合法持有或有权使用的本地文件。
- 内置 Windows x64 工具：FFmpeg/ffprobe 9.0.2（GPL-3.0）、waifu2x-ncnn-vulkan 20250915（MIT）、MusicKey CLI 1.0.0（MIT）；模型随发行版提供。waifu2x 支持白边裁剪（RGB ≥ 240）、GPU/CPU 回退、TTA。
- 字体 LXGW Bright、Sarasa UI SC、Sarasa Fixed SC 使用系统安装字体。

## 版本、仓库与发布

- 产品版本：`v0.1.0 Alpha`；作者：Obanazawa Kuri（https://github.com/kurizawa-obkr）；项目许可证 MIT（根目录 `LICENSE`）。
- 远程仓库：`https://github.com/kurizawa-obkr/easyFFmpeg`；分支 `main`；Git 对象格式 SHA-256（不是 SHA-1）。已创建版本标签 `v0.1.0-alpha`，提交信息含 `v0.1.0 Alpha`。
- 大文件通过 Git LFS 管理：`server/bin/win32-x64/**/*.exe`、`*.dll`、`*.bin` 走 LFS；不要把这些文件作为普通 Git 对象提交。
- `README.md` 是面向最终用户的说明；原 README 已归档在本文件末尾。`AGENTS.md` 是项目级底层提示词。
- 启动器 `scripts/launch.mjs` 只检查并启动已构建服务，不会自动执行 `npm install` / `npm run build`；快捷方式 `easyFFmpeg.lnk` 绑定本机绝对路径，移动目录后用 `scripts/create-shortcut.ps1` 重建；重建脚本的 `IconLocation` 使用根目录 `easyFFmpeg.ico`。
- 构建产物 `dist/`、临时文件、`node_modules/`、测试产物和 npm 缓存不提交。
- 项目更新后需重新 `npm install` / `npm run build`；关闭启动器窗口会停止服务，不做跨重启任务恢复。

## 构建与验收

- 组件/服务端源码变更后至少重新构建受影响 workspace；交付前清理暂存错误，但不要擅自启动测试服务器。
- 旧 README 中的 API、验收脚本、测试命令和目录结构仍可作为技术档案参考；涉及当前 UI/上传/默认值/许可证时以本文件分类规范为准。

## 原始 README 技术档案

以下为原 `README.md` 全文，已完整保留在底层提示词中：

# easyFFmpeg

一个最小化但可扩展的 FFmpeg Web GUI：一次拖入多个文件，按 ffprobe 结果自动分流到 **音频 / 视频 / 图片** 三个 Tab，各自选择操作、参数和总进度，完成音频格式互转、音轨提取、APE 解码、NCM/QMC/KGM/KWM 本地解密、图片格式转换与 waifu2x AI 超分放大。支持使用音频标签自定义输出文件名。

前端**由后端 Operation schema 驱动**：新增一个 `src/operations/*.ts` 文件并重启后端，界面会自动出现新操作，前端业务代码零改动。

混合类型文件会按媒体类别拆到不同 Tab；类型错误在上传阶段拦截，同一 Tab 内与当前操作不兼容的文件会在提交时单独拦截，合法文件正常转换。

页面采用左右双栏：左侧为分类 Tab、上传按钮与文件队列，整个左栏都可以直接拖放文件；右侧上方为本 Tab 总进度，下方为操作和参数。

整站品牌色只使用 `cyan-300 / cyan-600 / teal-900`（状态标记除外）：白色页面底、teal-900 深色 Header/主按钮/选中线、cyan-600 焦点与进度。Tab 为等宽极简文字，选中时文字下方显示 teal-900 横线；运行中/已完成分别显示蓝色/绿色圆点，不显示“工作中/已完成”文字。

描边与阴影按统一 token：

- 主描边：`1px solid var(--cyan-500)`，用于卡片、操作卡、标签、文件类型块、输出名框
- 弱分隔：`1px solid var(--cyan-100)`，用于文件列表、表单底部分隔
- 中分隔：`1px solid var(--cyan-200)`，用于 Header、Tab 底栏、参数区头、输入控件、hover 边框
- 头像圈：`3px solid #ffffff`，应用到 Header 圆形 logo
- `--shadow-soft: 0 2px 8px rgba(13,148,136,.08)`：卡片
- `--shadow-avatar: 0 4px 16px rgba(13,148,136,.18)`：Header logo
- `--shadow-lift` / `--shadow-press` 已定义备用，当前未使用
- 所有阴影颜色来自 teal-600 `rgb(13,148,136)`，不使用灰黑阴影

![混合文件按音频/视频/图片分 Tab](docs/ui-tabs-queue.png)

音频与图片 Tab 使用独立 lane，可同时运行；Tab 用蓝/绿圆点表示工作/完成状态：

![音频和图片 Tab 独立并发](docs/ui-tabs-parallel.png)

每个 Tab 独立显示总进度；完成后自动下载，队列中的源文件信息替换为输出文件信息并灰显：

![图片 Tab 批处理完成](docs/ui-tabs-done.png)

同一 Tab 内类型不匹配的文件只拦截自身，其他文件正常转换：

![PNG 正常、BMP 被拦截](docs/ui-tabs-blocked.png)

多文件拖放与多选进入同一流程：

![多文件拖放](docs/ui-tabs-dnd.png)

加密音频上传后在本地解密；解密/音轨提取均可选择 Stream Copy 或转换格式：

![解密音频的 Copy / Convert 模式](docs/ui-decrypt-modes.png)

有损源转有损/无损格式时，目标格式选框下方会显示警告：

![有损转换警告](docs/ui-lossy-warning.png)

APE 使用内置 FFmpeg 原生解码，可直接转换为常用音频格式：

![APE 输入与转换](docs/ui-ape.png)

## 已实现能力

- **多文件 Tab 批处理**
  - 页面左右双栏：左侧分类 Tab + 上传按钮 + 文件队列，右侧总进度 + 操作/参数
  - 左侧整栏（Tab、上传按钮、文件行、空白区域）都可以直接拖放文件
  - 一次选择或拖入多个文件，自动按 `audio / video / image` 分流到三个 Tab
  - 每个 Tab 独立选择操作、参数、输出文件名模板和总进度
  - 音频、视频、图片 Tab 使用服务端独立 lane，可同时运行；同一个 Tab 内按队列顺序执行
  - Tab 显示文件数；运行中为蓝色圆点、已完成为绿色圆点，没有工作时无标记
  - 上传阶段类型错误（未知扩展名、损坏文件等）只拦截该文件并报错，合法文件继续
  - 同一 Tab 内与当前操作不兼容的文件只拦截自身并报错，兼容文件正常转换
  - 每个 Tab 的总进度按“已完成文件 + 当前文件进度”等权聚合
  - 文件队列按“上后下先”：新文件显示在上方，处理从底部较早的文件开始
  - 完成文件自动触发浏览器下载，不留下载按钮；文件行更新为输出文件名/大小并整行灰显
  - 未完成的文件行显示源文件信息与操作状态
  - 支持逐个移除未处理文件；未消费输入通过 DELETE 接口释放
  - 右上角为「关于」占位按钮，暂时无内容
- **音频格式互转** `audio.convert`
  - mp3 / wav / flac / m4a / ogg / opus / APE 输入互转，源格式由 ffprobe 自动识别
  - M4A 容器支持 **AAC** 与 **ALAC** 两种编码，输出扩展名均为 `.m4a`
  - FLAC 目标支持自动/16/24/32 bit；32 bit 使用 FFmpeg 的 experimental 模式
  - 扩展名与编码不同时，选项统一显示为「编码 (扩展名)」：`PCM (WAV)`、`AAC (M4A)`、`ALAC (M4A)`
  - 每种目标格式只显示自己的基础参数：MP3 CBR/VBR、AAC 码率、统一的「位深度」参数（WAV/FLAC/ALAC 的动态选项）
  - 可选采样率与声道，默认保持源
  - 有损源转为有损/无损目标时，在目标格式选框下方显示警告；无损源不显示
- **视频音轨提取** `audio.extract`
  - 从 mp4 / mov / mkv / avi / webm / ts / flv 中提取第一条音轨
  - `Stream Copy` 模式只换封装、不重编码；`转换格式` 模式按目标格式重新编码
  - copy 的容器按音频编码动态生成；无兼容容器时自动禁用 copy、默认转换
  - 转换模式的目标格式选框同样显示有损警告
- **去除音轨** `video.remove-audio`
  - 保留视频画面和原始编码，删除全部音频轨
  - 视频流 Stream Copy，不重新编码
  - 输出沿用源容器扩展名；MP4/MOV/M4V 自动加 faststart
  - 无音轨的视频会提示且不生成任务
- **加密音频解密** `audio.unlock`
  - 支持网易云 `.ncm`、QQ 音乐 QMC v1/v2（`.qmc*/.mflac/.mgg/.mmp4` 等）、酷狗 `.kgm/.kgma/.vpr`、酷我 `.kwm`
  - 上传时通过内置 [MusicKey](https://github.com/Xiaowu-0916/music-key) CLI 在本地解密，不上传第三方
  - 解密后默认 `Stream Copy`，保留原始编码；也可在解密操作中直接转换格式
  - 保留解密后的标签与封面；支持 `.kgm.flac` 双后缀
  - 解密组件缺失时只禁用加密上传，普通音视频/图片/APE 仍可用
  - 仅用于处理自己合法持有、购买或有权使用的本地文件
- **图片格式转换** `image.convert`
  - 支持 jpg / jpeg / png / webp / bmp / tif / tiff 输入，输出 PNG / JPEG / WebP / BMP
  - 默认目标格式避免与源相同：PNG 源默认 JPEG，其余默认 PNG
  - JPEG / WebP 质量 1–100；两种编码器的参数方向相反，映射统一维护在 `formats.ts`
  - PNG 可保留或丢弃 Alpha；可选 `1920x1080` / `1920x` 等比缩放
  - 只输出一帧，明确传 `-frames:v 1`，不依赖 ffmpeg 对图片序列的隐式行为
- **waifu2x AI 超分放大** `image.upscale`
  - 输入 jpg / jpeg / png / webp；放大 1 / 2 / 4 / 8 / 16 / 32 倍
  - 「自定义尺寸」可填写宽度/高度：只填一边时等比缩放，两边都填时按指定尺寸不等比拉伸
  - 自定义目标小于源图时按 1× 处理（不放大），最终由 FFmpeg 缩放到请求尺寸
  - 降噪 -1 / 0 / 1 / 2 / 3；支持 CUnet 与 UpConv-7 Anime 模型
  - 输出 PNG / WebP / JPEG；JPEG 质量 1–100，默认 99；支持 TTA 与 CPU 回退（`-g -1`）
  - 自定义尺寸优先选择满足目标的最小整数倍做 AI 放大，再由 FFmpeg 精确缩放；
    JPEG 质量同样由 FFmpeg 最终编码，避免 waifu2x 无法传质量参数的问题
  - 外部二进制以 argv 数组 spawn；没有百分比进度时前端显示不确定进度条
  - 二进制或模型缺失时，操作标记为 `unavailable`，**服务仍可正常启动**，其它操作不受影响
- **输出文件名模板**
  - 默认值（真实文本，不是 placeholder）：`%album artist% - %title%`
  - 服务端根据当前文件标签渲染，并在文本框下方显示本文件预览名称
  - 支持 `%album artist%`、`%title%`、`%artist%`、`%album%`、`%filename%` 等占位符
  - 缺失标签时回退源文件名；扩展名按目标格式自动追加
- **通用基础设施**
  - 内置 ffmpeg / ffprobe（Windows x64），无需单独安装 FFmpeg；FFmpeg 9.0.2 自带 `ape` 解码器
  - 内置 Windows x64 waifu2x-ncnn-vulkan 20250915 发行版与两个模型目录，开箱可用
  - 内置 Windows x64 MusicKey CLI 1.0.0（MIT），用于 NCM/QMC/KGM/KWM 本地解密
  - 根目录 `easyFFmpeg.lnk` 一键安装依赖/构建/启动，并自动打开浏览器
  - 服务运行在 launcher 同一进程内，关闭窗口即停止服务，不会残留 6767 端口
  - 上传即 ffprobe，返回结构化的 `MediaInfo`；包含 `kind`、`mediaType`、`sourceExt`、图片尺寸/Alpha 和标签
  - 转换/提取保留用户元数据；MP3/M4A(AAC/ALAC)/FLAC 目标会以 stream copy 保留 attached_pic 封面
  - REST + 轮询作业状态，ffmpeg 进度来自 `ffmpeg -progress pipe:1`
  - 进程内按媒体类型分 lane 的作业队列、失败 stderr 末尾 10 行、输入清理、输出保留 30 分钟
  - `DELETE /api/files/:fileId` 释放未处理上传；活跃 job 返回 409
  - 所有外部命令统一用 `spawn(binary, argv)`，不经过 shell

## 技术栈

| 层 | 技术 |
|---|---|
| 后端 | Node.js 20+、Express、TypeScript、`child_process.spawn` |
| 前端 | Vite、React、TypeScript、Tailwind CSS |
| 传输 | REST + HTTP 轮询（无 WebSocket / SSE） |
| 存储 | 本地临时目录 `server/tmp`，进程内 Map，无数据库 |
| 媒体工具 | 内置 FFmpeg 9.0.2 / waifu2x-ncnn-vulkan 20250915 / MusicKey CLI 1.0.0（Windows x64） |

## 快速开始

### 1. 双击一键启动（Windows，推荐）

只要求已安装 **Node.js 20+**，不需要安装 FFmpeg。

**推荐双击根目录的 [`easyFFmpeg.lnk`](easyFFmpeg.lnk)**。这个快捷方式直接调用已由 OpenJS Foundation 签名的 `node.exe` 来运行 `scripts/launch.mjs`，从资源管理器视角看不是“未签名的 .cmd 脚本”，可以避开多数机器对未签名命令脚本的 SmartScreen/脚本拦截，打开过程更顺滑。

命令行 / CI 使用 `scripts/launch.mjs`，它和快捷方式执行的是同一套启动逻辑：

1. 检查 Node.js / npm；
2. 首次运行时执行 `npm install`；
3. 缺少构建产物时执行 `npm run build`；
4. 启动后端并等待健康检查；
5. 自动打开默认浏览器访问 http://127.0.0.1:6767 。

关闭 `easyFFmpeg.lnk` 打开的窗口（或按 Ctrl+C）会同时结束 Express 服务；启动器与后端在同一 Node 进程中，不会留下占用 6767 端口的孤儿进程。

> 如果 Windows 仍然拦截快捷方式，说明机器的安全策略连快捷方式也限制；这种情况只能通过受信任的代码签名证书、目录白名单或解除文件锁定解决，单靠未签名的项目文件无法保证绕过。若文件来自压缩包，可先对目录执行 `Get-ChildItem -Recurse | Unblock-File`。
>
> 快捷方式保存了当前机器的绝对路径（Node 与项目目录），移动项目后需重新生成：
> `powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1`

命令行方式等价于：

```powershell
node .\scripts\launch.mjs
```

### 2. 手动启动

```bash
npm install
npm run dev
```

- 前端：http://localhost:5173（Vite 代理 `/api` 到 6767）
- 后端：http://127.0.0.1:6767

也可以分别启动：

```bash
npm --workspace server run dev
npm --workspace client run dev
```

后端使用 `tsx watch`，新增/修改 operation 文件会自动重启。

生产模式（单端口，Express 托管 `client/dist`）：

```bash
npm run build
npm run start:prod
```

打开 http://127.0.0.1:6767。`npm start` 用 `tsx` 运行源码；`npm run start:prod` 运行编译后的 `server/dist/server.js`。

### 3. 内置 ffmpeg / ffprobe

Windows x64 版本已随仓库提供：

```text
server/bin/win32-x64/ffmpeg.exe    FFmpeg 9.0.2 essentials
server/bin/win32-x64/ffprobe.exe   ffprobe 9.0.2 essentials
```

后端按以下优先级解析可执行文件：

1. `FFMPEG_PATH` / `FFPROBE_PATH`（或 `FFMPEG_BIN` / `FFPROBE_BIN`）环境变量；
2. `server/bin/<platform>-<arch>/` 内置文件；
3. 系统 `PATH` 中的 `ffmpeg` / `ffprobe`。

其它平台可把二进制放到 `server/bin/linux-x64/`、`server/bin/darwin-arm64/` 等目录，或设置上述环境变量。版本、来源、许可证和校验和见 [server/bin/README.md](server/bin/README.md)。

> 内置构建启用了 `libmp3lame`、原生 AAC、`pcm_s16le`、`pcm_s24le`、`pcm_f32le`、AC-3、WMA 等编码器，以及 mp4 / adts / mp3 / wav / matroska / ogg / flac 等 muxer。

### 4. 加密音频解密（MusicKey）与 APE

**NCM / QMC / KGM / KWM** 的上传解密使用内置的
[MusicKey CLI 1.0.0](https://github.com/Xiaowu-0916/music-key)（MIT）：

```text
server/bin/win32-x64/MusicKey-CLI.exe
```

- 来源/版本/校验和：[server/bin/MusicKey-VERSION.txt](server/bin/MusicKey-VERSION.txt)
- 许可证：[server/bin/MusicKey-LICENSE.txt](server/bin/MusicKey-LICENSE.txt)
- 缺失时只禁用加密上传；普通音视频、APE、图片不受影响
- 可替换为其它平台的 MusicKey CLI，或设置 `MUSICKEY_PATH` / `MUSICKEY_BIN`
- 部分 QMC v2 文件需要 EKey：可设置 `MUSICKEY_EKEY` 或 `MUSICKEY_EKEY_DB`
- PyInstaller 版本需要可写临时目录；后端 spawn 时会把 `TMP`/`TEMP` 指向 `server/tmp`

**APE** 不需要额外依赖：内置 FFmpeg 9.0.2 自带 `ape` 解码器，可直接转换为
MP3 / WAV / FLAC / AAC / ALAC。`opencodecs` 是 Windows DirectShow 编解码包，
不是可被后端直接调用的 CLI，因此本实现不把它作为运行时依赖。

> 请只处理自己合法购买、下载或有权使用的本地文件。

### 5. 图片功能依赖（waifu2x）

图片格式转换只依赖 FFmpeg。**AI 超分放大**额外依赖
[waifu2x-ncnn-vulkan](https://github.com/nihui/waifu2x-ncnn-vulkan)。

- 下载地址：https://github.com/nihui/waifu2x-ncnn-vulkan/releases
- 本项目已随 Windows x64 版本内置 `20250915` 发行版，因此当前平台开箱即用。
- 使用 Vulkan 推理，需要可用的 GPU 驱动（Intel / AMD / NVIDIA）；驱动过旧可能导致程序崩溃。
- 如果没有可用 GPU，可勾选「GPU 不可用时使用 CPU（极慢）」，服务端会追加 `-g -1`。
- 许可证：MIT，全文见 [WAIFU2X-LICENSE.txt](server/bin/WAIFU2X-LICENSE.txt)；
  上游说明见 [WAIFU2X-README.md](server/bin/WAIFU2X-README.md)。

自行安装时，可把发行版解压到以下任一位置：

```text
server/bin/win32-x64/waifu2x-ncnn-vulkan.exe
server/bin/win32-x64/vcomp140.dll
server/bin/win32-x64/models-cunet/
server/bin/win32-x64/models-upconv_7_anime_style_art_rgb/
```

也支持项目根目录的 `bin/waifu2x-ncnn-vulkan(.exe)`、项目根目录
`bin/<platform>-<arch>/`、系统 `PATH`，或显式环境变量：

```bash
WAIFU2X_PATH=/path/to/waifu2x-ncnn-vulkan
WAIFU2X_MODEL_DIR=/path/to/parent-of-models
```

`WAIFU2X_BIN` 是 `WAIFU2X_PATH` 的兼容别名。`-m` 始终传入 model 目录的**绝对路径**，
因此不依赖服务进程的当前工作目录。

启动时只检查文件和模型目录是否存在，**不会**为了探测而执行 GPU 推理：

- 二进制缺失：`image.upscale` 出现在列表中，但 `unavailable: true`，前端卡片置灰并提示安装；
- 某个 model 缺失：该模型选项 `disabled: true`，提示「模型未安装」；
- 二者都不会让整个服务启动失败，音频操作与 `image.convert` 保持可用。

临时文件位于 `server/tmp/`。输入文件在作业结束后删除；输出文件保留 30 分钟。

## 使用流程

1. 在左栏点击上传按钮，或把文件拖放到左栏任意位置；系统逐个上传并用 ffprobe 探测。
2. 文件按 `mediaType` 自动进入 **音频 / 视频 / 图片** 三个 Tab：
   - 纯音频 → 音频；NCM/QMC/KGM/KWM 上传时先在本地解密，再按解密后的音频分流；
   - 含非封面视频流 → 视频；
   - 纯图片 → 图片。
   未知扩展名、损坏文件、解密失败等类型错误只进入错误列表，不阻塞合法文件。
3. 左栏从上到下为 Tab、上传按钮、文件队列；右栏上方为总进度，下方为操作和参数。Tab 等宽、文字上下各 1em，选中时只在文字下方显示横线；运行中/已完成使用蓝/绿圆点，没有工作时无标记。
4. 操作列表是该 Tab 内文件支持操作的并集。点击操作后，前端按 schema 渲染表单；只有兼容文件会入队，不兼容文件单独显示“已拦截”和原因，其余正常转换。
5. 每个 Tab 独立保存「输出文件名」模板。批量预览取该 Tab 第一个兼容文件，其他文件逐个渲染。
6. 提交后每个 Tab 独立轮询自己的批次，右栏上方显示**本 Tab 总进度**；音频、视频、图片 lane 可同时运行。
7. 完成时自动下载输出文件，队列中的文件行换成输出文件名与大小并灰显；失败显示该文件的 stderr 末尾 10 行。waifu2x 当前文件没有百分比时，显示「AI 推理中」，总进度按已完成文件推进。
8. 队列按“上后下先”排列：新加入的文件显示在上方，处理从下方较早的文件开始。完成后文件整行变灰且不再显示下载按钮。
9. 加密音频默认选中「解密加密音频」，可选 Stream Copy（保留原编码）或转换格式；视频音轨提取提供同样的两种模式。

## API

所有错误都是 `400/404/409/410 + { "error": "可读中文错误" }`。

### `GET /api/health`

返回 `ok`、已注册操作、`waifu2x` 状态和 `musicKey` 状态。`musicKey` 包含
`available / path / source / checkedPaths`；缺失时加密上传返回 400，其它功能不受影响。

### `POST /api/upload`

`multipart/form-data`，字段名 `file`。

```json
{
  "fileId": "uuid",
  "filename": "source.mp3",
  "size": 97845,
  "media": {
    "kind": "av",
    "mediaType": "audio",
    "formatName": "mp3",
    "sourceExt": ".mp3",
    "durationSec": 4,
    "sizeBytes": 97845,
    "streams": [
      {
        "index": 0,
        "type": "audio",
        "codec": "mp3",
        "sampleRate": 44100,
        "channels": 2,
        "bitrate": 192000
      }
    ],
    "audio": { "...": "第一条音频流" },
    "metadata": {
      "title": "Track Title",
      "artist": "Track Artist",
      "album_artist": "Album Artist"
    }
  }
}
```

图片上传时 `media.kind` 为 `"image"`，`media.audio` 为 `undefined`，并增加：

```json
{
  "kind": "image",
  "mediaType": "image",
  "image": {
    "width": 320,
    "height": 240,
    "formatName": "png",
    "hasAlpha": true
  }
}
```

`mediaType` 取 `audio | video | image`：纯音频为 audio；含非封面视频流为 video；
纯图片为 image。前端用它分 Tab，后端用它选择并发 lane。

加密输入包括 `.ncm`、`.qmc0/~8/.qmcflac/.qmcogg`、`.mflac/.mgg/.mmp4`、
`.tkm/.bkc*`、`.kgm/.kgma/.vpr/.kgm.flac/.vpr.flac`、`.kwm`。上传时先调用
MusicKey CLI 解密，删除加密原文件，再 ffprobe 解密结果；响应中的
`media.sourceExt` 是解密后的真实音频扩展名。解密失败同样返回 400 并清理临时文件。

扩展名不被任何 Operation 接受、或 ffprobe 探测失败，返回 400 并删除临时文件。
`.ape` 直接由 FFmpeg 原生 `ape` 解码器处理。

### `DELETE /api/files/:fileId`

释放尚未处理的输入文件：

- 文件不存在或已被作业消费 → `204`（幂等）；
- 文件仍有 queued / running 作业 → `409`；
- 成功删除 → `204`，同时删除 `server/tmp` 中的输入文件。

前端在移除文件，以及操作类型不匹配导致文件未入队时调用。

### `GET /api/operations?fileId=...`

返回该文件适用的操作数组。所有函数型 `default` / `options` 已按源文件**在服务端求值**：

```json
[
  {
    "id": "audio.convert",
    "category": "audio",
    "label": "音频格式转换",
    "description": "...",
    "accept": [".mp3", ".wav", "..."],
    "params": [
      {
        "key": "format",
        "label": "目标格式",
        "type": "select",
        "default": "wav",
        "options": [
          { "value": "mp3", "label": "MP3", "hint": "警告：有损 → 有损，会再次压缩，音质会进一步下降。" },
          { "value": "wav", "label": "PCM (WAV)", "hint": "警告：有损 → 无损，无损封装不会恢复已经丢失的音质。" },
          { "value": "flac", "label": "FLAC", "hint": "警告：有损 → 无损，无损封装不会恢复已经丢失的音质。" },
          { "value": "m4a", "label": "AAC (M4A)", "hint": "警告：有损 → 有损，会再次压缩，音质会进一步下降。" },
          { "value": "alac", "label": "ALAC (M4A)", "hint": "警告：有损 → 无损，无损封装不会恢复已经丢失的音质。" }
        ],
        "hint": "源格式通过 ffprobe 自动识别"
      }
    ]
  }
]
```

前端只拿纯数据，不执行任何业务函数。`showIf.equals` 可以是单值，也可以是值数组（全部条件仍为 AND）。

加密来源还会返回 `audio.unlock`，其参数为：

```json
[
  { "key": "mode", "default": "copy", "options": ["copy", "convert"] },
  { "key": "container", "showIf": [{ "key": "mode", "equals": "copy" }] },
  { "key": "format", "showIf": [{ "key": "mode", "equals": "convert" }] }
]
```

`audio.extract` 使用同一组 `mode/container/format`：copy 模式按源编码列出兼容
容器，convert 模式列出带警告的目标格式。目标格式选项的警告只对明确已知的有损源
生成；未知编码不猜。

图片文件会返回 `category: "image"` 的 `image.convert` / `image.upscale`。依赖缺失时
`image.upscale` 仍会出现在数组中，但带有：

```json
{
  "id": "image.upscale",
  "category": "image",
  "unavailable": true,
  "unavailableReason": "未检测到 waifu2x-ncnn-vulkan。请将发行版放到 server/bin/（含 models-* 目录），或加入系统 PATH。"
}
```

前端据此置灰卡片并展示原因，不会调用 `/api/run`。

### `POST /api/operations/resolve`

参数变化后重新求值动态 `options`（例如统一 `bitDepth` 参数随 `format` 改变可选项）。只重算 schema，不做业务校验：

```json
{
  "fileId": "uuid",
  "operationId": "audio.convert",
  "params": { "format": "flac" }
}
```

返回单个 operation schema；前端据此更新下拉框，并在旧值不再合法时机械回退到该参数 default。

### `POST /api/output-name/preview`

使用当前文件标签与目标格式生成输出文件名预览。前端在模板或参数变化后调用，不在本地解析标签。

```json
{
  "fileId": "uuid",
  "operationId": "audio.convert",
  "params": { "format": "flac" },
  "template": "%album artist% - %title%"
}
```

```json
{ "preview": "Album Artist - Track Title.flac" }
```

### `POST /api/run`

```json
{
  "fileId": "uuid",
  "operationId": "audio.convert",
  "params": { "format": "wav", "bitDepth": "24" },
  "outputNameTemplate": "%album artist% - %title%"
}
```

服务端补全缺失参数（使用已求值的 default）→ 参数结构/范围/枚举校验 → `operation.validate()` → `buildArgs()` → 入队，返回 `{ "jobId": "uuid" }`。`outputNameTemplate` 省略时同样使用默认模板。

服务端根据源文件的 `mediaType` 把作业放进 `audio / video / image` 三条 lane 之一。每条 lane 同时最多运行一个作业；不同 lane 可并发，同一 Tab 的文件保持顺序。公开 API 不额外暴露 lane。

### `GET /api/jobs/:jobId`

```json
{
  "status": "queued | running | done | error",
  "progress": 42,
  "indeterminate": true,
  "runningMessage": "AI 推理中，可能需要数十秒…",
  "error": "stderr 末尾 10 行（仅失败时）",
  "outputName": "Album Artist - Track Title.wav（仅完成时）",
  "outputSizeBytes": 1234567
}
```

ffmpeg 进度算法：解析 `out_time_ms`（ffmpeg 历史字段，实际单位是微秒）/ `1e6` / `media.durationSec`。
waifu2x 等外部 AI 进程不提供结构化进度：`progress` 保持 0，`indeterminate: true`，
前端显示不确定进度条与 `runningMessage`；完成后统一置 100。

### `GET /api/jobs/:jobId/download`

流式下载输出文件，`Content-Disposition` 使用安全化后的输出名。当前 Web UI 在任务
变为 `done` 时自动调用该接口，不再渲染下载按钮；在浏览器允许多文件自动下载的前提下，
同一批次会逐个自动保存。

## 目录结构

```text
.
├─ easyFFmpeg.lnk                # 推荐入口：调用签名的 node.exe，避开未签名 .cmd 拦截
├─ scripts/launch.mjs            # 命令行/CI 启动入口（安装/构建/启动/打开浏览器）
├─ server/
│  ├─ bin/
│  │  ├─ win32-x64/
│  │  │  ├─ ffmpeg.exe          # 内置 FFmpeg 9.0.2
│  │  │  ├─ ffprobe.exe         # 内置 ffprobe 9.0.2
│  │  │  ├─ waifu2x-ncnn-vulkan.exe  # 内置 AI 超分
│  │  │  ├─ MusicKey-CLI.exe    # 内置 NCM/QMC/KGM/KWM 解密
│  │  │  ├─ vcomp140.dll
│  │  │  └─ models-*/           # CUnet / Anime 模型
│  │  ├─ FFMPEG-LICENSE.txt
│  │  ├─ MusicKey-LICENSE.txt
│  │  ├─ MusicKey-VERSION.txt
│  │  ├─ WAIFU2X-LICENSE.txt
│  │  └─ README.md              # 二进制来源/许可/替换方式
│  ├─ src/
│  │  ├─ operations/
│  │  │  ├─ audio.convert.ts    # 音频互转
│  │  │  ├─ audio.extract.ts    # 视频音轨 copy/convert
│  │  │  ├─ audio.unlock.ts     # 加密音频解密后的 copy/convert
│  │  │  ├─ image.convert.ts    # 图片格式转换
│  │  │  ├─ image.upscale.ts    # waifu2x 超分
│  │  │  └─ index.ts            # 启动时递归扫描 .ts / .js 自动注册
│  │  ├─ audio-encode.ts        # 音频目标格式共享编码参数
│  │  ├─ audio-output-mode.ts   # copy/convert 模式、容器与警告
│  │  ├─ binaries.ts            # ffmpeg/ffprobe/waifu2x/MusicKey 解析
│  │  ├─ formats.ts             # 编码↔容器、位深、有损警告等中央常量
│  │  ├─ music-key.ts           # 加密后缀、调用 MusicKey、临时目录清理
│  │  ├─ waifu2x.ts             # 二进制/模型探测 + argv 拼装
│  │  ├─ probe.ts               # ffprobe → MediaInfo（mediaType / 图片分支）
│  │  ├─ runner.ts              # 通用 spawn + ffmpeg 进度解析 + stderr 尾部
│  │  ├─ jobs.ts                # 进程内 Map + audio/video/image lane + 清理定时器
│  │  ├─ output-name.ts         # 输出文件名模板渲染与安全化
│  │  ├─ validation.ts          # 服务端默认值求值、参数校验、schema 序列化
│  │  ├─ types.ts               # Operation / ParamSchema / MediaInfo
│  │  └─ server.ts              # Express API
│  └─ package.json
├─ client/
│  ├─ src/
│  │  ├─ App.tsx                # 三 Tab 批处理 UI，schema 驱动 + 总进度/结果
│  │  ├─ batch.ts               # Tab 状态、操作并集、逐文件兼容与总进度纯函数
│  │  ├─ api.ts
│  │  ├─ types.ts
│  │  ├─ main.tsx
│  │  └─ index.css
│  └─ package.json
├─ scripts/
│  ├─ launch.mjs                # 同进程启动服务 + 健康检查 + 自动开浏览器
│  ├─ create-shortcut.ps1       # 重建 easyFFmpeg.lnk（Node/项目路径变化时）
│  ├─ runtime.mjs               # 脚本共享的二进制/路径解析
│  ├─ make-fixtures.mjs         # 生成音频与图片验收测试媒体
│  ├─ acceptance.mjs            # 音频验收 1–7、9 与新增功能检查
│  ├─ image-acceptance.mjs      # 图片验收 1–14（含重启/降级/扩展/小尺寸）
│  ├─ tabs-acceptance.mjs       # 多文件 Tab/独立并发/类型拦截/拖放验收
│  ├─ unlock-acceptance.mjs     # NCM/QMC/KGM/KWM/APE/copy-convert API 验收
│  ├─ unlock-ui-acceptance.mjs  # 加密/APE/警告 UI 验收与截图
│  ├─ fixtures/image.rotate.ts  # 验收 9 的临时扩展 Operation
│  └─ extension-acceptance.mjs  # 音频验收 8（需临时新增 audio.speed.ts）
├─ docs/                        # UI 截图与验收输出
├─ README.md
└─ ACCEPTANCE.md                # 逐条验收结果
```

## 设计要点

### Operation 生命周期

```text
upload
  └─ 加密后缀? → MusicKey CLI 本地解密 → ffprobe
       └─ MediaInfo（kind: av | image, mediaType: audio | video | image）
            └─ 前端按 mediaType 分到音频 / 视频 / 图片 Tab
                 └─ 每个 Tab: 操作并集 → 逐文件兼容判断 → 兼容文件逐个 POST /api/run
                      └─ 服务端求值 default/options → 参数校验 → operation.validate
                           → outputExt → buildArgs(argv)
                                ├─ 可选 postProcess.buildArgs (FFmpeg 精确缩放/最终编码)
                                └─ JobManager lane(mediaType)
                                     └─ spawn(operation.binary || ffmpeg, argv)
                                          └─ 可选 spawn(postProcess.binary || ffmpeg, argv)
```

`buildArgs` 返回纯字符串数组，最后一个元素必须是输出路径，由 `server.ts` 在入队前校验。
ffmpeg 与 waifu2x 共用同一套 lane、stderr 捕获和清理；`binary` 缺省为 `ffmpeg`，
`image.upscale` 声明 `waifu2x-ncnn-vulkan`。两阶段模式用无损 PNG 中间文件传递，
中间文件在作业结束后立即删除，最终文件才进入下载与 TTL 清理。全程 `shell: false`。
加密解密在 upload 阶段完成；解密输入本身也作为临时输入，作业结束/移除文件时删除。

### 音频输出模式

- `audio.unlock` 与 `audio.extract` 共用 `audio-output-mode.ts`：
  - `mode=copy`：`-c:a copy`，只换封装，不产生编码参数；
  - `mode=convert`：按目标格式重编码，参数使用 `audio-encode.ts` 的默认值；
  - 无兼容容器的编码（如 APE、部分 WMA）自动禁用 copy、默认 convert。
- `audio.convert` 仍提供完整的码率/采样率/位深参数；解密/提取的转换模式只提供目标格式。
- 目标格式选项按源编码动态附加有损警告：
  - 有损 → 有损：再次压缩，音质进一步下降；
  - 有损 → 无损：不会恢复已经丢失的音质。
- 警告通过现有 `selectedOption.hint` 渲染在目标格式选框下方，不改变前端表单协议。

### 多 Tab 与逐文件类型拦截

- 浏览器端先按 `MediaInfo.mediaType` 分流；一个 Tab 只包含同一媒体类别的文件。
- 每个 Tab 的操作列表是其文件可用操作的**并集**，不是整个批次的公共交集。
- 提交时用每个文件自己的 `operations` 列表判断是否支持当前操作：
  - 支持：按当前 Tab 的操作和参数入队；
  - 不支持：标记 `blocked`，显示“不支持 XXX 文件”，不创建 job；
  - 其他兼容文件继续处理。
- 每个 Tab 的总进度只统计实际提交的兼容文件；blocked 文件单独计数。
- [server/src/jobs.ts](server/src/jobs.ts) 以 `mediaType` 为 lane：同一 lane 内串行，不同 lane 并行，最多音频/视频/图片三条 lane。
- Tab 的蓝色/绿色状态圆点完全由前端文件状态派生；没有活动或完成批次时不显示圆点。

### 函数字段只在服务端执行

- `default` 可以是 `(ctx) => value`，按源 MediaInfo 求值；
- `options` 可以是 `(params, ctx) => Option[]`，在服务端按当前参数求值；
- `showIf` 使用纯声明式结构 `[{ key, equals }]`，数组全部满足才显示；`equals` 支持单值或值数组（命中数组任一值即可）；
- `bitDepth` 是所有无损/WAV 目标共用的参数 key，label 统一为「位深度」，具体 options 随目标格式动态变化；前端通过 `POST /api/operations/resolve` 刷新选项，不做业务判断；
- 前端只渲染已求值数据并机械比较 `showIf`。

### 图片分类的通用前端契约

图片 UI 不包含 `image.convert` / `image.upscale` 的硬编码分支，只新增了三条由后端驱动的通用契约：

| 字段 | 来源 | 前端行为 |
|---|---|---|
| `MediaInfo.kind` / `MediaInfo.image` | ffprobe 图片分支 | `kind: "image"` 时展示格式、尺寸、Alpha，不展示音频字段/警告 |
| `Operation.unavailable` / `unavailableReason` | 外部依赖探测 | 卡片置灰，点击展示 reason，不提交 |
| `Job.indeterminate` / `runningMessage` | Operation 声明 | 显示不确定进度条与「AI 推理中」文案 |

因此新增图片 operation（例如 `image.rotate`）仍然只需要后端文件；
验收 9 通过临时新增 `image.rotate.ts` 并重启，确认「图片」分组自动出现且实际可用，
前端 `App.tsx` / `api.ts` / `types.ts` 的 SHA-256 前后完全一致。

### 集中维护的格式常量

- 位深度映射（WAV 编码器、FLAC `-sample_fmt`、ALAC `-sample_fmt`）：`formats.ts`
- 编码 → 兼容容器：`formats.ts` 的 `CODEC_CONTAINERS`
- 容器 → `-f` 参数与输出扩展名：`formats.ts` 的 `CONTAINER_SPECS`
- 图片目标格式 / 扩展名 / 质量参数：`formats.ts` 的 `IMAGE_TARGET_*` 与
  `imageQualityArgs()`；JPEG 的 `-q:v`（2–31，越小越好）与 WebP 的
  `-quality`（0–100，越大越好）在这里完成方向统一；
- waifu2x 缩放/降噪/模型/输出格式与 model 探测：`waifu2x.ts`；
- 自定义尺寸的整数倍选择、等比/不等比 scale 表达式、JPEG 最终编码：
  `image.upscale.ts` 的 `postProcess`，中间文件固定为无损 PNG。
- 新增编码/容器/图片格式时优先只改这些中央文件。

### 安全

- 所有外部命令（ffmpeg / ffprobe / waifu2x / MusicKey）都使用 `spawn(binary, argv)`，不拼接 shell 字符串，`shell` 为默认的 `false`。
- waifu2x 的输入/输出/model 路径作为独立 argv 元素传入，路径中的空格或 `&` 不会被解释为命令。
- 参数先按 schema 做类型、范围、枚举校验；非法值不会进入 argv。图片缩放尺寸还会做 `^\d+(x\d*)?$` 业务校验。
- 上传文件使用随机临时名；下载文件名做过路径和响应头字符清理。
- 输出扩展名来自可信 Operation，并在服务端校验格式。
- 可选外部二进制缺失时只标记操作不可用，不让服务启动失败。
- 文件大小限制 512 MB。

## 测试与验收

先启动后端（监听 6767），并准备测试媒体：

```bash
node scripts/make-fixtures.mjs
# 或 npm run fixtures

# 另开终端启动后端，例如：
npm --workspace server run start:prod

node scripts/acceptance.mjs
# 或 npm run test:acceptance
```

脚本默认使用仓库内置的 ffmpeg / ffprobe，可通过 `FFMPEG_PATH` / `FFPROBE_PATH`（或 `FFMPEG_BIN` / `FFPROBE_BIN`）覆盖，通过 `API_BASE` 指定服务地址。

验收 8 需要临时新增 `server/src/operations/audio.speed.ts`（代码见文末），重启后端，然后：

```bash
node scripts/extension-acceptance.mjs
```

图片分类验收（14 条，脚本会在 8790 端口自行启动/重启/停止测试服务）：

```bash
node scripts/image-acceptance.mjs
# 或 npm run test:image
```

覆盖：PNG→JPEG、JPEG→WebP、Alpha 保留、PNG→BMP、waifu2x 2×/1×降噪/WebP、自定义尺寸小于源图按 1× 并缩放到目标、二进制缺失降级、`image.rotate.ts` 扩展回归、非法参数与 argv 审计、自定义尺寸等比/不等比、JPEG 质量默认 99 与体积差异。完整输出见 [docs/image-acceptance-run.txt](docs/image-acceptance-run.txt)。

多 Tab / 多文件验收（需要 6767 主服务已启动）：

```bash
node scripts/make-fixtures.mjs
node scripts/tabs-acceptance.mjs
# 或 npm run test:tabs
```

覆盖：左右分栏与左栏整体拖放、无清空按钮、Hero/footer 清理、关于按钮、三色配色、cyan-500/100/200 描边、青调阴影、白圈头像、极简等宽 Tab、蓝/绿状态圆点、混合音频/视频/图片自动分 Tab、非法类型拦截、音频/图片独立并发、视频 Tab 音轨提取、每个 Tab 总进度、自动下载、完成行输出信息/灰显、同一图片 Tab 内 BMP 被操作类型拦截而 PNG 正常转换、多文件拖放。脚本使用 Edge headless（可用 `EDGE_PATH` 指定 `msedge.exe`），完整输出见 [docs/tabs-acceptance-run.txt](docs/tabs-acceptance-run.txt)。

前置：主服务运行在 `http://127.0.0.1:6767`；`.test-artifacts` 中已有
`unlock-*` 合成样本与 `sample.ape`。加密样本可用
`python scripts/make-unlock-fixtures.py` 重新生成（需要本地 MusicKey 源码与
pycryptodome，仅测试用）；APE 样本来自
[samples.ffmpeg.org](https://samples.ffmpeg.org/A-codecs/lossless/luckynight.ape)。

```bash
node scripts/unlock-acceptance.mjs
# 或 npm run test:unlock

node scripts/unlock-ui-acceptance.mjs
# 或 npm run test:unlock-ui
```

覆盖：NCM/QMC v1/v2/KGM/KWM 解密、`.kgm.flac` 双后缀、默认 Stream Copy 与音频流 MD5、标签/封面、解密后转换格式、视频音轨 copy/convert、APE→FLAC 的 PCM 一致性、有损转换警告、MusicKey health 与普通文件隔离；UI 覆盖解密模式、警告和 APE 输入。完整输出见 [docs/unlock-acceptance-run.txt](docs/unlock-acceptance-run.txt) 与 [docs/unlock-ui-acceptance-run.txt](docs/unlock-ui-acceptance-run.txt)。

当前实测：音频主验收 `15/15 checks passed`；图片验收 `14/14 checks passed`；多 Tab 验收 `10/10 checks passed`；加密/APE 验收 `8/8 checks passed`；加密/APE UI 验收 `6/6 checks passed`。
扩展验收也通过，前端源文件在新增 operation 前后哈希不变。三个 Tab 的独立并发状态为 `audio=done / image=working / video=idle`，音频、图片、视频 Tab 均可独立完成批次。

完整结果、命令输出和规格说明见 [ACCEPTANCE.md](ACCEPTANCE.md)。

## 已知规格说明

1. **AC3 与验收 7 的冲突**：规格要求兼容表包含 `ac3/eac3 → ac3, mka`，因此 AC3 音轨可以被原样提取；验收 7 又要求 AC3 返回 400。二者不能同时成立。本实现忠实执行兼容表，并用真正不在表内的 `wmav2` 验证了「copy 不可用 → 返回 400 → 改用 convert 模式成功」路径。详见 ACCEPTANCE.md。
2. **VBR MP3 的 ffprobe `bit_rate`**：ffprobe 对 MP3 会给出平均/估算 `bit_rate`，即使实际是 VBR。验收用「MP3 帧大小变化（130/156/182 等）」证明 VBR 生效，而不是以字段缺失作为判据。
3. **无损编码的实际位深上限**：FFmpeg 9.0.2 原生编码器的硬限制为：
   - FLAC 编码器只接受 `s16` / `s32` 输入，可真实写出 **16 / 24 / 32 bit**（32bit 需 `-strict experimental`）；
   - ALAC 编码器只接受 `s16p` / `s32p`，可真实写出 **16 / 24 bit**。
   
   因此 8-bit、20-bit FLAC 和 8/20/32-bit ALAC 无法由当前内置 FFmpeg 真实输出；界面只暴露真实可写出的选项，`auto` 会按源位深映射到最接近的真实位深。若必须覆盖全部 8–32 bit，需要额外内置 reference FLAC / refalac 等编码器，超出当前「仅 spawn FFmpeg」的范围。
4. **多 Tab 与预览**：一次可上传多个文件，按媒体类型分到不同 Tab；每个 Tab 共享一个操作和一组参数。输出文件名预览取当前 Tab 第一个兼容文件，其他文件逐个渲染。
5. **元数据与封面**：转换/提取使用 `-map_metadata 0` 并复制 attached_pic 封面流。MP3/M4A(AAC 或 ALAC)/FLAC 目标保留封面；WAV 不支持嵌入封面，ADTS/Ogg 等目标也不具备封面能力。WAV 的标签也受 INFO chunk 限制。FFmpeg 可能重写 `encoder`/`handler_name` 等技术性字段；title/artist/album_artist/album/date/track/genre/comment 等用户标签已在验收中逐一核对。
6. **图片是单帧处理**：`image.convert` 与 `image.upscale` 都只处理一张静态图；动图/GIF 的多帧序列不在当前范围内。图片输出的容器元数据支持程度取决于目标 muxer，未承诺 EXIF 全字段原样保留。
7. **waifu2x 与 GPU**：需要 Vulkan 驱动。32× 超分会产生极大的中间图与显存占用，低显存机器可能出现崩溃或非常慢；可先使用 2×/4× 或开启 CPU 回退。二进制/模型探测在启动时完成，运行中新增模型或替换二进制需要重启服务。
8. **waifu2x 自定义尺寸与 JPEG 质量**：waifu2x 原生只支持整数倍放大，且没有 JPEG 质量参数。因此自定义尺寸会先选满足目标的最小整数倍进行 AI 放大，再由 FFmpeg 用 `scale` 精确输出；JPEG 会先让 waifu2x 输出无损 PNG，再由 FFmpeg 按 `quality` 映射到 `-q:v`。这两类输出会多一次本地 FFmpeg 处理，但中间文件在作业结束后立即删除。自定义目标尺寸受源图 32× 上限约束，超出会返回 400。
9. **同一 Tab 的逐文件拦截**：操作列表是 Tab 内文件操作的并集；提交时按每个文件自己的可用操作检查。类型不兼容的文件不会创建 job，只标记 blocked，其余兼容文件正常处理。总进度只统计已提交的兼容文件，blocked 文件单独计数。
10. **进度语义**：每个 Tab 总进度按文件等权计算，不按文件大小/时长加权；已失败文件算作已结束，blocked 文件不计入分母。waifu2x 当前文件不支持百分比时，总进度只按已完成文件推进。
11. **并发语义**：音频、视频、图片三条 lane 可同时运行；同一 Tab 内仍然严格顺序执行。运行期间禁止上传/删除，避免修改正在消费的输入。页面关闭后已入队 job 会继续执行，但页面无法恢复该批次结果；不提供 ZIP 打包下载。
12. **自动下载与队列顺序**：完成一个文件后由浏览器自动下载，不再显示下载按钮。多文件批次可能触发浏览器的“多文件下载”权限提示，需要允许本页面自动下载。文件队列按“上后下先”渲染：后加入的文件显示在上方，处理从较早的底部文件开始；完成行更新为输出文件名/大小并整行灰显。
13. 只处理第一条音频流（`0:a:0`）；暂不做时间轴编辑、视频画面处理、用户系统、数据库。
14. **加密格式与第三方依赖**：NCM/QMC/KGM/KWM 解密依赖内置 MusicKey CLI（MIT，固定 1.0.0 + SHA-256）。它是较新的第三方项目，若删除二进制，加密上传会被禁用而普通功能不受影响。部分 QMC v2 文件需要 EKey，可通过 `MUSICKEY_EKEY` / `MUSICKEY_EKEY_DB` 提供；本次不做密钥库 UI。
15. **APE 与 OpenCodecs**：APE 由内置 FFmpeg 9.0.2 的 `ape` 解码器处理；`opencodecs` 是 Windows DirectShow 编解码包，不是可被 Node 后端直接调用的 CLI，因此不作为运行时依赖。若遇到 FFmpeg 无法解码的 APE profile，需要再增加外部解码适配层。
16. **解密/提取的转换模式**：只提供目标格式，编码参数使用默认值；需要精确控制码率、采样率、位深时使用 `audio.convert`。APE 等没有可用 FFmpeg muxer 的编码无法 Stream Copy，copy 会自动禁用并默认 convert。加密解密只对上传时识别出的加密扩展名生效；不绕过平台账号或密钥获取。

## 如何新增一个操作

只需要在 `server/src/operations/` 下新增一个文件，导出一个 `Operation` 对象。**不需要改 `index.ts`、`server.ts` 或任何前端文件。**

规则：

1. `id` 必须有命名空间（例如 `audio.speed`）；
2. `category` 取 `audio | video | image | other`，前端会自动分组；
3. `accept` 的扩展名会自动加入上传白名单；
4. 参数用 `ParamSchema` 描述，前端自动渲染；条件显隐用 `showIf`；
5. `outputExt` 返回带点的扩展名；
6. `buildArgs` 返回 argv 数组，最后一项是 `outputPath`；**绝不能拼接 shell 字符串**；
7. 开发和 `tsx watch` 下保存即重启；生产模式重新 `npm run build && npm run start:prod`。
8. 需要非 ffmpeg 的程序时，设置 `binary: 'waifu2x-ncnn-vulkan'`（或其它已在 `binaries.ts` 注册的可选二进制）；JobManager 会复用同一套队列、stderr 与清理。
9. 外部依赖缺失时不要 `throw`：设置 `unavailable: true` 与 `unavailableReason`，让服务正常启动，前端自动置灰卡片。
10. 新增图片操作通常还会用到 `ctx.input.image`；`MediaInfo.kind === 'image'` 时 `audio` 为空，不要把它当作错误。
11. 需要两阶段处理时，声明可选的 `postProcess`（中间扩展名、`needed` 判定与第二阶段 `buildArgs`）。中间文件会自动创建/清理，最后一项仍必须是最终输出路径；示例见 `image.upscale` 的自定义尺寸与 JPEG 质量路径。

下面是验收 8 使用的完整示例 `server/src/operations/audio.speed.ts`（1–2 倍 `atempo` 变速，输出 192kbps MP3）：

```ts
/**
 * audio.speed —— 1–2 倍音频变速。
 *
 * 演示扩展点：
 * - 新操作：只新增本文件，启动时自动注册；
 * - 新参数：speed 由前端自动渲染为数字输入；
 * - 新处理链：buildArgs 里加入 atempo 滤镜。
 */

import type { Operation } from '../types.js';

const operation: Operation = {
  id: 'audio.speed',
  category: 'audio',
  label: '音频变速',
  description: '使用 atempo 滤镜在 1–2 倍之间变速，输出 192kbps MP3。',
  accept: [
    '.mp3',
    '.wav',
    '.m4a',
    '.aac',
    '.flac',
    '.ogg',
    '.opus',
    '.mp4',
    '.mov',
    '.mkv',
  ],

  params: [
    {
      key: 'speed',
      label: '速度倍率',
      type: 'number',
      default: 1.5,
      min: 1,
      max: 2,
      step: 0.05,
      hint: '1.0 为原速，2.0 为两倍速（atempo 范围 1–2）',
    },
  ],

  validate(params, ctx) {
    if (!ctx.input.audio) return '该文件不包含音频流';
    if (params.speed < 1 || params.speed > 2) {
      return '速度倍率必须在 1–2 之间';
    }
    return null;
  },

  outputExt() {
    return '.mp3';
  },

  buildArgs(inputPath, outputPath, params) {
    return [
      '-i',
      inputPath,
      '-vn',
      '-map',
      '0:a:0',
      '-filter:a',
      `atempo=${Number(params.speed)}`,
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      '-progress',
      'pipe:1',
      '-nostats',
      '-y',
      outputPath,
    ];
  },
};

export default operation;
```

新增后重启后端，界面会自动出现「音频变速」卡片；`scripts/extension-acceptance.mjs` 会验证 1.5 倍速输出时长约为源文件的三分之二。该脚本实测时前端 `client/src` 五个文件的 SHA-256 前后完全一致，说明**前端零改动**。

图片操作的扩展示例见 [scripts/fixtures/image.rotate.ts](scripts/fixtures/image.rotate.ts)。验收脚本 `image-acceptance.mjs` 会在验收 9 中把它临时复制为 `server/src/operations/image.rotate.ts`、重新构建并重启，确认「图片」分组自动出现「图片旋转」、可实际旋转 1024×768 为 768×1024，且前端源文件哈希不变；测试结束后自动删除临时文件。


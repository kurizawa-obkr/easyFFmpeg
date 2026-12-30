/**
 * 一键启动器：在同一个 Node 进程内启动后端，健康检查通过后自动打开浏览器。
 *
 * 由根目录 launch.cmd 调用；也可以直接运行：
 *   node scripts/launch.mjs
 *
 * 关键点：服务与启动器处于同一进程。关闭 launch.cmd 窗口或按 Ctrl+C
 * 会结束这个 Node 进程，Express / 正在进行的本地服务也随之关闭，不会残留
 * 子进程占用 6767 端口。
 *
 * 环境变量：
 *   PORT=6767         后端端口
 *   HOST=127.0.0.1    监听地址
 *   NO_OPEN=1         不自动打开浏览器（自动化测试用）
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 6767);
const HOST = process.env.HOST ?? '127.0.0.1';
const OPEN_HOST = HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST;
const URL = `http://${OPEN_HOST}:${PORT}`;
const SERVER_ENTRY = path.join(ROOT, 'server', 'dist', 'server.js');

if (!existsSync(SERVER_ENTRY)) {
  console.error('[launch] 找不到 server/dist/server.js，请先运行 npm run build');
  process.exit(1);
}

console.log(`[launch] 正在启动 easyFFmpeg：${URL}`);

async function waitForServer() {
  const deadline = Date.now() + 30_000;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${URL}/api/health`, {
        signal: AbortSignal.timeout(1200),
      });
      if (response.ok) return;
    } catch {
      // 端口尚未就绪，继续等待。
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  throw new Error('等待服务启动超时（30 秒）');
}

function openBrowser(url) {
  if (process.env.NO_OPEN === '1') {
    console.log('[launch] NO_OPEN=1，跳过自动打开浏览器');
    return;
  }

  let command;
  let args;
  if (process.platform === 'win32') {
    command = 'cmd.exe';
    args = ['/c', 'start', '', url];
  } else if (process.platform === 'darwin') {
    command = 'open';
    args = [url];
  } else {
    command = 'xdg-open';
    args = [url];
  }

  try {
    const opener = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    opener.unref();
    console.log(`[launch] 已在浏览器打开：${url}`);
  } catch (error) {
    console.warn(`[launch] 无法自动打开浏览器，请手动访问 ${url}`, error.message);
  }
}

try {
  // 直接 import 启动 Express：服务与启动器共享同一个进程生命周期。
  const { startServer } = await import(pathToFileURL(SERVER_ENTRY).href);
  await startServer();
  await waitForServer();
  console.log('[launch] 服务已就绪，关闭此窗口或按 Ctrl+C 将停止服务。');
  openBrowser(URL);
} catch (error) {
  console.error(
    `[launch] 启动失败：${error instanceof Error ? error.message : String(error)}`,
  );
  // 如果服务已部分启动，确保进程退出时一并关闭。
  process.exit(1);
}

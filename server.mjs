// MiniMax 视频生成 API 代理 + 历史持久化服务器
// 启动:node server.mjs   (需 Node.js 18+)

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const UPSTREAM = 'https://api.minimaxi.com';

// ============================================================
// 历史持久化:JSON 文件存储 + 写锁
// ============================================================
const DATA_DIR = path.join(__dirname, 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const VIDEO_DIR = path.join(DATA_DIR, 'videos');
const MAX_HISTORY = 1000;

async function ensureDataDir() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(VIDEO_DIR, { recursive: true });
}

// 视频本地路径
const localVideoPath = (fileId) => path.join(VIDEO_DIR, `${fileId}.mp4`);
async function hasLocalVideo(fileId) {
  try { await fsp.access(localVideoPath(fileId)); return true; }
  catch { return false; }
}

// 简单的串行写锁(避免并发写文件)
let writeQueue = Promise.resolve();

async function readHistory() {
  try {
    const raw = await fsp.readFile(HISTORY_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

function writeHistory(items) {
  // 串行化写入,避免并发覆盖
  writeQueue = writeQueue.then(async () => {
    const tmp = HISTORY_FILE + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(items, null, 2), 'utf8');
    await fsp.rename(tmp, HISTORY_FILE);  // 原子替换
  });
  return writeQueue;
}

async function appendOrUpdate(item) {
  if (!item.task_id) throw new Error('缺少 task_id');
  const list = await readHistory();
  const idx = list.findIndex(x => x.task_id === item.task_id);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...item };
  } else {
    list.unshift(item);
  }
  // 限制最大条数
  if (list.length > MAX_HISTORY) list.length = MAX_HISTORY;
  await writeHistory(list);
  return list[idx];
}

async function updateOne(taskId, patch) {
  const list = await readHistory();
  const idx = list.findIndex(x => x.task_id === taskId);
  if (idx < 0) return null;
  list[idx] = { ...list[idx], ...patch };
  await writeHistory(list);
  return list[idx];
}

async function removeOne(taskId, { deleteLocal = true } = {}) {
  const list = await readHistory();
  const target = list.find(x => x.task_id === taskId);
  if (!target) return { ok: false };
  const next = list.filter(x => x.task_id !== taskId);
  await writeHistory(next);

  // 顺便删除本地视频(如果有)
  let localDeleted = false;
  if (deleteLocal && target.file_id) {
    const p = localVideoPath(target.file_id);
    try { await fsp.unlink(p); localDeleted = true; } catch {}
  }

  return { ok: true, localDeleted };
}

async function clearAll({ deleteLocal = true } = {}) {
  let localDeleted = 0;
  if (deleteLocal) {
    const list = await readHistory();
    await Promise.all(list.map(async item => {
      if (item.file_id) {
        try { await fsp.unlink(localVideoPath(item.file_id)); localDeleted++; } catch {}
      }
    }));
  }
  await writeHistory([]);
  return { ok: true, localDeleted };
}

async function mergeImport(items) {
  const list = await readHistory();
  const map = new Map(list.map(x => [x.task_id, x]));
  let added = 0, updated = 0;
  for (const item of items) {
    if (!item.task_id) continue;
    if (map.has(item.task_id)) { Object.assign(map.get(item.task_id), item); updated++; }
    else { map.set(item.task_id, item); added++; }
  }
  const merged = Array.from(map.values())
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, MAX_HISTORY);
  await writeHistory(merged);
  return { added, updated, total: merged.length };
}

// 路由分发:CRUD
async function handleHistory(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);  // ['api', 'history'] 或 ['api', 'history', ':taskId']
  const taskId = parts[2];

  try {
    // GET /api/history — 列出全部(附带 local_saved 标记)
    if (req.method === 'GET' && parts.length === 2) {
      const list = await readHistory();
      // 批量检查本地是否有备份(以及文件大小)
      const items = await Promise.all(list.map(async item => {
        if (item.file_id) {
          const p = localVideoPath(item.file_id);
          try {
            const stat = await fsp.stat(p);
            item.local_saved = true;
            item.local_bytes = stat.size;
          } catch {
            item.local_saved = false;
            item.local_bytes = 0;
          }
        }
        return item;
      }));
      sendJson(res, 200, { items, total: items.length });
      return;
    }

    // POST /api/history — 新增 / 合并
    if (req.method === 'POST' && parts.length === 2) {
      const body = JSON.parse(await readBody(req));
      // 单条 或 批量
      if (Array.isArray(body.items)) {
        const result = await mergeImport(body.items);
        sendJson(res, 200, { ok: true, ...result });
      } else {
        const saved = await appendOrUpdate(body);
        sendJson(res, 201, { ok: true, item: saved });
      }
      return;
    }

    // PATCH /api/history/:taskId — 更新部分字段
    if (req.method === 'PATCH' && taskId) {
      const patch = JSON.parse(await readBody(req));
      const updated = await updateOne(taskId, patch);
      if (!updated) return sendJson(res, 404, { error: 'task_id 不存在' });
      sendJson(res, 200, { ok: true, item: updated });
      return;
    }

    // DELETE /api/history/:taskId — 删除单条(?delete_local=false 保留本地)
    if (req.method === 'DELETE' && taskId) {
      const url = new URL(req.url, 'http://localhost');
      const deleteLocal = url.searchParams.get('delete_local') !== 'false';
      const result = await removeOne(taskId, { deleteLocal });
      sendJson(res, result.ok ? 200 : 404, result);
      return;
    }

    // DELETE /api/history — 清空全部(?delete_local=false 保留本地)
    if (req.method === 'DELETE' && parts.length === 2) {
      const url = new URL(req.url, 'http://localhost');
      const deleteLocal = url.searchParams.get('delete_local') !== 'false';
      const result = await clearAll({ deleteLocal });
      sendJson(res, 200, result);
      return;
    }

    sendJson(res, 405, { error: 'Method Not Allowed' });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

// ============================================================
// 工具
// ============================================================
function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// ============================================================
// API 代理:转发到 MiniMax
// ============================================================
async function proxyRequest(req, res, method) {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: '缺少 X-API-Key 头' }));
  }
  const targetPath = req.url.replace(/^\/api/, '/v1');
  try {
    const init = {
      method,
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    };
    if (method !== 'GET' && method !== 'HEAD') init.body = await readBody(req);

    const upstreamRes = await fetch(UPSTREAM + targetPath, init);
    const ct = upstreamRes.headers.get('content-type') || 'application/json';
    const data = await upstreamRes.text();
    res.writeHead(upstreamRes.status, {
      'Content-Type': ct.includes('video') ? ct : 'application/json',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(data);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
}

// ============================================================
// ============================================================
// 视频流代理(避免 CDN CORS,优先返回本地备份)
// ============================================================
async function streamVideoByFileId(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const fileId = url.searchParams.get('file_id');
  if (!fileId) return sendJson(res, 400, { error: '缺少 file_id' });

  // 1) 优先:本地备份
  const localPath = localVideoPath(fileId);
  if (await hasLocalVideo(fileId)) {
    const stat = await fsp.stat(localPath);
    const range = req.headers.range;
    if (range) {
      // 支持 Range(视频拖动进度)
      const [start, end] = range.replace(/bytes=/, '').split('-').map(Number);
      const chunkEnd = end || (stat.size - 1);
      const stream = fs.createReadStream(localPath, { start, end: chunkEnd });
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${chunkEnd}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkEnd - start + 1,
        'Content-Type': 'video/mp4',
        'Access-Control-Allow-Origin': '*',
      });
      stream.pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': stat.size,
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
      });
      fs.createReadStream(localPath).pipe(res);
    }
    return;
  }

  // 2) 否则:走云端(用 API Key 拿 download_url,流式回传)
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) return sendJson(res, 400, { error: '缺少 X-API-Key 头' });

  try {
    const infoRes = await fetch(`${UPSTREAM}/v1/files/retrieve?file_id=${fileId}`, {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    const info = await infoRes.json();
    const downloadUrl = info.file?.download_url;
    if (!downloadUrl) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: '未获取到 download_url', info }));
    }

    const videoRes = await fetch(downloadUrl);
    if (!videoRes.ok) {
      res.writeHead(videoRes.status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: `下载失败 HTTP ${videoRes.status}` }));
    }

    const headers = {
      'Content-Type': videoRes.headers.get('content-type') || 'video/mp4',
      'Access-Control-Allow-Origin': '*',
    };
    if (videoRes.headers.get('content-length')) headers['Content-Length'] = videoRes.headers.get('content-length');
    if (videoRes.headers.get('accept-ranges')) {
      headers['Accept-Ranges'] = videoRes.headers.get('accept-ranges');
      if (videoRes.headers.get('content-range')) headers['Content-Range'] = videoRes.headers.get('content-range');
    }

    res.writeHead(videoRes.status, headers);
    const reader = videoRes.body.getReader();
    const pump = async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) { res.end(); return; }
        if (!res.write(value)) await new Promise(r => res.once('drain', r));
      }
    };
    pump().catch(() => { try { res.end(); } catch {} });
  } catch (err) {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
}

// ============================================================
// 视频保存到本地(去重,带写锁)
// ============================================================
let saveQueue = Promise.resolve();

async function saveVideoToLocal(fileId, apiKey) {
  return saveQueue = saveQueue.then(async () => {
    // 1) 去重:已有则直接返回
    if (await hasLocalVideo(fileId)) {
      return { ok: true, saved: false, reason: '已存在' };
    }

    // 2) 拿 download_url
    const infoRes = await fetch(`${UPSTREAM}/v1/files/retrieve?file_id=${fileId}`, {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    const info = await infoRes.json();
    if (info.base_resp?.status_code !== 0) {
      return { ok: false, error: info.base_resp?.status_msg || '云端已过期或不可用' };
    }
    const downloadUrl = info.file?.download_url;
    if (!downloadUrl) return { ok: false, error: '无 download_url' };

    // 3) 下载并写入本地(临时文件 + rename 原子替换)
    const videoRes = await fetch(downloadUrl);
    if (!videoRes.ok) return { ok: false, error: `下载失败 HTTP ${videoRes.status}` };

    const buf = Buffer.from(await videoRes.arrayBuffer());
    const target = localVideoPath(fileId);
    const tmp = target + '.tmp';
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, target);

    return { ok: true, saved: true, bytes: buf.length };
  });
}

async function handleSaveVideo(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const m = url.pathname.match(/^\/api\/video_save\/(\d+)$/);
  if (!m) return sendJson(res, 404, { error: '路径错误' });
  const fileId = m[1];
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) return sendJson(res, 400, { error: '缺少 X-API-Key 头' });

  try {
    const result = await saveVideoToLocal(fileId, apiKey);
    sendJson(res, result.ok ? 200 : 400, result);
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

// ============================================================
// 未关联视频(videos 目录里有,但 history.json 里没有的 file_id)
// ============================================================
async function listOrphanVideos() {
  const history = await readHistory();
  const knownIds = new Set(history.map(x => x.file_id).filter(Boolean));

  let files;
  try {
    files = await fsp.readdir(VIDEO_DIR);
  } catch {
    return { items: [], count: 0, total_bytes: 0 };
  }

  const items = [];
  for (const f of files) {
    if (!f.endsWith('.mp4')) continue;
    const fileId = f.replace(/\.mp4$/, '');
    if (knownIds.has(fileId)) continue;
    try {
      const stat = await fsp.stat(path.join(VIDEO_DIR, f));
      items.push({ file_id: fileId, bytes: stat.size, mtime: Math.floor(stat.mtimeMs / 1000) });
    } catch {}
  }
  const total_bytes = items.reduce((s, x) => s + x.bytes, 0);
  return { items, count: items.length, total_bytes };
}

async function cleanOrphanVideos(fileIds /* 可选,不传 = 全部 */) {
  const orphans = await listOrphanVideos();
  const targets = fileIds
    ? orphans.items.filter(x => fileIds.includes(x.file_id))
    : orphans.items;

  let cleaned = 0;
  let bytes = 0;
  for (const item of targets) {
    try {
      await fsp.unlink(localVideoPath(item.file_id));
      cleaned++;
      bytes += item.bytes;
    } catch {}
  }
  return { ok: true, cleaned, bytes };
}

async function handleOrphanVideos(req, res) {
  try {
    if (req.method === 'GET') {
      const result = await listOrphanVideos();
      sendJson(res, 200, result);
      return;
    }
    if (req.method === 'POST' && req.url.endsWith('/clean')) {
      const body = await readBody(req).catch(() => '{}');
      const { file_ids } = JSON.parse(body || '{}');
      const result = await cleanOrphanVideos(file_ids);
      sendJson(res, 200, result);
      return;
    }
    if (req.method === 'DELETE') {
      const result = await cleanOrphanVideos();
      sendJson(res, 200, result);
      return;
    }
    sendJson(res, 405, { error: 'Method Not Allowed' });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}
const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
      'Access-Control-Max-Age': '86400',
    });
    return res.end();
  }

  if (req.url.startsWith('/api/video_stream')) return streamVideoByFileId(req, res);
  if (req.url.startsWith('/api/video_save')) return handleSaveVideo(req, res);
  if (req.url.startsWith('/api/orphan_videos')) return handleOrphanVideos(req, res);
  if (req.url.startsWith('/api/history')) return handleHistory(req, res);
  if (req.url.startsWith('/api/')) return proxyRequest(req, res, req.method);

  // 静态文件
  let filePath = req.url === '/' ? '/index.html' : req.url;
  filePath = path.join(__dirname, 'public', filePath);
  if (!filePath.startsWith(path.join(__dirname, 'public'))) {
    res.writeHead(403); return res.end('Forbidden');
  }
  const ext = path.extname(filePath);
  const mimeMap = {
    '.html': 'text/html; charset=utf-8',
    '.js':   'application/javascript; charset=utf-8',
    '.css':  'text/css; charset=utf-8',
    '.json': 'application/json',
    '.svg':  'image/svg+xml',
  };
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not Found: ' + req.url);
    }
    res.writeHead(200, { 'Content-Type': mimeMap[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

ensureDataDir().then(() => {
  server.listen(PORT, () => {
    console.log('\n🎬 MiniMax 视频生成 Demo 已启动');
    console.log(`📺 打开浏览器访问: http://localhost:${PORT}`);
    console.log(`🔧 代理后端路径: /api/*  ->  ${UPSTREAM}/v1/*`);
    console.log(`💾 历史存储: ${HISTORY_FILE}`);
    console.log(`📹 视频本地: ${VIDEO_DIR}\n`);
  });
});

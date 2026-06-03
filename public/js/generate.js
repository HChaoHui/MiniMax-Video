// generate.js — 视频生成、轮询、加载历史视频、恢复任务、刷新状态

import { state } from './utils.js';
import { History } from './api.js';
import { dialog } from './components.js';
import { showStatus, hideStatus, openVideoModal } from './modal.js';
import { renderHistory } from './history.js';

// ============================================================
// 主流程:生成视频
// ============================================================
export async function generate() {
  const apiKey = document.getElementById('apiKey').value.trim();
  const prompt = document.getElementById('prompt').value.trim();
  const model = document.getElementById('model').value;
  const duration = parseInt(document.getElementById('duration').value);
  const resolution = document.getElementById('resolution').value;

  if (!apiKey) { await dialog.alert({ title: '缺少 API Key', message: '请先填写 API Key' }); return; }
  if (!prompt) { await dialog.alert({ title: '缺少描述', message: '请填写视频描述' }); return; }
  localStorage.setItem('minimax_api_key', apiKey);

  const btn = document.getElementById('generateBtn');
  btn.disabled = true;
  btn.textContent = '生成中...';
  hideStatus();

  let taskId;
  try {
    showStatus('loading', '创建任务中...', `model: ${model}`);
    const body = { model, prompt, duration, resolution, prompt_optimizer: true };
    if (state.currentImage) {
      // API 要求:Data URL 字符串,例如 "data:image/png;base64,..."
      body.first_frame_image = `data:image/${state.currentImage.format};base64,${state.currentImage.base64}`;
    }

    const res = await fetch('/api/video_generation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (data.base_resp?.status_code !== 0) throw new Error(data.base_resp?.status_msg);

    taskId = data.task_id;
    state.currentVideoTaskId = taskId;
    await History.add({ task_id: taskId, prompt, model, duration, resolution, status: 'Queueing', file_id: null, created_at: Date.now() });
    renderHistory();
    showStatus('loading', '排队生成中...', `task_id: ${taskId}`);

    const fileId = await pollTaskStatus(taskId, apiKey);
    await History.update(taskId, { status: 'Success', file_id: fileId, finished_at: Date.now() });
    renderHistory();

    showStatus('loading', '下载视频中...', `file_id: ${fileId}`);
    await downloadAndShowVideo(fileId, apiKey);
    hideStatus();
  } catch (err) {
    if (taskId) await History.update(taskId, { status: 'Failed', error: err.message });
    showStatus('error', '生成失败', err.message);
    console.error(err);
  } finally {
    btn.disabled = false;
    btn.textContent = '开始生成';
  }
}

// ============================================================
// 轮询任务
// ============================================================
async function pollTaskStatus(taskId, apiKey) {
  const start = Date.now();
  const TIMEOUT = 10 * 60 * 1000;
  const INTERVAL = 5000;

  while (Date.now() - start < TIMEOUT) {
    const res = await fetch(`/api/query/video_generation?task_id=${taskId}`, {
      headers: { 'X-API-Key': apiKey },
    });
    const data = await res.json();
    if (data.base_resp?.status_code !== 0) throw new Error(data.base_resp?.status_msg);

    const status = data.status;
    const elapsed = Math.round((Date.now() - start) / 1000);

    if (['Queueing', 'Processing'].includes(status)) {
      await History.update(taskId, { status });
      renderHistory();
    }
    if (status === 'Success') {
      if (!data.file_id) throw new Error('任务成功但未返回 file_id');
      return data.file_id;
    }
    if (status === 'Fail') throw new Error(`生成失败: ${JSON.stringify(data)}`);

    showStatus('loading', `${status} · 已等待 ${elapsed}s`, `task_id: ${taskId}`);
    await new Promise(r => setTimeout(r, INTERVAL));
  }
  throw new Error('轮询超时(超过 10 分钟)');
}

// ============================================================
// 下载并显示视频(走本地代理)
// ============================================================
async function downloadAndShowVideo(fileId, apiKey) {
  const res = await fetch(`/api/video_stream?file_id=${fileId}`, {
    headers: { 'X-API-Key': apiKey },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} - ${await res.text()}`);
  const blob = await res.blob();
  state.currentVideoBlob = blob;
  openVideoModal({
    fileId,
    blob,
    title: '刚刚生成',
    meta: `file_id: ${fileId}`,
  });
}

// ============================================================
// 加载历史视频
// ============================================================
export async function loadHistoryVideo(taskId) {
  const item = state.historyCache.find(x => x.task_id === taskId);
  if (!item || !item.file_id) { await dialog.alert({ title: '无法播放', message: '该任务没有可用的 file_id' }); return; }
  const apiKey = document.getElementById('apiKey').value.trim();
  if (!apiKey) { await dialog.alert({ title: '缺少 API Key', message: '请先填写 API Key' }); return; }
  state.currentVideoTaskId = taskId;
  try {
    showStatus('loading', item.local_saved ? '加载本地视频...' : '加载视频...', `task_id: ${taskId}`);
    const res = await fetch(`/api/video_stream?file_id=${item.file_id}`, {
      headers: { 'X-API-Key': apiKey },
    });
    if (!res.ok) {
      if (!item.local_saved) await History.update(taskId, { cloud_expired: true });
      throw new Error(`HTTP ${res.status}`);
    }
    const blob = await res.blob();
    state.currentVideoBlob = blob;
    hideStatus();
    const source = item.local_saved ? '本地' : '云端';
    openVideoModal({
      fileId: item.file_id,
      blob,
      title: item.prompt || '视频预览',
      meta: `${item.model?.replace('MiniMax-', '')} · ${item.duration}s · ${item.resolution} · ${source}`,
    });
  } catch (err) {
    showStatus('error', '加载失败', err.message);
  }
}

// ============================================================
// 恢复轮询
// ============================================================
export async function resumeTask(taskId) {
  const apiKey = document.getElementById('apiKey').value.trim();
  if (!apiKey) { await dialog.alert({ title: '缺少 API Key', message: '请先填写 API Key' }); return; }
  state.currentVideoTaskId = taskId;
  const btn = document.getElementById('generateBtn');
  btn.disabled = true;
  btn.textContent = '轮询中...';
  try {
    showStatus('loading', '继续轮询...', `task_id: ${taskId}`);
    const fileId = await pollTaskStatus(taskId, apiKey);
    await History.update(taskId, { status: 'Success', file_id: fileId, finished_at: Date.now() });
    renderHistory();
    showStatus('loading', '下载视频中...', `file_id: ${fileId}`);
    await downloadAndShowVideo(fileId, apiKey);
    hideStatus();
  } catch (err) {
    await History.update(taskId, { status: 'Failed', error: err.message });
    showStatus('error', '出错', err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '开始生成';
  }
}

// ============================================================
// 刷新单条 / 全部
// ============================================================
export async function refreshOneTask(taskId) {
  const apiKey = document.getElementById('apiKey').value.trim();
  if (!apiKey) { await dialog.alert({ title: '缺少 API Key', message: '请先填写 API Key' }); return; }
  try {
    const res = await fetch(`/api/query/video_generation?task_id=${taskId}`, {
      headers: { 'X-API-Key': apiKey },
    });
    const data = await res.json();
    if (data.base_resp?.status_code !== 0) throw new Error(data.base_resp?.status_msg);
    const patch = { status: data.status };
    if (data.file_id) patch.file_id = data.file_id;
    if (data.status === 'Success') {
      patch.finished_at = Date.now();
      patch.cloud_expired = false;
    }
    await History.update(taskId, patch);
    renderHistory();
    if (data.status === 'Success' && data.file_id) {
      saveToLocal(data.file_id, apiKey);
    }
  } catch (err) {
    const item = state.historyCache.find(x => x.task_id === taskId);
    if (item && item.status === 'Success' && !item.local_saved) {
      await History.update(taskId, { cloud_expired: true });
    }
    await dialog.alert({ title: '查询失败', message: err.message });
  }
}

export async function refreshAllHistory() {
  const apiKey = document.getElementById('apiKey').value.trim();
  if (!apiKey) { await dialog.alert({ title: '缺少 API Key', message: '请先填写 API Key' }); return; }
  const list = state.historyCache;
  if (list.length === 0) return;
  showStatus('loading', '刷新历史状态...', `共 ${list.length} 条`);

  const toSaveLocal = [];
  const queue = [...list];
  const CONCURRENCY = 3;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const item = queue.shift();
      try {
        const res = await fetch(`/api/query/video_generation?task_id=${item.task_id}`, {
          headers: { 'X-API-Key': apiKey },
        });
        const data = await res.json();
        if (data.base_resp?.status_code === 0) {
          const patch = { status: data.status };
          if (data.file_id) patch.file_id = data.file_id;
          if (data.status === 'Success') {
            patch.finished_at = Date.now();
            patch.cloud_expired = false;
          }
          await History.update(item.task_id, patch);
          if (data.status === 'Success' && data.file_id && !item.local_saved) {
            toSaveLocal.push(data.file_id);
          }
        }
      } catch {
        if (item.status === 'Success' && !item.local_saved) {
          await History.update(item.task_id, { cloud_expired: true });
        }
      }
    }
  }));

  if (toSaveLocal.length > 0) {
    showStatus('loading', '保存到本地...', `${toSaveLocal.length} 个视频`);
    await Promise.allSettled(toSaveLocal.map(fid => saveToLocal(fid, apiKey)));
  }

  hideStatus();
  await History.load();
  renderHistory();
  if (typeof window.loadOrphanCount === 'function') await window.loadOrphanCount();
}

// 保存到本地(后台静默)
async function saveToLocal(fileId, apiKey) {
  try {
    const res = await fetch(`/api/video_save/${fileId}`, {
      method: 'POST',
      headers: { 'X-API-Key': apiKey },
    });
    const data = await res.json();
    if (data.ok && data.saved) {
      await History.load();
      renderHistory();
    }
  } catch (e) { /* 静默失败 */ }
}

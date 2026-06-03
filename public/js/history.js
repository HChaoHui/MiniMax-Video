// history.js — 历史列表的渲染、CRUD 操作、导入/导出、孤儿计数

import { state, escapeHtml, formatBytes, timestamp } from './utils.js';
import { History } from './api.js';
import { dialog } from './components.js';
import { showStatus, hideStatus } from './modal.js';

// ============================================================
// 渲染历史列表
// ============================================================
export function renderHistory() {
  const list = state.historyCache;
  const container = document.getElementById('historyList');
  document.getElementById('historyCount').textContent = list.length ? `(共 ${list.length} 条)` : '';

  if (list.length === 0) {
    container.innerHTML = '<div class="empty">还没有历史任务</div>';
    return;
  }

  container.innerHTML = list.map(item => {
    const status = (item.status || 'Unknown').toLowerCase();
    const isDone = status === 'success' && item.file_id;
    const canResume = ['queue', 'queueing', 'processing'].includes(status);
    const isExpired = !!item.cloud_expired;
    const isLocal = !!item.local_saved;
    const time = new Date(item.created_at).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

    return `
      <div class="history-item">
        <div class="history-thumb">
          ${isDone
            ? `<video data-task="${item.task_id}" muted preload="metadata"></video>`
            : '<span>VIDEO</span>'}
        </div>
        <div class="history-info">
          <div class="history-prompt" title="${escapeHtml(item.prompt || '')}">${escapeHtml(item.prompt || '(无描述)')}</div>
          <div class="history-meta">
            ${[
              `<span>${escapeHtml(item.status || 'Unknown')}</span>`,
              isLocal ? '<span class="badge-mini local" title="已保存到本地,可永久播放"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>本地</span>' : '',
              isExpired ? '<span class="badge-mini expired" title="云端文件已过期,无法重新下载"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>云端已过期</span>' : '',
              item.model ? `<span>${escapeHtml(item.model.replace('MiniMax-', ''))}</span>` : '',
              (item.duration || item.resolution) ? `<span>${item.duration || ''}s${item.duration && item.resolution ? ' · ' : ''}${item.resolution || ''}</span>` : '',
              `<span>${time}</span>`,
            ].filter(Boolean).join('<span class="sep">·</span>')}
          </div>
        </div>
        <div class="history-actions">
          ${isDone ? `<button class="btn btn-secondary btn-xs" onclick="loadHistoryVideo('${item.task_id}')">播放</button>` : ''}
          ${canResume ? `<button class="btn btn-secondary btn-xs" onclick="resumeTask('${item.task_id}')">继续</button>` : ''}
          <button class="btn btn-ghost btn-xs" onclick="refreshOneTask('${item.task_id}')">刷新</button>
          <button class="btn btn-ghost btn-xs btn-danger" onclick="removeHistoryItem('${item.task_id}')">删除</button>
        </div>
      </div>
    `;
  }).join('');

  // 缩略图懒加载
  list.filter(i => i.status === 'Success' && i.file_id).forEach(item => {
    const vid = container.querySelector(`video[data-task="${item.task_id}"]`);
    if (vid && !vid.src) {
      const apiKey = document.getElementById('apiKey').value.trim();
      if (apiKey) {
        vid.src = `/api/video_stream?file_id=${item.file_id}#t=1`;
      }
    }
  });
}

// ============================================================
// 渲染后渲染列表(已通过回调外部调)
// ============================================================
export function refreshHistoryView() {
  renderHistory();
}

// ============================================================
// 删除(带二次确认 + 是否删本地)
// ============================================================
export async function removeHistoryItem(taskId) {
  const item = state.historyCache.find(x => x.task_id === taskId);
  const label = item?.prompt ? `"${item.prompt.slice(0, 20)}${item.prompt.length > 20 ? '…' : ''}"` : '该任务';
  const hasLocal = !!item?.local_saved;
  const localSize = hasLocal ? formatBytes(item?.local_bytes || 0) : '';

  const message = `
    <div>删除历史 ${label}?</div>
    <div style="color:#999;font-size:12px;margin-top:4px">不影响云端已生成的视频</div>
    ${hasLocal ? `
      <label class="dlg-checkbox">
        <input type="checkbox" id="dlgDelLocal" checked>
        同时删除本地缓存 <span style="color:#999">(${localSize})</span>
      </label>
    ` : ''}
  `;
  const ok = await dialog.confirm({
    title: '确认删除',
    message,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  const deleteLocal = !hasLocal || document.getElementById('dlgDelLocal')?.checked !== false;

  const prev = state.historyCache;
  state.historyCache = state.historyCache.filter(x => x.task_id !== taskId);
  renderHistory();
  try {
    const res = await fetch(`/api/history/${taskId}?delete_local=${deleteLocal}`, { method: 'DELETE' });
    if (!res.ok) { state.historyCache = prev; renderHistory(); }
  } catch (e) {
    state.historyCache = prev; renderHistory();
  }
  if (typeof window.loadOrphanCount === 'function') await window.loadOrphanCount();
}

// ============================================================
// 清空全部
// ============================================================
export async function clearAllHistory() {
  const count = state.historyCache.length;
  if (count === 0) {
    await dialog.alert({ title: '提示', message: '历史已经是空的' });
    return;
  }
  const localCount = state.historyCache.filter(x => x.local_saved).length;
  const localSize = formatBytes(state.historyCache.reduce((s, x) => s + (x.local_bytes || 0), 0));

  const message = `
    <div>确认清空全部 <b>${count}</b> 条历史任务?</div>
    <div style="color:#999;font-size:12px;margin-top:4px">不影响云端已生成的视频,操作不可撤销</div>
    ${localCount > 0 ? `
      <label class="dlg-checkbox">
        <input type="checkbox" id="dlgDelLocalAll" checked>
        同时删除全部本地缓存 <span style="color:#999">(${localCount} 个 / ${localSize})</span>
      </label>
    ` : ''}
  `;
  const ok = await dialog.confirm({
    title: '清空历史',
    message,
    confirmText: '清空',
    danger: true,
  });
  if (!ok) return;
  const deleteLocal = localCount === 0 || document.getElementById('dlgDelLocalAll')?.checked !== false;

  const prev = state.historyCache;
  state.historyCache = [];
  renderHistory();
  try {
    const url = `/api/history${deleteLocal ? '' : '?delete_local=false'}`;
    await fetch(url, { method: 'DELETE' });
  } catch (e) {
    state.historyCache = prev; renderHistory();
  }
  if (typeof window.loadOrphanCount === 'function') await window.loadOrphanCount();
}

// ============================================================
// 导出 / 导入
// ============================================================
function downloadFile(content, filename, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportJSON() {
  document.getElementById('historyMenu').classList.remove('show');
  const list = state.historyCache;
  if (list.length === 0) {
    dialog.alert({ title: '提示', message: '历史为空,没有可导出的数据' });
    return;
  }
  const payload = {
    version: 1,
    exported_at: new Date().toISOString(),
    count: list.length,
    items: list,
  };
  downloadFile(
    JSON.stringify(payload, null, 2),
    `minimax-history-${timestamp()}.json`,
    'application/json'
  );
}

export function exportCSV() {
  document.getElementById('historyMenu').classList.remove('show');
  const list = state.historyCache;
  if (list.length === 0) {
    dialog.alert({ title: '提示', message: '历史为空,没有可导出的数据' });
    return;
  }
  const headers = ['task_id', 'status', 'prompt', 'model', 'duration', 'resolution', 'file_id', 'created_at', 'finished_at', 'error'];
  const escapeCsv = v => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [headers.join(',')];
  for (const item of list) {
    rows.push(headers.map(h => escapeCsv(item[h])).join(','));
  }
  downloadFile(
    '\uFEFF' + rows.join('\n'),
    `minimax-history-${timestamp()}.csv`,
    'text/csv;charset=utf-8'
  );
}

export async function importJSON(event) {
  document.getElementById('historyMenu').classList.remove('show');
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';

  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const items = Array.isArray(data) ? data : data.items;
    if (!Array.isArray(items)) throw new Error('文件格式错误:缺少 items 数组');

    const result = await History.import(items);
    renderHistory();  // 导入后立即刷新列表
    if (typeof window.loadOrphanCount === 'function') await window.loadOrphanCount();
    await dialog.alert({
      title: '导入完成',
      message: `新增 <b>${result.added}</b> 条,更新 <b>${result.updated}</b> 条,共 <b>${result.total}</b> 条`,
    });
  } catch (err) {
    await dialog.alert({ title: '导入失败', message: err.message });
  }
}

// ============================================================
// 孤儿计数(给历史菜单用)
// ============================================================
export async function loadOrphanCount() {
  try {
    const res = await fetch('/api/orphan_videos');
    const data = await res.json();
    state.orphanCount = data.count || 0;
    updateOrphanMenu();
  } catch {}
}

function updateOrphanMenu() {
  const item = document.getElementById('menuCleanOrphan');
  if (!item) return;
  if (state.orphanCount > 0) {
    item.innerHTML = `清理未关联视频 <span style="color:#b91c1c;margin-left:auto">${state.orphanCount}</span>`;
    item.style.opacity = '1';
  } else {
    item.innerHTML = '清理未关联视频 <span style="color:#bbb;margin-left:auto">0</span>';
    item.style.opacity = '0.5';
  }
}

// ============================================================
// 菜单控制
// ============================================================
export function toggleMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('historyMenu');
  menu.classList.toggle('show');
}

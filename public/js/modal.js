// modal.js — 弹窗组件(视频播放、清理未关联视频)

import { state, escapeHtml, formatBytes } from './utils.js';
import { dialog } from './components.js';

// ============================================================
// 视频播放弹窗
// ============================================================
let videoModalBlobUrl = null;

export function openVideoModal({ fileId, blob, title, meta }) {
  if (videoModalBlobUrl) { URL.revokeObjectURL(videoModalBlobUrl); videoModalBlobUrl = null; }
  const url = URL.createObjectURL(blob);
  videoModalBlobUrl = url;
  document.getElementById('modalVideo').src = url;
  document.getElementById('modalTitle').textContent = title || '视频预览';
  document.getElementById('modalMeta').textContent = meta || '';
  document.getElementById('modalFileId').textContent = fileId ? `file_id: ${fileId}` : '';
  document.getElementById('videoModal').classList.add('show');
  const v = document.getElementById('modalVideo');
  v.play().catch(() => {});
  document.getElementById('modalDownloadBtn').onclick = () => downloadBlob(blob, fileId);
}

export function closeVideoModal() {
  document.getElementById('videoModal').classList.remove('show');
  const v = document.getElementById('modalVideo');
  v.pause();
  v.removeAttribute('src');
  v.load();
  if (videoModalBlobUrl) { URL.revokeObjectURL(videoModalBlobUrl); videoModalBlobUrl = null; }
}

export function onVideoModalBackdrop(e) {
  if (e.target.id === 'videoModal') closeVideoModal();
}

function downloadBlob(blob, fileId) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `minimax_${fileId || Date.now()}.mp4`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================
// 清理未关联视频(列表弹窗)
// ============================================================
export async function openCleanOrphanModal() {
  document.getElementById('historyMenu').classList.remove('show');
  try {
    const res = await fetch('/api/orphan_videos');
    const data = await res.json();
    if (data.count === 0) {
      await dialog.alert({ title: '无需清理', message: '没有未关联的视频文件' });
      return;
    }
    renderCleanOrphanList(data);
    document.getElementById('cleanOrphanModal').classList.add('show');
  } catch (err) {
    await dialog.alert({ title: '加载失败', message: err.message });
  }
}

function renderCleanOrphanList(data) {
  state.orphanSelection = new Set(data.items.map(x => x.file_id));

  document.getElementById('cleanOrphanMeta').textContent =
    `共 ${data.count} 个 / ${formatBytes(data.total_bytes)}`;

  const list = document.getElementById('cleanOrphanList');
  if (data.items.length === 0) {
    list.innerHTML = '<div class="orphan-empty">没有未关联的视频文件</div>';
    return;
  }
  const sorted = [...data.items].sort((a, b) => b.bytes - a.bytes);
  list.innerHTML = sorted.map(item => `
    <label class="orphan-item selected" data-fid="${escapeHtml(item.file_id)}" onclick="onOrphanItemClick(event, '${escapeHtml(item.file_id)}')">
      <input type="checkbox" checked onchange="onOrphanToggle(this)">
      <div class="orphan-info">
        <div class="orphan-fid">file_id: ${escapeHtml(item.file_id)}</div>
        <div class="orphan-meta">${formatBytes(item.bytes)} · 修改于 ${new Date(item.mtime * 1000).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</div>
      </div>
    </label>
  `).join('');
  updateCleanButton();
}

export function onOrphanItemClick(event, fid) {
  if (event.target.tagName === 'INPUT') return;
  const cb = document.querySelector(`.orphan-item[data-fid="${CSS.escape(fid)}"] input`);
  if (cb) {
    cb.checked = !cb.checked;
    onOrphanToggle(cb);
  }
}

export function onOrphanToggle(cb) {
  const item = cb.closest('.orphan-item');
  const fid = item.dataset.fid;
  if (cb.checked) {
    state.orphanSelection.add(fid);
    item.classList.add('selected');
  } else {
    state.orphanSelection.delete(fid);
    item.classList.remove('selected');
  }
  updateCleanButton();
}

export function toggleAllOrphans() {
  const items = document.querySelectorAll('.orphan-item');
  const allChecked = Array.from(items).every(i => i.querySelector('input').checked);
  items.forEach(item => {
    const cb = item.querySelector('input');
    cb.checked = !allChecked;
    item.classList.toggle('selected', !allChecked);
    const fid = item.dataset.fid;
    if (!allChecked) state.orphanSelection.add(fid);
    else state.orphanSelection.delete(fid);
  });
  updateCleanButton();
}

function updateCleanButton() {
  const btn = document.getElementById('cleanOrphanConfirm');
  const n = state.orphanSelection.size;
  btn.textContent = `清理 ${n} 个`;
  btn.disabled = n === 0;
}

export async function confirmCleanOrphans() {
  const fids = Array.from(state.orphanSelection);
  if (fids.length === 0) return;
  closeCleanOrphanModal();
  showStatus('loading', '清理中...', `${fids.length} 个文件`);
  try {
    const res = await fetch('/api/orphan_videos/clean', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_ids: fids }),
    });
    const result = await res.json();
    hideStatus();
    await dialog.alert({
      title: '清理完成',
      message: `已删除 <b>${result.cleaned}</b> 个文件,释放 ${formatBytes(result.bytes)} 空间`,
    });
    if (typeof window.loadOrphanCount === 'function') window.loadOrphanCount();
  } catch (err) {
    hideStatus();
    await dialog.alert({ title: '清理失败', message: err.message });
  }
}

export function closeCleanOrphanModal() {
  document.getElementById('cleanOrphanModal').classList.remove('show');
}

export function onCleanOrphanBackdrop(e) {
  if (e.target.id === 'cleanOrphanModal') closeCleanOrphanModal();
}

// 状态条(共享)
export function showStatus(type, title, meta = '') {
  const box = document.getElementById('statusBox');
  box.className = 'status show ' + (type === 'error' ? 'error' : type === 'success' ? 'success' : '');
  const spinner = type === 'loading' ? '<span class="spinner"></span>' : '';
  document.getElementById('statusTitle').innerHTML = spinner + title;
  document.getElementById('statusMeta').textContent = meta;
}
export function hideStatus() { document.getElementById('statusBox').classList.remove('show'); }

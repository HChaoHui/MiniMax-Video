// main.js — 入口、初始化、表单交互、全局对象挂载

import { state } from './utils.js';
import { History, migrateFromLocalStorage } from './api.js';
import { enhanceSelect, dialog, onDialogBackdrop } from './components.js';
import {
  showStatus, hideStatus,
  openVideoModal, closeVideoModal, onVideoModalBackdrop,
  openCleanOrphanModal, closeCleanOrphanModal, onCleanOrphanBackdrop,
  onOrphanItemClick, onOrphanToggle, toggleAllOrphans, confirmCleanOrphans,
} from './modal.js';
import {
  renderHistory, removeHistoryItem, clearAllHistory,
  exportJSON, exportCSV, importJSON, loadOrphanCount, toggleMenu,
} from './history.js';
import {
  generate, loadHistoryVideo, resumeTask, refreshOneTask, refreshAllHistory,
} from './generate.js';

// ============================================================
// 把 ES module 挂到 window,让 HTML 内联 onclick 能用
// ============================================================
Object.assign(window, {
  History, dialog, state,
  generate, loadHistoryVideo, resumeTask, refreshOneTask, refreshAllHistory,
  removeHistoryItem, clearAllHistory,
  exportJSON, exportCSV, importJSON, loadOrphanCount, toggleMenu,
  enhanceSelect, renderHistory,
  openVideoModal, closeVideoModal, onVideoModalBackdrop, onDialogBackdrop,
  openCleanOrphanModal, closeCleanOrphanModal, onCleanOrphanBackdrop,
  onOrphanItemClick, onOrphanToggle, toggleAllOrphans, confirmCleanOrphans,
});

// ============================================================
// API Key 显示切换
// ============================================================
window.toggleKey = function () {
  const input = document.getElementById('apiKey');
  const btn = document.getElementById('toggleKeyBtn');
  if (input.type === 'password') { input.type = 'text'; btn.textContent = '隐藏'; }
  else { input.type = 'password'; btn.textContent = '显示'; }
};

// ============================================================
// 预设 prompt
// ============================================================
window.usePreset = function (el) {
  document.getElementById('prompt').value = el.textContent;
};

// ============================================================
// 图片上传 + 拖拽
// ============================================================
function handleImage(event) {
  const file = (event.target.files || event.dataTransfer.files)[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) { dialog.alert({ title: '文件类型错误', message: '请上传图片文件' }); return; }
  if (file.size > 5 * 1024 * 1024) { dialog.alert({ title: '文件过大', message: '图片不能超过 5MB' }); return; }
  // 提取格式:image/jpeg → jpeg, image/png → png
  const format = (file.type.split('/')[1] || 'jpeg').replace('jpg', 'jpeg');
  const reader = new FileReader();
  reader.onload = e => {
    state.currentImage = { base64: e.target.result.split(',')[1], format };
    const img = document.getElementById('imagePreview');
    img.src = e.target.result;
    img.style.display = 'block';
    document.getElementById('uploadHint').style.display = 'none';
    document.getElementById('uploadArea').classList.add('has-image');
    const sel = document.getElementById('model');
    if (!sel.value.includes('Fast')) sel.value = 'MiniMax-Hailuo-2.3-Fast';
  };
  reader.readAsDataURL(file);
}
window.handleImage = handleImage;

// 拖拽上传事件绑定
['dragenter', 'dragover'].forEach(ev => {
  document.getElementById('uploadArea').addEventListener(ev, e => {
    e.preventDefault();
    e.currentTarget.classList.add('drag-over');
  });
});
['dragleave', 'drop'].forEach(ev => {
  document.getElementById('uploadArea').addEventListener(ev, e => {
    e.preventDefault();
    e.currentTarget.classList.remove('drag-over');
  });
});
document.getElementById('uploadArea').addEventListener('drop', e => {
  handleImage({ target: { files: e.dataTransfer.files } });
});

// ============================================================
// 全局事件
// ============================================================
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (document.getElementById('videoModal').classList.contains('show')) closeVideoModal();
  else if (document.getElementById('cleanOrphanModal').classList.contains('show')) closeCleanOrphanModal();
  else if (document.getElementById('dialogBackdrop').classList.contains('show')) dialog.cancel();
});

document.addEventListener('click', () => {
  document.getElementById('historyMenu')?.classList.remove('show');
});

// ============================================================
// 入口
// ============================================================
window.addEventListener('DOMContentLoaded', async () => {
  // 1. 增强所有 select
  document.querySelectorAll('select').forEach(enhanceSelect);

  // 2. 恢复 API Key
  const saved = localStorage.getItem('minimax_api_key');
  if (saved) document.getElementById('apiKey').value = saved;

  // 3. 迁移旧 localStorage → 后端
  await migrateFromLocalStorage();

  // 4. 加载历史
  try {
    await History.load();
  } catch (e) {
    console.error('加载历史失败:', e);
  }
  renderHistory();

  // 5. 加载孤儿计数(更新菜单)
  await loadOrphanCount();
});

// utils.js — 工具函数 + 全局状态

export const HISTORY_KEY = 'minimax_video_history';

// 全局状态(其他模块共享)
export const state = {
  historyCache: [],
  orphanCount: 0,
  currentImage: null,  // { base64, format } | null
  currentVideoBlob: null,
  currentVideoTaskId: null,
  orphanSelection: new Set(),  // 清理弹窗里选中的 file_id
};

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

export function formatBytes(bytes) {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return `${bytes.toFixed(bytes >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function timestamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

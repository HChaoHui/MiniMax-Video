// api.js — 后端 API 客户端(History 对象 + 历史迁移)

import { HISTORY_KEY, state } from './utils.js';

export const History = {
  // 拉取最新列表(并刷新缓存)
  async load() {
    const res = await fetch('/api/history');
    const data = await res.json();
    state.historyCache = data.items || [];
    return state.historyCache;
  },
  get: () => state.historyCache,

  async add(item) {
    const res = await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
    });
    const data = await res.json();
    if (!data.ok) throw new Error('保存失败');
    await History.load();
  },

  async update(taskId, patch) {
    // 乐观更新:先改本地,失败再回滚
    const idx = state.historyCache.findIndex(x => x.task_id === taskId);
    const prev = idx >= 0 ? { ...state.historyCache[idx] } : null;
    if (idx >= 0) {
      state.historyCache[idx] = { ...state.historyCache[idx], ...patch };
    }
    try {
      const res = await fetch(`/api/history/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok && prev) {
        state.historyCache[idx] = prev;
      }
    } catch (e) {
      if (prev) state.historyCache[idx] = prev;
    }
  },

  async remove(taskId) {
    const prev = state.historyCache;
    state.historyCache = state.historyCache.filter(x => x.task_id !== taskId);
    try {
      const res = await fetch(`/api/history/${taskId}`, { method: 'DELETE' });
      if (!res.ok) state.historyCache = prev;
    } catch (e) {
      state.historyCache = prev;
    }
  },

  async clear() {
    const prev = state.historyCache;
    state.historyCache = [];
    try {
      await fetch('/api/history', { method: 'DELETE' });
    } catch (e) {
      state.historyCache = prev;
    }
  },

  async import(items) {
    const res = await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    const data = await res.json();
    await History.load();
    return data;
  },
};

// 一次性迁移:旧 localStorage 数据 → 后端
export async function migrateFromLocalStorage() {
  try {
    const old = localStorage.getItem(HISTORY_KEY);
    if (!old) return;
    const items = JSON.parse(old);
    if (!Array.isArray(items) || items.length === 0) {
      localStorage.removeItem(HISTORY_KEY);
      return;
    }
    const cur = await History.load();
    if (cur.length > 0) {
      const result = await History.import(items);
      console.log(`[迁移] 合并 ${items.length} 条:新增 ${result.added},更新 ${result.updated}`);
    } else {
      const result = await History.import(items);
      console.log(`[迁移] 导入 ${result.added} 条到后端`);
    }
    localStorage.removeItem(HISTORY_KEY);
  } catch (e) {
    console.warn('迁移失败(忽略):', e.message);
  }
}

// components.js — 自定义 UI 组件(下拉 + 通用对话框)

// ============================================================
// 自定义下拉选择器(替换原生 <select> UI,select 留作数据源)
// ============================================================
export function enhanceSelect(sel) {
  sel.classList.add('cs-source');

  const wrap = document.createElement('div');
  wrap.className = 'cs';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'cs-trigger';
  trigger.innerHTML = `
    <span class="cs-label"></span>
    <span class="cs-arrow-wrap">
      <svg class="cs-arrow" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
    </span>
  `;

  const menu = document.createElement('ul');
  menu.className = 'cs-menu';
  menu.setAttribute('role', 'listbox');

  Array.from(sel.options).forEach(opt => {
    const li = document.createElement('li');
    li.className = 'cs-option';
    li.setAttribute('role', 'option');
    li.dataset.value = opt.value;
    li.dataset.index = Array.from(sel.options).indexOf(opt);
    li.textContent = opt.textContent;
    if (opt.disabled) li.classList.add('disabled');
    menu.appendChild(li);
  });

  wrap.appendChild(trigger);
  wrap.appendChild(menu);
  sel.parentNode.insertBefore(wrap, sel);

  const syncUI = () => {
    const opt = sel.options[sel.selectedIndex];
    if (!opt) return;
    trigger.querySelector('.cs-label').textContent = opt.textContent;
    menu.querySelectorAll('.cs-option').forEach(li => {
      li.classList.toggle('selected', li.dataset.value === sel.value);
    });
  };
  syncUI();

  // 重写 value 的 setter,让 sel.value = 'x' 也能自动同步 UI
  const proto = Object.getPrototypeOf(sel);
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  Object.defineProperty(sel, 'value', {
    get() { return desc.get.call(this); },
    set(v) {
      desc.set.call(this, v);
      syncUI();
    },
    configurable: true,
  });

  trigger.addEventListener('click', e => {
    e.stopPropagation();
    document.querySelectorAll('.cs.open').forEach(c => { if (c !== wrap) c.classList.remove('open'); });
    wrap.classList.toggle('open');
  });

  menu.addEventListener('click', e => {
    const li = e.target.closest('.cs-option');
    if (!li || li.classList.contains('disabled')) return;
    sel.value = li.dataset.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    wrap.classList.remove('open');
  });

  menu.addEventListener('mousemove', e => {
    const li = e.target.closest('.cs-option');
    if (!li) return;
    menu.querySelectorAll('.cs-option.active').forEach(x => x.classList.remove('active'));
    li.classList.add('active');
  });

  wrap.addEventListener('keydown', e => {
    if (!wrap.classList.contains('open') && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      wrap.classList.add('open');
      return;
    }
    if (!wrap.classList.contains('open')) return;
    if (e.key === 'Escape') { wrap.classList.remove('open'); trigger.blur(); }
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const i = Math.min(sel.selectedIndex + 1, sel.options.length - 1);
      sel.value = sel.options[i].value;
    }
    else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const i = Math.max(sel.selectedIndex - 1, 0);
      sel.value = sel.options[i].value;
    }
    else if (e.key === 'Enter') { e.preventDefault(); wrap.classList.remove('open'); }
  });
  trigger.setAttribute('tabindex', '0');

  document.addEventListener('click', e => {
    if (!wrap.contains(e.target)) wrap.classList.remove('open');
  });
}

// ============================================================
// 通用对话框(替换原生 alert/confirm)
// ============================================================
export const dialog = (() => {
  let resolver = null;
  const $title = () => document.getElementById('dialogTitle');
  const $msg = () => document.getElementById('dialogMessage');
  const $cancel = () => document.getElementById('dialogCancelBtn');
  const $confirm = () => document.getElementById('dialogConfirmBtn');
  const $backdrop = () => document.getElementById('dialogBackdrop');

  function close(result) {
    $backdrop().classList.remove('show');
    if (resolver) { resolver(result); resolver = null; }
  }

  function show({ title, message, confirmText = '确认', cancelText, danger = false, hideCancel = false }) {
    return new Promise(resolve => {
      resolver = resolve;
      $title().textContent = title || '提示';
      $msg().innerHTML = message || '';
      const c = $confirm(), k = $cancel();
      c.textContent = confirmText;
      c.classList.toggle('dialog-confirm-danger', !!danger);
      k.textContent = cancelText || '取消';
      k.style.display = hideCancel ? 'none' : '';
      $backdrop().classList.add('show');
      setTimeout(() => c.focus(), 50);
    });
  }

  return {
    confirm(opts) { return show(opts); },
    alert(opts) { return show({ ...opts, hideCancel: true, confirmText: opts.confirmText || '知道了' }); },
    ok() { close(true); },
    cancel() { close(false); },
  };
})();

export function onDialogBackdrop(e) {
  if (e.target.id === 'dialogBackdrop') dialog.cancel();
}

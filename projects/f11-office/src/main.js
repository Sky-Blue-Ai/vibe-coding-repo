import { createSpace } from './sdk/createSpace.js';
import { cleanVisitorName, visitorNameLimit } from './visitor.js';

// 页面入口只负责表单：校验姓名 → 隐藏入口 → 在 #office 容器里创建场景。
// 3D / 联机 / 场景切换 / 清理全部由 createSpace 管理，宿主可随时 destroy。
const entry = document.querySelector('#entry');
const office = document.querySelector('#office');
const form = document.querySelector('#visitor-form');
const nameInput = document.querySelector('#visitor-name');
const nameError = document.querySelector('#name-error');

let space = null;

nameInput.addEventListener('input', () => {
  nameInput.removeAttribute('aria-invalid');
  nameError.hidden = true;
});

form.addEventListener('submit', event => {
  event.preventDefault();
  const name = cleanVisitorName(nameInput.value);
  if (!name || Array.from(name).length > visitorNameLimit) {
    nameError.textContent = name ? `姓名最多 ${visitorNameLimit} 个字符。` : '请填写访客姓名。';
    nameError.hidden = false;
    nameInput.setAttribute('aria-invalid', 'true');
    nameInput.focus();
    return;
  }

  entry.hidden = true;
  office.hidden = false;
  // 表单只会提交一次；保留 destroy 以免宿主重复进入时叠加实例。
  space?.destroy();
  space = createSpace(office, { name });
});
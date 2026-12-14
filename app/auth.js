// 登入／註冊／選公司（雲端模式）。完成後回傳 companyId。
import * as cloud from './cloud.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function shell(inner) {
  let el = document.getElementById('auth');
  if (!el) { el = document.createElement('div'); el.id = 'auth'; document.body.append(el); }
  document.body.classList.add('auth-on');
  el.innerHTML = `<div class="auth-card">
    <div class="auth-brand"><img src="art/logo_hr.png" alt="" onerror="this.remove()"><div><b>小店人資</b><small>排班・打卡・算薪水，勞基法自動算好</small></div></div>
    ${inner}
    <p class="auth-err" id="authErr"></p>
  </div><div class="auth-art"><img src="art/hero_login.png" alt="" onerror="this.remove()"></div>`;
  return el;
}
const $ = (s) => document.querySelector(s);
const err = (m) => { $('#authErr').textContent = m || ''; };
const busy = (btn, on) => { btn.disabled = on; btn.dataset.t ||= btn.textContent; btn.textContent = on ? '請稍候…' : btn.dataset.t; };
export function closeAuth() { document.getElementById('auth')?.remove(); document.body.classList.remove('auth-on'); }

function loginView(resolve, mode = 'login') {
  const signup = mode === 'signup';
  shell(`<h1>${signup ? '免費註冊' : '登入'}</h1>
    <form id="af" class="auth-form">
      <label class="f">Email<input id="ae" type="email" autocomplete="email" required></label>
      <label class="f">密碼${signup ? '（至少 8 個字）' : ''}<input id="ap" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="${signup ? 8 : 1}" required></label>
      <button class="btn pri big" id="ab">${signup ? '註冊' : '登入'}</button>
    </form>
    <div class="auth-links">${signup ? '<a href="#" id="toLogin">已經有帳號？登入</a>' : '<a href="#" id="toSignup">還沒有帳號？免費註冊（3 人以下免費）</a><a href="#" id="forgot">忘記密碼</a>'}</div>`);
  $('#toLogin')?.addEventListener('click', (e) => { e.preventDefault(); loginView(resolve, 'login'); });
  $('#toSignup')?.addEventListener('click', (e) => { e.preventDefault(); loginView(resolve, 'signup'); });
  $('#forgot')?.addEventListener('click', async (e) => {
    e.preventDefault();
    const email = $('#ae').value.trim();
    if (!email) return err('先填 Email，再按忘記密碼');
    try { await cloud.resetPassword(email); err(''); $('#authErr').textContent = '已寄出重設密碼信，請到信箱收信'; } catch (x) { err(cloud.zhError(x)); }
  });
  $('#af').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = $('#ab'); busy(b, true); err('');
    const email = $('#ae').value.trim(); const pw = $('#ap').value;
    try {
      if (signup) {
        const ready = await cloud.signUp(email, pw);
        if (!ready) { shell(`<h1>請收確認信</h1><p>我們寄了一封確認信到 <b>${esc(email)}</b>，點信裡的連結就完成註冊，回到這頁登入。</p><button class="btn" id="back">回登入</button>`); $('#back').onclick = () => loginView(resolve); return; }
      } else await cloud.signIn(email, pw);
      await pickCompany(resolve);
    } catch (x) { busy(b, false); err(cloud.zhError(x)); }
  });
}

async function pickCompany(resolve) {
  const list = await cloud.myCompanies();
  const saved = localStorage.getItem('xiaodian-hr-company');
  if (list.length === 1 || list.some((c) => c.company_id === saved)) return resolve(list.find((c) => c.company_id === saved)?.company_id || list[0].company_id);
  if (list.length > 1) {
    shell(`<h1>選擇公司</h1><div class="auth-list">${list.map((c) => `<button class="btn big" data-c="${c.company_id}">${esc(c.name)}<small>${c.roles.includes('owner') ? '負責人' : c.roles.join('、')}</small></button>`).join('')}</div>
      <div class="auth-links"><a href="#" id="newCo">＋ 再開一家公司</a><a href="#" id="out">登出</a></div>`);
    document.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => resolve(b.dataset.c)));
    $('#newCo').onclick = (e) => { e.preventDefault(); companyView(resolve); };
    $('#out').onclick = async (e) => { e.preventDefault(); await cloud.signOut(); loginView(resolve); };
    return;
  }
  companyView(resolve);
}

function companyView(resolve) {
  shell(`<h1>建立你的店</h1><p class="sub">之後都可以在「公司設定」改。</p>
    <form id="cf" class="auth-form">
      <label class="f">店名或公司名稱<input id="cn" required placeholder="例：好吃小館"></label>
      <label class="f">統一編號（沒有可以空白）<input id="ct" inputmode="numeric" maxlength="8" pattern="[0-9]{8}"></label>
      <label class="f">你的稱呼<input id="cm" placeholder="例：阿明" value="老闆"></label>
      <button class="btn pri big" id="cb">建立，開始使用</button>
    </form>
    <div class="auth-links"><a href="#" id="out">登出</a></div>`);
  $('#out').onclick = async (e) => { e.preventDefault(); await cloud.signOut(); loginView(resolve); };
  $('#cf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = $('#cb'); busy(b, true); err('');
    try { resolve(await cloud.createCompany($('#cn').value.trim(), $('#ct').value.trim(), $('#cm').value.trim())); }
    catch (x) { busy(b, false); err(cloud.zhError(x)); }
  });
}

export async function authFlow() {
  return new Promise(async (resolve) => {
    try {
      if (await cloud.session()) return await pickCompany(resolve);
    } catch (x) { /* 進登入頁 */ }
    loginView(resolve);
  });
}

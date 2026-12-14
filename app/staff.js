// 員工 LINE 打卡頁（LIFF）。不用裝 App、不用帳密：用 LINE 身分找到自己的員工資料。
import { CLOUD } from './config.js';
import { annualLeaveBalance, anniversaryGrants } from '../engine/leave.js';

const T = {
  zh: { hi: '你好', in: '上班打卡', out: '下班打卡', again: '再打一次下班卡', done: '今天已打卡', leave: '請假', slip: '薪資單', sched: '我的班表', bal: '特休剩餘', days: '天', hrs: '小時',
    bindT: '第一次使用', bindP: '請輸入老闆給你的 6 碼綁定碼', bindB: '綁定', loading: '載入中…', locating: '定位中…', needGeo: '請允許 LINE 使用定位，才能打卡', okIn: '上班打卡成功', okOut: '下班打卡成功',
    lType: '假別', lDate: '日期', lHours: '時數', lReason: '原因（選填）', send: '送出', cancel: '取消', sent: '已送出，主管簽核後會通知你', pending: '簽核中', approved: '已核准', rejected: '未核准', cancelled: '已取消', cancelLeave: '取消假單',
    noSlip: '還沒有薪資單', net: '實發金額', earn: '應發', ded: '應扣', ot: '加班明細', rest: '休', off: '未排班', today: '今天', openInLine: '請用手機 LINE 打開這個連結', notSet: '打卡頁還沒設定完成，請通知老闆', retry: '重試', far: '不在打卡範圍', history: '最近請假', none: '沒有' },
  en: { hi: 'Hi', in: 'Clock in', out: 'Clock out', again: 'Clock out again', done: 'Clocked today', leave: 'Leave', slip: 'Payslip', sched: 'My shifts', bal: 'Annual leave left', days: 'days', hrs: 'h',
    bindT: 'First time', bindP: 'Enter the 6-character code from your boss', bindB: 'Link', loading: 'Loading…', locating: 'Getting location…', needGeo: 'Please allow LINE to use your location', okIn: 'Clocked in', okOut: 'Clocked out',
    lType: 'Type', lDate: 'Date', lHours: 'Hours', lReason: 'Reason (optional)', send: 'Send', cancel: 'Cancel', sent: 'Sent. You will be notified after approval.', pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', cancelLeave: 'Cancel request',
    noSlip: 'No payslip yet', net: 'Net pay', earn: 'Earnings', ded: 'Deductions', ot: 'Overtime', rest: 'Off', off: '—', today: 'Today', openInLine: 'Please open this link in LINE on your phone', notSet: 'Not set up yet. Please tell your boss.', retry: 'Retry', far: 'Too far from work', history: 'Recent leave', none: 'None' },
  id: { hi: 'Halo', in: 'Absen masuk', out: 'Absen pulang', again: 'Absen pulang lagi', done: 'Sudah absen hari ini', leave: 'Cuti', slip: 'Slip gaji', sched: 'Jadwal saya', bal: 'Sisa cuti tahunan', days: 'hari', hrs: 'jam',
    bindT: 'Pertama kali', bindP: 'Masukkan kode 6 huruf dari majikan', bindB: 'Hubungkan', loading: 'Memuat…', locating: 'Mencari lokasi…', needGeo: 'Izinkan LINE memakai lokasi untuk absen', okIn: 'Absen masuk berhasil', okOut: 'Absen pulang berhasil',
    lType: 'Jenis cuti', lDate: 'Tanggal', lHours: 'Jam', lReason: 'Alasan (opsional)', send: 'Kirim', cancel: 'Batal', sent: 'Terkirim. Akan diberi tahu setelah disetujui.', pending: 'Menunggu', approved: 'Disetujui', rejected: 'Ditolak', cancelled: 'Dibatalkan', cancelLeave: 'Batalkan',
    noSlip: 'Belum ada slip gaji', net: 'Gaji bersih', earn: 'Pendapatan', ded: 'Potongan', ot: 'Lembur', rest: 'Libur', off: '—', today: 'Hari ini', openInLine: 'Buka tautan ini di LINE ponsel', notSet: 'Belum diatur. Beri tahu majikan.', retry: 'Coba lagi', far: 'Terlalu jauh dari tempat kerja', history: 'Cuti terakhir', none: 'Tidak ada' },
  vi: { hi: 'Xin chào', in: 'Chấm công vào', out: 'Chấm công ra', again: 'Chấm công ra lại', done: 'Đã chấm công hôm nay', leave: 'Nghỉ phép', slip: 'Phiếu lương', sched: 'Lịch làm của tôi', bal: 'Phép năm còn lại', days: 'ngày', hrs: 'giờ',
    bindT: 'Lần đầu sử dụng', bindP: 'Nhập mã 6 ký tự chủ đưa cho bạn', bindB: 'Liên kết', loading: 'Đang tải…', locating: 'Đang định vị…', needGeo: 'Hãy cho phép LINE dùng vị trí để chấm công', okIn: 'Chấm công vào thành công', okOut: 'Chấm công ra thành công',
    lType: 'Loại phép', lDate: 'Ngày', lHours: 'Số giờ', lReason: 'Lý do (không bắt buộc)', send: 'Gửi', cancel: 'Hủy', sent: 'Đã gửi. Sẽ thông báo sau khi duyệt.', pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Không duyệt', cancelled: 'Đã hủy', cancelLeave: 'Hủy đơn',
    noSlip: 'Chưa có phiếu lương', net: 'Thực lĩnh', earn: 'Thu nhập', ded: 'Khấu trừ', ot: 'Tăng ca', rest: 'Nghỉ', off: '—', today: 'Hôm nay', openInLine: 'Hãy mở liên kết này bằng LINE trên điện thoại', notSet: 'Chưa thiết lập. Hãy báo chủ.', retry: 'Thử lại', far: 'Quá xa nơi làm việc', history: 'Nghỉ gần đây', none: 'Không có' },
  th: { hi: 'สวัสดี', in: 'ลงเวลาเข้างาน', out: 'ลงเวลาออกงาน', again: 'ลงเวลาออกอีกครั้ง', done: 'ลงเวลาวันนี้แล้ว', leave: 'ลางาน', slip: 'สลิปเงินเดือน', sched: 'ตารางงานของฉัน', bal: 'วันลาพักร้อนคงเหลือ', days: 'วัน', hrs: 'ชม.',
    bindT: 'ใช้งานครั้งแรก', bindP: 'ใส่รหัส 6 ตัวที่นายจ้างให้', bindB: 'เชื่อมต่อ', loading: 'กำลังโหลด…', locating: 'กำลังหาตำแหน่ง…', needGeo: 'กรุณาอนุญาตให้ LINE ใช้ตำแหน่งเพื่อลงเวลา', okIn: 'ลงเวลาเข้างานแล้ว', okOut: 'ลงเวลาออกงานแล้ว',
    lType: 'ประเภทการลา', lDate: 'วันที่', lHours: 'ชั่วโมง', lReason: 'เหตุผล (ไม่บังคับ)', send: 'ส่ง', cancel: 'ยกเลิก', sent: 'ส่งแล้ว จะแจ้งเมื่ออนุมัติ', pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิกแล้ว', cancelLeave: 'ยกเลิกใบลา',
    noSlip: 'ยังไม่มีสลิปเงินเดือน', net: 'รับสุทธิ', earn: 'รายได้', ded: 'รายการหัก', ot: 'ล่วงเวลา', rest: 'หยุด', off: '—', today: 'วันนี้', openInLine: 'กรุณาเปิดลิงก์นี้ใน LINE บนมือถือ', notSet: 'ยังตั้งค่าไม่เสร็จ กรุณาแจ้งนายจ้าง', retry: 'ลองใหม่', far: 'อยู่ไกลจากที่ทำงาน', history: 'การลาล่าสุด', none: 'ไม่มี' },
};
const LEAVES = {
  annual: ['特休', 'Annual leave', 'Cuti tahunan', 'Phép năm', 'ลาพักร้อน'],
  sick: ['病假', 'Sick leave', 'Cuti sakit', 'Nghỉ ốm', 'ลาป่วย'],
  personal: ['事假', 'Personal leave', 'Cuti pribadi', 'Nghỉ việc riêng', 'ลากิจ'],
  family: ['家庭照顧假', 'Family care', 'Cuti keluarga', 'Nghỉ chăm sóc gia đình', 'ลาดูแลครอบครัว'],
  menstrual: ['生理假', 'Menstrual leave', 'Cuti haid', 'Nghỉ kinh nguyệt', 'ลาประจำเดือน'],
  official: ['公假', 'Official leave', 'Cuti dinas', 'Nghỉ công vụ', 'ลาราชการ'],
  marriage: ['婚假', 'Marriage leave', 'Cuti menikah', 'Nghỉ cưới', 'ลาแต่งงาน'],
  funeral: ['喪假', 'Bereavement', 'Cuti duka', 'Nghỉ tang', 'ลาไว้ทุกข์'],
  injury: ['公傷病假', 'Work injury', 'Cuti kecelakaan kerja', 'Nghỉ tai nạn lao động', 'ลาบาดเจ็บจากงาน'],
  maternity: ['產假', 'Maternity', 'Cuti melahirkan', 'Nghỉ thai sản', 'ลาคลอด'],
  prenatal: ['產檢假', 'Prenatal checkup', 'Cuti periksa hamil', 'Nghỉ khám thai', 'ลาตรวจครรภ์'],
  paternity: ['陪產檢及陪產假', 'Paternity', 'Cuti ayah', 'Nghỉ chăm vợ sinh', 'ลาดูแลภรรยาคลอด'],
  parental: ['育嬰假', 'Parental leave', 'Cuti mengasuh anak', 'Nghỉ nuôi con', 'ลาเลี้ยงดูบุตร'],
};
const LI = { zh: 0, en: 1, id: 2, vi: 3, th: 4 };
// 薪資單項目：中文原名＋員工母語（勞檢與對帳以中文為準）
const ITEM = [
  ['本薪', 'Base salary', 'Gaji pokok', 'Lương cơ bản', 'เงินเดือนพื้นฐาน'],
  ['時薪', 'Hourly pay', 'Upah per jam', 'Lương giờ', 'ค่าจ้างรายชั่วโมง'],
  ['日薪', 'Daily pay', 'Upah harian', 'Lương ngày', 'ค่าจ้างรายวัน'],
  ['伙食津貼', 'Meal allowance', 'Tunjangan makan', 'Phụ cấp ăn', 'ค่าอาหาร'],
  ['全勤獎金', 'Attendance bonus', 'Bonus kehadiran', 'Thưởng chuyên cần', 'เบี้ยขยัน'],
  ['主管加給', 'Duty allowance', 'Tunjangan jabatan', 'Phụ cấp chức vụ', 'ค่าตำแหน่ง'],
  ['交通', 'Transport', 'Transportasi', 'Đi lại', 'ค่าเดินทาง'],
  ['加班費', 'Overtime pay', 'Uang lembur', 'Tiền tăng ca', 'ค่าล่วงเวลา'],
  ['國定假日出勤', 'Holiday work pay', 'Upah kerja hari libur', 'Lương làm ngày lễ', 'ค่าทำงานวันหยุด'],
  ['特休未休折現', 'Unused leave pay', 'Uang cuti tak terpakai', 'Tiền phép chưa nghỉ', 'ค่าวันลาที่ไม่ได้ใช้'],
  ['勞保費', 'Labor insurance', 'Asuransi tenaga kerja', 'Bảo hiểm lao động', 'ประกันแรงงาน'],
  ['健保費', 'Health insurance', 'Asuransi kesehatan', 'Bảo hiểm y tế', 'ประกันสุขภาพ'],
  ['勞退自提', 'Voluntary pension', 'Pensiun sukarela', 'Hưu trí tự nguyện', 'เงินบำนาญสมัครใจ'],
  ['二代健保補充保費', 'NHI supplementary premium', 'Premi tambahan asuransi', 'Phí BHYT bổ sung', 'เบี้ยประกันเพิ่มเติม'],
  ['所得稅扣繳', 'Income tax', 'Pajak penghasilan', 'Thuế thu nhập', 'ภาษีเงินได้'],
  ['曠職', 'Absence', 'Mangkir', 'Nghỉ không phép', 'ขาดงาน'],
  ['事假', 'Personal leave', 'Cuti pribadi', 'Nghỉ việc riêng', 'ลากิจ'],
  ['普通傷病假', 'Sick leave', 'Cuti sakit', 'Nghỉ ốm', 'ลาป่วย'],
  ['生理假', 'Menstrual leave', 'Cuti haid', 'Nghỉ kinh nguyệt', 'ลาประจำเดือน'],
  ['家庭照顧假', 'Family care leave', 'Cuti keluarga', 'Nghỉ chăm sóc gia đình', 'ลาดูแลครอบครัว'],
  ['借支', 'Advance', 'Kasbon', 'Tạm ứng', 'เบิกล่วงหน้า'],
  ['獎金', 'Bonus', 'Bonus', 'Thưởng', 'โบนัส'],
];
const itemName = (n) => { if (lang === 'zh') return esc(n); const m = ITEM.find((r) => n.startsWith(r[0])) || ITEM.find((r) => n.includes(r[0])); return m ? `${esc(n)}<small class="tr">${m[LI[lang]]}</small>` : esc(n); };
const WEEK = { zh: '日一二三四五六', en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], id: ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'], vi: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'], th: ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'] };

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => Math.round(n).toLocaleString('en-US');
let lang = (navigator.language || 'zh').slice(0, 2); if (!T[lang]) lang = 'zh';
let t = T[lang];
let idToken = null;
let data = null;
let tab = 'home';
const api = window.__STAFF_API__ || (async (body) => {
  const r = await fetch(`${CLOUD.url}/functions/v1/liff-api`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: CLOUD.anonKey, authorization: `Bearer ${CLOUD.anonKey}` }, body: JSON.stringify({ ...body, idToken }) });
  return r.json();
});
const ERR = {
  far: { zh: null, en: (d) => `You are ${d}m away. Please clock in at work.`, id: (d) => `Anda ${d} m dari tempat kerja. Absen harus di tempat kerja.`, vi: (d) => `Bạn cách nơi làm việc ${d} m. Hãy chấm công tại nơi làm việc.`, th: (d) => `คุณอยู่ห่าง ${d} เมตร กรุณาลงเวลาที่ที่ทำงาน` },
  dup: { en: 'You just clocked in.', id: 'Anda baru saja absen masuk.', vi: 'Bạn vừa chấm công vào.', th: 'คุณเพิ่งลงเวลาเข้างาน' },
  code: { en: 'Wrong or expired code. Ask your boss for a new one.', id: 'Kode salah atau kedaluwarsa. Minta kode baru ke majikan.', vi: 'Mã sai hoặc hết hạn. Hãy xin mã mới.', th: 'รหัสไม่ถูกต้องหรือหมดอายุ ขอรหัสใหม่จากนายจ้าง' },
  geo: { en: 'Please allow LINE to use your location', id: 'Izinkan LINE memakai lokasi untuk absen', vi: 'Hãy cho phép LINE dùng vị trí', th: 'กรุณาอนุญาตให้ LINE ใช้ตำแหน่ง' },
};
const localize = (j) => {
  if (j.ok || lang === 'zh') return j;
  const e = ERR[j.code]?.[lang];
  if (!e) return j;
  return { ...j, error: typeof e === 'function' ? e((j.error.match(/(\d+) 公尺/) || [])[1] || '?') : e };
};
const call = async (body) => localize(await api({ ...body, idToken, employeeId: data?.employee?.id }));

function screen(html) { $('#app').innerHTML = html; }
function toast(m, bad) { const el = $('#toast'); el.textContent = m; el.className = 'toast' + (bad ? ' bad' : ''); clearTimeout(toast.h); toast.h = setTimeout(() => (el.className = 'toast hidden'), 3000); }

async function start() {
  screen(`<div class="center">${t.loading}</div>`);
  if (window.__STAFF_TOKEN__) idToken = window.__STAFF_TOKEN__;
  else {
    if (!CLOUD.liffId) return screen(`<div class="center">${t.notSet}</div>`);
    await liff.init({ liffId: CLOUD.liffId });
    if (!liff.isLoggedIn()) return liff.login({ redirectUri: location.href });
    idToken = liff.getIDToken();
  }
  const code = new URLSearchParams(location.search).get('code');
  const j = code ? await api({ action: 'bind', code, idToken }) : await api({ action: 'me', idToken });
  if (!j.ok && j.code === 'unbound') return bindScreen();
  if (!j.ok && j.code === 'code') return bindScreen(j.error);
  if (!j.ok) return screen(`<div class="center">${esc(j.error)}<br><button class="btn" onclick="location.reload()">${t.retry}</button></div>`);
  setData(j);
  if (code) history.replaceState(null, '', location.pathname);
  render();
}
let skew = 0;
const nowHM = () => new Date(Date.now() + skew).toTimeString().slice(0, 5);
function setData(j) { data = j; if (j.now) { const [h, m] = j.now.split(':').map(Number); const d = new Date(); const local = d.getHours() * 60 + d.getMinutes(); let diff = h * 60 + m - local; if (diff > 720) diff -= 1440; if (diff < -720) diff += 1440; skew = Math.abs(diff) > 2 ? diff * 60000 : 0; } lang = T[j.employee.lang] ? j.employee.lang : lang; t = T[lang]; document.documentElement.lang = lang; }

function bindScreen(msg) {
  screen(`<div class="card bind"><img src="art/onboarding_2.png" alt="" onerror="this.remove()"><h2>${t.bindT}</h2><p>${t.bindP}</p>
    <input id="code" maxlength="6" autocomplete="off" autocapitalize="characters" inputmode="text" placeholder="ABC123">
    <button class="btn pri big" id="bindB">${t.bindB}</button><p class="err">${esc(msg || '')}</p></div>`);
  $('#bindB').onclick = async () => {
    const code = $('#code').value.trim().toUpperCase();
    if (code.length !== 6) return;
    $('#bindB').disabled = true;
    const j = localize(await api({ action: 'bind', code, idToken }));
    if (!j.ok) { $('#bindB').disabled = false; $('.err').textContent = j.error; return; }
    setData(j); render();
  };
}

function usedAnnual() {
  const out = {};
  for (const l of data.leaves.filter((x) => x.type === 'annual' && !['rejected', 'cancelled'].includes(x.status))) {
    const g = anniversaryGrants(data.employee.startDate, l.date).filter((x) => x.expiresOn >= l.date).pop();
    if (g) out[g.grantedOn] = (out[g.grantedOn] || 0) + +l.hours;
  }
  return out;
}

function render() {
  const nav = `<nav class="tabs">${[['home', t.today], ['sched', t.sched], ['leave', t.leave], ['slip', t.slip]].map(([k, n]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${esc(k === 'home' ? t.today : n)}</button>`).join('')}</nav>`;
  const head = `<header><div><small>${esc(data.company.name)}</small><b>${t.hi}，${esc(data.employee.name)}</b></div>${data.others.length ? `<select id="sw"><option>${esc(data.company.name)}</option>${data.others.map((o) => `<option value="${o.id}">${esc(o.company)}</option>`).join('')}</select>` : ''}</header>`;
  screen(head + `<main>${VIEWS[tab]()}</main>` + nav);
  document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));
  $('#sw')?.addEventListener('change', async (e) => { const j = await api({ action: 'me', idToken, employeeId: e.target.value }); if (j.ok) { setData(j); render(); } });
  BIND[tab]?.();
}

const todayRow = () => data.attendance.find((a) => a.date === data.today);
const VIEWS = {
  home() {
    const p = todayRow();
    const sch = data.schedule.find((s) => s.date === data.today);
    const sh = sch && data.company.shifts.find((x) => x.id === sch.shift_id);
    const bal = data.employee.startDate ? annualLeaveBalance(data.employee.startDate, data.today, usedAnnual()).reduce((s, b) => s + b.remainingHours, 0) : 0;
    const label = !p?.in_time ? t.in : !p.out_time ? t.out : t.again;
    return `<div class="card punch-card">
      <div class="clock" id="clk">${nowHM()}</div>
      <div class="sub">${data.today}${sh ? `・${esc(sh.name)} ${sh.start}–${sh.end}` : sch?.type && sch.type !== 'work' ? `・${t.rest}` : ''}</div>
      <button class="punch ${!p?.in_time ? '' : 'out'}" id="punch">${label}</button>
      <div class="sub" id="pstate">${p?.in_time ? `${t.in} ${p.in_time}${p.out_time ? `・${t.out} ${p.out_time}` : ''}` : ''}</div>
    </div>
    <div class="card row2"><span>${t.bal}</span><b>${(bal / 8).toFixed(1)} ${t.days}</b></div>`;
  },
  sched() {
    const map = Object.fromEntries(data.schedule.map((s) => [s.date, s]));
    const att = Object.fromEntries(data.attendance.map((a) => [a.date, a]));
    const days = [];
    const d0 = new Date(data.today + 'T00:00:00Z');
    for (let i = -3; i < 14; i++) { const d = new Date(d0.getTime() + i * 86400e3); days.push(d.toISOString().slice(0, 10)); }
    return `<div class="card"><h3>${t.sched}</h3>${days.map((d) => {
      const s = map[d]; const sh = s && data.company.shifts.find((x) => x.id === s.shift_id); const a = att[d];
      const w = WEEK[lang][new Date(d + 'T00:00:00Z').getUTCDay()];
      return `<div class="sched ${d === data.today ? 'today' : ''}"><span class="d">${d.slice(5)}<small>${w}</small></span><span>${sh ? `${esc(sh.name)} ${sh.start}–${sh.end}` : s && s.type !== 'work' ? t.rest : t.off}</span><span class="a">${a?.in_time ? `${a.in_time}–${a.out_time || ''}` : ''}</span></div>`;
    }).join('')}</div>`;
  },
  leave() {
    const opts = Object.entries(LEAVES).map(([k, n]) => `<option value="${k}">${n[LI[lang]]}</option>`).join('');
    return `<div class="card"><h3>${t.leave}</h3><div class="form">
      <label>${t.lType}<select id="lt">${opts}</select></label>
      <label>${t.lDate}<input id="ld" type="date" value="${data.today}"></label>
      <label>${t.lHours}<select id="lh">${[1, 2, 3, 4, 5, 6, 7, 8].map((h) => `<option ${h === 8 ? 'selected' : ''}>${h}</option>`).join('')}</select></label>
      <label>${t.lReason}<input id="lr" maxlength="200"></label>
      <button class="btn pri big" id="ls">${t.send}</button></div></div>
      <div class="card"><h3>${t.history}</h3>${data.leaves.slice(0, 10).map((l) => `<div class="lrow"><span>${l.date.slice(5)} ${LEAVES[l.type]?.[LI[lang]] || l.type} ${+l.hours}${t.hrs}</span><span class="st ${l.status}">${t[l.status] || l.status}</span>${l.status === 'pending' ? `<button class="btn sm" data-cl="${l.id}">${t.cancelLeave}</button>` : ''}</div>`).join('') || `<p class="sub">${t.none}</p>`}</div>`;
  },
  slip() { return `<div class="card" id="slipBox"><div class="center">${t.loading}</div></div>`; },
};
const L5 = { zh: ['薪資單', '應發', '應扣', '實發金額', '加班明細'], en: ['Payslip', 'Earnings', 'Deductions', 'Net pay', 'Overtime'], id: ['Slip Gaji', 'Pendapatan', 'Potongan', 'Gaji bersih', 'Lembur'], vi: ['Phiếu lương', 'Thu nhập', 'Khấu trừ', 'Thực lĩnh', 'Tăng ca'], th: ['สลิปเงินเดือน', 'รายได้', 'รายการหัก', 'รับสุทธิ', 'ล่วงเวลา'] };
const BIND = {
  home() {
    const clk = setInterval(() => { const el = $('#clk'); if (!el) return clearInterval(clk); el.textContent = nowHM(); }, 10000);
    $('#punch').onclick = async () => {
      const b = $('#punch'); b.disabled = true; b.textContent = t.locating;
      const geo = await new Promise((ok) => navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }), () => ok(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }) : ok(null));
      if (!geo && data.company.geofence) { toast(t.needGeo, true); render(); return; }
      const j = await call({ action: 'punch', ...(geo || {}) });
      if (!j.ok) { toast(j.error, true); render(); return; }
      const me = await call({ action: 'me' }); if (me.ok) setData(me);
      render();
      $('.punch-card').insertAdjacentHTML('afterbegin', `<div class="ok"><img src="art/punch_success.png" alt="" onerror="this.remove()"><b>${j.kind === 'in' ? t.okIn : t.okOut} ${j.time}</b></div>`);
    };
  },
  leave() {
    $('#ls').onclick = async () => {
      $('#ls').disabled = true;
      const j = await call({ action: 'leave', type: $('#lt').value, date: $('#ld').value, hours: +$('#lh').value, reason: $('#lr').value });
      if (!j.ok) { $('#ls').disabled = false; return toast(j.error, true); }
      toast(t.sent);
      const me = await call({ action: 'me' }); if (me.ok) setData(me); render();
    };
    document.querySelectorAll('[data-cl]').forEach((b) => (b.onclick = async () => { const j = await call({ action: 'cancelLeave', leaveId: b.dataset.cl }); if (!j.ok) return toast(j.error, true); const me = await call({ action: 'me' }); if (me.ok) setData(me); render(); }));
  },
  async slip(month) {
    const j = await call({ action: 'payslip', month });
    const box = $('#slipBox'); if (!box) return;
    if (!j.ok) { box.innerHTML = esc(j.error); return; }
    if (!j.slip) { box.innerHTML = `<div class="center"><img src="art/empty_payroll.png" alt="" class="empty-art" onerror="this.remove()"><p>${t.noSlip}</p></div>`; return; }
    const s = j.slip.data; const L = L5[lang];
    const rows = (list) => (list || []).map((x) => `<tr><td>${itemName(x.name)}</td><td class="num">${money(x.amount)}</td></tr>`).join('');
    box.innerHTML = `<div class="slip-head"><div><small>${esc(s.company || data.company.name)}</small><h3>${L[0]}</h3></div><select id="sm">${j.months.map((m) => `<option ${m === j.slip.month ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
      <div class="net"><span>${L[3]}</span><b>NT$${money(j.slip.net)}</b></div>
      <h4>${L[1]}</h4><table>${rows(s.earnings)}</table>
      <h4>${L[2]}</h4><table>${rows(s.deductions)}</table>
      ${s.overtime?.items?.length ? `<h4>${L[4]}</h4><table>${s.overtime.items.map((i) => `<tr><td>${i.date.slice(5)} ${+i.hours.toFixed(2)}h × ${(+i.mult).toFixed(2)}</td><td class="num">${money(i.pay)}</td></tr>`).join('')}</table>` : ''}`;
    $('#sm').onchange = (e) => BIND.slip(e.target.value);
  },
};

start().catch((e) => screen(`<div class="center">${esc(e.message || e)}<br><button class="btn" onclick="location.reload()">${t.retry}</button></div>`));

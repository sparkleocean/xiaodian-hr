// 雲端設定。url / anonKey 留空＝試用模式（資料存在瀏覽器）。
// anonKey 是 Supabase 的公開金鑰（publishable / anon），可以放在網頁裡；權限由資料庫 RLS 控管。
// 絕對不要把 service_role 金鑰放進這個檔案。
export const CLOUD = {
  url: "https://vkejwqxyrqocbmejoars.supabase.co",          // 例：https://xxxx.supabase.co
  anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZrZWp3cXh5cnFvY2JtZWpvYXJzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcyMDg3MjUsImV4cCI6MjExMjc4NDcyNX0.w8fNLHB99LIAJEkgNlLyciR3ZANz-OQpVe0OfyIEbFQ",
  liffId: "2013164711-Esqdm2uM",       // LINE LIFF ID，例：2001234567-AbCdEfGh（員工打卡頁用）
};
// 測試用：網址加 ?cloud=<url>&key=<anonKey> 可臨時指定（只在本機 localhost 生效）
if (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  const q = new URLSearchParams(location.search);
  if (q.get('cloud')) { CLOUD.url = q.get('cloud'); CLOUD.anonKey = q.get('key') || ''; }
}
export const isCloud = () => !!(CLOUD.url && CLOUD.anonKey);

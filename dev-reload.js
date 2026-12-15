/* 개발용: localhost 에서만 켜짐. 파일이 바뀌면 브라우저를 자동 새로고침 (작업 과정을 바로 보이게) */
(() => {
  const files = ['index.html', 'game.js', 'style.css'];
  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
  let base = null;
  async function check() {
    try {
      const texts = await Promise.all(files.map(f => fetch(f + '?_=' + Date.now(), { cache: 'no-store' }).then(r => r.text())));
      const h = texts.map(hash).join(',');
      if (base === null) base = h; else if (h !== base) { location.reload(); return; }
    } catch (e) { /* 서버 재시작 중 */ }
    setTimeout(check, 1500);
  }
  check();
})();

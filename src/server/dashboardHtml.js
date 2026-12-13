function renderDashboardHtml({ passwordConfigured = false }) {
  return `<!DOCTYPE html>
<html lang="vi" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Dòng Tiền Cá Nhân — Private Access</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0A0E12;
      --surface: #11171E;
      --elev: #17202A;
      --border: #222E3C;
      --border-hi: #2F3F52;
      --text: #F1F5F9;
      --muted: #8B9BB0;
      --dim: #5C6E82;
      --green: #16C784;
      --red: #F05252;
      --amber: #E5A93B;
      --sky: #38BDF8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: 'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .mono { font-family: 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; }
    .num { font-variant-numeric: tabular-nums; }
    header {
      position: sticky; top: 0; z-index: 30;
      border-bottom: 1px solid var(--border);
      background: rgba(10, 14, 18, 0.92);
      backdrop-filter: blur(10px);
    }
    .nav-inner {
      max-width: 1200px; margin: 0 auto; padding: 0 20px;
      height: 62px; display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; }
    .brand-icon {
      width: 34px; height: 34px; border-radius: 10px;
      background: #0D2820; border: 1px solid rgba(22,199,132,0.35);
      display: grid; place-items: center; color: var(--green); font-size: 17px;
    }
    .pill-status {
      font-size: 12px; color: var(--muted);
      background: var(--surface); border: 1px solid var(--border);
      padding: 6px 12px; border-radius: 999px; display: flex; align-items: center; gap: 8px;
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); display: inline-block; }
    main { max-width: 1200px; margin: 0 auto; padding: 24px 20px 64px; }
    .top-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 16px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 24px; letter-spacing: -0.02em; }
    .sub-meta { margin-top: 6px; font-size: 12px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 14px; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 8px; }
    button, .btn {
      font-family: inherit; cursor: pointer; border-radius: 10px; font-size: 13px; font-weight: 600;
      padding: 9px 14px; border: 1px solid var(--border-hi); background: var(--surface); color: var(--text);
      transition: opacity 0.15s, background 0.15s;
    }
    button:hover { background: var(--elev); }
    button:disabled { opacity: 0.5; cursor: wait; }
    .btn-primary { background: var(--green); color: #062116; border-color: var(--green); }
    .btn-primary:hover { background: #13b376; }
    .tabs { display: inline-flex; gap: 4px; background: var(--surface); border: 1px solid var(--border); padding: 4px; border-radius: 12px; }
    .tab { border: none; background: transparent; color: var(--muted); padding: 7px 14px; border-radius: 8px; font-size: 13px; }
    .tab.active { background: #1D2835; color: var(--text); }
    .filter-bar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 12px 14px; margin-bottom: 18px;
    }
    .presets { display: flex; flex-wrap: wrap; gap: 6px; }
    .preset-btn { border: none; background: transparent; color: var(--muted); padding: 7px 12px; font-size: 12px; font-weight: 500; border-radius: 9px; }
    .preset-btn.active { background: #1D2835; color: var(--text); box-shadow: inset 0 0 0 1px var(--border-hi); }
    input[type="date"], input[type="text"], input[type="password"], input[type="time"], input[type="number"] {
      background: var(--bg); color: var(--text); border: 1px solid var(--border-hi);
      border-radius: 10px; padding: 7px 11px; font-family: inherit; font-size: 13px;
    }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 18px; }
    @media (max-width: 960px) { .kpi-grid { grid-template-columns: repeat(2, 1fr); } }
    @media (max-width: 560px) { .kpi-grid { grid-template-columns: 1fr; } }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 18px;
    }
    .card.hero-pos { border-color: rgba(22,199,132,0.4); background: linear-gradient(135deg, #0F241D 0%, #11171E 65%); }
    .card.hero-neg { border-color: rgba(240,82,82,0.4); background: linear-gradient(135deg, #281317 0%, #11171E 65%); }
    .kpi-label { font-size: 13px; color: var(--muted); font-weight: 500; }
    .kpi-val { font-size: 26px; font-weight: 700; margin-top: 12px; letter-spacing: -0.02em; }
    .kpi-sub { font-size: 12px; color: var(--dim); margin-top: 6px; }
    .text-green { color: var(--green); }
    .text-red { color: var(--red); }
    .text-amber { color: var(--amber); }
    .section-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 14px; }
    .section-head h2 { margin: 0; font-size: 16px; }
    .chart-wrap { height: 270px; position: relative; }
    table { width: 100%; border-collapse: collapse; min-width: 680px; }
    .table-wrap { overflow-x: auto; }
    th { text-align: left; font-size: 12px; font-weight: 500; color: var(--dim); padding: 12px 14px; border-bottom: 1px solid var(--border); background: #0D1319; }
    td { padding: 13px 14px; border-bottom: 1px solid #1B2531; font-size: 13px; vertical-align: middle; }
    tr.excluded { background: rgba(42, 33, 18, 0.35); }
    tr.excluded .desc-text { text-decoration: line-through; color: var(--muted); }
    .badge { display: inline-block; padding: 3px 8px; border-radius: 7px; font-size: 11px; font-weight: 600; }
    .badge-in { background: #0D2820; color: var(--green); }
    .badge-out { background: #2B1418; color: var(--red); }
    .badge-ex { background: #2A2112; color: var(--amber); border: 1px solid rgba(229,169,59,0.35); margin-top: 4px; }
    .switch {
      position: relative; display: inline-block; width: 42px; height: 24px;
    }
    .switch input { opacity: 0; width: 0; height: 0; }
    .slider {
      position: absolute; cursor: pointer; inset: 0; background: #1A2430; border: 1px solid var(--border-hi);
      transition: 0.2s; border-radius: 999px;
    }
    .slider:before {
      position: absolute; content: ""; height: 16px; width: 16px; left: 3px; bottom: 3px;
      background: white; transition: 0.2s; border-radius: 50%;
    }
    input:checked + .slider { background: var(--amber); border-color: var(--amber); }
    input:checked + .slider:before { transform: translateX(18px); }
    .kw-chip {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 9px;
      background: #2A2112; border: 1px solid rgba(229,169,59,0.35); color: #F4C86A; font-size: 12px;
    }
    .kw-chip button { border: none; background: transparent; padding: 0 2px; color: inherit; font-size: 14px; }
    .toast {
      position: fixed; bottom: 20px; right: 20px; z-index: 60;
      padding: 12px 16px; border-radius: 12px; font-size: 13px; max-width: 360px;
      border: 1px solid var(--border-hi); background: #0D211B; color: #E6FFF5; box-shadow: 0 12px 30px rgba(0,0,0,0.5);
      display: none;
    }
    .toast.err { background: #251216; border-color: rgba(240,82,82,0.5); color: #FFE8E8; }
    .auth-box {
      max-width: 380px; margin: 12vh auto; background: var(--surface); border: 1px solid var(--border);
      border-radius: 18px; padding: 28px; text-align: center;
    }
    .hidden { display: none !important; }
    .settings-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
    @media (max-width: 800px) { .settings-grid { grid-template-columns: 1fr; } }
    .field { margin-bottom: 14px; }
    .field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
    .field input[type="text"], .field input[type="time"], .field input[type="number"] { width: 100%; }
  </style>
</head>
<body>
  <header id="appHeader" class="hidden">
    <div class="nav-inner">
      <div class="brand">
        <div class="brand-icon">₫</div>
        <div>
          <div>Dòng Tiền VCB • 24/7 Private</div>
          <div style="font-size:11px;color:var(--muted);font-weight:400;">Personal Cashflow Tracker</div>
        </div>
      </div>
      <div class="tabs">
        <button class="tab active" id="tabDash" onclick="switchTab('dash')">Tổng quan</button>
        <button class="tab" id="tabSettings" onclick="switchTab('settings')">Cài đặt</button>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <div class="pill-status"><span class="dot"></span><span>Riêng tư • VN</span></div>
        <button onclick="lockDashboard()" style="padding:6px 11px;font-size:12px;">🔒 Khóa lại</button>
      </div>
    </div>
  </header>

  <div id="authGate" class="auth-box">
    <h2 style="margin:0 0 8px;">🔒 Khu vực riêng tư</h2>
    ${
      passwordConfigured
        ? `<p style="font-size:13px;color:var(--muted);margin:0 0 18px;">Nhập mật khẩu truy cập cá nhân để mở khóa sổ dòng tiền.</p>
    <input type="password" id="passInput" placeholder="Nhập mật khẩu..." onkeydown="if(event.key==='Enter')submitAuth()" style="width:100%;margin-bottom:12px;" />
    <button class="btn-primary" style="width:100%;" onclick="submitAuth()">Mở khóa</button>`
        : `<p style="font-size:13px;color:#FCA5A5;margin:0;line-height:1.6;">Trang web đang tự động khóa để bảo mật dữ liệu vì chưa thiết lập biến môi trường <b>DASHBOARD_PASSWORD</b> trên máy chủ Render.</p>`
    }
  </div>

  <main id="appMain" class="hidden">
    <!-- DASHBOARD VIEW -->
    <div id="viewDash">
      <div class="top-bar">
        <div>
          <h1>Tổng quan dòng tiền</h1>
          <div class="sub-meta" id="metaLine">Đang tải dữ liệu...</div>
        </div>
        <div class="btn-row">
          <button class="btn-primary" id="btnSync" onclick="syncNow()">🔄 Đồng bộ Gmail ngay</button>
          <button id="btnTestTg" onclick="sendTestTelegram()">✈️ Gửi thử báo cáo Telegram</button>
          <button id="btnSeed" onclick="seedMock()">🧪 Tạo dữ liệu mẫu</button>
        </div>
      </div>

      <div class="filter-bar">
        <div class="presets">
          <button class="preset-btn" data-p="today" onclick="setPreset('today')">Hôm nay</button>
          <button class="preset-btn" data-p="yesterday" onclick="setPreset('yesterday')">Hôm qua</button>
          <button class="preset-btn active" data-p="7d" onclick="setPreset('7d')">7 ngày qua</button>
          <button class="preset-btn" data-p="month" onclick="setPreset('month')">Tháng này</button>
          <button class="preset-btn" data-p="custom" onclick="setPreset('custom')">Tùy chọn</button>
        </div>
        <div id="customRange" class="hidden" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <input type="date" id="startDate" />
          <span style="font-size:12px;color:var(--muted);">đến</span>
          <input type="date" id="endDate" />
          <button onclick="loadDashboard()">Áp dụng</button>
        </div>
        <div id="rangeText" style="font-size:12px;color:var(--muted);"></div>
      </div>

      <div class="kpi-grid">
        <div class="card hero-pos" id="cardNet">
          <div class="kpi-label">Thực dương (Net Cashflow)</div>
          <div class="kpi-val num text-green" id="kpiNet">0 ₫</div>
          <div class="kpi-sub" id="kpiNetSub">Thu hợp lệ − Chi hợp lệ</div>
        </div>
        <div class="card">
          <div class="kpi-label">Tổng tiền vào</div>
          <div class="kpi-val num" id="kpiIn">0 ₫</div>
          <div class="kpi-sub" id="kpiInSub">0 giao dịch hợp lệ</div>
        </div>
        <div class="card">
          <div class="kpi-label">Tổng tiền ra</div>
          <div class="kpi-val num" id="kpiOut">0 ₫</div>
          <div class="kpi-sub" id="kpiOutSub">0 giao dịch hợp lệ</div>
        </div>
        <div class="card">
          <div class="kpi-label">Đã loại trừ</div>
          <div class="kpi-val num text-amber" id="kpiEx">0 ₫</div>
          <div class="kpi-sub" id="kpiExSub">0 khoản vay/nội bộ</div>
        </div>
      </div>

      <div class="card" style="margin-bottom:18px;">
        <div class="section-head">
          <h2>Biến động Thu / Chi & Thực dương</h2>
          <div class="presets">
            <button class="preset-btn active" id="c7" onclick="setChartDays(7)">7 ngày</button>
            <button class="preset-btn" id="c30" onclick="setChartDays(30)">30 ngày</button>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="cfChart"></canvas></div>
      </div>

      <div class="card" style="padding:0;overflow:hidden;">
        <div class="section-head" style="padding:16px 18px;margin:0;border-bottom:1px solid var(--border);">
          <div>
            <h2>Lịch sử giao dịch</h2>
            <div style="font-size:12px;color:var(--muted);margin-top:3px;" id="txCountSub">0 giao dịch</div>
          </div>
          <input type="text" id="searchBox" placeholder="Tìm nội dung, số tiền..." oninput="renderTable()" style="width:240px;" />
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Nội dung giao dịch</th>
                <th>Loại</th>
                <th style="text-align:right;">Số tiền (VND)</th>
                <th style="text-align:right;">Loại trừ</th>
              </tr>
            </thead>
            <tbody id="txBody"></tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- SETTINGS VIEW -->
    <div id="viewSettings" class="hidden">
      <h1 style="margin-bottom:16px;">Cài đặt Bot & Tự động hóa</h1>
      <div class="settings-grid">
        <div class="card">
          <h2 style="margin:0 0 14px;font-size:16px;">⏰ Lịch quét Gmail & Báo cáo Telegram</h2>
          <div class="field">
            <label>Từ khóa tìm kiếm email ngân hàng</label>
            <input type="text" id="sKeyword" />
          </div>
          <div class="field">
            <label>Chu kỳ quét Gmail tự động (phút, 1–60)</label>
            <input type="number" id="sInterval" min="1" max="60" />
          </div>
          <div class="field">
            <label>Giờ gửi báo cáo tổng kết hàng ngày (Asia/Ho_Chi_Minh)</label>
            <input type="time" id="sReportTime" />
          </div>
          <div class="field">
            <label><input type="checkbox" id="sAutoSync" /> Bật tự động quét Gmail nền</label>
          </div>
          <div class="field">
            <label><input type="checkbox" id="sDailyReport" /> Bật gửi báo cáo cuối ngày</label>
          </div>
          <div class="field">
            <label><input type="checkbox" id="sInstantAlert" /> Gửi thông báo Telegram tức thì khi có giao dịch mới</label>
          </div>
          <button class="btn-primary" onclick="saveSettings()">💾 Lưu cài đặt</button>
        </div>

        <div class="card">
          <h2 style="margin:0 0 10px;font-size:16px;">🏷️ Từ khóa tự động loại trừ (Vay / Mượn)</h2>
          <p style="font-size:12px;color:var(--muted);margin:0 0 12px;">Không phân biệt hoa/thường và dấu tiếng Việt.</p>
          <div id="kwList" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;"></div>
          <div style="display:flex;gap:8px;margin-bottom:16px;">
            <input type="text" id="newKwInput" placeholder="Thêm từ khóa mới..." style="flex:1;" />
            <button onclick="addKeyword()">+ Thêm</button>
          </div>
          <div style="border-top:1px solid var(--border);padding-top:14px;display:flex;gap:8px;flex-wrap:wrap;">
            <button onclick="seedMock()">🧪 Tạo 15 GD mẫu</button>
            <button onclick="clearMock()" style="color:#FCA5A5;border-color:rgba(240,82,82,0.4);">🗑️ Xóa dữ liệu mẫu</button>
          </div>
        </div>
      </div>
    </div>
  </main>

  <div class="toast" id="toast"></div>

  <script>
    let state = {
      preset: '7d',
      chartDays: 7,
      transactions: [],
      chartData: [],
      keywords: [],
      authToken: sessionStorage.getItem('vcb_dash_pass') || '',
    };
    let chartInstance = null;

    function fmtVnd(n, showSign = false) {
      const abs = new Intl.NumberFormat('vi-VN').format(Math.abs(Math.round(n || 0)));
      if (showSign) return n > 0 ? '+' + abs + ' ₫' : n < 0 ? '-' + abs + ' ₫' : '0 ₫';
      return n < 0 ? '-' + abs + ' ₫' : abs + ' ₫';
    }

    function fmtDate(iso) {
      const d = new Date(new Date(iso).getTime() + 7 * 3600 * 1000);
      const p = (x) => String(x).padStart(2, '0');
      return p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
    }

    function normVn(s) {
      return String(s || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();
    }

    function showToast(msg, isErr = false) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.className = 'toast' + (isErr ? ' err' : '');
      el.style.display = 'block';
      clearTimeout(window._tt);
      window._tt = setTimeout(() => { el.style.display = 'none'; }, 4500);
    }

    async function apiFetch(url, opts = {}) {
      const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
      if (state.authToken) headers['x-dashboard-password'] = state.authToken;
      const res = await fetch(url, Object.assign({}, opts, { headers }));
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        sessionStorage.removeItem('vcb_dash_pass');
        state.authToken = '';
        document.getElementById('appHeader').classList.add('hidden');
        document.getElementById('appMain').classList.add('hidden');
        document.getElementById('authGate').classList.remove('hidden');
        throw new Error(data.error || 'Chưa xác thực hoặc sai mật khẩu.');
      }
      if (!res.ok) throw new Error(data.error || data.message || 'Lỗi máy chủ');
      return data;
    }

    function lockDashboard() {
      sessionStorage.removeItem('vcb_dash_pass');
      state.authToken = '';
      state.transactions = [];
      document.getElementById('appHeader').classList.add('hidden');
      document.getElementById('appMain').classList.add('hidden');
      document.getElementById('authGate').classList.remove('hidden');
      const inp = document.getElementById('passInput');
      if (inp) { inp.value = ''; inp.focus(); }
    }

    async function submitAuth() {
      const inp = document.getElementById('passInput');
      if (!inp) return;
      state.authToken = inp.value.trim();
      if (!state.authToken) return showToast('Vui lòng nhập mật khẩu.', true);
      sessionStorage.setItem('vcb_dash_pass', state.authToken);
      try {
        await loadDashboard();
        document.getElementById('authGate').classList.add('hidden');
        document.getElementById('appHeader').classList.remove('hidden');
        document.getElementById('appMain').classList.remove('hidden');
      } catch (e) {
        showToast(e.message, true);
      }
    }

    function switchTab(tab) {
      document.getElementById('viewDash').classList.toggle('hidden', tab !== 'dash');
      document.getElementById('viewSettings').classList.toggle('hidden', tab !== 'settings');
      document.getElementById('tabDash').classList.toggle('active', tab === 'dash');
      document.getElementById('tabSettings').classList.toggle('active', tab === 'settings');
      if (tab === 'settings') loadSettings();
    }

    function setPreset(p) {
      state.preset = p;
      document.querySelectorAll('.presets .preset-btn[data-p]').forEach((b) => {
        b.classList.toggle('active', b.dataset.p === p);
      });
      document.getElementById('customRange').classList.toggle('hidden', p !== 'custom');
      if (p !== 'custom') loadDashboard();
    }

    function setChartDays(days) {
      state.chartDays = days;
      document.getElementById('c7').classList.toggle('active', days === 7);
      document.getElementById('c30').classList.toggle('active', days === 30);
      loadDashboard();
    }

    function recomputeAndRenderKpis() {
      let inc = 0, exp = 0, ex = 0, cIn = 0, cOut = 0, cEx = 0;
      for (const tx of state.transactions) {
        if (tx.isExcluded) { ex += tx.amount; cEx++; continue; }
        if (tx.type === 'INCOME') { inc += tx.amount; cIn++; } else { exp += tx.amount; cOut++; }
      }
      const net = inc - exp;
      const cardNet = document.getElementById('cardNet');
      const kpiNet = document.getElementById('kpiNet');
      cardNet.className = 'card ' + (net >= 0 ? 'hero-pos' : 'hero-neg');
      kpiNet.className = 'kpi-val num ' + (net >= 0 ? 'text-green' : 'text-red');
      kpiNet.textContent = fmtVnd(net, true);
      document.getElementById('kpiNetSub').textContent = 'Tổng thu − Tổng chi (' + (cIn + cOut) + ' GD tính)';
      document.getElementById('kpiIn').textContent = fmtVnd(inc);
      document.getElementById('kpiInSub').textContent = cIn + ' giao dịch hợp lệ';
      document.getElementById('kpiOut').textContent = fmtVnd(exp);
      document.getElementById('kpiOutSub').textContent = cOut + ' giao dịch hợp lệ';
      document.getElementById('kpiEx').textContent = fmtVnd(ex);
      document.getElementById('kpiExSub').textContent = cEx + ' khoản vay/nội bộ';
    }

    function renderChart() {
      const ctx = document.getElementById('cfChart').getContext('2d');
      if (chartInstance) chartInstance.destroy();
      chartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
          labels: state.chartData.map((d) => d.label),
          datasets: [
            { label: 'Tiền vào', data: state.chartData.map((d) => d.income), backgroundColor: '#16C784', borderRadius: 5 },
            { label: 'Tiền ra', data: state.chartData.map((d) => d.expense), backgroundColor: '#F05252', borderRadius: 5 },
            { label: 'Thực dương', type: 'line', data: state.chartData.map((d) => d.net), borderColor: '#38BDF8', backgroundColor: '#38BDF8', tension: 0.25, borderWidth: 2, pointRadius: 3 },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#8B9BB0' } } },
          scales: {
            x: { ticks: { color: '#6E8096' }, grid: { display: false } },
            y: { ticks: { color: '#6E8096' }, grid: { color: '#1E2936' } },
          },
        },
      });
    }

    function renderTable() {
      const q = normVn(document.getElementById('searchBox').value);
      const rows = state.transactions.filter((tx) => {
        if (!q) return true;
        return normVn(tx.description).includes(q) || String(tx.amount).includes(q.replace(/[.,\\s]/g, ''));
      });
      document.getElementById('txCountSub').textContent = 'Hiển thị ' + rows.length + ' / ' + state.transactions.length + ' giao dịch';
      const tbody = document.getElementById('txBody');
      if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:36px;color:var(--muted);">Chưa có giao dịch nào trong khoảng thời gian này.</td></tr>';
        return;
      }
      tbody.innerHTML = rows.map((tx) => {
        const isIn = tx.type === 'INCOME';
        const amtCls = tx.isExcluded ? 'text-amber' : isIn ? 'text-green' : 'text-red';
        const badge = isIn ? '<span class="badge badge-in">Tiền vào</span>' : '<span class="badge badge-out">Tiền ra</span>';
        const exBadge = tx.isExcluded ? '<div class="badge badge-ex">' + (tx.excludedReason || 'Đã loại trừ') + '</div>' : '';
        return '<tr class="' + (tx.isExcluded ? 'excluded' : '') + '">' +
          '<td class="mono" style="white-space:nowrap;font-size:12px;color:#CBD5E1;">' + fmtDate(tx.transactionDate) + '</td>' +
          '<td><div class="desc-text">' + tx.description.replace(/</g, '&lt;') + '</div>' + exBadge + '</td>' +
          '<td>' + badge + '</td>' +
          '<td class="num ' + amtCls + '" style="text-align:right;font-weight:600;white-space:nowrap;">' + fmtVnd(isIn ? tx.amount : -tx.amount, true) + '</td>' +
          '<td style="text-align:right;"><label class="switch"><input type="checkbox" ' + (tx.isExcluded ? 'checked' : '') + ' onchange="toggleTx(' + tx.id + ', this.checked)" /><span class="slider"></span></label></td>' +
        '</tr>';
      }).join('');
    }

    async function toggleTx(id, checked) {
      const tx = state.transactions.find((t) => t.id === id);
      if (!tx) return;
      tx.isExcluded = checked;
      tx.excludedReason = checked ? 'Loại trừ thủ công' : null;
      recomputeAndRenderKpis();
      renderTable();
      try {
        const data = await apiFetch('/api/transactions/' + id + '/toggle', {
          method: 'POST',
          body: JSON.stringify({ isExcluded: checked }),
        });
        Object.assign(tx, data.transaction);
        await loadDashboard();
      } catch (e) {
        showToast(e.message, true);
        loadDashboard();
      }
    }

    async function loadDashboard() {
      const params = new URLSearchParams({ preset: state.preset, chartDays: String(state.chartDays) });
      if (state.preset === 'custom') {
        params.set('startDate', document.getElementById('startDate').value);
        params.set('endDate', document.getElementById('endDate').value);
      }
      const data = await apiFetch('/api/dashboard?' + params.toString());
      state.transactions = data.transactions || [];
      state.chartData = data.chartData || [];
      document.getElementById('startDate').value = data.range.startKey;
      document.getElementById('endDate').value = data.range.endKey;
      document.getElementById('rangeText').textContent = data.range.startKey + ' → ' + data.range.endKey;
      const syncTxt = data.meta.lastSyncAt ? 'Đồng bộ gần nhất: ' + fmtDate(data.meta.lastSyncAt) : 'Chưa đồng bộ';
      document.getElementById('metaLine').textContent = syncTxt + '  •  Quét tự động: mỗi ' + data.meta.syncIntervalMinutes + ' phút  •  Báo cáo Telegram: ' + data.meta.dailyReportTime + ' (VN)';
      recomputeAndRenderKpis();
      renderChart();
      renderTable();
    }

    async function syncNow() {
      const btn = document.getElementById('btnSync');
      btn.disabled = true; btn.textContent = '⏳ Đang quét Gmail...';
      try {
        const res = await apiFetch('/api/sync', { method: 'POST' });
        showToast(res.message, !res.success);
        await loadDashboard();
      } catch (e) { showToast(e.message, true); }
      finally { btn.disabled = false; btn.textContent = '🔄 Đồng bộ Gmail ngay'; }
    }

    async function sendTestTelegram() {
      const btn = document.getElementById('btnTestTg');
      btn.disabled = true;
      try {
        const res = await apiFetch('/api/telegram/test', { method: 'POST' });
        showToast(res.message, !res.success);
      } catch (e) { showToast(e.message, true); }
      finally { btn.disabled = false; }
    }

    async function seedMock() {
      try {
        const res = await apiFetch('/api/seed', { method: 'POST' });
        showToast(res.message);
        setPreset('7d');
      } catch (e) { showToast(e.message, true); }
    }

    async function clearMock() {
      try {
        const res = await apiFetch('/api/seed', { method: 'DELETE' });
        showToast(res.message);
        await loadDashboard();
      } catch (e) { showToast(e.message, true); }
    }

    async function loadSettings() {
      const data = await apiFetch('/api/settings');
      const s = data.settings;
      document.getElementById('sKeyword').value = s.bankSearchKeyword;
      document.getElementById('sInterval').value = s.syncIntervalMinutes;
      document.getElementById('sReportTime').value = s.dailyReportTime;
      document.getElementById('sAutoSync').checked = s.autoSyncEnabled;
      document.getElementById('sDailyReport').checked = s.dailyReportEnabled;
      document.getElementById('sInstantAlert').checked = s.instantAlertEnabled;
      state.keywords = s.excludeKeywords || [];
      renderKeywords();
    }

    function renderKeywords() {
      document.getElementById('kwList').innerHTML = state.keywords.map((k, idx) =>
        '<span class="kw-chip">' + k.replace(/</g, '&lt;') + '<button onclick="removeKw(' + idx + ')">×</button></span>'
      ).join('');
    }

    function addKeyword() {
      const inp = document.getElementById('newKwInput');
      const val = inp.value.trim();
      if (val && !state.keywords.includes(val)) {
        state.keywords.push(val);
        renderKeywords();
      }
      inp.value = '';
    }

    function removeKw(idx) {
      state.keywords.splice(idx, 1);
      renderKeywords();
    }

    async function saveSettings() {
      try {
        const res = await apiFetch('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({
            bankSearchKeyword: document.getElementById('sKeyword').value,
            syncIntervalMinutes: Number(document.getElementById('sInterval').value),
            dailyReportTime: document.getElementById('sReportTime').value,
            autoSyncEnabled: document.getElementById('sAutoSync').checked,
            dailyReportEnabled: document.getElementById('sDailyReport').checked,
            instantAlertEnabled: document.getElementById('sInstantAlert').checked,
            excludeKeywords: state.keywords,
          }),
        });
        showToast(res.message);
      } catch (e) { showToast(e.message, true); }
    }

    if (${passwordConfigured ? 'true' : 'false'} && state.authToken) {
      loadDashboard().then(() => {
        document.getElementById('authGate').classList.add('hidden');
        document.getElementById('appHeader').classList.remove('hidden');
        document.getElementById('appMain').classList.remove('hidden');
      }).catch(() => {});
    }
  </script>
</body>
</html>`;
}

module.exports = { renderDashboardHtml };

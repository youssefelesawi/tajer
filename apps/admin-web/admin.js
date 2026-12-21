/* لوحة إدارة المهندس — نسخة الويب
   تعمل مباشرة على نفس مشروع Firebase ونفس كولكشن التراخيص الذي يقرأه برنامج المهندس. */
(function () {
  'use strict';

  var API_KEY = 'AIzaSyBQFrR3WnhkxqJIv01ISsACGt7-c-wZUnw';
  var PROJECT = 'tajebyyoussef';
  var DOCS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
  var STORE = 'elmohandesAdminSession';

  var session = null;
  var licenses = [];
  var tenants = [];
  var view = 'overview';
  var filter = 'all';
  var search = '';
  var searchAcc = '';
  var lastCodes = [];
  var meta = {};
  var audit = [];
  var editing = null;

  var $ = function (id) { return document.getElementById(id); };

  /* ---------- أدوات ---------- */

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function num(v) {
    return new Intl.NumberFormat('ar-EG').format(Number(v) || 0);
  }

  function dateText(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('ar-EG', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function statusOf(status) {
    if (status === 'activated' || status === 'active') return { cls: 'on', text: 'مفعّل' };
    if (status === 'blocked') return { cls: 'off', text: 'محظور' };
    return { cls: 'wait', text: 'غير مفعّل' };
  }

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    var ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    return Promise.resolve();
  }

  function errText(err) {
    var raw = String((err && err.message) || err || '');
    if (raw.indexOf('PERMISSION_DENIED') >= 0 || raw.indexOf('403') >= 0) return 'الصلاحية مرفوضة — تأكد أن الحساب مدير نظام.';
    if (raw.indexOf('INVALID_ARGUMENT') >= 0) return 'بيانات غير صالحة.';
    if (raw.indexOf('NOT_FOUND') >= 0) return 'غير موجود.';
    if (raw.indexOf('UNAUTHENTICATED') >= 0 || raw.indexOf('401') >= 0) return 'انتهت الجلسة، سجّل الدخول من جديد.';
    return raw || 'حصل خطأ غير متوقع.';
  }

  /* ---------- Firebase ---------- */

  function signIn(email, password) {
    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password, returnSecureToken: true })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var code = (data && data.error && data.error.message) || '';
          if (code.indexOf('INVALID_PASSWORD') >= 0 || code.indexOf('INVALID_LOGIN_CREDENTIALS') >= 0 || code.indexOf('EMAIL_NOT_FOUND') >= 0) {
            throw new Error('البريد أو كلمة المرور غير صحيحة.');
          }
          if (code.indexOf('TOO_MANY_ATTEMPTS') >= 0) throw new Error('محاولات كثيرة، حاول بعد قليل.');
          throw new Error('تعذر تسجيل الدخول.');
        }
        return data;
      });
    });
  }

  function refreshSession(refreshToken) {
    return fetch('https://securetoken.googleapis.com/v1/token?key=' + API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString()
    }).then(function (res) { return res.json(); }).then(function (data) {
      if (!data.id_token) throw new Error('انتهت الجلسة.');
      return { token: data.id_token, refreshToken: data.refresh_token || refreshToken, uid: data.user_id };
    });
  }

  function fs(path, opts) {
    opts = opts || {};
    var url = DOCS + path + (path.indexOf('?') >= 0 ? '&' : '?') + 'key=' + API_KEY;
    return fetch(url, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      if (res.status === 404) return null;
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var msg = (data && data.error && (data.error.message || data.error.status)) || ('HTTP ' + res.status);
          var e = new Error(msg);
          e.status = res.status;
          throw e;
        }
        return data;
      });
    });
  }

  function listAll(path) {
    var out = [];
    function page(token) {
      var q = path + '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : '');
      return fs(q).then(function (data) {
        if (!data) return out;
        if (data.documents) out = out.concat(data.documents);
        if (data.nextPageToken) return page(data.nextPageToken);
        return out;
      });
    }
    return page('');
  }

  function val(field) {
    if (!field) return '';
    if (field.stringValue !== undefined) return field.stringValue;
    if (field.integerValue !== undefined) return Number(field.integerValue);
    if (field.booleanValue !== undefined) return field.booleanValue;
    if (field.timestampValue !== undefined) return field.timestampValue;
    if (field.mapValue) return mapOf(field.mapValue.fields || {});
    if (field.arrayValue) return (field.arrayValue.values || []).map(val);
    if (field.nullValue !== undefined) return null;
    return '';
  }

  function mapOf(fields) {
    var out = {};
    Object.keys(fields || {}).forEach(function (k) { out[k] = val(fields[k]); });
    return out;
  }

  function docOf(doc) {
    var fields = (doc && doc.fields) || {};
    var out = { id: (doc.name || '').split('/').pop() };
    Object.keys(fields).forEach(function (k) { out[k] = val(fields[k]); });
    return out;
  }

  function isAdmin(uid) {
    return fs('/admins/' + uid).then(function (doc) {
      if (!doc) return false;
      var enabled = doc.fields && doc.fields.enabled;
      if (!enabled) return true;
      return enabled.booleanValue !== false;
    }).catch(function () { return false; });
  }

  /* ---------- تحميل البيانات ---------- */

  function loadAll() {
    return Promise.all([listAll('/licenses'), listAll('/tenants'), listAll('/adminMeta'), listAll('/adminAudit')]).then(function (res) {
      licenses = (res[0] || []).map(docOf);
      tenants = (res[1] || []).map(docOf);
      meta = {};
      (res[2] || []).forEach(function (d) { meta[d.name.split('/').pop()] = docOf(d); });
      audit = (res[3] || []).map(docOf).sort(function (a, b) {
        return (Date.parse(b.at || '') || 0) - (Date.parse(a.at || '') || 0);
      });
      licenses.sort(function (a, b) {
        var da = Date.parse(a.createdAt || a.activatedAt || '') || 0;
        var db = Date.parse(b.createdAt || b.activatedAt || '') || 0;
        return db - da;
      });
      render();
    });
  }

  function merchantName(lic) {
    if (lic.merchant && lic.merchant.name) return lic.merchant.name;
    if (lic.issuedFor) return lic.issuedFor;
    return '';
  }

  /* ---------- العرض ---------- */

  function render() {
    renderStats();
    renderRecent();
    renderKeys();
    renderAccounts();
  }

  function renderStats() {
    var active = licenses.filter(function (l) { return l.status === 'activated' || l.status === 'active'; });
    var blocked = licenses.filter(function (l) { return l.status === 'blocked'; });
    var issued = licenses.filter(function (l) { return l.status === 'issued'; });
    $('stAccounts').textContent = num(active.length + blocked.length);
    $('stActive').textContent = num(active.length);
    $('stActiveSub').textContent = (active.length + blocked.length)
      ? '٪' + num(Math.round((active.length / (active.length + blocked.length)) * 100)) + ' من الحسابات'
      : '—';
    $('stBlocked').textContent = num(blocked.length);
    $('stCodes').textContent = num(licenses.length);
    $('stCodesSub').textContent = num(issued.length) + ' غير مفعّل';
  }

  function rowHtml(lic) {
    var st = statusOf(lic.status);
    var name = merchantName(lic);
    var acts = [];
    acts.push('<button class="btn btn-quiet" data-copy="' + esc(lic.id) + '">نسخ</button>');
    if (lic.status === 'activated' || lic.status === 'active') {
      acts.push('<button class="btn btn-danger" data-block="' + esc(lic.id) + '">حظر</button>');
    } else if (lic.status === 'blocked') {
      acts.push('<button class="btn btn-quiet" data-unblock="' + esc(lic.id) + '">إلغاء الحظر</button>');
    } else if (lic.status === 'issued') {
      acts.push('<button class="btn btn-danger" data-delete="' + esc(lic.id) + '">حذف</button>');
    }
    return '<div class="row">' +
      '<span class="id">' + esc(lic.id.slice(0, 10)) + '…</span>' +
      '<span class="pill ' + st.cls + '"><i></i>' + st.text + '</span>' +
      '<span class="name">' + (name ? esc(name) : '<span class="muted">—</span>') + '</span>' +
      '<span class="date">' + dateText(lic.createdAt || lic.activatedAt) + '</span>' +
      '<span class="acts">' + acts.join('') + '</span>' +
      '</div>';
  }

  function bindRows(root) {
    root.querySelectorAll('[data-copy]').forEach(function (b) {
      b.addEventListener('click', function () {
        copy(b.dataset.copy).then(function () { toast('تم نسخ المعرّف'); });
      });
    });
    root.querySelectorAll('[data-block]').forEach(function (b) {
      b.addEventListener('click', function () { askBlock(b.dataset.block); });
    });
    root.querySelectorAll('[data-unblock]').forEach(function (b) {
      b.addEventListener('click', function () { setStatus(b.dataset.unblock, 'activated', 'تم إلغاء الحظر'); });
    });
    root.querySelectorAll('[data-edit]').forEach(function (b) {
      b.addEventListener('click', function () { openEdit(b.dataset.edit); });
    });
    root.querySelectorAll('[data-delete]').forEach(function (b) {
      b.addEventListener('click', function () { askDelete(b.dataset.delete); });
    });
  }

  function renderRecent() {
    var box = $('recentList');
    var list = licenses.slice(0, 6);
    if (!list.length) {
      box.innerHTML = '<p class="empty">لا توجد تراخيص بعد.</p>';
      return;
    }
    box.innerHTML = list.map(rowHtml).join('');
    bindRows(box);
  }

  function renderKeys() {
    var term = search.trim().toLowerCase();
    var list = licenses.filter(function (l) {
      if (filter === 'issued' && l.status !== 'issued') return false;
      if (filter === 'active' && !(l.status === 'activated' || l.status === 'active')) return false;
      if (filter === 'blocked' && l.status !== 'blocked') return false;
      if (!term) return true;
      var hay = [l.id, merchantName(l), l.merchant && l.merchant.phone, l.merchant && l.merchant.email]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(term) >= 0;
    });
    var box = $('keysList');
    box.innerHTML = list.length ? list.map(rowHtml).join('') : '<p class="empty">لا توجد نتائج مطابقة.</p>';
    bindRows(box);
    $('keysFoot').textContent = num(list.length) + ' من ' + num(licenses.length) + ' كود';
  }

  function renderAccounts() {
    var term = searchAcc.trim().toLowerCase();
    var list = licenses.filter(function (l) {
      if (!l.tenantId) return false;
      if (!term) return true;
      var hay = [merchantName(l), l.merchant && l.merchant.phone, l.merchant && l.merchant.email, l.tenantId]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(term) >= 0;
    });
    var box = $('accountsList');
    if (!list.length) {
      box.innerHTML = '<p class="empty">لا توجد حسابات مفعّلة.</p>';
      return;
    }
    box.innerHTML = list.map(function (lic) {
      var st = statusOf(lic.status);
      var t = tenants.filter(function (x) { return x.id === lic.tenantId; })[0] || {};
      var name = merchantName(lic) || ('حساب ' + String(lic.tenantId).slice(0, 6));
      var act = '<button class="btn btn-quiet" data-edit="' + esc(lic.id) + '">تعديل</button>'
        + ((lic.status === 'blocked')
          ? '<button class="btn btn-quiet" data-unblock="' + esc(lic.id) + '">إلغاء الحظر</button>'
          : '<button class="btn btn-danger" data-block="' + esc(lic.id) + '">حظر الحساب</button>');
      return '<div class="row">' +
        '<span class="name">' + esc(name) + '</span>' +
        '<span class="pill ' + st.cls + '"><i></i>' + st.text + '</span>' +
        '<span class="date">' + esc((lic.merchant && lic.merchant.phone) || '—') + '</span>' +
        '<span class="date">' + dateText(lic.activatedAt || lic.createdAt) + '</span>' +
        '<span class="acts">' + act + '</span>' +
        '</div>';
    }).join('');
    bindRows(box);
  }

  /* ---------- الأفعال ---------- */

  function setStatus(id, status, okMsg) {
    return fs('/licenses/' + id + '?updateMask.fieldPaths=status', {
      method: 'PATCH',
      body: { fields: { status: { stringValue: status } } }
    }).then(function () {
      toast(okMsg);
      return loadAll();
    }).catch(function (e) { toast('تعذر التغيير: ' + errText(e)); });
  }

  function askBlock(id) {
    var lic = licenses.filter(function (l) { return l.id === id; })[0] || {};
    var name = merchantName(lic) || 'هذا الحساب';
    confirmBox('حظر ' + name + '؟', 'سيتوقف التفعيل على جهازه عند أول تحقق من الترخيص، ويظهر له أن الحساب موقوف من لوحة الإدارة.', 'حظر', function () {
      return setStatus(id, 'blocked', 'تم حظر الحساب');
    });
  }

  function askDelete(id) {
    confirmBox('حذف الكود؟', 'الكود غير مستخدم. بعد الحذف لا يمكن تفعيله مرة أخرى.', 'حذف', function () {
      return fs('/licenses/' + id, { method: 'DELETE' }).then(function () {
        toast('تم حذف الكود');
        return loadAll();
      }).catch(function (e) { toast('تعذر الحذف: ' + errText(e)); });
    });
  }

  var confirmAction = null;
  function confirmBox(title, text, yesLabel, action) {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmYes').textContent = yesLabel;
    confirmAction = action;
    $('confirmModal').hidden = false;
  }

  /* ---------- توليد الأكواد ---------- */

  var ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function randomKey() {
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    var chars = [];
    for (var i = 0; i < 16; i++) chars.push(ALPHABET[bytes[i] % ALPHABET.length]);
    return chars.join('').replace(/(.{4})(?=.)/g, '$1-');
  }

  function sha256Hex(text) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return b.toString(16).padStart(2, '0');
      }).join('');
    });
  }

  function createKeys(count, opts) {
    var jobs = [];
    var codes = [];
    for (var i = 0; i < count; i++) {
      (function () {
        var key = randomKey();
        codes.push(key);
        jobs.push(sha256Hex(key.trim().toUpperCase()).then(function (hash) {
          var fields;
          if (opts.kind === 'trial') {
            var expires = new Date(Date.now() + opts.days * 86400000);
            fields = {
              status: { stringValue: 'issued' },
              tenantId: { stringValue: '' },
              activationType: { stringValue: 'code' },
              expiresAt: { timestampValue: expires.toISOString() },
              trialDurationDays: { integerValue: String(opts.days) },
              issuedFor: { stringValue: opts.name },
              merchant: {
                mapValue: {
                  fields: {
                    name: { stringValue: opts.name },
                    phone: { stringValue: opts.phone },
                    email: { stringValue: opts.email },
                    address: { stringValue: opts.address }
                  }
                }
              }
            };
          } else {
            fields = { status: { stringValue: 'issued' }, tenantId: { stringValue: '' } };
          }
          return fs('/licenses/' + hash, { method: 'PATCH', body: { fields: fields } });
        }));
      })();
    }
    return Promise.all(jobs).then(function () { return codes; });
  }

  function showCodes(codes, opts) {
    lastCodes = codes;
    $('codesNote').textContent = opts.kind === 'trial'
      ? ('أكواد بصلاحية ' + opts.days + ' يوم' + (opts.name ? ' — ' + opts.name : '') + '. تُعرض مرة واحدة فقط.')
      : 'أكواد دائمة. تُعرض مرة واحدة فقط، فانسخها الآن.';
    $('codesBox').innerHTML = codes.map(function (c) { return '<div>' + esc(c) + '</div>'; }).join('');
    $('codesModal').hidden = false;
  }

  /* ---------- التنقل ---------- */

  function showView(name) {
    view = name;
    ['overview', 'keys', 'accounts', 'me'].forEach(function (v) {
      $('view-' + v).hidden = (v !== name);
    });
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('on', t.dataset.view === name);
    });
  }

  /* ---------- الدخول ---------- */

  function openShell() {
    $('gate').hidden = true;
    $('shell').hidden = false;
    $('whoMail').textContent = session.email || '';
    $('meMail').textContent = session.email || '';
    showView('overview');
  }

  function showGate(msg) {
    $('shell').hidden = true;
    $('gate').hidden = false;
    $('loginErr').textContent = msg || '';
  }

  function boot() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) {}
    if (!saved || !saved.refreshToken) { showGate(''); return; }
    refreshSession(saved.refreshToken).then(function (fresh) {
      session = { token: fresh.token, refreshToken: fresh.refreshToken, uid: fresh.uid, email: saved.email };
      var liveEmail = emailFromToken(fresh.token);
      if (liveEmail) session.email = liveEmail;
      return isAdmin(fresh.uid).then(function (ok) {
        if (!ok) throw new Error('not-admin');
        localStorage.setItem(STORE, JSON.stringify(session));
        openShell();
        return loadAll().catch(function (e) { toast(errText(e)); });
      });
    }).catch(function (e) {
      localStorage.removeItem(STORE);
      showGate(e && e.message === 'not-admin' ? 'الحساب ده مش مدير نظام.' : 'انتهت الجلسة، سجّل الدخول من جديد.');
    });
  }

  /* ---------- الأحداث ---------- */

  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var email = $('email').value.trim();
    var password = $('password').value;
    if (!email || !password) { $('loginErr').textContent = 'اكتب البريد وكلمة المرور.'; return; }
    $('loginBtn').disabled = true;
    $('loginErr').textContent = 'جاري الدخول...';
    signIn(email, password).then(function (data) {
      session = { token: data.idToken, refreshToken: data.refreshToken, uid: data.localId, email: email };
      return isAdmin(data.localId).then(function (ok) {
        if (!ok) { session = null; throw new Error('الحساب ده مش مدير نظام.'); }
        localStorage.setItem(STORE, JSON.stringify(session));
        $('loginErr').textContent = '';
        $('password').value = '';
        openShell();
        return loadAll().catch(function (err) { toast(errText(err)); });
      });
    }).catch(function (err) {
      $('loginErr').textContent = errText(err);
    }).then(function () { $('loginBtn').disabled = false; });
  });

  $('signOut').addEventListener('click', function () {
    localStorage.removeItem(STORE);
    session = null;
    licenses = [];
    tenants = [];
    showGate('');
  });

  $('refreshBtn').addEventListener('click', function () {
    loadAll().then(function () { toast('تم التحديث'); }).catch(function (e) { toast(errText(e)); });
  });

  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () { showView(t.dataset.view); });
  });

  document.querySelectorAll('[data-open-new]').forEach(function (b) {
    b.addEventListener('click', function () {
      $('newModal').hidden = false;
      $('codesBox').innerHTML = '';
    });
  });

  document.querySelectorAll('[data-close-new]').forEach(function (b) {
    b.addEventListener('click', function () { $('newModal').hidden = true; });
  });
  document.querySelectorAll('[data-close-codes]').forEach(function (b) {
    b.addEventListener('click', function () { $('codesModal').hidden = true; });
  });

  $('kind').addEventListener('change', function () {
    $('trialFields').hidden = $('kind').value !== 'trial';
  });

  $('createBtn').addEventListener('click', function () {
    var count = Math.max(1, Math.min(50, Number($('count').value) || 1));
    var kind = $('kind').value;
    var opts = { kind: kind, days: 30, name: '', phone: '', email: '', address: '' };
    if (kind === 'trial') {
      opts.days = Math.max(1, Math.min(3650, Number($('tDays').value) || 30));
      opts.name = $('tName').value.trim();
      opts.phone = $('tPhone').value.trim();
      opts.email = $('tEmail').value.trim();
      opts.address = $('tAddress').value.trim();
      if (!opts.name) { toast('اكتب اسم التاجر'); return; }
      if (!opts.phone) { toast('اكتب رقم الهاتف'); return; }
      if (!opts.email) { toast('اكتب البريد'); return; }
    }
    $('createBtn').disabled = true;
    createKeys(count, opts).then(function (codes) {
      $('newModal').hidden = true;
      showCodes(codes, opts);
      return loadAll();
    }).catch(function (e) {
      toast('تعذر الإنشاء: ' + errText(e));
    }).then(function () { $('createBtn').disabled = false; });
  });

  $('copyAll').addEventListener('click', function () {
    copy(lastCodes.join('\n')).then(function () { toast('تم نسخ الأكواد'); });
  });

  $('downloadCodes').addEventListener('click', function () {
    var text = 'أكواد تفعيل المهندس\n' + new Date().toLocaleString('ar-EG') + '\n\n' + lastCodes.join('\n') + '\n';
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'elmohandes-codes.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  });

  $('confirmNo').addEventListener('click', function () {
    $('confirmModal').hidden = true;
    confirmAction = null;
  });
  $('confirmYes').addEventListener('click', function () {
    var fn = confirmAction;
    $('confirmModal').hidden = true;
    confirmAction = null;
    if (fn) fn();
  });

  $('search').addEventListener('input', function () {
    search = $('search').value;
    renderKeys();
  });
  $('searchAcc').addEventListener('input', function () {
    searchAcc = $('searchAcc').value;
    renderAccounts();
  });

  document.querySelectorAll('#filters .chip').forEach(function (c) {
    c.addEventListener('click', function () {
      filter = c.dataset.filter;
      document.querySelectorAll('#filters .chip').forEach(function (x) {
        x.classList.toggle('on', x === c);
      });
      renderKeys();
    });
  });

  /* ---------- حسابي ---------- */

  function authError(data) {
    var code = String((data && data.error && data.error.message) || '');
    if (code.indexOf('EMAIL_EXISTS') >= 0) return 'البريد ده مستخدم بالفعل.';
    if (code.indexOf('INVALID_EMAIL') >= 0) return 'صيغة البريد غير صحيحة.';
    if (code.indexOf('WEAK_PASSWORD') >= 0) return 'كلمة المرور ضعيفة، اختار كلمة أقوى.';
    if (code.indexOf('INVALID_PASSWORD') >= 0 || code.indexOf('INVALID_LOGIN_CREDENTIALS') >= 0) return 'كلمة المرور الحالية غير صحيحة.';
    if (code.indexOf('TOO_MANY_ATTEMPTS') >= 0) return 'محاولات كثيرة، حاول بعد قليل.';
    if (code.indexOf('REQUIRES_RECENT_LOGIN') >= 0) return 'سجّل الدخول من جديد ثم أعد المحاولة.';
    if (code.indexOf('OPERATION_NOT_ALLOWED') >= 0) return 'العملية دي مش مسموحة للحساب ده.';
    return 'تعذر الحفظ، حاول تاني.';
  }

  function updateAccount(freshToken, payload) {
    var body = { idToken: freshToken, returnSecureToken: true };
    Object.keys(payload).forEach(function (k) { body[k] = payload[k]; });
    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:update?key=' + API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error(authError(data));
        return data;
      });
    });
  }

  function applySession(data) {
    session = { token: data.idToken, refreshToken: data.refreshToken, uid: data.localId, email: data.email };
    localStorage.setItem(STORE, JSON.stringify(session));
    $('whoMail').textContent = session.email;
    $('meMail').textContent = session.email;
  }

  function emailFromToken(idToken) {
    try {
      var part = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      var json = decodeURIComponent(atob(part).split('').map(function (c) {
        return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
      }).join(''));
      return JSON.parse(json).email || '';
    } catch (e) { return ''; }
  }

  function sendEmailChange(freshToken, next) {
    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=' + API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'VERIFY_AND_CHANGE_EMAIL', idToken: freshToken, newEmail: next })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error(authError(data));
        return data;
      });
    });
  }

  $('emailForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var next = $('newEmail').value.trim();
    var pass = $('emailPass').value;
    var msg = $('emailMsg');
    msg.className = 'form-msg';
    if (!next) { msg.textContent = 'اكتب البريد الجديد.'; return; }
    if (!pass) { msg.textContent = 'اكتب كلمة المرور الحالية.'; return; }
    msg.textContent = 'جاري الإرسال...';
    signIn(session.email, pass).then(function (fresh) {
      return sendEmailChange(fresh.idToken, next).then(function () {
        msg.className = 'form-msg ok';
        msg.textContent = 'بعتنالك رسالة تأكيد على البريد الجديد (' + next + '). افتح الرابط اللي فيها وبعدها البريد بيتغيّر تلقائيًا — بيانات التراخيص والحسابات مربوطة بمعرّف الحساب، فمفيش حاجة تانية تتغيّر.';
        $('emailPass').value = '';
        $('newEmail').value = '';
        toast('تم إرسال رسالة التأكيد');
      });
    }).catch(function (err) {
      msg.className = 'form-msg bad';
      msg.textContent = err.message || 'تعذر الإرسال.';
    });
  });

  $('passForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var oldPass = $('oldPass').value;
    var p1 = $('newPass').value;
    var p2 = $('newPass2').value;
    var msg = $('passMsg');
    msg.className = 'form-msg';
    if (!oldPass) { msg.textContent = 'اكتب كلمة المرور الحالية.'; return; }
    if (p1.length < 8) { msg.textContent = 'كلمة المرور الجديدة لازم ٨ أحرف على الأقل.'; return; }
    if (p1 !== p2) { msg.textContent = 'التأكيد مش مطابق.'; return; }
    msg.textContent = 'جاري الحفظ...';
    signIn(session.email, oldPass).then(function (fresh) {
      return updateAccount(fresh.idToken, { password: p1 }).then(function (data) {
        applySession(data);
        msg.className = 'form-msg ok';
        msg.textContent = 'تم تغيير كلمة المرور، وأنت مسجّل الدخول.';
        $('oldPass').value = '';
        $('newPass').value = '';
        $('newPass2').value = '';
        toast('تم تغيير كلمة المرور');
      });
    }).catch(function (err) {
      msg.className = 'form-msg bad';
      msg.textContent = err.message || 'تعذر الحفظ.';
    });
  });

  /* ---------- تعديل حساب ---------- */

  function isoDate(value) {
    return value ? new Date(value + 'T23:59:59').toISOString() : null;
  }

  function dateInputValue(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function openEdit(licenseId) {
    var lic = licenses.filter(function (l) { return l.id === licenseId; })[0];
    if (!lic) return;
    editing = lic;
    var m = meta[lic.tenantId] || {};
    $('editTitle').textContent = 'تعديل حساب ' + (merchantName(lic) || '');
    $('edName').value = (lic.merchant && lic.merchant.name) || '';
    $('edPhone').value = (lic.merchant && lic.merchant.phone) || '';
    $('edEmail').value = (lic.merchant && lic.merchant.email) || '';
    $('edOrg').value = m.orgName || '';
    $('edNote').value = m.note || '';
    $('edExpiry').value = dateInputValue(lic.expiresAt);
    $('edStatus').value = lic.status === 'blocked' ? 'blocked' : 'activated';
    $('editMsg').textContent = '';
    $('editMsg').className = 'form-msg';
    $('edMax').value = lic.maxDevices || 1;
    renderDevices(lic);
    renderAudit();
    $('editModal').hidden = false;
  }

  function renderAudit() {
    var box = $('editAudit');
    if (!editing) { box.innerHTML = ''; return; }
    var rows = audit.filter(function (a) { return a.target === editing.tenantId; }).slice(0, 6);
    box.innerHTML = '<div class="sectlbl">سجل التعديلات</div>' + (rows.length ? rows.map(function (a) {
      return '<div class="audit-row"><span>' + esc(a.action || '') + '</span><span>' +
        esc(a.actorEmail || a.actor || '') + '</span><span>' + dateText(a.at) + '</span></div>';
    }).join('') : '<p class="muted">مفيش تعديلات مسجّلة.</p>');
  }

  function logAudit(action, details) {
    if (!editing) return Promise.resolve();
    return fs('/adminAudit', {
      method: 'POST',
      body: {
        fields: {
          actor: { stringValue: session.uid },
          actorEmail: { stringValue: session.email || '' },
          action: { stringValue: action },
          target: { stringValue: editing.tenantId },
          details: { stringValue: details || '' },
          at: { timestampValue: new Date().toISOString() }
        }
      }
    });
  }

  $('saveEdit').addEventListener('click', function () {
    if (!editing) return;
    var lic = editing;
    var msg = $('editMsg');
    var name = $('edName').value.trim();
    var phone = $('edPhone').value.trim();
    var email = $('edEmail').value.trim();
    var org = $('edOrg').value.trim();
    var note = $('edNote').value.trim();
    var status = $('edStatus').value;
    var expiry = $('edExpiry').value;
    var changed = [];

    if (!name) { msg.className = 'form-msg bad'; msg.textContent = 'الاسم مطلوب.'; return; }

    var fields = {};
    var paths = [];
    var curMerchant = lic.merchant || {};
    if (name !== (curMerchant.name || '') || phone !== (curMerchant.phone || '') || email !== (curMerchant.email || '')) {
      fields.merchant = { mapValue: { fields: {
        name: { stringValue: name },
        phone: { stringValue: phone },
        email: { stringValue: email }
      } } };
      paths.push('merchant');
      changed.push('بيانات التاجر');
    }
    if (status !== (lic.status === 'blocked' ? 'blocked' : 'activated')) {
      fields.status = { stringValue: status };
      paths.push('status');
      changed.push('الحالة');
    }
    var curExpiry = dateInputValue(lic.expiresAt);
    var maxDevices = Math.max(1, Math.min(20, Number($('edMax').value) || 1));
    if (maxDevices !== Number(lic.maxDevices || 1)) {
      fields.maxDevices = { integerValue: String(maxDevices) };
      paths.push('maxDevices');
      changed.push('عدد الأجهزة المسموح');
    }
    if (expiry !== curExpiry) {
      var iso = isoDate(expiry);
      fields.expiresAt = iso ? { timestampValue: iso } : { nullValue: null };
      paths.push('expiresAt');
      changed.push('تاريخ الانتهاء');
    }

    msg.className = 'form-msg';
    msg.textContent = 'جاري الحفظ...';
    $('saveEdit').disabled = true;

    var jobs = [];
    if (paths.length) {
      fields.updatedAt = { timestampValue: new Date().toISOString() };
      fields.updatedBy = { stringValue: session.uid };
      paths.push('updatedAt');
      paths.push('updatedBy');
      jobs.push(fs('/licenses/' + lic.id + '?updateMask.fieldPaths=' + paths.join('&updateMask.fieldPaths='), {
        method: 'PATCH', body: { fields: fields }
      }));
    }
    var m = meta[lic.tenantId] || {};
    if (org !== (m.orgName || '') || note !== (m.note || '')) {
      jobs.push(fs('/adminMeta/' + lic.tenantId, {
        method: 'PATCH',
        body: { fields: {
          orgName: { stringValue: org },
          note: { stringValue: note },
          updatedAt: { timestampValue: new Date().toISOString() },
          updatedBy: { stringValue: session.uid },
          updatedByEmail: { stringValue: session.email || '' }
        } }
      }));
      changed.push('بيانات إدارية');
    }
    if (!jobs.length) {
      $('saveEdit').disabled = false;
      msg.textContent = 'مفيش تغييرات.';
      return;
    }
    Promise.all(jobs).then(function () {
      return logAudit('تعديل حساب', changed.join('، '));
    }).then(function () {
      msg.className = 'form-msg ok';
      msg.textContent = 'تم الحفظ.';
      toast('تم حفظ التعديلات');
      return loadAll();
    }).then(function () {
      if (editing) {
        var again = licenses.filter(function (l) { return l.id === lic.id; })[0];
        if (again) openEdit(again.id);
      }
    }).catch(function (e) {
      msg.className = 'form-msg bad';
      msg.textContent = 'تعذر الحفظ: ' + errText(e);
    }).then(function () { $('saveEdit').disabled = false; });
  });

  function devicesOf(lic) {
    var list = lic && lic.devices;
    if (!Array.isArray(list)) return [];
    return list.map(function (d, i) {
      return {
        index: i,
        id: (d && d.deviceId) || (d && d.id) || '',
        name: (d && d.name) || 'جهاز',
        at: (d && d.boundAt) || (d && d.at) || ''
      };
    });
  }

  function renderDevices(lic) {
    var box = $('edDevices');
    var list = devicesOf(lic);
    if (!list.length) {
      box.innerHTML = '<div class="sectlbl">الأجهزة المربوطة</div><p class="muted">مفيش أجهزة مربوطة.</p>';
      return;
    }
    box.innerHTML = '<div class="sectlbl">الأجهزة المربوطة (' + num(list.length) + ' من ' + num(lic.maxDevices || 1) + ')</div>' +
      list.map(function (d) {
        return '<div class="dev-row"><span>' + esc(d.name) + '</span>' +
          '<span class="mono">' + esc(String(d.id).slice(0, 12)) + '</span>' +
          '<span>' + dateText(d.at) + '</span>' +
          '<button class="btn btn-danger" data-unbind-device="' + d.index + '">فك ربط</button></div>';
      }).join('');
    box.querySelectorAll('[data-unbind-device]').forEach(function (b) {
      b.addEventListener('click', function () { unbindDevice(Number(b.dataset.unbindDevice)); });
    });
  }

  function unbindDevice(index) {
    if (!editing) return;
    var lic = editing;
    var list = devicesOf(lic);
    var target = list.filter(function (d) { return d.index === index; })[0];
    if (!target) return;
    confirmBox('فك ربط ' + (target.name || 'الجهاز') + '؟', 'هيتشال من الأجهزة المربوطة بالترخيص، فيقدر العميل يفعّل على جهاز جديد لحد عدد الأجهزة المسموح.', 'فك الربط', function () {
      var raw = Array.isArray(lic.devices) ? lic.devices.slice() : [];
      raw.splice(index, 1);
      var values = raw.map(function (d) {
        var fields = {};
        Object.keys(d || {}).forEach(function (k) {
          var v = d[k];
          if (v == null) return;
          fields[k] = (typeof v === 'number') ? { integerValue: String(v) } : { stringValue: String(v) };
        });
        return { mapValue: { fields: fields } };
      });
      var fields = {
        devices: { arrayValue: { values: values } },
        updatedAt: { timestampValue: new Date().toISOString() },
        updatedBy: { stringValue: session.uid }
      };
      var paths = 'devices&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=updatedBy';
      if (lic.deviceId && target.id && lic.deviceId === target.id) {
        paths = 'devices&updateMask.fieldPaths=deviceId&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=updatedBy';
      }
      return fs('/licenses/' + lic.id + '?updateMask.fieldPaths=' + paths, {
        method: 'PATCH', body: { fields: fields }
      }).then(function () {
        return logAudit('فك ربط جهاز', target.name + ' — ' + String(target.id).slice(0, 12));
      }).then(function () {
        toast('تم فك ربط الجهاز');
        return loadAll();
      }).then(function () {
        var again = licenses.filter(function (l) { return l.id === lic.id; })[0];
        if (again) openEdit(again.id);
      }).catch(function (e) {
        $('editMsg').className = 'form-msg bad';
        $('editMsg').textContent = 'تعذر فك الربط: ' + errText(e);
      });
    });
  }

  $('resetPass').addEventListener('click', function () {
    if (!editing) return;
    var email = $('edEmail').value.trim();
    var msg = $('editMsg');
    if (!email) { msg.className = 'form-msg bad'; msg.textContent = 'مفيش بريد للحساب.'; return; }
    msg.className = 'form-msg';
    msg.textContent = 'جاري الإرسال...';
    fetch('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=' + API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: email })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error((data && data.error && data.error.message) || 'تعذر الإرسال.');
        return data;
      });
    }).then(function () {
      msg.className = 'form-msg ok';
      msg.textContent = 'اتبعت رابط تغيير كلمة المرور على ' + email + '.';
      return logAudit('إرسال رابط كلمة المرور', email);
    }).then(function () {
      toast('تم إرسال الرابط');
      return loadAll();
    }).catch(function (e) {
      msg.className = 'form-msg bad';
      msg.textContent = 'تعذر الإرسال: ' + e.message;
    });
  });

  document.querySelectorAll('[data-close-edit]').forEach(function (b) {
    b.addEventListener('click', function () {
      $('editModal').hidden = true;
      editing = null;
    });
  });

  boot();
})();

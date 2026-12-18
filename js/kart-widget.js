/**
 * Müşteri damga kartı penceresi (klasik script; katalog.html ve kart.html ikisi de kullanır).
 * Müşteri: ad + telefon + fiş kodu (6 hane) yazar → işletmenin uygulaması kodu satışla eşleştirip damga işler
 * → kart kendiliğinden güncellenir. Ek sunucu yok: Firestore'daki loyaltyClaims (istek) ve loyaltyCards (kart).
 * Kullanım: KartWidget.mount(element, { businessId, shopName, cardId })
 */
(function () {
  var T = {
    tr: { title: "Damga kartım", consent: "Adın ve telefonun, bu işletmenin damga kartı için işlenir.", consentLink: "Aydınlatma metni", newT: "Kartını aç", newP: "Fişindeki 6 haneli kodu, adını ve telefonunu yaz. Kartın hemen açılır ve damgan işlenir.", name: "Adın", phone: "Telefon", code: "Fiş kodu (6 hane)", send: "Damgamı işle", sending: "Kontrol ediliyor…", wait: "İşletme kodu kontrol ediyor. Birkaç saniye sürer; işletmenin uygulaması kapalıysa açıldığında işlenir.", ok: "Damga eklendi ✓", gift: "🎁 Tebrikler, hediye kazandın!", r_code: "Bu kod geçersiz, kullanılmış ya da süresi dolmuş (7 gün).", r_limit: "Bugün için damga sınırına ulaştın, yarın tekrar dene.", r_rejected: "İşletme üyeliği onaylamadı.", r_net: "Gönderilemedi. İnternetini kontrol edip tekrar dene.", errName: "Adını yaz.", errPhone: "Geçerli bir telefon yaz.", errCode: "Fişteki 6 haneli kodu yaz.", pendT: "Üyeliğin onay bekliyor", pendP: "İşletme seni onaylayınca damgan otomatik işlenecek. Bu sayfayı tekrar açman yeter.", again: "Yeni alışveriş kodu", visits: "alışveriş", last: "son gelişin", qrHint: "İstersen kasada bu QR'ı da okutabilirsin.", tip: "İpucu: tarayıcı menüsünden “Ana ekrana ekle” de, kartın tek dokunuşla açılsın.", of: "damga", left: "{k} damga sonra hediye", giftBanner: "🎁 Hediyen hazır! Kasada göster.", rewardAt: "{n} damgada: {r}", rewardGeneric: "{n} damgada hediye kazanırsın.", days: "gün önce", today: "bugün", none: "—" },
    ar: { title: "بطاقة أختامي", consent: "يُعالَج اسمك ورقم هاتفك لبطاقة أختام هذا المتجر.", consentLink: "نص الإشعار", newT: "افتح بطاقتك", newP: "اكتب الرمز المكوّن من 6 أرقام من الإيصال واسمك وهاتفك. تُفتح بطاقتك فوراً ويُسجَّل ختمك.", name: "اسمك", phone: "الهاتف", code: "رمز الإيصال (6 أرقام)", send: "سجّل ختمي", sending: "جارٍ التحقق…", wait: "المتجر يتحقق من الرمز وقد يستغرق ثوانٍ؛ إن كان تطبيق المتجر مغلقاً فسيُعالَج عند فتحه.", ok: "تمت إضافة الختم ✓", gift: "🎁 مبروك، ربحت هدية!", r_code: "الرمز غير صحيح أو مستخدم أو منتهي (7 أيام).", r_limit: "وصلت إلى حد الأختام اليوم، حاول غداً.", r_rejected: "لم يوافق المتجر على العضوية.", r_net: "تعذّر الإرسال. تحقق من الإنترنت وحاول مجدداً.", errName: "اكتب اسمك.", errPhone: "اكتب رقم هاتف صحيحاً.", errCode: "اكتب الرمز المكوّن من 6 أرقام.", pendT: "عضويتك بانتظار الموافقة", pendP: "عندما يوافق المتجر يُسجَّل ختمك تلقائياً. افتح هذه الصفحة مجدداً.", again: "رمز عملية شراء جديدة", visits: "زيارة", last: "آخر زيارة", qrHint: "يمكنك أيضاً مسح هذا الرمز عند الصندوق.", tip: "نصيحة: من قائمة المتصفح اختر «إضافة إلى الشاشة الرئيسية».", of: "ختم", left: "باقي {k} للهدية", giftBanner: "🎁 هديتك جاهزة! أرِها للكاشير.", rewardAt: "عند {n} أختام: {r}", rewardGeneric: "تربح هدية عند {n} أختام.", days: "يوم مضى", today: "اليوم", none: "—" }
  };
  var CSS = ".kw{font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans Arabic',Arial,sans-serif;color:#2A211B;--ac:#A9553A}.kw *{box-sizing:border-box}" +
    ".kw .kc{background:#FFFDF9;border:1px solid #E6DDD0;border-radius:24px;padding:20px;box-shadow:0 3px 14px #3c28191a}.kw h2{font-size:20px;margin:0 0 6px}.kw p{margin:0 0 12px;line-height:1.5}.kw .soft{color:#6B5E54;font-size:14px}" +
    ".kw label{display:block;font-size:13px;font-weight:700;color:#6B5E54;margin:12px 0 5px}.kw input{width:100%;font:inherit;font-size:16px;padding:13px 14px;border-radius:14px;border:1px solid #E6DDD0;background:#fff;color:#2A211B}.kw input:focus{outline:3px solid #d9a44188;border-color:var(--ac)}" +
    ".kw .go{width:100%;margin-top:14px;font:inherit;font-size:16px;font-weight:700;color:#fff;background:var(--ac);border:0;border-radius:14px;padding:14px;cursor:pointer}.kw .go:disabled{opacity:.6}" +
    ".kw .msg{margin:12px 0 0;padding:11px 13px;border-radius:14px;font-size:14px;font-weight:600}.kw .msg.ok{background:#4f8a631f;color:#2F6A45}.kw .msg.bad{background:#b3312b14;color:#8A2420}.kw .msg.info{background:#F6F2EB;color:#6B5E54;font-weight:500}" +
    ".kw .stamps{display:grid;gap:10px;margin:16px 0}.kw .st{aspect-ratio:1;border-radius:50%;border:2px dashed #E6DDD0;display:grid;place-items:center;font-size:20px;color:transparent;background:#fff}.kw .st.on{border:2px solid var(--ac);background:var(--ac);color:#fff}" +
    ".kw .gift{background:#4f8a631f;border:1.5px solid #4F8A63;color:#2F6A45;border-radius:16px;padding:12px 14px;font-weight:700;margin:6px 0 14px}.kw .meta{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0}.kw .meta div{background:#F6F2EB;border-radius:14px;padding:10px 12px}.kw .meta b{display:block;font-size:18px}.kw .meta span{font-size:12px;color:#6B5E54}" +
    ".kw .qr{display:flex;justify-content:center;margin:8px 0}.kw .tip{font-size:13px;color:#6B5E54;background:#F6F2EB;border-radius:14px;padding:12px 14px;margin-top:14px}.kw .lang{display:flex;gap:2px;background:#0000000d;border-radius:999px;padding:2px;float:right}.kw .lang button{border:0;background:transparent;font:inherit;font-size:12px;font-weight:700;color:#6B5E54;padding:5px 10px;border-radius:999px;cursor:pointer}.kw .lang button.on{background:var(--ac);color:#fff}";

  var lang = "tr";
  try { lang = localStorage.getItem("kart.lang") || (/^ar/.test(navigator.language || "") ? "ar" : "tr"); } catch (e) {}
  if (!T[lang]) lang = "tr";
  function tt(k) { return (T[lang] && T[lang][k]) || k; }
  function rd(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function wr(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function field(label, id, attrs) {
    var w = document.createElement("div"); var l = h("label", null, label); l.htmlFor = id; var i = document.createElement("input"); i.id = id;
    Object.keys(attrs || {}).forEach(function (k) { i.setAttribute(k, attrs[k]); });
    w.appendChild(l); w.appendChild(i); return w;
  }

  function getDb() {
    if (typeof firebase === "undefined" || typeof firebaseConfig === "undefined") return null;
    var app = null;
    for (var i = 0; i < firebase.apps.length; i++) if (firebase.apps[i].name === "kartApp") app = firebase.apps[i];
    if (!app) app = firebase.initializeApp(firebaseConfig, "kartApp");
    return app.firestore();
  }

  function mount(root, opts) {
    opts = opts || {};
    if (!document.getElementById("kw-css")) { var st = document.createElement("style"); st.id = "kw-css"; st.textContent = CSS; document.head.appendChild(st); }
    root.classList.add("kw");
    var biz = opts.businessId || "";
    var key = function () { return "kart.v2." + (biz || "x"); };
    var me = rd(key()) || {};
    var cardId = opts.cardId || me.cardId || "";
    var pendingClaim = me.claim || "";
    var data = null, unsub = null, note = null, waitTimer = null, db = getDb();

    function save() { wr(key(), { cardId: cardId, name: me.name || "", phone: me.phone || "", claim: pendingClaim }); }

    function claimNow(name, phone, code, cb) {
      if (!db) return cb("net");
      db.collection("loyaltyClaims").add({ businessId: biz || (data && data.businessId) || "", name: name, phone: phone, code: code, cardId: cardId || "", createdAt: new Date().toISOString() })
        .then(function (ref) {
          me.name = name; me.phone = phone; pendingClaim = ref.id;
          if (!cardId) { cardId = ref.id; watch(); }
          save(); cb(null);
        }).catch(function () { cb("net"); });
    }

    function claimForm(isNew) {
      var box = h("div");
      if (isNew) { box.appendChild(h("h2", null, tt("newT"))); box.appendChild(h("p", "soft", tt("newP"))); }
      else box.appendChild(h("h2", null, tt("again")));
      var fn = null, fp = null;
      if (isNew) {
        fn = field(tt("name"), "kwName", { maxlength: "60", autocomplete: "name" }); fp = field(tt("phone"), "kwPhone", { maxlength: "20", inputmode: "tel", autocomplete: "tel" });
        box.appendChild(fn); box.appendChild(fp);
        fn.querySelector("input").value = me.name || ""; fp.querySelector("input").value = me.phone || "";
      }
      var fc = field(tt("code"), "kwCode", { maxlength: "8", inputmode: "numeric", autocomplete: "one-time-code" }); box.appendChild(fc);
      var err = h("div", "msg bad"); err.hidden = true; box.appendChild(err);
      var note = h("p", "msg", tt("consent") + " "); note.style.fontSize = ".8em"; note.style.opacity = ".75";
      var lnk = h("a", null, tt("consentLink")); lnk.href = "yasal.html"; lnk.target = "_blank"; lnk.rel = "noopener"; note.appendChild(lnk); box.appendChild(note);
      var btn = h("button", "go", tt("send")); btn.type = "button"; box.appendChild(btn);
      btn.addEventListener("click", function () {
        var name = isNew ? fn.querySelector("input").value.trim() : (me.name || ""), phone = isNew ? fp.querySelector("input").value.trim() : (me.phone || "");
        var code = fc.querySelector("input").value.replace(/\D/g, "");
        err.hidden = true;
        var bad = !name ? "errName" : phone.replace(/\D/g, "").length < 7 ? "errPhone" : code.length !== 6 ? "errCode" : null;
        if (bad) { err.textContent = tt(bad); err.hidden = false; return; }
        btn.disabled = true; btn.textContent = tt("sending");
        claimNow(name, phone, code, function (e) {
          if (e) { err.textContent = tt("r_net"); err.hidden = false; btn.disabled = false; btn.textContent = tt("send"); return; }
          note = { cls: "info", text: tt("wait") }; startWait(); paint();
        });
      });
      return box;
    }

    function startWait() { clearTimeout(waitTimer); waitTimer = setTimeout(function () { paint(); }, 20000); }

    function watch() {
      if (unsub) { unsub(); unsub = null; }
      if (!db || !cardId) return;
      unsub = db.collection("loyaltyCards").doc(cardId).onSnapshot(function (s) { data = s.exists ? s.data() : null; resolveResult(); paint(); }, function () { data = null; paint(); });
    }

    function resolveResult() {
      var r = data && data.lastResult;
      if (!r || !pendingClaim || r.claimId !== pendingClaim) return;
      pendingClaim = ""; save(); clearTimeout(waitTimer);
      if (r.ok) note = { cls: "ok", text: r.granted ? tt("gift") : tt("ok") };
      else if (r.reason === "pending_approval") note = null;
      else { note = { cls: "bad", text: tt("r_" + (r.reason || "code")) }; if (!data.customerId) { cardId = ""; data = null; save(); } }
    }

    function paint() {
      root.textContent = "";
      var lg = h("div", "lang"); ["tr", "ar"].forEach(function (l) { var b = h("button", lang === l ? "on" : "", l.toUpperCase()); b.type = "button"; b.addEventListener("click", function () { lang = l; try { localStorage.setItem("kart.lang", l); } catch (e) {} root.dir = l === "ar" ? "rtl" : "ltr"; paint(); }); lg.appendChild(b); });
      root.dir = lang === "ar" ? "rtl" : "ltr";
      var card = h("div", "kc"); card.appendChild(lg); root.appendChild(card);
      if (data && /^#[0-9a-fA-F]{6}$/.test(data.brandColor || "")) root.style.setProperty("--ac", data.brandColor);

      if (!cardId || (!data && !pendingClaim)) {                        // kart yok → ilk kayıt formu
        card.appendChild(claimForm(true));
        if (note) { var m0 = h("div", "msg " + note.cls, note.text); card.appendChild(m0); note = null; }
        return;
      }
      if (!data || !data.customerId) {                                   // kart yok ama istek gönderildi / onay bekliyor
        var pend = data && data.pending;
        card.appendChild(h("h2", null, pend ? tt("pendT") : tt("sending")));
        card.appendChild(h("p", "soft", pend ? tt("pendP") : tt("wait")));
        return;
      }
      card.appendChild(h("h2", null, data.name || tt("title")));
      var goal = Math.max(1, Math.min(20, Number(data.goal) || 5)), n = Number(data.stamps) || 0;
      card.appendChild(h("p", "soft", n + " / " + goal + " " + tt("of") + " · " + tt("left").replace("{k}", String(Math.max(0, goal - n)))));
      var grid = h("div", "stamps"); grid.style.gridTemplateColumns = "repeat(" + (goal > 10 ? 7 : 5) + ",1fr)";
      for (var i = 0; i < goal; i++) grid.appendChild(h("div", "st" + (i < n ? " on" : ""), "✓"));
      card.appendChild(grid);
      if ((Number(data.rewards) || 0) > 0) card.appendChild(h("div", "gift", tt("giftBanner") + (data.rewards > 1 ? " ×" + data.rewards : "")));
      card.appendChild(h("p", "soft", data.rewardText ? tt("rewardAt").replace("{n}", goal).replace("{r}", data.rewardText) : tt("rewardGeneric").replace("{n}", goal)));
      var meta = h("div", "meta"), a = h("div"), b2 = h("div");
      a.appendChild(h("b", null, String(Number(data.visits) || 0))); a.appendChild(h("span", null, tt("visits")));
      var last = data.lastVisit ? Math.max(0, Math.floor((Date.now() - new Date(data.lastVisit).getTime()) / 86400000)) : null;
      b2.appendChild(h("b", null, last === null ? tt("none") : last === 0 ? tt("today") : last + " " + tt("days"))); b2.appendChild(h("span", null, tt("last")));
      meta.appendChild(a); meta.appendChild(b2); card.appendChild(meta);
      if (note) { card.appendChild(h("div", "msg " + note.cls, note.text)); }
      else if (pendingClaim) card.appendChild(h("div", "msg info", tt("wait")));
      card.appendChild(claimForm(false));
      card.appendChild(h("p", "soft", tt("qrHint")));
      var qr = h("div", "qr"); card.appendChild(qr);
      loadQr(function () { if (typeof QRCode !== "undefined" && data.customerId) new QRCode(qr, { text: "BAKKAL-MEMBER|" + data.customerId, width: 170, height: 170, correctLevel: QRCode.CorrectLevel.M }); });
      card.appendChild(h("div", "tip", tt("tip")));
    }

    watch(); paint();
    return { refresh: paint };
  }

  var qrLoading = false, qrWaiters = [];
  function loadQr(cb) {
    if (typeof QRCode !== "undefined") return cb();
    qrWaiters.push(cb); if (qrLoading) return; qrLoading = true;
    var s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";
    s.onload = function () { qrWaiters.splice(0).forEach(function (f) { f(); }); }; s.onerror = function () { qrWaiters = []; };
    document.head.appendChild(s);
  }

  window.KartWidget = { mount: mount };
})();

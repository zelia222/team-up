/* 组队吧 · 登录 / 注册（连接服务器） */
(() => {
  "use strict";

  const TOKEN_KEY = "zudui.token";
  const SESSION_KEY = "zudui.session";
  const LAST_PHONE_KEY = "zudui.lastPhone";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const state = { tab: "login", busy: false };

  async function call(op, data) {
    let res;
    try {
      res = await fetch("/api/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, data }),
      });
    } catch {
      throw new Error("连不上服务器，确认 node server.mjs 正在运行");
    }
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* 非 JSON */
    }
    if (!res.ok) throw new Error(body?.error || `请求失败（${res.status}）`);
    return body;
  }

  function startSession(result) {
    state.busy = false;
    localStorage.setItem(TOKEN_KEY, result.token);
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        nick: result.user.nick,
        phone: result.user.phone,
        tone: result.user.tone || "mint",
        joinedAt: new Date().toISOString(),
      })
    );
    localStorage.setItem(LAST_PHONE_KEY, result.user.phone);
    location.replace("app.html");
  }

  /* ---------------- 提示 ---------------- */
  function toast(message) {
    const stack = $("#toastStack");
    if (!stack) return;
    const node = document.createElement("div");
    node.className = "toast";
    node.innerHTML = '<span class="toast-dot"></span><span></span>';
    node.lastElementChild.textContent = message;
    stack.appendChild(node);
    setTimeout(() => {
      node.classList.add("is-out");
      setTimeout(() => node.remove(), 260);
    }, 2800);
  }

  function showError(message) {
    const box = $("#authError");
    const text = $("#authErrorText");
    if (!box || !text) return;
    if (!message) {
      box.hidden = true;
      return;
    }
    text.textContent = message;
    box.hidden = false;
  }

  const phoneOk = (v) => /^1[3-9]\d{9}$/.test(v);

  function shake(selector) {
    const node = $(selector);
    if (!node) return;
    node.animate(
      [
        { transform: "translateX(0)" },
        { transform: "translateX(-5px)" },
        { transform: "translateX(5px)" },
        { transform: "translateX(-3px)" },
        { transform: "translateX(0)" },
      ],
      { duration: 260, easing: "ease-in-out" }
    );
    node.focus?.();
  }

  /* ---------------- 切换 ---------- */
  function setTab(tab) {
    state.tab = tab;
    showTabChrome();
    const panel = $("#recoveryPanel");
    if (panel) panel.hidden = true;
    showError("");
    $$(".auth-tab").forEach((btn) => {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    $("#loginForm").hidden = tab !== "login";
    $("#registerForm").hidden = tab !== "register";
    $("#authTitle").textContent = tab === "login" ? "欢迎回来" : "加入组队吧";
    $("#authSub").textContent =
      tab === "login"
        ? "用手机号和密码登录，继续你的组队进度。"
        : "填昵称、手机号和密码就能建号，不需要验证码。";
    $("#switchHint").textContent = tab === "login" ? "立即注册" : "已有账号？去登录";
    document.title = (tab === "login" ? "登录" : "注册") + " · 组队吧";
    document.querySelector(".auth-tab.is-active")?.focus({ preventScroll: true });
  }

  $$(".auth-tab").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.dataset.tab));
  });

  $("#switchHint")?.addEventListener("click", (e) => {
    e.preventDefault();
    setTab(state.tab === "login" ? "register" : "login");
  });

  /* ---------------- 密码可见 ---------------- */
  $$(".pw-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = document.getElementById(btn.dataset.pw);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
      btn.style.color = show ? "var(--tiffany-deep)" : "";
    });
  });

  function setLoading(selector, loading, label) {
    const btn = $(selector);
    if (!btn) return;
    if (loading) {
      btn.dataset.label = btn.innerHTML;
      btn.innerHTML = `<span class="spinner"></span><span>${label}</span>`;
      btn.disabled = true;
    } else {
      btn.innerHTML = btn.dataset.label || label;
      btn.disabled = false;
    }
  }

  /* ---------------- 恢复码 / 重置 ---------------- */
  let pendingResult = null;
  let pendingAfter = null;

  function hideAuthChrome() {
    $("#loginForm").hidden = true;
    $("#registerForm").hidden = true;
    $("#resetForm").hidden = true;
    $$(".auth-tabs").forEach((el) => (el.hidden = true));
    $$(".auth-divider").forEach((el) => (el.hidden = true));
    const reg = $("#goRegister");
    if (reg) reg.hidden = true;
    const hint = $("#switchHint");
    if (hint?.parentElement) hint.parentElement.hidden = true;
  }

  function showTabChrome() {
    $$(".auth-tabs").forEach((el) => (el.hidden = false));
    $$(".auth-divider").forEach((el) => (el.hidden = false));
    const reg = $("#goRegister");
    if (reg) reg.hidden = false;
    const hint = $("#switchHint");
    if (hint?.parentElement) hint.parentElement.hidden = false;
  }

  function showRecovery(result, after, title, desc, buttonText) {
    pendingResult = result;
    pendingAfter = after;
    hideAuthChrome();
    $("#recoveryPanel").hidden = false;
    $("#recoveryCode").textContent = result.recoveryCode || "----";
    $("#recoveryTitle").textContent = title || "保存你的恢复码";
    $("#recoveryDesc").textContent =
      desc || "忘记密码时，需要用它证明你是账号主人。它只显示这一次，请立刻保存到备忘录。";
    $("#recoveryDone").textContent = buttonText || "我已保存，进入组队吧";
    const sub = $("#authSub");
    if (sub) sub.textContent = "恢复码只在这一步显示，稍后无法再次查看。";
  }

  $("#recoveryDone")?.addEventListener("click", () => {
    const result = pendingResult;
    const after = pendingAfter;
    pendingResult = null;
    pendingAfter = null;
    $("#recoveryPanel").hidden = true;
    if (result && typeof after === "function") after(result);
  });

  function showReset() {
    hideAuthChrome();
    $("#resetForm").hidden = false;
    $("#authTitle").textContent = "重置密码";
    $("#authSub").textContent = "用注册时保存的恢复码重置，不需要短信。";
    $("#authError").hidden = true;
    $("#resetPhone").focus();
  }

  $("#forgotLink")?.addEventListener("click", (e) => {
    e.preventDefault();
    showReset();
  });
  $("#showHintBtn")?.addEventListener("click", async () => {
    const box = $("#hintText");
    const phone = $("#resetPhone").value.trim();
    if (!phoneOk(phone)) { box.textContent = "先输入注册时的手机号"; return; }
    box.textContent = "查询中…";
    try {
      const res = await call("password.hint", { phone });
      box.textContent = res.hint ? `密码提示：${res.hint}` : "这个账号没有设置密码提示。";
    } catch (err) { box.textContent = err.message; }
  });

  $("#backToLogin")?.addEventListener("click", (e) => {
    e.preventDefault();
    setTab("login");
  });

  $("#resetForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.busy) return;
    const phone = $("#resetPhone").value.trim();
    const code = $("#resetCode").value.trim();
    const password = $("#resetPassword").value;
    const password2 = $("#resetPassword2").value;

    if (!phoneOk(phone)) {
      showError("请输入正确的 11 位手机号");
      return shake("#resetPhone");
    }
    if (!/^[0-9A-Za-z-]{8,12}$/.test(code)) {
      showError("请输入注册时的恢复码，形如 ABCD-EFGH");
      return shake("#resetCode");
    }
    if (password.length < 6) {
      showError("新密码至少 6 位");
      return shake("#resetPassword");
    }
    if (password !== password2) {
      showError("两次输入的密码不一致");
      return shake("#resetPassword2");
    }

    showError("");
    state.busy = true;
    setLoading("#resetSubmit", true, "重置中…");
    try {
      const result = await call("password.reset", { phone, code, password });
      setLoading("#resetSubmit", false, "重置密码并登录");
      state.busy = false;
      showRecovery(
        result,
        startSession,
        "密码已重置",
        "旧密码和旧登录已经全部作废，这是新的恢复码，请重新保存。",
        "我已保存，进入组队吧"
      );
    } catch (err) {
      setLoading("#resetSubmit", false, "重置密码并登录");
      state.busy = false;
      showError(err.message);
    }
  });

  /* ---------------- 登录 ---------------- */
  $("#loginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.busy) return;
    const phone = $("#loginPhone").value.trim();
    const password = $("#loginPassword").value;
    if (!phoneOk(phone)) {
      showError("请输入正确的 11 位手机号");
      return shake("#loginPhone");
    }
    if (password.length < 6) {
      showError("密码至少 6 位");
      return shake("#loginPassword");
    }

    showError("");
    state.busy = true;
    setLoading("#loginSubmit", true, "登录中…");
    try {
      const result = await call("login", { phone, password });
      startSession(result);
    } catch (err) {
      setLoading("#loginSubmit", false, "登录");
      state.busy = false;
      showError(err.message);
      shake("#loginPassword");
    }
  });

  /* ---------------- 注册 ---------------- */
  $("#registerForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.busy) return;
    const nick = $("#regNick").value.trim();
    const phone = $("#regPhone").value.trim();
    const password = $("#regPassword").value;
    const password2 = $("#regPassword2").value;
    const agreed = $("#agree").checked;

    if (nick.length < 2) {
      showError("昵称至少 2 个字，方便别人记住你");
      return shake("#regNick");
    }
    if (!phoneOk(phone)) {
      showError("请输入正确的 11 位手机号");
      return shake("#regPhone");
    }
    if (password.length < 6) {
      showError("密码至少 6 位");
      return shake("#regPassword");
    }
    if (password === phone) {
      showError("密码不能和手机号一样");
      return shake("#regPassword");
    }
    if (password !== password2) {
      showError("两次输入的密码不一致");
      return shake("#regPassword2");
    }
    if (!agreed) {
      showError("需要先同意服务条款才能继续");
      return;
    }

    showError("");
    state.busy = true;
    setLoading("#registerSubmit", true, "创建中…");
    try {
      const result = await call("register", { nick, phone, password, hint: $("#regHint")?.value.trim() || "" });
      showRecovery(result, startSession);
    } catch (err) {
      setLoading("#registerSubmit", false, "创建账号");
      state.busy = false;
      showError(err.message);
      shake("#regPhone");
    }
  });

  /* ---------------- 杂项 ---------------- */
  $("#forgotLink")?.addEventListener("click", (e) => {
    e.preventDefault();
    toast("目前没有找回密码功能，可以换个手机号重新注册");
  });
  $("#goRegister")?.addEventListener("click", () => setTab("register"));

  document.querySelectorAll("input").forEach((input) => {
    input.addEventListener("input", () => showError(""));
  });

  /* ---------------- 启动 ---------------- */
  (function init() {
    const params = new URLSearchParams(location.search);
    if (params.get("mode") === "register") setTab("register");
    if (params.get("logout") === "1") setTimeout(() => toast("已退出登录"), 300);

    // 已登录直接进大厅
    if (localStorage.getItem(TOKEN_KEY)) {
      location.replace("app.html");
      return;
    }
    localStorage.removeItem(SESSION_KEY);

    const lastPhone = localStorage.getItem(LAST_PHONE_KEY);
    if (lastPhone && $("#loginPhone")) $("#loginPhone").value = lastPhone;

    $("#loginPhone")?.focus();
  })();
})();

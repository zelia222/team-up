/* 组队吧 · 名片分享页 */
(() => {
  "use strict";

  const $ = (sel) => document.querySelector(sel);

  function base64UrlDecode(input) {
    const pad = input.length % 4 ? "=".repeat(4 - (input.length % 4)) : "";
    const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + pad;
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  function initials(nick) {
    const s = String(nick || "").trim().replace(/\s+/g, "");
    if (!s) return "?";
    return /^[A-Za-z]/.test(s) ? s.slice(0, 1).toUpperCase() : s.slice(0, 1);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* 尝试兜底 */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  function render(data) {
    const card = $("#sharedCard");
    const empty = $("#cardEmpty");
    const actions = $("#cardActions");

    if (!data || !data.n) {
      card.hidden = true;
      actions.hidden = true;
      empty.hidden = false;
      return;
    }

    document.title = `${data.n} 的组队名片 · 组队吧`;

    const avatarEl = $("#scAvatar");
    avatarEl.textContent = initials(data.n);
    avatarEl.dataset.tone = data.t || "mint";

    $("#scNick").textContent = data.n;
    $("#scHeadline").textContent = data.h || "还没有写一句话介绍";

    const skills = Array.isArray(data.s) ? data.s.filter(Boolean) : [];
    $("#scSkills").innerHTML = "";
    for (const skill of skills) {
      const span = document.createElement("span");
      span.className = "tag";
      span.textContent = skill;
      $("#scSkills").appendChild(span);
    }
    if (!skills.length) {
      const span = document.createElement("span");
      span.className = "tag tag-line";
      span.textContent = "还没填技能";
      $("#scSkills").appendChild(span);
    }

    const times = Array.isArray(data.m) ? data.m.filter(Boolean) : [];
    $("#scTimes").textContent = times.length ? times.join(" / ") : "还没填空闲时间";
    $("#scGoal").textContent = data.g || "还没定目标";
    $("#scBio").textContent = data.b || "还没有写自我介绍";

    card.hidden = false;
    actions.hidden = false;

    const copyState = $("#cardCopyState");
    $("#copyCardText")?.addEventListener("click", async () => {
      const text = [
        `${data.n} · ${data.h || "组队吧名片"}`,
        skills.length ? `技能：${skills.join("、")}` : "",
        times.length ? `有空：${times.join("、")}` : "",
        data.g ? `目标：${data.g}` : "",
        "—— 来自「组队吧」",
      ]
        .filter(Boolean)
        .join("\n");
      const ok = await copyText(text);
      copyState.textContent = ok ? "名片文案已复制" : "复制被浏览器拦截了，手动选中文字复制吧";
    });
  }

  function init() {
    const params = new URLSearchParams(location.search);
    const raw = params.get("d");
    if (!raw) return render(null);
    try {
      render(JSON.parse(base64UrlDecode(raw)));
    } catch {
      render(null);
    }
  }

  init();
})();
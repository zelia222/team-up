/* ============================================================
   组队吧 · 应用逻辑
   ============================================================ */
(() => {
  "use strict";

  const S = window.ZuduiStore;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const SESSION_KEY = "zudui.session";
  const TOKEN_KEY = "zudui.token";
  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------------- 会话 ---------------- */
  let session = null;
  try {
    session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  } catch {
    session = null;
  }
  if (!session || !session.nick || !localStorage.getItem(TOKEN_KEY)) {
    location.replace("login.html");
    return;
  }

  /* ---------------- 视图元信息 ---------------- */
  const VIEWS = {
    home: { title: "大厅", crumb: "发现 · 今天有 12 场新比赛", nav: true },
    matches: { title: "找队友", crumb: "发现 · 按技能、时间、目标筛选", nav: true },
    competitions: { title: "找比赛", crumb: "发现 · 只展示真实赛事", nav: true },

    teams: { title: "我的队伍", crumb: "我的 · 队伍与成员", nav: true },
    friends: { title: "好友", crumb: "我的 · 好友与邀请", nav: true },
    profile: { title: "我的名片", crumb: "我的 · 别人看到的名片", nav: true },
    channels: { title: "频道", crumb: "发现 · 聊天与圈子", nav: true },
    create: { title: "发起组队", crumb: "行动 · 发布一条招募", nav: true },
  };

  const state = {
    view: "home",
    skill: "all",
    time: "all",
    sort: "match",
    compType: "all",
    query: "",
    channelId: "ch1",
    unread: new Map([["ch2", 2], ["ch3", 1]]),
    typing: false,
    busy: false,
    chatQuery: "",
    quote: null,
    forwarding: null,
  };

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
  window.__zuduiToast = toast;

  /* ---------------- 弹层 ---------------- */
  const backdrop = $("#modalBackdrop");
  function openModal(html) {
    if (!backdrop) return;
    backdrop.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    backdrop.hidden = false;
    document.body.style.overflow = "hidden";
    backdrop.querySelector("[data-close]")?.focus({ preventScroll: true });
  }
  function closeModal() {
    if (!backdrop) return;
    backdrop.hidden = true;
    backdrop.innerHTML = "";
    document.body.style.overflow = "";
  }
  backdrop?.addEventListener("click", (e) => {
    if (e.target === backdrop || e.target.closest("[data-close]")) closeModal();
  });

  // 复制失败时的兜底：站内弹窗手动复制
  function copyTextFallback(text, title = "复制这段内容") {
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px"><svg width="20" height="20"><use href="#i-share"/></svg></span>
        <div><h3>${esc(title)}</h3><p>点一下输入框会自动全选，也可以直接复制</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <textarea class="textarea" id="copyFallbackText" readonly>${esc(text)}</textarea>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>关闭</button>
        <button class="btn btn-primary" type="button" id="retryCopy">再试一次复制</button>
      </div>`);
    const ta = $("#copyFallbackText");
    if (ta) {
      ta.focus();
      ta.select?.();
      ta.addEventListener("click", () => ta.select?.());
    }
    $("#retryCopy")?.addEventListener("click", async () => {
      const ok = await copyText(text);
      toast(ok ? "已复制" : "还是没复制成功，可以手动全选");
    });
  }

  /* ---------------- 复制 / 分享 ---------------- */
  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* 继续尝试兜底方案 */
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
      ta.setSelectionRange?.(0, text.length);
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) return true;
    } catch {
      /* 忽略 */
    }
    return false;
  }

  function b64UrlEncode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  // 把名片编码进链接，别人打开就是可读的名片页
  function cardShareUrl(p) {
    const payload = {
      n: p.nick || "未知同学",
      t: p.tone || "mint",
      h: (p.headline || "").slice(0, 40),
      b: (p.bio || "").slice(0, 120),
      s: (p.skills || []).slice(0, 8),
      m: (p.times || []).slice(0, 6),
      g: p.goal || "",
    };
    const data = b64UrlEncode(JSON.stringify(payload));
    const dir = location.pathname.replace(/[^/]*$/, "");
    return `${location.origin}${dir}card.html?d=${data}`;
  }

  function openShareCard(p, url) {
    const shareText = `这是我的组队名片「${p.nick}」${p.headline ? "，" + p.headline : ""}。看看有没有合适的合作机会：
${url}`;
    openModal(`
      <div class="modal-head">
        ${avatar(p.nick, p.tone)}
        <div><h3>分享名片</h3><p>把链接发给同学，对方打开就能看到这张名片</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="cardShareInput">名片链接</label>
          <textarea class="textarea" id="cardShareInput" readonly>${esc(shareText)}</textarea>
          <div class="share-link-row" style="justify-content:flex-end">
            <button class="btn btn-primary btn-sm" type="button" id="copyCardShare">复制分享文案</button>
          </div>
          <p class="composer-hint" id="cardShareState">正在复制…</p>
        </div>
        <div class="share-summary">
          ${avatar(p.nick, p.tone)}
          <div class="share-summary-info">
            <strong>${esc(p.nick)}</strong>
            <span>${esc(p.headline || "还没写一句话介绍")}${p.skills?.length ? " · " + esc(p.skills.slice(0, 3).join(" / ")) : ""}</span>
          </div>
        </div>
        <div class="field">
          <label class="field-label">分享给好友 <span>点一下发到私聊</span></label>
          <div class="share-list">
            ${
              S.friends().length
                ? S.friends()
                    .map(
                      (f) => `<button class="share-friend" type="button" data-share-card-friend="${esc(f.mate.id)}" style="width:100%;text-align:left">
                        ${avatar(f.mate.nick, f.mate.tone)}
                        <div class="share-friend-info"><strong>${esc(f.mate.nick)}</strong><span>${f.mate.online ? "在线" : "离线"}</span></div>
                        <span class="tag tag-ok">分享</span>
                      </button>`
                    )
                    .join("")
                : '<div class="empty">还没有好友，先加好友才能分享</div>'
            }
          </div>
        </div>
        <div class="field">
          <label class="field-label">分享到频道 <span>点一下发到频道</span></label>
          <div class="share-list">
            ${S.channels()
              .filter((c) => c.type !== "dm")
              .map(
                (c) => `<button class="share-friend" type="button" data-share-card-channel="${esc(c.id)}" style="width:100%;text-align:left">
                  <span class="ch-hash">${esc(c.icon || "#")}</span>
                  <div class="share-friend-info"><strong># ${esc(c.name)}</strong><span>${esc(c.desc)}</span></div>
                  <span class="tag tag-line">分享</span>
                </button>`
              )
              .join("")}
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <a class="btn btn-ghost" href="${esc(url)}" target="_blank" rel="noopener" id="previewCard">打开预览</a>
        <button class="btn btn-primary" type="button" id="copyCardShareFoot">复制链接</button>
      </div>`);

    const input = $("#cardShareInput");
    const stateText = $("#cardShareState");
    const doCopy = async () => {
      const ok = await copyText(shareText);
      stateText.textContent = ok ? "已复制：一段说明 + 名片链接，直接粘贴发送即可" : "自动复制被浏览器拦了，文本框里全选复制即可";
      if (ok) toast("名片链接已复制");
    };
    stateText.textContent = "正在复制…";
    doCopy();
    $("#copyCardShare")?.addEventListener("click", doCopy);
    $("#copyCardShareFoot")?.addEventListener("click", doCopy);
    document.querySelectorAll("[data-share-card-friend]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const ch = await S.dmOpen(btn.dataset.shareCardFriend);
          S.pushMessage(ch.id, shareText);
          closeModal();
          state.channelId = ch.id;
          go("channels");
          toast("名片已分享给好友");
        } catch (err) {
          toast(err.message || "分享失败");
        }
      });
    });
    document.querySelectorAll("[data-share-card-channel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        S.pushMessage(btn.dataset.shareCardChannel, shareText);
        closeModal();
        state.channelId = btn.dataset.shareCardChannel;
        go("channels");
        toast("名片已分享到频道");
      });
    });
    input?.addEventListener("click", () => input.select?.());
  }

  /* 站内确认弹窗（不依赖浏览器原生 confirm，内嵌预览里也能用） */
  function confirmDialog({ title, desc, confirmText = "确认", cancelText = "取消", onConfirm }) {
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">?</span>
        <div><h3>${esc(title)}</h3><p>${esc(desc)}</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-foot" style="padding-top:6px">
        <button class="btn btn-ghost" type="button" data-close>${esc(cancelText)}</button>
        <button class="btn btn-primary" type="button" id="confirmDialogOk">${esc(confirmText)}</button>
      </div>`);
    $("#confirmDialogOk")?.addEventListener("click", () => {
      closeModal();
      onConfirm?.();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeModal();
      $("#notifPopover")?.setAttribute("hidden", "");
    }
  });

  /* ---------------- 路由 ---------------- */
  function go(view, opts = {}) {
    if (!VIEWS[view]) view = "home";
    state.view = view;
    $$(".view").forEach((v) => v.classList.toggle("is-active", v.id === `view-${view}`));
    $$(".nav-item").forEach((a) => a.classList.toggle("is-active", a.dataset.view === view));
    $("#pageTitle").textContent = VIEWS[view].title;
    $("#pageCrumb").textContent = VIEWS[view].crumb;
    document.title = `${VIEWS[view].title} · 组队吧`;
    if (location.hash.slice(1) !== view) history.replaceState(null, "", `#${view}`);
    $("#appShell").classList.remove("side-open");

    if (view === "home") renderHome();
    if (view === "matches") {
      renderSkillFilter();
      renderMatches();
    }
    if (view === "competitions") renderComps();
    
    if (view === "teams") renderTeams();
    if (view === "friends") renderFriends();
    if (view === "profile") fillProfile();
    if (view === "channels") renderChannels();
    if (view === "create") renderCreate();

    if (opts.scroll !== false) window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ---------------- 通用渲染片段 ---------------- */
  function avatar(nick, tone, extra = "", img = "") {
    const style = `data-tone="${esc(tone || "mint")}" ${extra}`;
    if (img) return `<span class="avatar" ${style}><img src="${esc(img)}" alt=""></span>`;
    return `<span class="avatar" ${style}>${esc(S.initials(nick))}</span>`;
  }

  function meAvatar(extra = "") {
    return avatar(S.getProfile().nick, S.getProfile().tone, extra, S.meAvatar());
  }

  function tagList(list, cls = "") {
    return list.map((t) => `<span class="tag ${cls}">${esc(t)}</span>`).join("");
  }

  function compOf(id) {
    return S.competition(id);
  }

  function teamCompName(team) {
    const comp = compOf(team?.compId);
    return comp?.title || team?.compName || "未关联比赛";
  }

  // 队伍头像槽：超过 8 个时合并显示
  function bandSlots(team) {
    const shown = Math.min(team.size, 8);
    const out = [];
    for (let i = 0; i < shown; i++) {
      const m = team.members[i];
      if (!m) {
        out.push('<span class="tb-slot">+</span>');
      } else if (m.me && S.meAvatar()) {
        out.push(`<span class="tb-slot filled" title="${esc(m.nick)}"><img src="${esc(S.meAvatar())}" alt=""></span>`);
      } else {
        out.push(`<span class="tb-slot filled" title="${esc(m.nick)}">${esc(S.initials(m.nick))}</span>`);
      }
    }
    if (team.size > shown) out.push(`<span class="tb-slot more">+${team.size - shown}</span>`);
    return out.join("");
  }

  function previewSlots(size) {
    const shown = Math.min(size, 8);
    const out = [];
    for (let i = 0; i < shown; i++) {
      if (i === 0) {
        out.push(
          S.meAvatar()
            ? `<span class="on"><img src="${esc(S.meAvatar())}" alt=""></span>`
            : `<span class="on">${esc(S.initials(S.getProfile().nick))}</span>`
        );
      } else {
        out.push("<span>+</span>");
      }
    }
    if (size > shown) out.push(`<span>+${size - shown}</span>`);
    return out.join("");
  }

  function syncTeamBadge() {
    const badge = $("#teamBadge");
    if (!badge) return;
    const count = S.myTeams().length;
    badge.textContent = count;
    badge.hidden = count === 0;
  }

  function syncFriendBadge() {
    const badge = $("#friendBadge");
    if (!badge) return;
    const count = S.friends().length;
    badge.textContent = count;
    badge.hidden = count === 0;
  }

  function roleNote(name) {
    const base = {
      数据分析: "清洗数据、做可视化看板",
      前端开发: "页面实现、交互与联调",
      产品设计: "需求梳理、原型与交互",
      视觉设计: "视觉风格、海报与 PPT",
      商业分析: "商业逻辑、方案书撰写",
      演讲表达: "路演、答辩与讲稿",
    };
    return S.roleDesc(name) || base[name] || "";
  }

  /* ---------------- 首页 ---------------- */
  function renderHome() {
    const profile = S.getProfile();
    const teams = S.myTeams();
    const team = S.primaryTeam();
    const mates = S.matesWithScore();
    const hour = new Date().getHours();
    const greet = hour < 6 ? "凌晨好" : hour < 12 ? "上午好" : hour < 18 ? "下午好" : "晚上好";

    $(".hello-copy h1").innerHTML = `${greet}，<span>${esc(profile.nick)}</span> 👋`;

    const incomplete = !profile.skills.length || !profile.times.length;
    const eyebrow = $(".hello-copy .eyebrow");
    if (eyebrow) eyebrow.textContent = incomplete ? "GET STARTED" : "WELCOME BACK";
    const helloSub = $("#helloSub");
    if (helloSub) {
      helloSub.textContent = incomplete
        ? "先花一分钟补名片：会什么、什么时候有空、想做成什么。填完才能按匹配度找到合适的队友。"
        : `有 ${mates.filter((m) => m.score >= 80).length} 位队友和你技能匹配，去「找队友」打个招呼吧。`;
    }
    const helloActions = $("#helloActions");
    if (helloActions) {
      helloActions.innerHTML = incomplete
        ? `<button class="btn btn-primary btn-sm" type="button" data-go="profile">去写我的名片 <svg width="15" height="15"><use href="#i-arrow"/></svg></button>
           <button class="btn btn-ghost btn-sm" type="button" data-go="matches">先看看队友</button>`
        : `<button class="btn btn-primary btn-sm" type="button" data-go="matches">看看谁在找队友 <svg width="15" height="15"><use href="#i-arrow"/></svg></button>
           <button class="btn btn-ghost btn-sm" type="button" data-go="profile">补全我的名片</button>`;
    }
    $("#hsTeam").textContent = team ? team.members.length : 0;
    $("#hsInvites").textContent = S.db.invites.filter((i) => i.status === "pending").length || 0;
    $("#hsMatch").textContent = mates.filter((m) => m.score >= 80).length;
    $("#statMates").textContent = mates.filter((m) => m.score >= 80).length;
    $("#statFriends").textContent = S.friends().length;
    $("#statTeams").textContent = S.myTeams().length;
    $("#statOnline").textContent = S.db.mates.length + 1;

    // 推荐队友
    const top = mates.slice(0, 3);
    $("#homeMates").innerHTML = top
      .map(
        (m) => `
        <div class="list-row">
          ${avatar(m.nick, m.tone)}
          <div class="grow">
            <div class="name">${esc(m.nick)}
              <span class="tag ${m.score >= 88 ? "tag-ok" : ""}">匹配 ${m.score}%</span>
              ${m.online ? '<span class="online-dot" title="在线"></span>' : ""}
            </div>
            <div class="meta">${esc(m.skills.slice(0, 3).join(" · "))}</div>
          </div>
          <button class="btn btn-soft btn-sm" type="button" data-invite="${esc(m.id)}">邀请</button>
        </div>`
      )
      .join("") || '<div class="empty">还没有其他同学注册。<br>把网址发给队友，他们注册后就会出现在这里。</div>';

    // 我的队伍
    if (team) {
      $("#homeTeamCard").innerHTML = `
        <div class="team-band">
          <div class="tb-top">
            <span class="tb-badge">MY TEAM</span>
            <span style="margin-left:auto;font-size:11px;opacity:.92">${team.members.length} 人</span>
          </div>
          <h3>${esc(team.name)}</h3>
          <p>${esc(teamCompName(team))} · ${esc(team.goal)}</p>
          <div class="tb-slots">${bandSlots(team)}</div>
        </div>
        <div class="team-body">
          <div class="row">还缺 <span class="need">${tagList(team.need)}</span></div>
          <div class="row">碰头 <strong>${esc(team.time)}</strong></div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-primary btn-sm" type="button" data-go="matches">邀请队友</button>
            <button class="btn btn-ghost btn-sm" type="button" data-go="teams">队伍详情</button>
          </div>
        </div>`;
    } else {
      $("#homeTeamCard").innerHTML = `
        <div class="team-band">
          <div class="tb-top"><span class="tb-badge">NO TEAM</span></div>
          <h3>还没有队伍</h3>
          <p>发起一支，或者先去看看谁在找队友</p>
          <div class="tb-slots"><span class="tb-slot">+</span><span class="tb-slot">+</span><span class="tb-slot">+</span></div>
        </div>
        <div class="team-body">
          <p style="font-size:12.5px;color:var(--muted);line-height:1.8">队伍满员后会自动关闭招募。先写清楚你要做什么，匹配会更准。</p>
          <button class="btn btn-primary btn-sm" type="button" data-go="create">发起组队</button>
        </div>`;
    }

    // 收到的组队邀请
    const invitesCard = $("#homeInvitesCard");
    const myPhone = S.db.user?.phone;
    const incoming = S.db.invites.filter((i) => i.status === "pending" && i.mateId === myPhone);
    if (invitesCard) {
      invitesCard.hidden = incoming.length === 0;
      const box = $("#homeInvites");
      if (box) {
        box.innerHTML = incoming
          .map(
            (i) => `<div class="list-row">
              ${avatar(i.fromNick || "同学", "cyan")}
              <div class="grow">
                <div class="name">${esc(i.fromNick || "同学")} 邀请你加入「${esc(i.teamName || "队伍")}」</div>
                <div class="meta">${S.relTime(i.at)}</div>
              </div>
              <button class="btn btn-primary btn-sm" type="button" data-accept="${esc(i.id)}">接受</button>
              <button class="btn btn-ghost btn-sm" type="button" data-decline="${esc(i.id)}">婉拒</button>
            </div>`
          )
          .join("");
      }
    }

    // 频道动态
    const feed = [];
    for (const ch of S.channels()) {
      for (const m of ch.messages) feed.push({ ...m, channel: ch.name });
    }
    feed.sort((a, b) => new Date(b.at) - new Date(a.at));
    $("#homeChat").innerHTML = feed
      .slice(0, 3)
      .map(
        (m) => `
        <div class="list-row" style="align-items:flex-start">
          ${m.me ? meAvatar() : avatar(m.author, m.tone)}
          <div class="grow">
            <div class="name">${esc(m.author)} <span class="tag tag-line">${esc(m.channel)}</span></div>
            <div class="meta" style="color:var(--ink-2);font-size:12.5px;line-height:1.6">${esc(m.text)}</div>
          </div>
          <span class="meta" style="flex:none">${S.relTime(m.at)}</span>
        </div>`
      )
      .join("") || '<div class="empty">频道还没有消息，去「综合大厅」说第一句吧。</div>';
  }

  /* ---------------- 找队友 ---------------- */
  function filteredMates() {
    let list = S.matesWithScore();
    if (state.skill !== "all") list = list.filter((m) => m.skills.includes(state.skill));
    if (state.time !== "all") {
      const bucket = S.TIME_BUCKETS[state.time] || [];
      list = list.filter((m) => m.times.some((t) => bucket.includes(t)));
    }
    if (state.query) {
      const q = state.query.trim().toLowerCase();
      list = list.filter(
        (m) =>
          m.nick.toLowerCase().includes(q) ||
          m.headline.toLowerCase().includes(q) ||
          m.skills.some((s) => s.toLowerCase().includes(q))
      );
    }
    if (state.sort === "new") list.sort((a, b) => new Date(b.joined) - new Date(a.joined));
    else if (state.sort === "online") list.sort((a, b) => Number(b.online) - Number(a.online) || b.score - a.score);
    return list;
  }

  function renderMatches() {
    const list = filteredMates();
    const grid = $("#matesGrid");
    const empty = $("#matesEmpty");
    grid.innerHTML = list
      .map((m) => {
        const invited = S.hasInvited(m.id);
        return `
        <article class="mate ${invited ? "invited" : ""}" data-mate="${esc(m.id)}">
          <div class="mate-top">
            ${avatar(m.nick, m.tone)}
            <div class="mate-name">
              <strong>${esc(m.nick)} ${m.online ? '<span class="online-dot" title="在线"></span>' : ""}</strong>
              <span>${esc(m.skills.slice(0, 2).join(" · "))}　·　${S.relTime(m.joined)}加入</span>
            </div>
            <div class="match-ring ${m.score < 70 ? "low" : ""}" style="--p:${m.score}"><b>${m.score}</b></div>
          </div>
          ${m.competition ? `<p class="match-note" style="color:var(--tiffany-deep);font-weight:700;margin-bottom:6px">在找：${esc(m.competition)}</p>` : ""}
          <p class="mate-note">${esc(m.note || m.headline)}</p>
          <div class="mate-tags">${tagList(m.skills.slice(0, 4))}</div>
          <div class="mate-foot">
            <span class="time"><svg><use href="#i-clock"/></svg>${esc(m.times.join(" / "))}</span>
            <button class="btn ${invited ? "btn-ghost" : "btn-primary"} btn-sm" type="button" data-invite="${esc(m.id)}" ${invited ? "disabled" : ""} style="margin-left:auto;--btn-h:34px">
              ${invited ? "已邀请" : "邀请"}
            </button>
          </div>
        </article>`;
      })
      .join("");
    empty.hidden = list.length > 0;
  }

  /* ---------------- 找比赛 ---------------- */
  function renderComps() {
    const list = S.competitions().filter((c) => state.compType === "all" || c.type === state.compType);
    const grid = $("#compsGrid");
    if (!grid) return;
    grid.innerHTML = list
      .map(
        (c) => `
      <article class="comp" data-comp="${esc(c.id)}">
        <div class="comp-band ${esc(c.band)}">
          <span class="comp-type">${esc(c.type)}</span>
        </div>
        <div class="comp-body">
          <h3>${esc(c.title)}</h3>
          <p class="comp-org">${esc(c.org)} · ${esc(c.level)}</p>
          <p class="comp-desc">${esc(c.desc)}</p>
          <div class="comp-meta">
            <span><svg><use href="#i-users"/></svg>${c.teams} 支队伍</span>
            <span><svg><use href="#i-calendar"/></svg>信息以官网为准</span>
          </div>
          <div class="comp-foot">
            <button class="btn btn-ghost btn-sm" type="button" data-comp-detail="${esc(c.id)}">详情</button>
            <button class="btn btn-primary btn-sm" type="button" data-comp-team="${esc(c.id)}">用这个比赛组队</button>
          </div>
        </div>
      </article>`
      )
      .join("");
    const emptyBox = $("#compsEmpty");
    if (emptyBox) emptyBox.hidden = list.length > 0;
  }

  /* ---------------- 发起组队 ---------------- */
  const BASE_NEEDS = ["数据分析", "前端开发", "产品设计", "视觉设计", "商业分析", "演讲表达"];

  function renderCreate() {
    renderNeedChips();
    syncCreatePreview();
  }

  function renderNeedChips() {
    const wrap = $("#needChips");
    const addBtn = $("#addNeedChip");
    const checked = new Set($$('input[name="need"]:checked').map((i) => i.value));
    const roles = [...new Set([...BASE_NEEDS, ...S.customRoles().map((r) => r.name)])];
    wrap.innerHTML = roles
      .map((r) => {
        const note = roleNote(r);
        return `<label class="chip" ${note ? `title="${esc(note)}"` : ""}><input type="checkbox" name="need" value="${esc(r)}" ${
          checked.has(r) ? "checked" : ""
        } /><span>${esc(r)}</span></label>`;
      })
      .join("");
    if (addBtn) wrap.appendChild(addBtn);
    const notes = $("#needNotes");
    if (notes) {
      notes.innerHTML = roles
        .filter((r) => checked.has(r) && roleNote(r))
        .map((r) => `<div><strong>${esc(r)}</strong><em>${esc(roleNote(r))}</em></div>`)
        .join("");
    }
  }

  function openRoleDialog() {
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">＋</span>
        <div><h3>自定义角色</h3><p>写下你可能缺的角色，以及它具体负责什么</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="roleName">角色名称 <span>2–10 个字</span></label>
          <input class="input" id="roleName" maxlength="10" placeholder="例：推荐算法" autocomplete="off" />
        </div>
        <div class="field">
          <label class="field-label" for="roleDesc">这个角色负责什么 <span>可留空</span></label>
          <textarea class="textarea" id="roleDesc" maxlength="40" placeholder="例：负责推荐逻辑和召回策略，能读论文并落地"></textarea>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>取消</button>
        <button class="btn btn-primary" type="button" id="saveRole">添加角色</button>
      </div>`);

    $("#roleName")?.focus();
    $("#saveRole")?.addEventListener("click", () => {
      const name = $("#roleName").value.trim().slice(0, 10);
      if (name.length < 2) return toast("角色名称至少 2 个字");
      S.addCustomRole(name, $("#roleDesc").value.trim());
      closeModal();
      renderNeedChips();
      $$('input[name="need"]').forEach((input) => {
        if (input.value === name) input.checked = true;
      });
      syncCreatePreview();
      toast(`已添加角色「${name}」`);
    });
  }

  function readSize() {
    const raw = parseInt($("#teamSize").value, 10);
    const v = Number.isFinite(raw) ? raw : 4;
    return Math.min(99, Math.max(2, v));
  }

  function clampSize() {
    const v = readSize();
    $("#teamSize").value = String(v);
    return v;
  }

  function createValues() {
    return {
      name: $("#teamName").value.trim() || "未命名队伍",
      compId: "custom",
      compName: $("#teamCompName").value.trim(),
      goal: $("#teamGoal").value,
      need: $$('input[name="need"]:checked').map((i) => i.value),
      size: readSize(),
      time: $("#teamTime").value,
      desc: $("#teamDesc").value.trim(),
    };
  }

  function syncCreatePreview() {
    const v = createValues();
    const compLabel = v.compName || "未填写比赛";
    $("#pvName").textContent = v.name;
    $("#pvComp").textContent = compLabel;
    $("#pvGoal").textContent = v.goal;
    $("#pvNeed").textContent = v.need.length ? v.need.join(" / ") : "不限";
    $("#pvSize").textContent = `1/${v.size}`;
    $("#pvTime").textContent = v.time;
    const slots = $("#pvSlots");
    slots.innerHTML = previewSlots(v.size);
    slots.classList.toggle("many", v.size > 6);
    $("#descCount").textContent = $("#teamDesc").value.length;
  }

  $("#createForm")?.addEventListener("input", (e) => {
    syncCreatePreview();
  });
  $("#createForm")?.addEventListener("change", syncCreatePreview);
  $("#teamCompName")?.addEventListener("input", syncCreatePreview);
  $("#teamSize")?.addEventListener("change", () => {
    clampSize();
    syncCreatePreview();
  });

  $("#addNeedChip")?.addEventListener("click", openRoleDialog);

  function showCreateError(msg) {
    const box = $("#createError");
    if (!box) return;
    if (!msg) {
      box.hidden = true;
      return;
    }
    $("#createErrorText").textContent = msg;
    box.hidden = false;
  }

  $("#createForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = createValues();
    if (v.name.length < 2) {
      showCreateError("给队伍起个名字吧，至少 2 个字");
      return $("#teamName").focus();
    }
    if (!v.need.length) {
      showCreateError("至少选一个还缺的角色，别人才知道要不要来");
      return;
    }
    if (v.desc.length < 10) {
      showCreateError("简介再写几句（至少 10 个字），匹配会更准");
      return $("#teamDesc").focus();
    }
    showCreateError("");
    const team = S.createTeam(v);
    S.clearCustomRoles();
    if ($("#syncChannel").checked) {
      S.pushMessage(
        "ch2",
        `【招募】${team.name} · ${teamCompName(team)}，缺 ${v.need.join("、")}，${v.time}碰头，${v.size} 人上限，有意向的来聊。`
      );
    }
    toast("招募已发布，去「我的队伍」看看");
    syncTeamBadge();
    go("teams");
  });

  $("#createForm")?.addEventListener("reset", () => {
    setTimeout(() => {
      $("#teamName").value = "";
      $("#teamSize").value = "4";
      $("#teamCompName").value = "";
      syncCreatePreview();
    }, 0);
  });

  /* ---------------- 我的队伍 ---------------- */
  function renderTeams() {
    const team = S.primaryTeam();
    const main = $("#teamDetailMain");
    const side = $("#teamDetailSide");
    syncTeamBadge();

    if (!team) {
      main.innerHTML = `<section class="card"><div class="card-body">
        <div class="empty">你还没有队伍。<br>发起一支，或者先去看看谁在找队友。</div>
        <div style="display:flex;gap:10px;margin-top:16px">
          <button class="btn btn-primary" type="button" data-go="create">发起组队</button>
          <button class="btn btn-ghost" type="button" data-go="matches">找队友</button>
        </div>
      </div></section>`;
      side.innerHTML = "";
      return;
    }

    const members = team.members
      .map(
        (m) => `
        <div class="member">
          ${m.me ? meAvatar() : avatar(m.nick, m.tone)}
          <div class="member-info">
            <strong>${esc(m.nick)} ${m.me ? '<span class="tag tag-ok">我</span>' : ""}</strong>
            <span>${esc(m.skillsLike || "")}${m.me ? "队长 · 可管理队伍" : "已加入"}</span>
          </div>
          <span class="role ${m.role === "队长" ? "owner" : ""}">${esc(m.role)}</span>
        </div>`
      )
      .join("");

    main.innerHTML = `
      <section class="card team-card">
        <div class="team-band">
          <div class="tb-top">
            <span class="tb-badge">${team.members.length >= team.size ? "FULL" : "RECRUITING"}</span>
            <span style="margin-left:auto;font-size:11px;opacity:.92">${team.members.length} 人</span>
          </div>
          <h3>${esc(team.name)}</h3>
          <p>${esc(teamCompName(team))} · ${esc(team.goal)}</p>
          <div class="tb-slots">${bandSlots(team)}</div>
        </div>
        <div class="team-body">
          <div class="row">还缺 <span class="need">${tagList(team.need)}</span></div>
          <p style="font-size:13px;color:var(--ink-2);line-height:1.8">${esc(team.desc)}</p>
          <div class="row">碰头时间 <strong>${esc(team.time)}</strong> · 成队于 ${new Date(team.createdAt).toLocaleDateString("zh-CN")}</div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><div><h2>队伍成员</h2><p class="sub">${team.members.length} 人</p></div></div>
        <div class="card-body"><div class="member-list">${members}</div></div>
      </section>`;

    const invites = S.invitesFor(team.id).filter((i) => i.status === "pending");
    const inviteRows = invites
      .map((i) => {
        const mate = S.db.mates.find((m) => m.id === i.mateId);
        if (!mate) return "";
        return `<div class="member">
          ${avatar(mate.nick, mate.tone)}
          <div class="member-info">
            <strong>${esc(mate.nick)}</strong>
            <span>${esc(mate.skills.slice(0, 2).join(" · "))} · 匹配 ${S.matchScore(S.getProfile(), mate).score}%</span>
          </div>
          <div style="display:flex;gap:6px;flex:none">
            <button class="btn btn-soft btn-sm" type="button" data-accept="${esc(i.id)}" style="--btn-h:30px;padding:0 12px">接受</button>
            <button class="btn btn-ghost btn-sm" type="button" data-decline="${esc(i.id)}" style="--btn-h:30px;padding:0 12px">婉拒</button>
          </div>
        </div>`;
      })
      .join("");

    const full = team.members.length >= team.size;
    side.innerHTML = `
      <section class="card"><div class="card-head"><div><h2>招募进度</h2><p class="sub">满员后自动关闭</p></div></div>
        <div class="card-body">
          <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted);margin-bottom:8px">
            <span>已加入 ${team.members.length} 人</span><span>目标 ${team.size} 人</span>
          </div>
          <div style="height:8px;border-radius:99px;background:var(--paper-2);overflow:hidden">
            <div style="height:100%;width:${Math.round((team.members.length / team.size) * 100)}%;border-radius:99px;background:var(--grad-brand);transition:width .4s ease"></div>
          </div>
          <p style="margin-top:14px;font-size:12px;color:var(--muted);line-height:1.7">${full ? "队伍已满员，可以开始约第一次碰头了。" : `已经发出 ${invites.length} 份邀请，等对方确认。`}</p>
          <div style="display:flex;gap:8px;margin-top:14px">
            <button class="btn btn-primary btn-sm" type="button" data-go="matches" ${full ? "disabled" : ""}>邀请队友</button>
            <button class="btn btn-ghost btn-sm" type="button" data-leave="${esc(team.id)}">离开队伍</button>
          </div>
        </div>
      </section>

      <section class="card"><div class="card-head"><div><h2>加入申请</h2><p class="sub">${invites.length} 条待处理</p></div></div>
        <div class="card-body">${inviteRows || '<div class="empty">还没有人申请。<br>把队伍发到频道里试试。</div>'}</div>
      </section>`;
  }

  /* ---------------- 好友 ---------------- */
  function renderFriends() {
    const friends = S.friends();
    syncFriendBadge();
    const grid = $("#friendsGrid");
    if (!grid) return;
    const forwardBar = state.forwarding
      ? `<div class="empty" style="grid-column:1/-1;text-align:left;display:flex;gap:10px;align-items:center;justify-content:space-between">
          <span>正在转发：${esc(state.forwarding.author)} 的消息「${esc((state.forwarding.text || "[图片]").slice(0, 30))}」</span>
          <button class="btn btn-ghost btn-sm" type="button" id="cancelForward">取消转发</button>
        </div>`
      : "";
    if (!friends.length) {
      grid.innerHTML = forwardBar + '<div class="empty">还没有好友。去「找队友」里加几个，之后就能互相邀请组队、转发频道了。</div>';
      return;
    }
    grid.innerHTML = forwardBar + friends
      .map(({ mate, since }) => {
        const invited = S.hasInvited(mate.id);
        return `
        <article class="friend">
          <div class="friend-top">
            ${avatar(mate.nick, mate.tone)}
            <div class="friend-info">
              <strong>${esc(mate.nick)} ${mate.online ? '<span class="online-dot" title="在线"></span>' : ""}</strong>
              <span>${esc(mate.skills.slice(0, 2).join(" · "))}${since ? "　·　" + S.relTime(since) + "成为好友" : ""}</span>
            </div>
            <span class="tag ${mate.online ? "tag-ok" : "tag-line"}">${mate.online ? "在线" : "离线"}</span>
          </div>
          <p class="friend-note">${esc(mate.note || mate.headline)}</p>
          <div class="friend-tags">${tagList(mate.skills.slice(0, 4))}</div>
          <div class="friend-foot">
            ${state.forwarding ? `<button class="btn btn-primary btn-sm" type="button" data-send-forward="${esc(mate.id)}">发给他</button>` : ""}
            <button class="btn ${invited ? "btn-ghost" : "btn-primary"} btn-sm" type="button" data-friend-team="${esc(mate.id)}" ${invited ? "disabled" : ""}>
              ${invited ? "已邀请" : "邀请组队"}
            </button>
            <button class="btn btn-primary btn-sm" type="button" data-dm="${esc(mate.id)}">发消息</button>
            <button class="btn btn-ghost btn-sm" type="button" data-friend-channel="${esc(mate.id)}">转发频道</button>
            <button class="btn btn-quiet btn-sm" type="button" data-friend-remove="${esc(mate.id)}">移除</button>
          </div>
        </article>`;
      })
      .join("");
  }

  function openAddFriend() {
    const candidates = S.db.mates.filter((m) => !S.isFriend(m.id));
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px"><svg width="20" height="20"><use href="#i-friend"/></svg></span>
        <div><h3>添加好友</h3><p>把匹配到的队友加成好友，之后组队更方便</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="friendPhone">用手机号搜索</label>
          <div class="share-link-row">
            <input class="input" id="friendPhone" type="tel" inputmode="numeric" maxlength="11" placeholder="输入对方的 11 位手机号" />
            <button class="btn btn-primary btn-sm" type="button" id="searchFriendBtn">搜索</button>
          </div>
        </div>
        <div id="friendSearchResult"></div>
        ${
          candidates.length
            ? `<div class="share-list">${candidates
                .map(
                  (m) => `<div class="share-friend">
                    ${avatar(m.nick, m.tone)}
                    <div class="share-friend-info">
                      <strong>${esc(m.nick)}</strong>
                      <span>${esc(m.skills.slice(0, 2).join(" · "))}</span>
                    </div>
                    <button class="btn btn-soft btn-sm" type="button" data-add-friend="${esc(m.id)}" style="--btn-h:30px;padding:0 12px">添加</button>
                  </div>`
                )
                .join("")}</div>`
            : '<div class="empty">推荐里的同学都已经加过好友了。</div>'
        }
      </div>
      <div class="modal-foot"><button class="btn btn-ghost" type="button" data-close>关闭</button></div>`);
    bindFriendSearch();
  }

  function bindFriendSearch() {
    $("#searchFriendBtn")?.addEventListener("click", async () => {
      const box = $("#friendSearchResult");
      const phone = $("#friendPhone").value.trim();
      if (!/^1[3-9]\d{9}$/.test(phone)) { box.innerHTML = '<div class="empty">请输入 11 位手机号</div>'; return; }
      box.innerHTML = '<div class="empty">搜索中…</div>';
      try {
        const res = await S.rpc("user.find", { phone });
        box.innerHTML = `<div class="share-friend">
          <span class="avatar" data-tone="${res.user.tone}">${esc(S.initials(res.user.nick))}</span>
          <div class="share-friend-info"><strong>${esc(res.user.nick)}</strong><span>${esc(res.user.skills.slice(0,2).join(" · ") || "这位同学还没填技能")}</span></div>
          <button class="btn btn-primary btn-sm" type="button" data-add-friend="${esc(res.user.id)}" ${res.isFriend ? "disabled" : ""}>${res.isFriend ? "已是好友" : "添加"}</button>
        </div>`;
      } catch (err) {
        box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
      }
    });
  }

  function openChannelPicker(friendId) {
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">#</span>
        <div><h3>转发频道</h3><p>选一个频道，转发给你的好友</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="share-list">
          ${S.channels()
            .map(
              (c) => `<button class="share-friend" type="button" data-share-channel="${esc(c.id)}" data-share-to="${esc(friendId)}" style="width:100%;text-align:left">
                <span class="ch-hash">${esc(c.icon || "#")}</span>
                <div class="share-friend-info"><strong>${esc(c.name)}</strong><span>${esc(c.desc)}</span></div>
                <span class="tag tag-line">${c.memberCount} 人</span>
              </button>`
            )
            .join("")}
        </div>
      </div>
      <div class="modal-foot"><button class="btn btn-ghost" type="button" data-close>取消</button></div>`);
  }

  function openForwardPicker(msg) {
    const targets = S.channels().filter((c) => c.id !== state.channelId);
    const from = S.channel(state.channelId);
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px"><svg width="20" height="20"><use href="#i-share"/></svg></span>
        <div><h3>转发到频道</h3><p>把这条消息转到别的频道</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="share-summary">
          ${msg.image ? '<span class="ch-hash">图</span>' : ""}
          <div class="share-summary-info">
            <strong>${esc(msg.author)}</strong>
            <span>${esc(msg.text || "[图片]").slice(0, 40)}</span>
          </div>
        </div>
        <div class="field">
          <label class="field-label">转发给好友 <span>点一下直接发到你们私聊</span></label>
          <div class="share-list">
            ${
              S.friends().length
                ? S.friends()
                    .map(
                      (f) => `<button class="share-friend" type="button" data-forward-friend="${esc(f.mate.id)}" data-forward-from="${esc(from.id)}" data-forward-msg="${esc(msg.id)}" style="width:100%;text-align:left">
                        ${avatar(f.mate.nick, f.mate.tone)}
                        <div class="share-friend-info"><strong>${esc(f.mate.nick)}</strong><span>${f.mate.online ? "在线" : "离线"}</span></div>
                        <span class="tag tag-ok">发消息</span>
                      </button>`
                    )
                    .join("")
                : '<div class="empty">还没有好友，先加好友才能转发</div>'
            }
          </div>
        </div>
        <div class="field">
          <label class="field-label">选择目标频道</label>
          <div class="share-list">
            ${targets
              .map(
                (c) => `<button class="share-friend" type="button" data-forward-to="${esc(c.id)}" data-forward-from="${esc(from.id)}" data-forward-msg="${esc(msg.id)}" style="width:100%;text-align:left">
                  <span class="ch-hash">${esc(c.icon || "#")}</span>
                  <div class="share-friend-info"><strong>${esc(c.name)}</strong><span>${esc(c.desc)}</span></div>
                  <span class="tag tag-line">转发</span>
                </button>`
              )
              .join("")}
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>取消</button>
        <button class="btn btn-primary" type="button" id="forwardToFriend">转发给好友 →</button>
      </div>`);

    $("#forwardToFriend")?.addEventListener("click", () => {
      state.forwarding = {
        text: msg.text || "",
        image: msg.image || "",
        author: msg.author,
        channel: from.name,
      };
      closeModal();
      go("friends");
      toast("选择一位好友，点「发给他」完成转发");
    });
  }

  function openShareChannel(channelId, preselectMateId) {
    const ch = S.channel(channelId);
    const friends = S.friends();
    if (!friends.length) {
      toast("还没有好友，先去加几个");
      return;
    }
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">${esc(ch.icon || "#")}</span>
        <div><h3>转发频道</h3><p>把「${esc(ch.name)}」分享给好友</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="share-summary">
          <span class="ch-hash">${esc(ch.icon || "#")}</span>
          <div class="share-summary-info">
            <strong># ${esc(ch.name)}</strong>
            <span>${esc(ch.desc)} · ${ch.memberCount} 人</span>
          </div>
        </div>
        <div class="field">
          <label class="field-label">选择好友 <span>可多选</span></label>
          <div class="share-list">
            ${friends
              .map(
                (f) => `<label class="share-friend">
                  <input type="checkbox" name="shareCh" value="${esc(f.mate.id)}" ${
                  preselectMateId === f.mate.id ? "checked" : ""
                } />
                  ${avatar(f.mate.nick, f.mate.tone)}
                  <div class="share-friend-info"><strong>${esc(f.mate.nick)}</strong><span>${f.mate.online ? "在线" : "离线"}</span></div>
                </label>`
              )
              .join("")}
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" id="copyChannelLink">复制链接</button>
        <button class="btn btn-primary" type="button" id="sendChannelShare">发送给好友</button>
      </div>`);

    $("#copyChannelLink")?.addEventListener("click", async () => {
      const url = `${location.origin}${location.pathname}#channels`;
      const text = `来「组队吧」的 #${ch.name} 一起聊：${url}`;
      const ok = await copyText(text);
      toast(ok ? "频道链接已复制" : "复制被拦截，手动复制一下吧");
      if (!ok) copyTextFallback(text, "复制频道链接");
    });

    $("#sendChannelShare")?.addEventListener("click", () => {
      const ids = $$('input[name="shareCh"]:checked').map((i) => i.value);
      if (!ids.length) return toast("先选一位好友");
      const names = ids.map((id) => S.db.mates.find((m) => m.id === id)?.nick).filter(Boolean);
      toast(`已把「${ch.name}」转发给 ${names.join("、")}`);
      closeModal();
    });
  }

  function openShareTeam(teamId) {
    const team = S.myTeams().find((t) => t.id === teamId) || S.primaryTeam();
    if (!team) return toast("还没有队伍，先发起一支");
    const friends = S.friends().filter((f) => !team.members.some((m) => m.mateId === f.mate.id));
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px"><svg width="20" height="20"><use href="#i-share"/></svg></span>
        <div><h3>转发组队</h3><p>把「${esc(team.name)}」发给好友，邀请他们加入</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="share-summary">
          <span class="ch-hash"><svg width="18" height="18"><use href="#i-teams"/></svg></span>
          <div class="share-summary-info">
            <strong>${esc(team.name)}</strong>
            <span>${esc(teamCompName(team))} · 还缺 ${esc(team.need.join("、") || "不限")} · ${team.members.length} 人</span>
          </div>
        </div>
        <div class="field">
          <label class="field-label">转发到频道 <span>点一下直接发到频道</span></label>
          <div class="share-list">
            ${S.channels()
              .filter((c) => c.type !== "dm")
              .map(
                (c) => `<button class="share-friend" type="button" data-share-team-channel="${esc(c.id)}" data-team-id="${esc(team.id)}" style="width:100%;text-align:left">
                  <span class="ch-hash">${esc(c.icon || "#")}</span>
                  <div class="share-friend-info"><strong># ${esc(c.name)}</strong><span>${esc(c.desc)}</span></div>
                  <span class="tag tag-line">转发</span>
                </button>`
              )
              .join("")}
          </div>
        </div>
        <div class="field">
          <label class="field-label">邀请好友加入 <span>可多选</span></label>
          <div class="share-list">
            ${
              friends.length
                ? friends
                    .map(
                      (f) => `<label class="share-friend">
                        <input type="checkbox" name="shareTeam" value="${esc(f.mate.id)}" />
                        ${avatar(f.mate.nick, f.mate.tone)}
                        <div class="share-friend-info"><strong>${esc(f.mate.nick)}</strong><span>${esc(f.mate.skills.slice(0, 2).join(" · "))}</span></div>
                      </label>`
                    )
                    .join("")
                : '<div class="empty">好友都已经在这支队伍里了。</div>'
            }
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" id="copyTeamLink">复制邀请链接</button>
        <button class="btn btn-primary" type="button" id="sendTeamShare">发送邀请</button>
      </div>`);

    $("#copyTeamLink")?.addEventListener("click", async () => {
      const url = `${location.origin}${location.pathname}#teams`;
      const text = `我在「组队吧」建了队伍「${team.name}」，还缺 ${team.need.join("、")}，来一起：${url}`;
      const ok = await copyText(text);
      toast(ok ? "邀请文案已复制" : "复制被拦截，手动复制一下吧");
      if (!ok) copyTextFallback(text, "复制邀请链接");
    });

    document.querySelectorAll("[data-share-team-channel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.shareTeamChannel;
        const text = `【组队】${team.name} · ${teamCompName(team)}，还缺 ${team.need.join("、") || "不限"}，${team.members.length}/${team.size} 人，来一起：${location.origin}${location.pathname}#teams`;
        S.pushMessage(id, text);
        closeModal();
        state.channelId = id;
        go("channels");
        toast("队伍已转发到频道");
      });
    });

    $("#sendTeamShare")?.addEventListener("click", () => {
      const ids = $$('input[name="shareTeam"]:checked').map((i) => i.value);
      if (!ids.length) return toast("先选一位好友");
      let ok = 0;
      const names = [];
      for (const id of ids) {
        const res = S.inviteMate(team.id, id);
        if (res.ok) {
          ok += 1;
          const mate = S.db.mates.find((m) => m.id === id);
          if (mate) names.push(mate.nick);
        }
      }
      closeModal();
      if (!ok) return toast("邀请没发出去，可能已经在队伍里或已邀请过");
      S.addNotification(`你把「${esc(team.name)}」转发给 ${names.map((n) => `<b>${esc(n)}</b>`).join("、")}，等待他们确认`, "invite");
      renderNotifications();
      renderTeams();
      toast(`已向 ${ok} 位好友发出组队邀请`);
    });
  }

  /* ---------------- 我的名片 ---------------- */
  function fillProfile() {
    const p = S.getProfile();
    $("#pfNick").value = p.nick;
    $("#pfHeadline").value = p.headline;
    $("#pfBio").value = p.bio;
    $("#pfGoal").value = p.goal;
    $("#pfLink").value = p.link || "";
    if ($("#pfCompetition")) $("#pfCompetition").value = p.competition || "";
    $("#pfVisible").checked = p.visible !== false;
    $("#bioCount").textContent = p.bio.length;
    renderSkillChips();
    $$('input[name="pfTime"]').forEach((i) => (i.checked = p.times.includes(i.value)));
    $$(".tone-dot").forEach((d) => d.classList.toggle("is-on", d.dataset.tone === p.tone));
    renderBizCard();
  }

  function renderSkillChips() {
    const p = S.getProfile();
    $("#pfSkills").innerHTML = p.skills
      .map((s) => {
        const note = S.skillNote(s);
        return `<span class="chip" style="cursor:default" ${note ? `title="${esc(note)}"` : ""}>${esc(s)}
          <button class="chip-x" type="button" data-remove-skill="${esc(s)}" aria-label="移除 ${esc(s)}">×</button>
        </span>`;
      })
      .join("");
  }

  function renderBizCard() {
    const p = S.getProfile();
    const bizAvatar = $("#bizAvatar");
    if (p.avatar) {
      bizAvatar.innerHTML = `<img src="${esc(p.avatar)}" alt="">`;
    } else {
      bizAvatar.textContent = S.initials(p.nick);
    }
    bizAvatar.style.background = p.avatar ? "none" : toneGradient(p.tone);
    $("#bizNick").textContent = p.nick;
    $("#bizHeadline").textContent = p.headline || "还没写一句话介绍";
    $("#bizGoal").textContent = p.goal;
    $("#bizBio").textContent = p.bio || "—";
    $("#bizSkills").innerHTML = p.skills.length ? tagList(p.skills) : '<span class="tag tag-line">待补充</span>';
    $("#bizTimes").innerHTML = p.times.length
      ? p.times.map((t) => `<span class="tag tag-sky">${esc(t)}</span>`).join("")
      : '<span class="tag tag-line">待补充</span>';
    setAvatarNode($("#avatarPreview"), p.nick, p.tone, p.avatar);
    setAvatarNode($("#topAvatar"), p.nick, p.tone, p.avatar);
    setAvatarNode($("#sideAvatar"), p.nick, p.tone, p.avatar);
    $("#topNick").textContent = p.nick;
    $("#sideNick").textContent = p.nick;
  }

  function toneGradient(tone) {
    return {
      mint: "linear-gradient(135deg,#5eead4,#0abab5)",
      cyan: "linear-gradient(135deg,#22d3ee,#38bdf8)",
      deep: "linear-gradient(135deg,#0abab5,#0e7490)",
      ice: "linear-gradient(135deg,#7dd3fc,#a5f3fc)",
      paper: "linear-gradient(135deg,#f0fdfc,#dff7f6)",
    }[tone] || "linear-gradient(135deg,#5eead4,#0abab5)";
  }

  function setAvatarNode(node, nick, tone, img) {
    if (!node) return;
    node.dataset.tone = tone || "mint";
    node.innerHTML = img ? `<img src="${esc(img)}" alt="">` : esc(S.initials(nick));
  }

  /* 图片压缩：头像 256px，聊天图片 1000px */
  function compressImage(file, max = 1000, quality = 0.82) {
    return new Promise((resolve, reject) => {
      let url;
      try {
        url = URL.createObjectURL(file);
      } catch {
        return reject(new Error("图片读取失败"));
      }
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          // 先铺白底，避免透明 PNG 转 JPEG 后变黑
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const data = canvas.toDataURL("image/jpeg", quality);
          URL.revokeObjectURL(url);
          resolve(data);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("图片读取失败"));
      };
      img.src = url;
    });
  }

  function addSkill(raw) {
    const value = String(raw || "").trim().slice(0, 10);
    if (!value) return;
    const p = S.getProfile();
    if (p.skills.includes(value)) return toast("这个技能已经在名片里了");
    if (p.skills.length >= 8) return toast("技能标签最多 8 个");
    S.updateProfile({ skills: [...p.skills, value] });
    S.addSkillToPool(value);
    renderSkillChips();
    renderBizCard();
    renderSkillFilter();
    $("#skillInput").value = "";
  }

  /* ---------------- 头像 ---------------- */
  $("#uploadAvatar")?.addEventListener("click", () => $("#avatarFile")?.click());
  $("#avatarFile")?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast("请选择图片文件");
    if (file.size > 8 * 1024 * 1024) return toast("图片太大了，换一张 8MB 以内的");
    try {
      const data = await compressImage(file, 256, 0.86);
      if (data.length > 700000) return toast("图片压缩后仍然偏大，换一张试试");
      S.updateProfile({ avatar: data });
      renderBizCard();
      toast("头像已更新");
    } catch (err) {
      toast(err.message || "头像处理失败");
    }
  });
  $("#resetAvatar")?.addEventListener("click", () => {
    S.updateProfile({ avatar: "" });
    renderBizCard();
    toast("已恢复字母头像");
  });

  $("#addSkill")?.addEventListener("click", () => addSkill($("#skillInput").value));
  $("#skillInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addSkill(e.target.value);
    }
  });
  $("#pfSkills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-skill]");
    if (!btn) return;
    const p = S.getProfile();
    S.updateProfile({ skills: p.skills.filter((s) => s !== btn.dataset.removeSkill) });
    renderSkillChips();
    renderBizCard();
  });

  $("#tonePicker")?.addEventListener("click", (e) => {
    const dot = e.target.closest(".tone-dot");
    if (!dot) return;
    S.updateProfile({ tone: dot.dataset.tone });
    $$(".tone-dot").forEach((d) => d.classList.toggle("is-on", d === dot));
    renderBizCard();
  });

  $("#profileForm")?.addEventListener("input", (e) => {
    const p = S.getProfile();
    const patch = {};
    if (e.target.id === "pfNick") patch.nick = e.target.value.trim() || p.nick;
    if (e.target.id === "pfHeadline") patch.headline = e.target.value;
    if (e.target.id === "pfBio") {
      patch.bio = e.target.value;
      $("#bioCount").textContent = e.target.value.length;
    }
    if (e.target.id === "pfGoal") patch.goal = e.target.value;
    if (e.target.id === "pfLink") patch.link = e.target.value;
    if (e.target.id === "pfCompetition") patch.competition = e.target.value;
    if (e.target.id === "pfVisible") patch.visible = e.target.checked;
    if (Object.keys(patch).length) {
      S.updateProfile(patch);
      renderBizCard();
    }
  });
  $("#pfTimes")?.addEventListener("change", () => {
    S.updateProfile({ times: $$('input[name="pfTime"]:checked').map((i) => i.value) });
    renderBizCard();
  });

  $("#profileForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const nick = $("#pfNick").value.trim();
    if (nick.length < 2) {
      $("#profileErrorText").textContent = "昵称至少 2 个字";
      $("#profileError").hidden = false;
      return;
    }
    S.updateProfile({
      nick,
      headline: $("#pfHeadline").value.trim(),
      bio: $("#pfBio").value.trim(),
      goal: $("#pfGoal").value,
      link: $("#pfLink").value.trim(),
      competition: $("#pfCompetition")?.value.trim() || "",
      visible: $("#pfVisible").checked,
      times: $$('input[name="pfTime"]:checked').map((i) => i.value),
    });
    $("#profileError").hidden = true;
    renderBizCard();
    toast("名片已保存");
  });

  $("#shareCard")?.addEventListener("click", () => {
    const p = S.getProfile();
    openShareCard(p, cardShareUrl(p));
  });

  /* ---------------- 频道 ---------------- */
  function renderChannels() {
    const channels = S.channels();
    const active = S.channel(state.channelId);
    $("#channelList").innerHTML =
      channels
        .map((ch) => {
          const unread = state.unread.get(ch.id) || 0;
          const mine = S.isChannelOwner(ch);
          return `<div class="channel-item ${ch.id === active.id ? "is-active" : ""}" data-channel="${esc(ch.id)}">
            <span class="ch-hash">${esc(ch.icon || "#")}</span>
            <span style="min-width:0">
              <span class="ch-name">${esc(ch.name)}</span>
              <span class="ch-meta" style="display:block">${ch.memberCount} 人${mine ? " · 频道主" : ""}</span>
            </span>
            ${unread ? `<span class="ch-unread">${unread}</span>` : ""}
          </div>`;
        })
        .join("") +
      `<div class="channel-item channel-new" data-new-channel="1" role="button" tabindex="0">
        <span class="ch-hash">＋</span><span class="ch-name">创建频道</span>
      </div>`;

    $("#chatIcon").textContent = active.icon || "#";
    $("#chatName").textContent = active.name;
    $("#chatDesc").textContent = active.desc;
    $("#onlineCount").textContent = active.memberCount;
    const delBtn = $("#deleteChannelBtn");
    if (delBtn) delBtn.hidden = !S.isChannelOwner(active);
    const ownerTag = $("#chatOwnerTag");
    ownerTag.hidden = !S.isChannelOwner(active);
    ownerTag.textContent = "频道主";

    // 在线头像堆（含自己）
    const online = S.db.mates.filter((m) => m.online).slice(0, 4);
    $("#onlineStack").innerHTML =
      (S.meAvatar() ? meAvatar() : "") + online.map((m) => avatar(m.nick, m.tone)).join("");

    renderMessages();
    renderChatBadge();
  }

  function renderMessages() {
    const ch = S.channel(state.channelId);
    const wrap = $("#messages");
    const q = state.chatQuery;
    const list = q ? ch.messages.filter((m) => m.text.includes(q)) : ch.messages;
    let lastDay = "";
    const html = list
      .map((m) => {
        if (m.system) {
          return `<div class="msg-system">${esc(m.text)}</div>`;
        }
        const day = S.dayLabel(m.at);
        const divider = day !== lastDay ? `<div class="msg-day">${esc(day)}</div>` : "";
        lastDay = day;
        if (m.recalled) {
          return `${divider}<div class="msg-system">${m.me ? `你（${esc(m.author)}）` : esc(m.author)}撤回了一条消息</div>`;
        }

        let body;
        if (m.recalled) {
          body = "";
        } else if (m.image) {
          body = `<div class="msg-bubble has-img"><img src="${esc(m.image)}" alt="图片消息" data-img="${esc(m.image)}"></div>`;
          if (m.text) body += `<div class="msg-bubble" style="margin-top:6px">${linkify(esc(m.text))}</div>`;
        } else {
          const safe = esc(m.text);
          const rendered = q && q.length
            ? safe.replaceAll(esc(q), `<mark style="background:var(--tiffany-200);border-radius:3px">${esc(q)}</mark>`)
            : linkify(safe);
          body = `<div class="msg-bubble">${rendered}</div>`;
        }

        const recallBtn = S.canRecall(m)
          ? `<button class="msg-recall" type="button" data-recall="${esc(m.id)}">撤回</button>`
          : "";
        const quoteBtn = m.recalled ? "" : `<button class="msg-quote-btn" type="button" data-quote="${esc(m.id)}">引用</button>`;
        const forwardBtn = m.recalled ? "" : `<button class="msg-quote-btn" type="button" data-forward="${esc(m.id)}">转发</button>`;
        const forwardTag = m.forward
          ? `<div class="msg-forward">转发自 ${esc(m.forward.author)} · #${esc(m.forward.channel)}</div>`
          : "";
        const quoteBlock = m.quote
          ? `<div class="msg-quote-line">回复 ${esc(m.quote.author)}：${esc(m.quote.text)}</div>`
          : "";

        return `${divider}
          <div class="msg ${m.me ? "me" : ""}">
            ${m.me ? meAvatar() : avatar(m.author, m.tone)}
            <div class="msg-body">
              <div class="msg-meta"><strong>${esc(m.author)}</strong><time>${S.clockTime(m.at)}</time>${quoteBtn}${forwardBtn}${recallBtn}</div>
              ${forwardTag}
              ${quoteBlock}
              ${body}
            </div>
          </div>`;
      })
      .join("");
    wrap.innerHTML = html || '<div class="empty">还没有消息，说第一句吧。</div>';
    wrap.scrollTop = wrap.scrollHeight;
  }

  function linkify(text) {
    return text
      .replace(/@([\u4e00-\u9fa5A-Za-z0-9_]{1,12})/g, '<span class="mention">@$1</span>')
      .replace(/\n/g, "<br>");
  }

  function renderChatBadge() {
    let total = 0;
    for (const n of state.unread.values()) total += n;
    const badge = $("#chatBadge");
    badge.textContent = total;
    badge.hidden = total === 0;
  }

  function selectChannel(id) {
    state.channelId = id;
    state.chatQuery = "";
    clearQuote();
    state.unread.delete(id);
    renderChannels();
    $("#messages").scrollTop = $("#messages").scrollHeight;
  }

  const composer = $("#composer");
  const msgInput = $("#msgInput");

  function autoGrow() {
    if (!msgInput) return;
    msgInput.style.height = "auto";
    msgInput.style.height = `${Math.min(msgInput.scrollHeight, 120)}px`;
  }

  msgInput?.addEventListener("input", autoGrow);
  msgInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      composer?.requestSubmit();
    }
  });

  composer?.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = msgInput.value.trim();
    if (!text) return;
    const quote = state.quote;
    const { ok } = S.pushMessage(state.channelId, text, "", quote);
    if (!ok) return toast("消息发送失败，检查一下服务器");
    msgInput.value = "";
    clearQuote();
    autoGrow();
    renderMessages();
    // 30 秒后刷新一次，让“撤回”按钮自动消失
    setTimeout(() => {
      if (state.view === "channels") renderMessages();
    }, 30500);
  });

  function setQuote(msg) {
    state.quote = { author: msg.author, text: msg.text || (msg.image ? "[图片]" : "") };
    const bar = $("#quoteBar");
    if (!bar) return;
    $("#quoteAuthor").textContent = msg.author;
    $("#quoteText").textContent = state.quote.text;
    bar.hidden = false;
    $("#msgInput")?.focus();
  }

  function clearQuote() {
    state.quote = null;
    const bar = $("#quoteBar");
    if (bar) bar.hidden = true;
  }

  $("#cancelQuote")?.addEventListener("click", () => {
    clearQuote();
    $("#msgInput")?.focus();
  });

  /* ---------------- 表情 / 图片 ---------------- */
  const EMOJI_GROUPS = [
    { name: "笑脸", list: "😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😋 😛 😜 🤪 🤨 🧐 🤓 😎 🥳 🤩 😏 😒 😞".split(" ") },
    { name: "手势", list: "👍 👎 👏 🙌 👐 🤲 🤝 🙏 ✌️ 🤞 🤟 🤘 👌 🤏 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤙 💪 🫶 🤛 🤜 👊".split(" ") },
    { name: "心情", list: "😢 😭 😤 😠 😡 🤬 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵".split(" ") },
    { name: "物件", list: "💡 🔥 ✨ ⭐ 🌟 💯 🎉 🎊 🎁 📌 📎 🔗 📊 📈 📉 💻 🖥️ ⌨️ 📱 📷 🎧 🎤 🎬 📚 ✏️ 📝 📅 ⏰ 🔔 🎯".split(" ") },
    { name: "动物", list: "🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🐤 🦄 🐝 🦋 🐢 🐬 🐳 🦉 🦖 🐙".split(" ") },
    { name: "吃的", list: "🍎 🍊 🍋 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥝 🍅 🥑 🍞 🥐 🧀 🍔 🍟 🍕 🌭 🍿 🍩 🍪 🎂 🍰 🧁 🍫 ☕ 🧋".split(" ") },
  ];
  let emojiGroup = 0;

  function renderEmojiPanel() {
    const tabs = $("#emojiTabs");
    const grid = $("#emojiGrid");
    if (!tabs || !grid) return;
    tabs.innerHTML = EMOJI_GROUPS.map(
      (g, i) => `<button class="emoji-tab ${i === emojiGroup ? "is-on" : ""}" type="button" data-emoji-tab="${i}">${g.name}</button>`
    ).join("");
    grid.innerHTML = EMOJI_GROUPS[emojiGroup].list
      .map((e) => `<button type="button" data-emoji="${e}" aria-label="${e}">${e}</button>`)
      .join("");
  }

  function toggleEmoji(force) {
    const pop = $("#emojiPop");
    if (!pop) return;
    const show = force === undefined ? pop.hidden : force;
    pop.hidden = !show;
    if (show) renderEmojiPanel();
  }

  function insertEmoji(emoji) {
    const el = $("#msgInput");
    if (!el) return;
    const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : el.value.length;
    el.value = el.value.slice(0, start) + emoji + el.value.slice(end);
    el.selectionStart = el.selectionEnd = start + emoji.length;
    el.focus();
    autoGrow();
  }

  $("#emojiBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleEmoji();
  });

  $("#emojiPop")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const tab = e.target.closest("[data-emoji-tab]");
    if (tab) {
      emojiGroup = Number(tab.dataset.emojiTab) || 0;
      renderEmojiPanel();
      return;
    }
    const emoji = e.target.closest("[data-emoji]");
    if (emoji) insertEmoji(emoji.dataset.emoji);
  });

  document.addEventListener("click", (e) => {
    const pop = $("#emojiPop");
    if (!pop || pop.hidden) return;
    if (e.target.closest("#emojiPop") || e.target.closest("#emojiBtn")) return;
    pop.hidden = true;
  });

  async function sendImage(file) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast("请选择图片文件");
    if (file.size > 10 * 1024 * 1024) return toast("图片太大了，换一张 10MB 以内的");
    try {
      const data = await compressImage(file, 1000, 0.8);
      if (data.length > 1200000) return toast("图片压缩后仍然偏大，换一张试试");
      const { ok } = S.pushMessage(state.channelId, "", data, state.quote);
      if (!ok) return toast("本地存储空间不足，图片没发出去");
      clearQuote();
      renderMessages();
      toast("图片已发送");
    } catch {
      toast("图片处理失败，换一张试试");
    }
  }

  $("#imgBtn")?.addEventListener("click", () => $("#imageFile")?.click());
  $("#imageFile")?.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    sendImage(file);
  });

  $("#linkBtn")?.addEventListener("click", () => {
    msgInput.value += " https://";
    msgInput.focus();
  });

  $("#subComp")?.addEventListener("click", () => {
    toast("已订阅 6 场比赛的截止提醒（演示）");
  });

  $("#chatMembersBtn")?.addEventListener("click", () => {
    const ch = S.channel(state.channelId);
    const online = S.db.mates.filter((m) => m.online);
    const mine = S.isChannelOwner(ch);
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">${esc(ch.icon || "#")}</span>
        <div><h3>${esc(ch.name)}</h3><p>${ch.memberCount} 位成员 · ${online.length + 1} 人在线${mine ? " · 你是频道主" : ""}</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="member-list">
          <div class="member">
            ${meAvatar()}
            <div class="member-info"><strong>${esc(S.getProfile().nick)} ${mine ? '<span class="tag tag-ok">频道主</span>' : ""}</strong><span>我 · 在线</span></div>
            <span class="role">在线</span>
          </div>
          ${online
            .map(
              (m) => `<div class="member">
                ${avatar(m.nick, m.tone)}
                <div class="member-info"><strong>${esc(m.nick)} <span class="online-dot"></span></strong><span>${esc(m.skills.slice(0, 2).join(" · "))}</span></div>
                <span class="role">在线</span>
              </div>`
            )
            .join("")}
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>关闭</button>
        <button class="btn btn-primary" type="button" id="modalCreateChannel">新建自己的频道</button>
      </div>`);
    $("#modalCreateChannel")?.addEventListener("click", () => openChannelCreate());
  });

  const CHANNEL_ICONS = ["#", "🎯", "💬", "🚀", "🎨", "💻", "📊", "🧠", "🎮", "📚", "🌙", "🔥"];
  let pickedIcon = "#";

  function openChannelCreate() {
    pickedIcon = "#";
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">＋</span>
        <div><h3>创建频道</h3><p>建一个自己的圈子，你就是频道主</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="newChName">频道名称 <span>2–12 个字</span></label>
          <input class="input" id="newChName" maxlength="12" placeholder="例：算法刷题" autocomplete="off" />
        </div>
        <div class="field">
          <label class="field-label" for="newChDesc">一句话简介</label>
          <input class="input" id="newChDesc" maxlength="30" placeholder="例：每天一道题，互相监督" autocomplete="off" />
        </div>
        <div class="field">
          <label class="field-label">频道图标</label>
          <div class="channel-icon-picker" id="channelIcons">
            ${CHANNEL_ICONS.map((i, idx) => `<button type="button" data-icon="${i}" class="${idx === 0 ? "is-on" : ""}">${i}</button>`).join("")}
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>取消</button>
        <button class="btn btn-primary" type="button" id="createChannelBtn">创建频道</button>
      </div>`);

    $("#channelIcons")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-icon]");
      if (!btn) return;
      pickedIcon = btn.dataset.icon;
      $$("#channelIcons button").forEach((b) => b.classList.toggle("is-on", b === btn));
    });

    $("#createChannelBtn")?.addEventListener("click", () => {
      const name = $("#newChName").value.trim();
      if (name.length < 2) return toast("频道名至少 2 个字");
      const ch = S.createChannel({ name, desc: $("#newChDesc").value.trim(), icon: pickedIcon });
      state.channelId = ch.id;
      closeModal();
      go("channels");
      toast("频道已创建，你是频道主");
    });
  }

  $("#newChannelBtn")?.addEventListener("click", openChannelCreate);
  $("#shareChannelBtn")?.addEventListener("click", () => openShareChannel(state.channelId));
  $("#deleteChannelBtn")?.addEventListener("click", () => {
    const ch = S.channel(state.channelId);
    if (!ch || !S.isChannelOwner(ch)) return toast("只能解散自己创建的频道");
    confirmDialog({
      title: "解散频道",
      desc: `解散「${ch.name}」后，频道里的消息会全部删除且无法恢复。`,
      confirmText: "确认解散",
      onConfirm: () => {
        S.deleteChannel(ch.id);
        state.channelId = S.channels()[0]?.id || "ch1";
        renderChannels();
        toast("频道已解散");
      },
    });
  });
  $("#shareTeamBtn")?.addEventListener("click", () => openShareTeam(S.primaryTeam()?.id));
  $("#addFriendBtn")?.addEventListener("click", openAddFriend);

  function openChatSearch() {
    const ch = S.channel(state.channelId);
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px"><svg width="20" height="20"><use href="#i-search"/></svg></span>
        <div><h3>搜索消息</h3><p>在「${esc(ch.name)}」里找内容</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="chatSearchInput">关键词</label>
          <input class="input" id="chatSearchInput" maxlength="30" value="${esc(state.chatQuery)}" placeholder="输入关键词后回车，留空则清除筛选" />
        </div>
        <p class="composer-hint" style="padding-left:0">当前频道共 ${ch.messages.filter((m) => !m.recalled).length} 条消息</p>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" id="clearChatSearch">清除筛选</button>
        <button class="btn btn-primary" type="button" id="doChatSearch">搜索</button>
      </div>`);

    const input = $("#chatSearchInput");
    input?.focus();

    const run = () => {
      const q = input ? input.value.trim() : "";
      state.chatQuery = q;
      closeModal();
      renderMessages();
      if (!q) return toast("已清除搜索");
      const hits = ch.messages.filter((m) => !m.recalled && String(m.text || "").includes(q)).length;
      toast(hits ? `找到 ${hits} 条包含「${q}」的消息` : "没有找到相关消息");
    };

    $("#doChatSearch")?.addEventListener("click", run);
    $("#clearChatSearch")?.addEventListener("click", () => {
      if (input) input.value = "";
      run();
    });
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        run();
      }
    });
  }

  $("#chatSearchBtn")?.addEventListener("click", openChatSearch);

  /* 真实多人频道：不再模拟机器人回复，每 5 秒同步一次服务器消息 */

  /* ---------------- 通知 ---------------- */
  function renderNotifications() {
    const list = S.db.notifications;
    const icons = {
      invite: '<svg><use href="#i-users"/></svg>',
      match: '<svg><use href="#i-zap"/></svg>',
      deadline: '<svg><use href="#i-clock"/></svg>',
    };
    $("#notifList").innerHTML =
      list
        .map(
          (n) => `<div class="notif ${n.unread ? "unread" : ""}" data-notif="${esc(n.id)}">
            <span class="notif-icon ${n.type === "match" ? "sky" : n.type === "deadline" ? "warn" : ""}">${icons[n.type] || icons.invite}</span>
            <div><p>${n.text}</p><span>${S.relTime(n.at)}</span></div>
          </div>`
        )
        .join("") || '<div class="empty" style="margin:14px">暂无通知</div>';

    const unread = S.unreadCount();
    const dot = $("#notifDot");
    dot.textContent = unread;
    dot.hidden = unread === 0;
  }

  $("#notifBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = $("#notifPopover");
    pop.hidden = !pop.hidden;
  });
  $("#readAll")?.addEventListener("click", () => {
    S.readAll();
    renderNotifications();
    toast("全部通知已读");
  });
  document.addEventListener("click", (e) => {
    const pop = $("#notifPopover");
    if (!pop.hidden && !e.target.closest("#notifPopover") && !e.target.closest("#notifBtn")) pop.hidden = true;
  });

  /* ---------------- 全局事件 ---------------- */
  document.addEventListener("click", (e) => {
    // 导航
    const viewLink = e.target.closest("[data-view]");
    if (viewLink && viewLink.dataset.view) {
      e.preventDefault();
      go(viewLink.dataset.view);
      return;
    }
    const goBtn = e.target.closest("[data-go]");
    if (goBtn && goBtn.dataset.go) {
      e.preventDefault();
      go(goBtn.dataset.go);
      return;
    }

    // 邀请
    const inviteBtn = e.target.closest("[data-invite]");
    if (inviteBtn) {
      e.preventDefault();
      e.stopPropagation();
      doInvite(inviteBtn.dataset.invite);
      return;
    }

    // 队友卡片详情
    const mateCard = e.target.closest("[data-mate]");
    if (mateCard) {
      showMate(mateCard.dataset.mate);
      return;
    }

    // 比赛详情 / 组队
    const compDetail = e.target.closest("[data-comp-detail]");
    if (compDetail) {
      showComp(compDetail.dataset.compDetail);
      return;
    }
    const compTeam = e.target.closest("[data-comp-team]");
    if (compTeam) {
      closeModal();
      go("create");
      renderCreate(compTeam.dataset.compTeam);
      return;
    }

    // 队伍操作
    const accept = e.target.closest("[data-accept]");
    if (accept) return doAccept(accept.dataset.accept);
    const decline = e.target.closest("[data-decline]");
    if (decline) return doDecline(decline.dataset.decline);
    const leave = e.target.closest("[data-leave]");
    if (leave) return doLeave(leave.dataset.leave);

    // 好友操作
    const addFriendEl = e.target.closest("[data-add-friend]");
    if (addFriendEl) {
      const id = addFriendEl.dataset.addFriend;
      if (S.addFriend(id)) {
        const mate = S.db.mates.find((x) => x.id === id);
        toast(`已添加 ${mate?.nick || "TA"} 为好友`);
        renderFriends();
        if (addFriendEl.closest(".share-list")) openAddFriend();
        else closeModal();
      } else {
        toast("已经是好友了");
      }
      return;
    }
    const friendTeam = e.target.closest("[data-friend-team]");
    if (friendTeam) {
      doInvite(friendTeam.dataset.friendTeam);
      return;
    }
    const sendForward = e.target.closest("[data-send-forward]");
    if (sendForward) {
      const payload = state.forwarding;
      if (!payload) return;
      S.rpc("message.share", { to: sendForward.dataset.sendForward, ...payload })
        .then(() => {
          state.forwarding = null;
          renderFriends();
          toast("已转发给好友");
        })
        .catch((err) => toast(err.message || "转发失败"));
      return;
    }
    const cancelForward = e.target.closest("#cancelForward");
    if (cancelForward) {
      state.forwarding = null;
      renderFriends();
      return;
    }
    const dmBtn = e.target.closest("[data-dm]");
    if (dmBtn) {
      S.dmOpen(dmBtn.dataset.dm)
        .then((ch) => { state.channelId = ch.id; go("channels"); toast("已进入私聊"); })
        .catch((err) => toast(err.message || "打开私聊失败"));
      return;
    }
    const friendChannel = e.target.closest("[data-friend-channel]");
    if (friendChannel) {
      openChannelPicker(friendChannel.dataset.friendChannel);
      return;
    }
    const friendRemove = e.target.closest("[data-friend-remove]");
    if (friendRemove) {
      const mate = S.db.mates.find((x) => x.id === friendRemove.dataset.friendRemove);
      confirmDialog({
        title: "移除好友",
        desc: `确定把 ${mate?.nick || "TA"} 从好友列表里移除吗？`,
        confirmText: "移除",
        onConfirm: () => {
          S.removeFriend(friendRemove.dataset.friendRemove);
          renderFriends();
          toast("已移除好友");
        },
      });
      return;
    }
    const shareChBtn = e.target.closest("[data-share-channel]");
    if (shareChBtn) {
      openShareChannel(shareChBtn.dataset.shareChannel, shareChBtn.dataset.shareTo);
      return;
    }

    // 引用消息
    const quoteEl = e.target.closest("[data-quote]");
    if (quoteEl) {
      const ch = S.channel(state.channelId);
      const msg = ch.messages.find((m) => m.id === quoteEl.dataset.quote);
      if (msg) setQuote(msg);
      return;
    }

    // 转发消息到其他频道
    const forwardEl = e.target.closest("[data-forward]");
    if (forwardEl) {
      const ch = S.channel(state.channelId);
      const msg = ch.messages.find((m) => m.id === forwardEl.dataset.forward);
      if (msg) openForwardPicker(msg);
      return;
    }
    const forwardFriend = e.target.closest("[data-forward-friend]");
    if (forwardFriend) {
      const fromCh = S.channel(forwardFriend.dataset.forwardFrom);
      const msg = fromCh.messages.find((m) => m.id === forwardFriend.dataset.forwardMsg);
      if (!msg) return;
      S.dmOpen(forwardFriend.dataset.forwardFriend)
        .then((ch) => {
          S.forwardMessage(ch.id, { author: msg.author, text: msg.text, image: msg.image, channel: fromCh.name });
          closeModal();
          state.channelId = ch.id;
          go("channels");
          toast("已转发到你们的私聊");
        })
        .catch((err) => toast(err.message || "转发失败"));
      return;
    }
    const forwardTo = e.target.closest("[data-forward-to]");
    if (forwardTo) {
      const fromCh = S.channel(forwardTo.dataset.forwardFrom);
      const msg = fromCh.messages.find((m) => m.id === forwardTo.dataset.forwardMsg);
      if (!msg) return;
      const target = S.channel(forwardTo.dataset.forwardTo);
      const res = S.forwardMessage(target.id, {
        author: msg.author,
        text: msg.text,
        image: msg.image,
        channel: fromCh.name,
      });
      closeModal();
      if (!res.ok) return toast("转发失败，本地存储空间可能不足");
      state.unread.set(target.id, (state.unread.get(target.id) || 0) + 1);
      renderChatBadge();
      toast(`已转发到 #${target.name}`);
      return;
    }

    // 频道切换 / 新建频道
    const newChannel = e.target.closest("[data-new-channel]");
    if (newChannel) {
      openChannelCreate();
      return;
    }
    const channel = e.target.closest("[data-channel]");
    if (channel) {
      selectChannel(channel.dataset.channel);
      return;
    }

    // 撤回消息
    const recall = e.target.closest("[data-recall]");
    if (recall) {
      const res = S.recallMessage(state.channelId, recall.dataset.recall);
      if (!res.ok) return toast(res.reason);
      renderMessages();
      toast("消息已撤回");
      return;
    }

    // 查看大图
    const img = e.target.closest("[data-img]");
    if (img) {
      openModal(`
        <div class="modal-head">
          <div><h3>图片消息</h3><p>点击背景或关闭按钮返回</p></div>
          <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
        </div>
        <div class="modal-body">
          <div class="img-viewer"><img src="${esc(img.dataset.img)}" alt="图片消息"></div>
        </div>
        <div class="modal-foot"><button class="btn btn-ghost" type="button" data-close>关闭</button></div>`);
      return;
    }

    // 通知项
    const notif = e.target.closest("[data-notif]");
    if (notif) {
      const item = S.db.notifications.find((n) => n.id === notif.dataset.notif);
      if (item) {
        S.readAll();
        renderNotifications();
      }
    }
  });

  // 筛选按钮
  function renderSkillFilter() {
    const wrap = $("#skillFilter");
    if (!wrap) return;
    const skills = S.skillPool();
    wrap.innerHTML =
      `<button class="chip ${state.skill === "all" ? "is-on" : ""}" type="button" data-skill="all">全部技能</button>` +
      skills
        .map((s) => {
          const note = S.skillNote(s);
          return `<button class="chip ${state.skill === s ? "is-on" : ""}" type="button" data-skill="${esc(s)}" ${
            note ? `title="${esc(note)}"` : ""
          }>${esc(s)}</button>`;
        })
        .join("") +
      `<button class="chip chip-add" type="button" id="addSkillFilter">＋ 自定义</button>`;
  }

  function openSkillDialog() {
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">技</span>
        <div><h3>自定义技能</h3><p>写下技能名称，再补一句你具体会到什么程度</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="skillNameInput">技能名称 <span>2–10 个字</span></label>
          <input class="input" id="skillNameInput" maxlength="10" placeholder="例：微信小程序" autocomplete="off" />
        </div>
        <div class="field">
          <label class="field-label" for="skillNoteInput">说明 <span>可留空</span></label>
          <textarea class="textarea" id="skillNoteInput" maxlength="40" placeholder="例：做过两个上线的小程序，能独立完成页面和接口联调"></textarea>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>取消</button>
        <button class="btn btn-primary" type="button" id="saveSkillPool">添加技能</button>
      </div>`);

    $("#skillNameInput")?.focus();
    $("#saveSkillPool")?.addEventListener("click", () => {
      const name = $("#skillNameInput").value.trim().slice(0, 10);
      if (name.length < 2) return toast("技能名称至少 2 个字");
      S.addSkillToPool(name, $("#skillNoteInput").value.trim());
      state.skill = name;
      closeModal();
      renderSkillFilter();
      renderMatches();
      toast(`已添加技能「${name}」并筛选`);
    });
  }

  $("#skillFilter")?.addEventListener("click", (e) => {
    if (e.target.closest("#addSkillFilter")) {
      openSkillDialog();
      return;
    }
    const btn = e.target.closest("[data-skill]");
    if (!btn) return;
    state.skill = btn.dataset.skill;
    renderSkillFilter();
    renderMatches();
  });
  $("#timeFilter")?.addEventListener("change", (e) => {
    state.time = e.target.value;
    renderMatches();
  });
  $("#sortFilter")?.addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderMatches();
  });
  $("#refreshMates")?.addEventListener("click", () => {
    renderMatches();
    toast("已为你重新排序");
  });

  $("#globalSearch")?.addEventListener("input", (e) => {
    state.query = e.target.value;
    if (state.view !== "matches") go("matches", { scroll: false });
    renderMatches();
  });

  // 移动端侧栏
  $("#menuBtn")?.addEventListener("click", () => $("#appShell").classList.toggle("side-open"));
  $("#sideOverlay")?.addEventListener("click", () => $("#appShell").classList.remove("side-open"));

  /* ---------------- 退出登录 ---------------- */
  function performLogout() {
    try {
      S.logout();
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } catch (err) {
      console.warn("退出登录失败", err);
    }
    const target = "login.html?logout=1";
    try {
      location.replace(target);
    } catch {
      location.href = target;
    }
  }

  function openLogoutConfirm() {
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">👋</span>
        <div><h3>退出登录</h3><p>退出后需要重新登录才能继续组队</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <p style="font-size:13px;color:var(--ink-2);line-height:1.85">
          你的名片、队伍和聊天记录都存在服务器上，退出后重新登录仍然还在。
        </p>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>取消</button>
        <button class="btn btn-primary" type="button" id="confirmLogout">确认退出</button>
      </div>`);

    $("#confirmLogout")?.addEventListener("click", () => performLogout());
  }

  $("#logoutBtn")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openLogoutConfirm();
  });
  $("#deleteAccountBtn")?.addEventListener("click", () => {
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px">⚠️</span>
        <div><h3>注销账号</h3><p>永久删除账号、名片、好友关系，消息会显示为「已注销用户」</p></div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="deletePassword">输入密码确认</label>
          <input class="input" id="deletePassword" type="password" placeholder="当前登录密码" autocomplete="current-password" />
        </div>
        <p class="composer-hint" style="padding-left:0">注销后不可恢复，你创建的队伍会被移交给其他成员或解散。</p>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>取消</button>
        <button class="btn btn-primary" type="button" id="confirmDeleteAccount">确认注销</button>
      </div>`);
    $("#confirmDeleteAccount")?.addEventListener("click", async () => {
      const pwd = $("#deletePassword").value;
      if (pwd.length < 6) return toast("请输入当前密码");
      try {
        await S.rpc("account.delete", { password: pwd });
        S.logout();
        location.replace("login.html?logout=1");
      } catch (err) {
        toast(err.message || "注销失败");
      }
    });
  });

  $("#profileLogout")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openLogoutConfirm();
  });

  /* ---------------- 动作 ---------------- */
  function doInvite(mateId) {
    closeModal();
    const team = S.primaryTeam();
    if (!team) {
      toast("先发起一支队伍，才能邀请队友");
      go("create");
      return;
    }
    const res = S.inviteMate(team.id, mateId);
    if (!res.ok) return toast(res.reason);
    const mate = S.db.mates.find((m) => m.id === mateId);
    S.addNotification(`你邀请 <b>${esc(mate.nick)}</b> 加入「${esc(team.name)}」，等待对方确认`, "invite");
    toast(`已邀请 ${mate.nick}，等对方确认`);
    renderNotifications();
    if (state.view === "matches") renderMatches();
    if (state.view === "home") renderHome();
    if (state.view === "teams") renderTeams();
    if (state.view === "friends") renderFriends();
    syncFriendBadge();
  }

  function doAccept(inviteId) {
    const res = S.updateInvite(inviteId, "accepted");
    if (!res) return;
    if (res.team && res.mate && res.team.members.some((m) => m.mateId === res.mate.id)) {
      toast(`${res.mate.nick} 加入了队伍`);
      S.addNotification(`<b>${esc(res.mate.nick)}</b> 加入了「${esc(res.team.name)}」`, "invite");
    } else {
      toast("队伍已满，无法再加入");
    }
    renderTeams();
    renderNotifications();
    renderHome();
  }

  function doDecline(inviteId) {
    S.updateInvite(inviteId, "declined");
    toast("已婉拒这条申请");
    renderTeams();
  }

  function doLeave(teamId) {
    confirmDialog({
      title: "离开队伍",
      desc: "离开后队伍名额会释放，招募也会关闭，确定要离开吗？",
      confirmText: "确认离开",
      onConfirm: () => {
        S.leaveTeam(teamId);
        toast("已离开队伍");
        renderTeams();
        renderHome();
      },
    });
  }

  /* ---------------- 详情弹层 ---------------- */
  function showMate(mateId) {
    const m = S.db.mates.find((x) => x.id === mateId);
    if (!m) return;
    const scored = S.matchScore(S.getProfile(), m);
    const invited = S.hasInvited(m.id);
    openModal(`
      <div class="modal-head">
        ${avatar(m.nick, m.tone, 'style="--size:52px"')}
        <div>
          <h3>${esc(m.nick)}</h3>
          <p>${esc(m.headline)}</p>
        </div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div style="display:flex;gap:14px;align-items:center;padding:14px;border-radius:14px;background:var(--tiffany-50);border:1px solid var(--tiffany-100)">
          <div class="match-ring" style="--p:${scored.score};--size:54px"><b>${scored.score}</b></div>
          <div style="font-size:12.5px;color:var(--ink-2);line-height:1.7">
            匹配度 ${scored.score}%<br>
            <span style="color:var(--muted)">共同技能 ${scored.sharedSkills.length} 项 · 共同时段 ${scored.sharedTimes.length} 个</span>
          </div>
        </div>
        <div class="detail-block"><h4>技能</h4><div class="biz-tags">${tagList(m.skills)}</div></div>
        <div class="detail-block"><h4>每周有空</h4><div class="biz-tags">${m.times.map((t) => `<span class="tag tag-sky">${esc(t)}</span>`).join("")}</div></div>
        <div class="detail-block"><h4>目标</h4><p>${esc(m.goal)}</p></div>
        ${m.competition ? `<div class="detail-block"><h4>在找的比赛 / 活动</h4><p>${esc(m.competition)}</p></div>` : ""}
        <div class="detail-block"><h4>补充</h4><p>${esc(m.note || "还没有写补充说明")}</p></div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>再看看</button>
        ${
          S.isFriend(m.id)
            ? '<button class="btn btn-ghost" type="button" disabled>已是好友</button>'
            : `<button class="btn btn-ghost" type="button" data-add-friend="${esc(m.id)}">加好友</button>`
        }
        <button class="btn btn-primary" type="button" data-invite="${esc(m.id)}" ${invited ? "disabled" : ""}>
          ${invited ? "已发出邀请" : "邀请加入队伍"}
        </button>
      </div>`);
  }

  function showComp(compId) {
    const c = S.competition(compId);
    if (!c) return;
    openModal(`
      <div class="modal-head">
        <span class="ch-hash" style="width:46px;height:46px;border-radius:14px"><svg width="20" height="20"><use href="#i-trophy"/></svg></span>
        <div>
          <h3>${esc(c.title)}</h3>
          <p>${esc(c.org)}</p>
        </div>
        <button class="icon-btn" type="button" data-close aria-label="关闭"><svg><use href="#i-x"/></svg></button>
      </div>
      <div class="modal-body">
        <div class="biz-tags">
          <span class="tag">${esc(c.type)}</span>
          <span class="tag tag-sky">${esc(c.level)}</span>
          <span class="tag tag-ok">信息待官网核对</span>
        </div>
        <div class="detail-block"><h4>赛事说明</h4><p>${esc(c.desc)}</p></div>
        <div class="detail-block"><h4>关键信息</h4><p>正在组队：${c.teams} 支<br>截止时间与奖项请以比赛官网为准。</p></div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-close>关闭</button>
        <button class="btn btn-primary" type="button" data-comp-team="${esc(c.id)}">发起组队</button>
      </div>`);
  }

  /* ---------------- 启动 ---------------- */
  async function init() {
    try {
      await S.boot();
    } catch (err) {
      if (err?.status === 401) return;
      document.body.innerHTML = `<div style="min-height:100vh;display:grid;place-items:center;padding:24px;font-family:system-ui;background:#f6fbfc;color:#0c2a31;text-align:center">
        <div><h2 style="font-size:20px;margin-bottom:10px">连不上服务器</h2>
        <p style="color:#6b8a92;font-size:14px;line-height:1.8">确认 <code>node server.mjs</code> 正在运行，然后刷新页面。</p>
        <p style="margin-top:18px"><button onclick="location.reload()" style="height:42px;padding:0 22px;border:0;border-radius:999px;background:#0abab5;color:#fff;font-weight:700;cursor:pointer">重新加载</button></p></div>
      </div>`;
      return;
    }

    const profile = S.getProfile();
    $("#sideNick").textContent = profile.nick;
    $("#topNick").textContent = profile.nick;
    syncTeamBadge();
    setAvatarNode($("#sideAvatar"), profile.nick, profile.tone, profile.avatar);
    setAvatarNode($("#topAvatar"), profile.nick, profile.tone, profile.avatar);

    renderNotifications();
    renderChatBadge();
    renderSkillFilter();
    syncFriendBadge();

    const hash = location.hash.slice(1);
    go(VIEWS[hash] ? hash : "home", { scroll: false });
  }

  window.addEventListener("hashchange", () => {
    const view = location.hash.slice(1);
    if (VIEWS[view] && view !== state.view) go(view);
  });

  /* 多人共用：定时从服务器同步，别人的新消息/新队友会自动出现 */
  let pollBusy = false;
  setInterval(async () => {
    if (pollBusy || document.visibilityState !== "visible") return;
    if (document.querySelector(".modal-backdrop:not([hidden])")) return;
    pollBusy = true;
    try {
      const prevKey = channelKey();
      await S.refresh();
      renderNotifications();
      renderChatBadge();
      syncTeamBadge();
      syncFriendBadge();
      if (state.view === "channels") {
        if (channelKey() !== prevKey) renderChannels();
      } else if (state.view === "home") {
        renderHome();
      } else if (state.view === "matches") {
        renderMatches();
      } else if (state.view === "competitions") {
        renderComps();
      } else if (state.view === "teams") {
        renderTeams();
      } else if (state.view === "friends") {
        renderFriends();
      }
    } catch {
      /* 网络抖动时下次再试 */
    } finally {
      pollBusy = false;
    }
  }, 5000);

  function channelKey() {
    const ch = S.channel(state.channelId);
    return ch ? ch.messages.length + ":" + (ch.messages[ch.messages.length - 1]?.id || "") : "";
  }

  init();
})();














/* ============================================================
   组队吧 · 数据层（连接服务器，全部数据共享）
   ============================================================ */
(() => {
  "use strict";

  const TOKEN_KEY = "zudui.token";
  const SESSION_KEY = "zudui.session";

  const state = {
    user: null,
    profile: null,
    mates: [],
    teams: [],
    invites: [],
    friends: [],
    channels: [],
    competitions: [],
    notifications: [],
    skillPool: [],
    customRoles: [],
    skillNotes: {},
  };

  const token = () => localStorage.getItem(TOKEN_KEY) || "";

  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  async function rpc(op, data = {}) {
    const headers = { "content-type": "application/json" };
    const t = token();
    if (t) headers.authorization = `Bearer ${t}`;
    let res;
    try {
      res = await fetch("/api/rpc", {
        method: "POST",
        headers,
        body: JSON.stringify({ op, data }),
      });
    } catch {
      throw new ApiError(0, "连不上服务器，确认 node server.mjs 正在运行");
    }
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* 非 JSON */
    }
    if (res.status === 401 && op !== "login" && op !== "register") {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(SESSION_KEY);
      location.replace("login.html");
      throw new ApiError(401, "登录已失效");
    }
    if (!res.ok) throw new ApiError(res.status, body?.error || `请求失败（${res.status}）`);
    return body;
  }

  function apply(data) {
    if (!data) return;
    state.user = data.user || state.user;
    loadRoles();
    state.profile = data.profile || state.profile;
    state.mates = data.mates || [];
    state.teams = data.teams || [];
    state.invites = data.invites || [];
    state.friends = data.friends || [];
    state.channels = data.channels || [];
    state.competitions = data.competitions || [];
    state.notifications = data.notifications || [];
    state.skillPool = data.skillPool || [];
    state.customRoles = data.customRoles || [];
    state.skillNotes = data.skillNotes || {};
    if (state.user) {
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ nick: state.user.nick, phone: state.user.phone, tone: state.user.tone })
      );
    }
  }

  let refreshTimer = null;
  function scheduleRefresh(delay = 600) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refresh().catch(() => {});
    }, delay);
  }

  async function boot() {
    if (!token()) {
      location.replace("login.html");
      throw new ApiError(401, "未登录");
    }
    try {
      localStorage.removeItem("zudui.db.v1");
    } catch {
      /* 忽略 */
    }
    apply(await rpc("state"));
    return state;
  }

  async function refresh() {
    if (!token()) return false;
    apply(await rpc("state"));
    return true;
  }

  let localRoles = [];
  function rolesKey() {
    return `zudui.roles.${state.user?.phone || "guest"}`;
  }
  function loadRoles() {
    try {
      localRoles = JSON.parse(localStorage.getItem(rolesKey()) || "[]");
      if (!Array.isArray(localRoles)) localRoles = [];
    } catch {
      localRoles = [];
    }
  }
  function saveRoles() {
    try {
      localStorage.setItem(rolesKey(), JSON.stringify(localRoles));
    } catch {
      /* 忽略 */
    }
  }

  function uid(prefix) {
    return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function initials(nick) {
    const s = String(nick || "").trim();
    if (!s) return "?";
    const compact = s.replace(/\s+/g, "");
    return /^[A-Za-z]/.test(compact) ? compact.slice(0, 1).toUpperCase() : compact.slice(0, 1);
  }

  const TIME_BUCKETS = {
    周末: ["周末"],
    工作日晚: ["周一晚", "周二晚", "周三晚", "周四晚", "周五晚"],
    深夜: ["深夜", "周一晚", "周二晚"],
  };

  function matchScore(profile, mate) {
    const mine = profile?.skills || [];
    const mineTimes = profile?.times || [];
    const sharedSkills = (mate.skills || []).filter((s) => mine.includes(s));
    const sharedTimes = (mate.times || []).filter((t) => mineTimes.includes(t));
    const skillRate = sharedSkills.length / Math.max(1, Math.min(mine.length || 1, mate.skills.length || 1));
    const timeRate = sharedTimes.length / Math.max(1, Math.min(mineTimes.length || 1, mate.times.length || 1));
    const goalRate = mate.goal && mate.goal === profile?.goal ? 1 : 0;
    const raw = Math.min(1, skillRate) * 0.55 + Math.min(1, timeRate) * 0.3 + goalRate * 0.15;
    return { score: Math.round(46 + raw * 53), sharedSkills, sharedTimes };
  }

  function relTime(iso) {
    const diff = Date.now() - new Date(iso).getTime();
    const min = Math.round(diff / 60000);
    if (min < 1) return "刚刚";
    if (min < 60) return `${min} 分钟前`;
    const h = Math.round(min / 60);
    if (h < 24) return `${h} 小时前`;
    const d = Math.round(h / 24);
    if (d < 30) return `${d} 天前`;
    return new Date(iso).toLocaleDateString("zh-CN");
  }

  function clockTime(iso) {
    return new Date(iso).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  }

  function dayLabel(iso) {
    const d = new Date(iso);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return "今天";
    const yesterday = new Date(today.getTime() - 86400000);
    if (d.toDateString() === yesterday.toDateString()) return "昨天";
    return d.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
  }

  const Store = {
    boot,
    refresh,
    rpc,
    get db() {
      return state;
    },
    get state() {
      return state;
    },
    save() {},
    reset() {},
    uid,
    initials,
    matchScore,
    relTime,
    clockTime,
    dayLabel,
    TIME_BUCKETS,
    ApiError,

    getProfile() {
      return state.profile || {};
    },

    meAvatar() {
      return state.profile?.avatar || "";
    },

    skillPool() {
      return state.skillPool;
    },

    skillNote(name) {
      return state.skillNotes?.[name] || "";
    },

    addSkillToPool(name, note) {
      const value = String(name || "").trim().slice(0, 10);
      if (!value) return false;
      if (!state.skillPool.includes(value)) state.skillPool.push(value);
      if (note) state.skillNotes[value] = String(note).trim().slice(0, 40);
      rpc("skill.add", { name: value, note: note ? String(note).trim().slice(0, 40) : "" }).catch(() => {});
      return true;
    },

    customRoles() {
      return state.customRoles;
    },

    roleDesc(name) {
      return state.customRoles.find((r) => r.name === name)?.desc || "";
    },

    addCustomRole(name, desc) {
      const value = String(name || "").trim().slice(0, 10);
      if (!value) return false;
      state.customRoles = state.customRoles || [];
      const exists = state.customRoles.find((r) => r.name === value);
      if (exists) exists.desc = String(desc || "").trim().slice(0, 40);
      else state.customRoles.push({ name: value, desc: String(desc || "").trim().slice(0, 40) });
      rpc("role.add", { name: value, desc: desc ? String(desc).trim().slice(0, 40) : "" }).catch(() => {});
      return true;
    },

    updateProfile(patch) {
      state.profile = { ...state.profile, ...patch };
      if (state.user) {
        if (patch.nick) state.user.nick = patch.nick;
        if (patch.tone) state.user.tone = patch.tone;
      }
      clearTimeout(this._profileTimer);
      this._profileTimer = setTimeout(() => {
        rpc("profile.update", state.profile).catch(() => toastFail());
      }, 400);
      return state.profile;
    },

    matesWithScore() {
      return state.mates
        .map((m) => ({ ...m, ...matchScore(state.profile, m) }))
        .sort((a, b) => b.score - a.score);
    },

    myTeams() {
      return state.teams;
    },

    primaryTeam() {
      return state.teams[0] || null;
    },

    createTeam(input) {
      const team = {
        id: uid("t"),
        name: input.name,
        compId: input.compId,
        compName: input.compName || "",
        goal: input.goal,
        need: input.need,
        size: input.size,
        time: input.time,
        desc: input.desc,
        createdAt: new Date().toISOString(),
        members: [{ phone: state.user?.phone, mateId: state.user?.phone, nick: state.profile.nick, tone: state.profile.tone, role: "队长", me: true }],
      };
      state.teams.unshift(team);
      rpc("team.create", {
        name: input.name,
        compId: input.compId,
        compName: input.compName || "",
        goal: input.goal,
        need: input.need,
        size: input.size,
        time: input.time,
        desc: input.desc,
      })
        .then((res) => {
          if (res?.team) {
            const idx = state.teams.findIndex((t) => t.id === team.id);
            if (idx >= 0) state.teams[idx] = res.team;
          }
          scheduleRefresh(300);
        })
        .catch(() => toastFail());
      return team;
    },

    leaveTeam(teamId) {
      state.teams = state.teams.filter((t) => t.id !== teamId);
      rpc("team.leave", { teamId }).then(() => scheduleRefresh(300)).catch(() => toastFail());
    },

    invitesFor(teamId) {
      return state.invites.filter((i) => i.teamId === teamId);
    },

    inviteMate(teamId, mateId) {
      const team = state.teams.find((t) => t.id === teamId);
      if (!team) return { ok: false, reason: "还没有队伍，先发起一支" };
      if (team.members.some((m) => m.mateId === mateId)) return { ok: false, reason: "对方已经在队伍里了" };
      if (team.members.length >= team.size) return { ok: false, reason: "队伍已满员" };
      if (state.invites.some((i) => i.teamId === teamId && i.mateId === mateId && i.status === "pending")) {
        return { ok: false, reason: "已经邀请过了，等对方回复" };
      }
      const invite = { id: uid("iv"), teamId, mateId, status: "pending", at: new Date().toISOString() };
      state.invites.unshift(invite);
      rpc("invite.create", { teamId, to: mateId })
        .then(() => scheduleRefresh(400))
        .catch((err) => {
          invite.status = "declined";
          toastFail(err);
        });
      return { ok: true, invite };
    },

    hasInvited(mateId) {
      return state.invites.some((i) => i.mateId === mateId && i.status === "pending");
    },

    updateInvite(id, status) {
      const invite = state.invites.find((i) => i.id === id);
      if (!invite) return null;
      invite.status = status;
      const team = state.teams.find((t) => t.id === invite.teamId);
      const mate = state.mates.find((m) => m.id === invite.mateId);
      if (status === "accepted" && team && mate && !team.members.some((m) => m.mateId === mate.id)) {
        team.members.push({ phone: mate.id, mateId: mate.id, nick: mate.nick, tone: mate.tone, role: mate.skills?.[0] || "队友" });
      }
      rpc(status === "accepted" ? "invite.accept" : "invite.decline", { id })
        .then(() => scheduleRefresh(300))
        .catch(() => toastFail());
      return { invite, team, mate };
    },

    friends() {
      return state.friends;
    },

    isFriend(mateId) {
      return state.friends.some((f) => f.mateId === mateId);
    },

    addFriend(mateId) {
      if (this.isFriend(mateId)) return false;
      const mate = state.mates.find((m) => m.id === mateId);
      if (!mate) return false;
      state.friends.push({ id: uid("fr"), mateId, since: new Date().toISOString(), mate });
      rpc("friend.add", { phone: mateId }).then(() => scheduleRefresh(300)).catch(() => toastFail());
      return true;
    },

    removeFriend(mateId) {
      state.friends = state.friends.filter((f) => f.mateId !== mateId);
      rpc("friend.remove", { phone: mateId }).then(() => scheduleRefresh(300)).catch(() => toastFail());
      return true;
    },

    addNotification() {},

    unreadCount() {
      return state.notifications.filter((n) => n.unread).length;
    },

    readAll() {
      state.notifications.forEach((n) => (n.unread = false));
      rpc("notify.read", {}).catch(() => {});
    },

    channels() {
      return state.channels;
    },

    channel(id) {
      return state.channels.find((c) => c.id === id) || state.channels[0];
    },

    pushMessage(channelId, text, image, quote) {
      const ch = this.channel(channelId);
      if (!ch) return { ok: false };
      const msg = {
        id: uid("g"),
        phone: state.user?.phone,
        author: state.profile.nick,
        tone: state.profile.tone,
        at: new Date().toISOString(),
        text: text || "",
        image: image || "",
        quote: quote ? { author: quote.author, text: quote.text } : null,
        me: true,
      };
      ch.messages.push(msg);
      rpc("message.send", { channelId, text: text || "", image: image || "", quote: quote || null })
        .then((res) => {
          if (res?.message) Object.assign(msg, res.message, { me: true });
          scheduleRefresh(500);
        })
        .catch(() => toastFail());
      return { ok: true, msg };
    },

    forwardMessage(channelId, payload) {
      const ch = this.channel(channelId);
      if (!ch) return { ok: false };
      const msg = {
        id: uid("g"),
        phone: state.user?.phone,
        author: state.profile.nick,
        tone: state.profile.tone,
        at: new Date().toISOString(),
        text: payload.text || "",
        image: payload.image || "",
        forward: { author: payload.author, channel: payload.channel },
        me: true,
      };
      ch.messages.push(msg);
      rpc("message.forward", {
        channelId,
        text: payload.text || "",
        image: payload.image || "",
        author: payload.author,
        channel: payload.channel,
      })
        .then((res) => {
          if (res?.message) Object.assign(msg, res.message, { me: true });
          scheduleRefresh(500);
        })
        .catch(() => toastFail());
      return { ok: true, msg };
    },

    recallMessage(channelId, messageId) {
      const ch = this.channel(channelId);
      const msg = ch?.messages.find((m) => m.id === messageId);
      if (!msg) return { ok: false, reason: "消息不存在" };
      if (!msg.me) return { ok: false, reason: "只能撤回自己发的消息" };
      if (Date.now() - new Date(msg.at).getTime() > 30000) return { ok: false, reason: "超过 30 秒，不能再撤回" };
      msg.recalled = true;
      msg.text = "";
      msg.image = "";
      rpc("message.recall", { id: messageId }).catch(() => toastFail());
      return { ok: true };
    },

    canRecall(msg) {
      if (!msg || !msg.me || msg.recalled) return false;
      return Date.now() - new Date(msg.at).getTime() <= 30000;
    },

    createChannel(input) {
      const ch = {
        id: uid("ch"),
        name: input.name,
        desc: input.desc || "自己建的频道，随便聊点什么",
        icon: input.icon || "#",
        owner: state.user?.phone,
        mine: true,
        messages: [
          { id: uid("g"), system: true, author: "组队吧", tone: "paper", at: new Date().toISOString(), text: `频道「${input.name}」创建成功` },
        ],
      };
      state.channels.push(ch);
      rpc("channel.create", { name: input.name, desc: input.desc, icon: input.icon })
        .then((res) => {
          if (res?.channel) {
            const idx = state.channels.findIndex((c) => c.id === ch.id);
            if (idx >= 0) state.channels[idx] = { ...res.channel, mine: true };
          }
          scheduleRefresh(300);
        })
        .catch(() => toastFail());
      return ch;
    },

    deleteChannel(channelId) {
      state.channels = state.channels.filter((c) => c.id !== channelId);
      rpc("channel.delete", { channelId }).then(() => scheduleRefresh(300)).catch(() => toastFail());
    },

    clearCustomRoles() {
      state.customRoles = [];
      rpc("role.clear", {}).catch(() => {});
    },

    async dmOpen(phone) {
      const res = await rpc("dm.open", { phone });
      const ch = res.channel;
      const idx = state.channels.findIndex((c) => c.id === ch.id);
      if (idx >= 0) state.channels[idx] = { ...ch, messages: ch.messages.map((m) => ({ ...m, me: m.phone === state.user?.phone })) };
      else state.channels.push({ ...ch, messages: ch.messages.map((m) => ({ ...m, me: m.phone === state.user?.phone })) });
      return state.channels.find((c) => c.id === ch.id);
    },

    isChannelOwner(ch) {
      return !!ch && !!state.user && ch.owner === state.user.phone;
    },

    competitions() {
      return state.competitions;
    },

    competition(id) {
      return state.competitions.find((c) => c.id === id);
    },

    logout() {
      rpc("logout", {}).catch(() => {});
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(SESSION_KEY);
    },
  };

  function toastFail(err) {
    const message = err?.message || "操作没成功，检查一下服务器";
    if (window.__zuduiToast) window.__zuduiToast(message);
    else console.warn(message);
  }

  window.ZuduiStore = Store;
})();




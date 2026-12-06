/**
 * 组队吧 · 后端服务（零依赖）
 * Node 内置 http / fs / crypto；数据保存在 data/app.json
 * 启动：node server.mjs   （默认 http://127.0.0.1:8788）
 *
 * 真正的多人共用：账号、名片、队伍、邀请、好友、频道消息全部存服务器。
 */
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, renameSync } from "node:fs";
import { extname, join, dirname, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";

const ROOT = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(ROOT, "data");
const DB_FILE = join(DATA_DIR, "app.json");
const PORT = Number(process.env.PORT || 8788);
const MAX_BODY = 3 * 1024 * 1024;

/* ------------------------------------------------------------------ */
/* 数据                                                                */
/* ------------------------------------------------------------------ */

const now = () => new Date().toISOString();
const uid = (prefix) => `${prefix}_${randomBytes(6).toString("hex")}`;

function seedDb() {
  return {
    users: {},
    sessions: {},
    teams: [],
    invites: [],
    friends: [],
    notifications: {},
    channels: [
      { id: "ch1", name: "综合大厅", desc: "所有人都在这里，先打个招呼吧", icon: "#", owner: "", messages: [] },
      { id: "ch2", name: "找队友", desc: "发一条招募，说清缺什么", icon: "#", owner: "", messages: [] },
      { id: "ch3", name: "比赛交流", desc: "赛题拆解、往届作品、答辩经验", icon: "#", owner: "", messages: [] },
      { id: "ch4", name: "技术互助", desc: "写不下去的时候，来这里问一句", icon: "#", owner: "", messages: [] },
    ],
    competitions: [],
    _unusedCompetitions: [
      { id: "c1", title: "全国大学生数字创新挑战赛", org: "中国高等教育学会", type: "创新创业", level: "全国赛", deadline: 12, prize: "5 万元", desc: "用数据和产品解决真实场景问题，初赛提交方案书，决赛现场路演。", band: "" },
      { id: "c2", title: "中国大学生计算机设计大赛", org: "教育部计算机类教指委", type: "设计创意", level: "省赛", deadline: 5, prize: "省级奖项", desc: "软件应用与交互设计赛道，作品完成度比概念更重要。", band: "alt1" },
      { id: "c3", title: "蓝桥杯程序设计大赛", org: "工业和信息化部人才交流中心", type: "算法编程", level: "全国赛", deadline: 20, prize: "国赛直通", desc: "个人赛为主，也有团队赛道，适合算法底子好的同学。", band: "alt2" },
      { id: "c4", title: "校园数据可视化大赛", org: "校创新创业学院", type: "数据科学", level: "校赛", deadline: 2, prize: "3000 元 + 加分", desc: "用公开数据讲一个校园故事，评委最看重洞察不是图表数量。", band: "alt3" },
      { id: "c5", title: "互联网 + 创新创业大赛", org: "教育部", type: "创新创业", level: "省赛", deadline: 30, prize: "省级立项", desc: "从想法到商业闭环，需要有商业分析能力的队友。", band: "alt1" },
      { id: "c6", title: "城市黑客松 · 48 小时", org: "本地开发者社区", type: "算法编程", level: "城市赛", deadline: 8, prize: "1 万元", desc: "48 小时现场开发，选题当天公布，拼的是执行力和分工。", band: "" },
    ],
    config: {
      skillPool: ["数据分析", "前端开发", "产品设计", "视觉设计", "商业分析", "演讲表达", "后端开发", "算法", "用户研究"],
      customRoles: [],
      skillNotes: { 数据分析: "会 SQL / Excel，能做清洗和洞察", 商业分析: "拆解商业模式、写方案书" },
    },
  };
}

function loadDb() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (!existsSync(DB_FILE)) {
    const db = seedDb();
    writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
    return db;
  }
  try {
    const db = JSON.parse(readFileSync(DB_FILE, "utf8"));
    db.users ||= {};
    db.sessions ||= {};
    db.teams ||= [];
    db.invites ||= [];
    db.friends ||= [];
    db.notifications ||= {};
    db.channels ||= [];
    db.competitions ||= [];
    db.config ||= { skillPool: [], customRoles: [], skillNotes: {} };
    return db;
  } catch (err) {
    console.error("app.json 读取失败，改用新库：", err.message);
    return seedDb();
  }
}

const db = loadDb();

function saveDb() {
  try {
    writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
  } catch (err) {
    console.error("保存失败：", err.message);
  }
}

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(res, status, data) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

const fail = (res, status, message) => json(res, status, { error: message });

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "内容太大了");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "数据格式不正确");
  }
}

const str = (v, max) => String(v ?? "").trim().slice(0, max);
const arr = (v, max, itemMax) =>
  Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === "string").map((x) => x.trim().slice(0, itemMax)).filter(Boolean))].slice(0, max) : [];

function hashPassword(password, salt) {
  return scryptSync(password, salt, 64).toString("hex");
}

function verifyPassword(password, salt, hash) {
  const a = Buffer.from(hashPassword(password, salt), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function authUser(req) {
  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const phone = db.sessions[token];
  return phone ? db.users[phone] || null : null;
}

function newSession(user) {
  const token = randomBytes(24).toString("hex");
  db.sessions[token] = user.phone;
  return token;
}

function notify(phone, text, type = "system") {
  if (!phone || !db.users[phone]) return;
  db.notifications[phone] ||= [];
  db.notifications[phone].unshift({ id: uid("n"), type, text: str(text, 120), at: now(), unread: true });
  db.notifications[phone] = db.notifications[phone].slice(0, 50);
}

/* ------------------------------------------------------------------ */
/* 视图                                                                */
/* ------------------------------------------------------------------ */

function publicMate(u) {
  return {
    id: u.phone,
    nick: u.nick,
    tone: u.tone,
    headline: u.headline || "",
    skills: u.skills || [],
    times: u.times || [],
    goal: u.goal || "",
    competition: u.competition || "",
    online: true,
    joined: u.createdAt,
    note: u.bio || u.headline || "",
  };
}

function profileView(u) {
  return {
    phone: u.phone,
    nick: u.nick,
    tone: u.tone,
    avatar: u.avatar || "",
    headline: u.headline || "",
    bio: u.bio || "",
    skills: u.skills || [],
    times: u.times || [],
    goal: u.goal || "冲进决赛",
    competition: u.competition || "",
    link: u.link || "",
    visible: u.visible !== false,
  };
}

function teamView(t, mePhone) {
  return {
    id: t.id,
    name: t.name,
    compId: t.compId,
    compName: t.compName || "",
    goal: t.goal,
    need: t.need || [],
    size: t.size,
    time: t.time,
    desc: t.desc,
    createdAt: t.createdAt,
    owner: t.owner,
    members: t.members
      .map((m) => {
        const u = db.users[m.phone];
        if (!u) return null;
        return { phone: m.phone, mateId: m.phone, nick: u.nick, tone: u.tone, role: m.role || "队友", me: m.phone === mePhone };
      })
      .filter(Boolean),
  };
}

function stateFor(user) {
  const me = user.phone;
  const mates = Object.values(db.users)
    .filter((u) => u.phone !== me && u.visible !== false)
    .map(publicMate);

  const teams = db.teams.filter((t) => t.members.some((m) => m.phone === me)).map((t) => teamView(t, me));
  const myTeamIds = new Set(teams.map((t) => t.id));

  const invites = db.invites
    .filter((i) => i.to === me || myTeamIds.has(i.teamId))
    .map((i) => {
      const team = db.teams.find((t) => t.id === i.teamId);
      const from = db.users[i.from];
      return { id: i.id, teamId: i.teamId, mateId: i.to, fromId: i.from, status: i.status, at: i.at, teamName: team?.name || "", fromNick: from?.nick || "同学" };
    });

  const friends = db.friends
    .filter((f) => f.a === me || f.b === me)
    .map((f) => {
      const other = f.a === me ? f.b : f.a;
      const u = db.users[other];
      return u ? { id: f.id, mateId: other, since: f.since, mate: publicMate(u) } : null;
    })
    .filter(Boolean);

  const channels = db.channels.filter((ch) => ch.type !== "dm" || (ch.members || []).includes(me)).map((ch) => ({
    ...ch,
    messages: ch.messages.map((m) => ({ ...m, me: m.phone === me })),
  }));

  // 只返回已核对官网的赛事（verified: true），示例数据一律不展示
  user.customSkills ||= [];
  user.customRoles ||= [];
  const mySkillNames = user.customSkills.map((s) => s.name);
  const mySkillNotes = {};
  for (const s of user.customSkills) if (s.note) mySkillNotes[s.name] = s.note;
  const competitions = (db.competitions || []).filter((c) => c.verified === true).map((c) => ({
    ...c,
    teams: db.teams.filter((t) => t.compId === c.id).length,
  }));

  return {
    user: { phone: me, nick: user.nick, tone: user.tone },
    profile: profileView(user),
    mates,
    teams,
    invites,
    friends,
    channels,
    competitions,
    notifications: db.notifications[me] || [],
    skillPool: [...db.config.skillPool, ...mySkillNames],
    customRoles: user.customRoles,
    skillNotes: { ...db.config.skillNotes, ...mySkillNotes },
  };
}

/* ------------------------------------------------------------------ */
/* 业务                                                                */
/* ------------------------------------------------------------------ */

const PHONE_RE = /^1[3-9]\d{9}$/;

/* 恢复码：注册时生成，服务器只存哈希，用于忘记密码时验证身份 */
const RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const resetAttempts = new Map(); // phone -> { count, resetAt }

function genRecoveryCode() {
  let raw = "";
  const bytes = randomBytes(8);
  for (let i = 0; i < 8; i += 1) raw += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

const normalizeCode = (code) => String(code || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
const hashRecovery = (code) => scryptSync(normalizeCode(code), "zudui-recovery", 32).toString("hex");

function tooManyResetAttempts(phone) {
  const rec = resetAttempts.get(phone);
  if (!rec) return false;
  if (Date.now() > rec.resetAt) {
    resetAttempts.delete(phone);
    return false;
  }
  return rec.count >= 5;
}

function recordResetAttempt(phone) {
  const rec = resetAttempts.get(phone);
  if (!rec || Date.now() > rec.resetAt) {
    resetAttempts.set(phone, { count: 1, resetAt: Date.now() + 10 * 60 * 1000 });
  } else {
    rec.count += 1;
  }
}

function register(data) {
  const nick = str(data.nick, 12);
  const phone = str(data.phone, 11);
  const password = String(data.password || "");
  const hint = str(data.hint, 30);
  if (nick.length < 2) throw new HttpError(400, "昵称至少 2 个字");
  if (!PHONE_RE.test(phone)) throw new HttpError(400, "请输入正确的 11 位手机号");
  if (password.length < 6) throw new HttpError(400, "密码至少 6 位");
  if (password === phone) throw new HttpError(400, "密码不能和手机号一样");
  if (db.users[phone]) throw new HttpError(409, "这个手机号已经注册过了，直接登录即可");

  const salt = randomBytes(16).toString("hex");
  const tones = ["mint", "cyan", "ice", "deep"];
  const recoveryCode = genRecoveryCode();
  db.users[phone] = {
    phone,
    nick,
    tone: tones[nick.length % tones.length],
    salt,
    hash: hashPassword(password, salt),
    recoveryHash: hashRecovery(recoveryCode),
    hint,
    customSkills: [],
    customRoles: [],
    avatar: "",
    headline: "",
    bio: "",
    skills: [],
    times: [],
    goal: "冲进决赛",
    competition: "",
    link: "",
    visible: true,
    createdAt: now(),
  };
  const token = newSession(db.users[phone]);
  notify(phone, "欢迎来到组队吧：先去「我的名片」填上技能和空闲时间，匹配会更准", "welcome");
  saveDb();
  return { token, user: { phone, nick, tone: db.users[phone].tone }, recoveryCode };
}

function passwordHint(data) {
  const phone = str(data.phone, 11);
  if (!PHONE_RE.test(phone)) throw new HttpError(400, "请输入正确的 11 位手机号");
  const u = db.users[phone];
  if (!u) throw new HttpError(404, "这个手机号还没有注册");
  return { hint: u.hint || "" };
}

function deleteAccount(me, data) {
  if (!verifyPassword(String(data.password || ""), me.salt, me.hash)) throw new HttpError(400, "密码不正确，无法注销");
  const phone = me.phone;
  db.teams = db.teams.filter((t) => {
    t.members = t.members.filter((m) => m.phone !== phone);
    if (t.owner === phone) {
      if (t.members.length) t.owner = t.members[0].phone;
      else return false;
    }
    return t.members.length > 0;
  });
  db.invites = db.invites.filter((i) => i.from !== phone && i.to !== phone);
  db.friends = db.friends.filter((f) => f.a !== phone && f.b !== phone);
  delete db.notifications[phone];
  for (const ch of db.channels) {
    if (ch.owner === phone) ch.owner = "";
    for (const m of ch.messages) {
      if (m.phone === phone) { m.phone = ""; m.author = "已注销用户"; m.tone = "paper"; }
    }
  }
  for (const [t, p] of Object.entries(db.sessions)) if (p === phone) delete db.sessions[t];
  delete db.users[phone];
  saveDb();
  return { ok: true };
}

function resetPassword(data) {
  const phone = str(data.phone, 11);
  const code = str(data.code, 20);
  const password = String(data.password || "");
  if (!PHONE_RE.test(phone)) throw new HttpError(400, "请输入正确的 11 位手机号");
  if (password.length < 6) throw new HttpError(400, "新密码至少 6 位");
  if (password === phone) throw new HttpError(400, "密码不能和手机号一样");
  if (tooManyResetAttempts(phone)) throw new HttpError(429, "尝试次数太多，请 10 分钟后再试");

  const user = db.users[phone];
  if (!user || !user.recoveryHash) throw new HttpError(400, "恢复码不正确");
  if (hashRecovery(code) !== user.recoveryHash) {
    recordResetAttempt(phone);
    throw new HttpError(400, "手机号或恢复码不正确");
  }

  const salt = randomBytes(16).toString("hex");
  user.salt = salt;
  user.hash = hashPassword(password, salt);
  const newRecovery = genRecoveryCode();
  user.recoveryHash = hashRecovery(newRecovery);

  // 重置后作废所有旧登录
  for (const [t, p] of Object.entries(db.sessions)) {
    if (p === phone) delete db.sessions[t];
  }
  const token = newSession(user);
  resetAttempts.delete(phone);
  saveDb();
  return { token, user: { phone, nick: user.nick, tone: user.tone }, recoveryCode: newRecovery };
}

function changePassword(me, data) {
  const oldPassword = String(data.oldPassword || "");
  const newPassword = String(data.newPassword || "");
  if (!verifyPassword(oldPassword, me.salt, me.hash)) throw new HttpError(400, "当前密码不正确");
  if (newPassword.length < 6) throw new HttpError(400, "新密码至少 6 位");
  if (newPassword === me.phone) throw new HttpError(400, "密码不能和手机号一样");
  const salt = randomBytes(16).toString("hex");
  me.salt = salt;
  me.hash = hashPassword(newPassword, salt);
  saveDb();
  return { ok: true };
}

function login(data) {
  const phone = str(data.phone, 11);
  const password = String(data.password || "");
  const user = db.users[phone];
  if (!user || !verifyPassword(password, user.salt, user.hash)) {
    throw new HttpError(401, "手机号或密码不正确");
  }
  const token = newSession(user);
  saveDb();
  return { token, user: { phone, nick: user.nick, tone: user.tone } };
}

function updateProfile(me, data) {
  const nick = str(data.nick, 12);
  if (nick && nick.length < 2) throw new HttpError(400, "昵称至少 2 个字");
  if (nick) me.nick = nick;
  if (typeof data.headline === "string") me.headline = str(data.headline, 40);
  if (typeof data.bio === "string") me.bio = str(data.bio, 200);
  if (Array.isArray(data.skills)) me.skills = arr(data.skills, 8, 10);
  if (Array.isArray(data.times)) me.times = arr(data.times, 6, 6);
  if (typeof data.goal === "string") me.goal = str(data.goal, 40);
  if (typeof data.competition === "string") me.competition = str(data.competition, 40);
  if (typeof data.link === "string") me.link = str(data.link, 100);
  if (typeof data.tone === "string") me.tone = str(data.tone, 10);
  if (typeof data.visible === "boolean") me.visible = data.visible;
  if (typeof data.avatar === "string") {
    if (data.avatar.length > 500000) throw new HttpError(413, "头像太大了");
    me.avatar = data.avatar;
  }
  saveDb();
  return { profile: profileView(me) };
}

function createTeam(me, data) {
  const name = str(data.name, 16);
  if (name.length < 2) throw new HttpError(400, "队伍名至少 2 个字");
  const size = Math.min(99, Math.max(2, Number(data.size) || 4));
  const team = {
    id: uid("t"),
    owner: me.phone,
    name,
    compId: str(data.compId, 40) || "custom",
    compName: str(data.compName, 40),
    goal: str(data.goal, 40),
    need: arr(data.need, 8, 10),
    size,
    time: str(data.time, 20),
    desc: str(data.desc, 300),
    createdAt: now(),
    members: [{ phone: me.phone, role: "队长" }],
  };
  db.teams.push(team);
  saveDb();
  return { team: teamView(team, me.phone) };
}

function leaveTeam(me, data) {
  const team = db.teams.find((t) => t.id === data.teamId);
  if (!team) throw new HttpError(404, "队伍不存在");
  team.members = team.members.filter((m) => m.phone !== me.phone);
  db.invites.forEach((i) => {
    if (i.teamId === team.id && i.status === "pending") i.status = "declined";
  });
  if (!team.members.length || team.owner === me.phone) {
    db.teams = db.teams.filter((t) => t.id !== team.id);
  }
  saveDb();
  return { ok: true };
}

function createInvite(me, data) {
  const team = db.teams.find((t) => t.id === data.teamId);
  if (!team) throw new HttpError(404, "队伍不存在");
  if (!team.members.some((m) => m.phone === me.phone)) throw new HttpError(403, "你不在这个队伍里");
  if (team.members.length >= team.size) throw new HttpError(409, "队伍已满员");
  const target = str(data.to, 11);
  if (target === me.phone) throw new HttpError(400, "不能邀请自己");
  if (!db.users[target]) throw new HttpError(404, "找不到这位同学");
  if (team.members.some((m) => m.phone === target)) throw new HttpError(409, "对方已经在队伍里了");
  if (db.invites.some((i) => i.teamId === team.id && i.to === target && i.status === "pending")) {
    throw new HttpError(409, "已经邀请过对方了");
  }
  const invite = { id: uid("iv"), teamId: team.id, from: me.phone, to: target, status: "pending", at: now() };
  db.invites.push(invite);
  notify(target, `${me.nick} 邀请你加入队伍「${team.name}」`, "invite");
  saveDb();
  return { invite: { id: invite.id, teamId: team.id, mateId: target, fromId: me.phone, status: "pending", at: invite.at } };
}

function respondInvite(me, data, accept) {
  const invite = db.invites.find((i) => i.id === data.id);
  if (!invite) throw new HttpError(404, "邀请不存在");
  if (invite.to !== me.phone) throw new HttpError(403, "这不是发给你的邀请");
  if (invite.status !== "pending") throw new HttpError(409, "这条邀请已经处理过了");
  if (!accept) {
    invite.status = "declined";
    saveDb();
    return { ok: true };
  }
  const team = db.teams.find((t) => t.id === invite.teamId);
  if (!team) throw new HttpError(404, "队伍已经解散");
  if (team.members.length >= team.size) throw new HttpError(409, "队伍已满员");
  if (!team.members.some((m) => m.phone === me.phone)) {
    team.members.push({ phone: me.phone, role: "队友" });
  }
  invite.status = "accepted";
  db.invites.forEach((i) => {
    if (i !== invite && i.status === "pending" && (i.to === me.phone || i.from === me.phone)) i.status = "declined";
  });
  team.members.forEach((m) => {
    if (m.phone !== me.phone) notify(m.phone, `${me.nick} 加入了队伍「${team.name}」`, "team");
  });
  saveDb();
  return { team: teamView(team, me.phone) };
}

function addFriend(me, data) {
  const target = str(data.phone, 11);
  if (target === me.phone) throw new HttpError(400, "不能加自己");
  if (!db.users[target]) throw new HttpError(404, "找不到这位同学");
  if (db.friends.some((f) => (f.a === me.phone && f.b === target) || (f.a === target && f.b === me.phone))) {
    throw new HttpError(409, "已经是好友了");
  }
  const friend = { id: uid("fr"), a: me.phone, b: target, since: now() };
  db.friends.push(friend);
  notify(target, `${me.nick} 把你加为好友`, "friend");
  saveDb();
  return { friend: { id: friend.id, mateId: target, since: friend.since, mate: publicMate(db.users[target]) } };
}

function removeFriend(me, data) {
  const target = str(data.phone, 11);
  db.friends = db.friends.filter((f) => !((f.a === me.phone && f.b === target) || (f.a === target && f.b === me.phone)));
  saveDb();
  return { ok: true };
}

function openDm(me, data) {
  const other = str(data.phone, 11);
  const target = db.users[other];
  if (!target) throw new HttpError(404, "找不到这位同学");
  if (other === me.phone) throw new HttpError(400, "不能和自己私聊");
  let ch = db.channels.find((c) => c.type === "dm" && (c.members || []).includes(me.phone) && (c.members || []).includes(other));
  if (!ch) {
    ch = { id: uid("dm"), type: "dm", name: target.nick, desc: "私聊", icon: "💬", owner: "", members: [me.phone, other], messages: [] };
    db.channels.push(ch);
    saveDb();
  }
  return { channel: ch };
}

function createChannel(me, data) {
  const name = str(data.name, 12);
  if (name.length < 2) throw new HttpError(400, "频道名至少 2 个字");
  const ch = {
    id: uid("ch"),
    name,
    desc: str(data.desc, 40) || "自己建的频道，随便聊点什么",
    icon: str(data.icon, 4) || "#",
    owner: me.phone,
    messages: [
      { id: uid("g"), system: true, phone: "", author: "组队吧", tone: "paper", at: now(), text: `频道「${name}」创建成功` },
    ],
  };
  db.channels.push(ch);
  saveDb();
  return { channel: { ...ch, messages: ch.messages.map((m) => ({ ...m, me: false })) } };
}

const MAX_IMAGE = 1.6 * 1024 * 1024;

function sendMessage(me, data) {
  const ch = db.channels.find((c) => c.id === data.channelId);
  if (!ch) throw new HttpError(404, "频道不存在");
  const text = str(data.text, 500);
  const image = typeof data.image === "string" ? data.image : "";
  if (image.length > MAX_IMAGE) throw new HttpError(413, "图片太大了");
  if (!text && !image) throw new HttpError(400, "消息不能为空");
  const quote = data.quote && typeof data.quote === "object"
    ? { author: str(data.quote.author, 16), text: str(data.quote.text, 80) }
    : null;
  const msg = {
    id: uid("g"),
    phone: me.phone,
    author: me.nick,
    tone: me.tone,
    at: now(),
    text,
    image,
    quote,
    forward: null,
  };
  ch.messages.push(msg);
  if (ch.messages.length > 600) ch.messages = ch.messages.slice(-600);
  saveDb();
  return { message: { ...msg, me: true } };
}

function forwardToChannel(me, data) {
  const ch = db.channels.find((c) => c.id === data.channelId);
  if (!ch) throw new HttpError(404, "频道不存在");
  const msg = {
    id: uid("g"),
    phone: me.phone,
    author: me.nick,
    tone: me.tone,
    at: now(),
    text: str(data.text, 500),
    image: typeof data.image === "string" && data.image.length < MAX_IMAGE ? data.image : "",
    quote: null,
    forward: { author: str(data.author, 16), channel: str(data.channel, 20) },
  };
  ch.messages.push(msg);
  saveDb();
  return { message: { ...msg, me: true } };
}

function recallMessage(me, data) {
  for (const ch of db.channels) {
    const msg = ch.messages.find((m) => m.id === data.id);
    if (!msg) continue;
    if (msg.phone !== me.phone) throw new HttpError(403, "只能撤回自己的消息");
    if (Date.now() - new Date(msg.at).getTime() > 30000) throw new HttpError(409, "超过 30 秒，不能再撤回");
    msg.recalled = true;
    msg.text = "";
    msg.image = "";
    saveDb();
    return { ok: true };
  }
  throw new HttpError(404, "消息不存在");
}

function shareMessage(me, data) {
  const to = str(data.to, 11);
  if (!db.users[to]) throw new HttpError(404, "找不到这位好友");
  if (to === me.phone) throw new HttpError(400, "不能转发给自己");
  const text = str(data.text, 60);
  const channel = str(data.channel, 20);
  notify(to, `${me.nick} 转发了一条消息${channel ? `（来自 #${channel}）` : ""}：${text || "[图片]"}`, "share");
  saveDb();
  return { ok: true };
}

function findUser(me, data) {
  const phone = str(data.phone, 11);
  if (!PHONE_RE.test(phone)) throw new HttpError(400, "请输入正确的 11 位手机号");
  const u = db.users[phone];
  if (!u) throw new HttpError(404, "没有找到这个手机号对应的同学");
  if (u.phone === me.phone) throw new HttpError(400, "这是你自己的手机号");
  return { user: publicMate(u), isFriend: db.friends.some((f) => (f.a === me.phone && f.b === u.phone) || (f.a === u.phone && f.b === me.phone)) };
}

function deleteChannel(me, data) {
  const ch = db.channels.find((c) => c.id === data.channelId);
  if (!ch) throw new HttpError(404, "频道不存在");
  if (!ch.owner || ch.owner !== me.phone) throw new HttpError(403, "只能解散自己创建的频道");
  db.channels = db.channels.filter((c) => c.id !== ch.id);
  saveDb();
  return { ok: true };
}

function readAll(me) {
  (db.notifications[me.phone] || []).forEach((n) => (n.unread = false));
  saveDb();
  return { ok: true };
}

function addSkill(me, data) {
  const name = str(data.name, 10);
  if (name.length < 2) throw new HttpError(400, "技能名至少 2 个字");
  me.customSkills ||= [];
  if (db.config.skillPool.includes(name)) throw new HttpError(409, "这是平台内置技能");
  const exists = me.customSkills.find((s) => s.name === name);
  if (exists) {
    if (data.note) exists.note = str(data.note, 40);
  } else {
    if (me.customSkills.length >= 30) throw new HttpError(409, "自定义技能太多了");
    me.customSkills.push({ name, note: str(data.note, 40) });
  }
  saveDb();
  return { customSkills: me.customSkills };
}

function addRole(me, data) {
  const name = str(data.name, 10);
  if (name.length < 2) throw new HttpError(400, "角色名至少 2 个字");
  me.customRoles ||= [];
  const exists = me.customRoles.find((r) => r.name === name);
  if (exists) {
    if (data.desc) exists.desc = str(data.desc, 40);
  } else {
    if (me.customRoles.length >= 12) throw new HttpError(409, "自定义角色太多了");
    me.customRoles.push({ name, desc: str(data.desc, 40) });
  }
  saveDb();
  return { customRoles: me.customRoles };
}

function clearRoles(me) {
  me.customRoles = [];
  saveDb();
  return { customRoles: [] };
}

async function handleRpc(req, res, body) {
  const op = String(body.op || "");
  const data = body.data && typeof body.data === "object" ? body.data : {};

  if (op === "register") return json(res, 201, register(data));
  if (op === "login") return json(res, 200, login(data));
  if (op === "password.reset") return json(res, 200, resetPassword(data));
  if (op === "password.hint") return json(res, 200, passwordHint(data));

  const me = authUser(req);
  if (!me) return fail(res, 401, "请先登录");

  switch (op) {
    case "state":
      return json(res, 200, stateFor(me));
    case "logout": {
      const auth = String(req.headers.authorization || "");
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      delete db.sessions[token];
      saveDb();
      return json(res, 200, { ok: true });
    }
    case "profile.update":
      return json(res, 200, updateProfile(me, data));
    case "password.change":
      return json(res, 200, changePassword(me, data));
    case "team.create":
      return json(res, 201, createTeam(me, data));
    case "team.leave":
      return json(res, 200, leaveTeam(me, data));
    case "invite.create":
      return json(res, 201, createInvite(me, data));
    case "invite.accept":
      return json(res, 200, respondInvite(me, data, true));
    case "invite.decline":
      return json(res, 200, respondInvite(me, data, false));
    case "friend.add":
      return json(res, 201, addFriend(me, data));
    case "user.find":
      return json(res, 200, findUser(me, data));
    case "friend.remove":
      return json(res, 200, removeFriend(me, data));
    case "channel.delete":
      return json(res, 200, deleteChannel(me, data));
    case "dm.open":
      return json(res, 200, openDm(me, data));
    case "channel.create":
      return json(res, 201, createChannel(me, data));
    case "message.send":
      return json(res, 201, sendMessage(me, data));
    case "message.forward":
      return json(res, 201, forwardToChannel(me, data));
    case "account.delete":
      return json(res, 200, deleteAccount(me, data));
    case "message.share":
      return json(res, 200, shareMessage(me, data));
    case "message.recall":
      return json(res, 200, recallMessage(me, data));
    case "notify.read":
      return json(res, 200, readAll(me));
    case "skill.add":
      return json(res, 200, addSkill(me, data));
    case "role.clear":
      return json(res, 200, clearRoles(me));
    case "role.add":
      return json(res, 200, addRole(me, data));
    default:
      return fail(res, 404, "接口不存在");
  }
}

/* ------------------------------------------------------------------ */
/* 静态文件                                                            */
/* ------------------------------------------------------------------ */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
};

function serveStatic(res, path) {
  let rel = path === "/" ? "/index.html" : path;
  if (rel.includes("\0")) return fail(res, 400, "非法路径");
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return fail(res, 400, "非法路径");
  }
  const normalized = normalize(decoded).replace(/^([/\\])+/, "");
  const base = normalized.split(/[/\\]/)[0];
  if (base === "data" || base === ".git" || base === "node_modules" || base.startsWith(".")) {
    return fail(res, 404, "Not found");
  }
  if (normalized === "server.mjs" || normalized === "package.json") return fail(res, 404, "Not found");

  const file = join(ROOT, normalized);
  if (!file.startsWith(ROOT + sep)) return fail(res, 403, "Forbidden");

  let data;
  try {
    if (!existsSync(file) || !statSync(file).isFile()) return fail(res, 404, "页面不存在");
    data = readFileSync(file);
  } catch {
    return fail(res, 404, "页面不存在");
  }
  res.writeHead(200, {
    "content-type": MIME[extname(file).toLowerCase()] || "application/octet-stream",
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
  });
  res.end(data);
}

/* ------------------------------------------------------------------ */

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const path = url.pathname;
  try {
    if (path === "/api/rpc" && (req.method || "GET") === "POST") {
      const body = await readJson(req);
      await handleRpc(req, res, body);
    } else if (path.startsWith("/api/")) {
      fail(res, 404, "接口不存在");
    } else {
      serveStatic(res, path);
    }
  } catch (err) {
    if (err instanceof HttpError) return fail(res, err.status, err.message);
    console.error("server error:", err);
    if (!res.headersSent) fail(res, 500, "服务器开小差了");
    else res.end();
  }
});

server.listen(PORT, process.env.HOST || "0.0.0.0", () => {
  console.log(`组队吧 running on ${process.env.HOST || "0.0.0.0"}:${PORT}  (users: ${Object.keys(db.users).length})`);
});











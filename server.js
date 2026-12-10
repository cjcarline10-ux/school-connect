// School Connect - call and message classmates with private usernames.
// Run:  npm install   then   npm start
// Settings (optional, set before starting):
//   ACCESS_CODE     code everyone must type to get in            (default: SCHOOL123)
//   ADMIN_CODE      extra code needed to sign up as an admin     (default: ADMIN123)
//   PORT            port to run on (default: 3000)

const express = require("express");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Server } = require("socket.io");

const ACCESS_CODE = process.env.ACCESS_CODE || "SCHOOL123";
const ADMIN_CODE = process.env.ADMIN_CODE || "ADMIN123";
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, "data.json");

// ---------- storage (a simple JSON file) ----------
let db = { users: {}, friends: {}, requests: {}, messages: {}, sessions: {}, groups: {}, blocked: [] };
if (fs.existsSync(DATA_FILE)) {
  try { db = { ...db, ...JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) }; } catch (e) { console.error("Could not read data.json:", e.message); }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => fs.writeFile(DATA_FILE, JSON.stringify(db, null, 2), () => {}), 200);
}

const norm = (e) => String(e || "").trim().toLowerCase();
const validHandle = (e) => /^[a-z0-9_-]{3,30}$/.test(e);
const sameCode = (given, real) => {
  const a = Buffer.from(String(given || "").trim().toUpperCase());
  const b = Buffer.from(real.toUpperCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const codeOk = (c) => sameCode(c, ACCESS_CODE);
const adminCodeOk = (c) => sameCode(c, ADMIN_CODE);
const convKey = (a, b) => [a, b].sort().join("|");
const friendsOf = (e) => (db.friends[e] ||= []);
const requestsTo = (e) => (db.requests[e] ||= []);
const areFriends = (a, b) => friendsOf(a).includes(b);
const isBlocked = (e) => db.blocked.includes(e);
const isAdmin = (e) => !!db.users[e]?.admin;
const isGroupId = (x) => typeof x === "string" && x.startsWith("g:");
const publicUser = (e) => ({ email: e, name: db.users[e]?.name || e, online: online.has(e), admin: isAdmin(e) });
const groupsOf = (e) => Object.values(db.groups).filter((g) => g.members.includes(e));

// ---------- web server ----------
const app = express();
app.use(express.json({ limit: "20kb" }));
app.use((req, res, next) => {
  res.set({
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  next();
});
app.use(express.static(path.join(__dirname, "public")));

function newSession(email) {
  const token = crypto.randomBytes(24).toString("hex");
  db.sessions[token] = email;
  save();
  return token;
}

app.post("/api/check-code", (req, res) => res.json({ ok: codeOk(req.body.code) }));

app.post("/api/signup", (req, res) => {
  const { code, name, adminCode } = req.body;
  const wantsAdmin = adminCode !== undefined && adminCode !== null && adminCode !== "";
  const email = norm(req.body.email);
  if (!codeOk(code)) return res.status(403).json({ error: "Wrong access code." });
  if (!validHandle(email)) return res.status(400).json({ error: "Use a username with 3-30 letters, numbers, _ or -." });
  if (isBlocked(email)) return res.status(403).json({ error: "This username isn't allowed in." });
  if (wantsAdmin && !adminCodeOk(adminCode)) return res.status(403).json({ error: "Wrong admin code." });

  if (db.users[email]) {
    if (!wantsAdmin) return res.status(409).json({ error: "That username already has an account. Log in instead." });
    db.users[email].admin = true; // existing account + correct admin code = promote
    return res.json({ token: newSession(email) });
  }
  if (!name || String(name).trim().length < 2) return res.status(400).json({ error: "Enter your name." });
  db.users[email] = { name: String(name).trim().slice(0, 40), created: Date.now(), ...(wantsAdmin ? { admin: true } : {}) };
  res.json({ token: newSession(email) });
});

app.post("/api/login", (req, res) => {
  const { code } = req.body;
  const email = norm(req.body.email);
  if (!codeOk(code)) return res.status(403).json({ error: "Wrong access code." });
  if (isBlocked(email)) return res.status(403).json({ error: "This username isn't allowed in." });
  if (!db.users[email]) return res.status(404).json({ error: "No account with that username yet. Tap Sign up." });
  res.json({ token: newSession(email) });
});

const server = http.createServer(app);
const io = new Server(server);

// email -> number of open tabs
const online = new Map();
const room = (e) => "user:" + e;

function sendState(email) {
  if (!db.users[email]) return;
  io.to(room(email)).emit("state", {
    me: publicUser(email),
    friends: friendsOf(email).filter((e) => db.users[e]).map(publicUser),
    incoming: requestsTo(email).filter((e) => db.users[e]).map(publicUser),
    outgoing: Object.keys(db.requests).filter((t) => db.requests[t].includes(email) && db.users[t]).map(publicUser),
    groups: groupsOf(email).map((g) => ({
      id: g.id, name: g.name, creator: g.creator,
      members: g.members.filter((e) => db.users[e]).map((e) => ({ email: e, name: db.users[e].name })),
    })),
  });
}
function presenceChanged(email) {
  for (const f of friendsOf(email)) sendState(f);
}

function pushMessage(key, msg) {
  const list = (db.messages[key] ||= []);
  list.push(msg);
  if (list.length > 1000) db.messages[key] = list.slice(-1000);
  save();
}
function systemMessage(groupId, text) {
  const msg = { group: groupId, system: true, text, ts: Date.now() };
  pushMessage(groupId, msg);
  for (const m of db.groups[groupId].members) io.to(room(m)).emit("msg:new", msg);
}

// Completely remove an account (used by admins).
function deleteAccount(email) {
  delete db.users[email];
  delete db.friends[email];
  delete db.requests[email];
  for (const k of Object.keys(db.friends)) db.friends[k] = db.friends[k].filter((e) => e !== email);
  for (const k of Object.keys(db.requests)) db.requests[k] = db.requests[k].filter((e) => e !== email);
  for (const k of Object.keys(db.messages)) if (k.split("|").includes(email)) delete db.messages[k];
  for (const t of Object.keys(db.sessions)) if (db.sessions[t] === email) delete db.sessions[t];
  for (const g of Object.values(db.groups)) {
    g.members = g.members.filter((e) => e !== email);
    if (g.members.length === 0) { delete db.groups[g.id]; delete db.messages[g.id]; }
  }
  save();
  io.to(room(email)).emit("kicked");
  io.in(room(email)).disconnectSockets(true);
  online.delete(email);
  for (const e of Object.keys(db.users)) sendState(e);
}

io.use((socket, next) => {
  const email = db.sessions[socket.handshake.auth?.token];
  if (!email || !db.users[email] || isBlocked(email)) return next(new Error("not-logged-in"));
  socket.data.email = email;
  next();
});

io.on("connection", (socket) => {
  const me = socket.data.email;
  socket.join(room(me));
  online.set(me, (online.get(me) || 0) + 1);
  sendState(me);
  presenceChanged(me);

  // ----- friends -----
  socket.on("friend:request", (data, cb = () => {}) => {
    const to = norm(data?.email);
    if (to === me) return cb({ error: "That's you!" });
    if (!db.users[to]) return cb({ error: "Nobody with that username has signed up yet." });
    if (areFriends(me, to)) return cb({ error: "You're already friends." });
    if (requestsTo(me).includes(to)) return acceptRequest(to, cb); // they already asked you
    if (!requestsTo(to).includes(me)) requestsTo(to).push(me);
    save();
    io.to(room(to)).emit("notify", { type: "friend-request", from: publicUser(me) });
    sendState(me); sendState(to);
    cb({ ok: true });
  });

  function acceptRequest(from, cb = () => {}) {
    db.requests[me] = requestsTo(me).filter((e) => e !== from);
    if (!db.users[from]) return cb({ error: "That account no longer exists." });
    if (!areFriends(me, from)) { friendsOf(me).push(from); friendsOf(from).push(me); }
    save();
    io.to(room(from)).emit("notify", { type: "friend-accepted", from: publicUser(me) });
    sendState(me); sendState(from);
    cb({ ok: true });
  }
  socket.on("friend:accept", (data, cb) => acceptRequest(norm(data?.email), cb));

  socket.on("friend:decline", (data, cb = () => {}) => {
    const from = norm(data?.email);
    db.requests[me] = requestsTo(me).filter((e) => e !== from);
    save(); sendState(me); sendState(from); cb({ ok: true });
  });

  socket.on("friend:remove", (data, cb = () => {}) => {
    const other = norm(data?.email);
    db.friends[me] = friendsOf(me).filter((e) => e !== other);
    db.friends[other] = friendsOf(other).filter((e) => e !== me);
    save(); sendState(me); sendState(other); cb({ ok: true });
  });

  // ----- messages (a chat is either a friend's username or a group id like "g:ab12...") -----
  socket.on("msg:history", (data, cb = () => {}) => {
    const chat = String(data?.chat || "");
    if (isGroupId(chat)) {
      if (!db.groups[chat]?.members.includes(me)) return cb({ messages: [] });
      return cb({ messages: (db.messages[chat] || []).slice(-200) });
    }
    const other = norm(chat);
    if (!areFriends(me, other)) return cb({ messages: [] });
    cb({ messages: (db.messages[convKey(me, other)] || []).slice(-200) });
  });

  socket.on("msg:send", (data, cb = () => {}) => {
    const to = String(data?.to || "");
    const text = String(data?.text || "").trim().slice(0, 2000);
    if (!text) return cb({ error: "Empty message." });
    const fromName = db.users[me].name;
    if (isGroupId(to)) {
      const g = db.groups[to];
      if (!g || !g.members.includes(me)) return cb({ error: "You're not in that group." });
      const msg = { from: me, group: to, text, ts: Date.now() };
      pushMessage(to, msg);
      for (const m of g.members) io.to(room(m)).emit("msg:new", { ...msg, fromName, groupName: g.name });
      return cb({ ok: true });
    }
    const other = norm(to);
    if (!areFriends(me, other)) return cb({ error: "You can only message friends." });
    const msg = { from: me, to: other, text, ts: Date.now() };
    pushMessage(convKey(me, other), msg);
    io.to(room(me)).to(room(other)).emit("msg:new", { ...msg, fromName });
    cb({ ok: true });
  });

  socket.on("typing", (data) => {
    const to = String(data?.to || "");
    if (isGroupId(to)) {
      const g = db.groups[to];
      if (!g || !g.members.includes(me)) return;
      for (const m of g.members) if (m !== me) io.to(room(m)).emit("typing", { from: me, fromName: db.users[me].name, group: to });
      return;
    }
    const other = norm(to);
    if (areFriends(me, other)) io.to(room(other)).emit("typing", { from: me, fromName: db.users[me].name });
  });

  // ----- groups -----
  socket.on("group:create", (data, cb = () => {}) => {
    const name = String(data?.name || "").trim().slice(0, 40);
    if (!name) return cb({ error: "Give the group a name." });
    const members = [...new Set((Array.isArray(data?.members) ? data.members : []).map(norm))].filter((e) => e !== me);
    if (!members.length) return cb({ error: "Pick at least one friend." });
    if (members.length > 49) return cb({ error: "Groups can have up to 50 people." });
    if (!members.every((e) => areFriends(me, e))) return cb({ error: "You can only add your friends." });
    const id = "g:" + crypto.randomBytes(8).toString("hex");
    db.groups[id] = { id, name, creator: me, members: [me, ...members], created: Date.now() };
    save();
    systemMessage(id, `${db.users[me].name} created the group "${name}"`);
    for (const m of db.groups[id].members) {
      if (m !== me) io.to(room(m)).emit("notify", { type: "group-added", from: publicUser(me), group: { id, name } });
      sendState(m);
    }
    cb({ ok: true, id });
  });

  socket.on("group:add", (data, cb = () => {}) => {
    const g = db.groups[String(data?.id || "")];
    if (!g || !g.members.includes(me)) return cb({ error: "You're not in that group." });
    const add = [...new Set((Array.isArray(data?.members) ? data.members : []).map(norm))].filter((e) => !g.members.includes(e));
    if (!add.length) return cb({ error: "Pick at least one friend." });
    if (!add.every((e) => areFriends(me, e))) return cb({ error: "You can only add your friends." });
    if (g.members.length + add.length > 50) return cb({ error: "Groups can have up to 50 people." });
    g.members.push(...add);
    save();
    systemMessage(g.id, `${db.users[me].name} added ${add.map((e) => db.users[e].name).join(", ")}`);
    for (const m of g.members) {
      if (add.includes(m)) io.to(room(m)).emit("notify", { type: "group-added", from: publicUser(me), group: { id: g.id, name: g.name } });
      sendState(m);
    }
    cb({ ok: true });
  });

  socket.on("group:leave", (data, cb = () => {}) => {
    const g = db.groups[String(data?.id || "")];
    if (!g || !g.members.includes(me)) return cb({ error: "You're not in that group." });
    const myName = db.users[me].name;
    g.members = g.members.filter((e) => e !== me);
    if (g.members.length === 0) { delete db.groups[g.id]; delete db.messages[g.id]; save(); sendState(me); return cb({ ok: true }); }
    save();
    systemMessage(g.id, `${myName} left`);
    sendState(me);
    for (const m of g.members) sendState(m);
    cb({ ok: true });
  });

  // ----- admin: manage who is allowed in -----
  const adminOnly = (cb) => { if (!isAdmin(me)) { cb({ error: "Admins only." }); return false; } return true; };

  socket.on("admin:list", (_data, cb = () => {}) => {
    if (!adminOnly(cb)) return;
    cb({
      users: Object.entries(db.users).map(([email, u]) => ({ email, name: u.name, admin: !!u.admin, online: online.has(email), created: u.created })),
      blocked: db.blocked,
    });
  });

  socket.on("admin:remove", (data, cb = () => {}) => {
    if (!adminOnly(cb)) return;
    const email = norm(data?.email);
    if (email === me) return cb({ error: "You can't remove yourself." });
    if (!db.users[email]) return cb({ error: "No such account." });
    if (isAdmin(email)) return cb({ error: "Admins can't be removed here." });
    deleteAccount(email);
    cb({ ok: true });
  });

  socket.on("admin:block", (data, cb = () => {}) => {
    if (!adminOnly(cb)) return;
    const email = norm(data?.email);
    if (!validHandle(email)) return cb({ error: "Enter a valid username." });
    if (email === me) return cb({ error: "You can't block yourself." });
    if (isAdmin(email)) return cb({ error: "Admins can't be blocked." });
    if (!isBlocked(email)) db.blocked.push(email);
    if (db.users[email]) deleteAccount(email); else save();
    cb({ ok: true });
  });

  socket.on("admin:unblock", (data, cb = () => {}) => {
    if (!adminOnly(cb)) return;
    db.blocked = db.blocked.filter((e) => e !== norm(data?.email));
    save();
    cb({ ok: true });
  });

  // ----- calls (WebRTC signaling: the server only passes messages along) -----
  const relay = (event) => socket.on(event, (data) => {
    const to = norm(data?.to);
    if (!areFriends(me, to)) return;
    const payload = { ...data, from: me, fromName: db.users[me].name };
    delete payload.to;
    io.to(room(to)).emit(event, payload);
  });
  ["call:offer", "call:answer", "call:ice", "call:end"].forEach(relay);

  socket.on("call:invite", (data) => {
    const to = norm(data?.to);
    if (!areFriends(me, to)) return;
    if (!online.has(to)) {
      socket.emit("call:unavailable", { from: to, reason: "offline" });
      return;
    }
    io.to(room(to)).emit("call:invite", { from: me, fromName: db.users[me].name, video: !!data.video });
  });

  // callee picked up: tell the caller, and tell the callee's other tabs to stop ringing
  socket.on("call:accept", (data) => {
    const to = norm(data?.to);
    if (!areFriends(me, to)) return;
    io.to(room(to)).emit("call:accept", { from: me });
    socket.to(room(me)).emit("call:handled", { from: to });
  });
  socket.on("call:decline", (data) => {
    const to = norm(data?.to);
    if (!areFriends(me, to)) return;
    io.to(room(to)).emit("call:decline", { from: me });
    socket.to(room(me)).emit("call:handled", { from: to });
  });

  socket.on("logout", () => {
    delete db.sessions[socket.handshake.auth?.token];
    save();
  });

  socket.on("disconnect", () => {
    const n = (online.get(me) || 1) - 1;
    if (n <= 0) online.delete(me); else online.set(me, n);
    presenceChanged(me);
  });
});

server.listen(PORT, () => {
  console.log(`School Connect is running at http://localhost:${PORT}`);
  console.log(`Access code: ${ACCESS_CODE}`);
  console.log(`Admin code:  ${ADMIN_CODE}`);
  if (ACCESS_CODE === "SCHOOL123" || ADMIN_CODE === "ADMIN123") console.log("(These are the default codes. Set ACCESS_CODE and ADMIN_CODE to your own before sharing the site.)");
});

(() => {
const GENRES = ["Hành động","Phiêu lưu","Nhập vai","Chiến thuật","Mô phỏng","Giải đố","Đua xe","Thể thao","Kinh dị","Sinh tồn","Indie","Nhiều người chơi","Việt hóa"];
const TYPES = ["Trang chính thức","Steam","itch.io","GOG","Google Drive","Khác"];
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k.includes("-")) n.setAttribute(k, v);
    else n[k] = v;
  }
  n.append(...kids.filter(k => k !== null && k !== false && k !== undefined));
  return n;
};
const btn = (text, onclick, cls = "") => el("button", { type:"button", className:("btn " + cls).trim(), textContent:text, onclick });

let sb = null, canEdit = false, user = null;
let games = [], loaded = false;
const state = { q:"", genre:"", sort:"new", fav:false, broken:false, reported:false };
let openId = null, armed = null;

/* ---------- dữ liệu ---------- */
const COVER = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;
const str = (v, max) => typeof v === "string" ? v.slice(0, max) : "";
const safeUrl = u => { try { const x = new URL(u); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };
const rid = () => Math.random().toString(36).slice(2, 10);
function clean(d) {
  d = d && typeof d === "object" ? d : {};
  return {
    title: str(d.title, 120) || "(chưa đặt tên)",
    genres: (Array.isArray(d.genres) ? d.genres : []).map(g => str(g, 30).trim()).filter(Boolean).slice(0, 10),
    platform: str(d.platform, 60), version: str(d.version, 40), size: str(d.size, 30), desc: str(d.desc, 4000),
    cover: COVER.test(d.cover) ? d.cover : "",
    links: (Array.isArray(d.links) ? d.links : []).slice(0, 30).map(l => ({
      id: str(l && l.id, 20) || rid(), type: TYPES.includes(l && l.type) ? l.type : "Khác",
      url: str(l && l.url, 1000), note: str(l && l.note, 200), broken: !!(l && l.broken)
    })).filter(l => l.url),
    fav: !!d.fav,
    createdAt: Number(d.createdAt) || Date.now(), updatedAt: Number(d.updatedAt) || Date.now()
  };
}
const queues = new Map();
function queued(id, job) {
  const p = (queues.get(id) || Promise.resolve()).catch(() => {}).then(job);
  queues.set(id, p);
  return p;
}
const iso = t => new Date(t).toISOString();
const fromRow = r => ({ id:r.id, ...clean({ ...r, desc:r.description, createdAt:Date.parse(r.created_at), updatedAt:Date.parse(r.updated_at) }) });
const toRow = (id, g) => ({ id, title:g.title, genres:g.genres, platform:g.platform, version:g.version, size:g.size,
  description:g.desc, cover:g.cover, links:g.links, fav:g.fav, created_at:iso(g.createdAt), updated_at:iso(g.updatedAt) });
// Supabase trả { data, error }; luật phân quyền có thể chặn mà không báo lỗi, nên kiểm tra cả số dòng.
async function must(request, needRow) {
  const { data, error } = await request;
  if (error) throw error;
  if (needRow && !(data && data.length)) throw { code:"42501" };
  return data;
}
function explain(e) {
  const c = e && (e.code || e.statusCode);
  const m = String((e && e.message) || "");
  if (c === "42501" || c === "403" || /row-level security/i.test(m)) return "Bạn không có quyền sửa. Đăng nhập lại bằng tài khoản quản trị.";
  if (c === "PGRST301" || /jwt/i.test(m)) return "Phiên đăng nhập đã hết hạn. Đăng nhập lại.";
  if (c === "413" || /maximum allowed size/i.test(m)) return "Ảnh quá lớn (tối đa 2 MB).";
  if (c === "23514") return "Dữ liệu không hợp lệ. Kiểm tra độ dài các ô.";
  return "Chưa lưu được. Kiểm tra mạng rồi thử lại.";
}
let toastTimer;
function toast(msg) {
  const t = $("toast");
  const host = ["editor","login","detail"].map($).find(d => d.open) || document.body;
  host.append(t);
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 3200);
}
let loadSeq = 0;
async function reload() {
  const seq = ++loadSeq, rows = [];
  for (let from = 0; ; ) {
    const page = await must(sb.from("games").select("*").order("created_at", { ascending:false }).order("id").range(from, from + 999));
    if (!page.length) break;
    rows.push(...page); from += page.length;
    if (page.length < 1000) break;
  }
  if (seq !== loadSeq) return;
  games = rows.map(fromRow); loaded = true; render();
  if (openId) renderDetail();
}
const refresh = () => reload().catch(() => warn("Chưa tải lại được danh sách. Tải lại trang để xem dữ liệu mới."));
const patch = (id, data) => queued(id, async () => {
  const row = {};
  if ("fav" in data) row.fav = data.fav;
  if ("links" in data) row.links = data.links;
  if ("updatedAt" in data) row.updated_at = iso(data.updatedAt);
  await must(sb.from("games").update(row).eq("id", id).select("id"), true);
  const g = games.find(x => x.id === id); if (g) Object.assign(g, data);
  render(); if (openId) renderDetail();
}).catch(e => toast(explain(e)));
const coverUrl = name => sb.storage.from("covers").getPublicUrl(name).data.publicUrl;

/* ---------- báo cáo link lỗi ---------- */
let reports = new Map(); // "idGame|idLink" -> số lần bị báo (chỉ quản trị đọc được)
const rkey = (g, l) => g + "|" + l;
const reportCount = g => g.links.filter(l => reports.has(rkey(g.id, l.id))).length;
const sent = new Set((() => { try { return JSON.parse(localStorage.getItem("kg-reported")) || []; } catch { return []; } })());
async function loadReports() {
  if (!canEdit) { reports = new Map(); return; }
  try {
    const rows = await must(sb.from("link_reports").select("*"));
    reports = new Map(rows.map(r => [rkey(r.game_id, r.link_id), r.total]));
  } catch { toast("Chưa tải được báo cáo. Kiểm tra đã chạy file bao-cao.sql chưa."); }
}
async function sendReport(gameId, linkId) {
  const key = rkey(gameId, linkId);
  if (sent.has(key)) return;
  sent.add(key); renderDetail();
  try {
    await must(sb.rpc("report_link", { p_game:gameId, p_link:linkId }));
    try { localStorage.setItem("kg-reported", JSON.stringify([...sent].slice(-200))); } catch {}
    toast("Đã gửi báo cáo. Cảm ơn bạn!");
  } catch { sent.delete(key); renderDetail(); toast("Chưa gửi được báo cáo. Thử lại sau."); }
}
async function clearReport(gameId, linkId) {
  try {
    await must(sb.from("link_reports").delete().eq("game_id", gameId).eq("link_id", linkId));
    reports.delete(rkey(gameId, linkId)); render(); if (openId) renderDetail();
  } catch (e) { toast(explain(e)); }
}

/* ---------- hiển thị ---------- */
const hue = s => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
const fold = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
function cover(g) {
  const box = el("div", { className:"cover" }, el("b", { textContent:g.title, "aria-hidden":"true" }));
  box.style.setProperty("--h", hue(g.title));
  if (g.cover) box.append(el("img", { src:coverUrl(g.cover), alt:"", loading:"lazy", onerror:e => e.target.remove() }));
  return box;
}
function visible() {
  const q = fold(state.q.trim());
  const list = games.filter(g =>
    (!state.genre || g.genres.includes(state.genre)) &&
    (!state.fav || g.fav) &&
    (!state.broken || g.links.some(l => l.broken)) &&
    (!state.reported || reportCount(g) > 0) &&
    (!q || fold([g.title, g.platform, g.desc, ...g.genres].join(" ")).includes(q)));
  const by = { new:(a,b) => b.createdAt - a.createdAt, upd:(a,b) => b.updatedAt - a.updatedAt, az:(a,b) => a.title.localeCompare(b.title, "vi") };
  return list.sort(by[state.sort]);
}
function renderNav() {
  const counts = new Map();
  games.forEach(g => new Set(g.genres).forEach(x => counts.set(x, (counts.get(x) || 0) + 1)));
  if (state.genre && !counts.has(state.genre)) state.genre = "";
  const item = (label, value, n) => el("button", { type:"button", "aria-pressed":String(state.genre === value), onclick:() => { state.genre = value; render(); } },
    label, el("span", { textContent:n }));
  $("genres").replaceChildren(item("Tất cả", "", games.length),
    ...[...counts.keys()].sort((a,b) => a.localeCompare(b, "vi")).map(k => item(k, k, counts.get(k))));
}
function renderFilters() {
  const chip = (text, on, click) => el("button", { type:"button", className:"chip", textContent:text, "aria-pressed":String(on), onclick:() => { click(); render(); } });
  $("filters").replaceChildren(
    chip("Mới thêm", state.sort === "new", () => state.sort = "new"),
    chip("Vừa cập nhật", state.sort === "upd", () => state.sort = "upd"),
    chip("A–Z", state.sort === "az", () => state.sort = "az"),
    chip("★ Yêu thích", state.fav, () => state.fav = !state.fav),
    chip("Có link hỏng", state.broken, () => state.broken = !state.broken));
  if (canEdit) {
    const n = games.reduce((sum, g) => sum + reportCount(g), 0);
    $("filters").append(chip("Bị báo cáo (" + n + ")", state.reported, () => state.reported = !state.reported));
  }
}
function card(g) {
  const bad = g.links.filter(l => l.broken).length;
  const open = el("button", { type:"button", className:"open", "aria-label":"Mở " + g.title, onclick:() => showDetail(g.id) },
    cover(g),
    el("div", { className:"meta" },
      el("strong", { textContent:g.title }),
      el("small", { textContent:g.genres.join(" · ") || "Chưa phân loại" }),
      el("small", { textContent:[g.platform, g.size].filter(Boolean).join(" · ") }),
      el("div", { className:"links" },
        el("span", { className:"tag", textContent:g.links.length + " link" }),
        bad ? el("span", { className:"tag bad", textContent:bad + " hỏng" }) : null,
        reportCount(g) ? el("span", { className:"tag bad", textContent:reportCount(g) + " link bị báo" }) : null)));
  const star = canEdit ? el("button", { type:"button", className:"star", textContent:g.fav ? "★" : "☆", "aria-pressed":String(g.fav),
    "aria-label":(g.fav ? "Bỏ yêu thích " : "Yêu thích ") + g.title, onclick:() => patch(g.id, { fav:!g.fav }) }) : null;
  return el("article", { className:"card" }, open, star);
}
let shown = new Set();
const PER_PAGE = 12; // số game mỗi trang
let page = 1, filterKey = "";
const pager = el("nav", { className:"group", "aria-label":"Phân trang" });
pager.style.cssText = "flex-direction:row;justify-content:center;margin-top:22px;overflow:visible";
$("grid").after(pager);
function renderPager(total) {
  pager.hidden = total < 2;
  const go = n => { page = n; render(); $("filters").scrollIntoView({ block:"start" }); };
  const item = (text, n, off, current) => el("button", { type:"button", className:"chip", textContent:text, disabled:off,
    "aria-pressed":String(!!current), onclick:() => go(n) });
  const nums = [...new Set([1, page - 1, page, page + 1, total])].filter(n => n >= 1 && n <= total).sort((a, b) => a - b);
  const parts = [item("‹ Trước", page - 1, page === 1)];
  nums.forEach((n, i) => {
    if (i && n - nums[i - 1] > 1) parts.push(el("span", { className:"count", textContent:"…" }));
    parts.push(item(String(n), n, false, n === page));
  });
  parts.push(item("Sau ›", page + 1, page === total));
  pager.replaceChildren(...parts);
}
function render() {
  renderNav(); renderFilters();
  const list = visible();
  const key = JSON.stringify(state);
  if (key !== filterKey) { filterKey = key; page = 1; }
  const total = Math.max(1, Math.ceil(list.length / PER_PAGE));
  page = Math.min(Math.max(page, 1), total);
  const items = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  renderPager(total);
  // Chỉ chạy hiệu ứng xuất hiện cho thẻ mới hiện ra, tránh nhấp nháy khi vẽ lại.
  let fresh = 0;
  $("grid").replaceChildren(...items.map(g => {
    const node = card(g);
    if (!shown.has(g.id)) { node.classList.add("in"); node.style.setProperty("--i", Math.min(fresh++, 12)); }
    node.addEventListener("animationend", e => { if (e.animationName === "card-in") node.classList.remove("in"); });
    return node;
  }));
  shown = new Set(items.map(g => g.id));
  $("count").textContent = loaded ? list.length + " / " + games.length + " game" : "";
  const empty = $("empty");
  empty.hidden = list.length > 0;
  if (loaded && !list.length) {
    if (!games.length) empty.replaceChildren(el("h2", { textContent:"Kệ còn trống" }),
      el("p", { textContent: canEdit ? "Bấm “Thêm game”, điền tên và dán link là xong." : "Chưa có game nào được thêm." }),
      canEdit ? btn("+ Thêm game đầu tiên", () => openEditor(), "primary") : "");
    else empty.replaceChildren(el("h2", { textContent:"Không tìm thấy game phù hợp" }), el("p", { textContent:"Thử từ khoá khác hoặc bỏ bớt bộ lọc." }),
      btn("Bỏ bộ lọc", () => { Object.assign(state, { q:"", genre:"", fav:false, broken:false, reported:false }); $("q").value = ""; render(); }));
  }
  $("add").hidden = !canEdit;
  $("foot").hidden = !user;
  $("export").hidden = !canEdit || !games.length;
  $("importBtn").hidden = !canEdit;
  $("loginBtn").hidden = true;
  $("logoutBtn").hidden = !user;
  $("who").textContent = !user ? "" : canEdit ? "Quản trị: " + user.email : user.email + " chưa được cấp quyền quản trị.";
}

/* ---------- thẻ nghiêng theo chuột (chỉ trên máy có chuột) ---------- */
if (matchMedia("(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)").matches) {
  let tilted = null;
  const reset = () => { if (tilted) ["--rx","--ry"].forEach(k => tilted.style.removeProperty(k)); tilted = null; };
  $("grid").addEventListener("pointermove", e => {
    const c = e.target.closest(".card");
    if (c !== tilted) reset();
    if (!c) return;
    tilted = c;
    const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    c.style.setProperty("--rx", ((0.5 - y) * 7).toFixed(2) + "deg");
    c.style.setProperty("--ry", ((x - 0.5) * 7).toFixed(2) + "deg");
    c.style.setProperty("--mx", (x * 100).toFixed(1) + "%");
    c.style.setProperty("--my", (y * 100).toFixed(1) + "%");
  });
  $("grid").addEventListener("pointerleave", reset);
}

/* ---------- chi tiết ---------- */
async function copy(text, node) {
  try { await navigator.clipboard.writeText(text); toast("Đã chép link"); }
  catch { const r = document.createRange(); r.selectNodeContents(node); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast("Đã bôi đen link, bấm Ctrl+C để chép"); }
}
function showDetail(id) { if (location.hash === "#g-" + id) route(); else location.hash = "g-" + id; }
function route() {
  if (!loaded) return;
  const id = location.hash.startsWith("#g-") ? location.hash.slice(3) : "";
  if (id && games.some(g => g.id === id)) { openId = id; armed = null; renderDetail(); if (!$("detail").open) $("detail").showModal(); }
  else if ($("detail").open) $("detail").close();
}
function renderDetail() {
  const g = games.find(x => x.id === openId);
  if (!g) { if ($("detail").open) $("detail").close(); return; }
  const facts = [["Nền tảng", g.platform], ["Phiên bản", g.version], ["Dung lượng", g.size], ["Cập nhật", new Date(g.updatedAt).toLocaleDateString("vi-VN")]].filter(f => f[1]);
  const rows = g.links.map(l => {
    const url = safeUrl(l.url);
    const text = el("div", { className:"url", textContent:l.url });
    return el("li", { className:l.broken ? "broken" : "" },
      el("div", { className:"info" },
        el("div", { className:"row" }, el("strong", { textContent:l.type }), l.broken ? el("span", { className:"tag bad", textContent:"Link hỏng" }) : null),
        l.note ? el("div", { textContent:l.note }) : null, text,
        reports.has(rkey(g.id, l.id)) ? el("span", { className:"tag bad", textContent:"Khách báo lỗi: " + reports.get(rkey(g.id, l.id)) + " lần" }) : null),
      el("div", { className:"row" },
        url ? el("a", { className:"btn small primary", href:url, target:"_blank", rel:"noopener noreferrer", textContent:"Mở" }) : null,
        btn("Chép", () => copy(l.url, text), "small"),
        canEdit ? btn(l.broken ? "Đánh dấu còn sống" : "Báo hỏng", () => {
          const cur = games.find(x => x.id === g.id); if (!cur) return;
          patch(g.id, { links:cur.links.map(x => x.id === l.id ? { ...x, broken:!x.broken } : x), updatedAt:Date.now() });
          if (!l.broken && reports.has(rkey(g.id, l.id))) clearReport(g.id, l.id);
        }, "small") : null,
        canEdit && reports.has(rkey(g.id, l.id)) ? btn("Bỏ qua báo cáo", () => clearReport(g.id, l.id), "small") : null,
        !canEdit && !l.broken ? Object.assign(btn(sent.has(rkey(g.id, l.id)) ? "Đã báo lỗi" : "Báo link lỗi",
          () => sendReport(g.id, l.id), "small danger"), { disabled:sent.has(rkey(g.id, l.id)) }) : null));
  });
  const actions = el("div", { className:"row" });
  if (canEdit) actions.append(btn("Sửa", () => { $("detail").close(); openEditor(g.id); }),
    btn(armed === g.id ? "Bấm lần nữa để xoá" : "Xoá game", () => {
      if (armed !== g.id) { armed = g.id; renderDetail(); return; }
      removeGame(g).then(() => toast("Đã xoá " + g.title), e => toast(explain(e)));
    }, "danger"));
  $("detailBody").replaceChildren(cover(g), el("div", { className:"dbody" },
    el("div", { className:"row between" }, el("h2", { textContent:g.title }), btn("Đóng", () => $("detail").close(), "small")),
    g.genres.length ? el("div", { className:"group" }, ...g.genres.map(x => el("span", { className:"tag", textContent:x }))) : null,
    el("dl", { className:"facts" }, ...facts.map(f => el("div", {}, el("dt", { textContent:f[0] }), el("dd", { textContent:f[1] })))),
    g.desc ? el("p", { className:"desc", textContent:g.desc }) : null,
    g.links.length ? el("ul", { className:"linklist" }, ...rows) : el("p", { className:"count", textContent:"Game này chưa có link." }),
    actions));
}
async function removeGame(g) {
  await queued(g.id, () => must(sb.from("games").delete().eq("id", g.id).select("id"), true));
  games = games.filter(x => x.id !== g.id); render(); if (openId === g.id) renderDetail();
  await dropCover(g.cover, g.id);
}
async function dropCover(name, ownerId) {
  if (name && !games.some(x => x.id !== ownerId && x.cover === name)) await sb.storage.from("covers").remove([name]).catch(() => {});
}

/* ---------- thêm / sửa ---------- */
let draft = null;
function guessType(url) {
  let h = ""; try { h = new URL(/^https?:/i.test(url) ? url : "https://" + url).hostname; } catch { return null; }
  const is = d => h === d || h.endsWith("." + d);
  if (is("steampowered.com") || is("steamcommunity.com")) return "Steam";
  if (is("itch.io")) return "itch.io";
  if (is("gog.com")) return "GOG";
  if (is("drive.google.com")) return "Google Drive";
  return null;
}
function linkRow(l = {}) {
  const type = el("select", { "aria-label":"Loại link" }, ...TYPES.map(t => el("option", { value:t, textContent:t })));
  type.value = l.type || "Trang chính thức";
  let touched = !!l.type;
  type.addEventListener("change", () => touched = true);
  const url = el("input", { type:"url", className:"lurl", placeholder:"https://…", value:l.url || "", "aria-label":"Địa chỉ link" });
  url.addEventListener("input", () => { const t = guessType(url.value.trim()); if (t && !touched) type.value = t; });
  const note = el("input", { type:"text", className:"lnote", placeholder:"Ghi chú: bản cài, bản vá, mật khẩu giải nén…", value:l.note || "", maxLength:200, "aria-label":"Ghi chú link" });
  const row = el("div", { className:"linkrow" }, type, url, btn("Bỏ", () => row.remove(), "small"), note);
  row.dataset.id = l.id || rid(); row.dataset.broken = l.broken ? "1" : ""; row.dataset.url = l.url || "";
  $("f-links").append(row);
}
function coverState() {
  $("coverState").textContent = draft.file ? "Ảnh mới: " + draft.file.name : draft.cover ? "Đang dùng ảnh đã tải lên." : "Chưa có ảnh, kệ sẽ tự tạo bìa từ tên game.";
  $("f-nocover").hidden = !draft.file && !draft.cover;
}
function openEditor(id) {
  const g = games.find(x => x.id === id);
  draft = { id:g ? g.id : null, cover:g ? g.cover : "", old:g ? g.cover : "", file:null };
  $("form").reset();
  $("formTitle").textContent = g ? "Sửa game" : "Thêm game";
  for (const k of ["title","platform","version","size","desc"]) $("f-" + k).value = g ? g[k] : "";
  const have = g ? g.genres : [];
  const all = [...new Set([...GENRES, ...games.flatMap(x => x.genres)])];
  $("f-genres").replaceChildren(...all.map(x => el("button", { type:"button", className:"chip", textContent:x, "aria-pressed":String(have.includes(x)),
    onclick:e => e.target.setAttribute("aria-pressed", String(e.target.getAttribute("aria-pressed") !== "true")) })));
  $("f-links").replaceChildren();
  (g && g.links.length ? g.links : [{}]).forEach(linkRow);
  $("formErr").hidden = true; $("save").disabled = false;
  coverState(); $("editor").showModal();
}
function formError(msg) { const e = $("formErr"); e.textContent = msg; e.hidden = false; }
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 960 / bmp.width);
    const c = el("canvas", { width:Math.round(bmp.width * k), height:Math.round(bmp.height * k) });
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise(r => c.toBlob(r, "image/webp", .84));
    return out && out.size < file.size ? out : file;
  } catch { return file; }
}
$("form").addEventListener("submit", async ev => {
  ev.preventDefault();
  if ($("save").disabled) return;
  $("formErr").hidden = true;
  const title = $("f-title").value.trim();
  if (!title) { formError("Nhập tên game trước khi lưu."); $("f-title").focus(); return; }
  const links = [];
  for (const row of $("f-links").children) {
    let u = row.querySelector(".lurl").value.trim();
    if (!u) continue;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = "https://" + u;
    if (!safeUrl(u)) { formError("Link phải là địa chỉ https:// hợp lệ: " + u); row.querySelector(".lurl").focus(); return; }
    links.push({ id:row.dataset.id, type:row.querySelector("select").value, url:u, note:row.querySelector(".lnote").value.trim(),
      broken:!!row.dataset.broken && row.dataset.url === u });
  }
  const genres = [...new Set([
    ...[...$("f-genres").querySelectorAll('[aria-pressed="true"]')].map(b => b.textContent),
    ...$("f-custom").value.split(",").map(s => s.trim()).filter(Boolean)])];
  $("save").disabled = true;
  const d = draft;
  try {
    if (d.file) {
      const blob = await shrink(d.file);
      const ext = { "image/png":"png", "image/jpeg":"jpg", "image/webp":"webp", "image/gif":"gif" }[blob.type];
      if (!ext) throw { code:"type" };
      const name = crypto.randomUUID() + "." + ext;
      await must(sb.storage.from("covers").upload(name, blob, { contentType:blob.type, cacheControl:"31536000" }));
      d.cover = name; d.file = null;
    }
    const id = d.id || (d.id = crypto.randomUUID());
    const prev = games.find(x => x.id === d.id);
    const data = clean({ title, genres, links, cover:d.cover,
      platform:$("f-platform").value.trim(), version:$("f-version").value.trim(), size:$("f-size").value.trim(), desc:$("f-desc").value.trim(),
      fav:prev ? prev.fav : false, createdAt:prev ? prev.createdAt : Date.now(), updatedAt:Date.now() });
    await queued(id, () => must(sb.from("games").upsert(toRow(id, data)).select("id"), true));
    if (d.old && d.old !== d.cover) await dropCover(d.old, id);
    await refresh();
    $("editor").close(); toast("Đã lưu " + title);
  } catch (e) {
    formError(e && e.code === "type" ? "Ảnh này không dùng được. Chọn file PNG, JPG hoặc WebP." : explain(e));
    $("save").disabled = false;
  }
});
$("f-cover").addEventListener("change", e => { draft.file = e.target.files[0] || null; coverState(); });
$("f-nocover").addEventListener("click", () => { draft.file = null; draft.cover = ""; $("f-cover").value = ""; coverState(); });
$("f-addlink").addEventListener("click", () => linkRow());
$("cancel").addEventListener("click", () => $("editor").close());
$("add").addEventListener("click", () => openEditor());
$("q").addEventListener("input", e => { state.q = e.target.value; render(); });
$("detail").addEventListener("close", () => {
  openId = null; armed = null;
  if (location.hash.startsWith("#g-")) history.replaceState(null, "", location.pathname + location.search);
});
window.addEventListener("hashchange", route);
$("detail").addEventListener("click", e => { if (e.target === $("detail")) $("detail").close(); });

/* ---------- sao lưu ---------- */
$("export").addEventListener("click", () => {
  const data = JSON.stringify({ games }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type:"application/json" }));
  const a = el("a", { href:url, download:"ke-game-" + new Date().toISOString().slice(0, 10) + ".json" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$("importBtn").addEventListener("click", () => $("importFile").click());
$("importFile").addEventListener("change", async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  let list;
  try { const j = JSON.parse(await file.text()); list = Array.isArray(j) ? j : j.games; if (!Array.isArray(list)) throw 0; }
  catch { toast("File không đúng định dạng JSON của Kệ Game."); return; }
  let n = 0;
  try {
    for (const raw of list.slice(0, 1000)) {
      if (!raw || typeof raw.title !== "string") continue;
      const id = /^[\w-]{1,60}$/.test(raw.id) ? raw.id : crypto.randomUUID();
      await queued(id, () => must(sb.from("games").upsert(toRow(id, clean(raw))).select("id"), true)); n++;
    }
    toast("Đã nhập " + n + " game");
  } catch (err) { toast("Nhập được " + n + " game rồi dừng. " + explain(err)); }
  await refresh();
});
/* ---------- đăng nhập ---------- */
// Không có nút đăng nhập công khai: mở trang với đuôi #admin để đăng nhập.
function openLogin() {
  if (!sb || user || location.hash !== "#admin" || $("login").open) return;
  $("loginForm").reset(); $("loginErr").hidden = true; $("login").showModal();
}
window.addEventListener("hashchange", openLogin);
$("login").addEventListener("close", () => {
  if (location.hash === "#admin") history.replaceState(null, "", location.pathname + location.search);
});
$("loginCancel").addEventListener("click", () => $("login").close());
$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  $("loginGo").disabled = true; $("loginErr").hidden = true;
  const { error } = await sb.auth.signInWithPassword({ email:$("l-email").value.trim(), password:$("l-pass").value });
  $("loginGo").disabled = false;
  if (error) { $("loginErr").textContent = error.status === 400 ? "Email hoặc mật khẩu không đúng." : "Chưa đăng nhập được. Thử lại sau."; $("loginErr").hidden = false; return; }
  $("login").close();
});
$("logoutBtn").addEventListener("click", async () => { await sb.auth.signOut(); toast("Đã đăng xuất"); });
async function setUser(next) {
  user = next;
  let admin = false;
  if (user) { const { data } = await sb.rpc("is_admin"); admin = data === true; }
  if (user !== next) return;
  canEdit = admin;
  if (!canEdit) state.reported = false;
  await loadReports();
  if (user !== next) return;
  if (!canEdit && $("editor").open) $("editor").close();
  render(); if (openId) renderDetail();
}

/* ---------- khởi động ---------- */
function warn(msg) { $("warn").textContent = msg; $("warn").hidden = !msg; }
function fail(title, msg) { $("empty").hidden = false; $("empty").replaceChildren(el("h2", { textContent:title }), el("p", { textContent:msg })); }
render();
(async () => {
  const cfg = window.KE_GAME || {};
  if (!/^https?:\/\//.test(cfg.url || "") || !cfg.key || cfg.url.includes("XXXX")) return fail("Chưa cấu hình", "Mở file config.js, điền Project URL và Publishable key của Supabase rồi tải lại trang.");
  if (!window.supabase) return fail("Không tải được thư viện", "Kiểm tra mạng hoặc trình chặn quảng cáo rồi tải lại trang.");
  sb = window.supabase.createClient(cfg.url, cfg.key);
  // Không gọi Supabase trực tiếp trong callback này để tránh treo phiên đăng nhập.
  sb.auth.onAuthStateChange((_event, session) => setTimeout(() => {
    const next = session ? session.user : null;
    if ((next && next.id) !== (user && user.id)) setUser(next);
    if (!next) openLogin();
  }, 0));
  try { await reload(); route(); }
  catch { fail("Chưa mở được kệ", "Kiểm tra config.js, đã chạy file supabase.sql chưa, và dự án Supabase có đang bị tạm dừng không."); }
})();
})();


// =====================================================================
// Sales Dashboard
// Data rules are enforced by Supabase (Row Level Security), not here.
// =====================================================================

const HEADERS = ["Order ID", "Order Date", "Region", "Product", "Sales (INR)"];
const REGIONS = ["North", "South"];

// ---------- Pure helpers (no page needed) ----------

function inr(n) {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Excel stores dates as serial numbers; also accept 2026-07-01 and 01/07/2026 (dd/mm/yyyy)
function toISODate(v) {
  if (typeof v === "number" && isFinite(v)) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  if (v instanceof Date && !isNaN(v)) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  }
  if (typeof v === "string") {
    const s = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

// aoa = array of rows from the sheet (row 1 = headers). Returns clean rows or throws with reasons.
function parseSheet(aoa) {
  const head = (aoa[0] || []).map(h => String(h ?? "").trim());
  const headOk = HEADERS.every((h, i) => head[i] === h);
  if (!headOk) {
    throw new Error(`The first row must have exactly these columns, in this order: ${HEADERS.join(" | ")}`);
  }
  const out = [];
  const errs = [];
  aoa.slice(1).forEach((r, i) => {
    const line = i + 2;
    if (!r || r.every(v => v === null || v === undefined || String(v).trim() === "")) return;
    const [id, d, reg, prod, sales] = r;
    const orderId = String(id ?? "").trim();
    const date = toISODate(d);
    const region = REGIONS.find(x => x.toLowerCase() === String(reg ?? "").trim().toLowerCase());
    const product = String(prod ?? "").trim();
    const amount = typeof sales === "number" ? sales : Number(String(sales ?? "").replace(/[₹,\s]/g, ""));

    if (!orderId) errs.push(`Row ${line}: Order ID is empty`);
    if (!date) errs.push(`Row ${line}: Order Date is not a valid date`);
    if (!region) errs.push(`Row ${line}: Region must be North or South`);
    if (!product) errs.push(`Row ${line}: Product is empty`);
    if (String(sales ?? "").trim() === "" || !isFinite(amount)) errs.push(`Row ${line}: Sales (INR) is not a number`);

    out.push({ order_id: orderId, order_date: date, region, product, sales: amount });
  });
  if (errs.length) {
    const more = errs.length > 6 ? `\n…and ${errs.length - 6} more problems` : "";
    throw new Error("The file was not uploaded. Please fix:\n" + errs.slice(0, 6).join("\n") + more);
  }
  if (!out.length) throw new Error("The file has no data rows.");
  return out;
}

function summarise(rows) {
  const total = rows.reduce((s, r) => s + r.sales, 0);
  const sumBy = key => {
    const m = {};
    rows.forEach(r => { const k = key(r); m[k] = (m[k] || 0) + r.sales; });
    return m;
  };
  const byMonth = sumBy(r => r.order_date.slice(0, 7));
  const byProduct = sumBy(r => r.product);
  const byRegion = sumBy(r => r.region);
  const top = Object.entries(byProduct).sort((a, b) => b[1] - a[1])[0];
  return {
    total,
    orders: rows.length,
    avg: rows.length ? total / rows.length : 0,
    topProduct: top ? top[0] : "–",
    byMonth, byProduct, byRegion
  };
}

if (typeof module !== "undefined") module.exports = { parseSheet, toISODate, summarise, inr };

// ---------- Page ----------

if (typeof window !== "undefined" && window.document) {
  const $ = id => document.getElementById(id);
  const cfg = window.APP_CONFIG || {};
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  let profile = null;
  let allRows = [];
  let channel = null;
  const picked = { region: new Set(), product: new Set() };
  const charts = {};

  const NAVY = "#1F3864", BLUE = "#2E75B6", TEAL = "#2A9D8F";

  function show(view) {
    $("loginView").hidden = view !== "login";
    $("appView").hidden = view !== "app";
  }

  async function init() {
    const { data: { session } } = await sb.auth.getSession();
    if (session) await enter(); else show("login");
  }

  $("loginForm").addEventListener("submit", async e => {
    e.preventDefault();
    $("loginError").textContent = "";
    $("loginBtn").disabled = true;
    const { error } = await sb.auth.signInWithPassword({
      email: $("email").value.trim(),
      password: $("password").value
    });
    $("loginBtn").disabled = false;
    if (error) { $("loginError").textContent = "Wrong ID or password."; return; }
    await enter();
  });

  $("logoutBtn").addEventListener("click", async () => {
    if (channel) { sb.removeChannel(channel); channel = null; }
    await sb.auth.signOut();
    profile = null; allRows = [];
    $("tableBody").innerHTML = ""; $("uploadMsg").textContent = ""; $("fileInput").value = "";
    $("password").value = "";
    show("login");
  });

  async function enter() {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) { show("login"); return; }
    const { data, error } = await sb.from("profiles").select("email, role, region").eq("id", user.id).maybeSingle();
    if (error || !data) {
      await sb.auth.signOut();
      show("login");
      $("loginError").textContent = "This account has no access set up yet. Please contact the admin.";
      return;
    }
    profile = data;
    const isAdmin = profile.role === "admin";
    $("who").textContent = isAdmin ? "Admin · All regions" : `${profile.region} Manager`;
    $("scopeLabel").textContent = isAdmin ? "All regions" : `${profile.region} region`;
    $("adminPanel").hidden = !isAdmin;
    $("regionSlicer").hidden = !isAdmin;
    resetSlicers();
    show("app");
    await loadData();
    // When the admin uploads, every open dashboard reloads by itself
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("uploads")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "uploads" }, () => loadData())
      .subscribe();
  }

  async function loadData() {
    $("status").textContent = "Loading…";
    // Supabase returns at most 1,000 rows at a time, so read in pages
    const data = [];
    for (let from = 0; ; from += 1000) {
      const { data: page, error } = await sb
        .from("records")
        .select("order_id, order_date, region, product, sales")
        .order("order_date", { ascending: true }).order("id", { ascending: true })
        .range(from, from + 999);
      if (error) { $("status").textContent = "Could not load data: " + error.message; return; }
      data.push(...page);
      if (page.length < 1000) break;
    }
    if (!profile) return; // logged out while loading
    const { data: up } = await sb.from("uploads").select("uploaded_at").order("id", { ascending: false }).limit(1).maybeSingle();
    $("lastUpdated").textContent = up ? "Last updated " + new Date(up.uploaded_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";
    allRows = data.map(r => ({ ...r, sales: Number(r.sales) }));
    $("status").textContent = allRows.length ? "" : "No data yet." + (profile.role === "admin" ? " Upload an Excel file to get started." : "");
    buildSlicers();
    render();
  }

  // The database already limited these rows; slicers only narrow the view
  function scopedRows() {
    const f = $("dateFrom").value, t = $("dateTo").value;
    return allRows.filter(r =>
      (!picked.region.size || picked.region.has(r.region)) &&
      (!picked.product.size || picked.product.has(r.product)) &&
      (!f || r.order_date >= f) && (!t || r.order_date <= t));
  }

  function chips(boxId, key, values) {
    [...picked[key]].forEach(v => { if (!values.includes(v)) picked[key].delete(v); });
    $(boxId).replaceChildren(...values.map(v => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "chip"; b.textContent = v;
      b.setAttribute("aria-pressed", picked[key].has(v));
      b.addEventListener("click", () => {
        picked[key].has(v) ? picked[key].delete(v) : picked[key].add(v);
        b.setAttribute("aria-pressed", picked[key].has(v));
        render();
      });
      return b;
    }));
  }

  function buildSlicers() {
    if (profile.role === "admin") chips("regionChips", "region", REGIONS);
    chips("productChips", "product", [...new Set(allRows.map(r => r.product))].sort());
  }

  function resetSlicers() {
    picked.region.clear(); picked.product.clear();
    $("dateFrom").value = ""; $("dateTo").value = ""; $("search").value = "";
  }

  function drawChart(id, type, labels, values, opts = {}) {
    if (charts[id]) charts[id].destroy();
    charts[id] = new Chart($(id), {
      type,
      data: { labels, datasets: [{ data: values, backgroundColor: opts.colors || BLUE, borderColor: opts.line || BLUE, borderRadius: 4, tension: 0.3, fill: false, pointRadius: 3 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        indexAxis: opts.horizontal ? "y" : "x",
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => inr(c.parsed[opts.horizontal ? "x" : "y"]) } } },
        scales: {
          [opts.horizontal ? "x" : "y"]: { beginAtZero: true, ticks: { callback: v => "₹" + (v >= 100000 ? (v / 100000).toFixed(1) + "L" : v.toLocaleString("en-IN")) } },
          [opts.horizontal ? "y" : "x"]: { grid: { display: false } }
        }
      }
    });
  }

  function render() {
    const rows = scopedRows();
    const s = summarise(rows);

    $("kpiTotal").textContent = inr(s.total);
    $("kpiOrders").textContent = s.orders.toLocaleString("en-IN");
    $("kpiAvg").textContent = inr(s.avg);
    $("kpiTop").textContent = s.topProduct;

    const months = Object.keys(s.byMonth).sort();
    const monthLabel = m => { const [y, mo] = m.split("-"); return new Date(+y, +mo - 1, 1).toLocaleString("en-IN", { month: "short", year: "2-digit" }); };
    drawChart("chartMonth", "line", months.map(monthLabel), months.map(m => s.byMonth[m]), { colors: NAVY, line: NAVY });

    const prods = Object.entries(s.byProduct).sort((a, b) => b[1] - a[1]);
    drawChart("chartProduct", "bar", prods.map(p => p[0]), prods.map(p => p[1]), { horizontal: true, colors: BLUE });

    const showRegion = profile.role === "admin" && picked.region.size !== 1;
    $("regionCard").hidden = !showRegion;
    if (showRegion) {
      drawChart("chartRegion", "bar", REGIONS, REGIONS.map(r => s.byRegion[r] || 0), { colors: [NAVY, TEAL] });
    }

    renderTable();
  }

  function renderTable() {
    const q = $("search").value.trim().toLowerCase();
    const rows = scopedRows().filter(r => !q || [r.order_id, r.order_date, r.region, r.product].some(v => String(v).toLowerCase().includes(q)));
    $("rowCount").textContent = `${rows.length} row${rows.length === 1 ? "" : "s"}`;
    $("tableBody").innerHTML = rows.map(r => {
      const d = new Date(r.order_date + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
      return `<tr><td>${escapeHtml(r.order_id)}</td><td>${d}</td><td><span class="pill ${r.region.toLowerCase()}">${escapeHtml(r.region)}</span></td><td>${escapeHtml(r.product)}</td><td class="num">${inr(r.sales)}</td></tr>`;
    }).join("");
  }

  $("dateFrom").addEventListener("change", render);
  $("dateTo").addEventListener("change", render);
  $("clearBtn").addEventListener("click", () => { resetSlicers(); buildSlicers(); render(); });
  $("search").addEventListener("input", renderTable);

  // ---------- Admin upload ----------
  $("uploadBtn").addEventListener("click", async () => {
    const msg = $("uploadMsg");
    msg.className = "msg";
    const file = $("fileInput").files[0];
    if (!file) { msg.textContent = "Choose an Excel file first."; msg.classList.add("err"); return; }
    try {
      const wb = XLSX.read(await file.arrayBuffer());
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, blankrows: false });
      const rows = parseSheet(aoa);
      const n = { North: 0, South: 0 };
      rows.forEach(r => n[r.region]++);
      if (!confirm(`Replace ALL current data with ${rows.length} rows from "${file.name}"?\n\nNorth: ${n.North} rows\nSouth: ${n.South} rows`)) return;
      $("uploadBtn").disabled = true;
      msg.textContent = "Uploading…";
      const { data, error } = await sb.rpc("replace_records", { rows });
      $("uploadBtn").disabled = false;
      if (error) throw new Error("Upload failed: " + error.message);
      msg.textContent = `Done. ${data} rows loaded (North ${n.North}, South ${n.South}). Old data replaced.`;
      msg.classList.add("ok");
      $("fileInput").value = "";
      await loadData();
    } catch (err) {
      $("uploadBtn").disabled = false;
      msg.textContent = err.message;
      msg.classList.add("err");
    }
  });

  init();
}

// Representative multi-category attack-surface projection for the
// webappsecurity.com engagement. Nodes are colour-coded by category so the
// eye can parse the surface at a glance.

// Category taxonomy → colour. Grouped kinds share one colour.
window.CATS = [
  { key: "asset", label: "Domain / Subdomain", color: "#22d3ee", kinds: ["domain", "subdomain"] },
  { key: "ip", label: "IP / Subnet", color: "#5b8cff", kinds: ["ip", "subnet"] },
  { key: "service", label: "Port / Service", color: "#34d399", kinds: ["service"] },
  { key: "endpoint", label: "Endpoint / Function / Object", color: "#a78bfa", kinds: ["endpoint"] },
  { key: "param", label: "Parameter", color: "#f472b6", kinds: ["param"] },
  { key: "cloud", label: "Cloud", color: "#f59e0b", kinds: ["cloud"] },
  { key: "vuln", label: "Vulnerability", color: "#f0455f", kinds: ["vuln"] },
];
window.SEVCOLOR = { critical: "#f0455f", high: "#f3883e", medium: "#e8b23a", low: "#45b6e0" };

window.buildGraph = function () {
  const C = {}; window.CATS.forEach(c => c.kinds.forEach(k => C[k] = c.color));
  const R = { domain: 17, subdomain: 12, ip: 11, subnet: 14, service: 9, endpoint: 9, param: 7, cloud: 12 };
  const N = [], L = [], seen = new Set();
  const add = (id, label, kind, ex = {}) => {
    if (seen.has(id)) return; seen.add(id);
    const r = kind === "vuln" ? ({ critical: 10, high: 9, medium: 8, low: 7 }[ex.sev] || 8) : R[kind];
    N.push({ id, label, kind, color: C[kind], r, ...ex });
  };
  const ln = (a, b) => L.push({ source: a, target: b });

  // ── domain + subdomains ──
  add("d", "webappsecurity.com", "domain");
  [["s_zero", "zero.webappsecurity.com"], ["s_api", "api.webappsecurity.com"], ["s_admin", "admin.webappsecurity.com"]]
    .forEach(([id, l]) => { add(id, l, "subdomain"); ln("d", id); });

  // ── subnet + IPs ──
  add("net", "54.210.11.0/24", "subnet");
  add("ip1", "54.210.11.20", "ip"); add("ip2", "54.210.11.21", "ip");
  ln("net", "ip1"); ln("net", "ip2");
  ln("s_zero", "ip1"); ln("s_api", "ip1"); ln("s_admin", "ip2");

  // ── ports / services ──
  add("svc_443a", "443 · https", "service"); add("svc_80a", "80 · http", "service"); add("svc_22a", "22 · ssh", "service");
  ln("ip1", "svc_443a"); ln("ip1", "svc_80a"); ln("ip1", "svc_22a");
  add("svc_443b", "443 · https", "service"); add("svc_3306", "3306 · mysql", "service");
  ln("ip2", "svc_443b"); ln("ip2", "svc_3306");

  // ── web app: endpoints / functions / objects ──
  [["e_login", "GET /login"], ["e_acct", "POST /api/account"], ["e_search", "GET /search"],
  ["e_admin", "GET /admin/users"], ["e_auth", "fn authenticate()"]]
    .forEach(([id, l]) => { add(id, l, "endpoint"); ln("svc_443a", id); });

  // ── parameters ──
  add("p_acct", "accountId", "param"); ln("e_acct", "p_acct");
  add("p_q", "q", "param"); ln("e_search", "p_q");
  add("p_redir", "redirect", "param"); ln("e_login", "p_redir");
  add("p_user", "username", "param"); ln("e_login", "p_user");

  // ── cloud ──
  add("cl_acct", "AWS 1182· prod", "cloud"); add("cl_s3", "s3://wap-assets", "cloud"); add("cl_iam", "role/wap-app", "cloud");
  ln("s_api", "cl_acct"); ln("cl_acct", "cl_s3"); ln("cl_acct", "cl_iam");

  // ── vulnerabilities (attached to the asset they belong to) ──
  [
    ["v_sqli", "SQL injection in accountId", "critical", "p_acct", "SQL Injection"],
    ["v_xss", "Reflected XSS via q", "high", "p_q", "Cross-site Scripting"],
    ["v_redir", "Open redirect in redirect", "medium", "p_redir", "Web"],
    ["v_admin", "Unauthenticated /admin/users", "critical", "e_admin", "Access Control"],
    ["v_verbose", "Verbose error disclosure", "low", "e_search", "Information Disclosure"],
    ["v_sess", "Session ID not rotated at login", "medium", "e_login", "Session Management"],
    ["v_tls", "Weak TLS (TLS 1.0 enabled)", "medium", "svc_443a", "Web"],
    ["v_ssh", "SSH weak credentials", "high", "svc_22a", "Authentication"],
    ["v_mysql", "MySQL 3306 exposed to internet", "high", "svc_3306", "Access Control"],
    ["v_s3", "Public S3 bucket ACL", "critical", "cl_s3", "Access Control"],
    ["v_iam", "Over-privileged IAM role", "high", "cl_iam", "Access Control"],
  ].forEach(([id, l, sev, on, vcat]) => { add(id, l, "vuln", { sev, vcat }); ln(on, id); });

  return { nodes: N, links: L };
};

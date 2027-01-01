(function () {
  var path = window.location.pathname.replace(/\/$/, '');
  if (path !== '/orbit') return;

  window.__pqOrbitPrefetch = fetch('/api/orbit/transactions', { credentials: 'same-origin' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; });

  var root = document.getElementById('root');
  if (!root) return;
  root.innerHTML =
    '<div data-testid="orbit-boot" style="background:#f4aebe;min-height:100vh;font-family:sans-serif">' +
      '<div style="height:72px;box-sizing:border-box;border-bottom:2px solid #320c1a;padding:0 20px;display:flex;align-items:center;font-weight:800;color:#320c1a">Post-Quantum Agents</div>' +
      '<div style="position:relative;height:calc(100vh - 72px);min-height:480px;overflow:hidden;background:radial-gradient(circle at center,#4a1428,#320c1a 40%,#17050d);color:#faf0f2">' +
        '<canvas style="position:absolute;inset:0;width:100%;height:100%" aria-hidden="true"></canvas>' +
        '<div style="position:absolute;left:16px;top:16px"><div style="font-size:36px;font-weight:800">PQ Orbit</div>' +
        '<div style="display:inline-block;margin-top:8px;background:#f4aebe;color:#320c1a;border:2px solid #320c1a;padding:4px 8px;font-size:11px;font-weight:700;text-transform:uppercase">Live on BSC testnet · Mainnet coming soon</div></div>' +
        '<div data-boot-count style="position:absolute;left:16px;bottom:16px;font-size:36px;font-weight:800"></div>' +
      '</div>' +
    '</div>';

  var canvas = root.querySelector('canvas');
  var count = root.querySelector('[data-boot-count]');
  function draw(total) {
    if (!canvas || !canvas.isConnected) return;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = w; canvas.height = h;
    var c = canvas.getContext('2d');
    if (!c) return;
    var rx = Math.min(w * 0.43, h * 0.62), ry = Math.min(h * 0.36, w * 0.36);
    var cx = w / 2, cy = h / 2;
    var halo = c.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * 0.25);
    halo.addColorStop(0, 'rgba(244,174,190,.65)');
    halo.addColorStop(1, 'rgba(244,174,190,0)');
    c.fillStyle = halo; c.fillRect(0, 0, w, h);
    var colors = ['#C9A7FF','#C9A7FF','#E5A93C','#F4AEBE','#FF7A59','#5FD3CC'];
    for (var j = 0; j < 3; j++) {
      c.save(); c.translate(cx, cy); c.rotate(-0.6 + j * 0.6);
      c.strokeStyle = 'rgba(244,174,190,.3)'; c.beginPath(); c.ellipse(0, 0, rx, ry * 0.55, 0, 0, Math.PI * 2); c.stroke(); c.restore();
    }
    var n = total || 51;
    for (var i = 0; i < n; i++) {
      var a = i * 2.399963, z = 1 - 2 * ((i + 0.5) / n), r = Math.sqrt(1 - z * z);
      var x = cx + Math.cos(a) * r * rx, y = cy + z * ry;
      var g = c.createRadialGradient(x, y, 0, x, y, 12);
      g.addColorStop(0, '#fff'); g.addColorStop(.2, colors[i % colors.length]); g.addColorStop(1, 'rgba(50,12,26,0)');
      c.fillStyle = g; c.fillRect(x - 12, y - 12, 24, 24);
    }
    c.fillStyle = '#320c1a'; c.strokeStyle = '#f4aebe'; c.lineWidth = 2;
    c.beginPath(); c.arc(cx, cy, Math.min(w, h) * .085, 0, Math.PI * 2); c.fill(); c.stroke();
    count.textContent = total || 51;
  }
  draw(51);
  window.__pqOrbitPrefetch.then(function (d) { if (d && typeof d.total === 'number') draw(d.total); });
  setTimeout(function () { delete window.__pqOrbitPrefetch; }, 15000);
})();

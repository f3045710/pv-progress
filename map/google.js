/*
 * Google 底圖：直接向 Google 的 Map Tiles API 要圖，不載入 Google 的程式。
 * 金鑰由使用的人自己貼，只存在他的瀏覽器（localStorage），不會進這個 repo。
 *
 * 條款上要守住的事（Google Maps Platform 條款 3.2.3、Map Tiles API 政策）：
 *   - 不能和別家的地圖並排或放在一起，所以只在「單張」用；
 *     路名改用 Google 自己的，不疊國土測繪中心的電子地圖路名。
 *   - 要放 Google Maps 官方標誌（google-maps.svg，不可改圖，高 16 到 19）和 Google 給的圖資來源，不能被蓋住，也要和別家的來源分開。
 *   - 不存圖、不預抓圖。
 *
 * map.js 是打包過的檔，裡面只有幾個地方接到這裡（搜尋 gG 就找得到）。
 */
export const GOOGLE = 'GOOGLE';

const API = 'https://tile.googleapis.com', STORE = 'google-map-tiles-key';
const el = (id) => document.getElementById(id);

let typed = '';
const key = () => { try { return localStorage.getItem(STORE) || typed; } catch { return typed; } };
function keep(k) {
  typed = k;
  try { if (k) localStorage.setItem(STORE, k); else localStorage.removeItem(STORE); } catch { /* 不給存就只用這一次 */ }
  el('gdrop').hidden = !k;
}

/** Google 回的錯誤換成看得懂、知道要改哪裡的話 */
function why(status, body) {
  const e = body?.error || {}, r = (e.details || []).map((d) => d.reason || '').join() + ' ' + (e.message || '');
  if (/API_KEY_INVALID|not valid/i.test(r)) return '這組金鑰不對，請再複製一次，前後不要多空格。';
  if (/REFERRER|referer/i.test(r)) return `金鑰的網站限制沒有放行這一頁。請在金鑰設定的網站清單加上 ${location.origin}/*`;
  if (/API_KEY_SERVICE_BLOCKED|are blocked/i.test(r)) return '金鑰的 API 限制沒有勾 Map Tiles API。';
  if (/SERVICE_DISABLED|has not been used|is disabled/i.test(r)) return '專案還沒啟用 Map Tiles API。剛啟用的話，等幾分鐘再試。';
  if (/billing/i.test(r)) return '專案還沒連到帳單帳戶。';
  if (status === 429) return '今天設定的 Google 用量用完了，明天會恢復。';
  return `Google 沒有接受（${status}）${e.message ? `：${String(e.message).slice(0, 160)}` : ''}`;
}

/** 每一種圖要先換一張通行證，大約兩星期有效。只放在記憶體。 */
const passes = new Map();
function pass(roads) {
  const k = key(), id = `${k}|${roads}`, old = passes.get(id);
  if (old && old.until > Date.now()) return old.p;
  const sharp = devicePixelRatio > 1, entry = { until: Infinity };
  entry.p = (async () => {
    let r;
    try {
      r = await fetch(`${API}/v1/createSession?key=${encodeURIComponent(k)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mapType: 'satellite', language: 'zh-TW', region: 'TW',
          ...(roads && { layerTypes: ['layerRoadmap'] }),
          ...(sharp && { scale: 'scaleFactor2x', highDpi: true }),
        }),
      });
    } catch { throw new Error('連不到 Google，請看網路有沒有通。'); }
    const body = await r.json().catch(() => null);
    if (!r.ok || !body?.session) throw Object.assign(new Error(why(r.status, body)), { key: r.status !== 429 && r.status < 500 });
    entry.until = Number(body.expiry) * 1000 - 6e4 || Date.now() + 36e5;
    return `session=${encodeURIComponent(body.session)}&key=${encodeURIComponent(k)}`;
  })();
  entry.p.catch(() => passes.delete(id));
  passes.set(id, entry);
  return entry.p;
}

/** 給 Leaflet 用的底圖。failed(訊息, 是不是金鑰的問題) 只會叫一次 */
export function googleLayer(L, { pane, roads, failed }) {
  const layer = L.gridLayer({ pane, minZoom: 7, maxZoom: 21, maxNativeZoom: 20, updateWhenZooming: false, keepBuffer: 1 });
  let query = '', good = 0, bad = 0, asked = '', timer = 0, credit = null, gone = false;
  // 先拿通行證，再問這裡最清楚到第幾級（最多等 3 秒），才開始要圖
  const ready = pass(roads).then((q) => { query = q; return Promise.race([ask(), new Promise((ok) => { setTimeout(ok, 3000); })]); });
  ready.catch((e) => { if (!gone) failed(e.message, !!e.key); });

  layer.createTile = (at, done) => {
    const img = document.createElement('img');
    img.alt = '';
    ready.then(() => {
      if (img.gone) return;
      img.onload = () => { good++; done(null, img); };
      img.onerror = () => done(new Error('圖讀不到'), img);
      img.src = `${API}/v1/2dtiles/${at.z}/${at.x}/${at.y}?${query}`;
    }, (e) => done(e, img));
    return img;
  };
  layer.on('tileunload', ({ tile }) => { tile.gone = true; tile.onload = tile.onerror = null; tile.removeAttribute('src'); });
  // 一整個畫面都讀不到：可能是這裡沒有這麼細的圖（ask 會改級數重畫），不然就是用量用完或網路不通
  layer.on('loading', () => { good = bad = 0; });
  layer.on('tileerror', () => { bad++; });
  layer.on('load', async () => {
    if (!query || good || !bad) return;
    asked = '';
    if (!await ask() && !gone) failed('Google 的圖載不進來，可能是今天設定的用量用完了，或網路不通。', false);
  });

  /** 圖資來源會隨位置變，移動停下來再問一次；順便問這裡最清楚到第幾級，級數變了要重畫就回 true */
  async function ask() {
    const map = layer._map;
    if (!map || !query) return;
    const b = map.getBounds(), n = (v) => v.toFixed(5),
      q = `zoom=${Math.min(22, Math.round(map.getZoom()))}&north=${n(b.getNorth())}&south=${n(b.getSouth())}&east=${n(b.getEast())}&west=${n(b.getWest())}`;
    if (q === asked) return;
    asked = q;
    try {
      const r = await fetch(`${API}/tile/v1/viewport?${query}&${q}`);
      if (!r.ok || asked !== q || !layer._map) return;
      const v = await r.json(), c = map.getCenter();
      credit.textContent = v.copyright || '';
      const here = (v.maxZoomRects || v.maxZoomRect || []).filter((z) => c.lat <= z.north && c.lat >= z.south && c.lng <= z.east && c.lng >= z.west);
      const top = Math.min(21, Math.max(0, ...here.map((z) => z.maxZoom)));
      if (top >= 15 && top !== layer.options.maxNativeZoom) {
        const was = layer.options.maxNativeZoom;
        layer.options.maxNativeZoom = top;
        if (map.getZoom() > Math.min(was, top)) { layer.redraw(); return true; }
      }
    } catch { /* 來源問不到時，左下角的 Google Maps 標誌還在 */ }
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(ask, 400); };

  const mark = L.control({ position: 'bottomleft' }), src = L.control({ position: 'bottomright' });
  mark.onAdd = () => { const d = L.DomUtil.create('img', 'gmark'); d.src = 'google-maps.svg'; d.alt = 'Google Maps'; return d; };
  src.onAdd = () => { credit = L.DomUtil.create('div', 'gsrc'); return credit; };
  layer.on('add', () => {
    gone = false; mark.addTo(layer._map); src.addTo(layer._map);
    layer._map.on('moveend', later);
  });
  layer.on('remove', () => { gone = true; clearTimeout(timer); layer._map.off('moveend', later); mark.remove(); src.remove(); });
  return layer;
}

/** 有金鑰就直接用；沒有就打開說明，貼好以後再用 */
let use = () => {};
export function useGoogle(note) {
  if (key() && !note) return use();
  const at = el('ll').textContent.split(', ').join('%2C');
  el('gopen').href = `https://www.google.com/maps/@?api=1&map_action=map&center=${at}&zoom=18&basemap=satellite`;
  say(note);
  el('gk').value = key();
  if (!el('gbox').open) el('gbox').showModal();
}
const say = (t) => { el('gnote').textContent = t || ''; el('gnote').hidden = !t; };

export function setup(fn) {
  use = fn;
  el('gdrop').hidden = !key();
  el('gform').onsubmit = (e) => {
    e.preventDefault();
    const k = el('gk').value.trim();
    if (!/^[\w.-]{30,120}$/.test(k)) return say('這不像 Google 的金鑰。金鑰是一長串英文和數字，中間沒有空格。');
    keep(k);
    el('gbox').close();
    use();
  };
  el('gclose').onclick = () => el('gbox').close();
  el('gdrop').onclick = () => { keep(''); el('gk').value = ''; say('已經從這個瀏覽器移除。'); };
  el('gset').onclick = () => useGoogle(key() ? '這個瀏覽器存著一組金鑰，可以換掉或移除。' : '還沒有貼金鑰。');
}

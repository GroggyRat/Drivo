// The map page shown inside a WebView: MapLibre GL JS with our own style URL
// (MapProvider). No Google or Apple maps. The app sends it markers and lines
// with window.drivo.update(...); taps on clickable markers come back as
// {type: "marker", id} messages.

export function mapHtml(styleUrl: string, centre: [number, number]) {
  return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.css">
<script src="https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.js"></script>
<style>
html,body,#map{margin:0;height:100%;width:100%;background:#dbe7f3;font-family:-apple-system,system-ui,sans-serif}
.mk{display:flex;align-items:center;justify-content:center;font:600 12px -apple-system,system-ui,sans-serif;padding:0;border-radius:999px}
#err{position:absolute;left:8px;right:8px;bottom:8px;background:#fff;border:1px solid #e4e7ec;border-radius:8px;padding:8px;font-size:13px;color:#5d6b82;display:none}
</style></head>
<body><div id="map"></div><div id="err">The map could not load. Check your signal. Directions still work below.</div>
<script>
(function(){
  var post = function(o){ window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(o)); };
  if (!window.maplibregl) { document.getElementById('err').style.display='block'; post({type:'error'}); return; }
  // Fiji crosses the 180 degree meridian: draw -180..-90 as 180..270 so lines do not wrap the world.
  var fl = function(x){ return x < -90 ? x + 360 : x; };
  var STYLE = {
    stop:'background:#2563eb;color:#fff;border:2px solid #fff',
    done:'background:#166534;color:#fff;border:2px solid #fff',
    depot:'background:#0b1f44;color:#fff;border:2px solid #fff;border-radius:6px',
    vehicle:'background:#2563eb;color:#fff;border:3px solid #fff;box-shadow:0 0 0 2px #2563eb',
    selected:'background:#0b0b0c;color:#fff;border:3px solid #fff;box-shadow:0 0 0 2px #0b0b0c',
    alert_hazard:'background:#93370d;color:#fff;border:2px solid #fff;box-shadow:0 0 0 2px #93370d;border-radius:8px',
    alert_police:'background:#1e40af;color:#fff;border:2px solid #fff;box-shadow:0 0 0 2px #1e40af;border-radius:8px',
    alert_camera:'background:#344054;color:#fff;border:2px solid #fff;box-shadow:0 0 0 2px #344054;border-radius:8px'
  };
  var ICON = {
    alert_hazard:'<path d="M12 4 21 20H3z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M12 10v5" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17.6" r="1.1" fill="#fff"/>',
    alert_police:'<path d="M12 3 5 6v5c0 4.6 3 8.3 7 10 4-1.7 7-5.4 7-10V6z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="m9 12 2.2 2.2L15 10.4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    alert_camera:'<rect x="3" y="7" width="18" height="13" rx="2.5" fill="none" stroke="#fff" stroke-width="2"/><path d="M8.5 7 10 4.5h4L15.5 7" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13.5" r="3.2" fill="none" stroke="#fff" stroke-width="2"/>'
  };
  var map = new maplibregl.Map({ container:'map', style:${JSON.stringify(styleUrl)}, center:[${centre[0]},${centre[1]}], zoom:10,
    attributionControl:{compact:true, customAttribution:'© OpenStreetMap contributors'}, renderWorldCopies:true });
  map.on('error', function(e){ if (e && e.error && /style|Failed to fetch/i.test(String(e.error.message))) document.getElementById('err').style.display='block'; });
  var loaded = false, state = { markers:[], lines:[], follow:null, fitKey:null }, shown = [], lastFit = null, lineIds = [];

  function el(m){
    var b = document.createElement('div');
    var icon = ICON[m.kind];
    var size = icon ? 32 : m.kind === 'vehicle' ? 22 : m.text ? 26 : 16;
    b.className = 'mk';
    b.style.cssText += ';' + (STYLE[m.kind] || STYLE.stop) + ';width:' + size + 'px;height:' + size + 'px;z-index:' + (m.kind==='vehicle'||m.kind==='selected' ? 3 : icon ? 1 : 2);
    if (m.text) b.textContent = m.text;
    if (icon) b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24">' + icon + '</svg>';
    if (m.kind === 'vehicle' && m.heading != null) {
      var a = document.createElement('span');
      a.style.cssText = 'position:absolute;top:-9px;left:50%;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:8px solid #2563eb;transform-origin:50% 20px;transform:translateX(-50%) rotate(' + m.heading + 'deg)';
      b.style.position = 'relative';
      b.appendChild(a);
    }
    if (m.clickable) b.addEventListener('click', function(ev){ ev.stopPropagation(); post({type:'marker', id:m.id}); });
    return b;
  }
  function drawMarkers(){
    shown.forEach(function(x){ x.remove(); });
    shown = state.markers.map(function(m){ return new maplibregl.Marker({ element: el(m) }).setLngLat([fl(m.position[0]), m.position[1]]).addTo(map); });
  }
  function drawLines(){
    if (!loaded) return;
    lineIds.forEach(function(id){ if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); });
    lineIds = [];
    state.lines.forEach(function(l){
      if (l.coordinates.length < 2) return;
      var id = 'drivo-line-' + l.id;
      map.addSource(id, { type:'geojson', data:{ type:'Feature', properties:{}, geometry:{ type:'LineString', coordinates:l.coordinates.map(function(p){ return [fl(p[0]), p[1]]; }) } } });
      var paint = { 'line-color': l.color || '#2563eb', 'line-width': l.width || 4, 'line-opacity': l.opacity == null ? 0.9 : l.opacity };
      if (l.dashed) paint['line-dasharray'] = [2, 2];
      map.addLayer({ id:id, type:'line', source:id, layout:{ 'line-join':'round', 'line-cap':'round' }, paint:paint });
      lineIds.push(id);
    });
  }
  function fit(){
    var pts = state.markers.map(function(m){ return m.position; });
    state.lines.forEach(function(l){ pts = pts.concat(l.coordinates); });
    if (!pts.length) return;
    var w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;
    pts.forEach(function(p){ var x = fl(p[0]); w=Math.min(w,x); e=Math.max(e,x); s=Math.min(s,p[1]); n=Math.max(n,p[1]); });
    if (w === e && s === n) map.jumpTo({ center:[w,s], zoom:14 });
    else map.fitBounds([[w,s],[e,n]], { padding:48, maxZoom:15, duration:0 });
  }
  function view(first){
    if (state.follow) {
      var c = [fl(state.follow[0]), state.follow[1]];
      if (first) map.jumpTo({ center:c, zoom:16 });
      else map.easeTo({ center:c, zoom:Math.max(map.getZoom(), 15), duration:800 });
    } else if (first || state.fitKey !== lastFit) fit();
    lastFit = state.fitKey;
  }
  map.on('load', function(){ loaded = true; drawLines(); view(true); post({type:'ready'}); });
  window.drivo = {
    update: function(next){
      var linesChanged = JSON.stringify(next.lines) !== JSON.stringify(state.lines);
      var markersChanged = JSON.stringify(next.markers) !== JSON.stringify(state.markers);
      var wasFollowing = !!state.follow;
      state = next;
      if (markersChanged) drawMarkers();
      if (linesChanged) drawLines();
      if (loaded) view(wasFollowing && !state.follow);
    }
  };
  post({type:'boot'});
})();
</script></body></html>`;
}

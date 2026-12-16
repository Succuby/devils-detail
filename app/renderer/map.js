// The map: MapLibre GL + OpenFreeMap vector tiles, re-coloured by the active colour scheme.
// Pins are one clustered GeoJSON source; the icon shape is the category and the fill the status.
// DDMap.create() makes a map (the main one, and the small maps inside Focus area cards).
(function () {
  const STATUS = [
    ['new', 'Not contacted'],
    ['emailed', 'Emailed'],
    ['replied', 'Replied, unread'],
    ['read', 'Replied, read'],
    ['potential', 'Potential sale'],
    ['notinterested', 'Not interested'],
  ];
  const SHAPES = ['circle', 'square', 'diamond', 'triangle', 'hexagon', 'star'];
  const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
  const ATTRIB = 'Places: <a href="https://www.geonames.org">GeoNames</a> (CC BY 4.0), <a href="https://nominatim.org">Nominatim</a> · Radio: <a href="https://www.radio-browser.info">radio-browser.info</a>';

  function shapePath(ctx, shape, s) {
    const c = s / 2, r = s * 0.36;
    ctx.beginPath();
    if (shape === 'circle') ctx.arc(c, c, r, 0, Math.PI * 2);
    else if (shape === 'square') ctx.rect(c - r * 0.85, c - r * 0.85, r * 1.7, r * 1.7);
    else if (shape === 'diamond') { ctx.moveTo(c, c - r * 1.15); ctx.lineTo(c + r, c); ctx.lineTo(c, c + r * 1.15); ctx.lineTo(c - r, c); }
    else if (shape === 'triangle') { ctx.moveTo(c, c - r * 1.1); ctx.lineTo(c + r * 1.05, c + r * 0.8); ctx.lineTo(c - r * 1.05, c + r * 0.8); }
    else if (shape === 'hexagon') for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i + Math.PI / 6; ctx[i ? 'lineTo' : 'moveTo'](c + r * Math.cos(a), c + r * Math.sin(a)); }
    else if (shape === 'star') for (let i = 0; i < 10; i++) { const a = Math.PI / 5 * i - Math.PI / 2, rr = i % 2 ? r * 0.48 : r * 1.12; ctx[i ? 'lineTo' : 'moveTo'](c + rr * Math.cos(a), c + rr * Math.sin(a)); }
    ctx.closePath();
  }
  function shapeImage(shape, s = 40) {
    const cv = document.createElement('canvas'); cv.width = cv.height = s;
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; shapePath(ctx, shape, s); ctx.fill();
    return ctx.getImageData(0, 0, s, s);
  }
  function shapeSwatch(shape, color = '#7dffa6', s = 18) {
    const cv = document.createElement('canvas'); cv.width = cv.height = s * 2; cv.style.width = cv.style.height = s + 'px';
    const ctx = cv.getContext('2d'); ctx.scale(2, 2); ctx.fillStyle = color; ctx.strokeStyle = 'rgba(0,0,0,.6)'; shapePath(ctx, shape, s); ctx.fill(); ctx.stroke();
    return cv;
  }
  // Small clock badge for pins with a scheduled outreach.
  function clockImage(s = 32) {
    const cv = document.createElement('canvas'); cv.width = cv.height = s;
    const x = cv.getContext('2d'), c = s / 2;
    x.fillStyle = '#111'; x.beginPath(); x.arc(c, c, c - 1, 0, 7); x.fill();
    x.strokeStyle = '#fff'; x.lineWidth = 2.4; x.beginPath(); x.arc(c, c, c - 5, 0, 7); x.stroke();
    x.beginPath(); x.moveTo(c, c); x.lineTo(c, c - 8); x.moveTo(c, c); x.lineTo(c + 6, c + 2); x.stroke();
    return x.getImageData(0, 0, s, s);
  }
  // Radio tower: mast with two wave arcs (SDF, coloured by the scheme).
  function towerImage(s = 40) {
    const cv = document.createElement('canvas'); cv.width = cv.height = s;
    const x = cv.getContext('2d'); x.strokeStyle = '#fff'; x.fillStyle = '#fff'; x.lineWidth = 2.6; x.lineCap = 'round';
    x.beginPath(); x.moveTo(s / 2, s * 0.38); x.lineTo(s * 0.33, s * 0.92); x.moveTo(s / 2, s * 0.38); x.lineTo(s * 0.67, s * 0.92); x.moveTo(s * 0.39, s * 0.7); x.lineTo(s * 0.61, s * 0.7); x.stroke();
    x.beginPath(); x.arc(s / 2, s * 0.32, s * 0.07, 0, 7); x.fill();
    for (const r of [0.16, 0.27]) { x.beginPath(); x.arc(s / 2, s * 0.32, s * r, -Math.PI * 0.85, -Math.PI * 0.15); x.stroke(); }
    return x.getImageData(0, 0, s, s);
  }
  function graticule(step = 15) {
    const f = [];
    for (let lon = -180; lon <= 180; lon += step) f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: Array.from({ length: 33 }, (_, i) => [lon, -80 + i * 5]) } });
    for (let lat = -75; lat <= 75; lat += step) f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: Array.from({ length: 73 }, (_, i) => [-180 + i * 5, lat]) } });
    return { type: 'FeatureCollection', features: f };
  }

  function create(el, opts = {}) {
    const handlers = opts;
    let scheme = opts.scheme || (window.Schemes && Schemes.current()) || null;
    let statusColors = opts.statusColors || null;
    let pendingData = null, pendingRadio = null, ready = false, placing = null;
    const v = opts.view || { center: [15, 50], zoom: 3.4 };
    const map = new maplibregl.Map({
      container: el, style: STYLE_URL, center: v.center, zoom: v.zoom, attributionControl: opts.mini ? false : { compact: true, customAttribution: ATTRIB },
      renderWorldCopies: true, dragRotate: false, pitchWithRotate: false, maxPitch: 0, preserveDrawingBuffer: !!opts.preserve,
    });
    map.touchZoomRotate.disableRotation();
    if (!opts.mini) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

    const colorOf = k => (statusColors && statusColors[k]) || (scheme && scheme.status[k]) || '#3b82f6';
    function statusExpr() { const e = ['match', ['get', 'status']]; for (const [k] of STATUS) e.push(k, colorOf(k)); e.push(colorOf('new')); return e; }

    function applyScheme(s) {
      if (s) scheme = s;
      if (!scheme || !map.getStyle()) return;
      const t = scheme.map;
      for (const l of map.getStyle().layers) {
        const id = l.id;
        if (id.startsWith('dd-')) continue;
        try {
          if (l.type === 'background') map.setPaintProperty(id, 'background-color', t.land);
          else if (l.type === 'fill') {
            if (id === 'water') map.setPaintProperty(id, 'fill-color', t.water);
            else if (id === 'building') { map.setPaintProperty(id, 'fill-color', t.building); map.setPaintProperty(id, 'fill-outline-color', t.road); }
            else if (/landcover|landuse|park|wood|aeroway|pier/.test(id)) { map.setPaintProperty(id, 'fill-color', t.landAlt); map.setPaintProperty(id, 'fill-opacity', 0.6); }
            else map.setPaintProperty(id, 'fill-color', t.land);
          } else if (l.type === 'line') {
            if (/boundary_country/.test(id)) { map.setPaintProperty(id, 'line-color', t.border); map.setPaintProperty(id, 'line-opacity', 0.8); }
            else if (/boundary/.test(id)) { map.setPaintProperty(id, 'line-color', t.border); map.setPaintProperty(id, 'line-opacity', 0.32); }
            else if (/waterway/.test(id)) map.setPaintProperty(id, 'line-color', t.water === t.land ? t.grid : t.water);
            else if (/motorway|major/.test(id)) map.setPaintProperty(id, 'line-color', t.roadMajor);
            else map.setPaintProperty(id, 'line-color', t.road);
          } else if (l.type === 'symbol') {
            if (map.getLayoutProperty(id, 'text-field') !== undefined) {
              map.setPaintProperty(id, 'text-color', /water/.test(id) ? t.grid : t.label);
              map.setPaintProperty(id, 'text-halo-color', t.halo);
              map.setPaintProperty(id, 'text-halo-width', 1.2);
            }
            if (/oneway/.test(id)) map.setLayoutProperty(id, 'visibility', 'none');
            if (/^place_|water_name/.test(id)) map.setLayoutProperty(id, 'text-field', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']]);
          }
        } catch { /* layer without that property */ }
      }
      const set = (id, p, v) => { if (map.getLayer(id)) map.setPaintProperty(id, p, v); };
      set('dd-glow', 'line-color', t.glow); set('dd-grid', 'line-color', t.grid);
      set('dd-cluster-glow', 'circle-color', t.glow); set('dd-cluster', 'circle-stroke-color', t.glow); set('dd-cluster', 'circle-color', t.cluster || 'rgba(2,24,10,0.92)');
      set('dd-cluster-count', 'text-color', t.clusterText || '#d6ffe1');
      set('dd-pin-label', 'text-color', t.label); set('dd-pin-label', 'text-halo-color', t.halo);
      set('dd-radio', 'icon-color', t.radio || t.glow); set('dd-radio-n', 'text-color', t.label); set('dd-radio-n', 'text-halo-color', t.halo);
      set('dd-pin', 'icon-color', statusExpr());
    }
    function setStatusColors(c) { statusColors = c; if (map.getLayer('dd-pin')) map.setPaintProperty('dd-pin', 'icon-color', statusExpr()); }

    function addOwnLayers() {
      const t = scheme ? scheme.map : { grid: '#0e5a26', glow: '#39ff7a', label: '#7dffa6', halo: '#010604' };
      map.addSource('dd-grid', { type: 'geojson', data: graticule() });
      const firstSymbol = map.getStyle().layers.find(l => l.type === 'symbol');
      map.addLayer({ id: 'dd-grid', type: 'line', source: 'dd-grid', layout: { visibility: opts.grid === false ? 'none' : 'visible' }, paint: { 'line-color': t.grid, 'line-opacity': 0.55, 'line-width': 0.7, 'line-dasharray': [2, 3] } }, firstSymbol && firstSymbol.id);
      map.addLayer({ id: 'dd-glow', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': t.glow, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 3, 6, 6], 'line-blur': ['interpolate', ['linear'], ['zoom'], 1, 3, 6, 6], 'line-opacity': 0.28 } }, 'boundary_state');
      SHAPES.forEach(s => map.addImage('dd-' + s, shapeImage(s), { sdf: true, pixelRatio: 2 }));
      map.addImage('dd-clock', clockImage(), { pixelRatio: 2 });
      map.addImage('dd-tower', towerImage(), { sdf: true, pixelRatio: 2 });

      // Radio towers sit under the company pins.
      map.addSource('dd-radio', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 34, clusterMaxZoom: 9, clusterProperties: { n: ['+', ['get', 'n']] } });
      map.addLayer({ id: 'dd-radio', type: 'symbol', source: 'dd-radio', layout: { 'icon-image': 'dd-tower', 'icon-size': ['case', ['has', 'point_count'], 1.05, 0.85], 'icon-allow-overlap': true, visibility: 'none' }, paint: { 'icon-color': t.radio || t.glow, 'icon-opacity': ['case', ['==', ['get', 'playing'], 1], 1, 0.7], 'icon-halo-color': 'rgba(0,0,0,.8)', 'icon-halo-width': 1 } });
      map.addLayer({ id: 'dd-radio-n', type: 'symbol', source: 'dd-radio', filter: ['has', 'point_count'], layout: { 'text-field': ['to-string', ['get', 'n']], 'text-font': ['Noto Sans Regular'], 'text-size': 9, 'text-offset': [0, 1.3], 'text-allow-overlap': true, visibility: 'none' }, paint: { 'text-color': t.label, 'text-halo-color': t.halo, 'text-halo-width': 1 } });

      map.addSource('dd-co', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 46, clusterMaxZoom: 13 });
      map.addLayer({ id: 'dd-cluster-glow', type: 'circle', source: 'dd-co', filter: ['has', 'point_count'],
        paint: { 'circle-color': t.glow, 'circle-opacity': 0.18, 'circle-blur': 0.8, 'circle-radius': ['step', ['get', 'point_count'], 22, 50, 28, 500, 36, 2000, 44] } });
      map.addLayer({ id: 'dd-cluster', type: 'circle', source: 'dd-co', filter: ['has', 'point_count'],
        paint: { 'circle-color': t.cluster || 'rgba(2,24,10,0.92)', 'circle-stroke-color': t.glow, 'circle-stroke-width': 1.5, 'circle-radius': ['step', ['get', 'point_count'], 13, 50, 17, 500, 22, 2000, 27] } });
      map.addLayer({ id: 'dd-cluster-count', type: 'symbol', source: 'dd-co', filter: ['has', 'point_count'],
        layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true }, paint: { 'text-color': t.clusterText || '#d6ffe1' } });
      map.addLayer({ id: 'dd-pin', type: 'symbol', source: 'dd-co', filter: ['!', ['has', 'point_count']],
        layout: { 'icon-image': ['concat', 'dd-', ['get', 'shape']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 12, 1.1, 16, 1.4], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        paint: { 'icon-color': statusExpr(), 'icon-halo-color': 'rgba(0,0,0,0.85)', 'icon-halo-width': 1.4 } });
      map.addLayer({ id: 'dd-pin-sched', type: 'symbol', source: 'dd-co', filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'sched'], 1]],
        layout: { 'icon-image': 'dd-clock', 'icon-size': 0.55, 'icon-offset': [16, -16], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
      map.addLayer({ id: 'dd-pin-label', type: 'symbol', source: 'dd-co', filter: ['!', ['has', 'point_count']], minzoom: 14,
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 10, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-optional': true },
        paint: { 'text-color': t.label, 'text-halo-color': t.halo, 'text-halo-width': 1.2 } });
    }

    map.on('load', () => {
      addOwnLayers();
      applyScheme();
      ready = true;
      if (pendingData) { setData(pendingData); pendingData = null; }
      if (pendingRadio) { setRadio(pendingRadio); pendingRadio = null; }
      handlers.onReady && handlers.onReady();
    });
    map.on('error', e => console.warn('map error', e && e.error && e.error.message));
    map.on('mousemove', e => handlers.onCursor && handlers.onCursor(e.lngLat));
    map.on('moveend', () => handlers.onView && handlers.onView({ center: map.getCenter().toArray(), zoom: map.getZoom() }));
    map.on('click', 'dd-cluster', async e => {
      if (placing) return;
      e.originalEvent.ddHandled = true;
      const f = e.features[0];
      const src = map.getSource('dd-co');
      if (map.getZoom() >= 12) {
        const leaves = await src.getClusterLeaves(f.properties.cluster_id, 300, 0);
        handlers.onList && handlers.onList(leaves.map(l => l.properties.id), f.geometry.coordinates);
        return;
      }
      const z = await src.getClusterExpansionZoom(f.properties.cluster_id);
      map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(z + 0.3, 17) });
    });
    map.on('click', 'dd-pin', e => { if (!placing) { e.originalEvent.ddHandled = true; handlers.onPick && handlers.onPick(e.features[0].properties.id, e.lngLat); } });
    map.on('click', 'dd-radio', async e => {
      if (placing || e.originalEvent.ddHandled) return;
      if (map.queryRenderedFeatures(e.point, { layers: ['dd-pin', 'dd-cluster'] }).length) return;
      e.originalEvent.ddHandled = true;
      const r = e.features[0];
      if (r.properties.cluster) {
        const leaves = await map.getSource('dd-radio').getClusterLeaves(r.properties.cluster_id, 500, 0);
        handlers.onRadio && handlers.onRadio(leaves.flatMap(l => JSON.parse(l.properties.ids)), r.geometry.coordinates);
      } else handlers.onRadio && handlers.onRadio(JSON.parse(r.properties.ids), r.geometry.coordinates);
    });
    map.on('contextmenu', e => {
      const hit = map.queryRenderedFeatures(e.point, { layers: ['dd-pin'] });
      if (hit.length) { e.preventDefault(); handlers.onCard && handlers.onCard(hit[0].properties.id, e.lngLat, e.point); return; }
      handlers.onMenu && handlers.onMenu(e.lngLat, e.point);
    });
    map.on('click', e => {
      if (placing) { const cb = placing; placing = null; map.getCanvas().style.cursor = ''; cb(e.lngLat, e.point); return; }
      if (!e.originalEvent.ddHandled) handlers.onMapClick && handlers.onMapClick(e.lngLat, e.point);
    });
    for (const id of ['dd-pin', 'dd-cluster', 'dd-radio']) {
      map.on('mouseenter', id, () => { if (!placing) map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, () => { if (!placing) map.getCanvas().style.cursor = ''; });
    }

    function setData(fc) { if (!ready) { pendingData = fc; return; } map.getSource('dd-co').setData(fc); }
    function setRadio(fc) { if (!ready) { pendingRadio = fc; return; } map.getSource('dd-radio').setData(fc); }
    function showRadio(on) { for (const id of ['dd-radio', 'dd-radio-n']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }
    function setGrid(on) { if (map.getLayer('dd-grid')) map.setLayoutProperty('dd-grid', 'visibility', on ? 'visible' : 'none'); }
    function world() { map.flyTo({ center: [12, 30], zoom: 1.6, speed: 1.2 }); }
    function flyTo(lon, lat, zoom = 13, o = {}) { map.flyTo({ center: [lon, lat], zoom, speed: 1.4, curve: 1.5, ...o }); }
    function fit(bounds, o = {}) { map.fitBounds(bounds, { padding: 60, maxZoom: 13, duration: 900, ...o }); }
    function popup(lngLat, html, onOpen) {
      const p = new maplibregl.Popup({ closeButton: true, maxWidth: '340px', offset: 10 }).setLngLat(lngLat).setHTML(html).addTo(map);
      onOpen && onOpen(p.getElement());
      return p;
    }
    function pickPoint(cb, cursor = 'crosshair') { placing = cb; map.getCanvas().style.cursor = cursor; }
    function cancelPick() { placing = null; map.getCanvas().style.cursor = ''; }

    return { map, setData, setRadio, showRadio, applyScheme, setStatusColors, setGrid, world, flyTo, fit, popup, pickPoint, cancelPick, get ready() { return ready; } };
  }

  // The main map: DDMap.init(el, opts) once, then DDMap.flyTo(...) etc.
  const DDMap = { create, shapeSwatch, shapePath, STATUS, SHAPES, main: null };
  DDMap.init = (el, opts) => {
    const m = create(el, { ...opts, preserve: true });
    DDMap.main = m;
    for (const k of Object.keys(m)) if (typeof m[k] === 'function') DDMap[k] = m[k];
    Object.defineProperty(DDMap, 'map', { get: () => m.map, configurable: true });
    return m.map;
  };
  window.DDMap = DDMap;
})();

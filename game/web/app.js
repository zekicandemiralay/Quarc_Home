import { FlatMap, roomColour } from './map2d.js'

const $ = (id) => document.getElementById(id)
const key = new URLSearchParams(location.search).get('key') || ''
async function api(path, body) {
  const res = await fetch(`/api/${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-key': key }, body: body && JSON.stringify(body) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `error ${res.status}`)
  return res.json()
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const unb64 = (s) => Uint8Array.from(atob(s || ''), (c) => c.charCodeAt(0))
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '')
const when = (t) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const ICONS = {
  play: '<path d="M8 5l11 7-11 7z"/>', pause: '<path d="M8 5v14M16 5v14"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  home: '<path d="M4 11l8-7 8 7M6 10v10h12V10"/>', bell: '<path d="M6 17v-6a6 6 0 0 1 12 0v6M4 17h16M10 21h4"/>',
  clean: '<path d="M15 3l-4 9M7 12h9l2 9H4zM9 17v4M13 17v4"/>', map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14"/>',
  drive: '<rect x="2" y="7" width="20" height="11" rx="5.5"/><path d="M8 10v5M5.5 12.5h5M16 11h.01M18 14h.01"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.5"/>',
}
const icon = (name) => `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`
const SUCTION = ['Silent', 'Basic', 'Strong', 'Max'], WATER = ['Low', 'Medium', 'High']
const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

let S = null, live = null, liveRev = -1, atlasRev = -1, doc = null
let library = { maps: [], types: [], furniture: {}, active: null }
let tab = 'clean', view = '2d', viewBefore = null, camera = 'chase', solid = null
let how = 'all', chosen = [], areas = [], spot = null
let tool = 'look', picked = new Set(), furnitureKind = 'sofa', paintRoom = 0
let trail = [], covered = new Set()
let runKind = null

// ── The map ──────────────────────────────────────────────────────────────
const flat = new FlatMap($('flat'), {
  room(id, at) {
    if (tab === 'map') {
      if (tool === 'merge') { if (!id) return; picked.has(id) ? picked.delete(id) : picked.add(id); while (picked.size > 2) picked.delete(picked.values().next().value); render() }
      else if (id && tool === 'look') roomSheet(id)
    } else if (tab === 'clean' && id && doc) {
      if (how !== 'rooms') { how = 'rooms'; chosen = [] }
      chosen = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]
      render()
    }
    redraw()
  },
  item(item, at) { if (tab === 'map') itemSheet(item); else this.room(flat.roomAt(at), at) },
  erase(item) { edit('erase', { item: item.id }) },
  line(kind, a, b) { edit(kind, { a, b }) },
  rect(kind, a, b) {
    if (kind !== 'area') return edit(kind, { a, b })
    areas.push({ x0: Math.round(Math.min(a.x, b.x)), y0: Math.round(Math.min(a.y, b.y)), x1: Math.round(Math.max(a.x, b.x)), y1: Math.round(Math.max(a.y, b.y)) })
    render(); redraw()
  },
  paint(points) { edit('paint', { room: paintRoom, points }) },
  place(at) { edit('furniture', { type: furnitureKind, at }) },
  moveItem(item, at) { edit('change', { item: item.id, at }) },
  spot(at) { spot = { x: Math.round(at.x), y: Math.round(at.y) }; render(); redraw() },
  unfollow() { showCamera() },
})

const decode = (m, key, extra = {}) => m && { ...m, ...extra, key, grid: unb64(m.grid), labels: m.labels ? unb64(m.labels) : null }

function shownMap() {
  const mapping = S?.run?.kind === 'mapping'
  if (mapping) return live
  if (!doc) return live
  return { ...doc, path: live?.path }
}

// The robot's place, in the coordinates of the map on screen.
function onMap(p, map) {
  const from = live?.dock, to = map?.dock
  if (!p || !from || !to || map === live || (from.x === to.x && from.y === to.y && from.heading === to.heading)) return p
  const turn = ((to.heading - from.heading) * Math.PI) / 180, dx = p.x - from.x, dy = p.y - from.y
  return { x: to.x + dx * Math.cos(turn) - dy * Math.sin(turn), y: to.y + dx * Math.sin(turn) + dy * Math.cos(turn), heading: p.heading + to.heading - from.heading }
}

function redraw() {
  const map = shownMap()
  const cleanTab = tab === 'clean'
  const scene = {
    map, robot: onMap(S?.pose, map), estimated: S?.estimated, trail: tab === 'drive' ? trail : [],
    selected: cleanTab && how === 'rooms' ? new Set(chosen) : tab === 'map' && tool === 'merge' ? picked : null,
    order: cleanTab && how === 'rooms' ? chosen : null,
    areas: cleanTab && how === 'area' ? areas : [], spot: cleanTab && how === 'spot' ? spot : null,
    tool: tab === 'map' ? (tool === 'merge' ? 'look' : tool) : cleanTab && how === 'area' ? 'area' : cleanTab && how === 'spot' ? 'spot' : 'look',
    cleaning: S && ['cleaning', 'mopping'].includes(S.status),
    light: !S ? null : S.fault ? '#ff5d55' : S.charging ? '#3cd264' : '#4cc3ff',
  }
  if (view === '2d') flat.set(scene)
  else solid?.set(scene)
  // While mapping, the map grows: keep all of it in sight.
  const shape = map && map === live ? `${map.left},${map.top},${map.w},${map.h}` : ''
  if (shape && shape !== liveShape && !flat.follow) flat.fit()
  liveShape = shape
  showHint()
}
const HINTS = {
  'clean:rooms': 'Tap rooms in the order to clean them', 'clean:area': 'Drag to draw the area', 'clean:spot': 'Tap the spot',
  'map:split': 'Draw a line across a room to cut it', 'map:merge': 'Tap two rooms', 'map:paint': 'Brush over the floor to give it to the room',
  'map:noGo': 'Drag a box the robot must stay out of', 'map:noMop': 'Drag a box it must not mop', 'map:wall': 'Draw a line it must not cross',
  'map:door': 'Draw a line across a doorway', 'map:furniture': 'Tap to place; drag to move', 'map:erase': 'Tap a zone, door or piece to remove it',
}
function showHint() {
  const hint = !doc && !live && tab !== 'drive' ? 'No map yet: Map → Map my home' : HINTS[`${tab}:${tab === 'clean' ? how : tool}`]
  $('hint').textContent = hint ?? ''
  $('hint').hidden = !hint
}
let liveShape = ''

async function show(next) {
  view = next
  if (view === '3d' && !solid) {
    try {
      const { SolidMap } = await import('./view3d.js')
      solid ??= new SolidMap($('solid'))
      solid.on = { free() { camera = 'free'; solid.mode = 'free'; showCamera() } }
      solid.mode = camera
    } catch (e) { view = '2d'; say('3D does not work on this device: ' + e.message, 'warn') }
  }
  $('flat').hidden = view !== '2d'
  $('solid').hidden = view !== '3d'
  for (const b of $('views').children) b.classList.toggle('on', b.dataset.view === view)
  showCamera()
  redraw()
}
function showCamera() {
  $('cam').textContent = view === '2d' ? (flat.follow ? 'Following' : 'Follow') : { chase: 'Behind robot', free: 'Free camera', top: 'From above' }[camera]
  $('cam').classList.toggle('on', view === '2d' && flat.follow)
}
$('cam').onclick = () => {
  if (view === '2d') { flat.follow = !flat.follow; if (!flat.follow) flat.fit() }
  else { camera = { chase: 'free', free: 'top', top: 'chase' }[camera]; solid.mode = camera }
  showCamera()
}
for (const b of $('views').children) b.onclick = () => show(b.dataset.view)

let before = performance.now()
function frame(t) {
  requestAnimationFrame(frame)
  const seconds = Math.min(0.1, (t - before) / 1000)
  before = t
  if (view === '2d') flat.draw()
  else solid?.draw(seconds)
}
requestAnimationFrame(frame)

// ── Talking to the computer ──────────────────────────────────────────────
async function loadLibrary() {
  library = await api('maps')
  doc = library.active ? decode(await api(`maps/${library.active}`), `${library.active}:${Date.now()}`) : null
  const ids = new Set(doc?.rooms.map((r) => r.id))
  chosen = chosen.filter((id) => ids.has(id))
  picked = new Set([...picked].filter((id) => ids.has(id)))
  render()
}

async function poll() {
  try {
    const s = await api(`state?live=${liveRev}`)
    S = s
    if (s.liveRev !== liveRev) { liveRev = s.liveRev; live = s.live ? decode(s.live, `live:${s.liveRev}`, { id: 'live', rooms: [] }) : null }
    if (s.atlasRev !== atlasRev) { atlasRev = s.atlasRev; await loadLibrary() }
    if ((s.run?.kind ?? null) !== runKind) { runKind = s.run?.kind ?? null; render() }
    track()
    showStatus()
    showNotice()
    redraw()
  } catch (e) {
    $('status').textContent = 'Not connected'
    $('sub').textContent = e.message === 'wrong key' ? 'Open the address the program printed.' : 'Is the app still running on the computer?'
    $('dot').style.background = 'var(--red)'
  }
  setTimeout(poll, document.hidden ? 2500 : 400)
}

function showStatus() {
  const s = S
  const mapping = s.run?.kind === 'mapping'
  $('status').textContent = mapping && s.status === 'cleaning' ? 'Mapping' : cap(s.status)
  $('sub').textContent = s.run ? `${cap(s.run.kind)} · ${Math.floor(s.run.seconds / 60)}:${String(s.run.seconds % 60).padStart(2, '0')} · ${mapping ? `${s.run.mapped} m² seen` : `${s.area ?? 0} m² cleaned`}`
    : s.fault ? cap(s.faultText) : s.error ? cap(s.error) : s.worn[0] ?? doc?.name ?? 'No map yet'
  $('dot').style.background = s.fault || s.error ? 'var(--red)' : s.run ? 'var(--blue)' : s.status === 'going home' ? 'var(--amber)' : 'var(--green)'
  $('battery').innerHTML = s.battery == null ? '' : `${s.charging ? '⚡' : ''}<span class="cell"><i style="width:${s.battery}%;background:${s.battery < 20 ? 'var(--red)' : 'var(--green)'}"></i></span>${s.battery}%`
  const go = s.status === 'paused' ? 'Resume' : how === 'rooms' && chosen.length ? `${chosen.length} room${chosen.length > 1 ? 's' : ''}`
    : how === 'area' && areas.length ? 'Area' : how === 'spot' && spot ? 'Spot' : 'Clean all'
  label('go', 'play', go)
}
const labels = {}
function label(id, name, text) {
  if (labels[id] === text) return
  labels[id] = text
  $(id).innerHTML = icon(name) + `<span>${text}</span>`
}
label('pause', 'pause', 'Pause'); label('stop', 'stop', 'Stop'); label('home', 'home', 'Go home'); label('find', 'bell', 'Find'); label('go', 'play', 'Clean all')
for (const b of $('tabs').children) b.innerHTML = icon(b.dataset.tab) + cap(b.dataset.tab)

// ── Messages ─────────────────────────────────────────────────────────────
const seen = new Set()
let alertTimer
function say(text, level = 'info', ms = 6000) {
  const a = $('alert')
  a.textContent = text
  a.className = level
  a.hidden = false
  clearTimeout(alertTimer)
  if (ms) alertTimer = setTimeout(() => { a.hidden = true }, ms)
}
$('alert').onclick = () => { $('alert').hidden = true }
function showNotice() {
  for (const n of S.notices) {
    if (seen.has(n.id)) continue
    seen.add(n.id)
    if (Date.now() - n.time < 120000) say(n.text, n.level, n.level === 'info' ? 8000 : n.level === 'good' ? 12000 : 0)
  }
}
const oops = (e) => say(cap(e.message), 'bad')

// ── Sheets ───────────────────────────────────────────────────────────────
let sheetClosed = null
function sheet(title, html, handlers = {}) {
  closeSheet()
  $('box').innerHTML = `<h2><span>${esc(title)}</span><button data-do="close">Close</button></h2>${html}`
  $('sheet').hidden = false
  $('box').onclick = (e) => {
    const b = e.target.closest('[data-do]')
    if (!b) return
    if (b.dataset.do === 'close') return closeSheet()
    handlers[b.dataset.do]?.(b.dataset.arg, b)
  }
  $('box').onchange = (e) => { if (e.target.dataset.change) handlers[e.target.dataset.change]?.(e.target) }
}
function closeSheet() {
  $('sheet').hidden = true
  const then = sheetClosed
  sheetClosed = null
  then?.()
}
$('sheet').onclick = (e) => { if (e.target === $('sheet')) closeSheet() }
function ask(title, text, yes, danger = false) {
  return new Promise((done) => {
    let answer = false
    sheet(title, `<p>${esc(text)}</p><div class="stack"><button class="wide ${danger ? 'danger' : 'primary'}" data-do="yes">${esc(yes)}</button><button class="wide" data-do="close">Cancel</button></div>`,
      { yes: () => { answer = true; closeSheet() } })
    sheetClosed = () => done(answer)
  })
}
const seg = (name, values, current, action) => `<div class="seg" role="group" aria-label="${name}">${values.map(([v, t]) => `<button data-do="${action}" data-arg="${v}" class="${v === current ? 'on' : ''}">${t}</button>`).join('')}</div>`

// ── Cleaning ─────────────────────────────────────────────────────────────
async function task(what, extra = {}) {
  try { await api('task', { what, ...extra }) } catch (e) { oops(e) }
}
function start() {
  if (S?.status === 'paused') return task('resume')
  if (how === 'rooms') {
    if (!doc || !chosen.length) return say('Choose one or more rooms first.', 'warn')
    return task('rooms', { map: doc.id, rooms: chosen })
  }
  if (how === 'area') {
    if (!areas.length) return say('Drag on the map to draw an area first.', 'warn')
    return task('zones', { map: doc?.id, zones: areas, repeats: passes })
  }
  if (how === 'spot') {
    if (!spot) return say('Tap the map where it should clean.', 'warn')
    return task('spot', { map: doc?.id, at: spot, repeats: passes })
  }
  return task('all')
}
let passes = 1
async function ending() {
  if (S?.run?.kind !== 'mapping') return true
  return ask('End the mapping?', 'The robot only keeps a map from a run it finishes by itself. If you end it now, the app keeps what was seen, but the robot will not have the map.', 'End it anyway', true)
}
$('go').onclick = start
$('pause').onclick = () => task('pause')
$('stop').onclick = async () => { if (await ending()) { release(); task('stop') } }
$('home').onclick = async () => { if (await ending()) { release(); task('home') } }
$('find').onclick = () => task('locate')

// ── The panel under (or beside) the map ──────────────────────────────────
const roomRow = (r, extra = '', cls = '') => `<div class="item ${cls}" data-do="room" data-arg="${r.id}">
  <span class="swatch" style="background:${roomColour(r.id)}"></span><div class="grow">${esc(r.name)}<div class="dim">${r.area} m² · ${esc(r.type)}</div></div>${extra}</div>`

const PANELS = {
  clean() {
    const rooms = doc?.rooms ?? []
    let body = ''
    if (how === 'all') body = `<p class="dim">The whole home, the robot's own way.</p>`
    if (how === 'rooms') body = !doc ? `<p class="dim">Rooms come with a map. Open the Map tab and choose Map my home.</p>`
      : `<div class="stack">${rooms.map((r) => roomRow(r, chosen.includes(r.id) ? `<span class="badge">${chosen.indexOf(r.id) + 1}</span>` : '', chosen.includes(r.id) ? 'on' : '')).join('')}</div>`
    if (how === 'area') body = `<p class="dim">${areas.length ? `${areas.length} area${areas.length > 1 ? 's' : ''} drawn.` : 'Drag on the map to draw where to clean.'}</p>${areas.length ? '<button data-do="clearAreas">Clear areas</button>' : ''}`
    if (how === 'spot') body = `<p class="dim">${spot ? 'A square of 1.2 m around the spot.' : 'Tap the map where it should clean.'}</p>`
    const strength = how === 'rooms'
      ? (chosen.length ? '<p class="dim">Each room uses its own settings. Change them in the Map tab, by tapping a room.</p>' : '')
      : `<h3>Suction</h3>${seg('Suction', SUCTION.map((n, i) => [i, n]), S?.suction, 'suction')}
         <h3>Water</h3>${seg('Water', WATER.map((n, i) => [i + 1, n]), S?.water, 'water')}
         ${how === 'all' ? '' : `<h3>Passes</h3>${seg('Passes', [[1, 'Once'], [2, 'Twice'], [3, '3 times']], passes, 'passes')}`}`
    return `<h3>What to clean</h3>${seg('What', [['all', 'Home'], ['rooms', 'Rooms'], ['area', 'Area'], ['spot', 'Spot']], how, 'how')}<div class="stack">${body}</div>${strength}`
  },

  map() {
    const options = library.maps.map((m) => `<option value="${m.id}" ${m.id === library.active ? 'selected' : ''}>${esc(m.name)} · ${m.area} m²</option>`).join('')
    const mapping = S?.run?.kind === 'mapping'
    let html = `<div class="row spread" style="margin-top:8px"><select class="grow" data-change="pickMap" ${options ? '' : 'disabled'}>${options || '<option>No map yet</option>'}</select><button data-do="menu">⋯</button></div>
      <div class="stack"><button class="wide primary" data-do="wizard" ${mapping ? 'disabled' : ''}>${mapping ? 'Mapping now…' : 'Map my home'}</button></div>`
    if (!doc) return html + `<p class="dim" style="margin-top:8px">The app keeps every map here: several homes or floors, earlier versions, rooms, zones, doors and furniture. You can also make one from a past run under More → History.</p>`
    const tools = [['look', 'Look'], ['split', 'Split'], ['merge', 'Merge'], ['paint', 'Paint'], ['noGo', 'No-go'], ['noMop', 'No-mop'], ['wall', 'Wall'], ['door', 'Door'], ['furniture', 'Furniture'], ['erase', 'Erase']]
    html += `<h3>Edit</h3><div class="row">${tools.map(([v, t]) => `<button class="chip ${tool === v ? 'on' : ''}" data-do="tool" data-arg="${v}">${t}</button>`).join('')}</div>`
    if (tool === 'furniture') html += `<div class="row" style="margin-top:8px">${Object.keys(library.furniture).map((k) => `<button class="chip ${furnitureKind === k ? 'on' : ''}" data-do="kind" data-arg="${k}">${k}</button>`).join('')}</div>`
    if (tool === 'paint') html += `<div class="row" style="margin-top:8px"><button class="chip ${paintRoom === 0 ? 'on' : ''}" data-do="brush" data-arg="0">New room</button>${doc.rooms.map((r) => `<button class="chip ${paintRoom === r.id ? 'on' : ''}" data-do="brush" data-arg="${r.id}"><span class="swatch" style="display:inline-block;background:${roomColour(r.id)}"></span> ${esc(r.name)}</button>`).join('')}</div>`
    if (tool === 'merge') html += `<div class="stack"><button class="wide primary" data-do="merge" ${picked.size === 2 ? '' : 'disabled'}>Merge the two rooms</button></div>`
    html += `<h3>Rooms (${doc.rooms.length})</h3><div class="stack">${doc.rooms.map((r) => roomRow(r, '', picked.has(r.id) && tool === 'merge' ? 'on' : '')).join('')}</div>
      <h3>This map</h3><div class="row">
        <button class="chip" data-do="auto">Separate rooms again</button>
        <button class="chip" data-do="update">Add what the robot sees</button>
        <button class="chip" data-do="versions">Earlier versions</button>
        <button class="chip" data-do="send">Send zones to robot</button></div>`
    return html
  },

  drive() {
    return `<h3>Mode</h3>${seg('Mode', [['toy', 'Toy car'], ['clean', 'Cleaning']], S?.mode, 'mode')}
      <h3>Speed</h3>${seg('Speed', [['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']], S?.speed, 'speed')}
      <p class="dim" style="margin-top:10px">Drive with the round pad, the arrows or W A S D, or a gamepad. Space pauses. The robot reports its place only now and then; in between the picture guesses it.</p>`
  },

  more() {
    const items = [['settings', 'Robot settings', 'Suction, voice, do not disturb'], ['care', 'Care and parts', 'Brushes and filter'], ['history', 'History', 'Past runs and their maps'],
      ['schedules', 'Schedules', 'Clean at set times'], ['robotmap', "The robot's own map", 'Saved or not, and removing it'], ...(S?.phone ? [['phone', 'Open on a phone', 'Scan a code']] : []), ['quit', 'Quit the app', 'Stops the program on the computer']]
    return `<div class="stack">${items.map(([d, t, s]) => `<div class="item" data-do="${d}"><div class="grow">${t}<div class="dim">${s}</div></div><span class="dim">›</span></div>`).join('')}</div>`
  },
}

let scrolled = {}
function render() {
  const panel = $('panel')
  const at = panel.scrollTop
  panel.innerHTML = PANELS[tab]()
  panel.scrollTop = scrolled.tab === tab ? at : 0
  scrolled = { tab }
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === tab)
  $('pad').hidden = tab !== 'drive'
  $('score').hidden = tab !== 'drive'
  showHint()
}

for (const b of $('tabs').children) b.onclick = () => {
  const next = b.dataset.tab
  if (next === tab) return
  if (tab === 'drive') { release(); if (viewBefore) show(viewBefore); api('set', { done: true }).catch(() => {}) }
  tab = next
  if (tab === 'drive') { viewBefore = view; show('3d') }
  if (tab === 'map' && view === '3d' && tool !== 'look') show('2d')
  render()
  redraw()
}

const ON = {
  how: (v) => { how = v; if (v !== 'all' && v !== 'rooms' && view === '3d') show('2d') },
  passes: (v) => { passes = Number(v) },
  suction: (v) => setting('suction', Number(v)),
  water: (v) => setting('water', Number(v)),
  clearAreas: () => { areas = [] },
  room: (v) => {
    const id = Number(v)
    if (tab === 'clean') chosen = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]
    else if (tool === 'merge') { picked.has(id) ? picked.delete(id) : picked.add(id); while (picked.size > 2) picked.delete(picked.values().next().value) }
    else roomSheet(id)
  },
  tool: (v) => { tool = v; picked.clear(); if (v !== 'look' && view === '3d') show('2d') },
  kind: (v) => { furnitureKind = v },
  brush: (v) => { paintRoom = Number(v) },
  merge: () => edit('merge', { rooms: [...picked] }).then(() => picked.clear()),
  async auto() { if (await ask('Separate rooms again?', 'Rooms are found anew from the walls and your doors. Names and settings of rooms are lost; the version before is kept.', 'Separate again')) edit('auto') },
  async update() { if (await ask('Add what the robot sees?', 'The newest map from the robot is laid over this one: what it saw now wins, the rest, your rooms and zones stay.', 'Add it')) edit('update', { from: 'live' }) },
  async send() { if (!doc) return; try { await api('robotmap', { what: 'zones', map: doc.id }); say('No-go areas, walls and closed doors were sent to the robot.', 'good') } catch (e) { oops(e) } },
  async mode(v) { try { await api('set', { mode: v }); S.mode = v } catch (e) { oops(e) } render() },
  async speed(v) { try { await api('set', { speed: v }); S.speed = v } catch (e) { oops(e) } render() },
  menu: mapMenu, wizard, versions, settings: settingsSheet, care: careSheet, history: historySheet, schedules: scheduleSheet, robotmap: robotMapSheet, phone: phoneSheet,
  async quit() { if (await ask('Quit the app?', 'The robot stays where it is. Scheduled cleans will not run until the app is started again.', 'Quit', true)) { try { await api('quit', {}); say('The app has stopped. You can close this page.', 'good', 0) } catch (e) { oops(e) } } },
}
$('panel').onclick = async (e) => {
  const b = e.target.closest('[data-do]')
  if (!b || b.disabled) return
  await ON[b.dataset.do]?.(b.dataset.arg)
  render()
  redraw()
}
$('panel').onchange = async (e) => {
  if (e.target.dataset.change !== 'pickMap') return
  try { await api(`maps/${e.target.value}`, { op: 'activate' }); chosen = []; areas = []; spot = null; await loadLibrary(); flat.fit() } catch (err) { oops(err) }
}

async function setting(name, value) {
  try { const info = await api('setting', { name, value }); if (S && ['suction', 'water'].includes(name)) S[name] = value; return info } catch (e) { oops(e) }
}
async function edit(op, args = {}) {
  if (!doc) return
  try { await api(`maps/${doc.id}`, { op, ...args }); await loadLibrary(); redraw() } catch (e) { oops(e); await loadLibrary() }
}

// ── Rooms and things on the map ──────────────────────────────────────────
function roomSheet(id) {
  const r = doc?.rooms.find((x) => x.id === id)
  if (!r) return
  const again = () => roomSheet(id)
  const change = async (args) => { await edit('room', { room: id, ...args }); again() }
  sheet(r.name, `<p class="dim">${r.area} m²</p><h3>Name</h3><input type="text" maxlength="30" value="${esc(r.name)}" data-change="name" style="width:100%">
    <h3>Kind</h3><div class="row">${library.types.map((t) => `<button class="chip ${r.type === t ? 'on' : ''}" data-do="type" data-arg="${t}">${t}</button>`).join('')}</div>
    <h3>Suction</h3>${seg('Suction', SUCTION.map((n, i) => [i, n]), r.suction, 'suction')}
    <h3>Water</h3>${seg('Water', WATER.map((n, i) => [i + 1, n]), r.water, 'water')}
    <h3>Passes</h3>${seg('Passes', [[1, 'Once'], [2, 'Twice'], [3, '3 times']], r.repeats, 'repeats')}
    <div class="stack"><button class="wide primary" data-do="clean">Clean this room now</button></div>`, {
    name: (input) => change({ name: input.value }),
    type: (v) => change(r.name.startsWith('Room ') && v !== 'room' ? { type: v, name: cap(v) } : { type: v }),
    suction: (v) => change({ suction: Number(v) }),
    water: (v) => change({ water: Number(v) }),
    repeats: (v) => change({ repeats: Number(v) }),
    clean: () => { closeSheet(); task('rooms', { map: doc.id, rooms: [id] }) },
  })
}

function itemSheet(item) {
  const names = { door: 'Door', wall: 'Virtual wall', noGo: 'No-go area', noMop: 'No-mop area', furniture: cap(item.type) }
  const act = async (op, args = {}) => { closeSheet(); await edit(op, { item: item.id, ...args }) }
  let buttons = ''
  if (item.kind === 'door') buttons += `<button class="wide" data-do="toggle">${item.closed ? 'Mark as open' : 'Mark as closed'}</button>`
  if (item.kind === 'furniture') buttons += `<button class="wide" data-do="turn">Turn</button><button class="wide" data-do="bigger">Bigger</button><button class="wide" data-do="smaller">Smaller</button>`
  sheet(names[item.kind], `<div class="stack">${buttons}<button class="wide danger" data-do="remove">Remove</button></div>`, {
    toggle: () => act('toggleDoor'),
    turn: () => act('change', { angle: item.angle + 45 }),
    bigger: () => act('change', { w: item.w * 1.15, d: item.d * 1.15 }),
    smaller: () => act('change', { w: item.w / 1.15, d: item.d / 1.15 }),
    remove: () => act('erase'),
  })
}

function mapMenu() {
  const need = doc ? '' : 'disabled'
  sheet(doc?.name ?? 'Maps', `${doc ? `<h3>Name</h3><input type="text" maxlength="40" value="${esc(doc.name)}" data-change="name" style="width:100%">` : ''}
    <div class="stack"><button class="wide" data-do="copy" ${need}>Duplicate</button><button class="wide" data-do="export" ${need}>Save to a file</button>
    <button class="wide" data-do="import">Open a saved file</button><button class="wide" data-do="fromRobot">New map from what the robot sees now</button><button class="wide danger" data-do="remove" ${need}>Delete this map</button></div>`, {
    name: (input) => edit('rename', { name: input.value }),
    copy: async () => { closeSheet(); await edit('duplicate') },
    export: async () => {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([JSON.stringify(await api(`maps/${doc.id}`))], { type: 'application/json' }))
      link.download = `${doc.name.replace(/[^\w -]+/g, '_')}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 5000)
    },
    import: () => { closeSheet(); $('file').click() },
    fromRobot: async () => { closeSheet(); try { await api('maps', { from: 'live' }); await loadLibrary() } catch (e) { oops(e) } },
    remove: async () => { if (await ask('Delete this map?', `"${doc.name}" moves to the bin folder on the computer.`, 'Delete', true)) await edit('remove') },
  })
}
$('file').onchange = async () => {
  const [file] = $('file').files
  $('file').value = ''
  if (!file) return
  try { await api('maps', { import: JSON.parse(await file.text()) }); await loadLibrary(); say('Map opened.', 'good') } catch (e) { oops(e) }
}

async function versions() {
  if (!doc) return
  const { versions: list } = await api(`maps/${doc.id}/versions`)
  sheet('Earlier versions', list.length ? `<div class="stack">${list.map((v) => `<div class="item" data-do="back" data-arg="${v.stamp}"><div class="grow">${when(v.stamp)}<div class="dim">${v.area} m² · ${v.rooms} rooms</div></div><span class="dim">Bring back</span></div>`).join('')}</div>` : '<p class="dim">No earlier version yet. One is kept at every change.</p>', {
    back: async (stamp) => { closeSheet(); await edit('restore', { stamp: Number(stamp) }) },
  })
}

// ── Mapping ──────────────────────────────────────────────────────────────
async function wizard() {
  let timer, quiet = false, starting = false, open = true
  const draw = async () => {
    let info
    try { info = await api('info') } catch (e) { return oops(e) }
    if (!open) return
    const checks = info.preflight
    const blocked = checks.some((c) => !c.ok && ['dock', 'idle', 'fault'].includes(c.id)) || S.battery < 20
    const fixable = checks.some((c) => !c.ok && c.fix)
    const scroll = $('box').scrollTop
    sheetClosed = null  // drawing it again is not closing it
    sheet('Map my home', `<p class="dim">One run over the whole flat. Afterwards the app separates the rooms and you correct them.</p>
      <h3>The robot</h3>${checks.map((c) => `<div class="check ${c.ok ? '' : c.soft ? 'soft' : 'no'}"><s>${c.ok ? '✓' : c.soft ? '!' : '✗'}</s><span>${esc(c.text)}</span></div>`).join('')}
      ${fixable ? '<button class="wide" data-do="fix" style="margin-top:6px">Put these right</button>' : ''}
      <h3>Your part</h3>${['Open every door of the rooms to be mapped', 'Pick up cables, socks and small things', 'Leave lights on: the robot finds its way with a camera', 'Do not move the dock, or lift the robot during the run', 'Let it finish by itself: ending early loses the robot\'s map']
        .map((t) => `<div class="check soft"><s>•</s><span>${t}</span></div>`).join('')}
      <label class="check"><input type="checkbox" data-change="quiet" ${quiet ? 'checked' : ''}> <span>Clean quietly while mapping (otherwise it first tries to map without cleaning)</span></label>
      <div class="stack"><button class="wide primary" data-do="go" ${blocked || starting ? 'disabled' : ''}>${starting ? 'Starting…' : 'Start mapping'}</button></div>`, {
      fix: async () => { try { await api('preflight', {}) } catch (e) { oops(e) } draw() },
      quiet: (input) => { quiet = input.checked },
      go: async () => {
        if (starting) return
        starting = true
        clearInterval(timer)
        draw()
        try { await api('task', { what: 'map', quietClean: quiet }); closeSheet(); show('2d'); flat.follow = false; say('Mapping. Let it finish by itself.', 'good') } catch (e) { closeSheet(); oops(e) }
      },
    })
    $('box').scrollTop = scroll
    sheetClosed = () => { open = false; clearInterval(timer) }
  }
  await draw()
  if (open) timer = setInterval(() => { if (!starting) draw() }, 4000)
}

// ── Settings and care ────────────────────────────────────────────────────
const onOff = (name, on) => seg(name, [[1, 'On'], [0, 'Off']], on ? 1 : 0, name)
async function settingsSheet(info) {
  info = info?.preflight ? info : await api('info')
  const set = async (name, value) => { const next = await setting(name, value); if (next) settingsSheet(next) }
  const scroll = $('box').scrollTop
  sheet('Robot settings', `<h3>Voice volume: ${info.volume ?? '?'}</h3><input type="range" min="0" max="100" step="5" value="${info.volume ?? 0}" data-change="volume">
    <h3>Suction</h3>${seg('Suction', SUCTION.map((n, i) => [i, n]), info.suction, 'suction')}
    <h3>Water</h3>${seg('Water', WATER.map((n, i) => [i + 1, n]), info.water, 'water')}
    <h3>Stronger on carpet</h3>${onOff('carpet', info.carpet)}
    <h3>Go on after charging</h3>${onOff('resume', info.resume)}
    <h3>Keep maps in the robot</h3>${onOff('saveMap', info.saveMap)}
    <h3>Do not disturb</h3>${onOff('dnd', info.dnd)}
    <div class="row" style="margin-top:8px">from <input type="time" value="${esc(info.dndStart)}" data-change="dndStart"> to <input type="time" value="${esc(info.dndEnd)}" data-change="dndEnd"></div>
    ${info.zoneShift ? `<p class="dim">The robot's clock is ${Math.abs(info.zoneShift) / 60} h ${info.zoneShift > 0 ? 'ahead of' : 'behind'} this computer; the times here are yours.</p>` : ''}
    <h3>So far</h3><p class="dim">${info.totals?.runs ?? '?'} runs · ${info.totals?.area ?? '?'} m²</p>`, {
    volume: (i) => set('volume', Number(i.value)),
    suction: (v) => set('suction', Number(v)),
    water: (v) => set('water', Number(v)),
    carpet: (v) => set('carpet', Number(v)),
    resume: (v) => set('resume', Number(v)),
    saveMap: (v) => set('saveMap', Number(v)),
    dnd: (v) => set('dnd', Number(v)),
    dndStart: (i) => set('dndStart', i.value),
    dndEnd: (i) => set('dndEnd', i.value),
  })
  $('box').scrollTop = scroll
}

async function careSheet(info) {
  info = info?.preflight ? info : await api('info')
  const part = (id, name, p) => `<div class="item"><div class="grow">${name}: ${p?.percent ?? '?'}% left${p?.hours != null ? ` (${p.hours} h)` : ''}<div class="bar"><i class="${p?.percent <= 10 ? 'low' : ''}" style="width:${p?.percent ?? 0}%"></i></div></div><button class="chip" data-do="reset" data-arg="${id}">Replaced</button></div>`
  sheet('Care and parts', `<div class="stack">${part('main', 'Main brush', info.mainBrush)}${part('side', 'Side brush', info.sideBrush)}${part('filter', 'Filter', info.filter)}</div>
    <p class="dim" style="margin-top:10px">Empty the dust box after each clean, wipe the camera and sensors now and then, and cut hair off the brushes.</p>`, {
    reset: async (id) => {
      if (!(await ask('Start the counter again?', 'Only after you have put in a new one.', 'It is new'))) return careSheet()
      try { careSheet(await api('reset', { part: id })) } catch (e) { oops(e) }
    },
  })
}

async function historySheet() {
  sheet('History', '<p class="dim">Looking…</p>')
  let got
  try { got = await api('history') } catch (e) { return oops(e) }
  const mine = got.runs.map((r) => `<div class="item"><div class="grow">${when(r.started)} · ${esc(cap(r.kind))}<div class="dim">${r.kind === 'mapping' ? `${r.area} m² mapped` : `${r.cleaned ?? 0} m² cleaned`} · ${Math.round((r.ended - r.started) / 60000)} min${r.finished === false ? ' · ended early' : ''}${r.savedByRobot === false ? ' · not saved by the robot' : ''}</div></div>${r.map ? `<button class="chip" data-do="fromRun" data-arg="${r.id}">Make a map</button>` : ''}</div>`).join('')
  const theirs = got.account.map((r) => `<div class="item"><div class="grow">${when(r.start)}<div class="dim">${r.finished ? 'finished' : 'ended early'}${r.minutes ? ` · ${r.minutes} min` : ''}</div></div><button class="chip" data-do="fromAccount" data-arg="${r.start}">Make a map</button></div>`).join('')
  sheet('History', `<h3>Seen by this app</h3><div class="stack">${mine || '<p class="dim">Nothing yet.</p>'}</div>
    <h3>Kept in your Xiaomi account</h3><div class="stack">${theirs || `<p class="dim">${esc(got.problem ?? 'Nothing there.')}</p>`}</div>`, {
    fromRun: async (id) => { closeSheet(); try { await api('maps', { from: 'run', run: Number(id) }); await loadLibrary(); say('Map made from that run.', 'good') } catch (e) { oops(e) } },
    fromAccount: async (start) => { closeSheet(); say('Fetching that run…'); try { await api('history', { start: Number(start) }); await loadLibrary(); say('Map made from that run.', 'good') } catch (e) { oops(e) } },
  })
}

async function scheduleSheet() {
  const { schedules } = await api('schedules')
  const days = new Set([1, 2, 3, 4, 5])
  let what = 'all'
  const rooms = [...chosen]
  const save = async (list) => { await api('schedules', { schedules: list }); scheduleSheet() }
  const describe = (s) => `${s.days.length === 7 ? 'Every day' : s.days.map((d) => DAYS[d]).join(' ') || 'Never'} · ${s.rooms.length ? `${s.rooms.length} room${s.rooms.length > 1 ? 's' : ''}` : 'whole home'}`
  const draw = () => sheet('Schedules', `<div class="stack">${schedules.map((s) => `<div class="item"><div class="grow">${esc(s.time)}<div class="dim">${describe(s)}</div></div><button class="chip" data-do="drop" data-arg="${s.id}">Remove</button></div>`).join('') || '<p class="dim">None yet.</p>'}</div>
    <h3>New</h3><div class="row"><input type="time" id="at" value="10:00">${DAYS.map((n, d) => `<button class="chip ${days.has(d) ? 'on' : ''}" data-do="day" data-arg="${d}">${n}</button>`).join('')}</div>
    <div style="margin-top:8px">${seg('What', [['all', 'Whole home'], ...(rooms.length ? [['rooms', `The ${rooms.length} chosen rooms`]] : [])], what, 'what')}</div>
    <div class="stack"><button class="wide primary" data-do="add">Add</button></div>
    <p class="dim" style="margin-top:8px">Schedules run only while the app is running on the computer. For rooms, choose them in the Clean tab first.</p>`, {
    day: (d) => { d = Number(d); days.has(d) ? days.delete(d) : days.add(d); const time = $('at').value; draw(); $('at').value = time },
    what: (v) => { what = v; const time = $('at').value; draw(); $('at').value = time },
    add: () => save([...schedules, { time: $('at').value, days: [...days], rooms: what === 'rooms' ? rooms : [], map: doc?.id }]),
    drop: (id) => save(schedules.filter((s) => s.id !== id)),
  })
  draw()
}

async function robotMapSheet() {
  sheet("The robot's own map", '<p class="dim">Asking…</p>')
  let saved
  try { ({ saved } = await api('robotmap', { what: 'status' })) } catch (e) { return oops(e) }
  sheet("The robot's own map", `<p>${saved === null ? 'No account is connected, so this cannot be checked.' : saved ? 'The robot has saved a map. It uses it to clean areas and to keep out of no-go zones.' : 'The robot has not saved a map yet. It does that after a run it finishes by itself.'}</p>
    <p class="dim" style="margin-top:8px">The app's maps are its own and stay on this computer.</p>
    <div class="stack"><button class="wide" data-do="send" ${doc ? '' : 'disabled'}>Send my no-go areas and walls to it</button><button class="wide danger" data-do="forget">Delete the robot's map</button></div>`, {
    send: async () => { closeSheet(); await ON.send() },
    forget: async () => {
      if (!(await ask("Delete the robot's map?", 'The robot forgets the home and has to map it again. The maps in this app stay.', 'Delete it', true))) return
      try { await api('robotmap', { what: 'delete' }); say("The robot's map was deleted.", 'good') } catch (e) { oops(e) }
    },
  })
}

async function phoneSheet() {
  const { url, rows } = await api('phone')
  sheet('Open on a phone', `<canvas id="qrcode"></canvas><p>Point the phone's camera at the code. The phone has to be on the same Wi-Fi.</p>
    <p class="dim" style="margin:8px 0">To keep it as an app: on iPhone press Share, then Add to Home Screen.</p><p class="address">${esc(url)}</p>`)
  const code = $('qrcode'), dot = 10
  code.width = code.height = (rows.length + 8) * dot  // with the light border scanners need
  const g = code.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, code.width, code.height)
  g.fillStyle = '#000'
  rows.forEach((row, y) => [...row].forEach((v, x) => { if (v === '1') g.fillRect((x + 4) * dot, (y + 4) * dot, dot, dot) }))
}

// ── Driving by hand ──────────────────────────────────────────────────────
const keys = new Set()
let touch = null, sent = false
const KEYS = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' }
const driving = () => tab === 'drive' && $('sheet').hidden && !document.hidden
addEventListener('keydown', (e) => {
  if (e.code === 'Escape') return closeSheet()
  if (!driving()) return
  if (KEYS[e.code]) { keys.add(KEYS[e.code]); e.preventDefault(); push() }
  if (e.code === 'Space') { e.preventDefault(); release(); task('pause') }
})
addEventListener('keyup', (e) => { if (KEYS[e.code]) { keys.delete(KEYS[e.code]); push() } })

const pad = $('pad'), knob = $('knob')
function fromPad(e) {
  const r = pad.getBoundingClientRect()
  let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2)
  const length = Math.hypot(x, y)
  if (length > 1) { x /= length; y /= length }
  knob.style.transform = `translate(${x * r.width * 0.3}px, ${y * r.height * 0.3}px)`
  const dead = (v) => (Math.abs(v) < 0.2 ? 0 : v)
  touch = { drive: dead(-y), turn: dead(x) }
}
function letGo() { touch = null; knob.style.transform = ''; push() }
pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); fromPad(e); push() })
pad.addEventListener('pointermove', (e) => { if (touch) fromPad(e) })
pad.addEventListener('pointerup', letGo)
pad.addEventListener('pointercancel', letGo)

function wanted() {
  if (!driving()) return { drive: 0, turn: 0 }
  if (touch) return touch
  if (keys.size) return { drive: keys.has('up') - keys.has('down'), turn: keys.has('right') - keys.has('left') }
  for (const g of navigator.getGamepads ? navigator.getGamepads() : []) {
    if (!g) continue
    const dead = (v) => (Math.abs(v || 0) < 0.2 ? 0 : v)
    const drive = -dead(g.axes[1]), turn = dead(g.axes[2]) || dead(g.axes[0])
    if (drive || turn) return { drive, turn }
  }
  return { drive: 0, turn: 0 }
}
// Said again and again while held: the computer stops the robot when it goes quiet.
function push() {
  const w = wanted()
  const moving = Boolean(w.drive || w.turn)
  if (moving || sent) api('stick', w).catch(() => {})
  sent = moving
}
setInterval(push, 150)
function release() { keys.clear(); letGo() }
addEventListener('blur', release)
document.addEventListener('visibilitychange', () => { if (document.hidden) release() })

// The floor covered while driving: the score of the game.
function track() {
  if (tab !== 'drive') return
  const p = onMap(S.pose, shownMap())
  if (p) {
    const last = trail.at(-1)
    if (!last || Math.hypot(p.x - last[0], p.y - last[1]) > 40) {
      trail = [...trail.slice(-1500), [p.x, p.y]]
      for (let x = -150; x <= 150; x += 50) for (let y = -150; y <= 150; y += 50) if (x * x + y * y <= 170 * 170) covered.add(`${Math.round((p.x + x) / 50)},${Math.round((p.y + y) / 50)}`)
    }
  }
  $('score').innerHTML = `<b>${(covered.size * 0.0025).toFixed(1)} m²</b><span class="dim">covered · tap to reset</span>`
}
$('score').onclick = () => { trail = []; covered = new Set(); redraw() }

render()
show('2d')
poll()

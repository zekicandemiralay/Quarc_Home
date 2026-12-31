import { FLOORS, floorOf, sample } from './floor.js'
import { FlatMap } from './map2d.js'
import { drawRobot, pictureOf } from './plan.js'

const $ = (id) => document.getElementById(id)
const key = new URLSearchParams(location.search).get('key') || ''
async function api(path, body) {
  const res = await fetch(`/api/${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-key': key }, body: body && JSON.stringify(body) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `error ${res.status}`)
  return res.json()
}
// So that an icon on a phone's home screen opens the app with its key.
document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: `/manifest.webmanifest?key=${encodeURIComponent(key)}` }))

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const unb64 = (s) => Uint8Array.from(atob(s || ''), (c) => c.charCodeAt(0))
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '')
const when = (t) => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')}, then ${names.at(-1)}`)
function ago(t) {
  if (!t) return 'not cleaned yet'
  const day = (d) => Math.floor((d - new Date(d).getTimezoneOffset() * 60000) / 86400000)
  const n = day(Date.now()) - day(t)
  return n <= 0 ? 'cleaned today' : n === 1 ? 'cleaned yesterday' : `cleaned ${n} days ago`
}

const GLYPHS = {
  pause: '<path d="M5 3h5v18H5zM14 3h5v18h-5z"/>', stop: '<path d="M4 4h16v16H4z"/>',
  home: '<path d="M12 2 1.5 11.5 3.4 13.6 5 12.2V21h5v-6h4v6h5v-8.8l1.6 1.4 1.9-2.1z"/>',
  find: '<circle cx="6" cy="18" r="4.5"/><path d="M6 10.2V7a11 11 0 0 1 11 11h-3.200A7.800 7.800 0 0 0 6 10.200zM6 4.500V1.300A16.700 16.700 0 0 1 22.700 18h-3.200A13.500 13.500 0 0 0 6 4.500z"/>',
}
const glyph = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${GLYPHS[name]}</svg>`
for (const [id, word] of [['pause', 'Pause'], ['stop', 'Stop'], ['home', 'Go home'], ['find', 'Find it']]) $(id).innerHTML = glyph(id) + `<span>${word}</span>`

const SUCTION = ['Silent', 'Basic', 'Strong', 'Max'], WATER = ['Low', 'Medium', 'High'], PASSES = ['Once', 'Twice', '3 times']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const TYPES = { living: 'Living room', dining: 'Dining room' }, typeName = (t) => TYPES[t] ?? cap(t)

let S = null, live = null, liveRev = -1, atlasRev = -1, doc = null
let library = { maps: [], types: [], furniture: {}, active: null }
let tab = 'clean', view = '2d', viewBefore = null, camera = 'chase', solid = null
let how = 'all', chosen = [], areas = [], spot = null, passes = 1
let tool = 'look', picked = new Set(), furnitureKind = 'sofa', paintRoom = 0
let trail = [], covered = new Set(), driven = 0
let runKind = null, liveShape = ''

// ── The map ──────────────────────────────────────────────────────────────
const toggle = (id) => { chosen = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id] }
const pick = (id) => { picked.has(id) ? picked.delete(id) : picked.add(id); while (picked.size > 2) picked.delete(picked.values().next().value) }
const flat = new FlatMap($('flat'), {
  room(id) {
    if (tab === 'map') {
      if (tool === 'merge') { if (id) pick(id); render() } else if (id && tool === 'look') roomSheet(id)
    } else if (tab === 'clean' && id && doc) {
      if (how !== 'rooms') { how = 'rooms'; chosen = [] }
      toggle(id)
      render()
    }
    redraw()
  },
  item(item, at) { if (tab === 'map') itemSheet(item); else this.room(flat.roomAt(at)) },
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
const shownMap = () => (S?.run?.kind === 'mapping' || !doc ? live : doc)

// From the robot's coordinates to those of the map on screen: the robot counts
// from a slightly different place at every run, so the dock is what they share.
function onMap(p, map = shownMap()) {
  const from = live?.dock, to = map?.dock
  if (!p || !from || !to || map === live || (from.x === to.x && from.y === to.y && from.heading === to.heading)) return p
  const turn = ((to.heading - from.heading) * Math.PI) / 180, dx = p.x - from.x, dy = p.y - from.y
  return { x: to.x + dx * Math.cos(turn) - dy * Math.sin(turn), y: to.y + dx * Math.sin(turn) + dy * Math.cos(turn), heading: p.heading + to.heading - from.heading }
}
// Where to show the robot. On the dock it stands nose-in, though it may not say so.
function robotPlace(map) {
  if (!S?.charging || !map?.dock) return S?.pose ? onMap(S.pose, map) : null
  const { x, y, heading } = map.dock, a = (heading * Math.PI) / 180
  return { x: x + 200 * Math.cos(a), y: y + 200 * Math.sin(a), heading: heading + 180 }
}

let told = 0
function redraw() {
  const map = shownMap(), cleaning = S && ['cleaning', 'mopping'].includes(S.status)
  const robot = robotPlace(map), mapping = S?.run?.kind === 'mapping', busy = S?.run && !mapping && S.run.kind !== 'driving'
  const path = S?.run ? (live?.path ?? []).map((l) => l.map(([x, y]) => { const p = onMap({ x, y, heading: 0 }, map); return [p.x, p.y] })) : []
  if (busy && cleaning && robot && path.at(-1)?.length) path.at(-1).push([Math.round(robot.x), Math.round(robot.y)])
  const rooms = tab === 'clean' && how === 'rooms' && !busy
  const clear = $('now').offsetTop + $('now').offsetHeight + 8  // where the words at the top end
  if (clear !== told) $('stage').style.setProperty('--told', `${told = clear}px`)
  const scene = {
    map, robot, cleaning, estimated: S?.estimated, clear,
    floor: { path, trail: tab === 'drive' ? trail : [], run: busy ? { rooms: doc?.rooms.filter((r) => S.run.rooms?.includes(r.name)).map((r) => r.id) } : null, playing: tab === 'drive', toy: S?.mode !== 'clean', line: mapping },
    selected: rooms ? new Set(chosen) : tab === 'map' && tool === 'merge' ? picked : null,
    order: rooms ? chosen : null,
    areas: tab === 'clean' && how === 'area' ? areas : [], spot: tab === 'clean' && how === 'spot' ? spot : null,
    tool: tab === 'map' ? (tool === 'merge' ? 'look' : tool) : tab === 'clean' && ['area', 'spot'].includes(how) ? how : 'look',
  }
  if (view === '2d') flat.set(scene)
  else solid?.set(scene)
  $('empty').hidden = Boolean(map) || !S || tab === 'drive'
  $('first').hidden = tab === 'map'  // the panel has it there
  // While mapping, the map grows: keep all of it in sight.
  const shape = map && map === live ? `${map.left},${map.top},${map.w},${map.h}` : ''
  if (shape && shape !== liveShape && !flat.follow) flat.fit()
  liveShape = shape
}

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
  $('app').dataset.view = view
  $('flat').hidden = view !== '2d'
  $('solid').hidden = view !== '3d'
  for (const b of $('views').children) if (b.dataset.view) b.classList.toggle('on', b.dataset.view === view)
  showCamera()
  redraw()
}
function showCamera() {
  $('cam').textContent = view === '2d' ? (flat.follow ? 'show all' : 'follow robot') : { chase: 'behind robot', free: 'turn freely', top: 'from above' }[camera]
}
$('cam').onclick = () => {
  if (view === '2d') { flat.follow = !flat.follow; if (flat.follow) flat.cam.scale = Math.max(flat.cam.scale, 0.12); else flat.fit(); flat.stale = true }
  else { camera = { chase: 'free', free: 'top', top: 'chase' }[camera]; solid.mode = camera }
  showCamera()
}
for (const b of $('views').children) if (b.dataset.view) b.onclick = () => show(b.dataset.view)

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
    const fresh = !S
    S = s
    if (s.liveRev !== liveRev) { liveRev = s.liveRev; live = s.live ? decode(s.live, `live:${s.liveRev}`, { id: 'live', rooms: [] }) : null }
    if (s.atlasRev !== atlasRev) { atlasRev = s.atlasRev; await loadLibrary() }
    if (fresh || (s.run?.kind ?? null) !== runKind) { runKind = s.run?.kind ?? null; render() }
    track()
    showStatus()
    showNotice()
    redraw()
  } catch (e) {
    $('status').textContent = 'Not connected'
    $('sub').textContent = e.message === 'wrong key' ? 'Open the address the program printed.' : 'Is the app still running on the computer?'
    $('now').className = 'bad'
  }
  setTimeout(poll, document.hidden ? 2500 : 400)
}

const lasting = (n) => (n < 60 ? `${n} s` : `${Math.floor(n / 60)} min`)
const moving = () => Boolean(S?.run) && ['cleaning', 'mopping'].includes(S.status)
function showStatus() {
  const s = S, mapping = s.run?.kind === 'mapping', trouble = s.fault || s.error
  $('status').textContent = mapping && s.status === 'cleaning' ? 'Mapping' : cap(s.status)
  const power = s.battery == null ? '' : `Battery ${s.battery} %${s.charging && s.battery < 100 ? ', charging' : ''}`
  $('sub').innerHTML = trouble ? esc(cap(s.fault ? s.faultText : s.error))
    : tab === 'drive' && s.charging ? 'It stands nose-in at its dock:<br>pull back first.'
      : [s.run && s.run.kind !== 'driving' ? `${s.run.rooms?.length ? `${esc(list(s.run.rooms))}, ` : ''}${lasting(s.run.seconds)}` : '', power].filter(Boolean).join('<br>')
  $('now').className = trouble ? 'bad' : ''
  drawLid(s)
  const name = (id) => doc?.rooms.find((r) => r.id === id)?.name
  const [word, more] = s.status === 'paused' ? ['Go on', '']
    : moving() ? [`${mapping ? s.run.mapped : s.area ?? 0} m²`, mapping ? 'mapped' : 'cleaned']
    : how === 'rooms' && chosen.length ? ['Clean', chosen.length === 1 ? name(chosen[0]) : `${chosen.length} rooms`]
      : how === 'area' && areas.length ? ['Clean', plural(areas.length, 'area')] : how === 'spot' && spot ? ['Clean', 'the spot'] : ['Clean', 'everything']
  const text = esc(word) + (more ? `<small>${esc(more)}</small>` : '')
  if ($('word').innerHTML !== text) $('word').innerHTML = text
  $('go').setAttribute('aria-label', tab === 'drive' ? 'Steer' : moving() ? `Pause, ${word} ${more}` : `${word} ${more}`)
}

// The robot on the controls, in a ring that shows its battery.
let lidStamp = ''
function drawLid(s) {
  const stamp = `${s.battery}|${tab === 'drive'}`
  if (stamp === lidStamp) return
  lidStamp = stamp
  const c = $('lid').getContext('2d'), drive = tab === 'drive'
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, 336, 336)
  c.translate(168, 168)
  c.scale(1, -1)
  const shade = c.createRadialGradient(6, -12, 120, 6, -12, 166)
  shade.addColorStop(0, '#00000066'); shade.addColorStop(1, '#00000000')
  c.fillStyle = shade
  c.beginPath(); c.arc(0, 0, 168, 0, 7); c.fill()
  if (!drive && s.battery != null) {
    c.lineWidth = 9
    c.strokeStyle = '#ffffff8c'; c.beginPath(); c.arc(0, 0, 160, 0, 7); c.stroke()
    c.strokeStyle = s.battery < 20 ? '#d3301f' : '#1c1f1e'
    c.beginPath(); c.arc(0, 0, 160, Math.PI / 2, Math.PI / 2 - (s.battery / 100) * 2 * Math.PI, true); c.stroke()
  }
  drawRobot(c, drive ? 158 : 150, 90)
}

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
  $('box').innerHTML = `<header><h2>${esc(title)}</h2><button class="shut" data-do="close" aria-label="Close">×</button></header>${html}`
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
function ask(title, text, yes, grave = false) {
  return new Promise((done) => {
    let answer = false
    sheet(title, `<p>${esc(text)}</p><div class="stack"><button class="key ${grave ? 'grave' : ''}" data-do="yes">${esc(yes)}</button><button class="key" data-do="close">No, go back</button></div>`,
      { yes: () => { answer = true; closeSheet() } })
    sheetClosed = () => done(answer)
  })
}

// The controls of a panel. Each button says what to do (data-do) and with what.
const words = (values, current, action) => `<div class="words">${values.map(([v, t]) => `<button data-do="${action}" data-arg="${v}" class="${v === current ? 'on stroke' : ''}" aria-pressed="${v === current}">${t}</button>`).join('')}</div>`
const level = (name, options, current, action, first = 0) => `<div class="line"><span>${name}</span><span class="level"><em>${options[current - first] ?? ''}</em>${options.map((t, i) => `<button data-do="${action}" data-arg="${i + first}" class="${i + first <= current ? 'in' : ''}" aria-label="${name}: ${t}" aria-pressed="${i + first === current}"><i style="height:${9 + (i * 19) / Math.max(1, options.length - 1)}px"></i></button>`).join('')}</span></div>`
const onOff = (name, on, action, more = '') => `<div class="line"><span>${name}${more && `<small>${more}</small>`}</span><button class="switch" role="switch" aria-checked="${Boolean(on)}" aria-label="${name}" data-do="${action}" data-arg="${on ? 0 : 1}"></button></div>`
const go = (action, title, more, arg = '') => `<button class="line" data-do="${action}" data-arg="${arg}"><span><b>${title}</b>${more ? `<small>${more}</small>` : ''}</span></button>`

// ── Cleaning ─────────────────────────────────────────────────────────────
async function task(what, extra = {}) {
  try { await api('task', { what, ...extra }) } catch (e) { oops(e) }
}
function start() {
  if (S?.status === 'paused') return task('resume')
  if (moving()) return task('pause')  // as the button on the robot does
  if (how === 'rooms') return chosen.length && doc ? task('rooms', { map: doc.id, rooms: chosen }) : say('Tap the rooms to clean first.', 'warn')
  if (how === 'area') return areas.length ? task('zones', { map: doc?.id, zones: areas, repeats: passes }) : say('Draw an area on the map first.', 'warn')
  if (how === 'spot') return spot ? task('spot', { map: doc?.id, at: spot, repeats: passes }) : say('Tap the map where it should clean.', 'warn')
  return task('all')
}
async function ending() {
  if (S?.run?.kind !== 'mapping') return true
  return ask('End the mapping?', 'The robot only keeps a map from a run it finishes by itself. If you end it now, the app keeps what was seen, but the robot will not have the map.', 'End it anyway', true)
}
$('go').onclick = () => { if (tab !== 'drive') start() }
$('pause').onclick = () => { release(); task('pause') }
$('stop').onclick = async () => { release(); if (await ending()) task('stop') }
$('home').onclick = async () => { release(); if (await ending()) task('home') }
$('find').onclick = () => task('locate')
$('first').onclick = () => wizard()

// ── The panel under (or beside) the map ──────────────────────────────────
const settingsOf = (r) => `${SUCTION[r.suction]}${r.repeats > 1 ? `, ${PASSES[r.repeats - 1].toLowerCase()}` : ''}`
const roomRow = (r, on, count) => `<div class="line"><button class="room" data-do="room" data-arg="${r.id}" aria-pressed="${on}">
  ${count ? `<span class="count">${count}</span>` : `<span class="floor" style="background-image:url(${sample(floorOf(r))})"></span>`}
  <span><b class="${on ? 'on stroke' : ''}">${esc(r.name)}</b><small>${r.area} m², ${ago(r.cleaned)}</small></span></button>
  <button class="link" data-do="roomSheet" data-arg="${r.id}" aria-label="Settings of ${esc(r.name)}">${settingsOf(r)}</button></div>`
const HINTS = {
  look: 'Tap a room to name it and set how it is cleaned.', split: 'Draw a line across a room to cut it in two.', merge: 'Tap two rooms on the map.', paint: 'Brush over floor to give it to a room.',
  noGo: 'Draw a box the robot must stay out of.', noMop: 'Draw a box it must not mop.', wall: 'Draw a line it must not cross.', door: 'Draw a line across a doorway. Tap the door later to open or close it.',
  furniture: 'Choose a piece, tap the map to put it there, drag to move it.', erase: 'Tap a zone, line, door or piece to take it away.',
}

const PANELS = {
  clean() {
    const rooms = doc?.rooms ?? [], name = (id) => rooms.find((r) => r.id === id)?.name
    let html = words([['all', 'Everything'], ['rooms', 'Rooms'], ['area', 'An area'], ['spot', 'One spot']], how, 'how')
    if (how === 'rooms') {
      if (!doc) return html + '<p class="say">Rooms come with a map of your home.</p><button class="key" data-do="wizard">Map my home</button>'
      return `${html}<p class="say">${chosen.length ? `${esc(list(chosen.map(name)))}.` : 'Tap rooms in the order they should be cleaned.'}</p>${rooms.map((r) => roomRow(r, chosen.includes(r.id), chosen.indexOf(r.id) + 1)).join('')}`
    }
    if (how === 'all') html += `<p class="say">The whole home, in the robot's own order.</p>`
    const worn = S?.worn[0] ? `<button class="line" data-do="care"><span>${esc(S.worn[0].replace(': replace it soon.', '.'))} <u>Replace it soon</u></span></button>` : ''
    if (how === 'area') html += `<div class="line"><span>${areas.length ? `${plural(areas.length, 'area')}, ${(areas.reduce((n, a) => n + (a.x1 - a.x0) * (a.y1 - a.y0), 0) / 1e6).toFixed(1)} m². Draw more if you like.` : 'Draw a box on the map.'}</span>${areas.length ? '<button class="link" data-do="clearAreas">Clear</button>' : ''}</div>`
    if (how === 'spot') html += `<p class="say">${spot ? 'A square of 1.2 m around that spot.' : 'Tap the map where it should clean.'}</p>`
    return html + level('Suction', SUCTION, S?.suction, 'suction') + (S?.waterBox === false ? '' : level('Water, for mopping', WATER, S?.water, 'water', 1)) + (how === 'all' ? '' : level('How often', PASSES, passes, 'passes', 1)) + worn
  },

  map() {
    const mapping = S?.run?.kind === 'mapping'
    if (!doc) return `<p class="say">${mapping ? 'The robot is mapping. The floor appears as it drives.' : 'One run through the flat makes the map. The app finds the rooms in it; you name them, and add doors and furniture.'}</p>
      ${mapping ? '' : '<button class="key big" data-do="wizard">Map my home</button>'}${go('menu', 'Other ways to get a map', 'From a file, or from what the robot sees now')}`
    const tools = (title, set, extra = '') => `<div class="line tools"><span>${title}</span>${set.map(([v, t]) => `<button class="key ${tool === v ? 'on' : ''}" data-do="tool" data-arg="${v}" aria-pressed="${tool === v}">${t}</button>`).join('')}${extra}</div>`
    let detail = ''
    if (tool === 'furniture') detail = `<div class="palette">${Object.entries(library.furniture).map(([k, size]) => `<button class="${furnitureKind === k ? 'on' : ''}" data-do="kind" data-arg="${k}"><img src="${picture(k, size)}" alt="">${k === 'appliance' ? 'stove' : k}</button>`).join('')}</div>`
    if (tool === 'paint') detail = words([[0, 'A new room'], ...doc.rooms.map((r) => [r.id, esc(r.name)])], paintRoom, 'brush')
    if (tool === 'merge') detail = `<button class="key" data-do="merge" ${picked.size === 2 ? '' : 'disabled'}>Join ${picked.size === 2 ? esc(doc.rooms.filter((r) => picked.has(r.id)).map((r) => r.name).join(' and ')) : 'them'}</button>`
    return `<div class="line"><span>${library.maps.length > 1
      ? `<select data-change="pickMap" aria-label="Map">${library.maps.map((m) => `<option value="${m.id}" ${m.id === library.active ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>` : `<b>${esc(doc.name)}</b>`}</span>
      <button class="link" data-do="undo">Undo</button><button class="link" data-do="menu">This map…</button></div>
      <p class="say">${mapping ? 'Mapping now: changes are for the saved map.' : HINTS[tool]}</p>${detail}
      ${tools('Rooms', [['split', 'Cut'], ['merge', 'Join'], ['paint', 'Brush']])}
      <div class="line tools"><span>Find again</span><button class="key" data-do="fewer">Fewer rooms</button><button class="key" data-do="more">More rooms</button></div>
      ${tools('Keep out', [['noGo', 'No-go'], ['noMop', 'No mop'], ['wall', 'Line']])}
      ${tools('Things', [['door', 'Door'], ['furniture', 'Furniture'], ['erase', 'Take away']])}
      ${doc.rooms.map((r) => roomRow(r, picked.has(r.id) && tool === 'merge')).join('')}`
  },

  drive() {
    return `<p class="say">Pull the robot in the yellow hollow the way it should go, or use the arrow keys, W A S D or a gamepad. The space bar pauses.</p>
      <p class="say quiet">“Wheels only” leaves tracks in the dust, “Cleaning” wipes it. The robot says where it is only now and then; in between, the picture is a guess.</p>`
  },

  more() {
    return go('schedules', 'Times', 'Clean by itself on set days') + go('history', 'Past runs', 'And the maps they made') + go('care', 'Brushes and filter', S?.worn[0] ? esc(S.worn[0]) : 'How worn they are')
      + go('settings', 'Robot settings', 'Voice, quiet hours, carpets') + go('robotmap', "The robot's own map", 'What it has saved for itself')
      + (S?.phone ? go('phone', 'Open on a phone', 'Scan a code') : '') + go('quit', 'Close the app', 'Stops the program on the computer')
  },
}
const pictures = new Map()
const picture = (k, size) => { if (!pictures.has(k)) pictures.set(k, pictureOf(k, size)); return pictures.get(k) }

let drawn = null
function render() {
  const panel = $('panel'), at = panel.scrollTop
  panel.innerHTML = PANELS[tab]()
  panel.scrollTop = drawn === tab ? at : 0
  drawn = tab
  $('app').dataset.tab = tab
  for (const b of $('tabs').children) { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-current', b.dataset.tab === tab) }
  $('score').hidden = tab !== 'drive'
  if (tab === 'drive') $('lever').innerHTML = words([['toy', 'Wheels only'], ['clean', 'Cleaning']], S?.mode, 'mode') + words([['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']], S?.speed, 'speed')
  if (S) showStatus()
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

const mapSheets = { menu: mapMenu, wizard, settings: settingsSheet, care: careSheet, history: historySheet, schedules: scheduleSheet, robotmap: robotMapSheet, phone: phoneSheet }
// Finds the rooms anew. Those that stay the same keep their names, and Undo
// brings the others back.
const again = async (want) => { if (await edit('auto', { want })) say(`${plural(doc.rooms.length, 'room')} now. Undo brings the old ones back.`) }
const ON = {
  how: (v) => { how = v; if (['area', 'spot'].includes(v) && view === '3d') show('2d') },
  passes: (v) => { passes = Number(v) },
  suction: (v) => setting('suction', Number(v)),
  water: (v) => setting('water', Number(v)),
  clearAreas: () => { areas = [] },
  room: (v) => { const id = Number(v); if (tab === 'clean') toggle(id); else if (tool === 'merge') pick(id); else roomSheet(id) },
  roomSheet: (v) => roomSheet(Number(v)),
  tool: (v) => { tool = tool === v ? 'look' : v; picked.clear(); if (tool !== 'look' && view === '3d') show('2d') },
  kind: (v) => { furnitureKind = v },
  brush: (v) => { paintRoom = Number(v) },
  merge: () => edit('merge', { rooms: [...picked] }).then(() => picked.clear()),
  undo: () => edit('undo'),
  fewer: () => again('fewer'),
  more: () => again('more'),
  ...mapSheets,
  async quit() { if (await ask('Close the app?', 'The robot stays where it is. It will not clean at set times until the app is started again.', 'Close it', true)) { try { await api('quit', {}); say('The app has stopped. You can close this page.', 'good', 0) } catch (e) { oops(e) } } },
}
$('panel').onclick = async (e) => {
  const b = e.target.closest('[data-do]')
  if (!b || b.disabled) return
  await ON[b.dataset.do]?.(b.dataset.do in mapSheets ? undefined : b.dataset.arg)
  render()
  redraw()
}
$('panel').onchange = async (e) => {
  if (e.target.dataset.change !== 'pickMap') return
  try { await api(`maps/${e.target.value}`, { op: 'activate' }); chosen = []; areas = []; spot = null; await loadLibrary(); flat.fit() } catch (err) { oops(err) }
}
$('lever').onclick = async (e) => {
  const b = e.target.closest('[data-do]')
  if (!b) return
  try { await api('set', { [b.dataset.do]: b.dataset.arg }); S[b.dataset.do] = b.dataset.arg } catch (err) { oops(err) }
  render()
}

async function setting(name, value) {
  try { const info = await api('setting', { name, value }); if (S && ['suction', 'water'].includes(name)) S[name] = value; return info } catch (e) { oops(e) }
}
async function edit(op, args = {}) {
  if (!doc) return false
  let done = true
  try { await api(`maps/${doc.id}`, { op, ...args }) } catch (e) { done = false; oops(e) }
  await loadLibrary()
  redraw()
  return done
}

// ── Rooms and things on the map ──────────────────────────────────────────
function roomSheet(id) {
  const r = doc?.rooms.find((x) => x.id === id)
  if (!r) return
  const change = async (args) => { const at = $('box').scrollTop; await edit('room', { room: id, ...args }); roomSheet(id); $('box').scrollTop = at }
  sheet(r.name, `<p class="quiet">${r.area} m², ${ago(r.cleaned)}</p>
    <h3>Its name</h3><input type="text" maxlength="30" value="${esc(r.name)}" data-change="name" aria-label="Name">
    ${words(library.types.filter((t) => t !== 'room').map((t) => [t, typeName(t)]), r.type, 'type')}
    <h3>How to clean it</h3>${level('Suction', SUCTION, r.suction, 'suction')}${level('Water', WATER, r.water, 'water', 1)}${level('How often', PASSES, r.repeats, 'repeats', 1)}
    <h3>Its floor</h3><div class="palette floors">${Object.entries(FLOORS).map(([k, f]) => `<button class="${floorOf(r) === k ? 'on' : ''}" data-do="floor" data-arg="${k}"><img src="${sample(k)}" alt="">${f.name}</button>`).join('')}</div>
    <button class="key big" data-do="clean">Clean this room now</button>`, {
    name: (input) => change({ name: input.value }),
    // An unnamed room takes the name of what it is.
    type: (v) => change(/^Room \d+$/.test(r.name) || library.types.some((t) => typeName(t) === r.name) ? { type: v, name: typeName(v) } : { type: v }),
    suction: (v) => change({ suction: Number(v) }),
    water: (v) => change({ water: Number(v) }),
    repeats: (v) => change({ repeats: Number(v) }),
    floor: (v) => change({ floor: v }),
    clean: () => { closeSheet(); task('rooms', { map: doc.id, rooms: [id] }) },
  })
}

function itemSheet(item) {
  const names = { door: 'Door', wall: 'A line not to cross', noGo: 'No-go area', noMop: 'No-mop area', furniture: cap(item.type === 'appliance' ? 'stove' : item.type) }
  const act = async (op, args = {}) => { closeSheet(); await edit(op, { item: item.id, ...args }) }
  let keys = ''
  if (item.kind === 'door') keys = `<button class="key big" data-do="toggle">${item.closed ? 'It is open again' : 'It is closed'}</button><p class="quiet" style="margin-top:10px">Rooms behind a closed door are left out when cleaning.</p>`
  if (item.kind === 'furniture') keys = '<button class="key" data-do="turn">Turn</button><button class="key" data-do="bigger">Larger</button><button class="key" data-do="smaller">Smaller</button>'
  sheet(names[item.kind], `<div class="stack">${keys}<button class="key grave" data-do="remove">Take it away</button></div>`, {
    toggle: () => act('toggleDoor'),
    turn: () => act('change', { angle: item.angle + 45 }),
    bigger: () => act('change', { w: item.w * 1.15, d: item.d * 1.15 }),
    smaller: () => act('change', { w: item.w / 1.15, d: item.d / 1.15 }),
    remove: () => act('erase'),
  })
}

function mapMenu() {
  sheet(doc ? doc.name : 'Get a map', `${doc ? `<h3>Its name</h3><input type="text" maxlength="40" value="${esc(doc.name)}" data-change="name" aria-label="Name">
    <h3>Bring it up to date</h3>${go('update', 'Add what the robot sees now', 'For moved furniture and new corners. Rooms and zones stay')}${go('versions', 'Earlier versions', 'One is kept at every change')}${go('send', 'Send no-go areas to the robot', 'With the lines and closed doors')}
    <h3>More maps</h3>${go('wizard', 'Map again', 'Makes a new map, this one stays')}${go('copy', 'Make a copy', '')}${go('export', 'Save to a file', '')}` : ''}
    ${go('import', 'Open a saved file', '')}${go('fromRobot', 'Make a map from what the robot sees now', '')}
    ${doc ? '<div class="stack"><button class="key grave" data-do="remove">Delete this map</button></div>' : ''}`, {
    name: (input) => edit('rename', { name: input.value }),
    async update() { if (await ask('Add what the robot sees?', 'The newest map from the robot is laid over this one. What it saw now wins; the rest, your rooms and your zones stay.', 'Add it')) edit('update', { from: 'live' }) },
    versions,
    send: sendZones,
    wizard: () => { closeSheet(); wizard() },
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
    remove: async () => { if (await ask('Delete this map?', `“${doc.name}” moves to the bin folder on the computer.`, 'Delete it', true)) await edit('remove') },
  })
}
async function sendZones() {
  closeSheet()
  try { await api('robotmap', { what: 'zones', map: doc.id }); say('Sent: no-go areas, lines and closed doors.', 'good') } catch (e) { oops(e) }
}
$('file').onchange = async () => {
  const [file] = $('file').files
  $('file').value = ''
  if (!file) return
  try { await api('maps', { import: JSON.parse(await file.text()) }); await loadLibrary(); say('Map opened.', 'good') } catch (e) { oops(e) }
}

async function versions() {
  const { versions: old } = await api(`maps/${doc.id}/versions`)
  sheet('Earlier versions', old.length ? old.map((v) => `<div class="line"><span><b>${when(v.stamp)}</b><small>${v.area} m², ${plural(v.rooms, 'room')}</small></span><button class="link" data-do="back" data-arg="${v.stamp}">Bring back</button></div>`).join('') : '<p>None yet. One is kept at every change.</p>', {
    back: async (stamp) => { closeSheet(); await edit('restore', { stamp: Number(stamp) }) },
  })
}

// ── Mapping ──────────────────────────────────────────────────────────────
const MARK = { ok: '<svg viewBox="0 0 24 24"><path d="M4 13l5 5L20 6"/></svg>', no: '<svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg>', soft: '<svg viewBox="0 0 24 24"><path d="M12 3v11M12 18v3"/></svg>', todo: '<svg viewBox="0 0 24 24"><path d="M5 5h14v14H5z" stroke-width="2"/></svg>' }
const check = (kind, text) => `<div class="check ${kind}">${MARK[kind]}<span>${text}</span></div>`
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
    sheet('Map my home', `<p class="say">One run over the whole flat, about as long as a full clean. The app then finds the rooms, and you correct them.</p>
      <h3>First, by hand</h3>${['Open the doors of every room', 'Pick up cables, socks and small things', 'Leave the lights on: it finds its way with a camera', 'Do not move the dock or lift the robot on the way', 'Let it finish by itself, or it will not keep the map'].map((t) => check('todo', t)).join('')}
      <h3>The robot</h3>${checks.map((c) => check(c.ok ? 'ok' : c.soft ? 'soft' : 'no', esc(c.text))).join('')}
      ${fixable ? '<div class="stack"><button class="key" data-do="fix">Put these right</button></div>' : ''}
      <label class="line" style="margin-top:12px"><span>Clean quietly on the way<small>If off, it first tries to map without cleaning</small></span><input type="checkbox" data-change="quiet" ${quiet ? 'checked' : ''}></label>
      <button class="key big" data-do="go" ${blocked || starting ? 'disabled' : ''}>${starting ? 'Starting…' : 'Start mapping'}</button>`, {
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
async function settingsSheet(info) {
  try { info ??= await api('info') } catch (e) { return oops(e) }
  const set = async (name, value) => { const at = $('box').scrollTop, next = await setting(name, value); if (next) { settingsSheet(next); $('box').scrollTop = at } }
  const flip = (name) => (v) => set(name, Number(v))
  sheet('Robot settings', `<h3>Quiet hours</h3>${onOff('Do not disturb', info.dnd, 'dnd', 'No voice, and no cleaning by its own plans')}
    <div class="line"><span>From</span><input type="time" value="${esc(info.dndStart)}" data-change="dndStart" aria-label="From"><span style="flex:none">to</span><input type="time" value="${esc(info.dndEnd)}" data-change="dndEnd" aria-label="To"></div>
    <p class="quiet">These are your own times${info.zoneShift ? `. The robot's clock runs ${Math.abs(info.zoneShift) / 60} hours ${info.zoneShift > 0 ? 'ahead' : 'behind'}, and the app allows for that` : ''}.</p>
    <h3>Voice</h3><div class="line"><span style="flex:0 0 72px">${info.volume ? `${info.volume} %` : 'Muted'}</span><input type="range" min="0" max="100" step="5" value="${info.volume ?? 0}" data-change="volume" aria-label="Voice volume"></div>
    <h3>Cleaning</h3>${level('Suction', SUCTION, info.suction, 'suction')}${level('Water', WATER, info.water, 'water', 1)}
    ${onOff('Stronger on carpet', info.carpet, 'carpet')}${onOff('Go on after charging', info.resume, 'resume', 'When the battery does not last for all of it')}${onOff('Keep a map in the robot', info.saveMap, 'saveMap', 'Needed for areas and no-go zones')}
    <p class="quiet" style="margin-top:16px">So far it has cleaned ${info.totals?.area ?? '?'} m² in ${info.totals?.runs ?? '?'} runs.</p>`, {
    volume: (i) => set('volume', Number(i.value)), suction: flip('suction'), water: flip('water'), carpet: flip('carpet'), resume: flip('resume'), saveMap: flip('saveMap'), dnd: flip('dnd'),
    dndStart: (i) => i.value && set('dndStart', i.value),
    dndEnd: (i) => i.value && set('dndEnd', i.value),
  })
}

async function careSheet(info) {
  try { info ??= await api('info') } catch (e) { return oops(e) }
  const part = (id, name, p) => `<div class="line"><span><b>${name}</b><div class="wear"><i class="${p?.percent <= 10 ? 'low' : ''}" style="width:${p?.percent ?? 0}%"></i></div><small>${p?.percent ?? '?'} % left${p?.hours != null ? `, for ${p.hours} hours` : ''}</small></span><button class="link" data-do="reset" data-arg="${id}">It is new</button></div>`
  sheet('Brushes and filter', `${part('main', 'Main brush', info.mainBrush)}${part('side', 'Side brush', info.sideBrush)}${part('filter', 'Filter', info.filter)}
    <p class="quiet" style="margin-top:14px">Empty the dust box after each clean, wipe the camera now and then, and cut hair off the brushes.</p>`, {
    reset: async (id) => {
      if (!(await ask('Is it new?', 'The counter starts again at 100 %.', 'Yes, it is new'))) return careSheet()
      try { careSheet(await api('reset', { part: id })) } catch (e) { oops(e) }
    },
  })
}

async function historySheet() {
  sheet('Past runs', '<p>Looking…</p>')
  let got
  try { got = await api('history') } catch (e) { return oops(e) }
  const names = { area: 'An area', spot: 'One spot', robot: 'Started at the robot' }
  const row = (t, title, more, button) => `<div class="line"><span><b>${when(t)}</b><small>${[title, more].filter(Boolean).join(', ')}</small></span>${button}</div>`
  const mine = got.runs.map((r) => row(r.started, r.kind === 'rooms' && r.rooms?.length ? esc(list(r.rooms)) : names[r.kind] ?? cap(r.kind), `${r.kind === 'mapping' ? `${r.area} m² seen` : `${r.cleaned ?? 0} m²`} in ${plural(Math.round((r.ended - r.started) / 60000), 'minute')}${r.finished === false ? ', ended early' : ''}${r.savedByRobot === false ? ', not saved by the robot' : ''}`,
    r.map ? `<button class="link" data-do="fromRun" data-arg="${r.id}">Make a map</button>` : '')).join('')
  const theirs = got.account.map((r) => row(r.start, r.finished ? 'Finished' : 'Ended early', r.minutes ? plural(r.minutes, 'minute') : '', `<button class="link" data-do="fromAccount" data-arg="${r.start}">Make a map</button>`)).join('')
  sheet('Past runs', `<h3>Seen by this app</h3>${mine || '<p class="quiet">Nothing yet.</p>'}<h3>Kept in your Xiaomi account</h3>${theirs || `<p class="quiet">${esc(got.problem ?? 'Nothing there.')}</p>`}`, {
    fromRun: async (id) => { closeSheet(); try { await api('maps', { from: 'run', run: Number(id) }); await loadLibrary(); say('Map made from that run.', 'good') } catch (e) { oops(e) } },
    fromAccount: async (start) => { closeSheet(); say('Fetching that run…'); try { await api('history', { start: Number(start) }); await loadLibrary(); say('Map made from that run.', 'good') } catch (e) { oops(e) } },
  })
}

async function scheduleSheet() {
  const { schedules } = await api('schedules')
  const days = new Set([1, 2, 3, 4, 5]), rooms = [...chosen]
  let what = rooms.length && how === 'rooms' ? 'rooms' : 'all', at = '10:00'
  const name = (id) => doc?.rooms.find((r) => r.id === id)?.name ?? 'a room'
  const save = async (all) => { try { await api('schedules', { schedules: all }) } catch (e) { oops(e) } scheduleSheet() }
  const describe = (s) => `${s.days.length === 7 ? 'Every day' : s.days.map((d) => DAYS[d]).join(', ') || 'Never'}: ${s.rooms.length ? esc(list(s.rooms.map(name))) : 'everything'}`
  const draw = () => sheet('Times', `${schedules.map((s) => `<div class="line"><span><b>${esc(s.time)}</b><small>${describe(s)}</small></span><button class="link" data-do="drop" data-arg="${s.id}">Remove</button></div>`).join('') || '<p>It does not clean by itself yet.</p>'}
    <h3>Add a time</h3><div class="line"><span>At</span><input type="time" value="${at}" data-change="at" aria-label="At"></div>
    <div class="days">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button class="key ${days.has(d) ? 'on' : ''}" data-do="day" data-arg="${d}" aria-pressed="${days.has(d)}">${DAYS[d]}</button>`).join('')}</div>
    ${rooms.length ? words([['all', 'Everything'], ['rooms', esc(list(rooms.map(name)))]], what, 'what') : '<p class="quiet">Cleans everything. To clean some rooms only, choose them under Clean first.</p>'}
    <button class="key big" data-do="add" ${days.size ? '' : 'disabled'}>Add</button>
    <p class="quiet" style="margin-top:12px">Works only while the app is open on the computer.</p>`, {
    at: (i) => { at = i.value || at },
    day: (d) => { d = Number(d); days.has(d) ? days.delete(d) : days.add(d); draw() },
    what: (v) => { what = v; draw() },
    add: () => save([...schedules, { time: at, days: [...days], rooms: what === 'rooms' ? rooms : [], map: doc?.id }]),
    drop: (id) => save(schedules.filter((s) => s.id !== id)),
  })
  draw()
}

async function robotMapSheet() {
  sheet("The robot's own map", '<p>Asking…</p>')
  let saved
  try { ({ saved } = await api('robotmap', { what: 'status' })) } catch (e) { return oops(e) }
  sheet("The robot's own map", `<p>${saved === null ? 'No account is connected, so this cannot be checked.' : saved ? 'The robot has saved a map. It uses it to clean areas and to keep out of no-go zones.' : 'The robot has not saved a map yet. It does that after a run it finishes by itself.'}</p>
    <p class="quiet" style="margin-top:8px">The maps in this app are separate and stay on this computer.</p>
    <div class="stack">${doc ? '<button class="key" data-do="send">Send my no-go areas and lines to it</button>' : ''}<button class="key grave" data-do="forget">Delete the robot's map</button></div>`, {
    send: sendZones,
    forget: async () => {
      if (!(await ask("Delete the robot's map?", 'The robot forgets the home and has to map it again. The maps in this app stay.', 'Delete it', true))) return
      try { await api('robotmap', { what: 'delete' }); say("The robot's map was deleted.", 'good') } catch (e) { oops(e) }
    },
  })
}

async function phoneSheet() {
  const { url, rows } = await api('phone')
  sheet('Open on a phone', `<p>Point the phone's camera at the code. The phone has to be on the same Wi-Fi.</p><canvas id="qrcode"></canvas>
    <p class="say">To keep it as an app on an iPhone, press Share, then Add to Home Screen.</p><p class="address">${esc(url)}</p>`)
  const code = $('qrcode'), dot = 10
  code.width = code.height = (rows.length + 8) * dot  // with the light border scanners need
  const g = code.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, code.width, code.height)
  g.fillStyle = '#000'
  rows.forEach((row, y) => [...row].forEach((v, x) => { if (v === '1') g.fillRect((x + 4) * dot, (y + 4) * dot, dot, dot) }))
}

// ── Driving by hand ──────────────────────────────────────────────────────
const keys = new Set(), who = Math.random().toString(36).slice(2)
let touch = null, sent = false, count = 0
const KEYS = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' }
const driving = () => tab === 'drive' && $('sheet').hidden && !document.hidden
addEventListener('keydown', (e) => {
  if (e.code === 'Escape') return closeSheet()
  if (!driving()) return
  if (KEYS[e.code]) { keys.add(KEYS[e.code]); e.preventDefault(); lean(); push() }
  if (e.code === 'Space') { e.preventDefault(); release(); task('pause') }
})
addEventListener('keyup', (e) => { if (KEYS[e.code]) { keys.delete(KEYS[e.code]); lean(); push() } })

// The robot on the controls is the stick: it slides in its hollow and turns.
const well = $('well'), stick = $('go')
function lean(x, y) {
  if (x === undefined) { x = keys.has('right') - keys.has('left'); y = keys.has('down') - keys.has('up') }
  const reach = tab === 'drive' ? (well.clientHeight - stick.clientHeight) / 2 + 6 : 0
  stick.style.transform = reach && (x || y) ? `translate(${x * reach}px, ${y * reach}px) rotate(${x * 24}deg)` : ''
}
function fromPad(e) {
  const r = well.getBoundingClientRect(), half = r.height / 2 - 12
  let x = (e.clientX - r.left - r.width / 2) / half, y = (e.clientY - r.top - r.height / 2) / half
  const length = Math.hypot(x, y)
  if (length > 1) { x /= length; y /= length }
  lean(x, y)
  const dead = (v) => (Math.abs(v) < 0.2 ? 0 : v)
  touch = { drive: dead(-y), turn: dead(x) }
}
function letGo() { touch = null; lean(); push() }
well.addEventListener('pointerdown', (e) => { if (tab !== 'drive') return; well.setPointerCapture(e.pointerId); fromPad(e); push() })
well.addEventListener('pointermove', (e) => { if (touch) fromPad(e) })
well.addEventListener('pointerup', () => { if (touch) letGo() })
well.addEventListener('pointercancel', () => { if (touch) letGo() })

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
// Said again and again while held: the computer stops the robot when it goes
// quiet. Numbered, so that one that comes late is not obeyed.
function push() {
  const w = wanted(), moving = Boolean(w.drive || w.turn)
  if (moving || sent) api('stick', { ...w, who, n: ++count }).catch(() => {})
  sent = moving
}
setInterval(push, 150)
function release() { keys.clear(); letGo() }
addEventListener('blur', release)
document.addEventListener('visibilitychange', () => { if (document.hidden) release() })

// The score of the game: metres driven, or floor wiped.
function track() {
  if (tab !== 'drive') return
  const p = onMap(S.pose)
  if (p) {
    const last = trail.at(-1), step = last ? Math.hypot(p.x - last[0], p.y - last[1]) : Infinity
    if (step > 40) {
      if (step < 1500) driven += step / 1000
      trail = [...(trail.length > 4000 ? trail.slice(1000) : trail), [Math.round(p.x), Math.round(p.y)]]
      for (let x = -150; x <= 150; x += 50) for (let y = -150; y <= 150; y += 50) if (x * x + y * y <= 170 * 170) covered.add(`${Math.round((p.x + x) / 50)},${Math.round((p.y + y) / 50)}`)
    }
  }
  const text = S.mode === 'clean' ? `<b>${(covered.size * 0.0025).toFixed(1)} m²</b>wiped` : `<b>${driven.toFixed(1)} m</b>driven`
  if ($('score').innerHTML !== text) $('score').innerHTML = text
}
$('score').onclick = () => { trail = []; covered = new Set(); driven = 0; redraw() }

render()
show('2d')
poll()

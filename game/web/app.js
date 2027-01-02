import { FLOORS, floorOf, sample } from './floor.js'
import { FlatMap } from './map2d.js'
import { drawRobot, pictureOf } from './plan.js'
import { onThisPhone, cap, language, LANGUAGES, locale, lower, named, num, pct, plural, ROOM_NAMES, saidBy, speak, t, Told, w } from './words.js'

const $ = (id) => document.getElementById(id)
const key = new URLSearchParams(location.search).get('key') || ''
const android = window.RoverPhone  // inside the Android app: what the page cannot do there by itself
async function api(path, body, patience = 120000) {
  let res
  try { res = await fetch(`/api/${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-key': key }, body: body && JSON.stringify(body), signal: AbortSignal.timeout?.(patience) }) } catch { throw new Told('the computer does not answer') }
  if (res.ok) return res.json()
  const sent = await res.json().catch(() => ({}))
  throw Object.assign(new Error(sent.error || `HTTP ${res.status}`), { said: sent.said, status: res.status })
}
// So that an icon on a phone's home screen opens the app with its key.
document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: `/manifest.webmanifest?key=${encodeURIComponent(key)}` }))

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const unb64 = (s) => Uint8Array.from(atob(s || ''), (c) => c.charCodeAt(0))
const when = (time) => new Date(time).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const list = (names) => (names.length < 2 ? names.join('') : t('{first}, then {last}', { first: names.slice(0, -1).join(', '), last: names.at(-1) }))
function ago(time) {
  if (!time) return t('not cleaned yet')
  const day = (d) => Math.floor((d - new Date(d).getTimezoneOffset() * 60000) / 86400000)
  const n = day(Date.now()) - day(time)
  return n <= 0 ? t('cleaned today') : n === 1 ? t('cleaned yesterday') : t('cleaned {n} days ago', { n })
}

const GLYPHS = {
  pause: '<path d="M5 3h5v18H5zM14 3h5v18h-5z"/>', stop: '<path d="M4 4h16v16H4z"/>',
  home: '<path d="M12 2 1.5 11.5 3.4 13.6 5 12.2V21h5v-6h4v6h5v-8.8l1.6 1.4 1.9-2.1z"/>',
  find: '<circle cx="6" cy="18" r="4.5"/><path d="M6 10.2V7a11 11 0 0 1 11 11h-3.200A7.800 7.800 0 0 0 6 10.200zM6 4.500V1.300A16.700 16.700 0 0 1 22.700 18h-3.200A13.500 13.500 0 0 0 6 4.500z"/>',
}
const DECK = { pause: w('Pause'), stop: w('Stop'), home: w('Go home'), find: w('Find it') }
const SUCTION = [w('Silent'), w('Basic'), w('Strong'), w('Max')], WATER = [w('Low'), w('Medium'), w('High')], PASSES = [w('Once'), w('Twice'), w('3 times')]
const DAYS = [w('Sun'), w('Mon'), w('Tue'), w('Wed'), w('Thu'), w('Fri'), w('Sat')]
const THINGS = { sofa: w('sofa'), bed: w('bed'), table: w('table'), chair: w('chair'), cabinet: w('cabinet'), desk: w('desk'), plant: w('plant'), rug: w('rug'), appliance: w('stove'), box: w('box') }

// The language is this device's own choice; Turkish until something is chosen.
// The Android app has pages of its own, so there it keeps the choice.
try { speak(android?.spoken() || localStorage.getItem('rover-language')) } catch { speak() }
// The Android app may also run the whole program itself, with no computer.
const alone = ['own', 'pretend'].includes(android?.mode?.())
if (alone) onThisPhone()
function wording() {  // what index.html holds
  document.documentElement.lang = language()
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t)
  for (const e of document.querySelectorAll('[data-label]')) e.setAttribute('aria-label', t(e.dataset.label))
  for (const e of document.querySelectorAll('[data-title]')) e.title = t(e.dataset.title)
  for (const [id, word] of Object.entries(DECK)) $(id).innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${GLYPHS[id]}</svg><span>${t(word)}</span>`
}
wording()
async function inLanguage(next) {
  speak(next)
  android?.language(next)
  $('alert').hidden = true  // it was said in the other one
  try { localStorage.setItem('rover-language', next) } catch { /* then only until the page is closed */ }
  wording()
  showCamera()
  api('set', { language: next }).catch(() => {})  // for what the program itself has to say
  await loadLibrary().catch(() => {})              // the names on the map
}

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
  const robot = map || tab === 'drive' ? robotPlace(map) : null, mapping = S?.run?.kind === 'mapping', busy = S?.run && !mapping && S.run.kind !== 'driving'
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

// The letters have to be there before names are painted into the 3D view.
const letters = Promise.all(['A', 'ğ'].map((c) => document.fonts?.load('700 54px "Sofia Sans Semi Condensed"', c))).catch(() => {})
async function show(next) {
  view = next
  if (view === '3d' && !solid) {
    try {
      const [{ SolidMap }] = await Promise.all([import('./view3d.js'), letters])
      solid ??= new SolidMap($('solid'))
      solid.on = { free() { camera = 'free'; solid.mode = 'free'; showCamera() } }
      solid.mode = camera
    } catch (e) { view = '2d'; say(t('3D does not work on this device: {why}', { why: e.message }), 'warn') }
  }
  $('app').dataset.view = view
  $('flat').hidden = view !== '2d'
  $('solid').hidden = view !== '3d'
  for (const b of $('views').children) if (b.dataset.view) b.classList.toggle('on', b.dataset.view === view)
  showCamera()
  redraw()
}
const CAMERAS = { chase: w('behind robot'), free: w('turn freely'), top: w('from above') }
function showCamera() {
  $('cam').textContent = view === '3d' ? t(CAMERAS[camera]) : flat.follow ? t('show all') : t('follow robot')
}
$('cam').onclick = () => {
  if (view === '2d') { flat.follow = !flat.follow; if (flat.follow) flat.cam.scale = Math.max(flat.cam.scale, 0.12); else flat.fit(); flat.stale = true }
  else { camera = { chase: 'free', free: 'top', top: 'chase' }[camera]; solid.mode = camera }
  showCamera()
}
for (const b of $('views').children) if (b.dataset.view) b.onclick = () => show(b.dataset.view)

let before = performance.now()
function frame(now) {
  requestAnimationFrame(frame)
  const seconds = Math.min(0.1, (now - before) / 1000)
  before = now
  if (view === '2d') flat.draw()
  else solid?.draw(seconds)
}
requestAnimationFrame(frame)

// ── Talking to the computer ──────────────────────────────────────────────
async function loadLibrary() {
  const maps = await api('maps')
  const map = maps.active ? decode(await api(`maps/${maps.active}`), `${maps.active}:${Date.now()}`) : null
  for (const r of map?.rooms ?? []) r.shown = named(r.name)
  library = maps
  doc = map
  const ids = new Set(doc?.rooms.map((r) => r.id))
  chosen = chosen.filter((id) => ids.has(id))
  picked = new Set([...picked].filter((id) => ids.has(id)))
  render()
}
const roomName = (id) => doc?.rooms.find((r) => r.id === id)?.shown

async function poll() {
  try {
    // Not for ever: a computer that fell asleep does not say that it did.
    const s = await api(`state?live=${liveRev}`, undefined, 8000)
    const fresh = !S
    S = s
    if (s.liveRev !== liveRev) { liveRev = s.liveRev; live = s.live ? decode(s.live, `live:${s.liveRev}`, { id: 'live', rooms: [] }) : null }
    if (s.atlasRev !== atlasRev) {
      try { await loadLibrary() } catch (e) { if (!e.status) throw e; oops(e) }
      atlasRev = s.atlasRev
    }
    if (fresh || (s.run?.kind ?? null) !== runKind) { runKind = s.run?.kind ?? null; render() }
    track()
    showStatus()
    showNotice()
    redraw()
  } catch (e) {
    $('status').textContent = t('Not connected')
    $('sub').textContent = e.status === 401 ? t('Scan the code on the computer again: More, Open on a phone.') : t('Is the computer awake, and the app running on it?')
    $('now').className = 'bad'
    if (e.status === 401 && android) return android.again('old')
    redraw()  // the map makes room for these words
  }
  setTimeout(poll, document.hidden ? 2500 : 400)
}

const lasting = (n) => (n < 60 ? t('{n} s', { n }) : t('{n} min', { n: Math.floor(n / 60) }))
const moving = () => Boolean(S?.run) && (['cleaning', 'mopping'].includes(S.status) || (S.run.scouted && S.status === 'going home'))
function showStatus() {
  const s = S, mapping = s.run?.kind === 'mapping', trouble = s.fault ? s.faultSaid : s.errorSaid
  $('status').textContent = mapping && s.status === 'cleaning' ? t('Mapping') : cap(t(s.status))
  const power = s.battery == null ? '' : s.charging && s.battery < 100 ? t('Battery {n}, charging', { n: pct(s.battery) }) : t('Battery {n}', { n: pct(s.battery) })
  $('sub').innerHTML = trouble ? esc(cap(t(...trouble)))
    : tab === 'drive' && mapping ? t('Steering is off while it maps.')
    : tab === 'drive' && s.charging ? `${t('It stands nose-in at its dock:')}<br>${t('pull back first.')}`
      : [s.run && s.run.kind !== 'driving' ? `${s.run.rooms?.length ? `${esc(list(s.run.rooms.map(named)))}, ` : ''}${lasting(s.run.seconds)}` : '', power].filter(Boolean).join('<br>')
  $('now').className = trouble ? 'bad' : ''
  drawLid(s)
  const [word, more] = s.status === 'paused' ? [t('Go on'), '']
    : moving() ? [`${num(mapping ? s.run.mapped : s.area ?? 0)} m²`, mapping ? t('mapped') : t('cleaned')]
    : how === 'rooms' && chosen.length ? [t('Clean'), chosen.length === 1 ? roomName(chosen[0]) : plural(chosen.length, 'room')]
      : how === 'area' && areas.length ? [t('Clean'), plural(areas.length, 'area')] : how === 'spot' && spot ? [t('Clean'), t('the spot')] : [t('Clean'), t('everything')]
  const text = esc(word) + (more ? `<small>${esc(more)}</small>` : '')
  if ($('word').innerHTML !== text) $('word').innerHTML = text
  $('go').setAttribute('aria-label', tab === 'drive' ? t('Steer') : moving() ? `${t('Pause')}, ${word} ${more}` : `${word} ${more}`)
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
    if (Date.now() - n.time < 120000) say(n.said.map((s) => t(...s)).join(' '), n.level, n.level === 'info' ? 8000 : n.level === 'good' ? 12000 : 0)
  }
}
const oops = (e) => say(cap(t(...saidBy(e))), 'bad')
window.fileSaved = (good) => (good ? say(t('Saved.'), 'good') : say(t('The file could not be saved. Try again.'), 'bad'))  // the Android app calls it

// ── Sheets ───────────────────────────────────────────────────────────────
let sheetClosed = null, sheets = 0
// Gives back what tells whether this sheet is still the one on the screen: an
// answer that comes late must not open again what was closed.
function sheet(title, html, handlers = {}) {
  closeSheet()
  const mine = ++sheets
  $('box').innerHTML = `<header><h2>${esc(title)}</h2><button class="shut" data-do="close" aria-label="${t('Close')}">×</button></header>${html}`
  $('sheet').hidden = false
  $('box').onclick = (e) => {
    const b = e.target.closest('[data-do]')
    if (!b) return
    if (b.dataset.do === 'close') return closeSheet()
    handlers[b.dataset.do]?.(b.dataset.arg, b)
  }
  $('box').onchange = (e) => { if (e.target.dataset.change) handlers[e.target.dataset.change]?.(e.target) }
  return () => mine === sheets && !$('sheet').hidden
}
// A sheet that waits for an answer first. Null when it was closed meanwhile.
async function asked(title, answer) {
  const still = sheet(title, `<p>${t('Asking…')}</p>`)
  try {
    const got = await answer
    return still() ? got : null
  } catch (e) {
    if (still()) { closeSheet(); oops(e) }
    return null
  }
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
    sheet(title, `<p>${esc(text)}</p><div class="stack"><button class="key ${grave ? 'grave' : ''}" data-do="yes">${esc(yes)}</button><button class="key" data-do="close">${t('No, go back')}</button></div>`,
      { yes: () => { answer = true; closeSheet() } })
    sheetClosed = () => done(answer)
  })
}

// The controls of a panel. Each button says what to do (data-do) and with what.
// Names come translated; the steps of a level are looked up here.
const words = (values, current, action) => `<div class="words">${values.map(([v, name]) => `<button data-do="${action}" data-arg="${v}" class="${v === current ? 'on stroke' : ''}" aria-pressed="${v === current}">${name}</button>`).join('')}</div>`
const level = (name, options, current, action, first = 0) => `<div class="line"><span>${name}</span><span class="level"><em>${options[current - first] ? t(options[current - first]) : ''}</em>${options.map((o, i) => `<button data-do="${action}" data-arg="${i + first}" class="${i + first <= current ? 'in' : ''}" aria-label="${name}: ${t(o)}" aria-pressed="${i + first === current}"><i style="height:${9 + (i * 19) / Math.max(1, options.length - 1)}px"></i></button>`).join('')}</span></div>`
const onOff = (name, on, action, more = '') => `<div class="line"><span>${name}${more && `<small>${more}</small>`}</span><button class="switch" role="switch" aria-checked="${Boolean(on)}" aria-label="${name}" data-on="${t('on|switch')}" data-off="${t('off|switch')}" data-do="${action}" data-arg="${on ? 0 : 1}"></button></div>`
const go = (action, title, more, arg = '') => `<button class="line" data-do="${action}" data-arg="${arg}"><span><b>${title}</b>${more ? `<small>${more}</small>` : ''}</span></button>`

// ── Cleaning ─────────────────────────────────────────────────────────────
async function task(what, extra = {}) {
  if (['rooms', 'zones', 'spot'].includes(what) && S?.ownMap === false && !(await knowsTheWay())) return
  try { await api('task', { what, ...extra }) } catch (e) { oops(e) }
}
// Without a map of its own the robot turns back from a single room at once. Says
// so before it drives off, with what helps, instead of after.
async function knowsTheWay() {
  const got = await asked(t('The robot does not know the way yet'), api('robotmap', { what: 'status' }))
  if (!got) return false
  if (got.saved !== false) { closeSheet(); return true }
  sheet(t('The robot does not know the way yet'), `<p class="say">${t('This app knows your rooms, but the robot has no map of its own. Sent to a single room, it turns back at once.')}</p>
    <p>${t('It saves a map after one whole cleaning that it finishes by itself. After that, single rooms and areas work, and Xiaomi Home shows the map too.')}</p>
    <h3>${t('So that it gets to the end')}</h3>${WHOLE.map((s) => check('todo', t(s))).join('')}
    <button class="key big" data-do="all">${t('Clean everything now')}</button>`, { all: () => { closeSheet(); task('all', { keepMap: true }) } })
  return false
}
function start() {
  if (S?.status === 'paused') return task('resume')
  if (moving()) return task('pause')  // as the button on the robot does
  if (how === 'rooms') return chosen.length && doc ? task('rooms', { map: doc.id, rooms: chosen }) : say(t('Tap the rooms to clean first.'), 'warn')
  if (how === 'area') return areas.length ? task('zones', { map: doc?.id, zones: areas, repeats: passes }) : say(t('Draw an area on the map first.'), 'warn')
  if (how === 'spot') return spot ? task('spot', { map: doc?.id, at: spot, repeats: passes }) : say(t('Tap the map where it should clean.'), 'warn')
  return task('all')
}
async function ending() {
  if (S?.run?.kind !== 'mapping') return true
  if (S.run.scouted) return ask(t('End the mapping?'), t('What it has seen so far becomes a map. What it has not reached yet is missing there.'), t('End it'), true)
  return ask(t('End the mapping?'), t('The robot only keeps a map from a run it finishes by itself. If you end it now, the app keeps what was seen, but the robot will not have the map.'), t('End it anyway'), true)
}
$('go').onclick = () => { if (tab !== 'drive') start() }
$('pause').onclick = () => { release(); task('pause') }
$('stop').onclick = async () => { release(); if (await ending()) task('stop') }
$('home').onclick = async () => { release(); if (await ending()) task('home') }
$('find').onclick = () => task('locate')
$('first').onclick = () => wizard()

// ── The panel under (or beside) the map ──────────────────────────────────
const settingsOf = (r) => `${t(SUCTION[r.suction])}${r.repeats > 1 ? `, ${lower(t(PASSES[r.repeats - 1]))}` : ''}`
const roomRow = (r, on, count) => `<div class="line"><button class="room" data-do="room" data-arg="${r.id}" aria-pressed="${on}">
  ${count ? `<span class="count">${count}</span>` : `<span class="floor" style="background-image:url(${sample(floorOf(r))})"></span>`}
  <span><b class="${on ? 'on stroke' : ''}">${esc(r.shown)}</b><small>${num(r.area)} m², ${ago(r.cleaned)}</small></span></button>
  <button class="link" data-do="roomSheet" data-arg="${r.id}" aria-label="${esc(t('Settings of {room}', { room: r.shown }))}">${settingsOf(r)}</button></div>`
const HINTS = {
  look: w('Tap a room to name it and set how it is cleaned.'), split: w('Draw a line across a room to cut it in two.'), merge: w('Tap two rooms on the map.'), paint: w('Brush over floor to give it to a room.'),
  noGo: w('Draw a box the robot must stay out of.'), noMop: w('Draw a box it must not mop.'), wall: w('Draw a line it must not cross.'), door: w('Draw a line across a doorway. Tap the door later to open or close it.'),
  furniture: w('Choose a piece, tap the map to put it there, drag to move it.'), erase: w('Tap a zone, line, door or piece to take it away.'),
}
const sizeOf = (all) => num(all.reduce((n, a) => n + (a.x1 - a.x0) * (a.y1 - a.y0), 0) / 1e6, 1)

const PANELS = {
  clean() {
    const rooms = doc?.rooms ?? []
    let html = words([['all', t('Everything')], ['rooms', t('Rooms')], ['area', t('An area')], ['spot', t('One spot')]], how, 'how')
    if (how === 'rooms') {
      if (!doc) return `${html}<p class="say">${t('Rooms come with a map of your home.')}</p><button class="key" data-do="wizard">${t('Map my home')}</button>`
      return `${html}<p class="say">${chosen.length ? `${esc(list(chosen.map(roomName)))}.` : t('Tap rooms in the order they should be cleaned.')}</p>${rooms.map((r) => roomRow(r, chosen.includes(r.id), chosen.indexOf(r.id) + 1)).join('')}`
    }
    if (how === 'all') html += `<p class="say">${t("The whole home, in the robot's own order.")}</p>`
    const [old] = S?.worn ?? []
    const worn = old ? `<button class="line" data-do="care"><span>${t('{part} is at {n}.', { part: [old.part], n: pct(old.percent) })} <u>${t('Replace it soon')}</u></span></button>` : ''
    if (how === 'area') html += `<div class="line"><span>${areas.length ? t('{areas}, {size} m². Draw more if you like.', { areas: plural(areas.length, 'area'), size: sizeOf(areas) }) : t('Draw a box on the map.')}</span>${areas.length ? `<button class="link" data-do="clearAreas">${t('Clear|areas')}</button>` : ''}</div>`
    if (how === 'spot') html += `<p class="say">${spot ? t('A square of 1.2 m around that spot.') : t('Tap the map where it should clean.')}</p>`
    return html + level(t('Suction'), SUCTION, S?.suction, 'suction') + (S?.waterBox === false ? '' : level(t('Water, for mopping'), WATER, S?.water, 'water', 1)) + (how === 'all' ? '' : level(t('How often'), PASSES, passes, 'passes', 1)) + worn
  },

  map() {
    const mapping = S?.run?.kind === 'mapping'
    if (!doc) return `<p class="say">${mapping ? t('The robot is mapping. The floor appears as it drives.') : t('One run through the flat makes the map. The app finds the rooms in it; you name them, and add doors and furniture.')}</p>
      ${mapping ? '' : `<button class="key big" data-do="wizard">${t('Map my home')}</button>`}${go('menu', t('Other ways to get a map'), t('From a file, or from what the robot sees now'))}`
    const tools = (title, set, extra = '') => `<div class="line tools"><span>${title}</span>${set.map(([v, name]) => `<button class="key ${tool === v ? 'on' : ''}" data-do="tool" data-arg="${v}" aria-pressed="${tool === v}">${name}</button>`).join('')}${extra}</div>`
    let detail = ''
    if (tool === 'furniture') detail = `<div class="palette">${Object.entries(library.furniture).map(([k, size]) => `<button class="${furnitureKind === k ? 'on' : ''}" data-do="kind" data-arg="${k}"><img src="${picture(k, size)}" alt="">${t(THINGS[k])}</button>`).join('')}</div>`
    if (tool === 'paint') detail = words([[0, t('A new room')], ...doc.rooms.map((r) => [r.id, esc(r.shown)])], paintRoom, 'brush')
    if (tool === 'merge') {
      const [a, b] = doc.rooms.filter((r) => picked.has(r.id)).map((r) => r.shown)
      detail = `<button class="key" data-do="merge" ${b ? '' : 'disabled'}>${b ? esc(t('Join {a} and {b}', { a, b })) : t('Join them')}</button>`
    }
    return `<div class="line"><span>${library.maps.length > 1
      ? `<select data-change="pickMap" aria-label="${t('Map')}">${library.maps.map((m) => `<option value="${m.id}" ${m.id === library.active ? 'selected' : ''}>${esc(named(m.name))}</option>`).join('')}</select>` : `<b>${esc(named(doc.name))}</b>`}</span>
      <button class="link" data-do="undo">${t('Undo')}</button><button class="link" data-do="menu">${t('This map…')}</button></div>
      <p class="say">${mapping ? t('Mapping now: changes are for the saved map.') : t(HINTS[tool])}</p>${detail}
      ${tools(t('Rooms'), [['split', t('Cut')], ['merge', t('Join')], ['paint', t('Brush')]])}
      <div class="line tools"><span>${t('Find again')}</span><button class="key" data-do="fewer">${t('Fewer rooms')}</button><button class="key" data-do="more">${t('More rooms')}</button></div>
      ${tools(t('Keep out'), [['noGo', t('No-go')], ['noMop', t('No mop')], ['wall', t('Line')]])}
      ${tools(t('Things'), [['door', t('Door')], ['furniture', t('Furniture')], ['erase', t('Take away')]])}
      ${doc.rooms.map((r) => roomRow(r, picked.has(r.id) && tool === 'merge')).join('')}`
  },

  drive() {
    return `<p class="say">${t('Pull the robot in the yellow hollow the way it should go, or use the arrow keys, W A S D or a gamepad. The space bar pauses.')}</p>
      <p class="say quiet">${t('“Wheels only” leaves tracks in the dust, “Cleaning” wipes it. The robot says where it is only now and then; in between, the picture is a guess.')}</p>`
  },

  more() {
    const [old] = S?.worn ?? []
    return go('schedules', t('Times'), t('Clean by itself on set days')) + go('history', t('Past runs'), t('And the maps they made'))
      + go('care', t('Brushes and filter'), old ? t('{part} is at {n}: replace it soon.', { part: [old.part], n: pct(old.percent) }) : t('How worn they are'))
      + go('settings', t('Robot settings'), t('Voice, quiet hours, carpets')) + go('robotmap', t("The robot's own map"), t('What it has saved for itself'))
      + (S?.phone ? go('phone', t('Open on a phone'), t('Scan a code')) : '')
      + (alone ? go('pair', t('Change how the app connects'), t('A computer, or another account'))
        : android ? go('pair', t('Connect to another computer'), t('Scan its code')) : '')
      // In both languages, to be found by who reads only the other one.
      + `<div class="line"><span><b>Dil / Language</b></span>${words(Object.entries(LANGUAGES), language(), 'language')}</div>`
      + go('quit', t('Close the app'), t('Stops the program on the computer'))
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
  if (tab === 'drive') $('lever').innerHTML = words([['toy', t('Wheels only')], ['clean', t('Cleaning|drive')]], S?.mode, 'mode') + words([['slow', t('Slow')], ['normal', t('Normal')], ['fast', t('Fast')]], S?.speed, 'speed')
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
const again = async (want) => { if (await edit('auto', { want })) say(t('There are {rooms} now. Undo brings the old ones back.', { rooms: plural(doc.rooms.length, 'room') })) }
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
  language: inLanguage,
  pair: () => android.again('new'),
  async quit() { if (await ask(t('Close the app?'), t('The robot stays where it is. It will not clean at set times until the app is started again.'), t('Close it'), true)) { try { await api('quit', {}); say(t('The app has stopped. You can close this page.'), 'good', 0) } catch (e) { oops(e) } } },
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
  try { await loadLibrary() } catch (e) { if (done) oops(e) }
  redraw()
  return done
}

// ── Rooms and things on the map ──────────────────────────────────────────
function roomSheet(id) {
  const room = () => doc?.rooms.find((x) => x.id === id), r = room()
  if (!r) return
  const change = async (args) => {
    const at = $('box').scrollTop
    await edit('room', { room: id, ...args })
    if (still() && room()) { roomSheet(id); $('box').scrollTop = at }
  }
  // A name the app gave makes way for that of what the room is.
  const given = (name) => /^Room \d+$/.test(name) || Object.values(ROOM_NAMES).some((n) => n === name || t(n) === name)
  const still = sheet(r.shown, `<p class="quiet">${num(r.area)} m², ${ago(r.cleaned)}</p>
    <h3>${t('Its name')}</h3><input type="text" maxlength="30" value="${esc(r.shown)}" data-change="name" aria-label="${t('Name')}">
    ${words(library.types.filter((k) => k !== 'room').map((k) => [k, t(ROOM_NAMES[k])]), r.type, 'type')}
    <h3>${t('How to clean it')}</h3>${level(t('Suction'), SUCTION, r.suction, 'suction')}${level(t('Water'), WATER, r.water, 'water', 1)}${level(t('How often'), PASSES, r.repeats, 'repeats', 1)}
    <h3>${t('Its floor')}</h3><div class="palette floors">${Object.entries(FLOORS).map(([k, f]) => `<button class="${floorOf(r) === k ? 'on' : ''}" data-do="floor" data-arg="${k}"><img src="${sample(k)}" alt="">${t(f.name)}</button>`).join('')}</div>
    <button class="key big" data-do="clean">${t('Clean this room now')}</button>`, {
    // Nothing else is drawn anew: the press that ended the typing was for a button.
    name: async (input) => { await edit('room', { room: id, name: input.value }); if (still() && room()) retitle(input, room().shown) },
    type: (v) => change(given(room()?.name ?? '') ? { type: v, name: ROOM_NAMES[v] } : { type: v }),
    suction: (v) => change({ suction: Number(v) }),
    water: (v) => change({ water: Number(v) }),
    repeats: (v) => change({ repeats: Number(v) }),
    floor: (v) => change({ floor: v }),
    clean: () => { closeSheet(); task('rooms', { map: doc.id, rooms: [id] }) },
  })
}
function retitle(input, name) { input.value = name; $('box').querySelector('h2').textContent = name }

function itemSheet(item) {
  const title = { door: w('Door'), wall: w('A line not to cross'), noGo: w('No-go area'), noMop: w('No-mop area'), furniture: THINGS[item.type] ?? w('Furniture') }[item.kind]
  const act = async (op, args = {}) => { closeSheet(); await edit(op, { item: item.id, ...args }) }
  let keys = ''
  if (item.kind === 'door') keys = `<button class="key big" data-do="toggle">${item.closed ? t('It is open again') : t('It is closed')}</button><p class="quiet" style="margin-top:10px">${t('Rooms behind a closed door are left out when cleaning.')}</p>`
  if (item.kind === 'furniture') keys = `<button class="key" data-do="turn">${t('Turn')}</button><button class="key" data-do="bigger">${t('Larger')}</button><button class="key" data-do="smaller">${t('Smaller')}</button>`
  sheet(cap(t(title)), `<div class="stack">${keys}<button class="key grave" data-do="remove">${t('Take it away')}</button></div>`, {
    toggle: () => act('toggleDoor'),
    turn: () => act('change', { angle: item.angle + 45 }),
    bigger: () => act('change', { w: item.w * 1.15, d: item.d * 1.15 }),
    smaller: () => act('change', { w: item.w / 1.15, d: item.d / 1.15 }),
    remove: () => act('erase'),
  })
}

function mapMenu() {
  const name = doc && named(doc.name)
  const still = sheet(name ?? t('Get a map'), `${doc ? `<h3>${t('Its name')}</h3><input type="text" maxlength="40" value="${esc(name)}" data-change="name" aria-label="${t('Name')}">
    <h3>${t('Bring it up to date')}</h3>${go('update', t('Add what the robot sees now'), t('For moved furniture and new corners. Rooms and zones stay'))}${go('versions', t('Earlier versions'), t('One is kept at every change'))}${go('send', t('Send no-go areas to the robot'), t('With the lines and closed doors'))}
    <h3>${t('More maps')}</h3>${go('wizard', t('Map again'), t('Makes a new map, this one stays'))}${go('copy', t('Make a copy'))}${go('export', t('Save to a file'))}` : ''}
    ${go('import', t('Open a saved file'))}${go('fromRobot', t('Make a map from what the robot sees now'))}
    ${doc ? `<div class="stack"><button class="key grave" data-do="remove">${t('Delete this map')}</button></div>` : ''}`, {
    name: async (input) => { await edit('rename', { name: input.value }); if (still() && doc) retitle(input, named(doc.name)) },
    async update() { if (await ask(t('Add what the robot sees?'), t('The newest map from the robot is laid over this one. What it saw now wins; the rest, your rooms and your zones stay.'), t('Add it'))) edit('update', { from: 'live' }) },
    versions,
    send: sendZones,
    wizard: () => { closeSheet(); wizard() },
    copy: async () => { closeSheet(); if (await edit('duplicate')) say(t('A copy is in the list of maps.'), 'good') },
    export: async () => {
      try {
        const text = JSON.stringify(await api(`maps/${doc.id}`)), link = document.createElement('a')
        link.download = `${named(doc.name).replace(/[^\p{L}\p{N} ._-]+/gu, '_')}.json`
        if (android) { closeSheet(); return android.save(link.download, text) }
        link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 5000)
      } catch (e) { oops(e) }
    },
    import: () => { closeSheet(); $('file').click() },
    fromRobot: async () => { closeSheet(); try { await api('maps', { from: 'live' }); await loadLibrary() } catch (e) { oops(e) } },
    remove: async () => { if (await ask(t('Delete this map?'), t('“{map}” moves to the bin folder on the computer.', { map: named(doc.name) }), t('Delete it'), true)) await edit('remove') },
  })
}
async function sendZones() {
  closeSheet()
  try { await api('robotmap', { what: 'zones', map: doc.id }); say(t('Sent: no-go areas, lines and closed doors.'), 'good') } catch (e) { oops(e) }
}
$('file').onchange = async () => {
  const [file] = $('file').files
  $('file').value = ''
  if (!file) return
  try {
    let map
    try { map = JSON.parse(await file.text()) } catch { throw new Told('that file is not a map') }
    await api('maps', { import: map })
    await loadLibrary()
    say(t('Map opened.'), 'good')
  } catch (e) { oops(e) }
}

async function versions() {
  const got = await asked(t('Earlier versions'), api(`maps/${doc.id}/versions`))
  if (!got) return
  sheet(t('Earlier versions'), got.versions.map((v) => `<div class="line"><span><b>${when(v.stamp)}</b><small>${num(v.area)} m², ${plural(v.rooms, 'room')}</small></span><button class="link" data-do="back" data-arg="${v.stamp}">${t('Bring back')}</button></div>`).join('') || `<p>${t('None yet. One is kept at every change.')}</p>`, {
    back: async (stamp) => { closeSheet(); await edit('restore', { stamp: Number(stamp) }) },
  })
}

// ── Mapping ──────────────────────────────────────────────────────────────
const MARK = { ok: '<svg viewBox="0 0 24 24"><path d="M4 13l5 5L20 6"/></svg>', no: '<svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg>', soft: '<svg viewBox="0 0 24 24"><path d="M12 3v11M12 18v3"/></svg>', todo: '<svg viewBox="0 0 24 24"><path d="M5 5h14v14H5z" stroke-width="2"/></svg>' }
const check = (kind, text) => `<div class="check ${kind}">${MARK[kind]}<span>${text}</span></div>`
const WHOLE = [w('By day, or with the lights on in every room: it finds its way with a camera'), w('Close off places it gets stuck in, such as under a low bed'), w('Pick up cables, socks and small things'), w('Do not stop it or lift it. If the battery runs low, it charges and goes on by itself')]
const BEFORE = [w('Open the doors of every room'), w('Pick up cables, socks and small things'), w('Leave the lights on: it finds its way with a camera'), w('Close off stairs, and low places it could get stuck in, such as under a bed'), w('Do not move the dock or lift the robot on the way')]
async function wizard() {
  let timer, quiet = false, starting = false, open = true
  let info = await asked(t('Map my home'), api('info'))
  if (!info) return
  const again = async () => {
    const next = await api('info').catch(() => null)
    if (open && next) { info = next; draw() }
  }
  const draw = () => {
    const checks = info.preflight
    const blocked = checks.some((c) => !c.ok && ['dock', 'idle', 'fault'].includes(c.id)) || S.battery < 20
    const fixable = checks.some((c) => !c.ok && c.fix)
    const scroll = $('box').scrollTop
    sheetClosed = null  // drawing it again is not closing it
    sheet(t('Map my home'), `<p class="say">${t('It drives through the home without cleaning, for up to 35 minutes, and nudges walls and furniture to find out where they are. The app then finds the rooms, and you correct them.')}</p>
      <h3>${t('First, by hand')}</h3>${BEFORE.map((s) => check('todo', t(s))).join('')}
      <h3>${t('The robot')}</h3>${checks.map((c) => check(c.ok ? 'ok' : c.soft ? 'soft' : 'no', esc(t(...c.said)))).join('')}
      ${fixable ? `<div class="stack"><button class="key" data-do="fix">${t('Put these right')}</button></div>` : ''}
      <label class="line" style="margin-top:12px"><span>${t('Clean quietly on the way')}<small>${t('Takes about three times as long, but gets into every corner')}</small></span><input type="checkbox" data-change="quiet" ${quiet ? 'checked' : ''}></label>
      <button class="key big" data-do="go" ${blocked || starting ? 'disabled' : ''}>${starting ? t('Starting…') : t('Start mapping')}</button>`, {
      fix: async () => { try { await api('preflight', {}) } catch (e) { oops(e) } again() },
      quiet: (input) => { quiet = input.checked },
      go: async () => {
        if (starting) return
        starting = true
        clearInterval(timer)
        draw()
        try {
          await api('task', { what: 'map', quietClean: quiet })
          show('2d')
          flat.follow = false
          showCamera()
          say(t('Mapping. Let it finish by itself.'), 'good')
        } catch (e) { oops(e) }
        if (open) closeSheet()
      },
    })
    $('box').scrollTop = scroll
    sheetClosed = () => { open = false; clearInterval(timer) }
  }
  draw()
  timer = setInterval(() => { if (!starting) again() }, 4000)
}

// ── Settings and care ────────────────────────────────────────────────────
async function settingsSheet() {
  let info = await asked(t('Robot settings'), api('info')), still, sent = 0
  if (!info) return
  // What is pressed shows at once, and then as the robot has it.
  const set = async (name, value) => {
    const old = info, mine = ++sent
    info = { ...info, [name]: value }
    draw()
    const next = await setting(name, value)
    if (!still() || mine !== sent) return
    info = next ?? old
    draw()
  }
  const flip = (name) => (v) => set(name, Number(v))
  const draw = () => {
    if (still && document.activeElement?.type === 'time') return  // not while somebody types in it
    const at = $('box').scrollTop, hours = Math.abs(info.zoneShift ?? 0) / 60
    still = sheet(t('Robot settings'), `<h3>${t('Quiet hours')}</h3>${onOff(t('Do not disturb'), info.dnd, 'dnd', t('No voice, and no cleaning by its own plans'))}
    <div class="line"><span>${t('From|time')}</span><input type="time" value="${esc(info.dndStart)}" data-change="dndStart" aria-label="${t('From|time')}"><span style="flex:none">${t('To|time')}</span><input type="time" value="${esc(info.dndEnd)}" data-change="dndEnd" aria-label="${t('To|time')}"></div>
    <p class="quiet">${!hours ? t('These are your own times.') : info.zoneShift > 0 ? t("These are your own times. The robot's clock runs {n} hours ahead, and the app allows for that.", { n: hours }) : t("These are your own times. The robot's clock runs {n} hours behind, and the app allows for that.", { n: hours })}</p>
    <h3>${t('Voice')}</h3><div class="line"><span style="flex:0 0 72px">${info.volume ? pct(info.volume) : t('Muted')}</span><input type="range" min="0" max="100" step="5" value="${info.volume ?? 0}" data-change="volume" aria-label="${t('Voice volume')}"></div>
    <h3>${t('Cleaning|settings')}</h3>${level(t('Suction'), SUCTION, info.suction, 'suction')}${level(t('Water'), WATER, info.water, 'water', 1)}
    ${onOff(t('Stronger on carpet'), info.carpet, 'carpet')}${onOff(t('Go on after charging'), info.resume, 'resume', t('When the battery does not last for all of it'))}${onOff(t('Keep a map in the robot'), info.saveMap, 'saveMap', t('Needed for areas and no-go zones'))}
    <p class="quiet" style="margin-top:16px">${t('So far it has cleaned {area} m² in {n} runs.', { area: info.totals?.area, n: info.totals?.runs })}</p>`, {
      volume: (i) => set('volume', Number(i.value)), suction: flip('suction'), water: flip('water'), carpet: flip('carpet'), resume: flip('resume'), saveMap: flip('saveMap'), dnd: flip('dnd'),
      dndStart: (i) => i.value && set('dndStart', i.value),
      dndEnd: (i) => i.value && set('dndEnd', i.value),
    })
    $('box').scrollTop = at
  }
  draw()
}

async function careSheet(info) {
  info ??= await asked(t('Brushes and filter'), api('info'))
  if (!info) return
  const left = (p) => (p?.hours != null ? t('{n} left, for {hours} hours', { n: pct(p.percent), hours: p.hours }) : t('{n} left', { n: pct(p?.percent) }))
  const part = (id, name, p) => `<div class="line"><span><b>${name}</b><div class="wear"><i class="${p?.percent <= 10 ? 'low' : ''}" style="width:${p?.percent ?? 0}%"></i></div><small>${left(p)}</small></span><button class="link" data-do="reset" data-arg="${id}">${t('It is new')}</button></div>`
  sheet(t('Brushes and filter'), `${part('main', t('Main brush'), info.mainBrush)}${part('side', t('Side brush'), info.sideBrush)}${part('filter', t('Filter'), info.filter)}
    <p class="quiet" style="margin-top:14px">${t('Empty the dust box after each clean, wipe the camera now and then, and cut hair off the brushes.')}</p>`, {
    reset: async (id) => {
      if (!(await ask(t('Is it new?'), t('The counter starts again at 100 %.'), t('Yes, it is new')))) return careSheet(info)
      const next = await asked(t('Brushes and filter'), api('reset', { part: id }))
      if (next) careSheet(next)
    },
  })
}

const KINDS = { everything: w('Everything'), rooms: w('Rooms'), area: w('An area'), spot: w('One spot'), mapping: w('Mapping|run'), driving: w('Driving|run'), robot: w('Started at the robot') }
async function historySheet() {
  const got = await asked(t('Past runs'), api('history'))
  if (!got) return
  const row = (time, title, more, button) => `<div class="line"><span><b>${when(time)}</b><small>${[title, ...more].filter(Boolean).join(', ')}</small></span>${button}</div>`
  const mine = got.runs.map((r) => {
    const time = plural(Math.round((r.ended - r.started) / 60000), 'minute')
    return row(r.started, r.kind === 'rooms' && r.rooms?.length ? esc(list(r.rooms.map(named))) : t(KINDS[r.kind] ?? KINDS.robot), [
      r.kind === 'mapping' ? t('{area} m² seen in {time}', { area: r.area, time }) : t('{area} m² in {time}', { area: r.cleaned ?? 0, time }),
      r.finished === false && t('ended early'), r.savedByRobot === false && t('not saved by the robot'),
    ], r.map ? `<button class="link" data-do="fromRun" data-arg="${r.id}">${t('Make a map')}</button>` : '')
  }).join('')
  const theirs = got.account.map((r) => row(r.start, r.finished ? t('Finished') : t('Ended early'), [r.minutes ? plural(r.minutes, 'minute') : ''], `<button class="link" data-do="fromAccount" data-arg="${r.start}">${t('Make a map')}</button>`)).join('')
  const make = async (route, body) => { try { await api(route, body); await loadLibrary(); say(t('Map made from that run.'), 'good') } catch (e) { oops(e) } }
  sheet(t('Past runs'), `<h3>${t('Seen by this app')}</h3>${mine || `<p class="quiet">${t('Nothing yet.')}</p>`}<h3>${t('Kept in your Xiaomi account')}</h3>${theirs || `<p class="quiet">${esc(got.problem ? cap(t(...got.problem)) : t('Nothing there.'))}</p>`}`, {
    fromRun: (id) => { closeSheet(); make('maps', { from: 'run', run: Number(id) }) },
    fromAccount: (start) => { closeSheet(); say(t('Fetching that run…')); make('history', { start: Number(start) }) },
  })
}

async function scheduleSheet() {
  const got = await asked(t('Times'), api('schedules'))
  if (!got) return
  let { schedules } = got
  const days = new Set([1, 2, 3, 4, 5]), rooms = [...chosen]
  let what = rooms.length && how === 'rooms' ? 'rooms' : 'all', at = '10:00'
  const save = async (all) => {
    const next = await asked(t('Times'), api('schedules', { schedules: all }))
    if (next) { schedules = next.schedules; draw() }
  }
  const names = (ids) => esc(list(ids.map((id) => roomName(id) ?? t('a room'))))
  // Rooms have names only in the map they are of.
  const where = (s) => {
    if (!s.rooms.length) return t('everything')
    if (!s.map || s.map === doc?.id) return names(s.rooms)
    const map = library.maps.find((m) => m.id === s.map)
    return `${plural(s.rooms.length, 'room')} (${map ? esc(named(map.name)) : t('no such map')})`
  }
  const describe = (s) => `${s.days.length === 7 ? t('Every day') : [1, 2, 3, 4, 5, 6, 0].filter((d) => s.days.includes(d)).map((d) => t(DAYS[d])).join(', ') || t('Never')}: ${where(s)}`
  const draw = () => {
    const scroll = $('box').scrollTop
    sheet(t('Times'), `${schedules.map((s) => `<div class="line"><span><b>${esc(s.time)}</b><small>${describe(s)}</small></span><button class="link" data-do="drop" data-arg="${s.id}">${t('Remove')}</button></div>`).join('') || `<p>${t('It does not clean by itself yet.')}</p>`}
    <h3>${t('Add a time')}</h3><div class="line"><span>${t('At|time')}</span><input type="time" value="${at}" data-change="at" aria-label="${t('At|time')}"></div>
    <div class="days">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button class="key ${days.has(d) ? 'on' : ''}" data-do="day" data-arg="${d}" aria-pressed="${days.has(d)}">${t(DAYS[d])}</button>`).join('')}</div>
    ${rooms.length ? words([['all', t('Everything')], ['rooms', names(rooms)]], what, 'what') : `<p class="quiet">${t('Cleans everything. To clean some rooms only, choose them under Clean first.')}</p>`}
    <button class="key big" data-do="add" ${days.size ? '' : 'disabled'}>${t('Add')}</button>
    <p class="quiet" style="margin-top:12px">${t('Works only while the app is open on the computer, and the computer is awake.')}</p>`, {
      at: (i) => { at = i.value || at },
      day: (d) => { d = Number(d); days.has(d) ? days.delete(d) : days.add(d); draw() },
      what: (v) => { what = v; draw() },
      add: () => save([...schedules, { time: at, days: [...days], rooms: what === 'rooms' ? rooms : [], map: doc?.id }]),
      drop: (id) => save(schedules.filter((s) => s.id !== id)),
    })
    $('box').scrollTop = scroll
  }
  draw()
}

async function robotMapSheet() {
  const got = await asked(t("The robot's own map"), api('robotmap', { what: 'status' }))
  if (!got) return
  sheet(t("The robot's own map"), `<p>${got.saved === null ? t('No account is connected, so this cannot be checked.') : got.saved ? t('The robot has saved a map. It uses it to clean areas and to keep out of no-go zones.') : t('The robot has not saved a map yet. It does that after a run it finishes by itself.')}</p>
    <p class="quiet" style="margin-top:8px">${t('The maps in this app are separate and stay on this computer.')}</p>
    <div class="stack">${doc ? `<button class="key" data-do="send">${t('Send my no-go areas and lines to it')}</button>` : ''}<button class="key grave" data-do="forget">${t("Delete the robot's map")}</button></div>`, {
    send: sendZones,
    forget: async () => {
      if (!(await ask(t("Delete the robot's map?"), t('The robot forgets the home and has to map it again. The maps in this app stay.'), t('Delete it'), true))) return
      try { await api('robotmap', { what: 'delete' }); say(t("The robot's map was deleted."), 'good') } catch (e) { oops(e) }
    },
  })
}

async function phoneSheet() {
  const got = await asked(t('Open on a phone'), api('phone'))
  if (!got) return
  const { url, rows } = got
  sheet(t('Open on a phone'), `<p>${t("Point the phone's camera at the code. The phone has to be on the same Wi-Fi.").replace('Wi-Fi', '<span style="white-space:nowrap">Wi-Fi</span>')}</p><canvas id="qrcode"></canvas>
    <p class="say">${t('To keep it as an app on an iPhone, press Share, then Add to Home Screen.')}</p><p class="address">${esc(url)}</p>`)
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
  const want = wanted(), moving = Boolean(want.drive || want.turn)
  if (moving || sent) api('stick', { ...want, who, n: ++count }, 3000).catch(() => {})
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
  const text = S.mode === 'clean' ? `<b>${num(covered.size * 0.0025, 1)} m²</b>${t('wiped')}` : `<b>${num(driven, 1)} m</b>${t('driven')}`
  if ($('score').innerHTML !== text) $('score').innerHTML = text
}
$('score').onclick = () => { trail = []; covered = new Set(); driven = 0; redraw() }

render()
show('2d')
poll()

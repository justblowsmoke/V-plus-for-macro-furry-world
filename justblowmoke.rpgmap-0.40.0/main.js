// RPG Map for Voyage+ - justblowmoke.rpgmap 0.40.0: your world in 3D. The flat map underneath only works out where everything is
// One classic script. No imports. Talks to Voyage+ only through VP.
(function () {
  'use strict';
  const T = VP.tools;
  const ID = VP.info.id;
  const FLAG = 'vpSpriteRefresh';           // the key the world's trigger writes (write-boolean)

  // ---------- data shipped with the package ----------
  let DATA = { regions: {}, locations: {}, areas: {}, sizeBands: {}, traitNames: [] };
  try { DATA = JSON.parse(VP.file('data/places.json') || '{}'); } catch (e) { T.log('places.json: ' + e.message); }
  const BANDS = Object.keys(DATA.sizeBands || {}).sort((a, b) => b.length - a.length);

  // ---------- state ----------
  const S = {
    loaded: false, probed: false, castLog: {}, mode: 'auto', saveArea: null,
    loc: null, area: null, me: null, myBand: 'Medium',
    cast: {},            // name -> {band, species, clothes[], seed, isMe}
    sprites: {},         // name -> {seed}  (kept in files)
    flagPath: null,
    win: null, canvas: null, hint: null, raf: 0,
    map: null, maps: {}, mapLoc: null, cur: null, onLink: false, px: 0, py: 0, dir: 0, step: 0, keys: {},
    npcPos: {}, events: [], stepCool: {}, squat: null, layer: null, menuTick: 0, saved: null, moved: false,
    bar: null, menu: null, menuSig: '', stepRatio: 20, focus: null, strip: null, factions: null, warpSet: {}, bodyReturn: null, revealed: {}, pose: {}, myPose: 'stand', style: 'poly', cities: {}, mark: null, found: {}, combat: {}, combatPend: {}, combatNotes: {}, combatLog: [], bases: {}, bigMul: 1, tz: 0, cityReturn: null, portals: [], riftFrom: null, myItems: [], phoneLog: {}, phoneBands: {}, photos: [], phoneNew: 0, turnNo: 0, fx: [], outer: null, dead: {}, winOpened: false, probedStory: false,
    bed: {}, fit: {}, lifeOff: false, aboard: null, shipReturn: null, riding: null, knownBoats: [], searched: false, sunk: [], bumpAt: 0, act: {}, met: {}, gone: {}, pending: [], guest: {}, crowdOff: false, humanWorld: false, clips: [], clipNew: 0, replay: null, pics: {}, figs: {}, figTry: {}, figBusy: null, figEdit: null, picWho: '', picView: null, deaths: {}, deadNow: {}, meDead: false, camLive: false, fromText: false, dev: null, devSet: null, devOpen: false, devEl: null,
    muted: false, sentNotes: [], lineOut: false, lastLine: '',
  };

  // ---------- small helpers ----------
  function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { let a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function hsl(h, s, l) { return 'hsl(' + Math.round(h) + ',' + Math.round(s) + '%,' + Math.round(l) + '%)'; }
  function strings(o, out, depth) {
    if (depth > 6 || o == null) return out;
    if (typeof o === 'string') { out.push(o); const tn = (DATA.traitIds || {})[o]; if (tn) out.push(tn); return out; }
    if (Array.isArray(o)) { for (const x of o) strings(x, out, depth + 1); return out; }
    if (typeof o === 'object') { for (const k in o) strings(o[k], out, depth + 1); }
    return out;
  }
  function findKey(o, key, path, depth, hits) {
    if (!o || typeof o !== 'object' || depth > 7) return hits;
    for (const k of Object.keys(o)) {
      const p = path.concat(Array.isArray(o) ? Number(k) : k);
      if (k === key) hits.push({ path: p, value: o[k] });
      else findKey(o[k], key, p, depth + 1, hits);
    }
    return hits;
  }

  // ---------- reading the save (no guessed field names: we match known names) ----------
  // Trait names only: never the text inside a trait (its excludedBy lists name other size bands).
  function traitNames(entry) {
    const t = entry && entry.traits, out = [];
    const one = x => { if (typeof x === 'string') out.push((DATA.traitIds || {})[x] || x);
      else if (x && typeof x === 'object') { if (x.name) out.push(x.name); if (x.id) out.push((DATA.traitIds || {})[x.id] || x.id); } };
    if (Array.isArray(t)) t.forEach(one); else if (t && typeof t === 'object') for (const k in t) { one(k); one(t[k]); }
    return out;
  }
  function lookText(entry) {
    if (!entry) return '';
    return [entry.visualDescription, entry.basicInfo && (typeof entry.basicInfo === 'string' ? entry.basicInfo : JSON.stringify(entry.basicInfo)), entry.description]
      .filter(Boolean).join(' ').toLowerCase();
  }
  const BAND_WORDS = [  // description words -> size band, most specific first
    [/reduced[- ]dust/, 'Reduced Dust'], [/\bdust[- ](sized|scale|size)\b/, 'Dust'], [/\bspeck[- ]?(sized|scale|size)?\b/, 'Speck'], [/\binchling\b/, 'Inchling'],
    [/extreme[- ]leviathan|\bleviathan/, 'Extreme Leviathan'], [/\bcolossus|\bcolossal[- ](sized|scale)/, 'Colossus'], [/very[- ]large/, 'Very Large'],
    [/\bgiant[- ]?(sized|scale|size)?\b/, 'Giant'], [/\btiny[- ](sized|scale|size)\b/, 'Tiny'], [/\bsmall[- ](sized|scale|size)\b/, 'Small'],
    [/\bmedium[- ](sized|scale|size)\b/, 'Medium'], [/\blarge[- ](sized|scale|size)\b/, 'Large'],
  ];
  // Size bands are the world's factions. Look for a faction field on the NPC, then in the save's factions.
  function factionBand(entry, id, name, factions) {
    const hits = [];
    (function walk(o, depth, key) {
      if (!o || depth > 5) return;
      if (typeof o === 'string') { if (/faction/i.test(key || '')) { const b = BANDS.find(x => x === o || (DATA.traitIds || {})[o] === x); if (b) hits.push(b); } return; }
      if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1, key); return; }
      if (typeof o === 'object') for (const k in o) walk(o[k], depth + 1, /faction/i.test(k) ? k : key);
    })(entry, 0, '');
    if (hits.length) return { band: hits[0], from: 'faction' };
    if (factions) for (const fk in factions) {
      const f = factions[fk], b = BANDS.find(x => x === fk || (f && (f.name === x || f.id === x)));
      if (!b || !f) continue;
      const blob = JSON.stringify(f);
      if ((id && blob.indexOf('"' + id + '"') >= 0) || (name && blob.indexOf('"' + name + '"') >= 0)) return { band: b, from: 'faction list' };
    }
    return null;
  }
  function bandOf(entry, npc, factions) {
    const names = new Set(traitNames(entry));
    for (const b of BANDS) if (names.has(b)) return { band: b, from: 'trait' };
    if (!npc) return null;                                   // players: traits only
    const fb = factionBand(entry, entry && entry.id, entry && (entry.properName || entry.name), factions);
    if (fb) return fb;
    const t = lookText(entry);
    for (const [re, b] of BAND_WORDS) if (re.test(t)) return { band: b, from: 'description' };
    return null;
  }
  const SPECIES_KEYS = ['Human','Mouse','Cat','Fox','Spider','Lizard','Wolf','Dog','Raven','Parrot','Monitor Lizard','Horse','Bear','Big Cat','Alligator','Elephant','Moose','Crocodile','Seal','Whale','Rhinoceros','Allosaurus','Brontosaurus','Stegosaurus','Velociraptor','Dragon','Pegasus','Griffin','Unicorn','Rabbit','Stoat','Sugar glider','Guinea pig','Raccoon','Red panda','Coyote','Bobcat','Goat','Sheep','Pig','Chicken','Lion','Tiger','Snow leopard','Cheetah','Cougar','Cow','Elk','Ostrich',
    'Deer','Otter','Squirrel','Hyena','Kangaroo','Skunk','Ferret','Panda','Bat','Shark','Dolphin','Hamster','Rat','Jackal','Lynx','Leopard','Jaguar','Panther','Badger','Opossum','Hedgehog','Bunny','Kitsune','Husky'];
  const SPECIES_ALIAS = { vixen: 'Fox', kitsune: 'Fox', bunny: 'Rabbit', husky: 'Dog', doe: 'Deer', stag: 'Deer', buck: 'Deer', feline: 'Cat', canine: 'Dog', lupine: 'Wolf', vulpine: 'Fox', equine: 'Horse', bovine: 'Cow', reptile: 'Lizard', panther: 'Big Cat', leopard: 'Big Cat', jaguar: 'Big Cat', lynx: 'Bobcat', jackal: 'Coyote' };
  function speciesOf(entry) {
    const names = new Set(traitNames(entry));
    for (const s of SPECIES_KEYS.slice().sort((a, b) => b.length - a.length)) if (names.has(s)) return { species: SPECIES_ALIAS[s.toLowerCase()] || s, from: 'trait' };
    const t = lookText(entry); let best = null, at = 1e9;
    const words = SPECIES_KEYS.map(s => s.toLowerCase()).concat(Object.keys(SPECIES_ALIAS));
    for (const w of words) { const m = t.search(new RegExp('\\b' + w + 's?\\b')); if (m >= 0 && m < at) { at = m; best = w; } }
    if (best) { const k = SPECIES_ALIAS[best] || SPECIES_KEYS.find(s => s.toLowerCase() === best); return { species: k, from: 'description' }; }
    return { species: 'Human', from: 'default' };
  }
  const CLOTHES = ['Jeans','Jean Shorts','Basketball Shorts','Short Shorts','Bikini Bottom','Slacks','Sweat Pants','Yoga Pants','Skirt','Hot Pants','Compression Pants','Long Sleeve','UV Shirt','Swim Trunks','Speedo','T-Shirt','Tube Shirt','V-Neck','Polo','Sports Bra','Bikini Top','Crop Top','Hoodie','Compression Shirt','Halter Top','Turtleneck','Tunic'];
  function clothesOf(entry) { const set = new Set(traitNames(entry)); return CLOTHES.filter(c => set.has(c)); }
  // "white blouse", "navy blue skirt" -> colours for the top and the bottom
  const TOPS = 'blouse|shirt|t-shirt|tee|top|hoodie|jacket|sweater|vest|tank|bra|coat|tunic|polo|turtleneck|uniform|dress';
  const BOTTOMS = 'skirt|pants|jeans|shorts|trousers|slacks|leggings|trunks|bottoms';
  function garmentColours(entry) {
    const t = lookText(entry), out = {};
    const find = list => { const re = new RegExp('\\b(' + COLORS.map(c => c[0]).join('|') + ')\\b(?:\\s+\\w+){0,2}?\\s+(' + list + ')\\b'); const m = t.match(re); return m ? COLORS.find(c => c[0] === m[1]) : null; };
    out.top = find(TOPS); out.bottom = find(BOTTOMS);
    if (/\bnavy\b[^.]{0,20}\b(skirt|pants|trousers|slacks)/.test(t)) out.bottom = ['navy', 225, 50, 25];
    return out;
  }

  function placeFrom(partyState) {
    const blob = JSON.stringify(partyState || {});
    let loc = null, area = null, best = 0;
    for (const id in DATA.locations) {
      const L = DATA.locations[id];
      for (const n of [id, L.name]) if (n && n.length > best && blob.indexOf('"' + n + '"') >= 0) { loc = id; best = n.length; }
    }
    best = 0;
    for (const id in DATA.areas) {
      const A = DATA.areas[id];
      if (loc && A.loc !== loc) continue;
      for (const n of [id, A.name]) if (n && n.length > best && blob.indexOf('"' + n + '"') >= 0) { area = id; best = n.length; }
    }
    if (!loc && area) loc = DATA.areas[area].loc;
    return { loc, area };
  }

  async function probe(s) {
    // One-time look at the save's shape, so the next build can use real field names.
    try {
      for (const sec of Object.keys(s)) {
        const names = Object.keys(s[sec] || {});
        T.log('probe ' + sec + ': ' + names.length + ' entries, first: ' + names[0]);
        if (names[0] && s[sec][names[0]] && typeof s[sec][names[0]] === 'object')
          T.log('probe ' + sec + ' keys: ' + Object.keys(s[sec][names[0]]).join(', ').slice(0, 400));
      }
      const st = await T.save.status();
      T.log('probe status: ' + JSON.stringify(st).slice(0, 450));
    } catch (e) { T.log('probe: ' + e.message); }
  }

  function findLoc(place) {
    if (!place) return null;
    if (DATA.locations[place]) return place;
    const low = String(place).toLowerCase();
    for (const id in DATA.locations) if ((DATA.locations[id].name || '').toLowerCase() === low) return id;
    return null;
  }
  function findArea(area, loc) {
    if (!area) return null;
    if (DATA.areas[area]) return area;
    const low = String(area).toLowerCase().replace(/_/g, ' ');
    for (const id in DATA.areas) { const A = DATA.areas[id]; if ((!loc || A.loc === loc) && (A.name || '').toLowerCase().replace(/_/g, ' ') === low) return id; }
    return null;
  }
  const js = (v, n) => String(JSON.stringify(v)).slice(0, n);
  const same = (a, b, loc) => a && b && (a === b || String(a).toLowerCase() === String(b).toLowerCase() || (loc && findLoc(a) === loc));

  async function readGame(quiet) {
    const s = await T.save.read(['characters', 'npcs', 'parties', 'factions']);
    if (!S.probed) { await probe(s); }
    const chars = s.characters || {}, npcs = s.npcs || {}, parties = s.parties || {};
    let me = await T.me();
    const pcNames = Object.keys(chars);
    if (!me && pcNames.length === 1) me = pcNames[0];
    if (!me) T.log('me() is null and the save has ' + pcNames.length + ' player characters; scaling against Medium.');
    S.me = me;

    // Where the party is: save.status() names the place and the area.
    let st = null; try { st = await T.save.status(); } catch (e) { T.log('status: ' + e.message); }
    S.status = st || S.status || null;
    S.turnNo = st && typeof st.turn === 'number' ? st.turn : (S.turnNo || 0) + 1;
    let loc = findLoc(st && st.place), area = findArea(st && st.area, loc);
    if (!loc) {   // fallback: look for known names in partyState
      const pid = Object.keys(parties)[0];
      const pl = placeFrom(pid ? (parties[pid].partyState || parties[pid]) : null);
      loc = pl.loc; area = area || pl.area;
    }
    if (loc) {
      if (loc !== S.loc) S.saveArea = null;
      S.loc = loc;
      const raw = st && st.area && !area && String(st.area).toLowerCase() !== String((DATA.locations[loc] || {}).name || loc).toLowerCase() ? String(st.area) : null;   // an area the story made up: a map of its own, by its name
      S.area = area || raw || (DATA.locations[loc] || {}).entry || null;
    } else T.log('place not in the world file: ' + (st && st.place) + ' / ' + (st && st.area) + ' (a generated place? the map uses a single zone)');
    if (!loc && st && st.place) { S.loc = String(st.place); S.area = st.area || null; }

    // Who is here: player characters, and NPCs whose currentLocation is this place.
    const cast = {};
    S.factions = s.factions || null;
    S.myItems = me && chars[me] ? Array.from(new Set(strings(chars[me].inventory, [], 0))).filter(x => x.length > 3 && x.length < 80) : [];
    { const q = me && chars[me], st2 = q && [q.status, q.condition, q.state].filter(v => typeof v === 'string').join(' '); S.meDead = !!(q && (q.isDead === true || q.dead === true || q.isAlive === false || /\b(?:dead|deceased|killed)\b/i.test(st2 || ''))); }
    try { readPhone(me ? chars[me] : null); } catch (e) { T.log('phone: ' + e.message); }
    for (const n of pcNames) { cast[n] = mk(n, chars[n], n === me, null); cast[n].sec = 'characters'; cast[n].key = n; readCombat(n, chars[n]); }
    for (const k of Object.keys(npcs)) {
      const npc = npcs[k]; if (!npc || typeof npc !== 'object' || !npc.currentLocation) continue;
      if (npc.status && /dead|gone|left|killed|crushed|deceased/i.test(String(npc.status))) {
        const nm = npc.properName || npc.name || k, pp = S.npcPos[nm];
        if (/dead|killed|crushed|deceased/i.test(String(npc.status)) && S.cast[nm] && pp && !S.dead[nm]) { S.dead[nm] = true; S.deadNow[nm] = { cast: S.cast[nm], at: { x: pp.x, y: pp.y }, status: String(npc.status) }; addFx('death', null, nm, { at: { x: pp.x, y: pp.y } }); T.log('death: ' + nm); }
        continue;
      }
      if (!same(npc.currentLocation, S.loc, S.loc) && !same(npc.currentLocation, st && st.place)) continue;
      const name = npc.properName || npc.name || k;
      cast[name] = mk(name, npc, false, findArea(npc.currentArea, S.loc) || npc.currentArea || null); cast[name].sec = 'npcs'; cast[name].key = k; readCombat(name, npc);
    }
    if (!S.probed) {
      S.probed = true;
      try {
        if (me && chars[me]) T.log('probe2 my trait names: ' + Array.from(new Set(traitNames(chars[me]))).filter(x => !/^[A-Za-z0-9_-]{8}$/.test(x)).join(', ').slice(0, 400));
        const k = Object.keys(npcs).find(q => npcs[q] && npcs[q].currentLocation);
        if (k) { const n = npcs[k]; T.log('probe2 npc ' + k + ': loc=' + n.currentLocation + ' area=' + n.currentArea + ' status=' + js(n.status, 80) + ' traits=' + js(n.traits, 250)); T.log('probe2 npc look: ' + String(n.visualDescription || '').slice(0, 300)); }
        const fs = s.factions || {}, fk = Object.keys(fs);
        T.log('probe3 factions: ' + fk.length + ' (' + fk.slice(0, 12).join(', ') + ')' + (fk[0] && fs[fk[0]] ? '; keys: ' + Object.keys(fs[fk[0]]).join(', ').slice(0, 200) : ''));
        if (k) { const hits = []; (function w(o, path, d) { if (!o || typeof o !== 'object' || d > 5) return; for (const kk in o) { if (/faction/i.test(kk)) hits.push(path + kk + '=' + js(o[kk], 80)); w(o[kk], path + kk + '.', d + 1); } })(npcs[k], '', 0);
          T.log('probe3 faction fields on ' + k + ': ' + (hits.join(' | ') || 'none').slice(0, 400)); }
        const pid = Object.keys(parties)[0];
        if (pid) T.log('probe2 triggerWritable: ' + js(parties[pid].triggerWritable, 300));
      } catch (e) { T.log('probe2: ' + e.message); }
    }
    for (const n in cast) { const c = cast[n]; const line = n + ': ' + c.species + ' (' + c.speciesFrom + '), ' + c.band + ' (' + c.bandFrom + ')' + (c.look ? ', ' + c.look.name : '') + (c.area ? ' @' + c.area : '');
      if (S.castLog[n] !== line) { S.castLog[n] = line; T.log('cast ' + line); } }
    S.cast = cast;
    S.myBand = (me && cast[me] && cast[me].band) || 'Medium';
    S.humanWorld = !!(me && chars[me] && traitNames(chars[me]).some(x => x === 'Human World' || x === 'JQKFhgyc'));
    if (S.mode === 'auto') for (const n in cast) if (!S.sprites[n]) S.sprites[n] = { seed: hash(n) };

    // The world's trigger: find the flag it writes, wherever Voyage keeps it.
    const hits = findKey(s, FLAG, [], 0, []);
    if (hits.length && (!S.flagPath || JSON.stringify(S.flagPath) !== JSON.stringify(hits[0].path))) {
      S.flagPath = hits[0].path; T.log('trigger flag found at: ' + JSON.stringify(S.flagPath).slice(0, 300));
    }
    if (S.mode === 'trigger' && !hits.length) for (const n in cast) if (!S.sprites[n]) S.sprites[n] = { seed: hash(n) };   // the world has no such trigger (yet): draw everyone anyway
    if (!quiet) for (const h of hits) if (h.value === true) await fireTrigger(h.path);
    if (quiet) { posesFromSave(chars, npcs); try { readPoses(await storyNow(null, true)); } catch (e) { T.log('story: ' + e.message); } }
  }
  const COLORS = [
    ['black', 0, 0, 14], ['ebony', 0, 0, 14], ['white', 0, 0, 92], ['snow', 0, 0, 94], ['silver', 210, 8, 70], ['grey', 0, 0, 55], ['gray', 0, 0, 55],
    ['cream', 40, 55, 84], ['tan', 33, 45, 62], ['beige', 35, 40, 70], ['sandy', 38, 45, 66], ['golden', 42, 70, 55], ['gold', 42, 70, 55],
    ['blonde', 45, 65, 68], ['orange', 24, 85, 52], ['ginger', 22, 80, 50], ['russet', 15, 60, 38], ['red', 2, 65, 42], ['crimson', 350, 70, 38],
    ['chestnut', 18, 55, 32], ['chocolate', 22, 45, 25], ['brown', 25, 45, 32], ['blue', 215, 55, 50], ['teal', 180, 50, 40], ['green', 120, 35, 40],
    ['navy', 225, 50, 25], ['purple', 275, 40, 45], ['violet', 275, 45, 55], ['pink', 335, 60, 72], ['yellow', 52, 80, 58],
  ];
  function lookOf(entry) {
    const t = lookText(entry);
    if (!t) return null;
    // a colour that describes the body ("brown fur", "crimson scales"), not the clothes ("red hoodie")
    const BODYW = 'fur|furred|scales|scaled|skin|skinned|hide|coat|feathers|feathered|pelt|plumage|mane', CLOTHW = 'shirt|blouse|top|hoodie|jacket|dress|skirt|pants|jeans|shorts|trousers|bikini|bra|tank|sweater|vest|coat|uniform|scarf|hat|cap|shoes|boots|socks|trunks|tee|t-shirt|crop|swimsuit|robe|collar|tie';
    let best = null, at = 1e9, fall = null, fat = 1e9;
    for (const c of COLORS) {
      const re = new RegExp('\\b' + c[0] + '\\b(?:[\\s-]+\\w+){0,2}?[\\s-]+(' + BODYW + ')\\b'), m = t.search(re);
      if (m >= 0 && m < at) { at = m; best = c; }
      const re2 = new RegExp('\\b' + c[0] + '\\b(?![\\s-]+(?:\\w+[\\s-]+){0,2}?(?:' + CLOTHW + ')\\b)'), m2 = t.search(re2);
      if (m2 >= 0 && m2 < fat) { fat = m2; fall = c; }
    }
    best = best || fall;
    if (!best) return null;
    return { name: best[0], h: best[1], s: best[2], l: best[3], pale: /white|cream|pale|light/.test(t.replace(best[0], '')) };
  }
  function mk(name, entry, isMe, area) {
    const b = bandOf(entry, !isMe && !(entry && entry.characterName), S.factions), sp = speciesOf(entry);
    const traits = traitNames(entry);
    return { band: b ? b.band : 'Medium', bandFrom: b ? b.from : 'default', species: sp.species, speciesFrom: sp.from,
      clothes: clothesOf(entry), wear: garmentColours(entry), look: lookOf(entry), area, isMe, adult: adultFrom(entry),
      gender: (entry && entry.gender) || '', lookText: lookText(entry), traits: traits };
  }

  async function fireTrigger(path) {
    // Generate a sprite for everyone in the scene who has none yet, redraw the rest from their
    // current traits (species, clothing, size band), then clear the flag.
    let made = 0;
    for (const n in S.cast) if (!S.sprites[n]) { S.sprites[n] = { seed: hash(n) }; made++; }
    for (const k in spriteCache) delete spriteCache[k];
    T.log('trigger fired: ' + made + ' new sprites, ' + Object.keys(S.cast).length + ' in scene');
    const sec = path[0];
    try {
      const r = await T.save.edit([sec], [{ op: 'set', path: path, value: false, expect: true }]);
      if (!r || !r.ok) T.log('clearing flag: ' + ((r && r.error) || 'no answer'));
    } catch (e) { T.log('clearing flag: ' + e.message); }
  }

  // ---------- sprite generation (procedural 2.5D chibi, 4 directions \u00d7 3 frames) ----------
  const TAILS = { bushy: ['Fox','Wolf','Squirrel','Skunk','Raccoon','Red panda','Coyote','Dog','Sugar glider','Stoat'],
    thin: ['Cat','Mouse','Rat','Big Cat','Lion','Tiger','Snow leopard','Cheetah','Cougar','Bobcat','Horse','Unicorn','Pegasus','Cow','Rat'],
    thick: ['Lizard','Monitor Lizard','Alligator','Crocodile','Allosaurus','Brontosaurus','Stegosaurus','Velociraptor','Dragon'] };
  const WINGS = ['Dragon','Pegasus','Griffin','Raven','Parrot','Chicken','Ostrich'];
  const SCALY = ['Lizard','Monitor Lizard','Alligator','Crocodile','Allosaurus','Brontosaurus','Stegosaurus','Velociraptor','Dragon'];
  const kind = (sp, table) => { for (const k in table) if (table[k].indexOf(sp) >= 0) return k; return null; };

  // ---------- more sprite styles: HD 3D (baked, key and rim light), Pixel (from the bake), Vector (drawn) ----------
  function hsl2rgb(h, s, l) { if (!s) return [l * 255, l * 255, l * 255]; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = t => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]; }

  const spriteCache = {};

  // ---------- area maps: every area is its own map, entered through its connections ----------
  // 1 tile = 16 world px at Medium scale. Buildings get rooms, furniture, vents and floors.
  const TILE = 16;
  const TH = {
    water: { base: '#3a7bd5', solid: true }, sand: { base: '#e7d29a' }, grass: { base: '#5fa84a' }, path: { base: '#b9a27a' },
    floor: { base: '#c9c2b4' }, carpet: { base: '#8a6f8f' }, tilefloor: { base: '#dfe6ea' }, wall: { base: '#7a6f66', solid: true, tall: 1 },
    tree: { base: '#5fa84a', solid: true, tall: 2 }, deck: { base: '#a0744a' }, flower: { base: '#5fa84a' }, rock: { base: '#8b8b8b', solid: true, tall: 1 },
    sky: { base: '#bfe3ff', solid: true }, exit: { base: '#e9d48a' }, door: { base: '#a88c64' },
    fix: { base: '#c9c2b4', solid: true },   // the ground under something solid (drawn in the ground's own colour)
    vent: { base: '#5a5f66', small: true }, stairs: { base: '#9c8f80' },
    duct: { base: '#8a9099' }, ductwall: { base: '#4a4f57', solid: true, tall: 1 },
    table: { base: '#c9c2b4', solid: true, tall: 1 }, bed: { base: '#c9c2b4', solid: true, tall: 1 }, couch: { base: '#c9c2b4', solid: true, tall: 1 },
    lounger: { base: '#a0744a', solid: true, tall: 1 }, bench: { base: '#5fa84a', solid: true, tall: 1 }, plant: { base: '#c9c2b4', solid: true, tall: 1 },
    counter: { base: '#dfe6ea', solid: true, tall: 1 }, crate: { base: '#c9c2b4', solid: true, tall: 1 }, sign: { base: '#7a6f66', solid: true, tall: 1 },
    // bodies (colours come from the host)
    skin: { base: '#c8a080' }, fur: { base: '#8a6a50', solid: true, tall: 1 }, cloth: { base: '#5577aa' }, seam: { base: '#445' },
    flesh: { base: '#d06070' }, fold: { base: '#902f45', solid: true, tall: 1 }, fluid: { base: '#c0a0a0' }, tongue: { base: '#e07080' },
    tooth: { base: '#f2efe6', solid: true, tall: 1 }, nosehair: { base: '#333', solid: true, tall: 1 }, wax: { base: '#d0a030' },
    bodyedge: { base: '#000', solid: true }, opening: { base: '#401018' }, bodyexit: { base: '#e9d48a' },
    pelt: { base: '#8a6a50' }, padskin: { base: '#4a383c' }, clawtile: { base: '#3a332c', solid: true },
    mound: { base: '#c8a080' }, pit: { base: '#3a2020' }, eye: { base: '#15110f', solid: true },
    // shores and water (water kinds are 'solid' only so nobody is placed in them; everyone can swim)
    wetsand: { base: '#c9b27a' }, mud: { base: '#6e5a3a' }, shallow: { base: '#5fa6dc', solid: true }, deep: { base: '#1d4f96', solid: true },
    lily: { base: '#3a7bd5', solid: true }, dune: { base: '#e2c98c' }, beachgrass: { base: '#e2c98c', tall: 1 }, umbrella: { base: '#e7d29a', solid: true, tall: 2 },
    towel: { base: '#e05a5a' }, castle: { base: '#e7d29a', solid: true, tall: 1 }, log: { base: '#e7d29a', solid: true, tall: 1 }, shell: { base: '#e7d29a' },
    tower: { base: '#e7d29a', solid: true, tall: 2 }, stall: { base: '#a0744a', solid: true, tall: 1 }, reed: { base: '#6e5a3a', tall: 1 }, kelp: { base: '#1d4f96', tall: 1 },
    buoy: { base: '#3a7bd5', solid: true, tall: 1 },
    mountain: { base: '#8a8577', solid: true, tall: 2 }, snow: { base: '#eef2f4', solid: true, tall: 2 }, river: { base: '#4a8ad0', solid: true }, forest: { base: '#2f6b2f', tall: 1 },
    field: { base: '#9cb85a' }, standing: { base: '#5fa84a', solid: true, tall: 2 },
    outside: { base: '#4f6b45', solid: true }, road: { base: '#6b6b6b' }, walkway: { base: '#a5a199' }, bld: { base: '#8a8478', solid: true, tall: 3 }, plaza: { base: '#c9c2b4' },
    monument: { base: '#c9c2b4', solid: true, tall: 3 }, citywall: { base: '#7a7060', solid: true, tall: 2 }, rubble: { base: '#7d7468' }, crater: { base: '#4a4038' }, rockflat: { base: '#8f8f86' }, post: { base: '#3a7bd5', solid: true, tall: 1 }, shower: { base: '#c9c2b4', solid: true, tall: 1 },
  };
  const TSZ = m => (m && m.tile) || TILE;
  function themeOf(text) {
    const t = (text || '').toLowerCase().replace(/[_-]/g, ' ');
    if (/\btide ?pools?\b/.test(t)) return 'tidepools';
    if (/\bswimming zone\b/.test(t)) return 'shore';
    if (/\b(pool|pools|tub|tubs|hot tub|spa|baths?|jacuzzi|fountain)\b/.test(t)) return 'pool';
    if (/\b(pier|jetty|wharf|docks?)\b/.test(t)) return 'pier';
    if (/\b(beach|shore|shoreline|coast|coastal|sea|seaside|ocean|bay|lake|lakeside|lakeview|pond|river|riverside|creek|stream|harbou?r|marina|lagoon|delta|ford|surf|waterfront)\b/.test(t)) return 'shore';
    if (/\b(sand|sandy|dunes?|berms?)\b/.test(t)) return 'sand';
    if (/\b(boardwalk|bridge|deck|promenade)\b/.test(t)) return 'deck';
    if (/\b(market|plaza|center|centre|station|restrooms?|quarter|lab|labs|shop|store|apartments?|museum|hall|hallway|observatory|exchange|rooms?|library|cafe|house|lobby|corridor|kitchen|bedroom|suite|unit|office|gym|lounge|club|bar|stairs?|elevator|laundry|wing|suites?|residence|reception|intake|annex)\b/.test(t)) return 'building';
    if (/\b(path|walk|trail|loop|road|street)\b/.test(t)) return 'path';
    if (/\b(forest|pine|ridge|woods?|grove)\b/.test(t)) return 'forest';
    if (/\b(garden|rose|flowers?|meadow)\b/.test(t)) return 'flower';
    if (/\b(sky|island)\b/.test(t)) return 'sky';
    return 'grass';
  }
  // ---------- shores and open water ----------
  // A beach, lakeshore or riverbank is a big place of its own: land to explore, the water's edge along the bottom,
  // and wading out leads to the water itself, a separate place (area id + '~water').
  function waterKind(text) {
    const t = (text || '').toLowerCase();
    if (/\b(lake|lakeside|lakeview|pond|lagoon|reservoir)\b/.test(t)) return 'lake';
    if (/\b(river|riverside|creek|stream|ford|delta|canal)\b/.test(t)) return 'river';
    return 'sea';
  }
  function locText() { const L = DATA.locations[S.loc]; return L ? (L.name + ' ' + (L.desc || '')).toLowerCase() : String(S.loc || '').toLowerCase(); }
  function isWaterId(id) { return /~water$/.test(String(id)); }
  function shoreOf(id) { return String(id).replace(/~water$/, ''); }
  // a wobbly line, the same every time for a place
  function wobble(R, n, amp) { const a = [], f1 = 0.05 + R() * 0.05, f2 = 0.13 + R() * 0.1, p1 = R() * 9, p2 = R() * 9; for (let i = 0; i < n; i++) a.push(Math.sin(i * f1 + p1) * amp + Math.sin(i * f2 + p2) * amp * 0.4); return a; }
  function blob(g, cx, cy, rx, ry, t, R, only) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      if (!g[y] || g[y][x] === undefined) continue; const dx = (x - cx) / rx, dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1 - R() * 0.15 && (!only || only.indexOf(g[y][x]) >= 0)) g[y][x] = t; }
  }
  function scatter(g, w, h, n, t, R, on, area) {
    for (let i = 0; i < n; i++) { const x = (area ? area.x0 : 2) + Math.floor(R() * ((area ? area.w : w - 4))), y = (area ? area.y0 : 2) + Math.floor(R() * ((area ? area.h : h - 4)));
      if (g[y] && on.indexOf(g[y][x]) >= 0) g[y][x] = t; }
  }
  function buildShore(m, R, info) {
    const kind = waterKind(m.name + ' ' + locText()), sea = kind === 'sea';
    m.w = Math.round(150 * info.mult) + 34; m.h = Math.round(100 * info.mult) + 24;
    const g = m.grid = newGrid(m.w, m.h, sea ? 'sand' : 'grass');
    const edge = Math.floor(m.h * 0.7), wob = wobble(R, m.w, 3);
    for (let x = 0; x < m.w; x++) {
      const e = edge + Math.round(wob[x]);
      for (let y = e; y < m.h; y++) g[y][x] = y < e + (sea ? 4 : 2) ? (sea ? 'wetsand' : 'mud') : y < e + (sea ? 14 : 9) ? 'shallow' : 'water';
    }
    const land = { x0: 2, y0: 2, w: m.w - 4, h: edge - 6 };
    if (sea) {
      if (!/boardwalk/.test(m.name)) { rect(g, 0, 2, m.w, 3, 'deck'); for (let x = 6; x < m.w - 6; x += 14) { g[1][x] = 'stall'; g[5][x + 3] = 'bench'; } }   // the boardwalk along the top
      for (let i = 0; i < 9 * info.mult; i++) blob(g, 4 + R() * (m.w - 8), 8 + R() * (edge * 0.25), 3 + R() * 6, 2 + R() * 3, 'dune', R, ['sand']);
      scatter(g, m.w, m.h, 120 * info.mult, 'beachgrass', R, ['dune'], land);
      for (let i = 0; i < 26 * info.mult; i++) {   // umbrellas with towels under them
        const x = 4 + Math.floor(R() * (m.w - 8)), y = Math.floor(edge * 0.4 + R() * edge * 0.5);
        if (g[y][x] !== 'sand') continue; g[y][x] = 'umbrella'; if (g[y + 1] && g[y + 1][x + 1] === 'sand') { g[y + 1][x + 1] = 'towel'; if (g[y + 2][x + 1] === 'sand') g[y + 2][x + 1] = 'towel'; } }
      scatter(g, m.w, m.h, 10 * info.mult, 'castle', R, ['sand', 'wetsand'], { x0: 2, y0: edge - 8, w: m.w - 4, h: 10 });
      scatter(g, m.w, m.h, 8 * info.mult, 'log', R, ['sand'], land);
      scatter(g, m.w, m.h, 14 * info.mult, 'rock', R, ['sand', 'wetsand'], land);
      scatter(g, m.w, m.h, 60 * info.mult, 'shell', R, ['wetsand', 'sand'], { x0: 2, y0: edge - 4, w: m.w - 4, h: 8 });
      for (let i = 0; i < 3 * info.mult; i++) { const x = 10 + Math.floor(R() * (m.w - 20)), y = edge - 4; rect(g, x, y - 1, 2, 2, 'tower'); }   // lifeguard towers
      for (let i = 0; i < 4 * info.mult; i++) blob(g, 4 + R() * (m.w - 8), edge - 2 + R() * 3, 2 + R() * 3, 1 + R() * 1.5, 'shallow', R, ['wetsand', 'sand']);   // tide puddles
    } else {
      scatter(g, m.w, m.h, 90 * info.mult, 'tree', R, ['grass'], { x0: 2, y0: 2, w: m.w - 4, h: Math.floor(edge * 0.55) });
      scatter(g, m.w, m.h, 30 * info.mult, 'flower', R, ['grass'], land);
      rect(g, 0, Math.floor(edge * 0.45), m.w, 3, 'path');
      for (let x = 4; x < m.w - 4; x += 12) { if (g[Math.floor(edge * 0.45) - 1][x] === 'grass') g[Math.floor(edge * 0.45) - 1][x] = 'bench'; }
      scatter(g, m.w, m.h, 160 * info.mult, 'reed', R, ['mud', 'shallow', 'grass'], { x0: 2, y0: edge - 3, w: m.w - 4, h: 8 });
      scatter(g, m.w, m.h, 40 * info.mult, 'lily', R, ['shallow', 'water'], { x0: 2, y0: edge + 3, w: m.w - 4, h: m.h - edge - 4 });
      const dx = Math.floor(m.w * (0.3 + R() * 0.4)); rect(g, dx, edge - 3, 3, Math.floor((m.h - edge) * 0.8), 'deck');   // a dock out into the water
      scatter(g, m.w, m.h, 12 * info.mult, 'rock', R, ['grass', 'mud'], land);
    }
    m.labels.push({ x: m.w / 2, y: 7, text: m.name });
    // into the water: every so often along the bottom
    const wname = waterName(kind);
    for (let x = 6; x < m.w - 6; x += 28) { rect(g, x, m.h - 2, 4, 2, 'exit'); m.links.push({ x, y: m.h - 2, w: 4, h: 2, to: { area: m.id + '~water', floor: 1 }, label: 'Out into ' + wname, kind: 'exit' }); }
    m.labels.push({ x: m.w / 2, y: m.h - 3, text: 'to ' + wname });
    m.waterKind = kind;
  }
  function waterName(kind) { return kind === 'lake' ? 'the open lake' : kind === 'river' ? 'the river' : 'the open sea'; }
  function buildOpenWater(m, R) {
    const shore = shoreOf(m.id), sinfo = areaInfo(shore), kind = waterKind(sinfo.name + ' ' + locText());
    m.w = Math.round(170 * sinfo.mult) + 30; m.h = Math.round(120 * sinfo.mult) + 20; m.name = waterName(kind); m.theme = 'openwater'; m.floors = 1;
    const g = m.grid = newGrid(m.w, m.h, 'water');
    const wob = wobble(R, m.w, 4);
    for (let x = 0; x < m.w; x++) { for (let y = 0; y < 14 + wob[x]; y++) g[y][x] = 'shallow'; for (let y = Math.floor(m.h * 0.45 + wob[x] * 2); y < m.h; y++) g[y][x] = 'deep'; }
    for (let i = 0; i < 5 * sinfo.mult; i++) { const cx = 10 + R() * (m.w - 20), cy = 18 + R() * (m.h * 0.25); blob(g, cx, cy, 4 + R() * 8, 2 + R() * 3, 'sand', R, ['water', 'shallow']); blob(g, cx, cy, 3 + R() * 5, 1 + R() * 2, 'wetsand', R, ['sand']); }   // sandbars
    scatter(g, m.w, m.h, 18 * sinfo.mult, 'rock', R, ['water', 'shallow']);
    if (kind === 'sea') { for (let x = 8; x < m.w - 8; x += 9) { const y = Math.floor(m.h * 0.4); if (g[y][x] !== 'sand') g[y][x] = 'buoy'; } scatter(g, m.w, m.h, 140 * sinfo.mult, 'kelp', R, ['deep']); }
    else scatter(g, m.w, m.h, 120 * sinfo.mult, 'lily', R, ['shallow', 'water']);
    const rx = Math.floor(m.w * (0.3 + R() * 0.4)), ry = Math.floor(m.h * 0.3); rect(g, rx, ry, 6, 4, 'deck'); m.labels.push({ x: rx + 3, y: ry - 0.5, text: 'raft' });   // a raft to rest on
    m.labels.push({ x: m.w / 2, y: 5, text: m.name }); m.labels.push({ x: m.w / 2, y: m.h * 0.45 + 2, text: 'deep water' });
    for (let x = 6; x < m.w - 6; x += 30) { rect(g, x, 0, 4, 2, 'exit'); m.links.push({ x, y: 0, w: 4, h: 2, to: { area: shore, floor: 1 }, label: 'Back to the ' + sinfo.name, kind: 'exit' }); }
    m.labels.push({ x: m.w / 2, y: 2.6, text: 'to the ' + sinfo.name });
  }
  function buildTidePools(m, R, info) {
    m.w = Math.round(110 * info.mult) + 30; m.h = Math.round(80 * info.mult) + 20;
    const g = m.grid = newGrid(m.w, m.h, 'wetsand');
    for (let i = 0; i < 70 * info.mult; i++) blob(g, 3 + R() * (m.w - 6), 3 + R() * (m.h * 0.75), 2 + R() * 5, 1.5 + R() * 3, 'rockflat', R, ['wetsand']);
    for (let i = 0; i < 26 * info.mult; i++) blob(g, 3 + R() * (m.w - 6), 3 + R() * (m.h * 0.75), 1.5 + R() * 3, 1 + R() * 2, 'shallow', R, ['rockflat', 'wetsand']);
    scatter(g, m.w, m.h, 40 * info.mult, 'rock', R, ['rockflat']);
    scatter(g, m.w, m.h, 60 * info.mult, 'shell', R, ['wetsand', 'rockflat']);
    scatter(g, m.w, m.h, 50 * info.mult, 'kelp', R, ['shallow']);
    for (let x = 0; x < m.w; x++) for (let y = Math.floor(m.h * 0.82); y < m.h; y++) g[y][x] = 'shallow';
    m.labels.push({ x: m.w / 2, y: 3, text: m.name });
    for (let x = 8; x < m.w - 8; x += 30) { rect(g, x, m.h - 2, 4, 2, 'exit'); m.links.push({ x, y: m.h - 2, w: 4, h: 2, to: { area: m.id + '~water', floor: 1 }, label: 'Out into the open sea', kind: 'exit' }); }
  }
  function buildPier(m, R, info) {
    m.w = Math.round(80 * info.mult) + 24; m.h = Math.round(120 * info.mult) + 20;
    const g = m.grid = newGrid(m.w, m.h, 'water');
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) g[y][x] = y < 8 ? 'sand' : y < 11 ? 'wetsand' : y < 24 ? 'shallow' : y < m.h * 0.55 ? 'water' : 'deep';
    const px = (m.w >> 1) - 3; rect(g, px, 4, 7, m.h - 10, 'deck'); rect(g, px - 6, m.h - 20, 19, 10, 'deck');   // the pier and its end
    for (let y = 10; y < m.h - 10; y += 6) { g[y][px - 1] = 'post'; g[y][px + 7] = 'post'; if (R() < 0.6) g[y + 2][px + (R() < 0.5 ? 0 : 6)] = 'bench'; }
    scatter(g, m.w, m.h, 30, 'buoy', R, ['water', 'deep']);
    scatter(g, m.w, m.h, 80, 'kelp', R, ['deep']);
    m.labels.push({ x: m.w / 2, y: 2.5, text: m.name }); m.labels.push({ x: m.w / 2, y: m.h - 21, text: 'end of the pier' });
    rect(g, 2, m.h - 2, 4, 2, 'exit'); m.links.push({ x: 2, y: m.h - 2, w: 4, h: 2, to: { area: m.id + '~water', floor: 1 }, label: 'Out into the open sea', kind: 'exit' });
  }
  // pools and hot tubs: a deck to spend the day on, the water in the middle
  function buildPool(m, R, info) {
    const tub = /tub|spa|jacuzzi/.test(m.name.toLowerCase());
    m.w = Math.round(100 * info.mult) + 26; m.h = Math.round(68 * info.mult) + 20;
    const g = m.grid = newGrid(m.w, m.h, 'deck');
    const pw = Math.floor(m.w * (tub ? 0.3 : 0.5)), ph = Math.floor(m.h * (tub ? 0.34 : 0.45)), px0 = (m.w - pw) >> 1, py0 = (m.h - ph) >> 1;
    rect(g, px0 - 1, py0 - 1, pw + 2, ph + 2, 'tilefloor'); rect(g, px0, py0, pw, ph, 'water');
    for (let i = 0; i < 4; i++) { const lx = px0 + Math.floor((i + 0.5) * pw / 4); rect(g, lx, py0, 2, 2, 'stairs'); }
    for (let x = 4; x < m.w - 4; x += 4) { if (R() < 0.8) g[3][x] = 'lounger'; if (R() < 0.8) g[m.h - 4][x] = 'lounger'; if (R() < 0.3) g[5][x + 1] = 'umbrella'; if (R() < 0.3) g[m.h - 6][x + 1] = 'umbrella'; }
    for (let y = 8; y < m.h - 8; y += 5) { if (R() < 0.6) g[y][3] = 'plant'; if (R() < 0.6) g[y][m.w - 4] = 'plant'; if (R() < 0.4) g[y][6] = 'towel'; }
    rect(g, 2, 2, 4, 2, 'counter'); m.labels.push({ x: 4, y: 1.4, text: 'snack bar' });
    g[2][m.w - 6] = 'shower'; g[2][m.w - 8] = 'shower'; m.labels.push({ x: m.w - 7, y: 1.4, text: 'showers' });
    m.labels.push({ x: m.w / 2, y: py0 - 1.5, text: m.name });
  }
  function sectionMult(name) { const n = (name || '').toLowerCase(); return /\b(huge|giant|colossal|macro)/.test(n) ? 1.7 : /\b(tiny|micro|small)/.test(n) ? 0.6 : 1; }
  function floorsOf(name, theme) {
    if (theme !== 'building') return 1;
    const n = (name || '').toLowerCase();
    if (/hall|wing|apartment|suite|unit|tower|complex|floor/.test(n)) return 3;
    if (/lobby|office|museum|library|hotel|center/.test(n)) return 2;
    return 1;
  }
  function areaInfo(id) {
    if (id === '__vents') return { name: 'the vents', theme: 'vents', floors: 1 };
    if (isPlanArea(id)) return { name: planName(planZone(id)), theme: 'building', floors: planKind() === 'complex' ? 3 : 1, mult: 1 };
    if (String(id).indexOf('__ship|') === 0) return { name: S.aboard ? 'the cruise ship ' + S.aboard.name : 'the cruise ship', theme: 'ship', floors: 3, mult: 1 };
    if (String(id).indexOf('__city|') === 0) { const c = S.cities[id.split('|')[1]]; return { name: c ? cityNoun(c) : 'a micro city', theme: 'city', floors: 1, mult: 1 }; }
    if (isWaterId(id)) { const sh = areaInfo(shoreOf(id)); return { name: waterName(waterKind(sh.name + ' ' + locText())), theme: 'openwater', floors: 1, mult: sh.mult }; }
    const bp = parseBody(id); if (bp) return { name: bp.host + "'s " + bp.region, theme: 'body', floors: 1, mult: 1 };
    const A = DATA.areas[id] || { name: String(id || S.loc || 'here'), tags: [], paths: [] };
    const L0 = DATA.locations[S.loc], here = String(id).indexOf('__here') === 0, nm = here ? (L0 && L0.name) || (S.loc && String(S.loc)) || 'here' : (A.name || id).replace(/_/g, ' '), pur = purposeOf(id, nm);
    if (pur) return { name: nm, theme: innOf(pur, nm) ? 'building' : OUTDOORS[pur] === 'sand' ? 'sand' : 'grass', floors: 1, mult: sectionMult(nm), purpose: pur };
    const theme = themeOf(nm + ' ' + (A.tags || []).join(' ') + (DATA.areas[id] ? '' : ' ' + ((DATA.locations[S.loc] || {}).desc || '')));
    return { name: nm, theme, floors: floorsOf(nm, theme), mult: sectionMult(nm) };
  }
  // connections both ways: an area lists its paths; the other end may not list it back
  function neighbours(id) {
    const L = DATA.locations[S.loc]; if (!L) return [];
    const out = new Set(((DATA.areas[id] || {}).paths || []).filter(p => DATA.areas[p] && DATA.areas[p].loc === S.loc));
    for (const a of L.areas || []) if (((DATA.areas[a] || {}).paths || []).indexOf(id) >= 0) out.add(a);
    if (!out.size && L.entry && L.entry !== id && DATA.areas[L.entry]) out.add(L.entry);
    if (!out.size && (L.areas || []).length > 1) out.add(L.areas.find(a => a !== id));
    out.delete(id);
    return Array.from(out);
  }
  function buildingAreas() { const L = DATA.locations[S.loc]; return L ? (L.areas || []).filter(a => areaInfo(a).theme === 'building') : []; }

  function newGrid(w, h, t) { const g = []; for (let y = 0; y < h; y++) { g.push([]); for (let x = 0; x < w; x++) g[y].push(t); } return g; }
  function rect(g, x0, y0, w, h, t) { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (g[y] && g[y][x] !== undefined) g[y][x] = t; }

  function buildArea(id, floor) {
    if (isPlanArea(id)) return buildPlan(floor);
    const info = areaInfo(id), R = rng(hash(S.loc + '|' + id + '|' + floor));
    const m = { id, floor, name: info.name, theme: info.theme, floors: info.floors, labels: [], links: [] };
    if (id === 'continent') { buildContinent(m, R); return m; }
    if (info.theme === 'vents') { buildVents(m, R); return m; }
    if (info.theme === 'body') { buildBody(m); return m; }
    if (info.theme === 'city') { buildCity(m, R); return m; }
    if (info.theme === 'ship') { buildShip(m, R); return m; }
    if (info.purpose) { buildPurpose(m, R, info, info.purpose); return m; }
    const special = { shore: buildShore, openwater: buildOpenWater, tidepools: buildTidePools, pier: buildPier, pool: buildPool }[info.theme];
    if (special) {
      special(m, R, info);
      if (floor === 1 && info.theme !== 'openwater') { m.noSouth = info.theme !== 'pool'; addExits(m, R); }
      return m;
    }
    const big = info.theme === 'building' ? 1.15 : 1; if (info.theme === 'building') { m.built = builtFor(id, info.name); m.base = sOf(/^(Large|Small|Medium)$/.test(m.built) ? 'Medium' : m.built); m.s0 = roomFor(id, m.base); if (m.s0 !== 1) { m.tile = TILE * m.s0; info.mult = m.base === 1 ? info.mult : 1; } }   // true to the size of whoever it was built for
    m.w = Math.round(84 * info.mult * big) + 20; m.h = Math.round(56 * info.mult * big) + 14;
    const g = m.grid = newGrid(m.w, m.h, 'grass');
    if (info.theme === 'building') buildRooms(m, R);
    else if (info.theme === 'water') {
      rect(g, 0, 0, m.w, m.h, 'deck');
      const px0 = 8, py0 = 7, pw = m.w - 16, ph = m.h - 14;
      rect(g, px0 - 1, py0 - 1, pw + 2, ph + 2, 'sand'); rect(g, px0, py0, pw, ph, 'water');
      for (let i = 0; i < 4; i++) { const lx = px0 + Math.floor((i + 0.5) * pw / 4); rect(g, lx, py0, 2, 3, 'deck'); }   // steps into the water
      for (let x = 6; x < m.w - 6; x += 5) { if (R() < 0.7) g[2][x] = 'lounger'; if (R() < 0.7) g[m.h - 3][x] = 'lounger'; }
      for (let y = 6; y < m.h - 6; y += 6) { if (R() < 0.5) g[y][2] = 'plant'; if (R() < 0.5) g[y][m.w - 3] = 'plant'; }
      m.labels.push({ x: m.w / 2, y: py0 + 2, text: info.name });
    } else {
      const beachy = /\b(beach|coast|shore|seaside)\b/.test(locText());
      const base = beachy && (info.theme === 'grass' || info.theme === 'path') ? 'sand' : { sand: 'sand', deck: 'deck', path: 'grass', forest: 'grass', flower: 'grass', sky: 'grass', grass: 'grass' }[info.theme] || 'grass';
      rect(g, 0, 0, m.w, m.h, base);
      if (info.theme === 'path' || info.theme === 'grass' || info.theme === 'flower') { rect(g, 0, (m.h >> 1) - 2, m.w, 4, 'path'); rect(g, (m.w >> 1) - 2, 0, 4, m.h, 'path'); }
      const trees = info.theme === 'forest' ? 0.12 : info.theme === 'deck' ? 0.004 : info.theme === 'sand' ? 0.02 : 0.03;
      for (let y = 1; y < m.h - 1; y++) for (let x = 1; x < m.w - 1; x++) {
        if (g[y][x] !== base) continue;
        const r = R();
        if (r < trees) g[y][x] = base === 'sand' ? (r < trees * 0.5 ? 'beachgrass' : 'umbrella') : 'tree';
        else if (r < trees + 0.01) g[y][x] = 'rock';
        else if (info.theme === 'flower' && r < 0.3) g[y][x] = 'flower';
      }
      for (let i = 0; i < 8; i++) { const x = 4 + ((R() * (m.w - 8)) | 0), y = (m.h >> 1) + (R() < 0.5 ? -4 : 3); if (g[y][x] === base || g[y][x] === 'grass') g[y][x] = 'bench'; }
      if (info.theme === 'sky') { for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { const dx = (x - m.w / 2) / (m.w / 2), dy = (y - m.h / 2) / (m.h / 2); if (dx * dx + dy * dy > 0.85) g[y][x] = 'sky'; } }
      m.labels.push({ x: m.w / 2, y: 3, text: info.name });
    }
    // border
    const brd = info.theme === 'building' ? 'wall' : g[2][2] === 'sand' ? 'beachgrass' : 'tree';
    for (let x = 0; x < m.w; x++) { g[0][x] = brd; g[m.h - 1][x] = brd; }
    for (let y = 0; y < m.h; y++) { g[y][0] = brd; g[y][m.w - 1] = brd; }
    if (floor === 1) addExits(m, R);
    addStairs(m, R);
    return m;
  }

  // Rooms by splitting the floor in two, again and again; a door onto the corridor; a vent in every room.
  // Each room has a type and a size, so the vents can hint at what is behind a grate.
  const ROOM_TYPES_APT = ['bedroom', 'bathroom', 'kitchen', 'living room', 'bedroom', 'closet'];
  const ROOM_TYPES_PUBLIC = ['office', 'lounge', 'mail room', 'storage', 'laundry', 'gym', 'restroom'];
  function sizeWord(r) { const a = (r.w - 2) * (r.h - 2); return a < 40 ? 'small' : a < 110 ? 'medium' : a < 220 ? 'large' : 'huge'; }
  function buildRooms(m, R) {
    const g = m.grid, nm = m.name.toLowerCase(), lab = S.loc === 'Moncton Research Laboratory' && !/residence/.test(nm), pub = lab || (/lobby|office|center|museum|library|hotel/.test(nm) && m.floor === 1) || !/lobby|apartment|wing|residen|hotel|unit|house|home|cabin|dorm|motel|\binn\b|bed ?room|living room|\broom \w*\d|suite|penthouse|condo|\bflat\b|quarters|chamber$/.test(nm), PT = lab ? ['laboratory', 'exam room', 'office', 'sample storage', 'laboratory', 'lounge', 'storage', 'restroom'] : ROOM_TYPES_PUBLIC;
    if (lab) { const cc = (nm.match(/\b(red|blue|green|black|orange) carpet/) || [])[1]; if (cc) m.pal = { carpet: { red: '#b03a3a', blue: '#3f69b0', green: '#3f8a55', black: '#33333a', orange: '#cf7a30' }[cc] }; }
    rect(g, 0, 0, m.w, m.h, 'floor');
    const cy = m.h >> 1;
    rect(g, 1, cy - 2, m.w - 2, 4, 'carpet');   // corridor
    m.corridor = { x0: 0, y0: cy - 3, w: m.w, h: 6 };
    m.labels.push({ x: m.w / 2, y: cy, text: m.name + (m.floors > 1 ? ', floor ' + m.floor : '') });
    const rooms = [];
    const split = (x0, y0, w, h, depth) => {
      if (depth > 3 || (w < 18 && h < 14) || (depth > 1 && R() < 0.25)) { rooms.push({ x0, y0, w, h }); return; }
      if (w >= h * 1.2 && w >= 18) { const c = Math.floor(w * (0.35 + R() * 0.3)); split(x0, y0, c, h, depth + 1); split(x0 + c, y0, w - c, h, depth + 1); }
      else if (h >= 14) { const c = Math.floor(h * (0.35 + R() * 0.3)); split(x0, y0, w, c, depth + 1); split(x0, y0 + c, w, h - c, depth + 1); }
      else rooms.push({ x0, y0, w, h });
    };
    split(1, 1, m.w - 2, cy - 3, 0);
    split(1, cy + 2, m.w - 2, m.h - cy - 3, 0);
    m.rooms = [];
    rooms.forEach((r, n) => {
      for (let x = r.x0; x < r.x0 + r.w; x++) { g[r.y0][x] = 'wall'; g[r.y0 + r.h - 1][x] = 'wall'; }
      for (let y = r.y0; y < r.y0 + r.h; y++) { g[y][r.x0] = 'wall'; g[y][r.x0 + r.w - 1] = 'wall'; }
      const north = r.y0 < cy, dx = r.x0 + 2 + Math.floor(R() * Math.max(1, r.w - 5)), dy = north ? r.y0 + r.h - 1 : r.y0;
      g[dy][dx] = 'door'; g[dy][dx + 1] = 'door';
      const type = pub ? PT[n % PT.length] : (R() < 0.12 ? 'storage' : ROOM_TYPES_APT[Math.floor(R() * ROOM_TYPES_APT.length)]);
      const apt = m.floor + '-' + String(Math.floor(n / 3) + 1).padStart(2, '0');
      const room = { x0: r.x0, y0: r.y0, w: r.w, h: r.h, type, size: sizeWord(r), apt, index: n, north };
      room.label = type === 'storage' || pub ? type.charAt(0).toUpperCase() + type.slice(1) : 'Apt ' + apt + ' ' + type;
      m.rooms.push(room);
      m.labels.push({ x: r.x0 + r.w / 2, y: r.y0 + 2, text: room.label, room: n });
      // furniture by type
      const ix0 = r.x0 + 2, iy0 = r.y0 + 2, iw = r.w - 4, ih = r.h - 4;
      if (type === 'bathroom' || type === 'restroom' || type === 'laundry' || type === 'kitchen') rect(g, r.x0 + 1, r.y0 + 1, r.w - 2, r.h - 2, 'tilefloor');
      if (iw > 3 && ih > 3) {
        if (type === 'bedroom') { rect(g, ix0, iy0, Math.min(4, iw - 1), Math.min(3, ih - 1), 'bed'); if (iw > 8) g[iy0][ix0 + iw - 1] = 'plant'; }
        else if (type === 'bathroom' || type === 'restroom') { rect(g, ix0, iy0, Math.min(5, iw - 1), Math.min(3, ih - 1), 'water'); g[iy0 + ih - 1][ix0 + iw - 1] = 'counter'; }
        else if (type === 'kitchen') { rect(g, ix0, iy0, iw, 1, 'counter'); rect(g, ix0 + (iw >> 1) - 1, iy0 + (ih >> 1), 3, 2, 'table'); }
        else if (type === 'living room' || type === 'lounge') { rect(g, ix0 + (iw >> 1) - 1, iy0 + (ih >> 1) - 1, 3, 2, 'table'); rect(g, ix0, iy0 + ih - 1, Math.min(5, iw), 1, 'couch'); }
        else if (type === 'storage' || type === 'closet' || type === 'mail room') { for (let y = iy0; y < iy0 + ih; y += 2) for (let x = ix0; x < ix0 + iw; x += 3) if (R() < 0.55) g[y][x] = 'crate'; }
        else if (type === 'office') { rect(g, ix0 + 1, iy0 + 1, Math.min(4, iw - 2), 2, 'table'); g[iy0][ix0 + iw - 1] = 'plant'; }
        else if (type === 'laundry') { rect(g, ix0, iy0, iw, 1, 'counter'); }
        else if (type === 'laboratory') { rect(g, r.x0 + 1, r.y0 + 1, r.w - 2, r.h - 2, 'tilefloor'); rect(g, ix0, iy0, iw, 1, 'counter'); for (let y = iy0 + 3; y < iy0 + ih; y += 4) rect(g, ix0 + 1, y, Math.max(2, iw - 3), 1, 'counter'); }
        else if (type === 'exam room') { rect(g, r.x0 + 1, r.y0 + 1, r.w - 2, r.h - 2, 'tilefloor'); rect(g, ix0 + (iw >> 1) - 1, iy0 + (ih >> 1), 3, 2, 'bed'); g[iy0][ix0] = 'counter'; }
        else if (type === 'sample storage') { for (let y = iy0; y < iy0 + ih; y += 3) rect(g, ix0, y, iw - 1, 1, 'crate'); }
        else if (type === 'gym') { for (let x = ix0; x < ix0 + iw; x += 4) g[iy0 + (ih >> 1)][x] = 'crate'; }
      }
      // a vent in every room, low in a wall away from the door
      const vy = north ? r.y0 : r.y0 + r.h - 1, vx = r.x0 + 1 + Math.floor(R() * Math.max(1, r.w - 3));
      if (g[vy][vx] === 'wall') { g[vy][vx] = 'vent'; m.links.push({ x: vx, y: vy, w: 1, h: 1, to: { area: '__vents', floor: 1, grate: m.id + '|' + m.floor + '|' + n }, label: 'vent', kind: 'vent', room: n }); }
    });
    const vx = 3 + Math.floor(R() * (m.w - 6)); g[cy - 3][vx] = 'vent';
    m.links.push({ x: vx, y: cy - 3, w: 1, h: 1, to: { area: '__vents', floor: 1, grate: m.id + '|' + m.floor + '|c' }, label: 'vent', kind: 'vent', room: 'c' });
    // map signs on the corridor walls: one by the way in, one in the middle
    m.signs = [];
    for (const sx of [Math.min(m.w - 3, 7), m.w >> 1]) {
      for (const sy of [cy - 3, cy + 2]) if (g[sy][sx] === 'wall') { g[sy][sx] = 'sign'; m.signs.push({ x: sx, y: sy }); break; }
    }
    m.fog = true;
  }
  // The room or corridor you are in: what you can see in a building until you read a map sign.
  function visibleRect(m, x, y) {
    if (m.plan) { const i = planTile(m, x, y); return i >= 0 && m.own[i] >= 0 ? m.rooms[m.own[i]] : null; }
    const ts = TSZ(m), tx = Math.floor(x / ts), ty = Math.floor(y / ts);
    for (const r of m.rooms || []) if (tx >= r.x0 && tx < r.x0 + r.w && ty >= r.y0 && ty < r.y0 + r.h) {
      // standing in a doorway: see the room and the corridor
      if (m.grid[ty][tx] === 'door') return null;
      return r;
    }
    if (m.corridor && ty >= m.corridor.y0 && ty < m.corridor.y0 + m.corridor.h) return m.corridor;
    return null;
  }
  function addStairs(m, R) {
    if (m.floors <= 1) return;
    const cy = m.h >> 1;
    if (m.floor < m.floors) { const x = m.w - 8; rect(m.grid, x, cy - 2, 3, 4, 'stairs'); m.links.push({ x, y: cy - 2, w: 3, h: 4, to: { area: m.id, floor: m.floor + 1 }, label: 'Stairs up to floor ' + (m.floor + 1), kind: 'stairs' }); m.labels.push({ x: x + 1.5, y: cy - 3, text: 'up' }); }
    if (m.floor > 1) { const x = 5; rect(m.grid, x, cy - 2, 3, 4, 'stairs'); m.links.push({ x, y: cy - 2, w: 3, h: 4, to: { area: m.id, floor: m.floor - 1 }, label: 'Stairs down to floor ' + (m.floor - 1), kind: 'stairs' }); m.labels.push({ x: x + 1.5, y: cy - 3, text: 'down' }); }
  }
  function addExits(m, R) {
    const nb = neighbours(m.id), sides = m.noSouth ? ['N', 'E', 'W'] : ['N', 'E', 'S', 'W'], per = { N: [], E: [], S: [], W: [] };
    nb.forEach((a, i) => per[sides[i % sides.length]].push(a));
    // buildings: doors go on the corridor ends and the corridor walls, so you leave from the corridor
    for (const side of sides) {
      const list = per[side];
      list.forEach((a, i) => {
        const f = (i + 1) / (list.length + 1), name = areaInfo(a).name;
        let x, y, w, h;
        if (side === 'N' || side === 'S') { w = 4; h = 2; x = Math.floor(f * m.w) - 2; y = side === 'N' ? 0 : m.h - 2; }
        else { w = 2; h = 4; y = Math.floor(f * m.h) - 2; x = side === 'W' ? 0 : m.w - 2; }
        if (m.theme === 'building') {   // every door of a building opens off the corridor: its two ends, then its walls
          const cy = m.h >> 1, k = nb.indexOf(a), slots = Math.max(1, nb.length - 2);
          if (k === 0) { x = 0; y = cy - 2; w = 1; h = 4; }
          else if (k === 1) { x = m.w - 1; y = cy - 2; w = 1; h = 4; }
          else { w = 4; h = 1; x = 9 + Math.floor(((k - 2) + 0.5) / slots * (m.w - 22)); y = (k % 2) ? cy - 3 : cy + 2; }
        }
        rect(m.grid, x, y, w, h, 'exit');
        const ix = side === 'W' ? x + 2 : side === 'E' ? x - 4 : x, iy = side === 'N' ? y + 2 : side === 'S' ? y - 4 : y;
        if (m.theme !== 'building') for (let yy = iy; yy < iy + (side === 'N' || side === 'S' ? 4 : h); yy++) for (let xx = ix; xx < ix + (side === 'N' || side === 'S' ? w : 4); xx++)
          if (m.grid[yy] && m.grid[yy][xx] !== undefined && TH[m.grid[yy][xx]].solid) m.grid[yy][xx] = 'path';
        m.links.push({ x, y, w, h, to: { area: a, floor: 1 }, label: 'To ' + name, kind: 'exit', side });
        m.labels.push({ x: x + w / 2, y: y + h / 2 + (y < (m.h >> 1) ? 1.6 : -0.6), text: 'to ' + name });
      });
    }
  }
  // The vents: a maze of ducts behind every building of the place, with a grate into every room of every floor.
  // Storage is labelled plainly; any other room only by its size and kind, as a guess: ?huge bathroom?
  function buildVents(m, R) {
    const targets = [];
    for (const a of hasPlan() ? [planHome()] : buildingAreas()) for (let f = 1; f <= areaInfo(a).floors; f++) {
      const bm = getMap({ area: a, floor: f });
      const where = areaInfo(a).name.replace(/ hallway$/, '') + (areaInfo(a).floors > 1 ? ', floor ' + f : '');
      for (const l of bm.links) if (l.kind === 'vent') {
        const r = l.room === 'c' ? null : bm.rooms[l.room];
        const what = !r ? 'corridor' : r.type === 'storage' ? 'Storage' : '?' + r.size + ' ' + r.type + '?';
        targets.push({ to: { area: a, floor: f, room: l.room }, key: l.to.grate, label: what + ' - ' + (r && r.wing ? 'Wing ' + r.wing + ', floor ' + f : where) });
      }
    }
    const cells = Math.max(24 * 16, targets.length * 4), CW = Math.ceil(Math.sqrt(cells * 1.6)), CH = Math.ceil(cells / CW), C = 4;
    m.w = CW * C + 2; m.h = CH * C + 2; m.floors = 1;
    const g = m.grid = newGrid(m.w, m.h, 'ductwall');
    const seen = newGrid(CW, CH, false), stack = [[0, 0]]; seen[0][0] = true;
    const open = (cx, cy) => rect(g, 1 + cx * C, 1 + cy * C, 2, 2, 'duct');
    open(0, 0);
    while (stack.length) {
      const [cx, cy] = stack[stack.length - 1];
      const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => cx + dx >= 0 && cy + dy >= 0 && cx + dx < CW && cy + dy < CH && !seen[cy + dy][cx + dx]);
      if (!opts.length) { stack.pop(); continue; }
      const [dx, dy] = opts[(R() * opts.length) | 0], nx = cx + dx, ny = cy + dy;
      seen[ny][nx] = true; open(nx, ny);
      rect(g, 1 + Math.min(cx, nx) * C, 1 + Math.min(cy, ny) * C, dx ? C + 2 : 2, dy ? C + 2 : 2, 'duct');
      stack.push([nx, ny]);
    }
    const used = new Set();
    targets.forEach((t, i) => {
      let c = (i * 7919 + 13) % (CW * CH); while (used.has(c)) c = (c + 1) % (CW * CH); used.add(c);
      const x = 1 + (c % CW) * C, y = 1 + Math.floor(c / CW) * C;
      rect(g, x, y, 2, 2, 'vent');
      m.links.push({ x, y, w: 2, h: 2, to: t.to, key: t.key, label: 'Grate: ' + t.label, kind: 'vent' });
      m.labels.push({ x: x + 1, y: y - 0.3, text: t.label });
    });
    m.labels.push({ x: 4, y: 1.5, text: 'the vents' });
  }

  const SF_ = { air: 0, fur: 1, pad: 2, skin: 3, claw: 4, cloth: 5, hem: 6, scale: 7, feather: 8 };
  const SF_TILE = ['bodyedge', 'pelt', 'padskin', 'skin', 'clawtile', 'cloth', 'cloth', 'skin', 'pelt'];
  const SF_SPEED = [0, 0.72, 1, 1, 0, 0.9, 0.7, 1, 0.85];
  const NT = (function () { const R = rng(90210), a = new Float32Array(65536); for (let i = 0; i < 65536; i++) a[i] = R(); return a; })();
  function vn(x, y) {   // smooth value noise, 0..1
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), X = xi & 255, Y = (yi & 255) << 8, X1 = (xi + 1) & 255, Y1 = ((yi + 1) & 255) << 8;
    const a = NT[Y | X], b = NT[Y | X1], c = NT[Y1 | X], d = NT[Y1 | X1]; return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function segD(x, y, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); segD.t = t; return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t); }
  function lineD(x, y, p) { let d = 1e9; for (let i = 1; i < p.length; i++) d = Math.min(d, segD(x, y, p[i - 1], p[i])); return d; }
  const bump = (d, w) => d > w * 3 ? 0 : Math.exp(-d * d / (w * w));
  const dome = q => q >= 1 ? 0 : Math.sqrt(1 - q);
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
  function coatOf(c) { return c.species === 'Human' || /^(Dolphin|Whale|Elephant|Rhinoceros|Orca)$/.test(c.species) ? SF_.skin : SCALY.indexOf(c.species) >= 0 || c.species === 'Shark' ? SF_.scale : /^(Raven|Parrot|Chicken|Ostrich|Griffin)$/.test(c.species) ? SF_.feather : SF_.fur; }

  const BIG = { body: [900, 1200], hands: [1000, 1000], arms: [600, 1000], back: [1000, 1000] };
  // Each shape answers for one tile: [height, surface]. x and y are tiles.
  function handShape(c, coat) {
    const paws = coat === SF_.fur, claws = coat !== SF_.skin;
    // knuckle to tip, with the bend at the middle joint
    const F = [['index finger', [348, 520], [318, 365], [292, 222], 61], ['middle finger', [450, 490], [440, 310], [434, 142], 65], ['ring finger', [558, 495], [574, 325], [592, 178], 61], ['little finger', [652, 550], [694, 420], [734, 300], 51], ['thumb', [352, 720], [225, 600], [142, 492], 66]];
    const pads = [];
    if (paws) {
      pads.push([418, 618, 78, 66, 26], [500, 588, 84, 68, 28], [586, 622, 78, 64, 26], [392, 755, 56, 84, 24], [606, 792, 44, 50, 24]);
      for (const f of F) pads.push([f[3][0], f[3][1], f[4] * 0.72, f[4] * 0.86, 24], [(f[1][0] + f[2][0]) / 2, (f[1][1] + f[2][1]) / 2, f[4] * 0.6, f[4] * 0.62, 14]);
    } else for (const f of F) pads.push([f[3][0], f[3][1], f[4] * 0.8, f[4] * 0.95, 10]);
    const creases = [[[330, 560], [420, 540], [520, 535], [640, 575], [700, 610]], [[330, 645], [420, 700], [520, 712], [640, 700], [705, 690]], [[340, 640], [440, 690], [472, 780], [470, 880]], [[395, 895], [500, 908], [605, 895]]];
    for (const f of F) { const nx = -(f[3][1] - f[1][1]), ny = f[3][0] - f[1][0], n = Math.hypot(nx, ny), w = f[4] * 0.95; for (const j of [f[1], f[2]]) creases.push([[j[0] - nx / n * w, j[1] - ny / n * w], [j[0] + nx / n * w, j[1] + ny / n * w]]); }
    const tendons = [[[462, 850], [456, 1000]], [[520, 850], [524, 1000]]], vein = [[430, 1000], [420, 930], [436, 860], [415, 800]];
    const clawSeg = F.map(f => { const dx = f[3][0] - f[2][0], dy = f[3][1] - f[2][1], n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n; return [[f[3][0] + ux * f[4] * 0.9, f[3][1] + uy * f[4] * 0.9], [f[3][0] + ux * (f[4] + 74), f[3][1] + uy * (f[4] + 74)], f[4] * 0.34]; });
    const at = (x, y) => {
      const jag = (vn(x * 0.11, y * 0.11) - 0.5) * (coat === SF_.fur ? 14 : 2);
      let q = Math.hypot((x - 508) / 200, (y - 680) / 215), sd = (q - 1) * 200, h = 92 * dome(q * q) + 26 * dome(q ** 6);
      h -= 46 * Math.exp(-(((x - 505) / 95) ** 2 + ((y - 710) / 80) ** 2));   // the hollow of the palm
      let d = segD(x, y, [505, 830], [500, 1040]); sd = smin(sd, d - 122, 70); h = Math.max(h, 78 * dome((d / 122) ** 2));
      for (const f of F) { const d1 = segD(x, y, f[1], f[2]), d2 = segD(x, y, f[2], f[3]), dd = Math.min(d1, d2); sd = smin(sd, dd - f[4], 34); const hh = f[4] * 1.15 * dome((dd / f[4]) ** 2); h = hh > h ? hh + 0 : h; }
      if (claws) for (const k of clawSeg) { const dd = segD(x, y, k[0], k[1]), r = k[2] * (1 - segD.t * 0.88); if (dd < r && sd > -8) return [r * 1.6 * dome((dd / r) ** 2) + 12, SF_.claw]; }
      if (sd + jag > 0) return [0, SF_.air];
      h = Math.max(h, 8) * Math.min(1, 0.25 + (-sd) / 40);
      let s = coat;
      let ph = 0; for (const p of pads) { const a = (x - p[0]) / p[2], b = (y - p[1]) / p[3], e = a * a + b * b; if (e < 1) { ph = Math.max(ph, p[4] * Math.pow(1 - e, 0.42)); if (paws) s = SF_.pad; } }
      h += ph;
      for (const p of creases) h -= (paws ? 7 : 10) * bump(lineD(x, y, p), paws ? 6 : 7);
      for (const p of tendons) h += 13 * bump(lineD(x, y, p), 13);
      h += 6 * bump(lineD(x, y, vein), 7);
      return [h, s];
    };
    const marks = F.map(f => ({ x: f[3][0], y: f[3][1], r: 60, name: f[0] === 'thumb' ? 'the thumb pad' : 'the ' + f[0] + ' pad' })).concat([{ x: 505, y: 720, r: 70, name: 'the hollow of the palm' }, { x: 392, y: 755, r: 60, name: 'the heel of the thumb' }, { x: 500, y: 590, r: 70, name: paws ? 'the great palm pad' : 'the top of the palm' }, { x: 425, y: 900, r: 45, name: 'the pulse at the wrist' }]);
    return { at, marks, ways: { arms: [500, 962] }, out: [439, 268], flow: () => [0.12, -1], start: [505, 720] };
  }
  function neckline(c) { const n = (c.clothes || []).join(' ') + ' ' + (c.lookText || ''); return /turtleneck/i.test(n) ? 0 : /v-neck|low[- ]cut|halter|bikini|bra\b|tank|dress/i.test(n) ? 2 : 1; }
  const ramp = (v, a, b) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  function profile(y, P) { for (let i = 1; i < P.length; i++) if (y <= P[i][0]) return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * ramp(y, P[i - 1][0], P[i][0]); return P[P.length - 1][1]; }
  function sleeveOf(c, b) { const n = (c.clothes || []).join(' ') + ' ' + (c.lookText || ''); return !b.top ? 0 : /hoodie|long[- ]sleeve|turtleneck|jacket|sweater|coat|uv shirt|compression shirt/i.test(n) ? 2 : /tank|halter|bikini|bra\b|tube|sleeveless|dress|vest/i.test(n) ? 0 : 1; }
  // The inner side of an arm, shoulder at the top and wrist at the bottom.
  function armShape(c, coat, b) {
    const sleeve = sleeveOf(c, b), hemY = sleeve === 2 ? 945 : sleeve === 1 ? 285 : -99, W = [[0, 205], [130, 212], [330, 172], [520, 128], [640, 146], [820, 104], [1000, 82]];
    const veins = [[[330, 250], [345, 380], [312, 500], [352, 640], [322, 800], [310, 1000]], [[312, 500], [262, 610], [276, 760], [292, 880]]], tend = [[[272, 800], [280, 1000]], [[318, 820], [316, 1000]]];
    const at = (x, y) => {
      const cx = 300 + 14 * Math.sin(y * 0.006), dx = x - cx, half = profile(y, W), jag = (vn(x * 0.11 + 30, y * 0.11) - 0.5) * (coat === SF_.fur ? 15 : 2); if (Math.abs(dx) + jag > half) return [0, SF_.air];
      let h = half * 0.92 * dome((dx / (half + 8)) ** 2);
      const el = (X, Y, rx, ry) => Math.max(0, 1 - ((dx - X) / rx) ** 2 - ((y - Y) / ry) ** 2);
      h += 50 * el(-10, 335, 122, 185) ** 1.8 + 30 * el(-62, 640, 80, 175) ** 1.8 + 24 * el(58, 660, 74, 155) ** 1.8 + 32 * el(0, 60, 205, 175) ** 1.8;   // biceps, the two sides of the forearm, the shoulder cap
      h -= 12 * bump(Math.abs(y - 518 - 0.0012 * dx * dx), 9) * (1 - Math.abs(dx) / half) + 7 * bump(Math.abs(y - 545 + 0.001 * dx * dx), 7) * (1 - Math.abs(dx) / half) + 9 * bump(Math.abs(y - 968), 6);   // elbow and wrist creases
      for (const v of veins) h += 6 * bump(lineD(x, y, v), 6.5); for (const v of tend) h += 11 * bump(lineD(x, y, v), 10) * ramp(y, 800, 900);
      if (y < hemY) return [h + 6 + 6 * Math.sin(y * 0.055 + 5 * vn(x * 0.012, y * 0.01)) * vn(x * 0.01 + 7, y * 0.02) + 9 * bump(Math.abs(y - 520), 40) * Math.sin(y * 0.16), SF_.cloth]; if (y < hemY + 13) return [h + 12, SF_.hem];
      return [h, coat];
    };
    return { at, marks: [{ x: 300, y: 70, r: 70, name: 'the shoulder cap' }, { x: 292, y: 335, r: 80, name: 'the biceps hill' }, { x: 304, y: 520, r: 45, name: 'the crook of the elbow' }, { x: 236, y: 650, r: 55, name: 'the outer forearm' }, { x: 366, y: 660, r: 55, name: 'the inner forearm' }, { x: 300, y: 890, r: 50, name: 'the tendon ridges' }], ways: { shoulders: [300, 26], hands: [300, 975] }, flow: () => [0.15, 1], start: [300, 420] };
  }
  function backShape(c, coat, b) {
    const low = neckline(c) === 2, winged = WINGS.indexOf(c.species) >= 0, W = [[0, 190], [40, 260], [150, 445], [300, 455], [560, 372], [760, 325], [1000, 392]];
    const at = (x, y) => {
      const ax = Math.abs(x - 500), half = profile(y, W), jag = (vn(x * 0.11 + 60, y * 0.11) - 0.5) * (coat === SF_.fur ? 16 : 2); if (ax + jag > half) return [0, SF_.air];
      let h = 135 * dome(Math.min(1, (ax / (half + 12)) ** 2.5));
      const q = ((ax - 205 - (y - 300) * 0.22) / 118) ** 2 + ((y - 300) / 165) ** 2; if (q < 1) h += 44 * Math.pow(1 - q, 1.7 - 0.45 * ramp(y, 200, 460));                    // shoulder blades
      h += 20 * bump(segD(ax, y, [105, 175], [330, 150]), 18) * ramp(y, 60, 160);                                                                   // the ridge along their tops
      h -= 26 * bump(ax, 46) * ramp(y, 90, 260); h += 17 * bump(ax, 13) * (0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.cos(y * 6.283 / 46), 1.5));        // the furrow, and the vertebrae in it
      h += 24 * bump(Math.abs(ax - 82), 44) * ramp(y, 480, 700);                                                                                       // the long muscles of the lower back
      if (ax > 95) h += 6 * Math.sin((y - ax * 0.4) / 13) * ramp(y, 430, 520) * (1 - ramp(y, 660, 740)) * ramp(ax, 95, 190);                            // ribs
      h -= 15 * Math.exp(-(((ax - 74) / 20) ** 2 + ((y - 905) / 17) ** 2));                                                                           // dimples
      if (winged) { const w = ((ax - 150) / 46) ** 2 + ((y - 250) / 82) ** 2; if (w < 1) h += 74 * Math.sqrt(1 - w); }
      if (b.tail) { const w = (ax / 95) ** 2 + ((y - 1000) / 70) ** 2; if (w < 1) h += 60 * Math.sqrt(1 - w); }
      if (b.top) { const neck = low ? 70 + 170 * Math.pow(Math.max(0, 1 - (ax / 215) ** 2), 0.6) : 62 + 34 * Math.max(0, 1 - (ax / 210) ** 2), arm = low ? 300 + 150 * ramp(y, 170, 400) : 999, e = Math.min(y - neck, arm - ax); if (e > 0) return e < 13 ? [h + 12, SF_.hem] : [h + 5 + 7 * Math.sin(ax * 0.03 - y * 0.045 + 5 * vn(x * 0.011, y * 0.011)) * vn(x * 0.015 + 90, y * 0.01), SF_.cloth]; }
      return [h, coat];
    };
    const marks = [{ x: 500, y: 90, r: 60, name: 'the nape' }, { x: 295, y: 300, r: 90, name: 'the left shoulder blade' }, { x: 705, y: 300, r: 90, name: 'the right shoulder blade' }, { x: 500, y: 420, r: 60, name: 'the vertebra stairs' }, { x: 230, y: 580, r: 80, name: 'the left rib slopes' }, { x: 770, y: 580, r: 80, name: 'the right rib slopes' }, { x: 500, y: 770, r: 60, name: 'the long furrow' }, { x: 426, y: 905, r: 26, name: 'the left dimple' }, { x: 574, y: 905, r: 26, name: 'the right dimple' }];
    if (winged) marks.push({ x: 350, y: 235, r: 45, name: 'the left wing root' }, { x: 650, y: 235, r: 45, name: 'the right wing root' });
    const maned = coat === SF_.fur && /Wolf|Lion|Hyena|Horse|Unicorn|Pegasus|Coyote|Fox/.test(c.species); if (maned) marks.push({ x: 500, y: 200, r: 45, name: 'the mane' });
    return { at, marks, ways: Object.assign({ shoulders: [310, 175], legs: [330, 960] }, b.tail ? { tail: [500, 960] } : {}), flow: (x, y) => [(x - 500) / 500, 1], start: [500, 560], ruff: (x, y) => maned ? Math.exp(-(((x - 500) / 105) ** 2 + ((y - 150) / 190) ** 2)) : 0 };
  }
  const TILE_BODIES = 2, CROSS_SECONDS = 30, PART_SECONDS = 10;
  function terrainSig(c, host) { return ['v40' + S.myBand, c.band, c.species, (c.clothes || []).join(), JSON.stringify(c.wear || 0), c.look && c.look.name, c.gender, host ? (figOf(host) || 0).key : ''].join('|'); }
  function terrainBase(host, region, c) {   // the big shape, shared by every size of visitor
    const key = host + '|' + region, sig = terrainSig(c, region === 'body' && host).replace(/^[^|]*\|/, ''), had = S.bases[key]; if (had && had.sig === sig) return had;
    const t0 = Date.now(), coat = coatOf(c); if (region !== 'body') {   // a part of the sculpted body: the map only says what the skin is made of
      const sh = V3.shapeOf(host, c, region, coat), W = sh.W, H = sh.H, U = new Uint8Array(W * H), E = new Uint8Array(W * H), n = W * H; if (!S.flat0 || S.flat0.length < n) S.flat0 = new Float32Array(n);
      for (let y = 2; y < H - 2; y++) { const gy = Math.min(sh.gh - 1, Math.floor(y / H * sh.gh)) * sh.gw; for (let x = 2; x < W - 2; x++) U[y * W + x] = sh.G[gy + Math.floor(x / W * sh.gw)] || 3; }
      for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) { const i = y * W + x, u = U[i]; if (U[i + 2] !== u || U[i - 2] !== u || U[i + 2 * W] !== u || U[i - 2 * W] !== u) E[i] = 1; }
      const ks = Object.keys(S.bases); if (ks.length >= 11) delete S.bases[ks[0]]; T.log('body: ' + key + ' mapped in ' + (Date.now() - t0) + ' ms'); return S.bases[key] = { sig, W, H, coat, shape: sh, Z: S.flat0, U, GX: S.flat0, GY: S.flat0, E };
    }
    const sh = region === 'body' ? figShape(host, c, coat) : region === 'hands' ? handShape(c, coat) : region === 'arms' ? armShape(c, coat, hostBody(c)) : backShape(c, coat, hostBody(c)), [W, H] = sh.W ? [sh.W, sh.H] : BIG[region];
    const Z = new Float32Array(W * H), U = new Uint8Array(W * H), GX = new Float32Array(W * H), GY = new Float32Array(W * H), E = new Uint8Array(W * H);
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const q = sh.at(x, y), i = y * W + x; Z[i] = q[0]; U[i] = q[1]; }
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const i = y * W + x, u = U[i]; GX[i] = (Z[i + 1] - Z[i - 1]) * 0.5; GY[i] = (Z[i + W] - Z[i - W]) * 0.5; if (U[i + 2] !== u || U[i - 2] !== u || U[i + 2 * W] !== u || U[i - 2 * W] !== u || U[i + W + 1] !== u || U[i - W - 1] !== u || U[i + W - 1] !== u || U[i - W + 1] !== u) E[i] = 1; }
    const ks = Object.keys(S.bases); if (ks.length >= 11) delete S.bases[ks[0]];
    T.log('terrain: ' + key + ' shaped in ' + (Date.now() - t0) + ' ms');
    return S.bases[key] = { sig, W, H, coat, shape: sh, Z, U, GX, GY, E };
  }
  function buildTerrain(m, host, region, c) {
    const B = terrainBase(host, region, c), W = B.W, H = B.H, coat = B.coat, sh = B.shape;
    m.big = true; m.uw = W; m.uh = H; m.unit = sOf(c.band) * BODY[region].L * 3 / W; m.shape = sh; m.mounds = []; m.lines = []; m.sig = terrainSig(c, region === 'body' && host); if (sh.solid3) { m.solid3 = 1; m.unit = 40 * sOf(c.band) * sh.unit; } if (region === 'body') { m.fig = sh.fig; m.unit = 40 * sOf(S.myBand) / tallOn(host, S.myBand) * sh.seen / sh.tall; }   // a picture is as tall as they are, on the same scale as the other parts
    m.bodies = m.unit * W / (40 * (sh.solid3 ? tallOn(host, S.myBand) * sOf(c.band) : sOf(S.myBand)));                  // how many of your body heights across
    m.w = Math.max(120, Math.round(m.bodies / TILE_BODIES)); m.h = Math.round(m.w * H / W); m.tile = m.unit * W / m.w; const K = m.w / W;
    m.hgt = B.Z; m.surf = B.U; m.gx = B.GX; m.gy = B.GY; m.edge = B.E;
    const want = 50 * W / m.bodies; m.featCell = want > 150 ? 0 : [60, 8, 1, 0.13, 0.017, 0.0022, 0.0003].reduce((a, v) => Math.abs(Math.log(v / want)) < Math.abs(Math.log(a / want)) ? v : a);
    const [hh, hs, hl] = hostColor(host), wear = c.wear && c.wear.top;
    m.cols = []; m.cols[0] = [16, 18, 24]; const rgb = (h, s, l) => hsl2rgb((((h % 360) + 360) % 360) / 360, Math.max(0, Math.min(1, s / 100)), Math.max(0.03, Math.min(0.96, l / 100)));
    m.cols[1] = rgb(hh, hs, hl); m.pale = rgb(hh, Math.min(hs, 24), Math.min(90, hl + (hl > 70 ? 4 : 26))); m.cols[2] = rgb(345, 14, 24); m.cols[3] = m.cols[1]; m.cols[4] = rgb(35, 14, 20);
    const top = wear ? [wear[1], wear[2], wear[3]] : [(hh + 180) % 360, 35, 45]; m.cols[5] = rgb(top[0], top[1], top[2]); m.cols[6] = rgb(top[0], top[1], top[2] * 0.72); m.cols[7] = m.cols[1]; m.cols[8] = m.cols[1];
    m.coat = coat; m.labels = [];
    const way = (x, y, to, label, kind) => { const q = parseBody(to.area), over = q && WALK_ON.indexOf(q.region) >= 0, me1 = sh.solid3 ? Math.round(Math.min(2.4, 52 * tallOn(host, S.myBand)) * sOf(c.band) / m.tile) : 0, w = Math.max(3, me1, Math.round((over && !me1 ? 160 : 40) * K)), h = Math.max(3, me1, Math.round((over && !me1 ? 40 : 30) * K)), X = Math.max(1, Math.min(m.w - w - 1, Math.round(x * K - w / 2))), Y = Math.max(1, Math.min(m.h - h - 1, Math.round(y * K - h / 2))); m.links.push({ x: X, y: Y, w, h, to, label, kind }); m.labels.push({ x: X + w / 2, y: Y - Math.min(3, 3 * K), text: label.toLowerCase() }); };
    if (sh.solid3) {   // the parts run into each other: you just walk on. Only a pocket and the ground need an X
      for (const r of BODY[region].next) if (regionOpen(host, r)) { if (r === 'pocket' && sh.pocketAt) way(sh.pocketAt[0], sh.pocketAt[1], { area: bodyId(host, r), floor: 1 }, 'Into the pocket', 'body'); else m.links.push({ x: -99, y: -99, w: 1, h: 1, to: { area: bodyId(host, r), floor: 1 }, label: 'To ' + r, kind: 'body' }); }
    } else for (const r of BODY[region].next) if (sh.ways[r] && regionOpen(host, r)) way(sh.ways[r][0], sh.ways[r][1], { area: bodyId(host, r), floor: 1 }, 'To ' + r, 'body');
    if (BODY[region].out && (sh.out || sh.outAt)) way((sh.out || sh.outAt)[0], (sh.out || sh.outAt)[1], { area: '__return', floor: 1 }, BODY[region].out, 'bodyout');
    if (region === 'body') for (const k of sh.marks) { if (!k.link || !regionOpen(host, k.part)) continue; const w = Math.max(3, Math.round(34 * K)), h = Math.max(3, Math.round(20 * K)); m.links.push({ x: Math.max(1, Math.min(m.w - w - 1, Math.round(k.x * K - w / 2))), y: Math.max(1, Math.min(m.h - h - 1, Math.round(k.y * K - h / 2))), w, h, to: { area: bodyId(host, k.part), floor: 1 }, label: 'Close up: ' + k.name.replace('the ', ''), kind: 'body' }); m.labels.push({ x: k.x * K, y: k.y * K - h / 2 - Math.min(3, 3 * K), text: k.name.replace('the ', '') }); }
    else for (const k of sh.marks) m.labels.push({ x: k.x * K, y: k.y * K, text: k.name });
    T.log('terrain: ' + m.name + ' for ' + S.myBand + ': ' + m.w.toLocaleString() + ' x ' + m.h.toLocaleString() + ' tiles, ' + Math.round(m.bodies).toLocaleString() + ' body heights across');
  }
  // What lies at a point, in units. Edges get finer and finer the closer you look.
  function surfAt(m, ux, uy) {
    let X = Math.floor(ux), Y = Math.floor(uy); if (X < 2 || Y < 2 || X >= m.uw - 2 || Y >= m.uh - 2) return 0;
    if (!m.edge[Y * m.uw + X]) return m.surf[Y * m.uw + X];
    X = Math.floor(ux + (vn(ux * 2.3, uy * 2.3) - 0.5) * 1.3 + (vn(ux * 19, uy * 19) - 0.5) * 0.2 + (vn(ux * 160, uy * 160) - 0.5) * 0.03); Y = Math.floor(uy + (vn(ux * 2.3 + 50, uy * 2.3) - 0.5) * 1.3 + (vn(ux * 19 + 50, uy * 19) - 0.5) * 0.2 + (vn(ux * 160 + 50, uy * 160) - 0.5) * 0.03);
    return m.surf[Y * m.uw + X];
  }
  function terrainTile(m, x, y) { const ux = x / m.unit, uy = y / m.unit; if (ux < 0 || uy < 0 || ux >= m.uw || uy >= m.uh) return null; const s = surfAt(m, ux, uy); if (s && s !== 4) { const f = featureNear(m, ux, uy, 1); if (f && f.type === 'pool') return 'fluid'; } return SF_TILE[s]; }
  function terrainSpeed(m, x, y) { const ux = x / m.unit, uy = y / m.unit, X = Math.max(0, Math.min(m.uw - 1, Math.floor(ux))), Y = Math.max(0, Math.min(m.uh - 1, Math.floor(uy))), i = Y * m.uw + X, f = featureNear(m, ux, uy, 1); return (SF_SPEED[m.surf[i]] || 1) / (1 + Math.hypot(m.gx[i], m.gy[i]) * 0.55) * (f && f.type === 'crater' ? 0.6 : 1); }
  // Places sized to you: pores, dust, dew and scars, always in the same spot on the same body.
  const FT_ADJ = ['Quiet', 'Old', 'Grey', 'Broken', 'Twin', 'Sunken', 'Leaning', 'Hidden', 'Pale', 'Long', 'Windward', 'Lonely', 'Crooked', 'Still', 'Lost', 'Bright'], FT_NAME = { crater: ['Pore', 'Hollow', 'Well'], boulder: ['Dust Boulder', 'Mote', 'Flake Stack'], pool: ['Dew Pool', 'Dew Mere'], scar: ['Scar Ridge', 'Seam'], lint: ['Lint Boulder', 'Lint Tangle'] };
  function featureOf(m, cx, cy) {
    const L = m.featCell, h = hash(m.id + ':' + L + ':' + cx + ':' + cy); if ((h & 255) > 150) return null; const c = m.featCache || (m.featCache = new Map()), k = cx + ',' + cy; if (c.has(k)) return c.get(k); if (c.size > 4000) c.clear();
    const R = rng(h), x = (cx + 0.25 + R() * 0.5) * L, y = (cy + 0.25 + R() * 0.5) * L, s = surfAt(m, x, y); let f = null;
    if (s && s !== 4) { const cloth = s === 5 || s === 6, q = R(), type = cloth ? 'lint' : q < 0.32 ? 'crater' : q < 0.62 ? 'boulder' : q < 0.84 ? 'pool' : 'scar', n = FT_NAME[type]; f = { x, y, r: L * (0.035 + R() * 0.04), type, seed: h, ang: R() * 3.1, name: 'the ' + FT_ADJ[(h >>> 9) & 15] + ' ' + n[(h >>> 14) % n.length] }; }
    c.set(k, f); return f;
  }
  function featureNear(m, ux, uy, k) { if (!m.featCell) return null; const L = m.featCell, cx = Math.floor(ux / L), cy = Math.floor(uy / L); for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const f = featureOf(m, cx + i, cy + j); if (f && Math.hypot(ux - f.x, (uy - f.y) / 0.7) < f.r * k) return f; } return null; }
  // Hair by cells: guard hair, underfur, then fuzz. The same hair is there for walking round and for drawing.
  const HAIR = [0.45, 0.05, 0.0055, 0.0006];
  function hairOf(m, L, cx, cy) { const h = hash(L + ':' + cx + ':' + cy), a = (h & 255) / 255, b = (h >>> 8 & 255) / 255, c = (h >>> 16 & 255) / 255; if (a < 0.12) return null; const x = (cx + b) * L, y = (cy + 0.2 + a * 0.6) * L, s = surfAt(m, x, y); if (s !== 1 && !(s === 3 && a > 0.93)) return null; return { x, y, w: L * (0.1 + c * 0.055), a, c, s, h }; }
  function trunkAt(m, ux, uy, pad) { const me = 40 * sOn(m, S.myBand) / m.unit; for (const L of HAIR) { if (L * 0.16 < me * 0.35) break; const cx = Math.floor(ux / L), cy = Math.floor(uy / L); for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const q = hairOf(m, L, cx + i, cy + j); if (q && q.w > me * 0.35 && Math.hypot(ux - q.x, (uy - q.y) / 0.45) < q.w * 0.6 + pad * me) return q; } } return null; }
  function terrainBlock(m, x, y) { const ux = x / m.unit, uy = y / m.unit, f = featureNear(m, ux, uy, 0.8); return !!(f && (f.type === 'boulder' || f.type === 'lint')) || !!trunkAt(m, ux, uy, 0); }
  function foundKey() { return S.cur && S.cur.area; }
  function markFound(name, x, y) { const k = foundKey(), L = S.found[k] = S.found[k] || []; if (!L.some(o => o.name === name)) { L.push({ name, x, y }); if (L.length > 40) L.shift(); S.menuSig = ''; } }
  function goLandmark(o) { const m = S.map; if (!m || !m.big) return; const me = 40 * sOn(m, S.myBand); let p = { x: o.x * m.unit, y: o.y * m.unit }; const f = featureNear(m, o.x, o.y, 0.5); if (f && f.name === o.name) p.y += f.r * m.unit + me; p = openNear(p.x, p.y, S.myBand); S.px = p.x; S.py = p.y; S.atLink = linkAt(m, p.x, p.y); S.menuSig = ''; queue('[Map: I am ' + (BODY[m.region].inside ? 'in ' : 'on ') + m.host + "'s " + m.region + ', at ' + o.name + '.]', 'You travel to ' + o.name + '.'); fill('I make my way back to ' + o.name + ' on ' + m.host + "'s " + m.region + '.'); }
  function trunkNear() { const m = S.map; return m && m.big ? trunkAt(m, S.px / m.unit, S.py / m.unit, 0.7) : null; }
  function climbHair() { const m = S.map; V3.look(26); fill('I climb to the top of a hair on ' + m.host + "'s " + m.region + ' and look out over the land.'); setHint('From the top you can see the whole ' + m.region + '. Wheel: closer again.'); }
  function landmarkAt(m, x, y) { const u = m.unit, f = warp() === 1 ? featureNear(m, x / u, y / u, 1.6) : null; if (f) return f; let best = null, bd = 1; for (const k of m.shape.marks) { const d = Math.hypot(x / u - k.x, y / u - k.y) / k.r; if (d < bd) { bd = d; best = k; } } return best; }

  // ---------- climbing on someone much bigger: the outer parts of a dressed body ----------
  const BODY = {
    body: { L: 40, kind: 'skin', next: ['feet', 'legs', 'belly', 'shoulders', 'arms', 'hands', 'head', 'face', 'tail'], out: 'Climb down to the ground' },   // their picture, all of it in one map
    feet: { L: 8, kind: 'skin', next: ['legs'], out: 'Climb down to the ground' },
    legs: { L: 16, kind: 'skin', next: ['feet', 'belly', 'back', 'pocket'] },
    tail: { L: 16, kind: 'hair', next: ['back'] },
    belly: { L: 10, kind: 'cloth', next: ['legs', 'shoulders'] },
    back: { L: 14, kind: 'skin', next: ['legs', 'shoulders', 'tail'] },
    shoulders: { L: 10, kind: 'skin', next: ['belly', 'back', 'arms', 'head'] },
    arms: { L: 14, kind: 'skin', next: ['shoulders', 'hands'] },
    hands: { L: 6, kind: 'skin', next: ['arms'], out: 'Jump down to the ground' },
    head: { L: 10, kind: 'hair', next: ['shoulders', 'face', 'ears'] },
    face: { L: 8, kind: 'skin', next: ['head'] },
    ears: { L: 5, kind: 'skin', next: ['head'] },
    pocket: { L: 4, kind: 'cloth', next: ['legs'], inside: true },
  };
  // Where you are, for the narrator.
  function bodyTag(host, region, extra) { const inside = BODY[region] && BODY[region].inside; if (region === 'body') extra = ', by the ' + partHere() + (extra || ''); return '[Map: I am ' + (inside ? 'in ' : 'on ') + host + "'s " + region + (extra || '') + '.]'; }
  function hostBody(c) {   // build and clothes, for drawing
    const t = (c && c.lookText) || '', g = String((c && c.gender) || '').toLowerCase();
    const fem = g === 'female' || /herm|intersex/.test(g) || /\b(she|her|female|woman|vixen|doe)\b/.test(t);
    return { fem, top: true, bottom: true, tail: !!kind(c && c.species, TAILS) };
  }
  function regionOpen(host, region) {
    const b = hostBody(S.cast[host]); if (!BODY[region] || !mayExplore(host, region)) return false;
    return region === 'body' ? !!figOf(host) : region === 'tail' ? b.tail : region === 'ears' ? V3.hasEars(host) : region === 'pocket' ? b.bottom : true;
  }
  function buildBody(m) {
    const p = parseBody(m.id), host = p.host, region = BODY[p.region] ? p.region : 'belly', def = BODY[region], c = S.cast[host] || { band: 'Medium' };
    const R = rng(hash(m.id)), [hh, hs, hl] = hostColor(host);
    m.name = host + "'s " + region; m.theme = 'body'; m.floors = 1; m.host = host; m.region = region;
    if (region !== 'pocket') { buildTerrain(m, host, region, c); return; }
    m.w = 84; m.h = 56; m.tile = sOf(c.band) * def.L * 3 / m.w;
    const wear = c.wear && (region === 'belly' ? c.wear.top : c.wear.bottom) || null;
    m.pal = {
      skin: 'hsl(' + hh + ',' + hs + '%,' + hl + '%)', fur: 'hsl(' + hh + ',' + hs + '%,' + Math.max(8, hl - 14) + '%)',
      cloth: wear ? 'hsl(' + wear[1] + ',' + wear[2] + '%,' + wear[3] + '%)' : 'hsl(' + ((hh + 180) % 360) + ',35%,45%)', seam: 'rgba(0,0,0,0.35)', fold: 'rgba(0,0,0,0.5)', bodyedge: 'rgba(0,0,0,0.6)',
    };
    const g = m.grid = newGrid(m.w, m.h, 'bodyedge'), base = def.kind === 'cloth' ? 'cloth' : 'skin';
    for (let y = 1; y < m.h - 1; y++) for (let x = 1; x < m.w - 1; x++) {
      const dx = (x - m.w / 2) / (m.w / 2 - 1), dy = (y - m.h / 2) / (m.h / 2 - 1), edge = def.inside ? dx * dx + dy * dy > 0.92 : Math.abs(dy) > 0.95 && Math.abs(dx) > 0.85;
      if (edge) { g[y][x] = def.inside ? 'fold' : 'bodyedge'; continue; }
      let t = base; const r = R();
      if (def.kind === 'hair' && r < 0.16) t = 'fur'; else if (def.kind === 'skin' && c.species !== 'Human' && r < 0.05) t = 'fur'; else if (def.kind === 'cloth' && x % 7 === 0 && r < 0.6) t = 'seam';
      g[y][x] = t;
    }
    if (WALK_ON.indexOf(region) < 0) m.labels.push({ x: m.w / 2, y: 2.2, text: m.name });   // outer parts have a way on up there, and the title bar names them
    for (const e of edgeExits(m.w, m.h, region, def.next.filter(r => regionOpen(host, r)))) {
      const r = e.region; rect(g, e.x, e.y, e.w, e.h, BODY[r].inside && !def.inside ? 'opening' : 'bodyexit');
      m.links.push({ x: e.x, y: e.y, w: e.w, h: e.h, to: { area: bodyId(host, r), floor: 1 }, label: 'To ' + r, kind: 'body' });
      m.labels.push({ x: e.x + e.w / 2, y: e.side === 'S' ? e.y - 0.4 : e.y + e.h + 1.2, text: 'to ' + r });
    }
    bodyFeatures(m, c); carveBody(m, base);
    if (def.out) {
      const x = (m.w >> 1) - 2, y = m.h - 4; rect(g, x, y, 4, 3, 'bodyexit');
      m.links.push({ x, y, w: 4, h: 3, to: { area: '__return', floor: 1 }, label: def.out, kind: 'bodyout' });
      m.labels.push({ x: x + 2, y: y - 0.4, text: def.out.toLowerCase() });
    }
  }
  // Where the next parts lie from each part: up the body is up the map. Anything not named here takes the emptiest side.
  const PART_SIDE = {
    feet: { legs: 'N' }, legs: { feet: 'S', belly: 'N', back: 'E', pocket: 'W' }, tail: { back: 'N' },
    belly: { legs: 'S', shoulders: 'N' }, shoulders: { belly: 'S', back: 'E', arms: 'W', head: 'N' },
    head: { shoulders: 'S', face: 'E', ears: 'N' }, face: { head: 'N' }, ears: { head: 'S' }, pocket: { legs: 'N' },
  };
  // Parts you walk onto just by crossing the edge. A pocket waits for X.
  const WALK_ON = ['feet', 'legs', 'belly', 'back', 'shoulders', 'arms', 'hands', 'head', 'face', 'ears', 'tail'];
  function bodyFeatures(m, c) {
    const W = m.w, H = m.h, pal = m.pal, mounds = m.mounds = [], lines = m.lines = [], skin = pal.skin, human = c.species === 'Human', pad = human ? skin : 'hsl(345,25%,24%)';
    const add = (cx, cy, rx, ry, col, kind) => mounds.push({ cx, cy, rx, ry, col, kind }), line = (pts, w, col) => lines.push({ pts, w, col });
    switch (m.region) {
      case 'belly': for (const k of [0.25, 0.75]) line([[W * 0.15, H * k], [W * 0.5, H * (k + 0.05)], [W * 0.85, H * k]], 0.2, 'rgba(0,0,0,0.12)'); break;   // folds in the shirt
      case 'feet':
        if (human) { add(W * 0.5, H * 0.6, W * 0.3, H * 0.3, skin, 'sole'); for (let i = 0; i < 5; i++) add(W * (0.3 + i * 0.1), H * 0.22, W * 0.04, H * 0.06, skin, 'toe'); }
        else { add(W * 0.5, H * 0.62, W * 0.2, H * 0.2, pad, 'pad'); for (const [x, y] of [[0.24, 0.32], [0.41, 0.2], [0.59, 0.2], [0.76, 0.32]]) { add(W * x, H * y, W * 0.07, H * 0.09, pad, 'pad'); add(W * x, H * (y - 0.13), W * 0.012, H * 0.04, '#2a2420', 'claw'); } }
        break;
      case 'face':
        add(W * 0.32, H * 0.35, W * 0.08, H * 0.1, '#15110f', 'eye'); add(W * 0.68, H * 0.35, W * 0.08, H * 0.1, '#15110f', 'eye'); add(W * 0.5, H * 0.62, W * 0.12, H * 0.12, human ? skin : '#2a2020', 'nose');
        for (const ex of [0.32, 0.68]) { line([[W * (ex - 0.1), H * 0.27], [W * ex, H * 0.2], [W * (ex + 0.1), H * 0.27]], 0.45, 'rgba(0,0,0,0.5)'); line([[W * (ex - 0.1), H * 0.14], [W * ex, H * 0.1], [W * (ex + 0.11), H * 0.15]], 0.35, pal.fur); }   // lids and brows
        line([[W * 0.36, H * 0.86], [W * 0.5, H * 0.8], [W * 0.64, H * 0.86]], 0.35, 'rgba(0,0,0,0.5)');
        if (!human) for (let i = 0; i < 3; i++) for (const sx of [-1, 1]) line([[W * (0.5 + sx * 0.12), H * (0.68 + i * 0.03)], [W * (0.5 + sx * 0.45), H * (0.62 + i * 0.07)]], 0.12, 'rgba(240,240,240,0.7)');   // whiskers
        break;
      case 'legs': add(W * 0.5, H * 0.5, W * 0.16, H * 0.12, skin, 'knee'); line([[W * 0.38, H * 0.6], [W * 0.5, H * 0.64], [W * 0.62, H * 0.6]], 0.2, 'rgba(0,0,0,0.18)'); break;
    }
    if (WALK_ON.indexOf(m.region) >= 0) { m.tint = {}; pal.mound = skin; }   // what a hill is made of, for standing on it
    for (const q of mounds) for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const dx = (x - q.cx) / q.rx, dy = (y - q.cy) / q.ry; if (dx * dx + dy * dy > 1 || m.grid[y][x] === 'bodyexit' || m.grid[y][x] === 'opening' || q.kind === 'claw') continue;
      m.grid[y][x] = q.kind === 'eye' ? 'eye' : 'mound'; if (m.tint && m.grid[y][x] === 'mound') m.tint[y * W + x] = q.col;
    }
  }
  // ---------- who may be climbed: anyone not marked as under 18 ----------
  function adultFrom(entry) {
    const parts = []; let num = null;
    (function walk(o, d, key) { if (o == null || d > 4) return; if (typeof o === 'number') { if (/^age$/i.test(key)) num = o; return; } if (typeof o === 'string') { if (/^age$/i.test(key) && /^\s*\d+\s*$/.test(o)) num = +o; else if (/basic|hidden|visual|description|personality|age|background/i.test(key)) parts.push(o); return; } if (Array.isArray(o)) o.forEach(x => walk(x, d + 1, key)); else if (typeof o === 'object') for (const k in o) walk(o[k], d + 1, /basic|hidden|visual|description|background/i.test(key) ? key : k); })(entry, 0, '');
    const t = parts.join(' . ').toLowerCase(), ages = [];
    if (num != null) ages.push(num);
    for (const re of [/\b(\d{1,3})[- ]?years?[- ]old\b/g, /\baged?:?\s+(?:of\s+)?(?:about |around |approximately )?(\d{1,3})\b/g, /\b(\d{1,3})\s*(?:yo|y\/o)\b/g]) { let q; while ((q = re.exec(t))) ages.push(+q[1]); }
    if (ages.some(a => a < 18) || /\b(teen|teens|teenage\w*|child|kid|minor|underage|toddler|high[- ]?school\w*|middle[- ]?school\w*|schoolgirl|schoolboy|adolescen\w*|juvenile|cub|preteen)\b/.test(t)) return false;
    return true;   // no age written: the world allows only adults (minimum age 18)
  }
  function mayExplore(host, region) { const c = S.cast[host]; return !!(c && c.adult && sf(c.band) / sf(S.myBand) >= climbRatio()); }
  function bodyId(host, region) { return '__body|' + host + '|' + region; }
  function parseBody(id) { const p = String(id).split('|'); return p[0] === '__body' ? { host: p[1], region: p.slice(2).join('|') } : null; }
  function hostColor(host) {
    const c = S.cast[host] || {}, lk = c.look;
    if (lk) return [lk.h, lk.s, lk.l];
    const h = hash(host || 'x'); return c.species === 'Human' ? [25, 40, 60] : [h % 360, 25 + (h >> 9) % 30, 35 + (h >> 17) % 30];
  }
  function onPart(host, region) {   // you walked from one part of someone onto the next
    S.cur = { area: bodyId(host, region), floor: 1 }; S.map = getMap(S.cur); S.npcPos = {}; S.squat = null; S.atLink = null; S.mark = null; syncActors(); S.menuSig = ''; drawBar(); drawMenu();
    queue(bodyTag(host, region), 'Now on ' + host + "'s " + region + '.');
  }
  function walksOver(m, l) { if (m.solid3) return false; const to = l && l.kind === 'body' && parseBody(l.to.area); return !!(to && m.host && BODY[m.region] && !BODY[m.region].inside && WALK_ON.indexOf(m.region) >= 0 && WALK_ON.indexOf(to.region) >= 0); }
  function edgeExits(W, H, region, next) {
    const by = { N: [], S: [], W: [], E: [] }, plan = PART_SIDE[region] || {}, out = [], inside = BODY[region].inside;
    for (const r of next) if (plan[r]) by[plan[r]].push(r);
    for (const r of next) if (!plan[r]) by[['W', 'E', 'N', 'S'].reduce((a, k) => by[k].length < by[a].length ? k : a)].push(r);
    for (const side in by) by[side].forEach((r, i) => {
      const flat = side === 'N' || side === 'S', len = flat ? W : H, room = len * (inside ? 0.5 : 0.76), slot = room / by[side].length, mid = (len - room) / 2 + slot * (i + 0.5);
      const wide = Math.max(3, Math.min(Math.floor(slot) - 2, inside || WALK_ON.indexOf(r) < 0 || WALK_ON.indexOf(region) < 0 ? 5 : 40)), at = Math.round(mid - wide / 2);
      out.push(flat ? { region: r, side, x: at, y: side === 'N' ? 1 : H - 4, w: wide, h: 3 } : { region: r, side, x: side === 'W' ? 1 : W - 4, y: at, w: 3, h: wide });
    });
    return out;
  }
  // Every way on or off must be reachable: cut a clear passage, three tiles wide, from each to the middle.
  function carveBody(m, base) {
    const cx = m.w >> 1, cy = m.h >> 1, keep = t => t === 'bodyexit' || t === 'opening' || t === 'mound' || t === 'pit' || t === 'fluid' || t === base;
    const clear = (x, y) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy;
      if (X < 1 || Y < 1 || X >= m.w - 1 || Y >= m.h - 1) continue; if (!keep(m.grid[Y][X])) m.grid[Y][X] = base; } };
    for (const l of m.links) {
      let x = l.x + (l.w >> 1), y = l.y + (l.h >> 1);
      while (x !== cx || y !== cy) { clear(x, y); if (Math.abs(cx - x) >= Math.abs(cy - y)) x += Math.sign(cx - x); else y += Math.sign(cy - y); }
    }
    clear(cx, cy);
  }

  // Getting onto someone much bigger.
  function bodyEntries(host) {
    const out = [], P = S.npcPos[host], pose = (P && P.pose) || 'stand', wet = P && /^(water|fluid|shallow|deep|lily|river)$/.test(tileAt(P.x, P.y));
    const onto = r => out.push(['Climb onto ' + r, r, 'I climb onto ' + host + "'s " + r + '.']);
    // only what is in reach from where you stand; from there the rest is walked to, part by part
    if (pose === 'lie') { for (const r of ['feet', 'legs', 'belly', 'arms', 'face']) onto(r); }
    else if (wet || pose === 'swim') { for (const r of ['shoulders', 'head', 'back']) onto(r); }   // what is above the water
    else { if (regionOpen(host, 'body')) out.push(['Climb on', 'body', 'I climb onto ' + host + "'s " + figLow(host).replace('feet', 'foot') + '.']); out.push([regionOpen(host, 'body') ? 'Climb onto feet' : 'Climb on', 'feet', 'I climb onto ' + host + "'s foot."]);
      if (pose === 'sit' || pose === 'squat') onto('legs'); }
    out.push(['Get picked up', 'hands', 'I let ' + host + ' pick me up.']);
    return out.filter(e => regionOpen(host, e[1]));
  }
  async function enterBody(host, region, text) {
    const fromArea = S.cur && !parseBody(S.cur.area);
    const back = fromArea ? { area: S.cur.area, floor: S.cur.floor, px: S.px, py: S.py } : S.bodyReturn;
    S.bodyReturn = back;
    if (fromArea) S.outer = { map: S.map, npcPos: S.npcPos };   // the place goes on while you are on them
    else leaveMap();
    S.cur = { area: bodyId(host, region), floor: 1 }; S.map = getMap(S.cur); S.npcPos = {}; S.squat = null;
    arrive(null); S.menuSig = ''; drawBar(); drawMenu();
    const c = S.cast[host], me = S.cast[S.me];
    queue(bodyTag(host, region, c && me ? ' (' + host + ' is ' + ratioText(sf(c.band) / sf(me.band)) + ' my size)' : ''), 'You are on ' + host + '.');
    await fill(text);
  }

  function linkAt(m, x, y) { const ts = TSZ(m), tx = Math.floor(x / ts), ty = Math.floor(y / ts); for (const l of m.links) if (tx >= l.x && tx < l.x + l.w && ty >= l.y && ty < l.y + l.h) return l; return null; }
  function tileAtM(m, x, y) { if (!m) return 'wall'; if (m.big) return terrainTile(m, x, y); const ts = TSZ(m), tx = Math.floor(x / ts), ty = Math.floor(y / ts); if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return null; if (m.puddles && puddleAt(m, x, y) && !TH[m.grid[ty][tx]].solid) return 'shallow'; return m.grid[ty][tx]; }
  function tileAt(x, y) { return tileAtM(S.map, x, y); }
  const smallEnough = band => { const k = layerOf(band); return k === 'micro' || k === 'small'; };
  // can a body of this band stand here? giants step over furniture and walls; only micro and small fit a vent
  function blockedFor(band, x, y) { return blockedForM(S.map, band, x, y); }
  // ---------- how big a building is: for whom it was built ----------
  function builtFor(id, nm) {
    const A = DATA.areas[id], n = String(nm || '').toLowerCase(), d = String((A && A.desc) || '').toLowerCase(); if (/\b(huge|giant|coloss\w*|leviathan|macro-scale|macro scale)\b/.test(n)) return 'Colossus';
    if (/\b(?:reserved|intended|built|scaled|sized|designed|made)\b[^.]{0,70}\b(?:coloss|leviathan|giant|largest)/.test(d) || /\bcoloss\w* (?:storefront|building|hall|home|house|apartment)/.test(d)) return 'Colossus';
    const b = placeBand(n); if (b !== 'Medium' || /\bmedium\b/.test(n) || A || String(id).indexOf('__here') === 0) return b;
    let big = 0, who = b; for (const k in S.cast) { const c = S.cast[k], s = sOf(c.band); if ((c.isMe || areaOfNpc(c) === id) && s >= 2 && s > big) { big = s; who = c.band; } } return who;   // a room the story made up is as big as the biggest one in it needs
  }
  // ---------- sizes on somebody's body ----------
  // How tall someone is on somebody's body, in heights of that body. A Medium on a Colossus is like a cat on a person: a seventh.
  // Everyone smaller comes down from there: a Small like a mouse, a Tiny like an insect, micros like micros.
  function climbRatio() { return S.climbRatio || 50000; }   // nobody walks on someone who is not at least this much bigger: Medium on Colossus and up
  function tallOn(host, band) { const L = Math.log10(sf((S.cast[host] || {}).band) / sf(band)); return Math.pow(10, L <= 0 ? Math.min(0.15, -L * 0.17) : -(L < 4.78 ? L * 0.1768 : L < 12.95 ? 0.845 + (L - 4.78) * 0.293 : L * 0.25)); }
  function sOn(m, band) { return m && m.solid3 && m.host ? tallOn(m.host, band) * sOf((S.cast[m.host] || {}).band || 'Medium') : sOf(band); }
  // Rooms are never too small for the people the story puts in them: the biggest one there sets the scale of the whole building.
  function roomFor(id, base, high) {
    let s = base; const cap = high || base * 1.05, f = S.fit[id] || 0, big = b => { const q = sOf(b); if (q > cap && q > s) s = q; };
    for (const n in S.cast) { const c = S.cast[n]; if (c.isMe ? (S.cur && S.cur.area === id) || S.area === id || String(id).indexOf('__here') === 0 : areaOfNpc(c) === id || (String(id).indexOf('__here') === 0 && !S.area) || S.guest[n] === id + '|1') big(c.band); }
    return S.fit[id] = Math.max(s, f);
  }
  function rescale(m, was) {   // the same place at another scale: everyone keeps their spot
    const k = TSZ(m) / was; if (Math.abs(k - 1) < 1e-9) return; for (const n in S.bed) if (S.bed[n].map === m.id + '|' + (m.floor || 1)) delete S.bed[n];
    S.px *= k; S.py *= k; for (const n in S.npcPos) { const p = S.npcPos[n]; for (const q of ['x', 'y', 'ax', 'ay']) if (typeof p[q] === 'number') p[q] *= k; } S.atLink = null; S.menuSig = ''; T.log('room: ' + m.name + ' is now ' + (TSZ(m) / TILE).toFixed(2) + 'x, to fit everyone');
  }
  function rescaleSpots(m, base) { for (const L of [Object.values(S.cities), S.portals]) for (const c of L) if (c.loc === S.loc && c.area === m.id) { const k = TSZ(m) / (c.tile || base); if (Math.abs(k - 1) > 1e-9) { c.x *= k; c.y *= k; } if (k !== 1 || c.tile) c.tile = TSZ(m); } }
  // In the complex every size has its wing. Someone too tall for the part they are said to be in stands in the one that fits.
  function fitZone(a, band) { if (!band || planKind() === 'market' || planKind() === 'crown') return a; const z = planZone(a), t = sOf(band) * 2.5 * 1.15, h = z === 'wing_a_hallway' ? (/\bA-?\d/i.test(a) ? 2.2 : 3.5) : z === 'wing_b_hallway' ? 14 : 99; if (t <= h * 1.15) return a; const to = t <= 14 * 1.15 ? 'b' : 'c'; return /\b[AB]-?\d{3}\b/i.test(a) ? String(a).replace(/\b[AB]-?(\d)(\d)(\d)\b/i, (q, f, d, e) => to.toUpperCase() + '-' + f + '0' + (to === 'c' ? 1 + (+e & 1) : 1 + (+e % 8))) : 'wing_' + to + '_hallway'; }
  // In a building the walls stop anyone who is not far taller than they are, and big bodies keep their shoulders out of them.
  const WALL_T = /^(wall|sign|vent|ductwall|citywall)$/;
  function wallTop(m, X, Y) { return (m.hgt && !m.big ? m.hgt[Y * m.w + X] : m.wallH || 3.5) * TSZ(m); }
  function wallStops(m, band, x, y) {
    if (!m || m.big || !m.grid || m.theme !== 'building') return false; const ts = TSZ(m), s = sOf(band), h = 40 * s, r = Math.max(0, 5.2 * s - 0.5 * ts), hit = (a, b) => { const X = Math.floor(a / ts), Y = Math.floor(b / ts), t = m.grid[Y] && m.grid[Y][X]; return t === undefined || (WALL_T.test(t) && wallTop(m, X, Y) > 0.55 * h); };
    if (hit(x, y)) return true; if (r < ts) return false; for (let i = 0; i < 12; i++) if (hit(x + Math.cos(i * 0.5236) * r, y + Math.sin(i * 0.5236) * r)) return true; return false;
  }

  function blockedForM(m, band, x, y) {
    const t = tileAtM(m, x, y); if (t === null) return true;
    if (t === 'duct') return false;
    if (t === 'vent') return !smallEnough(band) && sOf(band) < 3;
    if (t === 'water' || t === 'fluid' || t === 'shallow' || t === 'deep' || t === 'lily' || t === 'river') return false;   // everyone can go in: up to Very Large they swim, Giant and up wade
    if (wallStops(m, band, x, y)) return true;
    if (sOf(band) / (TSZ(m) / TILE) >= 3) return t === 'sky';
    return !!TH[t].solid;
  }

  // ---------- size and the four views ----------
  function sf(b) { return (DATA.sizeBands || {})[b] || 1; }
  // World scale: Medium = 1. Large 1.6x, Very Large 2.6x, Giant 4.3x, Extreme Leviathan 8x, Colossus 16x;
  // Small 0.33x, Tiny 0.12x, Inchling 0.009x, Speck and Dust smaller still.
  function sOf(band) { return Math.pow(10, Math.max(-6, Math.min(1.2, Math.log10(sf(band)) * 0.25))); }
  function ratioText(r) {
    if (Math.abs(r - 1) < 1e-9) return 'same size';
    if (r >= 1) return 'x' + (r >= 1e6 ? r.toExponential(1) : r >= 100 ? Math.round(r).toLocaleString() : r.toFixed(r >= 10 ? 0 : 1));
    const inv = 1 / r; return '1/' + (inv >= 1e6 ? inv.toExponential(1) : Math.round(inv).toLocaleString());
  }
  // Each view is drawn so that its reference band is normal size (40 px tall). Everyone else is sized
  // against it: in the Micro view (Dust) an Inchling is a giant about 160 times taller, Reduced Dust a speck.
  const LAYERS = {
    micro:  { label: 'Micro',  ref: 'Dust',   bands: ['Reduced Dust', 'Dust', 'Speck', 'Inchling'] },
    small:  { label: 'Small',  ref: 'Small',  bands: ['Tiny', 'Small'] },
    medium: { label: 'Medium', ref: 'Medium', bands: ['Medium', 'Large'] },
    huge:   { label: 'Huge',   ref: 'Giant',  bands: ['Very Large', 'Giant', 'Extreme Leviathan', 'Colossus'] },
  };
  function layerOf(band) { for (const k in LAYERS) if (LAYERS[k].bands.indexOf(band) >= 0) return k; return 'medium'; }
  function nativeLayer() { return layerOf(S.myBand); }
  function fitTarget() {   // what the Whole view fits: this body part or city map, or a city you stand by
    if (S.map && (S.map.host || S.map.city || S.map.ship)) return { x: S.map.w * TSZ(S.map) / 2, y: S.map.h * TSZ(S.map) / 2, w: S.map.w * TSZ(S.map), h: S.map.h * TSZ(S.map) };
    const c = typeof cityNear === 'function' && cityNear(); if (c) { const d = cityDiameter(c); return { x: c.x, y: c.y, w: d * 1.15, h: d * 0.95 }; }
    const b = typeof boatNear === 'function' && boatNear(); if (b) { const L = shipLen(b); return { x: b.x, y: b.y - L * 0.14, w: L * 1.15, h: L * 0.7 }; }
    return null;
  }
  function curLayer() { if (S.layer === 'part' && !fitTarget()) return zoomedOut() ? 'part' : S.layer || 'mine'; }
  // On a body, any size view can be zoomed out to the whole part you are on, and back again (Z).
  function onBody() { return !!(S.map && S.map.host); }
  function zoomedOut() { return !!S.zoomOut && onBody() && S.layer !== 'part'; }
  // In another size's view the camera follows someone of that size (Tab picks the next one); in yours, it follows you.
  function inLayer(k) { const out = []; for (const n in S.npcPos) if (S.cast[n] && layerOf(S.cast[n].band) === k) out.push(n); return out; }
  function nextFocus() { if (curLayer() === 'mine' || curLayer() === 'part') return; const list = inLayer(curLayer()); if (!list.length) return; S.focus = list[(list.indexOf(S.focus) + 1) % list.length]; }

  // ---------- the apartment complex: one floor plan for all of its areas (shared by RPG Map and RPG 3D) ----------
  // A triangle. A lobby at each point; Wing A down the left side, Wing B down the right, Wing C along the bottom; a cross of
  // walkways parts the courtyard into the four pools. 72 tiny, 24 medium and 6 huge apartments over three floors.
  const PLAN_AREAS = ['central_lobby', 'wing_a_hallway', 'wing_b_hallway', 'wing_c_hallway', 'courtyard_garden', 'tiny_pool', 'medium_pool', 'mixed_pool', 'huge_pool', 'tiny_hot_tub', 'medium_hot_tub', 'mixed_hot_tub', 'huge_hot_tub'];
  const SHELF_AREAS = ['tiny_shelves', 'small_shelves', 'medium_shelves', 'large_shelves', 'very_large_shelves', 'giant_shelves', 'extreme_leviathan_shelves', 'colossus_shelves'], CROWN_AREAS = ['outer_ring', 'residential_quarters', 'transit_ring', 'civic_core', 'skyneedle_base'];
  function planKind() { const L = DATA.locations[S.loc], a = (L && L.areas) || [], all = l => l.every(k => a.indexOf(k) >= 0); return !L ? null : all(PLAN_AREAS.slice(0, 4)) ? 'complex' : all(SHELF_AREAS) ? 'market' : all(CROWN_AREAS) ? 'crown' : null; }   // places drawn as one whole map
  const planAreas = () => ({ complex: PLAN_AREAS, market: SHELF_AREAS, crown: CROWN_AREAS }[planKind()] || PLAN_AREAS), planHome = () => ({ complex: 'central_lobby', market: 'tiny_shelves', crown: 'outer_ring' }[planKind()] || 'central_lobby'), hasPlan = () => !!planKind();
  const HOME_RE = /\b(?:apartment|flat|penthouse|condo|suite|bed ?room|bath ?room|kitchen|living room|den|quarters|home)\b/, homeWing = () => { const s = sOf(S.myBand); return s >= 3 ? 'c' : s > 0.5 ? 'b' : 'a'; };   // "the bedroom" without a number: an apartment of your own size
  function planRoom(m, id) {   // the very room a place name means: "Apartment C-101 bedroom", "Mara's bedroom"
    if (!m.rooms || !m.rooms.length || planAreas().indexOf(id) >= 0) return null; const n = String(id || '').toLowerCase().replace(/_/g, ' '), w = /\b([abc])-?(\d{2,3})\b/.exec(n), t = (/\b(bed ?room|bath ?room|kitchen|living room)\b/.exec(n) || [])[1]; if (!w && !t && !HOME_RE.test(n)) return null;
    const wing = (w ? w[1] : (/\bwing ([abc])\b/.exec(n) || [])[1] || homeWing()).toUpperCase(), no = w ? w[2].slice(-2) : '01', type = t ? t.replace(/^(bed|bath) ?room$/, '$1room') : /\bbed\b/.test(n) ? 'bedroom' : 'living room', L = m.rooms.filter(q => q.wing === wing && q.type === type); return L.find(q => q.apt.slice(-2) === no) || L[0] || null;
  }
  function isPlanArea(id) { return hasPlan() && String(id).indexOf('__') !== 0; }
  function planZone(id) {   // the part of the complex a place name means: "Apartment B-104", "tiny pool", "wing_c_hallway"
    const kind = planKind(); if (planAreas().indexOf(id) >= 0) return id;
    if (kind === 'market') { const q = String(id || '').toLowerCase().replace(/_/g, ' '); return ['very large', 'extreme leviathan', 'colossus', 'giant', 'large', 'medium', 'small', 'tiny'].filter(k => q.indexOf(k) >= 0).map(k => k.replace(' ', '_') + '_shelves')[0] || 'tiny_shelves'; }
    if (kind === 'crown') { const q = String(id || '').toLowerCase(); return /needle|tower/.test(q) ? 'skyneedle_base' : /civic|core|center|centre|market/.test(q) ? 'civic_core' : /transit|station|tram/.test(q) ? 'transit_ring' : /resid|home|house|quarter|street/.test(q) ? 'residential_quarters' : 'outer_ring'; }
    const n = String(id || '').toLowerCase().replace(/_/g, ' '), w = /\bwing ([abc])\b/.exec(n) || /\b(?:apt|apartment|unit|room|suite)\.? ?#?([abc])\b/.exec(n) || /\b([abc])-?\d{2,3}\b/.exec(n), sz = /\b(tiny|small|micro)\b/.test(n) ? 'tiny' : /\b(huge|giant|coloss\w*|macro)\b/.test(n) ? 'huge' : /\b(medium|large)\b/.test(n) ? 'medium' : 'mixed';
    if (w) return 'wing_' + w[1] + '_hallway'; if (HOME_RE.test(n)) return 'wing_' + homeWing() + '_hallway'; if (/\b(tub|spa|jacuzzi)\b/.test(n)) return sz + '_hot_tub'; if (/\bpool\b/.test(n)) return sz + '_pool'; if (/garden|courtyard/.test(n)) return 'courtyard_garden'; if (/apartment|hallway/.test(n) && sz !== 'mixed') return { tiny: 'wing_a_hallway', medium: 'wing_b_hallway', huge: 'wing_c_hallway' }[sz]; return 'central_lobby';
  }
  const planName = a => (a === 'central_lobby' ? 'lobby' : /^wing_/.test(a) ? 'Wing ' + a.charAt(5).toUpperCase() + ' hallway' : a.replace(/_/g, ' '));
  function buildPlan(floor) { const k = planKind(); return k === 'market' ? buildMarket() : k === 'crown' ? buildCrown() : buildComplex(floor); }
  function buildComplex(floor) {
    const W = 300, H = 380, cx = 149, K = 0.5, R = rng(hash(S.loc + '|plan|' + floor)), f1 = floor === 1, g = newGrid(W, H, f1 ? 'grass' : 'sky');
    const m = { id: 'central_lobby', floor, floors: 3, name: 'the whole complex', theme: 'building', plan: 1, sky: 1, w: W, h: H, grid: g, labels: [], links: [], rooms: [], signs: [], fog: true, slabs: [], own: new Int16Array(W * H).fill(-1), zone: new Uint8Array(W * H), hgt: new Float32Array(W * H), fs: {}, spots: {} };
    const HA = 10, HB = 12, xi = y => Math.round(K * (y - 8)), Z = a => PLAN_AREAS.indexOf(a), TOP = 42, END = 212, CB = 216, LH = 14, HC = 56, CD = 34;   // heights in tiles: Wing B 14, so a Giant stands in it; Wing C and the lobbies 56, so a Colossus (39 tiles tall) stands upright in them
    const set = (x, y, t) => { if (g[y] && g[y][x] !== undefined) g[y][x] = t; }, area = (x0, y0, w, h, fn) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < W && y < H) fn(x, y, y * W + x); };
    const inside = (x0, y0, w, h, z, ht) => area(x0, y0, w, h, (x, y, i) => { m.zone[i] = Z(z); m.hgt[i] = ht; }), walls = (x0, y0, w, h) => area(x0, y0, w, h, (x, y) => { if (x === x0 || y === y0 || x === x0 + w - 1 || y === y0 + h - 1) set(x, y, 'wall'); });
    const thing = (x, y, w, h, t, s) => { x = Math.round(x); y = Math.round(y); w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); area(x, y, w, h, (a, b) => { if (TH[g[b][a]] && TH[g[b][a]].solid && g[b][a] !== 'grass') return; set(a, b, t); }); if (s) m.fs[y * W + x] = s; }, lab = (x, y, text, room) => m.labels.push(room === undefined ? { x, y, text } : { x, y, text, room });
    // outside: lawn and trees
    if (f1) for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const r = R(); if (r < 0.016) set(x, y, 'tree'); else if (r < 0.02) set(x, y, 'flower'); }
    // the two slanted halls and the courtyard between them
    for (let y = TOP; y <= END; y++) {
      const a = cx - xi(y), b = cx + xi(y); area(a, y, b - a + 1, 1, (x, yy, i) => { set(x, y, f1 ? 'grass' : 'sky'); m.zone[i] = Z('courtyard_garden'); m.hgt[i] = 0; });
      rect(g, a - HA, y, HA, 1, 'carpet'); inside(a - HA, y, HA + 1, 1, 'wing_a_hallway', 3.5); rect(g, b + 1, y, HB, 1, 'carpet'); inside(b, y, HB + 1, 1, 'wing_b_hallway', LH);
      for (const x of [a - HA, a, b, b + HB]) set(x, y, 'wall');
    }
    if (f1) area(cx - 95, END, 191, CB - END, (x, y, i) => { set(x, y, 'grass'); m.zone[i] = Z('courtyard_garden'); }); else area(cx - 95, END, 191, CB - END, (x, y) => set(x, y, 'sky'));
    const line = (side, off, win) => { const s = { side, x: cx + 0.5 + side * off, k: side * K, y0: TOP + 1, y1: END, gaps: [], win }; m.slabs.push(s); return s; }, aOut = line(-1, HA), aIn = line(-1, 0, true), bIn = line(1, 0, true), bOut = line(1, HB);
    // one room: floor, a name, furniture to the size of the people it is for
    const room = (x0, y0, w, h, type, apt, s, wing, ht, poly) => {
      const n = m.rooms.length, r = { x0, y0, w, h, type, apt, index: n, north: true, wing, s }; r.size = { A: 'small', B: 'large', C: 'huge' }[wing]; r.label = 'Apt ' + apt + ' ' + type; m.rooms.push(r);
      area(x0 + 1, y0 + 1, w - 2, h - 2, (x, y, i) => { if (poly && !poly(x, y)) return; m.own[i] = n; m.zone[i] = Z('wing_' + wing.toLowerCase() + '_hallway'); m.hgt[i] = ht; set(x, y, type === 'bathroom' ? 'tilefloor' : 'floor'); }); return n;
    };
    const door = (x, y, w, h) => area(x, y, w, h, (a, b) => set(a, b, 'door')), vent = (x, y, n) => { set(x, y, 'vent'); m.links.push({ x, y, w: 1, h: 1, to: { area: '__vents', floor: 1, grate: m.id + '|' + floor + '|' + n }, label: 'vent', kind: 'vent', room: n }); };
    const no = (i) => floor + String(i + 1).padStart(2, '0');
    // Wing A: 24 tiny apartments a floor, stepping down the left side
    for (let i = 0; i < 24; i++) {
      const y0 = TOP + 2 + i * 7, xo = cx - xi(y0 + 7) - HA - 14, hall = y => cx - xi(y) - HA, xr = hall(y0), xs = xo + 6, apt = 'A-' + no(i), ht = 2.2, poly = (x, y) => x < hall(y);
      rect(g, xo, y0, xr - xo + 1, 1, 'wall'); rect(g, xo, y0 + 7, hall(y0 + 7) - xo + 1, 1, 'wall'); rect(g, xo, y0, 1, 8, 'wall'); inside(xo, y0, 7, 8, 'wing_a_hallway', ht);
      const n = room(xs, y0, xr - xs + 1, 8, 'living room', apt, 0.4, 'A', ht, poly), b = room(xo, y0, 7, 5, 'bedroom', apt, 0.4, 'A', ht), c = room(xo, y0 + 4, 7, 4, 'bathroom', apt, 0.4, 'A', ht);
      rect(g, xs, y0, 1, 8, 'wall'); rect(g, xo, y0 + 4, 7, 1, 'wall'); door(xs, y0 + 2, 1, 1); door(xs, y0 + 6, 1, 1); const dy = y0 + 3; for (const y of [dy, dy + 1]) set(hall(y), y, 'door'); aOut.gaps.push([dy, dy + 2]);
      thing(xo + 2, y0 + 1, 1, 2, 'bed', 0.4); thing(xo + 4, y0 + 1, 1, 1, 'counter', 0.4); thing(xo + 1, y0 + 6, 2, 1, 'shallow'); thing(xo + 4, y0 + 5, 1, 1, 'counter', 0.4); thing(xs + 2, y0 + 1, 3, 1, 'counter', 0.4); thing(xs + 3, y0 + 4, 1, 1, 'table', 0.4); thing(xs + 2, y0 + 6, 2, 1, 'couch', 0.4);
      vent(xo, y0 + 2, b); vent(xs + 6, y0, n); lab((xs + xr) / 2, y0 + 2.6, apt, n);
    }
    // Wing B: 8 medium apartments a floor down the right side
    for (let i = 0; i < 8; i++) {
      const y0 = TOP + 2 + i * 21, xo = cx + xi(y0 + 21) + HB + 27, hall = y => cx + xi(y) + HB, xl = hall(y0), xs = xo - 14, apt = 'B-' + no(i), ht = LH, poly = (x, y) => x > hall(y);
      rect(g, xl, y0, xo - xl + 1, 1, 'wall'); rect(g, hall(y0 + 21), y0 + 21, xo - hall(y0 + 21) + 1, 1, 'wall'); rect(g, xo, y0, 1, 22, 'wall'); inside(xs, y0, 15, 22, 'wing_b_hallway', ht);
      const n = room(xl, y0, xs - xl + 1, 22, 'living room', apt, 2, 'B', ht, poly), b = room(xs, y0, 15, 13, 'bedroom', apt, 2, 'B', ht); room(xs, y0 + 12, 15, 10, 'bathroom', apt, 2, 'B', ht);
      rect(g, xs, y0, 1, 22, 'wall'); rect(g, xs, y0 + 12, 15, 1, 'wall'); door(xs, y0 + 8, 1, 3); door(xs, y0 + 15, 1, 3); const dy = y0 + 9; for (let y = dy; y < dy + 4; y++) set(hall(y), y, 'door'); bOut.gaps.push([dy, dy + 4]);
      thing(xs + 6, y0 + 1, 6, 8, 'bed', 2); thing(xs + 2, y0 + 1, 2, 2, 'counter', 1.6); thing(xs + 6, y0 + 17, 7, 4, 'water'); thing(xs + 6, y0 + 13, 5, 1, 'counter', 1.6); thing(xs - 12, y0 + 1, 11, 2, 'counter', 1.6); thing(xs - 9, y0 + 7, 5, 3, 'table', 1.6); thing(xs - 10, y0 + 17, 8, 2, 'couch', 2); thing(xs - 2, y0 + 19, 1, 1, 'plant');
      vent(xo, y0 + 6, b); vent(xs - 14, y0, n); lab((xl + xs) / 2, y0 + 5, apt, n);
    }
    // Wing C: a tall hall along the bottom and 2 huge apartments a floor. A Colossus is 39 tiles tall and about 14 across the arms
    rect(g, cx - 96, CB, 193, CD, 'carpet'); inside(cx - 96, CB, 193, CD, 'wing_c_hallway', HC); rect(g, cx - 96, CB, 193, 1, 'wall'); rect(g, cx - 96, CB + CD - 1, 193, 1, 'wall');
    for (let i = 0; i < 2; i++) {
      const x0 = cx - 142 + i * 142, y0 = CB + CD - 1, w = 143, apt = 'C-' + no(i), ht = HC, y1 = y0 + 55; rect(g, x0, y0, w, 122, 'floor'); inside(x0, y0, w, 122, 'wing_c_hallway', ht);
      const n = room(x0, y0, w, 56, 'living room', apt, 14, 'C', ht), b = room(x0 + 79, y1, 64, 67, 'bedroom', apt, 14, 'C', ht), k = room(x0, y1, 44, 67, 'kitchen', apt, 14, 'C', ht), c = room(x0 + 43, y1, 37, 67, 'bathroom', apt, 14, 'C', ht); for (const q of [n, b, k, c]) { const r = m.rooms[q]; walls(r.x0, r.y0, r.w, r.h); }
      door(x0 + (i ? 20 : 101), y0, 20, 1); door(x0 + 12, y1, 20, 1); door(x0 + 52, y1, 20, 1); door(x0 + 84, y1, 20, 1);
      thing(x0 + 114, y0 + 73, 26, 47, 'bed', 13); if (i) thing(x0 + 84, y0 + 94, 14, 26, 'bed', 7.5); else thing(x0 + 86, y0 + 106, 8, 14, 'bed', 4); thing(x0 + 82, y0 + 80, 6, 8, 'table', 7);
      thing(x0 + 2, y0 + 108, 40, 12, 'counter', 14); thing(x0 + 10, y0 + 76, 22, 16, 'table', 14); thing(x0 + 46, y0 + 90, 31, 30, 'deep'); thing(x0 + 46, y0 + 66, 6, 14, 'counter', 14);
      thing(x0 + (i ? 60 : 8), y0 + 34, 54, 15, 'couch', 14); thing(x0 + (i ? 74 : 22), y0 + 14, 26, 12, 'table', 9);
      vent(x0 + 6, y0, n); vent(x0 + 142, y0 + 114, b); vent(x0 + 3, y0 + 121, k); lab(x0 + 50, y0 + 9, apt, n); for (const q of [b, k, c]) lab(m.rooms[q].x0 + m.rooms[q].w / 2, y1 + 4, apt + ' ' + m.rooms[q].type, q);
    }
    // the three lobbies
    const lobby = (x0, y0, w, h, name, main) => {
      rect(g, x0, y0, w, h, 'tilefloor'); walls(x0, y0, w, h); inside(x0, y0, w, h, 'central_lobby', HC); lab(x0 + w / 2, y0 + 3, name + (floor > 1 ? ', floor ' + floor : '')); const sy = main ? y0 + 9 : y0 + 5;
      const st = (x, y, to, word) => { rect(g, x, y, 4, 4, 'stairs'); m.links.push({ x, y, w: 4, h: 4, to: { area: m.id, floor: to }, label: 'Stairs ' + word + ' to floor ' + to, kind: 'stairs' }); lab(x + 2, y - 0.8, word); };
      if (floor < 3) st(x0 + w - 8, sy, floor + 1, 'up'); if (floor > 1) st(x0 + w - 8, sy + 8, floor - 1, 'down');
      thing(x0 + 3, y0 + h - 7, 8, 2, 'couch'); thing(x0 + 5, y0 + h - 11, 3, 2, 'table'); for (const p of [[x0 + 2, y0 + 2], [x0 + w - 3, y0 + 2], [x0 + 2, y0 + h - 3], [x0 + w - 3, y0 + h - 3]]) thing(p[0], p[1], 1, 1, 'plant'); set(x0 + 9, y0, 'sign'); m.signs.push({ x: x0 + 9, y: y0 });
    };
    lobby(cx - 34, 4, 69, TOP - 3, f1 ? 'Main lobby' : 'Top landing', true); lobby(cx - 131, END, 36, 38, 'West lobby'); lobby(cx + 95, END, 47, 38, 'East lobby');
    if (f1) { thing(cx - 24, 14, 3, 1, 'counter', 0.4); thing(cx - 17, 14, 8, 2, 'counter', 1.1); thing(cx - 5, 13, 17, 4, 'counter', 7); lab(cx, 11.5, 'reception'); door(cx - 9, 4, 19, 1); rect(g, cx - 9, 1, 19, 3, 'walkway'); }
    if (f1) { rect(g, cx - 22, 24, 45, 13, 'carpet'); for (const [x, y, s] of [[cx - 19, 33, 0.4], [cx - 12, 32, 1], [cx + 3, 30, 2.4]]) { const w = Math.max(2, Math.round(5 * s)), d = Math.max(1, Math.round(1.2 * s)); thing(x, y, w, d, 'couch', s); thing(x + w * 0.3, y - Math.max(2, 2.2 * s), Math.max(1, w * 0.4), Math.max(1, s), 'table', s); } }
    // ways from the lobbies into the wings
    rect(g, cx - xi(TOP) - HA + 1, TOP, HA - 1, 1, 'carpet'); rect(g, cx + xi(TOP) + 1, TOP, HB - 1, 1, 'carpet'); rect(g, cx - xi(END) - HA + 1, END, HA - 1, 1, 'carpet'); rect(g, cx + xi(END) + 1, END, HB - 1, 1, 'carpet'); rect(g, cx - 96, CB + 1, 1, CD - 2, 'carpet'); rect(g, cx + 95, CB + 1, 2, CD - 2, 'carpet');
    lab(cx - xi(TOP) - HA / 2, TOP + 5, 'Wing A - tiny'); lab(cx + xi(TOP) + HB / 2, TOP + 5, 'Wing B - medium'); lab(cx - xi(190) - HA / 2, 190, 'Wing A - tiny'); lab(cx + xi(190) + HB / 2, 190, 'Wing B - medium'); lab(cx - 50, CB + 17, 'Wing C - huge'); lab(cx + 50, CB + 17, 'Wing C - huge');
    const spot = (a, x, y) => { m.spots[a] = [x + 0.5, y + 0.5]; }, MY = 112; spot('central_lobby', cx - 2, 26); spot('wing_a_hallway', cx - xi(MY) - 5, MY); spot('wing_b_hallway', cx + xi(MY) + 6, MY); spot('wing_c_hallway', cx, CB + 17); spot('courtyard_garden', cx, MY + 6);
    if (f1) {   // the courtyard: the cross, a round garden where it meets, a pool and a hot tub in each part
      const half = xi(MY), pave = (x0, y0, w, h) => rect(g, x0, y0, w, h, 'walkway'), zone = (x0, y0, x1, y1, a) => area(x0, y0, x1 - x0, y1 - y0, (x, y, i) => { if (g[y][x] !== 'wall' && m.hgt[i] === 0) m.zone[i] = Z(a); });
      zone(cx - 60, TOP + 1, cx - 4, MY - 3, 'tiny_pool'); zone(cx + 5, TOP + 1, cx + 60, MY - 3, 'medium_pool'); zone(cx - 110, MY + 4, cx - 4, CB, 'mixed_pool'); zone(cx + 5, MY + 4, cx + 110, CB, 'huge_pool');
      pave(cx - 4, TOP + 1, 9, CB - TOP - 1); pave(cx - half + 1, MY - 3, half * 2 - 1, 7); door(cx - 9, TOP, 19, 1); door(cx - 9, CB, 19, 1); for (let y = MY - 3; y <= MY + 3; y++) { set(cx - xi(y), y, 'door'); set(cx + xi(y), y, 'door'); } aIn.gaps.push([MY - 3, MY + 4]); bIn.gaps.push([MY - 3, MY + 4]);
      for (let y = TOP + 6; y < CB - 4; y += 4) if (Math.abs(y - MY) > 14) for (const x of [cx - 5, cx + 5]) set(x, y, 'plant'); for (let d = 16; d < half - 3; d += 4) for (const s of [-1, 1]) for (const y of [MY - 4, MY + 4]) set(cx + s * d, y, 'plant');
      area(cx - 13, MY - 13, 27, 27, (x, y, i) => { const d = Math.hypot(x - cx, y - MY); if (d < 12.6) { m.zone[i] = Z('courtyard_garden'); set(x, y, d > 9.5 ? 'walkway' : d > 4.6 && Math.abs(x - cx) > 4 && Math.abs(y - MY) > 3 ? 'flower' : 'walkway'); } }); thing(cx, MY, 1, 1, 'monument'); for (const [a, b] of [[-3, -8], [3, -8], [-3, 8], [3, 8]]) set(cx + a * 3, MY + b, 'bench');
      const pool = (a, x, y, w, h, kind, name, s) => {   // kind: one depth, or 'graded' from the edge to the middle
        const e = a.indexOf('tub') > 0 ? 2 : 4; area(x - e, y - e, w + 2 * e, h + 2 * e, (X, Y, i) => { if (m.hgt[i] || g[Y][X] === 'walkway' || g[Y][X] === 'wall' || g[Y][X] === 'door') return; m.zone[i] = Z(a); set(X, Y, 'tilefloor'); });
        area(x, y, w, h, (X, Y) => { const d = Math.min(X - x, Y - y, x + w - 1 - X, y + h - 1 - Y); set(X, Y, kind === 'graded' ? (d < Math.min(w, h) * 0.14 ? 'shallow' : d < Math.min(w, h) * 0.32 ? 'water' : 'deep') : kind); }); lab(x + w / 2, y - 1.5, name); spot(a, Math.round(x + w / 2), y + h + 1);
        if (e === 4) for (let X = x + 1; X < x + w - 1; X += Math.max(3, Math.round(4 * s))) { if (g[y - 3][X] === 'tilefloor') { set(X, y - 3, 'lounger'); m.fs[(y - 3) * W + X] = Math.min(s, 3); } } };
      pool('tiny_pool', cx - 31, 84, 21, 20, 'shallow', 'tiny pool', 0.6); pool('medium_pool', cx + 11, 84, 21, 20, 'water', 'medium pool', 1.2); pool('tiny_hot_tub', cx - 16, 66, 6, 6, 'shallow', 'tiny hot tub', 0.5); pool('medium_hot_tub', cx + 11, 66, 6, 6, 'water', 'medium hot tub', 1);
      pool('mixed_pool', cx - 57, 132, 46, 66, 'graded', 'mixed pool', 1.2); pool('huge_pool', cx + 12, 132, 46, 66, 'deep', 'huge pool', 3); pool('mixed_hot_tub', cx - 80, 188, 15, 15, 'graded', 'mixed hot tub', 1); pool('huge_hot_tub', cx + 65, 186, 18, 18, 'deep', 'huge hot tub', 3);
    }
    // a wall is as tall as the tallest room it touches
    const hg = m.hgt.slice(); area(1, 1, W - 2, H - 2, (x, y, i) => { if (g[y][x] === 'wall' || g[y][x] === 'sign' || g[y][x] === 'door' || g[y][x] === 'vent') { let t = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const j = i + b * W + a, q = g[y + b][x + a]; if (q !== 'wall' && q !== 'door' && q !== 'sign' && q !== 'vent') t = Math.max(t, m.hgt[j]); } hg[i] = t || m.hgt[i] || 3.5; } }); m.hgt = hg;
    if (f1) { for (let x = 0; x < W; x++) { if (g[0][x] !== 'walkway') g[0][x] = 'tree'; g[H - 1][x] = 'tree'; } for (let y = 0; y < H; y++) { g[y][0] = 'tree'; g[y][W - 1] = 'tree'; } }
    m.labels.push({ x: cx, y: 1.6, text: 'front walk' }); return m;
  }
  const planTile = (m, x, y) => { const t = TSZ(m), X = Math.floor(x / t), Y = Math.floor(y / t); return X < 0 || Y < 0 || X >= m.w || Y >= m.h ? -1 : Y * m.w + X; };
  function planZoneAt(m, x, y) { const i = planTile(m, x, y); if (m.crown) { const c = m.crown, r = Math.hypot(x - c.x, y - c.y) / c.r; return r < 0.1 ? 'skyneedle_base' : r < 0.34 ? 'civic_core' : Math.abs(r - 0.56) < 0.03 ? 'transit_ring' : r < 0.93 ? 'residential_quarters' : 'outer_ring'; } return i < 0 ? planHome() : planAreas()[m.zone[i]]; }
  function planPoint(m, a, band) { if (m.crown && band && layerOf(band) !== 'micro') { const d = m.crown.r + Math.max(8, 24 * sOf(band)); return { x: m.crown.x + d * 0.8, y: m.crown.y + d * 0.75 }; }   // too big for the city: beside it
    const rm = planRoom(m, a); if (rm) return { x: (rm.x0 + rm.w * (rm.wing === 'C' && rm.type === 'bedroom' ? 0.38 : 0.5)) * TSZ(m), y: (rm.y0 + rm.h * (rm.wing === 'C' && rm.type === 'bedroom' ? 0.35 : 0.5)) * TSZ(m) };
    const p = m.spots[planZone(a)] || m.spots[planHome()]; return { x: p[0] * TSZ(m), y: p[1] * TSZ(m) }; }
  // the beds of a map: { x, y: the middle, len, wide, top: how high the mattress is, own: whose room, zone }
  function bedsOf(m) {
    if (m.beds) return m.beds; const out = m.beds = [], g = m.grid, ts = TSZ(m); if (!g) return out;
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { if (g[y][x] !== 'bed' || g[y][x - 1] === 'bed' || (g[y - 1] && g[y - 1][x] === 'bed')) continue; let w = 1, h = 1; while (g[y][x + w] === 'bed') w++; while (g[y + h] && g[y + h][x] === 'bed') h++; const f = (m.fs && m.fs[y * m.w + x]) || 1; out.push({ x: (x + w / 2) * ts, y: (y + h / 2) * ts, len: h * ts, wide: w * ts, top: 0.72 * f * ts, own: m.own ? m.own[(y + (h >> 1)) * m.w + x] : -1 }); }
    return out;
  }
  function planSpot(m, a, R) {   // somewhere to stand in that part, never in an apartment
    if (m.crown) { const g = R() * 6.283, d = (3 + R() * 6) * TSZ(m); return { x: m.crown.x + Math.cos(g) * d, y: m.crown.y + Math.sin(g) * d * 0.8 }; }   // too big for its streets: around it
    const rm = planRoom(m, a); if (rm) return { x: (rm.x0 + rm.w * (0.2 + R() * 0.6)) * TSZ(m), y: (rm.y0 + rm.h * (0.2 + R() * 0.6)) * TSZ(m) };
    const z = planAreas().indexOf(planZone(a)), P = m.free || (m.free = {}); if (!P[z]) { P[z] = []; for (let i = 0; i < m.zone.length; i++) { const x = i % m.w, y = (i - x) / m.w, t = m.grid[y][x]; if (m.zone[i] === z && m.own[i] < 0 && !TH[t].solid && t !== 'door' && t !== 'stairs' && t !== 'vent') { const s = m.spots[planAreas()[z]]; if (Math.hypot(x - s[0], y - s[1]) < 26) P[z].push(i); } } }
    const L = P[z], i = L.length ? L[Math.floor(R() * L.length)] : -1; return i < 0 ? planPoint(m, a) : { x: (i % m.w + 0.5) * TSZ(m), y: (Math.floor(i / m.w) + 0.5) * TSZ(m) };
  }
  function planLink(m, x, y) {   // you walked into another part than the story has you in: X tells it
    if (!m.plan || m.floor !== 1 || !S.area) return null; const z = planZoneAt(m, x, y); return z === planZone(S.area) ? null : { kind: 'zone', to: { area: z, floor: 1 }, label: 'I head to the ' + planName(z) };
  }

  // ---------- the pet market: one big shop floor, an aisle section for every size of customer ----------
  function buildMarket() {
    const W = 252, H = 296, g = newGrid(W, H, 'tilefloor'), m = { id: 'tiny_shelves', floor: 1, floors: 1, name: 'the whole shop', theme: 'building', plan: 1, w: W, h: H, grid: g, labels: [], links: [], rooms: [], signs: [], props: [], extras: [], games: [], pal: { fix: TH.tilefloor.base }, own: new Int16Array(W * H).fill(-1), zone: new Uint8Array(W * H), hgt: new Float32Array(W * H), fs: {}, spots: {} };
    const lab = (x, y, text) => m.labels.push({ x, y, text }), secs = [], T = TILE;
    // a double-sided shelf: x0..x0+len tiles, its front on line y; sized to the people who can reach it
    const shelf = (x0, y, len, dep, band, o) => { const s = sOf(band), u = 40 * s; m.props.push(Object.assign({ k: 'terra', x: (x0 + len / 2) * T, y: y * T, s, len: len * T / u, dep: dep * T / u, hh: 1.02, kind: 'mix', seed: hash(x0 + '|' + y) % 9999 }, o || {})); for (let Y = Math.floor(y - dep); Y < y; Y++) for (let X = Math.floor(x0); X < x0 + len; X++) if (g[Y] && g[Y][X]) g[Y][X] = 'fix'; };
    const sec = (a, band, x0, y0, len, dep, pitch) => { const i = SHELF_AREAS.indexOf(a); for (let k = 0; k < 3; k++) shelf(x0, y0 + dep + k * pitch, len, dep, band); secs.push({ i, x0, y0, x1: x0 + len, y1: y0 + pitch * 3 }); lab(x0 + len / 2, y0 + pitch * 3 - (pitch - dep) * 0.45, band + ' shelves'); m.spots[a] = [x0 + len / 2 + 0.5, y0 + dep + pitch + (pitch - dep) * 0.5]; };
    sec('extreme_leviathan_shelves', 'Extreme Leviathan', 8, 5, 92, 9, 58); sec('colossus_shelves', 'Colossus', 118, 5, 124, 14, 58);
    sec('giant_shelves', 'Giant', 180, 188, 62, 5, 25); sec('very_large_shelves', 'Very Large', 124, 207, 46, 3, 18); sec('large_shelves', 'Large', 80, 222, 34, 2, 13); sec('medium_shelves', 'Medium', 46, 234, 26, 2, 9); sec('small_shelves', 'Small', 24, 243, 14, 1, 6); sec('tiny_shelves', 'Tiny', 7, 249, 9, 1, 4);
    // tables stacked with cups, and a care desk, in the open space behind the smaller sections
    for (let j = 0; j < 3; j++) for (let i = 0; i < 6; i++) if (!(j === 2 && i > 3)) shelf(10 + i * 17, 192 + j * 11, 10, 3, 'Medium', { kind: 'cups', hh: 0.8 }); lab(56, 187.5, 'cup displays');
    const till = (x, s) => { m.props.push({ k: 'checkout', x: x * T, y: 279 * T, s }); const w = Math.max(1, Math.round(3.5 * s)); for (let X = Math.floor(x - w / 2); X < x + w / 2; X++) for (let Y = Math.floor(279 - Math.max(1, 1.2 * s)); Y < 279; Y++) if (g[Y] && g[Y][X]) g[Y][X] = 'fix'; }; till(20, 0.33); till(40, 1); till(60, 1); till(90, 2.6); till(200, 8); lab(50, 274.5, 'checkout');
    const each = fn => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) fn(x, y, y * W + x); };
    each((x, y, i) => { let b = 0, bd = 1e9; for (const q of secs) { const d = Math.hypot(Math.max(q.x0 - x, x - q.x1, 0), Math.max(q.y0 - y, y - q.y1, 0)); if (d < bd) { bd = d; b = q.i; } } m.zone[i] = b; if (y > 288) { g[y][x] = 'walkway'; return; } m.hgt[i] = 56; if (!x || !y || x === W - 1 || y === 288) g[y][x] = 'wall'; });
    rect(g, 109, 288, 20, 1, 'door'); rect(g, 26, 288, 6, 1, 'door'); lab(119, 291.5, 'Micro-Scale Pet Market'); for (const x of [105, 132, 150, 170]) g[285][x] = 'plant';
    return m;
  }

  // ---------- Microcrown City: a round city 8 mm across, on a paved square, with a tower taller than the city is wide ----------
  function buildCrown() {
    const W = 64, H = 48, g = newGrid(W, H, 'grass'), R = rng(hash('microcrown')), cx = W / 2, cy = H / 2, m = { id: 'outer_ring', floor: 1, floors: 1, name: 'Microcrown City', theme: 'grass', plan: 1, w: W, h: H, grid: g, labels: [], links: [], rooms: [], signs: [], own: new Int16Array(W * H).fill(-1), zone: new Uint8Array(W * H), fs: {}, spots: {} };
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const d = Math.hypot((x + 0.5 - cx) / 1.25, y + 0.5 - cy); if (d < 13) g[y][x] = 'plaza'; else if (d < 14.2) g[y][x] = 'walkway'; else if (d > 17 && R() < 0.05) g[y][x] = 'tree'; else if (R() < 0.04) g[y][x] = 'flower'; }
    for (const s of [-1, 1]) for (let y = 1; y < H - 1; y++) for (let x = 0; x < 3; x++) if (Math.abs(y + 0.5 - cy) > 12) g[y][Math.floor(cx) - 1 + x] = 'walkway'; for (const [x, y] of [[-10, -7], [10, -7], [-10, 7], [10, 7]]) g[cy + y][cx + x] = 'bench';
    for (let x = 0; x < W; x++) { g[0][x] = 'tree'; g[H - 1][x] = 'tree'; } for (let y = 0; y < H; y++) { g[y][0] = 'tree'; g[y][W - 1] = 'tree'; }
    const c = m.crown = { x: cx * TILE, y: cy * TILE, r: 12.4, band: 'Dust', pop: Math.round((24.8 / (320 * sOf('Dust'))) ** 2) }, at = (r, a) => [cx + Math.cos(a) * r * c.r / TILE, cy + Math.sin(a) * r * c.r / TILE];   // spots stand on the avenues, which run in eight directions
    m.spots = { outer_ring: at(0.985, Math.PI / 2), residential_quarters: at(0.75, Math.PI / 2), transit_ring: at(0.56, Math.PI / 2), civic_core: at(0.22, Math.PI / 2), skyneedle_base: at(0.062, Math.PI / 2) };
    if (typeof cityLore === 'function' && !S.cities.microcrown) { const k = { id: 'microcrown', loc: S.loc, area: m.id, floor: 1, name: 'Microcrown City', pop: c.pop, band: 'Dust', seed: hash('microcrown'), craters: [], damage: 0, x: c.x, y: c.y, capital: true }; k.lore = cityLore(k); S.cities.microcrown = k; }   // the 2D map's own city, with its streets
    return m;
  }
  function isPetShop(n) { return /\bpet\b|micro-scale emporium/i.test(n || ''); }

  // ---------- actors on the map ----------
  function openNear(x, y, band) {   // the nearest tile this body can stand on, not on a link
    const m = S.map, ts = TSZ(m); let tx = Math.floor(x / ts), ty = Math.floor(y / ts);
    const far = sOf(band || 'Medium') / (ts / TILE) >= 3 ? 70 : 20; for (let r = 0; r < far; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (r > 1 && Math.abs(dx) !== r && Math.abs(dy) !== r) continue; const X = tx + dx, Y = ty + dy; if (X < 1 || Y < 1 || X >= m.w - 1 || Y >= m.h - 1) continue;
      const wx = (X + 0.5) * ts, wy = (Y + 0.5) * ts;
      if (!blockedFor(band || 'Medium', wx, wy) && !TH[tileAtM(m, wx, wy) || 'wall'].solid && !linkAt(m, wx, wy)) return { x: wx, y: wy };
    }
    return { x: x, y: y };
  }
  function anchor() { const m = S.map; if (m.plan) return planPoint(m, S.area); if (!m.anchor) m.anchor = openNear(m.w * TSZ(m) / 2, m.h * TSZ(m) / 2); return m.anchor; }
  const isMicro = band => layerOf(band) === 'micro';
  function areaOfNpc(c) { if (isContinentLoc()) return 'continent'; const a = findArea(c.area, S.loc) || c.area; return DATA.areas[a] ? a : S.area; }
  function presentHere(n) { const c = S.cast[n]; if (!c || c.isMe || !S.cur) return false; if (S.guest[n]) return S.guest[n] === S.cur.area + '|' + S.cur.floor; if (S.cur.floor !== 1) return false; if (S.map && S.map.plan) return true; const a = String(S.cur.area); if (a.indexOf('__here') === 0) return !S.area; return a.indexOf('__') !== 0 && areaOfNpc(c) === S.cur.area; }   // a place with no areas of its own holds everyone there
  function placeIn(n) {
    const c = S.cast[n], m = S.map, R = rng(hash(n + '|' + m.id));
    if (isMicro(c.band)) {
      const a = m.plan ? planPoint(m, areaOfNpc(c)) : anchor(), me = S.cast[S.me], sd = sOf('Dust');
      if (sOf(c.band) > 4 * sd) {   // a giant among micros: stands just north, so in the Micro view its feet show at the top
        const gx = a.x + (R() - 0.5) * 500 * sd, gy = a.y - (160 + R() * 40) * sd;
        return { x: gx, y: gy, ax: gx, ay: gy, north: true, dir: 0, t: 0, vx: 0, vy: 0, area: m.id, moved: false };
      }
      const d = 20 * Math.max(sOf(c.band), me && isMicro(me.band) ? sOf(me.band) : 0) * (0.4 + R()), ang = R() * Math.PI * 2;
      return { x: a.x + Math.cos(ang) * d, y: a.y + Math.sin(ang) * d, ax: a.x, ay: a.y, dir: 0, t: 0, vx: 0, vy: 0, area: m.id, moved: false };
    }
    const hr = homeRoom(m), q = m.plan ? planSpot(m, fitZone(c.area && planRoom(m, c.area) ? c.area : areaOfNpc(c), c.band), R) : hr ? { x: (hr.x0 + hr.w * (0.2 + R() * 0.6)) * TSZ(m), y: (hr.y0 + hr.h * (0.2 + R() * 0.6)) * TSZ(m) } : { x: (2 + R() * (m.w - 4)) * TSZ(m), y: (2 + R() * (m.h - 4)) * TSZ(m) }, p = openNear(q.x, q.y, c.band);
    return { x: p.x, y: p.y, dir: 0, t: 0, vx: 0, vy: 0, area: m.id, moved: false };
  }
  function syncActors() {
    if (!S.map) return;
    if (S.map.plan) for (const n in S.npcPos) { const p = S.npcPos[n], z = S.cast[n] && planZone(areaOfNpc(S.cast[n])); if (p.zone && z && p.zone !== z) delete S.npcPos[n]; else if (z) p.zone = z; }   // the story moved them to another part
    for (const n in S.cast) if (presentHere(n) && !S.npcPos[n]) S.npcPos[n] = placeIn(n);
    for (const n in S.npcPos) if (!presentHere(n)) delete S.npcPos[n];
  }
  function getMap(cur) {
    if (isPlanArea(cur.area)) cur.area = planHome();   // such a place is one map, whichever part of it is meant
    let pb = parseBody(cur.area); if (pb && !BODY[pb.region]) { cur.area = bodyId(pb.host, 'belly'); pb = parseBody(cur.area); }   // saved on a part that is not in this version
    if (pb && pb.region === 'body' && !figOf(pb.host)) { cur.area = bodyId(pb.host, 'feet'); if (cur === S.cur) S.lostPic = true; }   // the picture is gone or switched off: the drawn feet instead
    const key = cur.area + '|' + cur.floor, bg = S.maps[key]; if (bg && bg.big && S.cast[bg.host] && bg.sig !== terrainSig(S.cast[bg.host], bg.region === 'body' && bg.host)) delete S.maps[key];   // you or they changed size or clothes
    if (S.maps[key] && S.maps[key].s0 && roomFor(cur.area, S.maps[key].base, S.maps[key].high) > S.maps[key].s0 * 1.001) delete S.maps[key];   // someone bigger came in
    if (!S.maps[key]) { const mm = S.maps[key] = buildArea(cur.area, cur.floor), old = S.map; if (mm.s0) { rescaleSpots(mm, TILE * mm.base); if (old && old !== mm && old.id === mm.id && (old.floor || 1) === (mm.floor || 1) && S.cur && S.cur.area === mm.id && S.mapLoc === S.loc) rescale(mm, TSZ(old)); } if (S.revealed[key]) S.maps[key].revealed = true; }
    return S.maps[key];
  }
  function startArea() { if (isContinentLoc()) return 'continent'; const L = DATA.locations[S.loc]; return S.area || (L && (L.entry || (L.areas || [])[0])) || '__here'; }
  function ensureMap() {
    let carried = null;
    if (S.mapLoc !== S.loc) {   // a new location (travel, quick travel, a jump in the story)
      if (S.mapLoc && !(DATA.locations[S.mapLoc] && DATA.locations[S.mapLoc].region === 'Micro Source Continents') && isContinentLoc()) S.riftFrom = (DATA.locations[S.mapLoc] || {}).name || S.mapLoc;   // where you came from, for Rift Return
      if (S.mapLoc && DATA.locations[S.mapLoc] && DATA.locations[S.mapLoc].region === 'Micro Source Continents') S.portals = S.portals.filter(p => !(p.loc === S.mapLoc && p.kind === 'return'));
      if (S.mapLoc && DATA.locations[S.mapLoc] && DATA.locations[S.mapLoc].region === 'Micro Source Continents') continentRecover(S.mapLoc);   // the continent you left recovers
      const bp = S.cur && parseBody(S.cur.area); if (bp && S.cast[bp.host]) carried = bp;
      for (const k in S.maps) { S.maps[k].ground = null; S.maps[k].tall = null; }
      S.maps = {}; S.fit = {}; S.map = null; S.cur = null; S.mapLoc = S.loc; S.npcPos = {}; S.outer = null; S.bodyReturn = null; S.atLink = null; S.squat = null;
      if (S.mapLoc && S.saved && S.saved.loc !== S.loc) S.saved = null;

    }
    if (!S.cur) {
      let sv = S.saved; if (sv && sv.pose && typeof sv.pose === 'object') { for (const n in sv.pose) if (!S.pose[n] || S.pose[n].pose === 'free') S.pose[n] = sv.pose[n]; if (sv.myPose && S.myPose === 'stand') S.myPose = sv.myPose; } if (sv && sv.v !== 38 && String(sv.area).indexOf('__') !== 0) sv = null; else if (sv && sv.loc === S.loc && hasPlan() && !sv.plan && String(sv.area).indexOf('__') !== 0) sv = null;   // a place kept on the old map of the complex means nothing on this one
      if (sv && sv.loc === S.loc && sv.area && typeof sv.px === 'number' && (!sv.saveArea || sv.saveArea === S.area)) {
        for (const k of sv.revealed || []) S.revealed[k] = true;
        S.cur = { area: sv.area, floor: sv.floor || 1 }; S.map = getMap(S.cur); S.px = sv.px; S.py = sv.py; S.saveArea = sv.saveArea || S.area;
        S.npcPos = sv.npcPos || {}; if (sv.tile && S.map.s0) rescale(S.map, sv.tile); S.bodyReturn = sv.bodyReturn || null;
        if (S.lostPic || tileAt(S.px, S.py) === null) arrive(null);
        if (parseBody(sv.area) && !S.cast[parseBody(sv.area).host]) { S.cur = { area: (sv.bodyReturn && sv.bodyReturn.area) || startArea(), floor: 1 }; S.map = getMap(S.cur); S.npcPos = {}; arrive(null); }
        { const q = parseBody(S.cur.area); if (q && !regionOpen(q.host, q.region)) { S.cur = { area: startArea(), floor: 1 }; S.map = getMap(S.cur); S.npcPos = {}; S.bodyReturn = null; arrive(null); } else if (S.map.big && blockedFor(S.myBand, S.px, S.py)) arrive(null); }
      } else { S.cur = { area: startArea(), floor: 1 }; S.map = getMap(S.cur); arrive(null); S.saveArea = S.area; }
      S.saved = null;
      if (carried) {   // they brought you along: still on them, in the new place
        const area = areaOfNpc(S.cast[carried.host]) || S.area, om = getMap({ area, floor: 1 });
        S.outer = { map: om, npcPos: placeAll(om, area) }; S.bodyReturn = { area, floor: 1 };
        S.cur = { area: bodyId(carried.host, carried.region), floor: 1 }; S.map = getMap(S.cur); S.npcPos = {}; arrive(null);
      }
    } else if (S.area && S.area !== S.saveArea) {   // the story moved you (on someone's body, you go where they go)
      S.saveArea = S.area;
      if (parseBody(S.cur.area)) { S.bodyReturn = { area: S.area, floor: 1 }; S.outer = null; }
      else if (isContinentLoc()) { /* one map for the whole continent */ }
      else if (S.map && S.map.plan) { if (S.cur.floor !== 1 || planZoneAt(S.map, S.px, S.py) !== planZone(S.area)) { S.cur = { area: S.area, floor: 1 }; const was = S.map; S.map = getMap(S.cur); if (was !== S.map) S.npcPos = {}; arrive(null); } }   // already there: you stay where you walked
      else if (!(S.cur.area === S.area && S.cur.floor === 1)) { const from = S.map; leaveMap(); S.cur = { area: S.area, floor: 1 }; S.map = getMap(S.cur); S.npcPos = {}; arrive(from); }
    }
    { const q = parseBody(S.cur.area); if (q && S.cast[q.host] && !regionOpen(q.host, q.region)) { S.cur = { area: startArea(), floor: 1 }; S.map = getMap(S.cur); S.npcPos = {}; S.outer = null; S.bodyReturn = null; arrive(null); } }   // your sizes are too close now to stand on them
    S.map = getMap(S.cur); if (S.lostPic) { S.npcPos = {}; arrive(null); }
    syncActors();
    ensurePortals();
  }
  function homeRoom(m) {   // the one room a name means, when it means one
    if (m.plan || m.built === undefined || !m.rooms) return null; const n = String(m.name).toLowerCase(), t = (/\b(bath ?room|kitchen|living room|office)\b/.exec(n) || [])[1], k = t ? t.replace('bath room', 'bathroom') : /\b(bed ?room|bed ?chamber|motel|hotel|inn|room \w*\d|suite|penthouse|dorm|flat|apartment|quarters)/.test(n) ? 'bedroom' : null; return k ? m.rooms.filter(q => q.type === k).sort((a, b) => b.w * b.h - a.w * a.h)[0] || null : null;
  }
  // Put the player where they come in: at the link back to where they were, else in the middle.
  function arrive(from, taken) {
    S.lostPic = false;
    const m = S.map, band = S.myBand, ts = TSZ(m);
    let l = null;
    if (taken && taken.to.grate) l = m.links.find(k => k.key === taken.to.grate);               // into the vents: at the grate you came through
    if (!l && taken && taken.to.room !== undefined) l = m.links.find(k => k.kind === 'vent' && k.room === taken.to.room);   // out of the vents: that room's vent
    if (!l && m.plan && taken && taken.kind === 'stairs') l = m.links.filter(k => k.kind === 'stairs' && k.to.floor === from.floor).sort((a, b) => Math.hypot(a.x * ts - S.px, a.y * ts - S.py) - Math.hypot(b.x * ts - S.px, b.y * ts - S.py))[0];   // the same stairwell
    if (!l && from && !m.plan) l = m.links.find(k => k.to.area === from.id && k.to.floor === from.floor);
    if (!l && from && from.id === '__vents') l = m.links.find(k => k.kind === 'vent');
    if (l && l.x < 0) l = null; const hr = !taken && !isMicro(band) ? homeRoom(m) : null; if (hr) { const p = openNear((hr.x0 + hr.w * 0.6) * ts, (hr.y0 + hr.h * 0.6) * ts, band); S.px = p.x; S.py = p.y; }
    else if (l) { const p = openNear((l.x + l.w / 2) * ts, (l.y + l.h / 2) * ts, band); S.px = p.x; S.py = p.y; }
    else if (isMicro(band) && !m.host) { const a = anchor(); S.px = a.x; S.py = a.y; }
    else if (m.plan) { const q = planPoint(m, fitZone(S.area, band), band), p = openNear(q.x, q.y, band); S.px = p.x; S.py = p.y; }
    else if (m.solid3) { S.px = m.shape.start[0] * m.unit; S.py = m.shape.start[1] * m.unit; S.mark = null; }
    else if (m.big) { const p = openNear(m.shape.start[0] * m.unit, m.shape.start[1] * m.unit, band); S.px = p.x; S.py = p.y; S.mark = null; }
    else { const p = openNear(m.w * ts / 2, m.h * ts / 2, band); S.px = p.x; S.py = p.y; }
    S.onLink = !!linkAt(m, S.px, S.py); S.atLink = linkAt(m, S.px, S.py);
  }
  // Maps not on screen keep their layout but give back their pictures.
  function leaveMap() { if (S.map) { S.map.ground = null; S.map.tall = null; } }
  // Back to where the save says the scene is. Riding someone: they carry you there, and you stay on them.
  function placeAll(m, areaId) {
    const keep = S.map; S.map = m; const pos = {};
    for (const n in S.cast) { const c = S.cast[n]; if (!c.isMe && areaOfNpc(c) === areaId) pos[n] = placeIn(n); }
    S.map = keep; return pos;
  }
  function goToScene() {
    if (!S.loaded) { setHint('Play a turn first.'); return; }
    if (S.mapLoc !== S.loc) { S.maps = {}; S.mapLoc = S.loc; S.outer = null; }
    const bp = S.cur && parseBody(S.cur.area);
    if (bp && S.cast[bp.host]) {
      const hc = S.cast[bp.host], area = areaOfNpc(hc) || S.area;
      const om = getMap({ area, floor: 1 }), pos = placeAll(om, area);
      S.outer = { map: om, npcPos: pos }; S.bodyReturn = { area, floor: 1 }; S.saveArea = S.area;
      setHint(bp.host + ' is in ' + areaInfo(area).name + '; you are still on them.'); S.menuSig = ''; drawMenu(); return;
    }
    const area = isContinentLoc() ? 'continent' : S.area || startArea();
    leaveMap(); S.outer = null; S.bodyReturn = null; S.squat = null;
    S.cur = { area, floor: 1 }; S.map = getMap(S.cur); S.npcPos = {}; syncActors(); arrive(null);
    // stand near whoever the scene is with
    const near = Object.keys(S.npcPos)[0]; if (near) { const p = S.npcPos[near], q = openNear(p.x + 14 * sOf(S.cast[near].band), p.y, S.myBand); S.px = q.x; S.py = q.y; }
    S.saveArea = S.area; S.atLink = null;
    drawBar(); S.menuSig = ''; drawMenu(); setHint('Back at the scene: ' + areaInfo(area).name + '.');
  }
  // Quick travel: pick a place, and the trip goes in the action box; the map follows when the story moves you.
  function travelSelect() {
    const sel = document.createElement('select');
    sel.style.cssText = 'font:12px sans-serif;padding:3px 4px;border-radius:5px;border:1px solid #666;background:#2a2a2a;color:#eee;max-width:170px;';
    const o0 = document.createElement('option'); o0.textContent = 'Travel to...'; o0.value = ''; sel.appendChild(o0);
    const byRegion = {};
    for (const id in DATA.locations) { const L = DATA.locations[id]; (byRegion[L.region || 'Elsewhere'] = byRegion[L.region || 'Elsewhere'] || []).push(L.name || id); }
    const here = (DATA.locations[S.loc] || {}).region;
    for (const rg of Object.keys(byRegion).sort((a, b) => (b === here) - (a === here) || a.localeCompare(b))) {
      const og = document.createElement('optgroup'); og.label = rg;
      for (const nm of byRegion[rg].sort()) { if (nm === (DATA.locations[S.loc] || {}).name) continue; const o = document.createElement('option'); o.value = nm; o.textContent = nm; og.appendChild(o); }
      sel.appendChild(og);
    }
    sel.addEventListener('change', () => { const v = sel.value; sel.value = ''; if (v) { fill('I travel to ' + (/^the /i.test(v) ? v : 'the ' + v) + '.'); } if (S.canvas) S.canvas.focus(); });
    sel.addEventListener('keydown', e => e.stopPropagation());
    return sel;
  }
  const theName = n => /^the /i.test(n) ? n : 'the ' + n;
  // From the menu: on to a part that touches this one.
  function goPart(l) { S.keys = {}; S.atLink = null; takeLink(l); if (S.canvas) S.canvas.focus(); }
  function useLink() { const l = S.atLink || (S.map && (linkAt(S.map, S.px, S.py) || planLink(S.map, S.px, S.py))); if (l) { S.keys = {}; S.atLink = null; takeLink(l); } else setHint('Stand on an exit, a vent, the stairs or a way on to use it, then press X.'); }
  async function takeLink(l, quiet) {
    if (l.kind === 'zone') { const n = planName(l.to.area); await fill('I head to ' + theName(n) + '.'); return; }
    if (l.kind === 'vent' && !smallEnough(S.myBand)) { setHint('Only micro and small bodies fit through a vent.'); return; }
    const from = S.map, fromBody = parseBody(from.id);
    if (l.to.area === '__cityexit') {   // out of the gate, back where the city stands
      const r = S.cityReturn || { area: startArea(), floor: 1 }, cid = S.map.city, c = S.cities[cid];
      leaveMap(); S.cur = { area: r.area, floor: r.floor || 1 };
      if (S.outer && S.outer.map.id === r.area) { S.map = S.outer.map; S.npcPos = S.outer.npcPos; } else { S.map = getMap(S.cur); S.npcPos = {}; }
      S.outer = null; syncActors();
      if (c) { const X = c.x + cityDiameter(c) / 2 + 20 * sOf(S.myBand), p = blockedFor(S.myBand, X, c.y) ? openNear(X, c.y, S.myBand) : { x: X, y: c.y }; S.px = p.x; S.py = p.y; } else if (typeof r.px === 'number') { S.px = r.px; S.py = r.py; }
      S.atLink = null; S.cityReturn = null; S.menuSig = ''; drawBar(); drawMenu();
      await fill(c ? 'I leave ' + cityNoun(c) + '.' : 'I leave the city.');
      return;
    }
    if (l.to.area === '__shipexit') { await leaveShip(); return; }
    if (l.to.area === '__return') {   // off the body, back to the ground where they stand
      const r = S.bodyReturn || { area: startArea(), floor: 1 };
      leaveMap(); S.cur = { area: r.area, floor: r.floor || 1 }; S.squat = null;
      if (S.outer && S.outer.map.id === r.area && S.outer.map.floor === (r.floor || 1)) { S.map = S.outer.map; S.npcPos = S.outer.npcPos; }
      else { S.map = getMap(S.cur); S.npcPos = {}; }
      S.outer = null; drawBar(); syncActors();
      const hp = fromBody && S.npcPos[fromBody.host];
      if (hp) { const p = openNear(hp.x + 12 * sOf(S.cast[fromBody.host].band), hp.y, S.myBand); S.px = p.x; S.py = p.y; }
      else if (typeof r.px === 'number') { S.px = r.px; S.py = r.py; } else arrive(null);
      S.onLink = !!linkAt(S.map, S.px, S.py); S.bodyReturn = null; S.menuSig = ''; drawMenu();
      await fill(fromBody ? 'I climb down off ' + fromBody.host + '.' : 'I climb down.');
      return;
    }
    leaveMap();
    S.cur = { area: l.to.area, floor: l.to.floor }; S.map = getMap(S.cur); S.npcPos = {}; S.squat = null;
    arrive(from, l); syncActors(); S.menuSig = ''; drawMenu();
    const info = areaInfo(l.to.area), toBody = parseBody(l.to.area);
    let text;
    if (toBody) { const inside = BODY[toBody.region] && BODY[toBody.region].inside;
      text = (inside ? 'I crawl into ' : toBody.region === 'body' ? 'I climb back out over ' : 'I climb to ') + toBody.host + "'s " + toBody.region + '.';
      queue(bodyTag(toBody.host, toBody.region), 'Now on ' + toBody.host + "'s " + toBody.region + '.'); }
    else if (l.to.area === '__vents') text = 'I crawl into the vents.';
    else if (from.id === '__vents') { const bm = S.map, r = bm.rooms && bm.rooms[l.to.room];
      text = 'I climb out of a vent into ' + (r ? (r.type === 'storage' ? 'a storage room' : 'a ' + r.size + ' ' + r.type) + ' in ' : '') + (r && r.wing ? 'Wing ' + r.wing : info.name) + (info.floors > 1 ? ' on floor ' + l.to.floor : '') + '.'; }
    else if (l.kind === 'stairs') text = 'I take the stairs ' + (l.to.floor > from.floor ? 'up' : 'down') + ' to floor ' + l.to.floor + ' of ' + (S.map.plan ? 'the apartment complex' : info.name) + '.';
    else text = 'I head to ' + theName(info.name) + '.';
    if (quiet) drawBar(); else await fill(text);   // the bar shows this part's Shift speed
  }
  function actors() {   // everyone on the map with position and scale
    const out = [];
    if (S.me && S.cast[S.me]) out.push({ name: S.me, x: S.px, y: S.py, s: sOf(S.cast[S.me].band), band: S.cast[S.me].band, me: true, moved: S.moved });
    for (const n in S.npcPos) if (S.cast[n]) { const p = S.npcPos[n]; out.push({ name: n, x: p.x, y: p.y, s: sOf(S.cast[n].band), band: S.cast[n].band, me: false, moved: p.moved }); }
    return out;
  }
  // ---------- steps: a much bigger foot landing on someone ----------
  function stompOn() { return !S.stompOff; }
  function stepRatio() { return S.stepRatio || 20; }
  function checkSteps() {
    if (!stompOn()) return;
    const list = actors(), now = Date.now();
    for (const a of list) {
      if (!a.moved) continue;
      cityStepCheck(a);
      for (const b of list) {
        if (a === b) continue;
        const r = sf(a.band) / sf(b.band); if (r < stepRatio()) continue;
        // under the feet: within the stance sideways, and from the heels to a little in front of the toes
        const dx = b.x - a.x, dy = b.y - a.y;
        if (Math.abs(dx) > 5 * a.s || dy < -3 * a.s || dy > 0.5 * a.s) continue;
        const key = a.name + '>' + b.name;
        if (S.stepCool[key] && now - S.stepCool[key] < 5000) continue;
        S.stepCool[key] = now;
        addFx('stomp', a.name, b.name);
        const who = a.me ? 'I' : a.name, whom = b.me ? 'me' : b.name;
        queue('[Map: ' + who + ' (' + a.band + ') stepped on ' + whom + ' (' + b.band + ', ' + ratioText(sf(b.band) / sf(a.band)) + ' of ' + (a.me ? 'my' : a.name + "'s") + ' size) while walking. ' + damageRule(a.name, b.name) + ']',
          (a.me ? 'You stepped on ' + b.name : a.name + ' stepped on ' + (b.me ? 'you' : b.name)) + '.');
      }
    }
  }
  // Voyage takes at most 850 characters a turn. The map uses up to 750 of them, and less when you write more yourself.
  const LINE_MAX = 850, NOTE_MAX = 750;
  function stripNotes(text) { return String(text || '').replace(/\s*\[Map:[^\]]*\]/g, '').trim(); }
  function shortNote(tag, max) {   // whole if it fits, else its first sentences, else cut at a word; '' when there is no room worth using
    if (tag.length <= max) return tag; if (max < 60) return '';
    const body = tag.replace(/\]$/, ''), room = max - 1, ends = Array.from(body.matchAll(/[.;](?= )/g)).map(m => m.index).filter(i => i + 1 <= room && i > 30);
    if (ends.length) return body.slice(0, ends[ends.length - 1]) + '.]'; const cut = body.slice(0, room - 1); return cut.slice(0, Math.max(20, cut.lastIndexOf(' '))) + '\u2026]';
  }
  function clearNotes() { S.events = []; S.sentNotes = []; S.muted = true; S.menuSig = ''; drawMenu(); setHint('Cleared. Your next message goes out without map notes.'); }
  function queue(tag, note) {
    if (/^\[Map: I am /.test(tag)) S.events = S.events.filter(e => !/^\[Map: I am /.test(e));   // only your latest position goes along
    if (S.events.indexOf(tag) < 0) S.events.push(shortNote(tag, NOTE_MAX));
    while (S.events.length > 1 && (S.events.length > 6 || S.events.join(' ').length > NOTE_MAX)) S.events.shift();   // the oldest makes room
    S.muted = false;
    setHint(note + ' It will be added to your next action.');
    drawMenu();
  }

  // ---------- interactions within a step ----------
  function reach() { return 16 * sOn(S.map, S.myBand); }
  function nearby() {
    const me = S.me && S.cast[S.me]; if (!me) return [];
    const r = reach(), out = [];
    for (const n in S.npcPos) { if (!S.cast[n] || S.deaths[n]) continue; const p = S.npcPos[n], d = Math.hypot(p.x - S.px, p.y - S.py);
      if (d <= r + 10 * sOn(S.map, S.cast[n].band)) out.push({ name: n, d, ratio: sf(me.band) / sf(S.cast[n].band) }); }
    return out.sort((a, b) => a.d - b.d).slice(0, 3);
  }

  function actionsFor(t) {
    if (S.squat && S.squat === t.name) return [['Peer down', 'I lean down and peer at ' + t.name + '.'], ['Talk', 'I talk to ' + t.name + '.'], ['Stand up', null]];
    const a = [];
    if (t.ratio >= stepRatio()) {
      a.push(['Crouch over', 'I crouch down over ' + t.name + '.', 'squat']); a.push(['Talk', 'I talk to ' + t.name + '.']);
      a.push(['Tease', 'I tease ' + t.name + '.']); a.push(['Taunt', 'I taunt ' + t.name + '.']); a.push(['Pick up', 'I pick up ' + t.name + '.']);
      if (stompOn()) { a.push(['Sit on', 'I sit on ' + t.name + '.']); a.push(['Step on', 'I step on ' + t.name + '.']); }
    } else {
      a.push(['Talk', 'I talk to ' + t.name + '.']); a.push(['Tease', 'I tease ' + t.name + '.']); a.push(['Taunt', 'I taunt ' + t.name + '.']);
      if (1 / t.ratio >= stepRatio()) for (const e of bodyEntries(t.name)) a.push([e[0], e[2], 'body:' + e[1]]);
      if (1 / t.ratio >= stepRatio() && 1 / t.ratio < climbRatio()) a.push(['Get picked up', 'I let ' + t.name + ' pick me up.']);
    }
    return a;
  }
  // While you are on someone: small things to try. Each goes in the action box as text; the host's answer is the story's.
  function rideActions(host, region) {
    region = shownPart(region); const c = S.cast[host]; if (!c || !c.adult) return [];
    const where = (BODY[region] && BODY[region].inside ? 'the inside of ' : '') + host + "'s " + region;
    return [['Call out', 'I call out to ' + host + ' from ' + where + '.'], ['Tickle', 'I tickle ' + where + '.'], ['Hold on', 'I hold on tight to ' + where + '.'], ['Rest', 'I settle down to rest at ' + where + '.']];
  }
  async function doRide(host, region, label, text) { queue(bodyTag(host, region), label + ': ' + host + '.'); await fill(text); }

  async function doAction(t, label, text, kind) {
    if (label === 'Stand up') { S.squat = null; setHint('You stand up.'); drawMenu(); return; }
    if (kind && kind.indexOf('body:') === 0) { await enterBody(t.name, kind.slice(5), text); return; }
    if (kind === 'squat') S.squat = t.name;
    if (label === 'Step on') addFx('stomp', S.me, t.name);
    else if (label === 'Sit on') addFx('sit', S.me, t.name);
    const me = S.cast[S.me];
    queue('[Map: I am within a step of ' + t.name + ' (' + S.cast[t.name].band + ', ' + ratioText(1 / t.ratio) + ' of my size' + (S.squat === t.name ? ', I am crouching over them' : '') + ').]', label + ': ' + t.name + '.');
    await fill(text);
    drawMenu();
  }

  // ---------- poses and moves from the story ----------
  // After each turn the story is read for each NPC: sitting, squatting, lying or standing keeps them still;
  // walking somewhere takes them there, and then they do what the sentence says. No mention: they wander.
  const POSE_WORDS = [
    ['lie', /\b(lies|lying|lay|lays|laying|lain|reclin\w*|sprawl\w*|stretch\w* out|lounging|lounges)\b/],
    ['sit', /\b(sits|sitting|sat|seated|perch\w*|plops?|settles? (?:down|in|on|into))\b/],
    ['squat', /\b(squats?|squatting|crouch\w*|kneel\w*|knelt)\b/],
    ['swim', /\b(swims?|swimming|floats?|floating|wades?|wading|bathing|soaks?|soaking)\b/],
    ['stand', /\b(stands?|standing|stood|waits?|waiting|lingers?|idles?|leans?|leaning|towers? over|looms?)\b/],
  ];
  const MOVE_RE = /\b(walks?|walking|heads?|heading|moves?|moving|steps?|stepping|strides?|striding|goes|going|went|crosses|crossing|approaches|approaching|wanders?|wandering|strolls?|strolling|saunters?|returns?|climbs?|climbing|crawls?|crawling|runs?|running|hurries|hurrying|makes? (?:her|his|their) way|comes? over)\b/;
  const PLACE_WORDS = [
    ['bed', /\bbed\b/], ['couch', /\b(couch|sofa|loveseat)\b/], ['table', /\b(table|desk)\b/], ['counter', /\b(counter|sink|stove)\b/],
    ['water', /\b(pool|water|tub|hot tub|bath|jacuzzi|spa)\b/], ['bench', /\bbench\b/], ['lounger', /\b(lounger|deck ?chair|sun ?bed|chair)\b/],
    ['door', /\b(door|doorway|entrance)\b/], ['plant', /\bplant\b/], ['crate', /\b(crate|box|boxes|shelf|shelves)\b/], ['stairs', /\b(stairs|staircase)\b/],
  ];
  function poseFromSentence(sent, allNames) {
    const low = sent.toLowerCase();
    let pose = null; for (const [p, re] of POSE_WORDS) if (re.test(low)) { pose = p; break; }
    let target = null;
    // where to: "to/toward/over to/onto/into/on/at/beside the X"
    const m = low.match(/\b(?:to|toward|towards|onto|into|on|at|beside|next to|by|near|over to|up to|across to)\s+(?:the\s+|a\s+|an\s+|her\s+|his\s+|their\s+)?([a-z][a-z' -]{1,40})/);
    const tail = m ? m[1] : '';
    for (const n of allNames) { const first = n.split(' ')[0].toLowerCase(); if (first.length > 2 && new RegExp('\\b' + first + '\\b').test(tail)) { target = { who: n }; break; } }
    if (!target) for (const [t, re] of PLACE_WORDS) if (re.test(tail || low)) { target = { tile: t }; break; }
    if (!target && tail) for (const id in DATA.areas) { const A = DATA.areas[id]; if (A.loc === S.loc && tail.indexOf(A.name.replace(/_/g, ' ').toLowerCase()) >= 0) { target = { area: id }; break; } }
    const moving = MOVE_RE.test(low) || (pose && target && /\b(on|onto|into|in)\b/.test(low) && !/\b(still|already|remains?)\b/.test(low));
    return { pose, target: moving ? target : null };
  }
  // ---------- the story: wherever Voyage keeps what was just told ----------
  // The message at the end of a turn may hold the story or not. So the save is looked through too: what was not there last time is new.
  const PROSE = /[a-z]{2,}[,;:]? [a-z']{2,} [a-z']{2,}/i, TALE_KEY = /turn|story|histor|log|messag|narrat|event|chat|memor|summar|recent|scene|output|response|text/i;
  function proseIn(root, into, path, d) {
    if (root == null || d > 12) return; if (typeof root === 'string') { let t = root; if (/^\s*[{[]/.test(t) && t.length < 4e5) { try { proseIn(JSON.parse(t), into, path, d + 1); return; } catch (e) {} } if (t.length > 14 && PROSE.test(t)) into.push([path, t]); return; }
    if (typeof root !== 'object') return; for (const k in root) if (k !== 'vp') proseIn(root[k], into, path + '/' + k, d + 1);
  }
  const names1 = () => Object.keys(S.cast).flatMap(n => nameWords(n)).concat(['you', 'your', 'i']), tells = t => { const low = ' ' + t.toLowerCase().replace(/[^a-z0-9']+/g, ' ') + ' '; return names1().some(w => low.indexOf(' ' + w.toLowerCase() + ' ') >= 0 || low.indexOf(' ' + w.toLowerCase() + "'s ") >= 0); };
  async function storyNow(body, first) {
    const L = []; proseIn(body, L, 'turn', 0); let out = L.filter(q => q[1].length > 40); if (out.some(q => tells(q[1]))) out = out.filter(q => tells(q[1])); out = out.map(q => q[1]); let from = out.length ? 'the turn' : '';
    { const seen = S.toldTurn || new Set(), N = out.filter(t => !seen.has(hash(t))); S.toldTurn = new Set(out.map(t => hash(t))); if (N.length) out = N; }
    if (out.length > 1) out = [out.sort((a, b) => b.length - a.length)[0]].concat(out.slice(1).filter(t => !out[0].includes(t))).slice(0, 4);
    if (!out.length) {   // look in the save for what is new since the last look
      let s = null; try { s = await T.save.read(); } catch (e) { try { s = await T.save.read(['characters', 'npcs', 'parties']); } catch (x) { T.log('story: ' + x.message); } }
      const A = []; for (const sec in s || {}) if (!/^(traits|traitCategories|itemTypes|abilities|skills|resourceSettings|npcTypes|storyStarts|worldLore|regions|realms|locations|factions)$/.test(sec)) proseIn(s[sec], A, sec, 0);
      const seen = S.told, now = new Set(A.map(q => hash(q[1]) + ':' + q[1].length)); S.told = now;
      if (seen) { const N = A.filter(q => !seen.has(hash(q[1]) + ':' + q[1].length)); S.newProse = N; out = N.filter(q => !/^npcs|^characters/.test(q[0]) && q[1].length > 24 && (tells(q[1]) || TALE_KEY.test(q[0]) || q[1].length > 80)).map(q => q[1]).slice(-6); if (out.length) from = 'the save: ' + N.find(q => q[1] === out[out.length - 1])[0]; }
      else { const by = {}; for (const q of A) { const m = /^(.*)\/(\d+)(\/.*)?$/.exec(q[0]); if (m && TALE_KEY.test(m[1] + (m[3] || '')) && !/^npcs|^characters/.test(q[0]) && q[1].length > 60 && tells(q[1])) (by[m[1]] = by[m[1]] || []).push([+m[2], q[1], q[0]]); } const best = Object.values(by).map(l => l.sort((a, b) => a[0] - b[0])[l.length - 1]).sort((a, b) => b[1].length - a[1].length)[0]; if (best) { out = [best[1]]; from = 'the save: ' + best[2]; } }
    }
    const text = out.join(' \n').slice(-14000); S.storyFrom = from ? from + ', ' + text.length + ' characters' : 'not found'; T.log('story: ' + (from ? 'from ' + from.slice(0, 160) + ', ' + text.length + ' chars: "' + text.slice(0, 140) + '"' : 'nothing found; the turn message has: ' + (body && typeof body === 'object' ? Object.keys(body).join(', ').slice(0, 220) : typeof body))); return text;
  }
  // What the entry of a person itself says, when that changed: "currentActivity: asleep in her bed".
  function posesFromChange() { for (const [path, t] of S.newProse || []) { const m = /^(npcs|characters)\/([^/]+)\//.exec(path), n = m && Object.keys(S.cast).find(k => S.cast[k].sec === m[1] && S.cast[k].key === m[2]); if (!n || S.pose[n] && S.pose[n].turn === S.turnNo && S.pose[n].pose !== 'free') continue; let r = null; for (const s of t.split(/(?<=[.!?])\s+/)) { const q = poseOfSentence(s, []); if (q.pose && !q.target) r = q; } if (r) { S.pose[n] = { pose: r.pose, then: r.pose, bed: r.bed || 0, nobed: r.nobed, turn: S.turnNo }; if (S.cast[n].isMe) S.myPose = r.pose; } } S.newProse = null; }
  function nameWords(n) { const w = String(n).split(/[\s,"()]+/).filter(x => x.length > 1 && !/^(?:the|dr|mr|mrs|ms|miss|sir|lady|lord|captain|professor|prof|officer|nurse|of|and|van|de|la|big|little|old|young)\.?$/i.test(x)); return w.length ? w : [String(n)]; }
  function epithet(s) {   // "the wolf", "the colossal dragon", "the woman": only when one person here fits
    const m = s.toLowerCase().match(/\bthe (?:[a-z-]+ ){0,3}?[a-z-]+/g); if (!m) return null; const L = Object.keys(S.cast).filter(n => !S.cast[n].isMe), fit = f => { const q = L.filter(f); return q.length === 1 ? q[0] : null; }, t = m[0];
    for (const w of t.split(' ').slice(1)) { const sp = SPECIES_KEYS.find(k => k.toLowerCase() === w) || SPECIES_ALIAS[w], q = sp && fit(n => S.cast[n].species === sp || S.cast[n].species === (SPECIES_ALIAS[String(sp).toLowerCase()] || sp)); if (q) return q; const g = /^(?:woman|female|girl|lady|vixen)$/.test(w) ? 'f' : /^(?:man|male|guy)$/.test(w) ? 'm' : /^(?:giant|giantess|colossus|macro|titan|behemoth)$/.test(w) ? 'big' : /^(?:micro|inchling|tiny)$/.test(w) ? 'small' : ''; if (g) { const r = fit(n => (g === 'big' ? sOf(S.cast[n].band) > 3 : g === 'small' ? sOf(S.cast[n].band) < 0.4 : String(S.cast[n].gender || '').toLowerCase().charAt(0) === g)); if (r) return r; } } return null;
  }
  // ---------- who does what, from the story ----------
  const LIE_RE = /(?<!\b(?:a|the|that|to|every|this|another|white|no) )\blie\b(?! to\b| about\b)|\b(?:lies (?!to\b|about\b)|lies[.,;]|lying (?!to\b|about\b)|lying[.,;]|laying|lain|laid (?:out|back|down|flat)|reclin\w+|sprawl\w*|stretch\w* out|loung(?:es|ing)|asleep|sleeps?|sleeping|slept|doz(?:es|ed|ing)|nap(?:s|ping|ped)|slumber\w*|snor(?:es|ing|ed)|curls? up|curled up|tucked in|snuggled (?:in|under|up)|flops? (?:down|back|onto)|flopped|collaps(?:es|ed) (?:onto|on|into) (?:the |her |his |their |my )?(?:bed|mattress)|passed out|unconscious|splayed|draped (?:over|across)|nestl(?:es|ed|ing)|snuggl\w+|cuddl(?:es|ed|ing)|spooning|(?:on|onto) (?:her|his|their|your|my) (?:back|side|stomach|belly)(?! (?:foot|leg|porch|yard|of\b))|(?:under|underneath|beneath) (?:the |her |his |their |your |my )?(?:\w+ )?(?:covers|blankets?|sheets|duvet|comforter)|(?:is|are|was|were|still|back|resting|rests|stays?|remains?) in (?:the |a |her |his |their |my |your )?(?:\w+ ){0,2}bed)\b/, LAYS_RE = /\blays?\b(?! (?:a|an|the|her|his|their|its|my|your|out|claim|siege|eyes|into|bare|one|both|two)\b)/;
  const BED_RE = /\b(?:beds?|bedding|mattress|bunk|cot|futon|bed ?sheets|sheets|blankets?|covers|duvet|comforter|pillows?|nightstand)\b/, NO_POSE = /\b(?:not|never|n't|would|could|might|if|as if|imagines?|dreams? of|wants? to|wanted to|tells?\b.{0,30}\bto|told\b.{0,30}\bto|asks?\b.{0,30}\bto|asked\b.{0,30}\bto|used to|about to|no longer)\b[^,;]{0,24}$/, UP_RE = /\b(?:gets?|got|getting|sits?|sat|sitting|stands?|stood|standing|climbs?|climbed|rolls?|rolled|slips?|slipped|jumps?|hops?|swings?)\b[^.]{0,28}\b(?:up|out of (?:the |her |his |their |my )?bed)\b|\bwakes? up and\b|\brises?\b|\brose from\b/;
  // "on the bed", "across the mattress", "into bed": lying, unless they sit, stand by it, or only put or see something there
  const INBED_RE = /\b(?:on|in|across|onto|into|atop|upon)\b(?! top of the (?:wall|shelf))[^.,;]{0,30}\b(?:beds?|mattress|bunk|cot|futon)\b/, NOTBED_RE = /\b(?:sit(?:s|ting)?|sat|seated|perch\w*|stand(?:s|ing)?|stood|kneel\w*|knelt|edge|foot|side|corner|frame|post|room|(?:beside|next to|near|by) (?:the|a|her|his|your|their|my) (?:\w+ )?bed|look\w*|glanc\w*|star(?:es|ed|ing)|gaz\w*|point\w*|puts?|putting|plac(?:es|ed|ing)|sets?|setting|drops?|toss\w*|throws?|threw|lays (?:her|his|their|your|a|the|out)|laid (?:her|his|their|your|a|the|out)|leaves|left|finds?|found|fold\w*|makes?|made|making|unpack\w*|jump\w* on|bounc\w*|tells?|told|asks?|asked|orders?|flower|garden|river|sea|ocean|truck)\b/;
  const NOBED_RE = /\b(?:floor|ground|grass|sand|beach|couch|sofa|towel|loungers?|chair|rug|carpet|deck|hammock|bench|table|lap|chest|palm|hands?|pool|water|street|pavement|dirt|tub)\b/;
  function lieIn(low) { const q = INBED_RE.exec(low); if (q && !NOTBED_RE.test(low) && !NO_POSE.test(low.slice(0, q.index))) return true; const m = LIE_RE.exec(low) || LAYS_RE.exec(low); return !!(m && !NO_POSE.test(low.slice(0, m.index))); }
  function poseOfSentence(sent, others) {
    const low = sent.toLowerCase().replace(/\u2019/g, "'");
    if (UP_RE.test(low) && !/\bback (?:down|in(?:to)?|to) (?:the |her |his |their )?bed\b/.test(low)) return { pose: /\bsits? up|sat up|sitting up\b/.test(low) ? 'sit' : 'stand', target: null };
    if (lieIn(low)) return { pose: 'lie', target: null, bed: BED_RE.test(low) || /asleep|sleep|slept|slumber|snor|tucked in/.test(low) ? 1 : 0, nobed: NOBED_RE.test(low) && !BED_RE.test(low) ? 1 : 0 };
    const r = poseFromSentence(sent, others); if (r.pose === 'lie') r.pose = null; return r;
  }
  function readPoses(text) {
    if (!text) return; const names = Object.keys(S.cast), found = {}, bedTalk = BED_RE.test(text.toLowerCase());
    const sents = text.replace(/<[^>]+>/g, ' ').replace(/["\u201c][^"\u201d]*["\u201d]/g, ' " ').replace(/\s+/g, ' ').split(/(?<=[.!?\u2026])\s+/); let last = null;
    const sexOf = n => { const c = S.cast[n], g = String(c.gender || '').toLowerCase(); return /^f/.test(g) ? 'she' : /^m/.test(g) ? 'he' : ''; };
    for (let s of sents) {
      { const m = /^\W*(?:[A-Z]\w+ing[^,]*, )?(?:you|I|there)\b[^.]{0,24}?\b(?:find|see|notice|spot|watch|discover|catch|lies|is|are)\b/i.exec(s), rest = m && s.slice(m[0].length); if (m && (names.some(n => !S.cast[n].isMe && nameWords(n).some(w => new RegExp('^.{0,24}\\b' + w + '\\b').test(rest))) || epithet(rest))) s = rest.trim(); }   // "You find Mara in bed" is about Mara
      const here = []; for (const n of names) { const w = '(?:' + nameWords(n).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', i = S.cast[n].isMe ? Math.min(...[s.search(new RegExp('\\b' + w + '\\b(?!\'s\\b)')), s.search(/\b(?:you|You|I|I'm|you're)\b/)].map(v => v < 0 ? 1e9 : v)) : s.search(new RegExp('\\b' + w + '\\b(?![\'\u2019]s\\b)')); if (i >= 0 && i < 1e9) here.push([i, n]); }
      if (!here.some(q => !S.cast[q[1]].isMe)) { const n = epithet(s); if (n && !here.length) here.push([s.toLowerCase().indexOf('the '), n]); }
      here.sort((a, b) => a[0] - b[0]); const pro = /^(?:\W*)(?:[A-Z]?\w+ly,? )?(she|he|they|it)\b/i.exec(s) || /\b(she|he)\b/i.exec(here.length ? '' : s); let who = null;
      const verb = s.search(/\b(?:\w+s|is|was|has|lay|lying|sat|stood|slept|keeps|begins|starts)\b/);
      if (here.length && here[0][0] <= Math.max(24, verb)) who = here[0][1]; else if (pro && last && (!sexOf(last) || pro[1].toLowerCase() === sexOf(last) || /they|it/i.test(pro[1]))) who = last;
      if (!who && here.length) who = here[0][1]; if (!who) continue; last = who;
      const all = here.length > 1 && /\band\b/.test(s.slice(here[0][0], here[1][0])) || /\bboth of (?:them|you)|\btogether\b/.test(s) ? here.map(q => q[1]) : [who];   // "Mara and Holt lie on the bed"
      const r = poseOfSentence(s, names.filter(x => all.indexOf(x) < 0)); if (!r.pose && !r.target) continue; if (r.pose === 'lie' && !r.bed && bedTalk && /\b(?:bed|mattress|pillow|sheets|blanket)/i.test(s)) r.bed = 1;
      for (const n of all) { if (r.pose === 'lie' && found[n] && found[n].bed) r.bed = 1; if (r.pose === 'lie' && !r.bed && !r.nobed && bedTalk) r.bed = 1; found[n] = r.bed && all.length > 1 ? Object.assign({ mates: all }, r) : r; }
    }
    for (const n of names) {
      const c = S.cast[n], r = found[n], was = S.pose[n];
      if (c.isMe) { if (r && r.pose && !r.target) { S.myPose = r.pose; if (r.pose === 'lie') S.pose[n] = { pose: 'lie', bed: r.bed || 0, nobed: r.nobed, turn: S.turnNo, mates: r.mates }; else if (r.pose !== 'lie') delete S.pose[n]; } continue; }
      let next = r ? r.target ? { pose: 'walk', then: r.pose || 'stand', target: r.target } : { pose: r.pose, then: r.pose } : { pose: 'free' }; if (r && r.pose === 'lie') { next = { pose: 'lie', then: 'lie', bed: r.bed || 0, nobed: r.nobed, mates: r.mates }; }
      if (!r && was && /^(?:lie|sit|squat)$/.test(was.pose) && S.turnNo - (was.turn || S.turnNo) < (was.pose === 'lie' ? 40 : 6)) { S.pose[n] = was; continue; }   // nobody said they got up
      next.turn = S.turnNo; S.pose[n] = next; if (!was || was.pose !== next.pose || !!was.bed !== !!next.bed) T.log('pose ' + n + ': ' + next.pose + (next.bed ? ' in bed' : '') + (next.target ? ' to ' + JSON.stringify(next.target) + ', then ' + next.then : ''));
    }
  }
  // Without a story to read (the window opened before a turn): what the save itself says someone is doing.
  function posesFromSave(chars, npcs) {
    const KEY = /activity|action|doing|pose|posture|position|situation|state|status|condition|current|scene|behaviou?r/i, look = (n, e) => { if (!S.cast[n] || S.pose[n] && S.pose[n].pose !== 'free') return; let r = null; (function w(o, d, key) { if (r || o == null || d > 3) return; if (typeof o === 'string') { if (KEY.test(key) && o.length < 400) { const q = poseOfSentence(o, []); if (q.pose && !q.target) r = q; } return; } if (typeof o === 'object') for (const k in o) if (!/^vp$|trait|abilit|skill|inventory|location|area/i.test(k)) w(o[k], d + 1, Array.isArray(o) ? key : k); })(e, 0, ''); if (r) { S.pose[n] = { pose: r.pose, then: r.pose, bed: r.bed || 0, nobed: r.nobed, turn: S.turnNo }; if (S.cast[n].isMe) S.myPose = r.pose; } };
    for (const n in chars) look(n, chars[n]); for (const k in npcs) { const e = npcs[k]; if (e) look(e.properName || e.name || k, e); }
  }
  // ---------- beds: someone lying in bed lies in one that fits them ----------
  function addBed(m, n, x, y, big, many) {   // no bed here fits: one is brought in, to their size
    const s = sOf(S.cast[big || n].band), k = many > 1 ? 1.35 : 1, p = { k: 'bed', x, y, s, w: k, seed: hash(n) % 360, who: n }; m.props = (m.props || []).filter(q => !(q.k === 'bed' && q.who === n)); m.props.push(p); return { x, y, len: 50 * s, wide: 28 * s * k, top: 11.5 * s, own: -1, prop: 1 };
  }
  function bedFor(m, n, from, big) {
    const c = S.cast[n], h = 40 * sOf(S.cast[big || n].band), zone = m.plan && m.zone && m.own ? planAreas().indexOf(planZone(areaOfNpc(c))) : -1, name = String(c.area || S.area || '').toUpperCase(), apt = (/\b([ABC])-?(\d{3})\b/.exec(name) || [])[0], used = b => Object.keys(S.bed).filter(k => k !== n && S.bed[k].map === m.id + '|' + (m.floor || 1) && Math.hypot(S.bed[k].bx - b.x, S.bed[k].by - b.y) < 1).length; let best = null;
    for (const b of bedsOf(m).concat((m.props || []).filter(p => p.k === 'bed' && p.who !== n).map(p => ({ x: p.x, y: p.y, len: 50 * p.s, wide: 28 * p.s * (p.w || 1), top: 11.5 * p.s, own: -1 })))) {
      const k = b.len / h; if (k < 1.02 || k > 3.4) continue; const room = b.own >= 0 && m.rooms ? m.rooms[b.own] : null, z = m.zone && b.own >= 0 ? m.zone[planTile(m, b.x, b.y)] : -1, full = used(b), cap = Math.max(1, Math.floor(b.wide / (0.42 * h))); if (full >= cap) continue;
      let cost = Math.hypot(b.x - from.x, b.y - from.y) / (40 * TSZ(m)) + Math.abs(Math.log(k / 1.25)) * 1.5; if (apt && room && room.apt && room.apt.replace('-', '') === apt.replace('-', '')) cost -= 50; if (zone >= 0 && z >= 0 && z !== zone) cost += 6; if (!best || cost < best.cost) best = Object.assign({ cost, full, cap }, b);
    } return best;
  }
  function roomIdx(m, x, y) { if (m.own) { const i = planTile(m, x, y); return i < 0 ? -1 : m.own[i]; } const X = x / TSZ(m), Y = y / TSZ(m); return (m.rooms || []).findIndex(r => X > r.x0 && X < r.x0 + r.w && Y > r.y0 && Y < r.y0 + r.h); }
  function getUp(n, b) {   // out of bed: on your feet next to it
    const m = S.map, s = sOf(S.cast[n].band), g = 9 * s, L = [[b.bx - b.wide / 2 - g, b.by], [b.bx + b.wide / 2 + g, b.by], [b.bx, b.by + b.len / 2 + g], [b.bx - b.wide / 2 - g, b.by + b.len / 3]], o = L.find(q => !blockedForM(m, S.cast[n].band, q[0], q[1])) || L[0];
    if (n === S.me) { S.px = o[0]; S.py = o[1]; } else if (S.npcPos[n]) Object.assign(S.npcPos[n], { x: o[0], y: o[1], vx: 0, vy: 0 });
  }
  function setLie(n, on) {   // the player says so: lie down, or get up. Only for the view, the story is not touched
    if (!S.map || S.map.host || !S.cast[n]) { setHint('Not here.'); return; } if (on) { S.pose[n] = { pose: 'lie', then: 'lie', bed: S.map.theme === 'building' ? 1 : 0, turn: S.turnNo }; if (n === S.me) S.myPose = 'lie'; } else { if (S.bed[n]) { getUp(n, S.bed[n]); delete S.bed[n]; } if (n === S.me) { S.myPose = 'stand'; delete S.pose[n]; } else S.pose[n] = { pose: 'stand', then: 'stand', turn: S.turnNo }; }
    putToBed(false); S.menuSig = ''; drawMenu(); saveFiles().catch(() => {}); setHint(on ? (n === S.me ? 'You lie down. Walk to get up.' : n + ' lies down.') : (n === S.me ? 'You get up.' : n + ' gets up.'));
  }
  function putToBed(fresh) {   // after the story or the save was read: move the sleepers to their beds
    const m = S.map; if (!m || !m.grid || m.big || m.host || S.aboard && !m.ship) return; if (m.theme === 'building') for (const n in S.pose) { const q = S.pose[n]; if (q && q.pose === 'lie' && !q.bed && !q.nobed && bedsOf(m).length) q.bed = 1; }   // lying down in a place with beds: in a bed
    let mine = null, beside = null;
    for (const n in S.bed) if (S.bed[n].map !== m.id + '|' + (m.floor || 1) || !S.cast[n] || !S.pose[n] || S.pose[n].pose !== 'lie' || !S.pose[n].bed) { if (S.cast[n] && S.bed[n].map === m.id + '|' + (m.floor || 1)) getUp(n, S.bed[n]); delete S.bed[n]; }
    for (const n of Object.keys(S.cast)) {
      const st = S.pose[n], me = n === S.me, p = me ? { x: S.px, y: S.py } : S.npcPos[n]; if (!st || st.pose !== 'lie' || !st.bed || !p || S.deaths[n]) continue; if (S.bed[n]) { if (fresh && !me && st.turn === S.turnNo) beside = S.bed[n]; continue; }
      const mates = (st.mates || []).filter(k => S.cast[k] && !S.deaths[k]), big = mates.slice().sort((a, z) => sOf(S.cast[z].band) - sOf(S.cast[a].band))[0] || n, with1 = mates.find(k => k !== n && S.bed[k]); let b;   // two in one bed: one that fits the bigger of them
      if (with1) { const q = S.bed[with1]; b = { x: q.bx, y: q.by, len: q.len, wide: q.wide, top: q.top, own: q.own, full: mates.filter(k => k !== n && S.bed[k]).length, cap: mates.length }; } else b = bedFor(m, n, p, big);
      if (!b) { const q = openNear(p.x, p.y, S.cast[big].band); b = addBed(m, n, q.x, q.y, big, mates.length); } if (mates.length > 1 && !with1) { b.cap = mates.length; b.full = 0; }
      const h = 40 * sOf(S.cast[n].band), off = b.cap > 1 ? ((b.full + 0.5) / b.cap - 0.5) * b.wide * 0.86 : 0, x = b.x + off, y = b.y - b.len * 0.46 + 0.52 * h; S.bed[n] = { map: m.id + '|' + (m.floor || 1), x, y, bx: b.x, by: b.y, top: b.top, wide: b.wide, len: b.len, own: roomIdx(m, b.x, b.y) };
      if (me) { S.px = x; S.py = y; S.myPose = 'lie'; mine = b; } else { Object.assign(p, { x, y, vx: 0, vy: 0 }); beside = S.bed[n]; }
      T.log('bed: ' + n + ' lies in a ' + (b.prop ? 'bed brought in' : 'bed of this place'));
    }
    if (fresh && beside && !mine && S.me && m.rooms && beside.own >= 0 && (S.pose[S.me] || {}).pose !== 'lie') {   // the scene is at that bed, so you are in the same room
      const i = roomIdx(m, S.px, S.py); if (i !== beside.own) { const s = sOf(S.myBand), q = openNear(beside.bx - beside.wide / 2 - 14 * s, beside.by, S.myBand); S.px = q.x; S.py = q.y; S.atLink = null; }
    }
  }
  function bedUnder(n, x, y) { const b = S.bed[n], m = S.map; return b && m && b.map === m.id + '|' + (m.floor || 1) && Math.hypot(b.x - x, b.y - y) < b.len * 0.2 ? b : null; }
  function seatUnder(m, x, y, h) {   // how high the seat is that someone sits on, 0 on the ground
    const ts = TSZ(m); let X = Math.floor(x / ts), Y = Math.floor(y / ts), t = m.grid && m.grid[Y] && m.grid[Y][X]; if (!/^(couch|bed|bench|lounger|crate)$/.test(t || '')) return 0; if (t !== 'bench' && t !== 'lounger') { while (m.grid[Y][X - 1] === t) X--; while (m.grid[Y - 1] && m.grid[Y - 1][X] === t) Y--; }
    const f = (m.fs && m.fs[Y * m.w + X]) || 1, k = { couch: 0.55, bed: 0.72, bench: 0.5, lounger: 0.4, crate: 0.85 }[t] * f * ts; return k < 0.75 * h && k > 0.05 * h ? k : 0;
  }

  function playerPoseFrom(text) {
    const low = String(text || '').toLowerCase();
    if (!/\bi\b/.test(low)) return;
    const mine = poseOfSentence(String(text || ''), Object.keys(S.cast)); if (mine.pose && mine.pose !== 'walk' && !mine.target) { S.myPose = mine.pose; if (mine.pose === 'lie') { S.pose[S.me] = { pose: 'lie', then: 'lie', bed: mine.bed || 0, turn: S.turnNo }; putToBed(false); } else { delete S.pose[S.me]; if (S.bed[S.me]) { getUp(S.me, S.bed[S.me]); delete S.bed[S.me]; } } return; }
    if (MOVE_RE.test(low) || /\b(get up|stand up|stands? up|rise|rises)\b/.test(low)) S.myPose = 'stand';
  }
  function findTileNear(m, type, x, y) {
    const ts = TSZ(m), tx = Math.floor(x / ts), ty = Math.floor(y / ts); let best = null, bd = 1e18;
    for (let Y = 0; Y < m.h; Y++) for (let X = 0; X < m.w; X++) {
      const t = m.grid[Y][X]; if (t !== type && !(type === 'lounger' && t === 'couch') && !(type === 'water' && (t === 'shallow' || t === 'lily'))) continue;
      const d = (X - tx) ** 2 + (Y - ty) ** 2; if (d < bd) { bd = d; best = { x: (X + 0.5) * ts, y: (Y + 0.5) * ts }; }
    }
    return best;
  }
  function targetPoint(m, pos, n, tgt) {
    const p = pos[n];
    if (tgt.who) { const q = tgt.who === S.me && m === S.map ? { x: S.px, y: S.py } : pos[tgt.who]; if (q) return { x: q.x + 10 * sOf(S.cast[n].band), y: q.y }; }
    if (tgt.tile) { const q = findTileNear(m, tgt.tile, p.x, p.y); if (q) return q; }
    if (tgt.area) { const l = m.links.find(k => k.to.area === tgt.area); if (l) { const ts = TSZ(m); return { x: (l.x + l.w / 2) * ts, y: (l.y + l.h / 2) * ts }; } }
    return null;
  }
  // NPCs of a map, wherever it is drawn (the outer area keeps going while you ride someone).
  // While you speed up time, anyone at least stepRatio (20) times your size runs at 3x at most.
  const MACRO_WARP = 3;
  function tickNpcs(m, pos, dt0) {
    const W = warp();
    for (const n in pos) {
      const p = pos[n], c = S.cast[n]; if (!c) continue;
      const dt = W > MACRO_WARP && sf(c.band) / sf(S.myBand) >= stepRatio() ? dt0 * MACRO_WARP / W : dt0;
      const s = sOn(m, c.band), micro = isMicro(c.band), sRef = sOf('Dust');
      const wet = /^(water|fluid|shallow|deep|lily|river)$/.test(tileAtM(m, p.x, p.y)) && s < 3;
      if (p.gone || S.deaths[n]) { p.moved = false; continue; }
      const v = Math.min(0.6 * (micro ? Math.min(s, 4 * sRef) : s) * dt * (wet ? 0.55 : 1), 3);
      const st = S.pose[n] || { pose: 'free' };
      if (m === S.map && busyActor(n)) { p.moved = false; continue; }
      p.moved = false; p.pose = st.pose === 'walk' ? 'walk' : st.pose;
      if (st.pose === 'walk' && st.target) {   // walk over, then do it
        const q = targetPoint(m, pos, n, st.target);
        if (!q) { st.pose = st.then; continue; }
        const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
        if (d <= Math.max(v * 1.5, 3 * s)) { if (st.target.tile) { p.x = q.x; p.y = q.y; } st.pose = st.then; p.vx = p.vy = 0; continue; }
        const sx = dx / d * Math.min(v * 1.2, d), sy = dy / d * Math.min(v * 1.2, d);
        p.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 2 : 1) : (dy > 0 ? 0 : 3);
        let ok = false;
        if (!blockedForM(m, c.band, p.x + sx, p.y + sy)) { p.x += sx; p.y += sy; ok = true; }
        else if (!blockedForM(m, c.band, p.x + sx, p.y)) { p.x += sx; ok = true; }
        else if (!blockedForM(m, c.band, p.x, p.y + sy)) { p.y += sy; ok = true; }
        if (ok) { p.moved = true; p.stuck = 0; p.vx = sx; p.vy = sy; } else if ((p.stuck = (p.stuck || 0) + dt) > 240) { p.x = q.x; p.y = q.y; st.pose = st.then; }
        continue;
      }
      if (st.pose !== 'free') { p.vx = p.vy = 0; continue; }   // sitting, lying, squatting, standing, swimming in place
      p.t -= dt;
      if (p.t <= 0) { const r = Math.random(); p.t = 40 + Math.random() * 90; p.vx = 0; p.vy = 0;
        if (r < 0.15) { p.vx = v; p.dir = 2; } else if (r < 0.3) { p.vx = -v; p.dir = 1; } else if (r < 0.45) { p.vy = v; p.dir = 0; } else if (r < 0.6) { p.vy = -v; p.dir = 3; } }
      if (p.vx || p.vy) {
        const nx = p.x + p.vx, ny = p.y + p.vy;
        const away = micro && p.ax !== undefined && Math.hypot(nx - p.ax, ny - p.ay) > Math.max(60 * sRef, 40 * s);
        if (p.north && ny > p.ay) p.t = 0;
        else if (!away && !blockedForM(m, c.band, nx, ny) && !linkAt(m, nx, ny)) { p.x = nx; p.y = ny; p.moved = true; } else p.t = 0;
      }
    }
  }

  // ---------- animations: stomps, sits and deaths, drawn to fit the view ----------
  // Seen from far smaller than the stomper, a stomp is a huge foot coming down out of the sky onto you;
  // seen at the stomper's own scale, they lift a leg and slam it down, with a ring of dust.
  function addFx(kind, a, b, opts) {
    const f = Object.assign({ kind, a, b, t0: Date.now(), dur: kind === 'death' ? 2600 : kind === 'sit' ? 1300 : 1100, map: S.map && S.map.id }, opts || {});
    S.fx.push(f);
    if (S.fx.length > 12) S.fx.shift();
  }
  function posOf(name) { if (name === S.me) return { x: S.px, y: S.py }; const p = S.npcPos[name]; return p ? { x: p.x, y: p.y } : null; }

  // ---------- death: what is left, by how it happened ----------
  // S.deaths[name] = { how, turn, loc, area, floor, x, y, sure, prov, cast, sprite }. how: crush, smear, melt, choke, still. It is known from
  // the save's status or a plain statement in the story; 'maybe', 'almost' and 'would' do not count.
  const DEAD_RE = /\b(?:dies\b(?! (?:down|laughing|of laughter|a little|inside))|died\b|(?:is|are|lies?|lay|was|were|now|falls?|fell) (?:quite |already |now |stone )?dead\b(?! (?:tired|set|serious|ahead|on|asleep|silent|quiet|center))|lifeless|corpse|no longer (?:alive|breathing)|kill(?:s|ed)\b|perish(?:es|ed)|(?:crush|trampl|squash|squish|grind|ground|smother|chok|suffocat|dissolv|burn|stomp)\w* (?:\w+ ){0,3}?to death|(?:reduced|turned|ground|crushed|mashed|smashed|pressed|squashed) (?:in)?to (?:\w+ ){0,3}?(?:smear|paste|stain|pulp|smudge|splatter|nothing)|(?:nothing|little) (?:remains|is left|left|but|more than)[^.]{0,30}(?:smear|stain|paste|smudge|clothes|clothing|puddle|of)|dissolv(?:es?|ed) (?:completely|entirely|fully|away|to nothing|into nothing)|(?:completely|entirely|fully) dissolv(?:es|ed)|suffocat(?:es|ed)\b|asphyxiat(?:es|ed)|drown(?:s|ed)\b(?! out)|obliterat(?:es|ed)|annihilat(?:es|ed)|vapori[sz](?:es|ed)|pulveri[sz](?:es|ed)|last breath|breathes? \w+ last|heart stops|(?:life|existence) (?:ends?|ended|fades?|faded|leaves|is over|is snuffed out|is extinguished))\b/i;
  const NOT_DEAD = /\b(?:not|never|almost|nearly|barely|could|would|might|may|should|if|unless|until|before|without|threat\w*|risk\w*|fear\w*|afraid|imagin\w*|dream\w*|want\w*|hop(?:e|es|ing)|going to|about to|as (?:if|though)|feels? like|seems?|like|pretend\w*|remember\w*|once)\b|n't\b/i;
  const LETHAL = '(?:kill|crush|trampl|obliterat|annihilat|vapori[sz]|pulveri[sz]|smear|dissolv|suffocat|smother|drown|flatten|squash|squish|grind)(?:s|es|ed|ing)?';
  const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), firstOf = n => n.split(' ')[0];
  function plainSentences(text) { return String(text || '').replace(/<[^>]+>/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/["\u201c][^"\u201d]*["\u201d]/g, ' ').replace(/\u2019/g, "'").replace(/\s+/g, ' ').split(/(?<=[.!?\u2026])\s+/); }
  function howDied(name, text) {
    const t = String(text || '');
    if (/dissolv|melt|acid/i.test(t)) return { how: 'melt' };
    if (/suffocat|smother|asphyxi|chok|drown|strangl|airless|last breath|no longer breathing/i.test(t)) return { how: 'choke' };
    if (/smear|grind|ground|streak|smudge|rubbed|dragged/i.test(t)) return { how: 'smear' };
    if (/crush|stomp|trampl|flatten|squash|squish|paste|pulp|stain|splat|stepp(?:ed|ing) on|underfoot|obliterat|annihilat|pulveri|mashed|smashed/i.test(t)) return { how: 'crush' };
    for (const k in S.stepCool) if (k.endsWith('>' + name) && Date.now() - S.stepCool[k] < 300000) return { how: 'crush' };
    return { how: 'still' };
  }
  function deathWord(r) { return { crush: 'crushed', smear: 'smeared', melt: 'dissolved', choke: 'suffocated', still: 'dead' }[r.how] || 'dead'; }
  function deathsIn(text) {   // who the story says died, each with the words around it
    const names = Array.from(new Set(Object.keys(S.cast).concat(Object.keys(S.deaths), Object.keys(S.deadNow)))), list = names.map(n => esc(firstOf(n))).join('|'), out = {}; let last = null, prev = '';
    const who = w => /^you/i.test(w) ? S.me : names.find(n => firstOf(n).toLowerCase() === w.toLowerCase());
    const N = new RegExp('\\b(you|your' + (list ? '|' + list : '') + ")\\b(?!'s (?!body|life|heart|remains|corpse|lungs|form))", 'gi'), act = new RegExp('\\b' + LETHAL + '\\s+(?:and \\w+ )?(you' + (list ? '|' + list : '') + ")\\b(?!'s)", 'i');
    for (const s of plainSentences(text)) {
      const m = s.match(DEAD_RE), a = s.match(act), seen = Array.from(s.matchAll(N)); let v = null;
      if (m && !NOT_DEAD.test(s.slice(0, m.index))) {
        if (a) v = who(a[1]);
        else { const before = seen.filter(q => q.index < m.index).pop(), after = seen.find(q => q.index >= m.index); v = before ? who(before[1]) : /^\s*(?:she|he|they|it|her|his|their|nothing|little)\b/i.test(s) && last ? last : after ? who(after[1]) : last; }
        if (v) out[v] = ((out[v] || '') + ' ' + prev + ' ' + s).trim();
      }
      if (seen.length) last = who(seen[seen.length - 1][1]) || last; prev = s;
    }
    return out;
  }
  function markDeath(name, d, opts) {
    const c = (opts && opts.cast) || S.cast[name]; if (!c || !S.map) return; const old = S.deaths[name], p = (opts && opts.at) || posOf(name) || (old && { x: old.x, y: old.y }); if (!p) return;
    if (!c.adult) d = { how: 'still' };
    S.deaths[name] = Object.assign({ turn: S.turnNo, loc: S.mapLoc || S.loc, area: S.map.id, floor: S.map.floor || 1, x: p.x, y: p.y, me: name === S.me, sprite: S.sprites[name] || null, cast: plain(Object.assign({}, c, { lookText: String(c.lookText || '').slice(0, 300) })) }, d, { sure: !!(opts && opts.sure), prov: !!(opts && opts.prov) });
    const ks = Object.keys(S.deaths); if (ks.length > 30) delete S.deaths[ks.sort((a, b) => S.deaths[a].turn - S.deaths[b].turn)[0]];
    S.menuSig = ''; T.log('death: ' + name + ' (' + d.how + ')');
  }
  function updateDeaths(story) {
    const said = deathsIn(story), low = plainSentences(story).join(' ');
    for (const n in S.deaths) if (S.deaths[n].prov && !said[n] && !S.deadNow[n]) delete S.deaths[n];   // the map thought so; the story did not
    for (const n in S.deadNow) { const q = S.deadNow[n], was = S.deaths[n]; markDeath(n, was ? { how: was.how } : howDied(n, (said[n] || '') + ' ' + q.status), { cast: q.cast, at: q.at, sure: true }); }
    for (const n in said) if (S.cast[n] && !S.deadNow[n]) { const was = S.deaths[n]; if (was && !was.prov) { was.turn = S.turnNo; continue; } markDeath(n, was ? { how: was.how } : howDied(n, said[n]), { sure: n === S.me && S.meDead }); if (!was) addFx('death', null, n, { at: posOf(n) }); }
    if (S.meDead && S.me && !S.deaths[S.me]) markDeath(S.me, howDied(S.me, low), { sure: true });
    for (const n in S.deaths) { const r = S.deaths[n]; if (r.turn === S.turnNo || S.deadNow[n]) continue;
      const back = n === S.me ? !S.meDead && /\byou\b/i.test(low) : S.cast[n] && (r.sure || new RegExp('\\b' + esc(firstOf(n)) + '\\b').test(low));   // alive again in the save, or the story goes on with them
      if (back || S.turnNo - r.turn > 25 || S.turnNo < r.turn) delete S.deaths[n]; }
    S.deadNow = {};
  }

  // ---------- micro cities ----------
  // Found in the story after each turn, placed on the map where you are, sized by population and the size of its
  // people. Micros can walk in; anyone far bigger than its people can play with it, and the damage stays.
  const CITY_WORDS = /\b(micro[- ]?(?:city|cities|town|towns|village|villages|civilizations?|metropolis|nations?|kingdoms?|settlements?)|microcit(?:y|ies)|micro[- ]?civ\w*|tiny (?:city|town|village|civilization|kingdom|settlement)|(?:dust|speck|inchling)[- ](?:city|town|village|civilization|kingdom|settlement)|civilization container|petri dish civilization|(?:city|town|village|civilization) (?:of|full of) (?:tiny|micro|dust|speck)\w*)\b/i;
  const NAME_A = ['Ash', 'Bright', 'Copper', 'Dew', 'Ember', 'Fern', 'Glass', 'Hollow', 'Iron', 'Lantern', 'Moss', 'Pebble', 'Quill', 'Rust', 'Silt', 'Thistle', 'Velvet', 'Wick', 'Amber', 'Cinder'];
  const NAME_B = ['haven', 'ford', 'spire', 'hollow', 'reach', 'gate', 'vale', 'crest', 'well', 'burgh', 'mere', 'stead', 'fall', 'march'];
  const LANDMARKS = ['the Glass Spire', 'the Thimble Dome', 'the Bottlecap Amphitheater', 'Coin Plaza', 'the Thread Bridge', 'the Needle Tower', 'the Button Cathedral', 'the Dewdrop Reservoir'];
  const KNOWN_FOR = ['its lantern markets', 'its sky-watch towers', 'its seed-grain silos', 'its silk weavers', 'its harbor of dew', 'its clockwork trams', 'its terraced gardens', 'its loud festival bells'];
  const BELIEFS = ['the giants are gods to be appeased', 'the giants are weather, nothing more', 'the giants are a myth told to children of earlier ages', 'the giants are landlords who must be paid in tribute', 'the giants can be reasoned with', 'the sky itself is a giant\'s face'];
  const DISTRICTS = ['Old Quarter', 'Market Row', 'Spire Ward', 'Low Docks', 'Garden Terraces', 'Foundry Ring', 'Bell Hill', 'North Gate', 'Lantern Steps', 'Temple Ward'];
  function parsePop(s) {
    const t = s.toLowerCase().replace(/,/g, '');
    let m = t.match(/(\d+(?:\.\d+)?)\s*(thousand|million|billion|k|m|b)?\s*(?:residents|inhabitants|people|citizens|souls|tiny people|micros|dust people|lives|population)/) || t.match(/population (?:of )?(\d+(?:\.\d+)?)\s*(thousand|million|billion|k|m|b)?/);
    if (m) { const mul = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, b: 1e9 }[m[2]] || 1; return Math.round(parseFloat(m[1]) * mul); }
    if (/\b(millions|metropolis|nation|kingdom|continent)\b/.test(t)) return 2000000;
    if (/\b(thousands)\b/.test(t)) return 20000;
    if (/\bvillage\b/.test(t)) return 2000;
    if (/\btown\b/.test(t)) return 25000;
    if (/\bcivilization\b/.test(t)) return 600000;
    return 120000;
  }
  function parseBand(s) {
    const low = s.toLowerCase();
    for (const b of ['Reduced Dust', 'Dust', 'Speck', 'Inchling', 'Tiny']) if (new RegExp('\\b' + b.toLowerCase() + '\\b').test(low)) return b;
    return 'Dust';
  }
  function cityLore(c) {
    const R = rng(c.seed), pick = a => a[Math.floor(R() * a.length)];
    const ds = DISTRICTS.slice().sort(() => R() - 0.5).slice(0, 3);
    return { landmark: pick(LANDMARKS), known: pick(KNOWN_FOR), belief: pick(BELIEFS), districts: ds, age: 3 + Math.floor(R() * 40) };
  }
  function cityDiameter(c) { return 40 * sOf(c.band) * 8 * Math.sqrt(Math.max(50, c.pop)); }   // world px across
  function detectCities(text) {
    if (!text || !S.map || !S.cur || String(S.cur.area).indexOf('__') === 0) return;
    const sents = text.replace(/\s+/g, ' ').split(/(?<=[.!?\u2026])\s+/);
    for (let i = 0; i < sents.length; i++) {
      if (!CITY_WORDS.test(sents[i])) continue;
      const ctx = sents.slice(Math.max(0, i - 1), i + 2).join(' ');
      let name = null;
      const m1 = ctx.match(/(?:city|town|village|metropolis|civilization|kingdom|settlement) (?:of|called|named|known as) ([A-Z][\w'-]+(?: [A-Z][\w'-]+)?)/) || ctx.match(/([A-Z][\w'-]+(?: [A-Z][\w'-]+)?),? (?:a|the) (?:tiny|micro|dust|speck|little)[\w -]{0,12}(?:city|town|village|civilization|kingdom)/);
      if (m1 && !/^(The|A|An|She|He|They|It|Its|This|That)$/.test(m1[1])) name = m1[1];
      const here = Object.values(S.cities).filter(c => c.loc === S.loc);
      if (name && here.some(c => c.name.toLowerCase() === name.toLowerCase())) continue;
      if (!name && here.some(c => c.area === S.cur.area && (c.unnamed || (c.wild && c.known)))) continue;   // one unnamed city per area
      const seed = hash(S.loc + '|' + (name || S.cur.area) + '|' + i);
      const c = { id: 'c' + seed.toString(36), loc: S.loc, area: S.cur.area, floor: S.cur.floor, name: name || '', unnamed: !name, pop: parsePop(ctx), band: parseBand(ctx), seed, craters: [], damage: 0 };
      if (!c.name) { const R = rng(seed); c.name = NAME_A[Math.floor(R() * NAME_A.length)] + NAME_B[Math.floor(R() * NAME_B.length)]; }
      // set it down a little way from you, on open ground
      const d = cityDiameter(c), ang = rng(seed + 1)() * Math.PI * 2, off = Math.max(d * 0.8, 40 * sOf(S.myBand) * 2);
      const p = openNear(S.px + Math.cos(ang) * off, S.py + Math.sin(ang) * off * 0.6, 'Reduced Dust');
      c.x = p.x; c.y = p.y; c.lore = cityLore(c);
      S.cities[c.id] = c;
      T.log('city: ' + c.name + ', ' + c.pop.toLocaleString() + ' ' + c.band + ' residents, in ' + S.cur.area + ' (' + d.toFixed(2) + ' px across)');
      setHint('A micro city is here: ' + c.name + ' (' + c.pop.toLocaleString() + ' ' + c.band + ' residents).');
    }
  }
  function citiesHere() { const out = []; for (const k in S.cities) { const c = S.cities[k]; if (S.map && c.loc === S.loc && c.area === S.map.id && (c.floor || 1) === (S.map.floor || 1) && (!c.wild || (!S.lifeOff && lifeSeen(c)))) out.push(c); } return out; }
  function cityTag(c, extra) {
    if (c.wild) return wildTag(c, extra);
    const me = S.cast[S.me], L = c.lore;
    return '[Map: the micro city of ' + c.name + ': ' + c.pop.toLocaleString() + ' adult residents, ' + c.band + '-scale; founded ' + L.age + ' generations ago, known for ' + L.known +
      ', its landmark is ' + L.landmark + ', its districts are ' + L.districts.join(', ') + '; its people believe ' + L.belief + '. It is ' + Math.round(c.damage * 100) + '% destroyed.' +
      (me ? ' I am ' + ratioText(sf(me.band) / sf(c.band)) + ' the size of its people.' : '') + (extra ? ' ' + extra : '') + ']';
  }
  // a blow to the city: a crater where it landed, and the damage adds up
  function hurtCity(c, wx, wy, r, why) {
    const d = cityDiameter(c), nx = (wx - c.x) / (d / 2), ny = (wy - c.y) / (d / 2), nr = r / (d / 2);
    c.craters.push([+nx.toFixed(3), +ny.toFixed(3), +Math.min(2, nr).toFixed(3)]); if (c.craters.length > 60) c.craters.shift();
    c.damage = Math.min(1, c.damage + Math.min(0.6, nr * nr * 0.9 + 0.02));
    const cm = S.maps['__city|' + c.id + '|1']; if (cm) { cm.ground = null; cm.tall = null; applyCraters(cm, c); }
    if (why) T.log('city ' + c.name + ': ' + why + ' (' + Math.round(c.damage * 100) + '% destroyed)');
  }
  // The city, from inside: resident-scale streets, blocks, a plaza, parks, a wall with gates.
  function buildCity(m, R) {
    const c = S.cities[m.id.split('|')[1]]; if (!c) { m.w = 40; m.h = 30; m.grid = newGrid(40, 30, 'plaza'); m.name = 'a lost city'; return; }
    const d = cityDiameter(c), tile = sOf(c.band) * TILE, n = c.wild ? 110 : Math.max(70, Math.min(230, Math.round(d / tile)));
    m.w = n; m.h = Math.round(n * 0.8); m.tile = d / n; m.name = c.name; m.theme = 'city'; m.floors = 1; m.city = c.id;
    const g = m.grid = newGrid(m.w, m.h, 'outside'), cx = m.w / 2, cy = m.h / 2, rx = m.w / 2 - 2, ry = m.h / 2 - 2;
    const inside = (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
    if (c.wild) { buildWild(m, c, R, inside); return; }
    const tall = c.pop > 1e6 ? 4 : c.pop > 1e5 ? 3 : c.pop > 1e4 ? 2 : 1, blk = 7 + (R() * 4 | 0), road = c.pop > 1e5 ? 3 : 2;
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      if (!inside(x, y)) continue;
      const bx = (x % (blk + road)), by = (y % (blk + road));
      if (bx >= blk || by >= blk) { g[y][x] = 'road'; continue; }
      const id = Math.floor(x / (blk + road)) * 97 + Math.floor(y / (blk + road)), r = rng(c.seed + id)();
      g[y][x] = r < 0.12 ? 'grass' : (bx === 0 || by === 0 || bx === blk - 1 || by === blk - 1) ? 'walkway' : 'bld';
      if (g[y][x] === 'grass' && rng(hash(x + ',' + y))() < 0.15) g[y][x] = 'tree';
    }
    // the edge: a wall with four gates out
    for (let y = 1; y < m.h - 1; y++) for (let x = 1; x < m.w - 1; x++) if (inside(x, y) && (!inside(x + 1, y) || !inside(x - 1, y) || !inside(x, y + 1) || !inside(x, y - 1))) g[y][x] = 'citywall';
    // the plaza and its landmark
    blob(g, cx, cy, blk * 1.2, blk, 'plaza', R); g[Math.round(cy)][Math.round(cx)] = 'monument';
    m.labels.push({ x: cx, y: cy - 2.2, text: c.lore.landmark });
    // districts
    c.lore.districts.forEach((dn, i) => { const a = i * 2.1 + 0.6; m.labels.push({ x: cx + Math.cos(a) * rx * 0.55, y: cy + Math.sin(a) * ry * 0.55, text: dn }); });
    m.labels.push({ x: cx, y: 3, text: c.name + ' (' + c.pop.toLocaleString() + ')' });
    for (const [gx, gy] of [[cx, 1], [cx, m.h - 2], [1, cy], [m.w - 2, cy]]) {
      const x = Math.round(gx) - 1, y = Math.round(gy) - 1;
      for (let yy = Math.min(y, Math.round(cy)); yy <= Math.max(y + 2, Math.round(cy)); yy++) for (let xx = x; xx < x + 3; xx++) if (g[yy] && (g[yy][xx] === 'citywall' || g[yy][xx] === 'outside') && Math.abs(yy - y) < 4) g[yy][xx] = 'road';
      rect(g, x, y, 3, 3, 'exit'); m.links.push({ x, y, w: 3, h: 3, to: { area: '__cityexit', floor: 1 }, label: 'Out of the city gate', kind: 'exit' });
    }
    m.bldH = tall; m.crowd = [];
    const nCrowd = Math.min(140, 30 + Math.round(Math.sqrt(c.pop) * 0.3));
    for (let i = 0; i < nCrowd; i++) { const p = openNearIn(m, (2 + R() * (m.w - 4)) * m.tile, (2 + R() * (m.h - 4)) * m.tile); m.crowd.push({ x: p.x, y: p.y, vx: 0, vy: 0, t: 0, hue: Math.floor(R() * 360) }); }
    applyCraters(m, c);
  }
  function buildWild(m, c, R, inside) {   // a camp, village or port: huts, lanes, a fire, gardens; docks on the water
    const g = m.grid, cx = m.w >> 1, cy = m.h >> 1, port = c.kind === 'port', wy = Math.floor(m.h * 0.66);
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (inside(x, y)) g[y][x] = port && y > wy + Math.sin(x * 0.2) * 1.5 ? 'shallow' : 'grass';
    for (let x = 1; x < m.w - 1; x++) for (let y = cy - 1; y <= cy + 1; y++) if (inside(x, y)) g[y][x] = 'road';
    for (let y = 1; y < m.h - 1; y++) for (let x = cx - 1; x <= cx + 1; x++) if (inside(x, y)) g[y][x] = g[y][x] === 'shallow' ? 'deck' : 'road';
    blob(g, cx, cy, 6, 5, 'plaza', R); g[cy][cx] = 'monument';
    const huts = Math.min(260, Math.max(8, Math.round(Math.sqrt(c.pop) * 16)));
    for (let i = 0; i < huts; i++) { const a = R() * Math.PI * 2, d = 0.16 + 0.7 * Math.sqrt(R()), x = Math.round(cx + Math.cos(a) * d * m.w / 2), y = Math.round(cy + Math.sin(a) * d * m.h / 2); let ok = true; for (let j = -1; j < 3; j++) for (let k = -1; k < 4; k++) if (!g[y + j] || g[y + j][x + k] !== 'grass') ok = false; if (ok) { rect(g, x, y, 3, 2, 'bld'); if (R() < 0.35) rect(g, x, y - 1, 2, 1, 'flower'); } }
    scatter(g, m.w, m.h, Math.round(m.w * 0.4), 'tree', R, ['grass']);
    if (port) for (let x = 12; x < m.w - 10; x += 14) { for (let y = wy - 2; y < wy + 12; y++) for (let k = 0; k < 3; k++) if (g[y] && (g[y][x + k] === 'shallow' || g[y][x + k] === 'grass')) g[y][x + k] = 'deck'; if (x > cx - 30 && x < cx - 14 && inside(x + 1, wy + 13)) m.labels.push({ x: x + 1.5, y: wy + 13, text: 'dock' }); }
    m.labels.push({ x: cx, y: cy - 3, text: c.lore.landmark.replace(/^the |^/, 'the ') }); m.labels.push({ x: cx, y: 5, text: c.name + ' (' + c.pop.toLocaleString() + ')' });
    for (const [x, y] of [[cx - 1, 1], [cx - 1, m.h - 4], [1, cy - 1], [m.w - 4, cy - 1]]) { rect(g, x, y, 3, 3, 'exit'); m.links.push({ x, y, w: 3, h: 3, to: { area: '__cityexit', floor: 1 }, label: 'Out of ' + c.name, kind: 'exit' }); }
    m.bldH = 1; m.crowd = []; const n = Math.min(80, c.pop), ok = []; for (let y = 1; y < m.h; y++) for (let x = 1; x < m.w; x++) if (/^(road|plaza|grass|deck)$/.test(g[y] && g[y][x])) ok.push([x, y]);
    for (let i = 0; i < n; i++) { const p = ok[Math.floor(R() * ok.length)]; m.crowd.push({ x: (p[0] + 0.5) * m.tile, y: (p[1] + 0.5) * m.tile, vx: 0, vy: 0, t: 0, hue: Math.floor(R() * 360) }); }
    applyCraters(m, c);
  }
  function openNearIn(m, x, y) { const keep = S.map; S.map = m; const p = openNear(x, y, 'Reduced Dust'); S.map = keep; return p; }
  function applyCraters(m, c) {
    for (const k of c.craters) {
      const kx = m.w / 2 + k[0] * (m.w / 2), ky = m.h / 2 + k[1] * (m.h / 2), kr = Math.max(1.5, k[2] * m.w / 2);
      for (let y = Math.floor(ky - kr); y <= ky + kr; y++) for (let x = Math.floor(kx - kr); x <= kx + kr; x++) {
        if (!m.grid[y] || m.grid[y][x] === undefined || m.grid[y][x] === 'exit' || m.grid[y][x] === 'outside') continue;
        const dd = Math.hypot(x - kx, y - ky) / kr; if (dd <= 1) m.grid[y][x] = dd < 0.45 ? 'crater' : 'rubble';
      }
    }
  }
  function tickCrowd(m, dt) {
    if (!m.crowd) return; const v = 0.5 * sOf(crowdBand(m)) * dt;
    for (const p of m.crowd) {
      p.t -= dt; if (p.t <= 0) { const r = Math.random(); p.t = 30 + Math.random() * 120; p.vx = r < 0.25 ? v : r < 0.5 ? -v : 0; p.vy = r >= 0.5 && r < 0.75 ? v : r >= 0.75 ? -v : 0; }
      const nx = p.x + p.vx, ny = p.y + p.vy, t = tileAtM(m, nx, ny);
      if (t === 'road' || t === 'walkway' || t === 'plaza' || t === 'grass' || t === 'rubble' || (t === 'deck' && (m.ship || m.city)) || (m.ship && (t === 'floor' || t === 'carpet' || t === 'tilefloor' || t === 'door'))) { p.x = nx; p.y = ny; } else p.t = 0;
    }
  }
  // What you can do near a city: walk in if you are small enough; play with it if you are far bigger than its people.
  function cityNear() {
    if (!S.map || !S.me || !S.cast[S.me]) return null;
    let best = null;
    for (const c of citiesHere()) { const r = cityDiameter(c) / 2, d = Math.hypot(c.x - S.px, c.y - S.py) - r; if (d <= reach() + 8 * sOf(S.myBand) && (!best || d < best.d)) best = { c, d }; }
    return best && best.c;
  }
  function cityActions(c) {
    const me = S.cast[S.me], ratio = sf(me.band) / sf(c.band), nm = cityNoun(c), a = [];
    if (ratio < stepRatio()) { a.push(['Enter ' + c.name, 'I enter ' + nm + '.', 'enter']); a.push(['Look around', 'I look around ' + nm + '.']); a.push(['Meet someone', 'I strike up a conversation with someone at the edge of ' + nm + '.', 'meet']); return a; }
    a.push(['Pick one out', 'I look for one face among the people of ' + nm + ' and speak to them.', 'meet']);
    a.push(['Demand tribute', 'I demand tribute from ' + nm + '.']);
    a.push(['Peer into the streets', 'I crouch down and peer into the streets of ' + nm + '.']);
    a.push(['Knock over a tower', 'I flick over one of the towers of ' + nm + ' with a finger.', 'hurt:0.06']);
    a.push(['Pick up a block', 'I scoop up a city block of ' + nm + ' in my hand.', 'hurt:0.1']);
    if (stompOn()) { a.push(['Stomp a district', 'I stomp down on a district of ' + nm + '.', 'stomp:0.18']); a.push(['Sit on it', 'I sit down on ' + nm + '.', 'sit:0.4']); a.push(['Lie on it', 'I lie down on top of ' + nm + '.', 'sit:0.7']); a.push(['Wipe it out', 'I set about wiping ' + nm + ' off the map entirely.', 'hurt:1']); }
    a.push(['Keep it', 'I claim ' + nm + ' as my own and pen it in.']);
    return a;
  }
  async function doCityAction(c, label, text, kind) {
    if (kind === 'enter') { await enterCity(c, text); return; }
    if (kind === 'meet') { if (c.wild) learn(c); queue(cityTag(c), c.name + '.'); introduce(meetResident(c)); await fill(text); drawMenu(); return; }
    if (kind) {
      const [k, amt] = kind.split(':'), r = cityDiameter(c) / 2 * Math.sqrt(+amt || 0.05);
      const R = rng(Date.now() & 0xffff), a = R() * Math.PI * 2, rr = cityDiameter(c) / 2 * R() * 0.6, x = c.x + Math.cos(a) * rr, y = c.y + Math.sin(a) * rr * 0.8;
      if (k === 'stomp' || k === 'sit') addFx(k, S.me, null, { at: { x, y }, band: c.band, what: label + ': ' + c.name });
      hurtCity(c, x, y, r, label);
    }
    queue(cityTag(c, label + '.'), label + ': ' + c.name + '.');
    await fill(text); S.menuSig = ''; drawMenu();
  }
  async function enterCity(c, text) {
    if (c.wild) learn(c);
    S.cityReturn = { area: S.cur.area, floor: S.cur.floor, px: S.px, py: S.py };
    S.outer = { map: S.map, npcPos: S.npcPos }; S.npcPos = {};
    S.cur = { area: '__city|' + c.id, floor: 1 }; S.map = getMap(S.cur);
    const gate = S.map.links[0]; if (gate) { const p = openNear((gate.x + 1.5) * S.map.tile, (gate.y + 1.5) * S.map.tile, S.myBand); S.px = p.x; S.py = p.y; }
    S.atLink = null; S.menuSig = ''; drawBar(); drawMenu();
    queue(cityTag(c, 'I walk in through one of its gates.'), 'You enter ' + c.name + '. Its streets are at your scale.');
    await fill(text);
  }
  // steps on a city: anyone far bigger than its people who walks across it
  function cityStepCheck(a) {
    for (const c of citiesHere()) {
      if (sf(a.band) / sf(c.band) < stepRatio()) continue;
      const d = cityDiameter(c) / 2, foot = 5 * a.s; if (Math.hypot(a.x - c.x, (a.y - c.y) / 0.8) > d + foot) continue;
      if (c.wild && !a.me && Math.hypot(c.x - S.px, c.y - S.py) > 400 * 16 * sOf(S.myBand) + d) continue;   // far off: nobody here sees it
      const key = a.name + '>city' + c.id, now = Date.now(); if (S.stepCool[key] && now - S.stepCool[key] < 4000) continue; S.stepCool[key] = now;
      hurtCity(c, a.x, a.y, foot, a.name + ' stepped on it'); addFx('stomp', a.name, null, { at: { x: a.x, y: a.y } });
      queue(cityTag(c, (a.me ? 'I' : a.name) + ' stepped into it while walking, crushing a swath of it underfoot.'), (a.me ? 'You' : a.name) + ' stepped on ' + c.name + '.');
    }
  }

  // ---------- the Micro Source World: a continent of one size of people, in an endless sea ----------
  const CONTINENT_BAND = { aethros: 'Reduced Dust', morven: 'Dust', tessin: 'Speck', verath: 'Inchling' };
  function isContinentLoc() { const L = DATA.locations[S.loc]; return !!L && (L.region === 'Micro Source Continents' || /\bcontinent\b/i.test(L.name || '')); }
  function continentBand() { const n = String(((DATA.locations[S.loc] || {}).name) || S.loc).toLowerCase(); for (const k in CONTINENT_BAND) if (n.indexOf(k) >= 0) return CONTINENT_BAND[k]; return parseBand(locText()); }
  function buildContinent(m, R) {
    const L = DATA.locations[S.loc] || { name: S.loc }, band = continentBand();
    m.w = 240; m.h = 160; m.tile = 18; m.name = L.name; m.theme = 'continent'; m.floors = 1;
    const g = m.grid = newGrid(m.w, m.h, 'deep'), cx = m.w / 2, cy = m.h / 2;
    const n1 = R() * 9, n2 = R() * 9, n3 = R() * 9;
    const land = (x, y) => { const dx = (x - cx) / (m.w * 0.44), dy = (y - cy) / (m.h * 0.42); return 1 - (dx * dx + dy * dy) + 0.22 * Math.sin(x * 0.07 + n1) * Math.cos(y * 0.09 + n2) + 0.12 * Math.sin(x * 0.19 + y * 0.13 + n3); };
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { const v = land(x, y); g[y][x] = v > 0.22 ? 'grass' : v > 0.17 ? 'sand' : v > 0.05 ? 'shallow' : 'deep'; }
    // mountain ranges, with snow on the peaks
    const ranges = [];
    for (let r = 0; r < 3; r++) { let x = cx + (R() - 0.5) * m.w * 0.5, y = cy + (R() - 0.5) * m.h * 0.5, a = R() * Math.PI * 2; const pts = [];
      for (let i = 0; i < 40; i++) { a += (R() - 0.5) * 0.5; x += Math.cos(a) * 1.6; y += Math.sin(a) * 1.2; if (g[Math.round(y)] && g[Math.round(y)][Math.round(x)] === 'grass') { blob(g, x, y, 2 + R() * 2, 1.5 + R() * 1.5, 'mountain', R, ['grass']); if (R() < 0.35) g[Math.round(y)][Math.round(x)] = 'snow'; pts.push([x, y]); } }
      if (pts.length) ranges.push(pts[pts.length >> 1]); }
    const rangeNames = ['the Greyspine', 'the Ashen Teeth', 'the Long Wall', 'the Crown Peaks', 'the Silent Ridges'];
    ranges.forEach((p, i) => m.labels.push({ x: p[0], y: p[1] - 2, text: rangeNames[(i + (R() * 5 | 0)) % 5] }));
    // rivers from the mountains to the sea
    for (const p of ranges) { let x = p[0], y = p[1]; for (let i = 0; i < 160; i++) { const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1; x += dx / d * 0.9 + (R() - 0.5) * 0.9; y += dy / d * 0.7 + (R() - 0.5) * 0.9;
      const X = Math.round(x), Y = Math.round(y); if (!g[Y] || g[Y][X] === undefined || g[Y][X] === 'shallow' || g[Y][X] === 'deep') break; if (g[Y][X] !== 'snow') g[Y][X] = 'river'; } }
    // forests and farmland
    for (let i = 0; i < 24; i++) blob(g, 10 + R() * (m.w - 20), 10 + R() * (m.h - 20), 3 + R() * 7, 2 + R() * 5, 'forest', R, ['grass']);
    // cities, sized to the size of this continent's people
    const counts = { 'Reduced Dust': 14, Dust: 12, Speck: 18, Inchling: 16 }[band] || 12, pops = { 'Reduced Dust': [2e5, 8e6], Dust: [4e4, 6e5], Speck: [400, 1.2e4], Inchling: [150, 4e3] }[band] || [1e4, 2e5];
    const placed = [];
    for (let i = 0, tries = 0; placed.length < counts && tries < 2000; tries++) {
      const x = 8 + R() * (m.w - 16), y = 8 + R() * (m.h - 16); if (g[Math.round(y)][Math.round(x)] !== 'grass') continue;
      if (placed.some(p => Math.hypot(p[0] - x, p[1] - y) < 12)) continue; placed.push([x, y]);
    }
    // roads between neighbouring cities, bridges over rivers
    for (let i = 1; i < placed.length; i++) { let j = 0, bd = 1e9; for (let k = 0; k < i; k++) { const d = Math.hypot(placed[k][0] - placed[i][0], placed[k][1] - placed[i][1]); if (d < bd) { bd = d; j = k; } }
      let x = placed[i][0], y = placed[i][1]; const tx = placed[j][0], ty = placed[j][1];
      for (let s = 0; s < 400 && (Math.abs(x - tx) > 0.6 || Math.abs(y - ty) > 0.6); s++) { const d = Math.hypot(tx - x, ty - y); x += (tx - x) / d * 0.6; y += (ty - y) / d * 0.6; const X = Math.round(x), Y = Math.round(y), t = g[Y][X];
        g[Y][X] = t === 'river' ? 'deck' : (t === 'shallow' || t === 'deep') ? t : t === 'mountain' || t === 'snow' ? 'path' : 'road'; } }
    for (const p of placed) blob(g, p[0], p[1], 5, 3.5, 'field', R, ['grass', 'forest']);
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (g[y][x] === 'forest' && R() < 0.4) g[y][x] = 'tree';
    m.labels.push({ x: cx, y: 4, text: L.name + ' - home of ' + band + '-sized people' }); m.labels.push({ x: 8, y: 6, text: 'the endless sea' });
    // put its cities on the map (once per visit: the continent recovers between visits)
    const ts = m.tile;
    placed.forEach((p, i) => {
      const seed = hash(S.loc + '|city|' + i), RR = rng(seed), cap = i === 0;
      const pop = Math.round(cap ? pops[1] * (0.7 + RR() * 0.3) : pops[0] + (pops[1] - pops[0]) * RR() * RR());
      const id = 'k' + seed.toString(36);
      if (!S.cities[id]) { const c = { id, loc: S.loc, area: m.id, floor: 1, name: NAME_A[Math.floor(RR() * NAME_A.length)] + NAME_B[Math.floor(RR() * NAME_B.length)], pop, band, seed, craters: [], damage: 0, x: p[0] * ts, y: p[1] * ts, capital: cap };
        c.lore = cityLore(c); if (cap) c.lore.known = 'being the seat of the ' + ({ 'Reduced Dust': 'oldest empire', Dust: 'national government', Speck: 'village council', Inchling: 'highland guilds' }[band] || 'realm'); S.cities[id] = c; }
    });
  }
  // A visit ends when you leave; coming back, the continent has recovered: every visit is first contact.
  function continentRecover(locId) { for (const k in S.cities) { const c = S.cities[k]; if (c.loc === locId && k[0] === 'k') { c.craters = []; c.damage = 0; } } }

  // ---------- portals: rifts to the Micro Source World ----------
  // The world's two natural rifts (Stone Circle, Granite Overlook), rifts a Kyrennei device opens, rifts the story
  // opens, and on a continent the way back (Rift Return). Each is an oval of deep purple with hot pink swirls,
  // floating up and down. Standing by one: travel to the Reduced Dust, Dust, Speck or Inchling continent.
  const CONTINENTS = [['Aethros Continent', 'Reduced Dust'], ['Morven Continent', 'Dust'], ['Tessin Continent', 'Speck'], ['Verath Continent', 'Inchling']];
  const NATURAL_RIFTS = { 'Stone Circle': 'between the central stones', 'Granite Overlook': 'at the cliff edge' };
  // the three places your world says sell Kyrennei devices and run excursions: a device rift stands in the shop's area
  const RIFT_VENDORS = { 'Beach': ['colossal_coastal_exchange', 'the Colossal Coastal Exchange'], 'Moncton Research Laboratory': ['reception_and_intake', 'the lab'], 'Micro-Scale Pet Market': [null, 'the market'] };
  function isVendorLoc() { const L = DATA.locations[S.loc]; return !!RIFT_VENDORS[L ? L.name : S.loc]; }
  function ph(p) { return p.fit ? Math.max(p.h, 40 * sOf(S.myBand) * 1.6) : p.h; }   // the world's own rifts grow to fit whoever uses them
  const PORTAL_RE = /\b(portal|rift|dimensional (?:gate|tear|door|passage))s?\b/i, OPEN_RE = /\b(opens?|opened|opening|glow\w*|hum\w*|shimmer\w*|swirl\w*|ripples?|pulses?|pulsing|waits?|waiting|stands? open|step\w* (?:into|through)|enter\w*|walks? (?:into|through)|dives? (?:into|through)|pass\w* through|leads? to|tears? open|appears?|shimmers?|forms?|activat\w*|yawns?|splits? open|flickers? (?:to life|open)|rips? open|crackles?)\b/i;
  function portalsHere() { return S.portals.filter(p => S.map && p.loc === S.loc && p.area === S.map.id && (p.floor || 1) === (S.map.floor || 1) && (!p.until || S.turnNo <= p.until)); }
  function addPortal(kind, x, y, h, opts) {
    const p = Object.assign({ id: 'p' + hash(kind + S.loc + x.toFixed(2) + S.turnNo).toString(36), kind, loc: S.loc, area: S.map.id, floor: S.map.floor || 1, x, y, h }, opts || {});
    S.portals.push(p); if (S.portals.length > 40) S.portals.shift();
    T.log('portal: ' + kind + ' in ' + S.loc + ' / ' + S.map.id); return p;
  }
  function ensurePortals() {
    if (!S.map || !S.cur || /^__(body|city)\||vent/.test(String(S.map.id)) || isWaterId(S.map.id)) return;
    const L = DATA.locations[S.loc], name = L ? L.name : S.loc, ts = TSZ(S.map);
    if (NATURAL_RIFTS[name] && !S.portals.some(p => p.loc === S.loc && p.kind === 'natural')) {
      const c = openNear(S.map.w * ts / 2, S.map.h * ts / 2, 'Medium'), p = addPortal('natural', c.x, c.y, 40 * 3.2, { where: NATURAL_RIFTS[name], fit: true });
      if (name === 'Stone Circle') { const tx = Math.floor(c.x / ts), ty = Math.floor(c.y / ts);   // the standing stones around it
        for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, X = Math.round(tx + Math.cos(a) * 9), Y = Math.round(ty + Math.sin(a) * 6.5); if (S.map.grid[Y] && S.map.grid[Y][X] !== undefined) S.map.grid[Y][X] = 'standing'; }
        S.map.ground = null; S.map.tall = null; }
    }
    const V = RIFT_VENDORS[name];
    if (V && (!V[0] || S.map.id === V[0] || !(L && L.areas && L.areas.indexOf(V[0]) >= 0)) && !S.portals.some(p => p.loc === S.loc && p.area === S.map.id && p.kind === 'vendor')) {
      const c = openNear(S.map.w * ts / 2 + 40 * 4, S.map.h * ts / 2, 'Medium'); addPortal('vendor', c.x, c.y, 40 * 3.2, { where: 'at ' + V[1], fit: true });
    }
    if (isContinentLoc() && !S.portals.some(p => p.loc === S.loc && p.kind === 'return')) {   // where you came through, the way back
      const q = openNear(S.px + 40 * Math.max(1, sOf(S.myBand)) * 1.2, S.py, 'Medium'); addPortal('return', q.x, q.y, 40 * Math.max(3.2, sOf(S.myBand) * 1.6), { back: S.riftFrom || 'Stone Circle' });
    }
  }
  function detectPortals(text) {
    if (!text || !S.map || /^__(body|city)\|/.test(String(S.map.id))) return;
    const sents = text.replace(/\s+/g, ' ').split(/(?<=[.!?\u2026])\s+/);
    const vendor = isVendorLoc();
    for (const s of sents) {
      if (!PORTAL_RE.test(s) || !(OPEN_RE.test(s) || vendor)) continue;   // where devices are sold, any talk of a rift brings one
      if (portalsHere().some(p => p.kind !== 'return')) return;   // one is already open here
      let who = null; for (const n of Object.keys(S.npcPos)) if (S.cast[n] && new RegExp('\\b' + n.split(' ')[0] + '\\b').test(s)) { who = n; break; }
      openRiftBy(who, vendor || /device|kyrennei|machine|generator/i.test(s) ? 'device' : 'story', s); return;
    }
  }
  function openRiftBy(who, kind, why) {
    const at = who ? S.npcPos[who] : { x: S.px, y: S.py }, s0 = who ? sOf(S.cast[who].band) : sOf(S.myBand);
    const q = openNear(at.x + 40 * Math.max(1, s0) * 1.4, at.y, 'Medium');
    addPortal(kind, q.x, q.y, 40 * Math.max(3.2, s0 * 1.6), { until: S.turnNo + 3 }); T.log('rift opened by ' + (who || 'you') + ': ' + String(why).slice(0, 90));
    setHint('A rift has opened nearby.'); S.menuSig = '';
  }
  function portalsFromLine(text) {   // the player says they go through or open one: have it there to walk to
    if (!text || !S.map || /^__(body|city)\|/.test(String(S.map.id)) || !PORTAL_RE.test(text)) return;
    if (!(OPEN_RE.test(text) || /\b(go|use|take|head|jump|hop|walk|step|climb|enter|open|activate)\b/i.test(text) || isVendorLoc())) return;
    if (portalsHere().some(p => p.kind !== 'return')) return;
    openRiftBy(null, isVendorLoc() || hasRiftDevice() || /device|kyrennei/i.test(text) ? 'device' : 'story', text);
  }
  function portalNear() {
    let best = null; for (const p of portalsHere()) { const d = Math.hypot(p.x - S.px, (p.y - S.py) / 0.6) - ph(p) * 0.35; if (d <= reach() + 10 * sOf(S.myBand) && (!best || d < best.d)) best = { p, d }; }
    return best && best.p;
  }
  function hasRiftDevice() { return (S.myItems || []).some(n => /kyrennei dimensional rift device/i.test(n)); }
  async function openDeviceRift() {
    const q = openNear(S.px + 40 * Math.max(1, sOf(S.myBand)) * 1.4, S.py, 'Medium');
    addPortal('device', q.x, q.y, 40 * Math.max(2.4, sOf(S.myBand) * 1.5), { until: S.turnNo + 3 });
    S.menuSig = ''; drawMenu(); await fill('I activate my Kyrennei Dimensional Rift Device and a rift tears open beside me.');
  }
  function portalActions(p) {
    const here = (DATA.locations[S.loc] || {}).name || S.loc, a = [];
    for (const [loc, band] of CONTINENTS) if (loc !== here) a.push(['To ' + loc.replace(' Continent', '') + ' (' + band + ')', loc, band]);
    if (p.kind === 'return' || isContinentLoc()) a.push(['Rift Return to ' + (p.back || S.riftFrom || 'where I came from'), '__return', null]);
    return a;
  }
  async function usePortal(p, dest, band) {
    const here = (DATA.locations[S.loc] || {}).name || S.loc;
    if (dest === '__return') {
      const back = p.back || S.riftFrom || 'Stone Circle';
      queue('[Map: I use Rift Return at the rift on ' + here + ' to go back to ' + back + '.]', 'Rift Return.');
      await fill('I use Rift Return to go back through the rift to ' + back + '.'); return;
    }
    if (!isContinentLoc()) S.riftFrom = here;
    queue('[Map: I step through the rift' + (p.where ? ' ' + p.where : '') + ' at ' + here + ' to ' + dest + ', a ' + band + '-scale continent of the Micro Source World.]', 'Through the rift to ' + dest + '.');
    await fill('I step through the rift to ' + dest + ', the continent of ' + band + '-sized people.');
    setHint('The map follows when the story takes you through.');
  }

  // ---------- replays: every action camera moment, kept in the phone to watch when you like ----------
  const plain = o => JSON.parse(JSON.stringify(o));

  // ---------- test mode: pilot any size, without touching the story ----------
  // Turning it on sets your real place aside and works on copies. Nothing is typed into the action box, saved, or written to the
  // game's save while it is on; turning it off, sending a line or a new turn puts everything back exactly as it was.
  const DEV_KEYS = ['cast', 'sprites', 'myBand', 'npcPos', 'px', 'py', 'dir', 'cur', 'loc', 'area', 'saveArea', 'mapLoc', 'map', 'maps', 'outer', 'bodyReturn', 'cityReturn', 'shipReturn', 'aboard', 'riding', 'squat', 'myPose', 'pose', 'layer', 'zoomOut', 'events', 'stepCool', 'cities', 'found', 'mark', 'combat', 'combatPend', 'combatNotes', 'combatLog', 'phoneLog', 'phoneBands', 'portals', 'riftFrom', 'fx', 'dead', 'deadNow', 'deaths', 'meDead', 'knownBoats', 'sunk', 'searched', 'act', 'met', 'gone', 'pending', 'guest', 'revealed', 'bases', 'atLink', 'onLink', 'photos', 'focus', 'muted', 'sentNotes'];
  const DEV_BUDDY = 'Test Partner';
  function devBands() { return Object.keys(DATA.sizeBands || {}).sort((a, b) => sf(a) - sf(b)); }
  function devDefaults() { return { band: S.myBand, gender: 'Female', species: '', bBand: 'Medium', bGender: 'Male', bSpecies: 'Wolf', death: 'crush' }; }
  function devOn() {
    if (S.dev) return true; if (!S.loaded || !S.me || !S.cast[S.me] || !S.map) { setHint('Play a turn first, then test mode can start from where you are.'); return false; }
    const keep = {}; for (const k of DEV_KEYS) keep[k] = S[k];
    for (const k of DEV_KEYS) if (k !== 'map' && k !== 'maps' && k !== 'outer' && k !== 'bases' && S[k] && typeof S[k] === 'object') S[k] = plain(S[k]);   // work on copies
    S.dev = { keep }; S.maps = {}; S.bases = {}; S.outer = null; S.riding = null; S.events = [];
    if (parseBody(S.cur.area)) { S.cur = { area: startArea(), floor: 1 }; S.bodyReturn = null; }
    S.map = getMap(S.cur); S.npcPos = {}; syncActors(); return true;
  }
  function devOff(quiet) {
    if (!S.dev) return; const keep = S.dev.keep; S.dev = null; for (const k of DEV_KEYS) S[k] = keep[k];
    for (const k in spriteCache) delete spriteCache[k]; S.keys = {}; S.menuSig = ''; drawBar(); drawMenu(); drawPhone(); drawDev(); if (!quiet) setHint('Test mode is off. You are back where you were, as yourself.');
  }
  function devPerson(base, o) { return Object.assign({}, base, { band: o.band, bandFrom: 'test mode', gender: o.gender.toLowerCase(), lookText: '' }, o.species ? { species: o.species, speciesFrom: 'test mode' } : {}); }
  function devApply() {   // become the character set up in the panel
    if (!devOn()) return; const d = S.devSet, was = S.dev.keep.cast[S.me], c = devPerson(was, d); S.cast[S.me] = c; S.myBand = c.band;
    delete S.deaths[S.me]; S.squat = null; S.fx = []; for (const k in spriteCache) delete spriteCache[k];
    S.maps = {}; S.fit = {}; S.map = getMap(S.cur); if (parseBody(S.cur.area)) arrive(null); else { syncActors(); const p = blockedFor(S.myBand, S.px, S.py) ? openNear(S.px, S.py, S.myBand) : null; if (p) { S.px = p.x; S.py = p.y; } }
    devDone('You are now a ' + c.band + ' ' + c.gender + (d.species ? ' ' + d.species : '') + '.');
  }
  function devBuddy() {   // someone of any size, right next to you
    if (!devOn()) return; const d = S.devSet; if (parseBody(S.cur.area)) takeOff(); const base = { band: 'Medium', species: 'Wolf', clothes: ['T-Shirt', 'Jeans'], wear: {}, look: null, area: null, isMe: false, adult: true, sec: 'npcs', key: DEV_BUDDY };
    S.cast[DEV_BUDDY] = devPerson(base, { band: d.bBand, gender: d.bGender, species: d.bSpecies }); S.sprites[DEV_BUDDY] = { seed: (Math.random() * 4294967296) >>> 0 }; S.guest[DEV_BUDDY] = S.cur.area + '|' + S.cur.floor;
    delete S.deaths[DEV_BUDDY]; const big = Math.max(sOf(d.bBand), sOf(S.myBand)), p = openNear(S.px + 9 * big, S.py + 1.5 * big, d.bBand);
    S.npcPos[DEV_BUDDY] = { x: p.x, y: p.y, ax: p.x, ay: p.y, dir: 0, t: 1e9, vx: 0, vy: 0, area: S.map.id, moved: false }; S.pose[DEV_BUDDY] = { pose: 'stand', then: 'stand' };
    devDone('a ' + d.bBand + ' ' + d.bGender.toLowerCase() + ' ' + d.bSpecies + ' stands next to you.');
  }
  function devDone(t) { S.menuSig = ''; drawBar(); drawMenu(); drawPhone(); drawDev(); setHint('Test mode: ' + t); if (S.canvas) S.canvas.focus(); saveSettings(); }
  function takeOff() { const r = S.bodyReturn || { area: startArea(), floor: 1 }; S.cur = { area: r.area, floor: r.floor || 1 }; S.map = getMap(S.cur); S.outer = null; S.bodyReturn = null; S.npcPos = {}; if (typeof r.px === 'number') { S.px = r.px; S.py = r.py; } else arrive(null); syncActors(); }
  function devTarget() { const b = S.cur && parseBody(S.cur.area); if (b && S.cast[b.host]) return b.host; if (S.cast[DEV_BUDDY]) return DEV_BUDDY; return Object.keys(S.npcPos).find(n => S.cast[n]) || null; }
  function devGo(loc, area) {
    if (!devOn() || !DATA.locations[loc]) return; const L = DATA.locations[loc]; S.loc = S.mapLoc = loc; S.area = area || L.entry || (L.areas || [])[0] || null; S.saveArea = S.area; S.maps = {}; S.fit = {}; S.map = null; S.outer = null; S.bodyReturn = null; S.aboard = null; S.npcPos = {};
    S.cur = { area: startArea(), floor: 1 }; S.map = getMap(S.cur); if (S.cast[DEV_BUDDY]) S.guest[DEV_BUDDY] = S.cur.area + '|' + S.cur.floor; syncActors(); arrive(null); if (S.npcPos[DEV_BUDDY]) devBuddy(); devDone('you are at ' + L.name + ', ' + S.map.name + '.');
  }
  function drawDev() {
    const P = S.devEl; if (!P) return; P.textContent = ''; P.style.display = S.devOpen ? 'block' : 'none'; if (!S.devOpen) return; const d = S.devSet = Object.assign(devDefaults(), S.devSet || {});
    const row = t => { const r = el('div', 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:2px 0;'); r.appendChild(el('b', 'min-width:62px;color:#8ff0b0;', t)); P.appendChild(r); return r; };
    const pick = (r, opts, val, fn, title) => { const s = el('select', 'font:12px sans-serif;padding:3px 4px;border-radius:5px;border:1px solid #666;background:#2a2a2a;color:#eee;max-width:150px;'); s.title = title || ''; for (const o of opts) { const e = el('option', '', Array.isArray(o) ? o[1] : o); e.value = Array.isArray(o) ? o[0] : o; s.appendChild(e); } s.value = val; s.addEventListener('change', () => fn(s.value)); s.addEventListener('keydown', e => e.stopPropagation()); r.appendChild(s); return s; };
    const go = (r, t, fn, on) => r.appendChild(btn(t, () => { try { const q = fn(); if (q && q.catch) q.catch(e => T.log('test mode: ' + e.message)); } catch (e) { T.log('test mode: ' + e.message); setHint('Test mode: that failed (' + e.message + ').'); } }, on));
    const set = (k, now) => v => { d[k] = v; if (now && S.dev) devApply(); }, G = ['Female', 'Male', 'Hermaphrodite'], sp = [['', 'Species: own']].concat(Object.keys(LOCAL_SPECIES).sort());
    const me = row('You'); pick(me, devBands(), d.band, set('band', true), 'Your size'); pick(me, G, d.gender, set('gender', true), 'Your gender'); pick(me, sp, d.species, set('species', true), 'Your species');
    go(me, S.dev ? 'Apply' : 'Start test mode', devApply, !S.dev); if (S.dev) go(me, 'Stop: back to my game', () => devOff(), true);
    if (!S.dev) { P.appendChild(el('div', 'opacity:.7;', 'Tries out any size and species on the map. Nothing goes to the story or your save.')); return; }
    const ot = row('Partner'); pick(ot, devBands(), d.bBand, set('bBand'), 'Their size'); pick(ot, G, d.bGender, set('bGender'), 'Their gender'); pick(ot, sp.slice(1), d.bSpecies, set('bSpecies'), 'Their species'); go(ot, S.cast[DEV_BUDDY] ? 'Replace' : 'Put next to me', devBuddy);
    if (S.cast[DEV_BUDDY]) go(ot, 'Swap us', () => { const a = [d.band, d.gender, d.species], c = S.cast[S.me]; d.band = d.bBand; d.gender = d.bGender; d.species = d.bSpecies; d.bBand = a[0]; d.bGender = a[1]; d.bSpecies = a[2] || c.species; if (parseBody(S.cur.area)) takeOff(); devApply(); devBuddy(); });
    const who = devTarget();
    if (who) { const bd = row('Them'), parts = Object.keys(BODY).filter(r => regionOpen(who, r)), on = parseBody(S.cur.area); if (parts.length) pick(bd, [['', 'Jump to a part...']].concat(parts), on && on.host === who ? on.region : '', v => { if (v) enterBody(who, v, '').then(() => devDone('on ' + who + "'s " + v + '.')).catch(e => T.log('test mode: ' + e.message)); });
      pick(bd, ['stand', 'sit', 'squat', 'lie'], (S.pose[who] || {}).pose || 'stand', v => { S.pose[who] = { pose: v, then: v }; devDone(who + ': ' + v + '.'); }, 'Their pose'); }
    const pl = row('Place'), ids = Object.keys(DATA.locations).sort((a, b) => DATA.locations[a].name.localeCompare(DATA.locations[b].name)), L = DATA.locations[S.loc]; pick(pl, (L ? [] : [['', S.loc || '?']]).concat(ids.map(i => [i, DATA.locations[i].name])), L ? S.loc : '', v => devGo(v)); if (L && (L.areas || []).length) pick(pl, L.areas.map(a => [a, ((DATA.areas[a] || {}).name || a).replace(/_/g, ' ')]), S.area, v => devGo(S.loc, v));
    const q = row('Deaths'), D = { crush: 'Crushed', smear: 'Smeared', melt: 'Dissolved', choke: 'Suffocated', still: 'Dead' }; pick(q, Object.keys(D).map(k => [k, D[k]]), D[d.death] ? d.death : (d.death = 'crush'), set('death')); const kill = n => { markDeath(n, { how: d.death }); devDone(firstOf(n) + ': ' + D[d.death].toLowerCase() + '.'); };
    go(q, 'Me', () => kill(S.me)); if (who && !parseBody(S.cur.area)) go(q, 'Them', () => kill(who)); go(q, 'Revive all', () => { S.deaths = {}; for (const n in S.npcPos) S.npcPos[n].gone = false; devDone('everyone is alive.'); });
  }

  // ---------- pictures: real art of a character, for scenes and replays ----------
  // Pictures are pasted or picked by you, shrunk here, and kept in this game's
  // files. Nothing is fetched from anywhere, and Voyage's page is never read.
  const PIC_H = 720, PIC_ROOM = 1900000, picReady = {};
  function picOf(name, cast) {   // { key, data } or null: their own first, else built-in art of their species
    const c = cast || S.cast[name]; if (!c || !c.adult) return null; const own = S.pics[name]; if (own) return own.data ? { key: name + '|' + own.at, data: own.data } : null;
    return null;
  }
  function picImage(p) {   // decoded once; null until it is ready
    if (!p) return null; const have = picReady[p.key]; if (have !== undefined) return have; picReady[p.key] = null;
    try { const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(p.data), raw = atob(m[2]), u = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i);
      createImageBitmap(new Blob([u], { type: m[1] })).then(b => { picReady[p.key] = b; }).catch(e => T.log('picture: ' + e.message)); } catch (e) { T.log('picture: ' + e.message); }
    return null;
  }
  function drawPicture(g, img, x, y, w, h, t) {   // a slow camera move: from the feet up to the face, closing in
    t = Math.min(1, t / 0.7); const k = t * t * (3 - 2 * t), fit = Math.max(w / img.width, h / img.height), z = fit * (1.05 + 0.35 * k), sw = Math.min(img.width, w / z), sh = Math.min(img.height, h / z);
    g.save(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(img, (img.width - sw) / 2, (img.height - sh) * (1 - k), sw, sh, x, y, w, h); g.restore();
  }
  async function addPicture(name, blob) {
    if (S.dev) { setHint('Stop test mode first, then add the picture.'); return false; }
    if (!blob || !/^image\//.test(blob.type || '')) { setHint('That is not a picture.'); return false; }
    const b = await createImageBitmap(blob), k = Math.min(1, PIC_H / b.height, 1080 / b.width), cv = el('canvas'); cv.width = Math.max(1, Math.round(b.width * k)); cv.height = Math.max(1, Math.round(b.height * k));
    const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, cv.width, cv.height); let data = cv.toDataURL('image/webp', 0.8); if (!/^data:image\/webp/.test(data)) data = cv.toDataURL('image/jpeg', 0.8);
    const others = Object.assign({}, S.pics); delete others[name]; if (JSON.stringify(others).length + data.length > PIC_ROOM) { setHint('No room for more pictures in this game. Remove one first.'); return false; }
    S.pics[name] = { data, at: Date.now() }; delete S.figs[name]; delete S.figTry[name]; await keepPics(); autoOutline(name).then(ok => { setHint(ok ? 'Ready: climb on ' + name + ' to walk on the picture.' : 'Picture saved. No clear outline found, so climbing uses the drawn maps.'); drawPhone(); }); return true;
  }
  async function keepPics() { if (!S.dev) await T.files.write('pictures.json', JSON.stringify(S.pics)); }
  function picturesApp(scr, head, note) {
    if (S.figEdit) { S.picView = null; outlineApp(scr, head, note); return; }
    head('Pictures'); const names = Object.keys(S.cast).filter(n => S.cast[n].adult).sort((a, b) => (b === S.me) - (a === S.me) || a.localeCompare(b)); if (!names.length) { note('No one here yet.'); return; }
    const who = S.picWho = names.indexOf(S.picWho) >= 0 ? S.picWho : names[0], sel = el('select', 'width:100%;font:12px sans-serif;padding:5px;border-radius:8px;background:#26262e;color:#eee;border:1px solid #555;');
    for (const n of names) { const o = el('option', '', n + (S.pics[n] && S.pics[n].data ? ' \u2713' : '')); o.value = n; sel.appendChild(o); } sel.value = who; sel.addEventListener('change', () => { S.picWho = sel.value; drawPhone(); }); scr.appendChild(sel);
    const own = S.pics[who], p = picOf(who); S.picView = null;
    if (p) { const cv = el('canvas', 'display:block;width:100%;border-radius:8px;background:#111;margin:6px 0;'); cv.width = 212; cv.height = 190; scr.appendChild(cv); S.picView = { cv, p, t0: Date.now() }; note(own ? 'Your picture, ' + Math.round(own.data.length / 1024) + ' KB.' : ''); } else note(own ? 'No picture, as you chose.' : 'No picture yet.');
    scr.appendChild(pbtn('Paste the copied picture', async () => { try { for (const it of await navigator.clipboard.read()) { const t = it.types.find(q => /^image\//.test(q)); if (t) { done(addPicture(who, await it.getType(t))); return; } } setHint('No picture on the clipboard. Right-click a portrait and choose Copy image.'); } catch (e) { T.log('clipboard: ' + e.message); setHint('The browser did not allow that. Click the dashed box and press Ctrl+V.'); } }, 'text-align:center;font-weight:bold;'));
    if (p) { const f = S.figs[who], on = figOf(who), off = !!(f && f.off); if (on || off) note(off ? 'Climbing uses the drawn maps, not this picture.' : 'Climb on ' + firstOf(who) + ' to walk on this picture.');
      if (!off) { const t = S.figTry[who], fresh = t && S.pics[who] && t.at === S.pics[who].at; if (S.figBusy) note('Cutting out ' + firstOf(S.figBusy) + '...');
        else if (!S.dev && S.pics[who] && (!f || f.at !== S.pics[who].at) && !fresh) { autoOutline(who).then(() => drawPhone()); note('Cutting out ' + firstOf(who) + '...'); }   // a picture from before this worked by itself
        if (on) { const pv = el('canvas', 'display:block;width:60%;margin:4px auto;border-radius:8px;'); pv.width = 180; pv.height = Math.round(180 * on.h / on.w); scr.appendChild(pv); drawCut(pv, on); }
        if (on && !(fresh && t.list.length < 2)) scr.appendChild(pbtn(fresh ? 'Try another cutout (' + (t.no + 1) + ' of ' + t.list.length + ')' : 'Try another cutout', () => { (fresh ? useTry(who, t.no + 1) : autoOutline(who)).then(() => drawPhone()).catch(e => T.log('outline: ' + e.message)); }, 'text-align:center;'));
        if (!S.figBusy) scr.appendChild(pbtn('Touch it up by hand (optional)', () => startOutline(who), 'text-align:center;opacity:0.8;')); }
      if (on || off) scr.appendChild(pbtn(off ? 'Walk on the picture again' : 'Use the drawn maps instead', () => { const q = S.figs[who] = S.figs[who] || {}; if (off) delete q.off; else q.off = true; keepFigs().catch(e => T.log('outline: ' + e.message)); drawPhone(); }, 'text-align:center;opacity:0.8;')); }
    const done = q => q.then(ok => { if (ok) { setHint('Picture saved for ' + who + '. Cutting out the character...'); drawPhone(); } }).catch(e => { T.log('picture: ' + e.message); setHint('That picture could not be added (' + e.message + ').'); });
    const box = el('div', 'border:1px dashed #888;border-radius:9px;padding:9px 8px;text-align:center;font-size:11px;cursor:pointer;margin:4px 0;', 'Click here, then press Ctrl+V to paste a copied picture. You can also drop a picture file here.'); box.tabIndex = 0;
    box.addEventListener('click', e => { e.stopPropagation(); box.focus(); box.style.borderColor = '#ffe680'; });
    box.addEventListener('paste', e => { e.preventDefault(); e.stopPropagation(); const it = Array.from(e.clipboardData ? e.clipboardData.items : []).find(q => /^image\//.test(q.type)); if (it) done(addPicture(who, it.getAsFile())); else setHint('No picture on the clipboard. Right-click a picture and choose Copy image.'); });
    box.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); }); box.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) done(addPicture(who, f)); else setHint('Drop a saved picture file, or copy and paste it.'); }); scr.appendChild(box);
    const inp = el('input', 'display:none;'); inp.type = 'file'; inp.accept = 'image/*'; inp.addEventListener('change', () => { if (inp.files && inp.files[0]) done(addPicture(who, inp.files[0])); }); scr.appendChild(inp);
    scr.appendChild(pbtn('Choose a file...', () => inp.click(), 'text-align:center;'));
    if (own) scr.appendChild(pbtn('Remove my picture', () => { if (S.dev) { setHint('Stop test mode first.'); return; } delete S.pics[who]; delete S.figs[who]; keepFigs().catch(e => T.log('outline: ' + e.message)); keepPics().catch(e => T.log('picture: ' + e.message)); drawPhone(); }, 'text-align:center;opacity:0.8;'));
    note(Math.round(JSON.stringify(S.pics).length / 1024) + ' of ' + Math.round(PIC_ROOM / 1024) + ' KB used in this game.');
  }
  // ---------- a picture you can walk on ----------
  // The outline of the picture says where there is body to stand on, the picture gives the colours, and the ground a picture is too coarse
  // to show (plates, pores, threads) is grown in layers. Layers at other depths slide against each other as you move.
  const FIG_H = 1200, FIG_SPOTS = ['head', 'face', 'chest', 'belly', 'hips', 'handL', 'handR', 'kneeL', 'kneeR', 'footL', 'footR', 'tail'];
  const FIG_NAME = { head: 'Head', face: 'Face', chest: 'Chest', belly: 'Belly', hips: 'Hip', handL: 'Left hand', handR: 'Right hand', kneeL: 'Left knee', kneeR: 'Right knee', footL: 'Left foot', footR: 'Right foot', tail: 'Tail' };   // left and right as you see them
  const figBase = {}, figPix = {};
  function packFig(L) { let s = '', i = 0; while (i < L.length) { let j = i; while (j < L.length && L[j] === L[i]) j++; s += 'ABC'[L[i]] + (j - i).toString(36); i = j; } return s; }
  function unpackFig(rle, n) { const L = new Uint8Array(n); let i = 0; for (const q of String(rle).match(/[ABC][0-9a-z]+/g) || []) { const e = Math.min(n, i + parseInt(q.slice(1), 36)); L.fill('ABC'.indexOf(q[0]), i, e); i = e; } return L; }
  function figOf(name) {   // { key, w, h, rle, pts, pic } or null: only with a picture of an adult that has an outline
    const p = picOf(name), o = S.figs[name]; if (!p || (o && o.off)) return null;
    return o && o.rle && S.pics[name] && o.at === S.pics[name].at ? { key: p.key + '|' + o.made, pic: p, w: o.w, h: o.h, rle: o.rle, pts: o.pts || {} } : null;
  }
  // How deep inside the outline each point is, in outline pixels.
  function figDepth(M, w, h) {
    const d = new Float32Array(w * h), at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; d[i] = M[i] ? Math.min(at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414) : 0; }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (M[i]) d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414); }
    return d;
  }
  // Where the parts are when nobody has said: read off the outline of someone standing.
  function guessSpots(L, w, h) {
    let y0 = h, y1 = 0, n = 0; const rows = []; for (let y = 0; y < h; y++) { const r = []; for (let x = 0; x < w; x++) if (L[y * w + x]) r.push(x); rows.push(r); if (r.length > 1) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); } n += r.length; } if (!n) return null;
    const span = Math.max(1, y1 - y0), row = f => Math.min(h - 1, Math.round(y0 + span * f)), mid = r => r.length ? r[r.length >> 1] : w / 2, p = (x, y) => [x / w, y / h], out = {};
    const depth = figDepth(L, w, h), deep = (f, keep) => { const y = row(f); let b = null, bd = 0; for (const x of rows[y]) if (!keep || keep(x)) { const v = depth[y * w + x]; if (v > bd) { bd = v; b = x; } } return p(b === null ? mid(rows[y]) : b, y); };
    const last = rows[Math.max(0, h - 1 - Math.round(h * 0.015))]; if (last.length > w * 0.25) {   // cut off by the picture's edge: a portrait. The neck tells how big they are
      let neck = 0.25, nw = 1e9; for (let f = 0.12; f < 0.42; f += 0.01) { const r = rows[row(f)], v = r.length * (1 + Math.abs(f - 0.24) * 1.2); if (r.length && v < nw) { nw = v; neck = f; } }
      out.head = deep(neck * 0.3); out.face = deep(neck * 0.62); for (const [n2, q] of [['chest', 0.9], ['belly', 2], ['hips', 3]]) if (neck * (1 + q) < 0.96) out[n2] = deep(neck * (1 + q)); if (!out.chest) out.chest = deep(0.9); out.seen = Math.max(0.15, Math.min(1, 1 / neck / 7.5)); return out; }
    out.head = deep(0.045); out.face = deep(0.1); out.chest = deep(0.27); out.belly = deep(0.38); out.hips = deep(0.46); const c = out.hips[0] * w, low = rows[row(0.95)], cut = low.length ? (low[0] + low[low.length - 1]) / 2 : c;
    out.footL = deep(0.95, x => x <= cut); out.footR = deep(0.95, x => x > cut); out.kneeL = deep(0.7, x => x <= (cut + c) / 2); out.kneeR = deep(0.7, x => x > (cut + c) / 2); return out;
  }
  function figShape(host, c, coat) {
    const f = figOf(host); if (!f) return null; let b = figBase[f.key];
    if (!b) { const L = unpackFig(f.rle, f.w * f.h), d = figDepth(L, f.w, f.h); let dm = 1, y0 = f.h, y1 = 0; for (let i = 0; i < L.length; i++) if (L[i]) { dm = Math.max(dm, d[i]); const y = i / f.w | 0; y0 = Math.min(y0, y); y1 = Math.max(y1, y); } for (const k in figBase) delete figBase[k]; b = figBase[f.key] = { L, d, dm, tall: Math.max(0.05, (y1 - y0 + 1) / f.h) }; }
    const w = f.w, h = f.h, H = FIG_H, W = Math.round(Math.max(300, Math.min(2000, H * w / h))), kx = w / W, ky = h / H, L = b.L, D = b.d, pts = Object.assign({}, guessSpots(L, w, h), f.pts);
    const mix = (x, y, g) => { const u = Math.max(0, Math.min(w - 1.001, x * kx - 0.5)), v = Math.max(0, Math.min(h - 1.001, y * ky - 0.5)), i = u | 0, j = v | 0, a = u - i, e = v - j, k = j * w + i; return (g(k) * (1 - a) + g(k + 1) * a) * (1 - e) + (g(k + w) * (1 - a) + g(k + w + 1) * a) * e; };
    const at = (x, y) => { if (mix(x, y, k => L[k] ? 1 : 0) < 0.5) return [0, 0]; return [90 * Math.sqrt(Math.min(1, mix(x, y, k => D[k]) / b.dm)), mix(x, y, k => L[k] === 2 ? 1 : 0) > 0.5 ? SF_.cloth : coat]; };
    const snap = q => { let bx = q[0] * w, by = q[1] * h, best = -1e9; const R = Math.round(h * 0.09); for (let y = Math.max(0, Math.round(q[1] * h) - R); y <= Math.min(h - 1, q[1] * h + R); y++) for (let x = Math.max(0, Math.round(q[0] * w) - R); x <= Math.min(w - 1, q[0] * w + R); x++) { const i = y * w + x; if (!L[i]) continue; const v = Math.min(D[i], h * 0.02) * 1.6 - Math.hypot(x - q[0] * w, y - q[1] * h); if (v > best) { best = v; bx = x; by = y; } } return [bx / w * W, by / h * H]; };
    const m2 = (a, e, t) => [a[0] + (e[0] - a[0]) * t, a[1] + (e[1] - a[1]) * t], spots = [], put = (name, part, q, link) => { if (!q) return; const s = snap(q); spots.push({ name, part, x: s[0], y: s[1], r: 46, link: !!link }); };
    put('the head', 'head', pts.head, true); put('the face', 'face', pts.face, true); put('the shoulders', 'shoulders', pts.head && pts.chest && m2(pts.head, pts.chest, 0.62), true); put('the belly', 'belly', pts.belly, true);
    for (const [s, nm] of [['L', 'left'], ['R', 'right']]) { const hand = pts['hand' + s], knee = pts['knee' + s], foot = pts['foot' + s]; if (hand && pts.chest) put('the ' + nm + ' arm', 'arms', m2([hand[0] + (pts.chest[0] - hand[0]) * 0.25, pts.chest[1]], hand, 0.4), true); put('the ' + nm + ' hand', 'hands', hand, true); put('the ' + nm + ' knee', 'legs', knee, true); put('the ' + nm + ' foot', 'feet', foot, true); }
    put('the tail', 'tail', pts.tail, true);
    const foot = spots.find(s => s.part === 'feet') || spots.slice().sort((p, q) => q.y - p.y)[0];
    return { W, H, fig: f, tall: b.tall * H, at, marks: spots, ways: {}, out: [foot.x + 30, foot.y + 16], seen: pts.seen || 1, start: [foot.x, foot.y - 34], flow: (x, y) => [Math.sin(y * 0.011) * 0.35, 1] };
  }
  function partHere() { const m = S.map; if (!m || !m.shape || m.region !== 'body') return m && m.region; let b = 'feet', bd = 1e12; for (const k of m.shape.marks) { const d = Math.hypot(S.px / m.unit - k.x, S.py / m.unit - k.y); if (d < bd) { bd = d; b = k.part; } } return b; }
  const shownPart = r => r === 'body' ? partHere() || 'feet' : r;
  const figLows = {}; function figLow(host) { const f = figOf(host); if (!f) return 'feet'; if (figLows[f.key]) return figLows[f.key]; const q = Object.assign({}, guessSpots(unpackFig(f.rle, f.w * f.h), f.w, f.h), f.pts); return figLows[f.key] = q.footL || q.footR ? 'feet' : q.belly ? 'belly' : 'shoulders'; }   // where you get on
  // Cut a character out of a picture from rough strokes: 1 = body, 2 = background, 3 = clothes, 0 = work it out. Each stroke spreads until it
  // meets a colour edge. Gives back 0 background, 1 body, 2 clothes.
  function cutOut(rgb, ch, w, h, seed) {
    const n = w * h, L = new Uint8Array(n), cost = new Float32Array(n).fill(1e9), src = new Int32Array(n), NB = 256, Q = []; for (let i = 0; i < NB; i++) Q.push([]);
    const B = new Float32Array(n * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) { let s = 0, c = 0; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const v = a || b ? 1 : 2; s += rgb[(Y * w + X) * ch + k] * v; c += v; } B[(y * w + x) * 3 + k] = s / c; }
    const D = (i, j) => Math.hypot(B[i * 3] - B[j * 3], B[i * 3 + 1] - B[j * 3 + 1], B[i * 3 + 2] - B[j * 3 + 2]);
    for (let i = 0; i < n; i++) { const x = i % w, y = i / w | 0, s = seed[i] || (x < 1 || y < 1 || x >= w - 1 ? 2 : 0); if (s) { L[i] = s; cost[i] = 0; src[i] = i; Q[0].push(i); } }
    let left = Q[0].length, b = 0; while (left > 0) {   // cheapest first, in a ring of buckets
      const q = Q[b % NB]; if (!q.length) { b++; continue; } const i = q.pop(); left--; if (Math.floor(cost[i] * 2) < b) continue; const x = i % w;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) { if (j < 0 || j >= n) continue; const c = cost[i] + Math.min(100, 0.25 + D(i, j) + D(j, src[i]) * 0.08); if (c < cost[j]) { cost[j] = c; L[j] = L[i]; src[j] = src[i]; Q[Math.floor(c * 2) % NB].push(j); left++; } }
    }
    for (let i = 0; i < n; i++) L[i] = L[i] === 1 ? 1 : L[i] === 3 ? 2 : 0;
    for (let it = 0; it < 2; it++) { const o = L.slice(), n3 = [0, 0, 0]; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (seed[i]) continue; n3[0] = n3[1] = n3[2] = 0; for (let b2 = -1; b2 < 2; b2++) for (let a = -1; a < 2; a++) n3[o[i + b2 * w + a]]++; const top = n3[0] > 4 ? 0 : n3[2] > n3[1] ? 2 : 1; L[i] = top; } }   // smooth the edge
    return L;
  }

  // ---------- finding the character by itself ----------
  // Start from "someone stands in the middle", learn the colours of them and of what is behind them, cut along the best edges, and repeat.
  function cutGraph(w, h, src, snk, right, down, dr, dl) {   // smallest cut on a pixel grid (Boykov-Kolmogorov); 1 = on the side of src
    const n = w * h, DX = [1, -1, 0, 0, 1, -1, -1, 1], DY = [0, 0, 1, -1, 1, -1, 1, -1], off = DX.map((d, k) => d + DY[k] * w), cap = []; for (let k = 0; k < 8; k++) cap.push(new Float32Array(n));
    for (let i = 0; i < n; i++) { const x = i % w, y = i / w | 0; if (x < w - 1) { cap[0][i] = right[i]; cap[1][i + 1] = right[i]; } if (y < h - 1) { cap[2][i] = down[i]; cap[3][i + w] = down[i]; if (x < w - 1) { cap[4][i] = dr[i]; cap[5][i + w + 1] = dr[i]; } if (x) { cap[6][i] = dl[i]; cap[7][i + w - 1] = dl[i]; } } }
    const t = new Float32Array(n), tree = new Int8Array(n), par = new Int8Array(n).fill(-1), act = new Uint8Array(n); let Q = [], qh = 0; const wake = i => { if (!act[i]) { act[i] = 1; Q.push(i); } };   // par: 0..7 the way to the parent, 8 = tied to its end, -1 none
    const EPS = 1e-4; for (let i = 0; i < n; i++) { t[i] = src[i] - snk[i]; if (Math.abs(t[i]) > EPS) { tree[i] = t[i] > 0 ? 1 : -1; par[i] = 8; wake(i); } }
    const rooted = i => { let g = 0; while (par[i] >= 0 && par[i] < 8 && g++ < n) i += off[par[i]]; return par[i] === 8; }, orphans = [];
    while (qh < Q.length) {
      if (qh > 65536) { Q = Q.slice(qh); qh = 0; } const p = Q[qh]; if (!tree[p]) { act[p] = 0; qh++; continue; } const x = p % w, y = p / w | 0; let a = -1, b = -1, via = -1;
      for (let k = 0; k < 8; k++) { const X = x + DX[k], Y = y + DY[k]; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = p + off[k]; if ((tree[p] > 0 ? cap[k][p] : cap[k ^ 1][q]) <= EPS) continue; if (!tree[q]) { tree[q] = tree[p]; par[q] = k ^ 1; wake(q); } else if (tree[q] !== tree[p]) { if (tree[p] > 0) { a = p; b = q; via = k; } else { a = q; b = p; via = k ^ 1; } break; } }
      if (a < 0) { act[p] = 0; qh++; continue; }
      let f = cap[via][a]; for (let i = a; ; i += off[par[i]]) { if (par[i] === 8) { f = Math.min(f, t[i]); break; } f = Math.min(f, cap[par[i] ^ 1][i + off[par[i]]]); } for (let i = b; ; i += off[par[i]]) { if (par[i] === 8) { f = Math.min(f, -t[i]); break; } f = Math.min(f, cap[par[i]][i]); }
      cap[via][a] -= f; cap[via ^ 1][b] += f;
      for (let i = a; ;) { if (par[i] === 8) { t[i] -= f; if (t[i] <= EPS) { t[i] = 0; par[i] = -1; orphans.push(i); } break; } const k = par[i], q = i + off[k]; cap[k ^ 1][q] -= f; cap[k][i] += f; if (cap[k ^ 1][q] <= EPS) { cap[k ^ 1][q] = 0; par[i] = -1; orphans.push(i); } i = q; }
      for (let i = b; ;) { if (par[i] === 8) { t[i] += f; if (t[i] >= -EPS) { t[i] = 0; par[i] = -1; orphans.push(i); } break; } const k = par[i], q = i + off[k]; cap[k][i] -= f; cap[k ^ 1][q] += f; if (cap[k][i] <= EPS) { cap[k][i] = 0; par[i] = -1; orphans.push(i); } i = q; }
      while (orphans.length) { const o = orphans.pop(), ox = o % w, oy = o / w | 0, s = tree[o]; let got = -1; if (!s) continue; par[o] = -1;
        for (let k = 0; k < 8 && got < 0; k++) { const X = ox + DX[k], Y = oy + DY[k]; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = o + off[k]; if (tree[q] === s && (s > 0 ? cap[k ^ 1][q] : cap[k][o]) > EPS && rooted(q)) got = k; }
        if (got >= 0) { par[o] = got; continue; }
        for (let k = 0; k < 8; k++) { const X = ox + DX[k], Y = oy + DY[k]; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = o + off[k]; if (tree[q] !== s) continue; if ((s > 0 ? cap[k ^ 1][q] : cap[k][o]) > EPS) wake(q); if (par[q] === (k ^ 1)) { par[q] = -1; orphans.push(q); } }
        tree[o] = 0; }
    }
    const out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = tree[i] > 0 ? 1 : 0; return out;
  }
  function colourModel(P, idx, K) {   // how likely each colour is, from K blobs of typical colours
    const C = [], st = Math.max(1, Math.floor(idx.length / 5000)); let far = idx[0]; for (let k = 0; k < K; k++) { C.push([P[far * 3], P[far * 3 + 1], P[far * 3 + 2]]); let bd = -1; for (let j = 0; j < idx.length; j += st * 3) { const i = idx[j]; let d = 1e9; for (const c of C) d = Math.min(d, (P[i * 3] - c[0]) ** 2 + (P[i * 3 + 1] - c[1]) ** 2 + (P[i * 3 + 2] - c[2]) ** 2); if (d > bd) { bd = d; far = i; } } }
    let S = []; for (let it = 0; it < 9; it++) { S = C.map(() => [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); for (let j = 0; j < idx.length; j += st) { const i = idx[j] * 3, r = P[i], g = P[i + 1], b = P[i + 2]; let m = 0, bd = 1e9; for (let k = 0; k < K; k++) { const c = C[k], d = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2; if (d < bd) { bd = d; m = k; } } const s = S[m]; s[0]++; s[1] += r; s[2] += g; s[3] += b; s[4] += r * r; s[5] += g * g; s[6] += b * b; s[7] += r * g; s[8] += r * b; s[9] += g * b; } S.forEach((s, k) => { if (s[0]) C[k] = [s[1] / s[0], s[2] / s[0], s[3] / s[0]]; }); }
    const N = S.reduce((a, s) => a + s[0], 0), M = []; S.forEach((s, k) => { if (s[0] < 2) return; const c = C[k], q = s[0], e = 12, a = s[4] / q - c[0] * c[0] + e, b = s[5] / q - c[1] * c[1] + e, d = s[6] / q - c[2] * c[2] + e, ab = s[7] / q - c[0] * c[1], ad = s[8] / q - c[0] * c[2], bd = s[9] / q - c[1] * c[2], D = a * (b * d - bd * bd) - ab * (ab * d - bd * ad) + ad * (ab * bd - b * ad); if (!(D > 0)) return; M.push([c, q / N / Math.sqrt(D), (b * d - bd * bd) / D, (a * d - ad * ad) / D, (a * b - ab * ab) / D, (ad * bd - ab * d) / D, (ab * bd - ad * b) / D, (ab * ad - a * bd) / D]); });
    return i => { const r = P[i * 3], g = P[i * 3 + 1], b = P[i * 3 + 2]; let s = 1e-30; for (const m of M) { const x = r - m[0][0], y = g - m[0][1], z = b - m[0][2]; s += m[1] * Math.exp(-0.5 * (m[2] * x * x + m[3] * y * y + m[4] * z * z) - m[5] * x * y - m[6] * x * z - m[7] * y * z); } return -Math.log(s); };
  }
  // Rough shapes a character fills in a picture: [height, half-width] down the middle, both as parts of the picture.
  const POSES = { stand: [[0, 0.02], [0.03, 0.09], [0.13, 0.1], [0.18, 0.2], [0.35, 0.24], [0.5, 0.25], [0.75, 0.2], [0.93, 0.22], [1, 0.16]], half: [[0, 0.05], [0.05, 0.13], [0.2, 0.16], [0.28, 0.28], [0.5, 0.33], [0.8, 0.32], [1, 0.32]], bust: [[0, 0.08], [0.06, 0.2], [0.35, 0.24], [0.5, 0.36], [0.7, 0.44], [1, 0.46]], small: [[0.06, 0.01], [0.12, 0.07], [0.25, 0.14], [0.55, 0.17], [0.92, 0.15], [0.97, 0.05]] };
  function poseAt(pose, x, y) {   // how much we expect them here: above 0 inside, below 0 outside
    const q = POSES[pose]; let hw = -0.12; if (y >= q[0][0] && y <= q[q.length - 1][0]) for (let i = 1; i < q.length; i++) if (y <= q[i][0]) { hw = q[i - 1][1] + (q[i][1] - q[i - 1][1]) * (y - q[i - 1][0]) / (q[i][0] - q[i - 1][0]); break; }
    return Math.max(-1, Math.min(1, (hw - Math.abs(x - 0.5)) / 0.13));
  }
  function autoCutAs(rgb, ch, W, H, pose) {   // W x H in, an outline of the same size out: 0 background, 1 body
    const k = Math.min(1, 180 / H, 150 / W), w = Math.max(8, Math.round(W * k)), h = Math.max(8, Math.round(H * k)), n = w * h, P = new Float32Array(n * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const x0 = Math.floor(x * W / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * W / w)), y0 = Math.floor(y * H / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * H / h)); let c = 0; for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const i = (v * W + u) * ch; c++; for (let q = 0; q < 3; q++) P[(y * w + x) * 3 + q] += rgb[i + q]; } for (let q = 0; q < 3; q++) P[(y * w + x) * 3 + q] /= c; }
    const D = (i, j) => (P[i * 3] - P[j * 3]) ** 2 + (P[i * 3 + 1] - P[j * 3 + 1]) ** 2 + (P[i * 3 + 2] - P[j * 3 + 2]) ** 2; let sum = 0, cnt = 0; for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const i = y * w + x; sum += D(i, i + 1) + D(i, i + w); cnt += 2; }
    const beta = 1 / (2 * sum / cnt + 1e-6), G = 12, R = new Float32Array(n), B = new Float32Array(n), E1 = new Float32Array(n), E2 = new Float32Array(n); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x < w - 1) R[i] = G * Math.exp(-beta * D(i, i + 1)); if (y < h - 1) { B[i] = G * Math.exp(-beta * D(i, i + w)); if (x < w - 1) E1[i] = G / 1.414 * Math.exp(-beta * D(i, i + w + 1)); if (x) E2[i] = G / 1.414 * Math.exp(-beta * D(i, i + w - 1)); } }
    const O = new Float32Array(n); for (let i = 0; i < n; i++) O[i] = poseAt(pose, (i % w + 0.5) / w, ((i / w | 0) + 0.5) / h);
    let F = new Uint8Array(n); const sure = new Uint8Array(n), m = Math.max(2, Math.round(w * 0.022)); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; sure[i] = x < m || x >= w - m || y < m ? (y > h * 0.72 && y >= m ? 0 : 1) : 0; F[i] = !sure[i] && O[i] > 0 ? 1 : 0; }
    for (let it = 0; it < 8; it++) {
      const a = [], b = []; for (let i = 0; i < n; i++) (F[i] ? a : b).push(i); if (a.length < 30 || b.length < 30) return null; const f = colourModel(P, a, 5), g = colourModel(P, b, 5), s = new Float32Array(n), t = new Float32Array(n);
      for (let i = 0; i < n; i++) { if (sure[i]) { t[i] = 1e4; continue; } const v = Math.max(-5, Math.min(5, g(i) - f(i))) + (it < 3 ? 2 : 0.5) * O[i]; if (v > 0) s[i] = v; else t[i] = -v; }
      F = cutGraph(w, h, s, t, R, B, E1, E2);
    }
    let best = -1, bs = -1; const lab = new Int32Array(n).fill(-1); for (let i = 0; i < n; i++) if (F[i] && lab[i] < 0) { const st = [i]; let c = 0; lab[i] = i; while (st.length) { const q = st.pop(), x = q % w; c += 1 + 2 * Math.max(0, 1 - Math.abs(x - w / 2) / (w * 0.3)); for (const j of [x ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (j >= 0 && j < n && F[j] && lab[j] < 0) { lab[j] = i; st.push(j); } } if (c > bs) { bs = c; best = i; } }
    if (best < 0) return null; for (let i = 0; i < n; i++) F[i] = lab[i] === best ? 1 : 0;
    const seen = new Uint8Array(n); for (let i = 0; i < n; i++) if (!F[i] && !seen[i]) { const hole = [i]; let rim = false; seen[i] = 1; for (let z = 0; z < hole.length; z++) { const q = hole[z], x = q % w; if (!x || x === w - 1 || q < w || q >= n - w) rim = true; for (const j of [x ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (j >= 0 && j < n && !F[j] && !seen[j]) { seen[j] = 1; hole.push(j); } } if (!rim && hole.length < n * 0.012) for (const j of hole) F[j] = 1; }
    const out = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = Math.max(0, Math.min(w - 1.001, (x + 0.5) * w / W - 0.5)), v = Math.max(0, Math.min(h - 1.001, (y + 0.5) * h / H - 0.5)), i = v | 0, j = u | 0, a = u - j, b = v - i, q = i * w + j; out[y * W + x] = (F[q] * (1 - a) + F[q + 1] * a) * (1 - b) + (F[q + w] * (1 - a) + F[q + w + 1] * a) * b > 0.5 ? 1 : 0; }
    let area = 0, edge = 0, hit = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; area += F[i]; if (x < w - 1 && F[i] !== F[i + 1]) { edge++; hit += Math.min(1, D(i, i + 1) * beta); } if (y < h - 1 && F[i] !== F[i + w]) { edge++; hit += Math.min(1, D(i, i + w) * beta); } } return { L: out, area: area / n, crisp: edge ? hit / edge : 0 };
  }

  async function autoOutline(name) {   // no drawing: every shape is tried, the one with the cleanest edge is used, the others wait behind a button
    const own = S.pics[name]; if (!own || !own.data || S.dev || S.figBusy) return false; S.figBusy = name;
    try {
      const p = picOf(name); if (!p) return false; for (let i = 0; i < 80 && !picImage(p); i++) await new Promise(r => setTimeout(r, 50)); const img = picImage(p); if (!img) { S.figTry[name] = { at: own.at, no: 0, list: [] }; return false; }
      const e = smallCopy(img), tries = []; for (const pose in POSES) { await new Promise(r => setTimeout(r, 20)); const r = autoCutAs(e.rgb, 4, e.w, e.h, pose); if (r && r.area > 0.04 && r.area < 0.93) tries.push({ crisp: r.crisp, rle: packFig(r.L) }); }
      if (!S.pics[name] || S.pics[name].at !== own.at) return false; tries.sort((q, r) => r.crisp - q.crisp); const seen = {}; S.figTry[name] = { at: own.at, w: e.w, h: e.h, no: 0, list: tries.filter(q => !seen[q.rle] && (seen[q.rle] = true)) };
      if (!tries.length) { S.figs[name] = { at: own.at, none: true }; await keepFigs(); return false; } await useTry(name, 0); return true;
    } catch (x) { T.log('outline: ' + x.message); S.figTry[name] = { at: own.at, no: 0, list: [] }; return false; } finally { S.figBusy = null; }
  }
  async function useTry(name, no) { const t = S.figTry[name], q = t && t.list[no % t.list.length]; if (!q) return; t.no = no % t.list.length; S.figs[name] = { at: t.at, made: Date.now(), w: t.w, h: t.h, rle: q.rle, pts: {} }; await keepFigs(); }
  function smallCopy(img) { const k = Math.min(1, 360 / img.height, 360 / img.width), w = Math.max(8, Math.round(img.width * k)), h = Math.max(8, Math.round(img.height * k)), cv = el('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h); return { w, h, small: cv, rgb: g.getImageData(0, 0, w, h).data }; }

  // The outline editor in the Pictures app: a few strokes on the character, a few off them, then tap where the parts are.
  const FIG_TOOLS = [[1, 'Body', '#5be37a'], [2, 'Background', '#ff6b6b'], [3, 'Clothes', '#6bb0ff']];
  function startOutline(who) {
    const p = picOf(who), img = picImage(p); if (!img) { setHint('The picture is still loading. Try again in a moment.'); return; }
    const { w, h, small: cv, rgb: d } = smallCopy(img), old = S.figs[who], has = old && old.rle && S.pics[who] && old.at === S.pics[who].at && old.w === w && old.h === h;
    S.figEdit = { who, at: S.pics[who] && S.pics[who].at, w, h, rgb: d, small: cv, seed: new Uint8Array(w * h), L: has ? unpackFig(old.rle, w * h) : null, pts: has ? Object.assign({}, old.pts) : {}, tool: 1, undo: [] };
    if (has) for (let i = 0; i < w * h; i += 1) if ((i % w) % 6 === 0 && (i / w | 0) % 6 === 0) S.figEdit.seed[i] = [2, 1, 3][S.figEdit.L[i]];   // go on from the outline you have
    drawPhone();
  }
  function outlineStroke(e, a, b) {   // paint into the seeds, from a to b, in outline pixels
    const r = Math.max(2, Math.round(e.h / 110)), n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]))); for (let t = 0; t <= n; t++) { const X = Math.round(a[0] + (b[0] - a[0]) * t / n), Y = Math.round(a[1] + (b[1] - a[1]) * t / n); for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) { const u = X + x, v = Y + y; if (x * x + y * y <= r * r && u >= 0 && v >= 0 && u < e.w && v < e.h) e.seed[v * e.w + u] = e.tool; } }
  }
  function outlineSolve(e) { e.L = e.seed.some(v => v === 1 || v === 3) ? cutOut(e.rgb, 4, e.w, e.h, e.seed) : null; }
  function drawOutline(e, cv) {
    const g = cv.getContext('2d'), k = cv.width / e.w; g.imageSmoothingEnabled = true; g.drawImage(e.small, 0, 0, cv.width, cv.height);
    const o = el('canvas'); o.width = e.w; o.height = e.h; const q = o.getContext('2d'), im = q.createImageData(e.w, e.h); for (let i = 0; i < e.w * e.h; i++) { const s = e.seed[i], l = e.L ? e.L[i] : 1, c = e.live && s ? [[91, 227, 122], [255, 107, 107], [107, 176, 255]][s - 1] : l === 0 ? [12, 10, 24] : l === 2 ? [70, 130, 255] : null; if (c) { im.data[i * 4] = c[0]; im.data[i * 4 + 1] = c[1]; im.data[i * 4 + 2] = c[2]; im.data[i * 4 + 3] = e.live && s ? 190 : l === 0 ? 205 : 80; } } q.putImageData(im, 0, 0); g.drawImage(o, 0, 0, cv.width, cv.height);
    const pts = Object.assign({}, e.L && guessSpots(e.L, e.w, e.h), e.pts); g.textAlign = 'center'; for (const n of FIG_SPOTS) if (pts[n]) { const x = pts[n][0] * cv.width, y = pts[n][1] * cv.height; g.fillStyle = e.pts[n] ? '#ffe680' : 'rgba(255,255,255,0.75)'; g.beginPath(); g.arc(x, y, e.tool === n ? 6 : 3.5, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1; g.stroke(); } return k;
  }
  function drawCut(cv, f) {   // the cutout on a plain ground, for a quick look
    const g = cv.getContext('2d'), img = picImage(f.pic); g.fillStyle = '#2a2140'; g.fillRect(0, 0, cv.width, cv.height); if (!img) return; const L = unpackFig(f.rle, f.w * f.h), o = el('canvas'); o.width = f.w; o.height = f.h; const q = o.getContext('2d', { willReadFrequently: true }); q.drawImage(img, 0, 0, f.w, f.h); const im = q.getImageData(0, 0, f.w, f.h); for (let i = 0; i < L.length; i++) if (!L[i]) im.data[i * 4 + 3] = 0; q.putImageData(im, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(o, 0, 0, cv.width, cv.height);
  }
  function outlineApp(scr, head, note) {
    const e = S.figEdit; head('Make ' + firstOf(e.who) + ' walkable'); note(!e.L ? 'Draw a rough line down the middle of the body, each arm, each leg and the tail.' : 'Too much showing? Choose Background and draw over it. Then tap the parts into place.');
    const cv = el('canvas', 'display:block;width:100%;border-radius:8px;background:#111;margin:4px 0;touch-action:none;cursor:crosshair;'); cv.width = 424; cv.height = Math.round(424 * e.h / e.w); scr.appendChild(cv); drawOutline(e, cv); e.cv = cv; let last = null;
    const pos = ev => { const b = cv.getBoundingClientRect(); return [(ev.clientX - b.left) / b.width * e.w, (ev.clientY - b.top) / b.height * e.h]; };
    cv.addEventListener('pointerdown', ev => { ev.preventDefault(); ev.stopPropagation(); const q = pos(ev); if (typeof e.tool === 'string') { e.pts[e.tool] = [Math.round(q[0] / e.w * 1e4) / 1e4, Math.round(q[1] / e.h * 1e4) / 1e4]; const i = FIG_SPOTS.indexOf(e.tool); e.tool = FIG_SPOTS[i + 1] || 1; drawPhone(); return; } e.undo.push(e.seed.slice()); if (e.undo.length > 12) e.undo.shift(); last = q; e.live = true; outlineStroke(e, q, q); drawOutline(e, cv); try { cv.setPointerCapture(ev.pointerId); } catch (x) { /* fine without */ } });
    cv.addEventListener('pointermove', ev => { if (!last) return; ev.stopPropagation(); const q = pos(ev); outlineStroke(e, last, q); last = q; drawOutline(e, cv); });
    const up = () => { if (!last) return; last = null; e.live = false; outlineSolve(e); drawPhone(); }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    const r = el('div', 'display:flex;gap:4px;margin:3px 0;'); for (const [t, n, c] of FIG_TOOLS) { const b = pbtn(n, () => { e.tool = t; drawPhone(); }, 'flex:1;text-align:center;padding:5px 2px;color:' + c + ';' + (e.tool === t ? 'outline:2px solid ' + c + ';' : '')); r.appendChild(b); } scr.appendChild(r);
    const sel = el('select', 'width:100%;font:12px sans-serif;padding:5px;border-radius:8px;background:#26262e;color:#eee;border:1px solid #555;margin:3px 0;'); for (const n of [''].concat(FIG_SPOTS)) { const o = el('option', '', n ? (e.pts[n] ? '\u2713 ' : '') + 'Place: ' + FIG_NAME[n] : 'Place a part, then tap it...'); o.value = n; sel.appendChild(o); } sel.value = typeof e.tool === 'string' ? e.tool : ''; sel.addEventListener('change', () => { e.tool = sel.value || 1; drawPhone(); }); scr.appendChild(sel);
    if (e.undo.length) scr.appendChild(pbtn('Undo the last stroke', () => { e.seed = e.undo.pop(); outlineSolve(e); drawPhone(); }, 'text-align:center;'));
    if (e.L) scr.appendChild(pbtn('Save: walk on this picture', () => { saveOutline(e).then(ok => { if (ok) { S.figEdit = null; setHint('Saved. Climb on ' + e.who + ' to walk on the picture.'); drawPhone(); } }).catch(x => { T.log('outline: ' + x.message); setHint('The outline could not be saved (' + x.message + ').'); }); }, 'text-align:center;font-weight:bold;'));
    scr.appendChild(pbtn('Cancel', () => { S.figEdit = null; drawPhone(); }, 'text-align:center;opacity:0.8;'));
  }
  async function saveOutline(e) {
    if (S.dev) { setHint('Stop test mode first, then save the outline.'); return false; } if (!S.pics[e.who] || S.pics[e.who].at !== e.at) { setHint('The picture changed. Start the outline again.'); return false; }
    let n = 0; for (const v of e.L) if (v) n++; if (n < e.w * e.h * 0.02) { setHint('That is too small to walk on. Draw over more of the body.'); return false; }
    S.figs[e.who] = { at: e.at, made: Date.now(), w: e.w, h: e.h, rle: packFig(e.L), pts: e.pts }; await keepFigs(); return true;
  }
  async function keepFigs() { if (!S.dev) await T.files.write('figures.json', JSON.stringify(S.figs)); }

  function drawPicView() { const v = S.picView; if (!v || !v.cv.isConnected || !S.phoneOpen) return; const i = picImage(v.p); if (i) drawPicture(v.cv.getContext('2d'), i, 0, 0, v.cv.width, v.cv.height, (1 - Math.cos((Date.now() - v.t0) / 2600)) / 2); }

  // ---------- the phone: your world's smartphone, as a second view over the map ----------
  // Follows the world's Smartphone rules: Dust, Speck and Inchling phones are on the Micro network, Tiny and larger
  // on the Macro network; the two are apart unless you are bridged (Network Bridge, a dual-network modded phone, or the
  // Moncton Research Laboratory, where the networks are linked). LP and Phone Credits live only on the phone.
  // Only the dual-network apps (LP Bank, cross-size social, rides, delicate tasks) work across both networks.
  // Every button fills the action box; the narrator runs the world's triggers (LP Bank App Open and the rest).
  const MICRO_NET = ['Reduced Dust', 'Dust', 'Speck', 'Inchling'];
  function netOf(band) { return MICRO_NET.indexOf(band) >= 0 ? 'Micro' : 'Macro'; }
  function hasPhone() { const it = S.myItems || []; return !it.length || it.some(n => /\b(smart)?phone\b/i.test(n)); }   // no inventory read: assume the issued phone
  function phoneModded() { return (S.myItems || []).some(n => /dual[- ]?network|modded|modified (?:smart)?phone|bridged phone/i.test(n)); }
  function phoneLinked() {
    const L = DATA.locations[S.loc], nm = L ? L.name : S.loc;
    if (nm === 'Moncton Research Laboratory') return 'the lab\'s linked networks';
    if (phoneModded()) return 'your dual-network phone';
    if (S.bridgeUntil && S.turnNo <= S.bridgeUntil) return 'Network Bridge';
    return null;
  }
  function resNum(o, names) {   // a resource out of characterResources, whatever its shape
    if (o == null) return null;
    const want = n => names.some(x => String(n).toLowerCase() === x.toLowerCase());
    const val = v => typeof v === 'number' ? v : v && typeof v === 'object' ? ['current', 'value', 'amount', 'balance', 'quantity', 'count'].map(k => v[k]).find(x => typeof x === 'number') : null;
    if (Array.isArray(o)) { for (const r of o) if (r && typeof r === 'object' && (want(r.resource) || want(r.name) || want(r.id) || want(r.resourceId))) { const n = val(r); if (n != null) return n; } return null; }
    if (typeof o === 'object') { for (const k in o) if (want(k)) { const n = val(o[k]); if (n != null) return n; } for (const k in o) if (o[k] && typeof o[k] === 'object') { const n = resNum(o[k], names); if (n != null) return n; } }
    return null;
  }
  function readPhone(entry) {
    const r = entry ? entry.characterResources : null;
    if (!S.probedPhone) { S.probedPhone = true; T.log('probe5 characterResources: ' + (r === undefined ? 'missing' : JSON.stringify(r).slice(0, 400))); }
    S.lp = resNum(r, ['LP']); S.credits = resNum(r, ['Phone Credits', 'PhoneCredits', 'credits']);
  }
  function phoneContacts() {   // people you know here and from earlier turns
    const out = []; for (const n in S.cast) if (n !== S.me && !S.cast[n].isPC) out.push(n);
    for (const n in S.phoneLog) if (out.indexOf(n) < 0 && n !== S.me) out.push(n);
    return out.slice(0, 40);
  }
  function canReach(n) {
    const c = S.cast[n], band = c ? c.band : (S.phoneBands[n] || null);
    if (!band) return { ok: true };
    const mine = netOf(S.myBand), theirs = netOf(band);
    return mine === theirs ? { ok: true, net: theirs } : phoneLinked() ? { ok: true, net: theirs, via: phoneLinked() } : { ok: false, net: theirs };
  }
  function logMsg(n, from, text) { (S.phoneLog[n] = S.phoneLog[n] || []).push({ from, text: String(text).slice(0, 300), turn: S.turnNo }); if (S.phoneLog[n].length > 30) S.phoneLog[n].shift(); if (S.cast[n]) S.phoneBands[n] = S.cast[n].band; }
  function phoneFromStory(text) {   // texts and calls the story reports go into the threads
    if (!text) return;
    for (const s of text.replace(/\s+/g, ' ').split(/(?<=[.!?\u2026"])\s+/)) {
      if (!/\b(text(?:s|ed)?|messag(?:es|ed)|DMs?|call(?:s|ed)|rings?|buzz(?:es|ed)|notification|phone)\b/i.test(s)) continue;
      for (const n of phoneContacts()) if (new RegExp('\\b' + n.split(' ')[0] + '\\b').test(s)) { const L = S.phoneLog[n]; if (!L || !L.some(m => m.text === s)) { logMsg(n, n, s); S.phoneNew = (S.phoneNew || 0) + 1; } break; }
    }
  }
  function lpText(v) { return v == null ? '\u2014' : Math.round(v).toLocaleString(); }

  function el(tag, css, text) { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; }
  function pbtn(label, fn, css) { const b = el('button', 'display:block;width:100%;text-align:left;margin:3px 0;padding:6px 8px;border:0;border-radius:9px;background:#26262e;color:#eee;font:12px sans-serif;cursor:pointer;' + (css || ''), label);
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); try { fn(); } catch (x) { T.log('phone: ' + x.message); } }); return b; }
  async function phoneFill(text, tag) { if (tag) queue(tag, 'Phone.'); await fill(text); }
  const APPS = [
    ['messages', 'Messages', '\ud83d\udcac', '#2fb24c'], ['phone', 'Calls', '\ud83d\udcde', '#33a852'], ['lpbank', 'LP Bank', '\ud83d\udc97', '#ec4899'], ['wallet', 'Wallet', '\ud83d\udcb3', '#38bdf8'],
    ['camera', 'Camera', '\ud83d\udcf7', '#6b7280'], ['pictures', 'Pictures', '\ud83d\uddbc\ufe0f', '#0d9488'], ['maps', 'Maps', '\ud83e\udded', '#f59e0b'], ['social', 'Size Match', '\ud83d\udc9e', '#e11d48'], ['rides', 'Rides', '\ud83d\ude97', '#0ea5e9'],
    ['tasks', 'Tiny Tasks', '\ud83e\udea1', '#8b5cf6'], ['lab', 'Kyrennei Lab', '\ud83e\uddea', '#14b8a6'], ['settings', 'Network', '\ud83d\udcf6', '#64748b']
  ];
  function togglePhone() { S.phoneOpen = !S.phoneOpen; if (S.phoneOpen) { S.phoneApp = S.phoneApp || 'home'; S.phoneNew = 0; } drawPhone(); drawBar(); }
  function drawPhone() {
    if (!S.phoneEl) return;
    const P = S.phoneEl; P.textContent = ''; P.style.display = S.phoneOpen ? 'flex' : 'none'; if (!S.phoneOpen) return;
    const net = netOf(S.myBand), link = phoneLinked(), st = S.status || {};
    // status bar
    const sb = el('div', 'display:flex;justify-content:space-between;align-items:center;padding:6px 12px 4px;font:bold 10px sans-serif;color:#ddd;');
    sb.appendChild(el('span', '', st.time ? String(st.time).replace(/^./, c => c.toUpperCase()) : ''));
    sb.appendChild(el('span', 'color:' + (link ? '#facc15' : '#9be7a3'), (link ? '\u21c4 Linked' : net + ' net') + ' \u2582\u2584\u2586'));
    P.appendChild(sb);
    const notch = el('div', 'position:absolute;top:5px;left:50%;transform:translateX(-50%);width:62px;height:14px;background:#000;border-radius:8px;'); P.appendChild(notch);
    const scr = el('div', 'flex:1;overflow-y:auto;padding:4px 10px 8px;color:#eee;font:12px sans-serif;'); P.appendChild(scr);
    const home = el('div', 'display:flex;justify-content:center;padding:6px 0 8px;'); const hb = el('div', 'width:90px;height:5px;border-radius:3px;background:#bbb;cursor:pointer;');
    hb.addEventListener('click', e => { e.stopPropagation(); S.phoneApp = 'home'; S.phoneTo = null; drawPhone(); }); home.appendChild(hb); P.appendChild(home);
    if (!hasPhone()) { scr.appendChild(el('div', 'margin-top:40px;text-align:center;opacity:0.8;', 'No smartphone in your inventory. LP and Phone Credits can only be reached from a linked smartphone.')); return; }
    const head = t => { const h = el('div', 'display:flex;align-items:center;gap:6px;margin:4px 0 8px;'); const bk = el('span', 'cursor:pointer;color:#7cc4ff;', '\u2039 Home'); bk.addEventListener('click', e => { e.stopPropagation(); S.phoneApp = 'home'; S.phoneTo = null; drawPhone(); }); h.appendChild(bk); h.appendChild(el('b', 'margin-left:auto;margin-right:auto;', t)); scr.appendChild(h); };
    const note = t => scr.appendChild(el('div', 'opacity:0.7;font-size:11px;margin:4px 0;', t));
    const people = (filter) => phoneContacts().filter(filter || (() => true));
    const app = S.phoneApp || 'home';
    if (app === 'pictures') { picturesApp(scr, head, note); return; }
    if (app === 'home') {
      const w = el('div', 'text-align:center;margin:10px 0 12px;'); w.appendChild(el('div', 'font:bold 26px sans-serif;', st.time ? String(st.time).replace(/^./, c => c.toUpperCase()) : 'Phone'));
      w.appendChild(el('div', 'opacity:0.7;font-size:11px;', (st.day ? 'Day ' + st.day + ' \u00b7 ' : '') + (S.me ? S.me + ' \u00b7 ' + S.myBand + ' \u00b7 ' + net + ' network' : ''))); scr.appendChild(w);
      const lpw = el('div', 'background:linear-gradient(135deg,#ec4899,#8b1d5c);border-radius:12px;padding:8px 10px;margin-bottom:10px;');
      lpw.appendChild(el('div', 'font-size:10px;opacity:0.85;', 'LP balance')); lpw.appendChild(el('div', 'font:bold 18px sans-serif;', lpText(S.lp) + ' LP')); scr.appendChild(lpw);
      const grid = el('div', 'display:grid;grid-template-columns:repeat(4,1fr);gap:10px 4px;');
      const atLab = ((DATA.locations[S.loc] || {}).name || S.loc) === 'Moncton Research Laboratory';
      for (const [id, name, ic, col] of APPS) {
        if (id === 'lab' && !atLab) continue;
        const a = el('div', 'text-align:center;cursor:pointer;'); const icon = el('div', 'width:40px;height:40px;margin:0 auto 3px;border-radius:11px;display:flex;align-items:center;justify-content:center;font-size:20px;background:' + col + ';position:relative;', ic);
        if (id === 'messages' && S.phoneNew) icon.appendChild(el('span', 'position:absolute;top:-4px;right:-4px;background:#ef4444;border-radius:8px;font:bold 9px sans-serif;padding:1px 4px;', String(S.phoneNew)));
        a.appendChild(icon); a.appendChild(el('div', 'font-size:9.5px;', name));
        a.addEventListener('click', e => { e.stopPropagation(); S.phoneApp = id; if (id === 'messages') S.phoneNew = 0; drawPhone(); }); grid.appendChild(a);
      }
      scr.appendChild(grid); return;
    }
    if (app === 'messages' || app === 'phone') {
      const isMsg = app === 'messages';
      if (isMsg && S.phoneTo) {   // one thread
        const n = S.phoneTo, r = canReach(n); head(n);
        if (r.via) note('Across networks through ' + r.via + '.');
        const th = el('div', 'display:flex;flex-direction:column;gap:4px;margin-bottom:8px;');
        for (const m of (S.phoneLog[n] || []).slice(-14)) { const mine = m.from === S.me; th.appendChild(el('div', 'max-width:85%;padding:5px 8px;border-radius:12px;font-size:11.5px;' + (mine ? 'align-self:flex-end;background:#2f7cf6;' : 'align-self:flex-start;background:#3a3a44;'), m.text)); }
        if (!(S.phoneLog[n] || []).length) note('No messages yet.');
        scr.appendChild(th);
        if (!r.ok) { note(n + ' is on the ' + r.net + ' network and you are on the ' + netOf(S.myBand) + ' network. Bridge first.'); scr.appendChild(pbtn('Use Network Bridge', () => { S.bridgeUntil = S.turnNo + 1; drawPhone(); phoneFill('I use Network Bridge to connect my smartphone to both the Micro and Macro networks.'); })); return; }
        const ta = el('textarea', 'width:100%;box-sizing:border-box;height:52px;border-radius:10px;border:0;padding:6px;background:#1c1c22;color:#eee;font:12px sans-serif;resize:none;');
        ta.placeholder = 'Text ' + n + '\u2026'; ta.addEventListener('keydown', e => e.stopPropagation()); scr.appendChild(ta);
        scr.appendChild(pbtn('Send', () => { const t = ta.value.trim(); if (!t) return; logMsg(n, S.me, t); drawPhone(); phoneFill('I text ' + n + ' on my smartphone: "' + t + '"', '[Map: I send ' + n + ' a text from my smartphone' + (r.via ? ', across networks through ' + r.via : '') + '.]'); }, 'background:#2f7cf6;text-align:center;'));
        scr.appendChild(pbtn('\ud83d\udcde Call ' + n, () => phoneFill('I call ' + n + ' on my smartphone.')));
        return;
      }
      head(isMsg ? 'Messages' : 'Calls');
      const list = people(); if (!list.length) note('No contacts yet. People you meet show up here.');
      for (const n of list) { const r = canReach(n), c = S.cast[n], last = (S.phoneLog[n] || []).slice(-1)[0];
        const row = pbtn((isMsg ? '' : '\ud83d\udcde ') + n + (c ? '  \u00b7  ' + c.band : '') + (r.ok ? '' : '  \u00b7  ' + r.net + ' only') + (isMsg && last ? '\n' + (last.from === S.me ? 'You: ' : '') + last.text.slice(0, 40) : ''), () => { if (isMsg) { S.phoneTo = n; drawPhone(); } else if (r.ok) phoneFill('I call ' + n + ' on my smartphone.'); else { S.bridgeUntil = S.turnNo + 1; phoneFill('I use Network Bridge, then call ' + n + ' on my smartphone.'); } }, 'white-space:pre-line;' + (r.ok ? '' : 'opacity:0.6;'));
        scr.appendChild(row); }
      return;
    }
    if (app === 'lpbank') {
      head('LP Bank'); const card = el('div', 'background:linear-gradient(135deg,#ec4899,#6b1446);border-radius:14px;padding:12px;margin-bottom:8px;');
      card.appendChild(el('div', 'font-size:10px;opacity:0.85;', 'LP balance')); card.appendChild(el('div', 'font:bold 24px sans-serif;', lpText(S.lp))); card.appendChild(el('div', 'font-size:10px;opacity:0.8;', 'Up to 1,000,000,000 LP. Stored only on this phone.')); scr.appendChild(card);
      scr.appendChild(pbtn('Open LP Bank (balance and tips)', () => phoneFill('I open the LP Bank app on my smartphone.')));
      if (MICRO_NET.indexOf(S.myBand) >= 0) for (const n of Object.keys(S.npcPos).filter(n => S.cast[n] && !S.npcPos[n].gone).slice(0, 8)) scr.appendChild(pbtn('LP Balance Sight on ' + n, () => phoneFill('I use LP Balance Sight on ' + n + '.')));
      return;
    }
    if (app === 'wallet') {
      head('Wallet'); const card = el('div', 'background:linear-gradient(135deg,#38bdf8,#0c4a6e);border-radius:14px;padding:12px;margin-bottom:8px;');
      card.appendChild(el('div', 'font-size:10px;opacity:0.85;', 'Phone Credits')); card.appendChild(el('div', 'font:bold 22px sans-serif;', lpText(S.credits))); scr.appendChild(card);
      card.appendChild(el('div', 'font-size:10px;opacity:0.8;margin-top:4px;', 'LP: ' + lpText(S.lp)));
      scr.appendChild(pbtn('Check my balance', () => phoneFill('I check my Phone Credits balance on my smartphone.')));
      for (const n of people(n => canReach(n).ok).slice(0, 6)) scr.appendChild(pbtn('Send Phone Credits to ' + n, () => phoneFill('I send Phone Credits to ' + n + ' from my smartphone.')));
      scr.appendChild(pbtn('Shop online with Phone Credits', () => phoneFill('I browse an online shop on my smartphone and pay with Phone Credits.')));
      return;
    }
    if (app === 'camera') {
      head('Camera');
      scr.appendChild(pbtn('\ud83d\udcf7 Snap the map view', () => { try { const c = document.createElement('canvas'); c.width = 180; c.height = 110; c.getContext('2d').drawImage(V3.photo(), 0, 0, 180, 110); S.photos.unshift({ src: c.toDataURL('image/jpeg', 0.7), turn: S.turnNo, where: (S.map && S.map.name) || '' }); if (S.photos.length > 12) S.photos.pop(); drawPhone(); } catch (e) { T.log('camera: ' + e.message); } }, 'text-align:center;background:#4b5563;'));
      const here = Object.keys(S.npcPos).filter(n => S.cast[n] && !S.npcPos[n].gone);
      for (const n of here.slice(0, 6)) scr.appendChild(pbtn('Take a photo of ' + n, () => phoneFill('I take a photo of ' + n + ' with my smartphone.')));
      scr.appendChild(pbtn('Take a selfie', () => phoneFill('I take a selfie with my smartphone.')));
      if (S.photos.length) { scr.appendChild(el('div', 'margin-top:6px;font-weight:bold;', 'Photos (this session)')); const g = el('div', 'display:grid;grid-template-columns:1fr 1fr;gap:4px;');
        for (const p of S.photos) { const im = el('img', 'width:100%;border-radius:6px;'); im.src = p.src; im.title = p.where; g.appendChild(im); } scr.appendChild(g); }
      return;
    }
    if (app === 'maps') {
      head('Maps'); const L = DATA.locations[S.loc]; note('You are at ' + ((L && L.name) || S.loc || '?') + (S.map ? ', ' + S.map.name : '') + '.');
      scr.appendChild(pbtn('\ud83e\udded Show me on the map', () => { goToScene(); }));
      const here = Object.keys(S.npcPos).filter(n => S.cast[n] && !S.npcPos[n].gone).map(n => [n, Math.hypot(S.npcPos[n].x - S.px, S.npcPos[n].y - S.py) / (40 * sOf(S.myBand) * 0.5)]).sort((a, b) => a[1] - b[1]);
      for (const [n, d] of here.slice(0, 6)) note(n + ': ' + (d >= 1e4 ? (d / 1000).toFixed(0) + 'k' : Math.round(d).toLocaleString()) + ' steps');
      const reg = L && L.region, near = Object.values(DATA.locations).filter(l => l !== L && (!reg || l.region === reg)).slice(0, 12);
      scr.appendChild(el('div', 'margin-top:6px;font-weight:bold;', 'Navigate to'));
      for (const l of near) scr.appendChild(pbtn(l.name, () => phoneFill('I follow my phone\'s navigation to ' + l.name + '.')));
      return;
    }
    if (app === 'social') {
      head('Size Match'); note('Cross-size dating and social, on both networks. Identity checks, ratings and reporting.');
      const here = Object.keys(S.npcPos).filter(n => S.cast[n] && !S.npcPos[n].gone && !S.cast[n].isPC);
      for (const n of here.slice(0, 8)) { const c = S.cast[n]; scr.appendChild(pbtn('\ud83d\udc9e ' + n + ' \u00b7 ' + c.band + ' \u00b7 ' + (c.species || ''), () => phoneFill('I find ' + n + '\'s profile on a cross-size dating app on my smartphone and send them a message.'))); }
      scr.appendChild(pbtn('Browse profiles nearby', () => phoneFill('I browse a cross-size dating and social app on my smartphone for people nearby.')));
      scr.appendChild(pbtn('Update my profile', () => phoneFill('I update my profile on a cross-size dating app on my smartphone.')));
      return;
    }
    if (app === 'rides') {
      head('Rides'); const micro = net === 'Micro';
      note(micro ? 'Request transport from a Macro driver.' : 'Micro users near you can ask you for a ride.');
      if (micro) { scr.appendChild(pbtn('Request a ride from a Macro', () => phoneFill('I request a ride from a Macro user on a ride app on my smartphone.')));
        scr.appendChild(pbtn('Request assistance', () => phoneFill('I request assistance from a Macro user on a ride and assistance app on my smartphone.'))); }
      else { scr.appendChild(pbtn('Go online as a driver', () => phoneFill('I go online on a ride app on my smartphone to give Micro users rides.')));
        scr.appendChild(pbtn('Accept a ride request', () => phoneFill('I accept a ride request from a Micro user on my smartphone\'s ride app.'))); }
      return;
    }
    if (app === 'tasks') {
      head('Tiny Tasks'); const micro = net === 'Micro';
      note(micro ? 'Macro users hire Micro users for small, precise jobs. Escrow and ratings.' : 'Hire a Micro user for a small, precise job. Escrow and ratings.');
      if (micro) { scr.appendChild(pbtn('Browse delicate jobs', () => phoneFill('I browse delicate-task jobs posted by Macro users on my smartphone.'))); scr.appendChild(pbtn('Take the best-paying job', () => phoneFill('I take the best-paying delicate task on the marketplace app on my smartphone.'))); }
      else { scr.appendChild(pbtn('Post a delicate task', () => phoneFill('I post a delicate task for a Micro user on the marketplace app on my smartphone.'))); scr.appendChild(pbtn('Hire someone who applied', () => phoneFill('I hire a Micro user who applied to my delicate task on my smartphone.'))); }
      return;
    }
    if (app === 'lab') {
      head('Kyrennei Lab'); note('Private lab apps on the linked Micro and Macro networks.');
      for (const [t, a] of [['Internal chat', 'I open the Kyrennei Lab internal chat app on my smartphone.'], ['Book a scanner appointment', 'I book a scanner appointment through the Kyrennei Lab app on my smartphone.'], ['Carpet-route navigation', 'I open carpet-route navigation in the Kyrennei Lab app to find my way.'], ['Equipment request', 'I put in an equipment request through the Kyrennei Lab app on my smartphone.'], ['Sample records', 'I check my sample records in the Kyrennei Lab app on my smartphone.'], ['Emergency services', 'I call the lab\'s emergency services through the Kyrennei Lab app.']])
        scr.appendChild(pbtn(t, () => phoneFill(a)));
      return;
    }
    if (app === 'settings') {
      head('Network');
      note('This phone: ' + net + ' network (' + S.myBand + ').'); note(link ? 'Bridged to both networks through ' + link + '.' : 'Micro and Macro networks are separate. Only the dual-network apps (LP Bank, Size Match, Rides, Tiny Tasks) cross between them.');
      scr.appendChild(pbtn('Use Network Bridge (this turn and next)', () => { S.bridgeUntil = S.turnNo + 1; drawPhone(); phoneFill('I use Network Bridge to connect my smartphone to both the Micro and Macro networks.'); }));
      if (!phoneModded()) scr.appendChild(pbtn('Ask about a dual-network mod', () => phoneFill('I ask about getting my smartphone modified to connect natively to both the Micro and Macro networks.')));
      return;
    }
  }
  // ---------- Combat State: private, kept in the save on each character ----------
  // Everyone is Off until something clear says otherwise. Yours follows your own action; an NPC's follows the "Combat State: On/Off"
  // note in their hidden information, or an open attack or activation in the story. Unclear: no change. The map never shows theirs.
  function combatHere() { return !isContinentLoc(); }   // it does not exist in the Micro Source World
  function combatOf(n) { return (S.combat[n] && S.combat[n].state) || 'Off'; }
  function setCombat(n, state, why) {
    if (!n || !combatHere() || combatOf(n) === state && S.combat[n]) return; const was = combatOf(n); S.combat[n] = { state, turn: S.turnNo }; S.combatPend[n] = true;
    if (was !== state) { S.combatLog.push({ who: n, state, turn: S.turnNo, why: String(why || '').slice(0, 80) }); if (S.combatLog.length > 200) S.combatLog.shift(); if (n === S.me) { T.log('combat: yours is ' + state); drawBar(); } }
  }
  function combatNote(entry) {   // what the world's own hidden notes say
    let got = null; (function walk(o, d, key) { if (!o || d > 5) return; if (typeof o === 'string') { if (!/hidden|info|status|state|note|combat/i.test(key)) return; const re = /combat[ _]state\s*(?:is|:|=|-)?\s*(?:currently\s+|now\s+|set to\s+)?["']?(on|off)\b(?!\s*(?:or|\/))/gi; let q; while ((q = re.exec(o))) got = /on/i.test(q[1]) ? 'On' : 'Off'; return; }
      if (typeof o === 'object') for (const k in o) if (!/^vp$|abilit|trait|skill/i.test(k)) walk(o[k], d + 1, Array.isArray(o) ? key : /hidden|info|note|combat/i.test(key) ? key : k); })(entry, 0, ''); return got;
  }
  function readCombat(n, entry) {
    const v = entry && entry.vp && entry.vp[ID] && entry.vp[ID].combat; if (!S.combatPend[n]) { if (v && /^(On|Off)$/.test(v.state)) S.combat[n] = { state: v.state, turn: v.turn || 0 }; else delete S.combat[n]; }   // the save is the record, so an undone turn is undone here too
    const note = combatNote(entry), seen = v && v.note;
    if (n === S.me && S.combatPend[n]) { if (note) S.combatNotes[n] = note; return; }   // your own line this turn is the newer word
    if (note && note !== seen) { S.combatNotes[n] = note; setCombat(n, note, 'their notes'); S.combatPend[n] = true; } else if (seen) S.combatNotes[n] = seen;
  }
  function combatFromLine(text) {
    const t = String(text || '').replace(/\[[^\]]*\]/g, ' '); if (!/\bI\b|\bmy\b/i.test(t) || !/combat state/i.test(t) || /\b(don't|do not|won't|not going to|without)\b/i.test(t.replace(/\u2019/g, "'"))) return;
    const q = t.match(/combat state(?! activation)\s*(?:to\s+|back\s+)?(on|off)\b/i) || t.match(/\bturn(?:ing)?\s+(on|off)\s+(?:my\s+)?combat state/i);
    if (q) setCombat(S.me, /on/i.test(q[1]) ? 'On' : 'Off', 'your action');
    else if (/\b(deactivat\w*|leave|exit|end|drop|disable)\b[^.]{0,30}combat state/i.test(t)) setCombat(S.me, 'Off', 'your action');
    else if (/\b(activate|enter|enable)\b[^.]{0,20}combat state/i.test(t)) setCombat(S.me, 'On', 'your action');
    else if (/\b(use|toggle)\b[^.]{0,20}combat state/i.test(t)) setCombat(S.me, combatOf(S.me) === 'On' ? 'Off' : 'On', 'your action');
  }
  function combatFromStory(text) {
    if (!text || !combatHere()) return; const names = Object.keys(S.cast);
    for (const s of text.replace(/["\u201c][^"\u201d]*["\u201d]/g, ' ').replace(/\s+/g, ' ').split(/(?<=[.!?\u2026])\s+/)) {
      let who = null, pos = 1e9; for (const n of names) { const i = s.search(new RegExp('\\b' + n.split(' ')[0].replace(/[^\w'-]/g, '') + '\\b')); if (i >= 0 && i < pos) { pos = i; who = n; } }
      if (!who || who === S.me || pos > 24) continue; const t = s.slice(pos).replace(/\u2019/g, "'"); if (/\b(not|n't|never|almost|if|would|could|might|pretends?|playful\w*|sparring)\b/i.test(t)) continue;
      if (/\b(deactivates?|drops?|ends?|turns? off)\b[^.]{0,25}combat state|combat state (?:goes |turns |switches )?off\b/i.test(t)) setCombat(who, 'Off', 'story');
      else if (/\b(activates?|enters?|turns? on)\b[^.]{0,25}combat state|combat state (?:goes |turns |switches )?on\b/i.test(t) || /^\S+(?: [A-Z]\S+)?(?: \w+ly)? (attacks|lunges at|strikes at|slashes at|swings at|charges at)\b/.test(t)) setCombat(who, 'On', 'story');
    }
  }
  async function saveCombat() {   // only what changed; a refused write is tried again next turn
    if (S.dev) return;
    const names = Object.keys(S.combatPend).filter(n => S.cast[n] && S.cast[n].key && S.combat[n]).slice(0, 200); if (!names.length) return; const edits = [], secs = new Set();
    for (const n of names) { const c = S.cast[n], base = [c.sec, c.key, 'vp'], v = { state: S.combat[n].state, turn: S.combat[n].turn }; if (S.combatNotes[n]) v.note = S.combatNotes[n]; secs.add(c.sec); edits.push({ op: 'merge', path: base, value: {} }, { op: 'merge', path: base.concat(ID), value: { combat: v } }); }
    try { const q = await T.save.edit(Array.from(secs), edits); if (q && q.ok) for (const n of names) delete S.combatPend[n]; else T.log('combat: not saved yet: ' + ((q && q.error) || 'no answer')); } catch (e) { T.log('combat: not saved yet: ' + e.message); }
  }
  function combatTag() { return S.me && combatHere() && combatOf(S.me) === 'On' ? '[Map: My Combat State is On. This is private to me.]' : ''; }
  // What a step means. It gives your own state only, whatever theirs is, so the line never gives a secret away.
  function damageRule(a, b) {
    if (!combatHere()) return 'There is no Combat State in the Micro Source World: ordinary cross-band step damage applies.';
    if (a === S.me || b === S.me) return combatOf(S.me) === 'On' ? 'My Combat State is On, so cross-band step damage applies.' : 'My Combat State is Off: it does damage only if the other one\'s private Combat State is On; otherwise zero damage, pressure only. Do not reveal which.';
    return 'It does damage only if at least one of them has Combat State On; otherwise zero damage, pressure only. Do not reveal either state.';
  }
  function toggleCombat() { fill('I use Combat State Activation to turn my Combat State ' + (combatOf(S.me) === 'On' ? 'Off' : 'On') + '.'); }

  function saveSettings() { try { T.settings.save({ warp: S.warpSet, devSet: S.devSet || null, stompOff: !!S.stompOff, cam3: V3.keep() }).catch(() => {}); } catch (e) {} }
  // ================================================================================================
  // ---------- the 3D view ----------
  // The place, the people and the moment, drawn with WebGL2. It keeps no game state of its own: it reads the map's,
  // and only adds a camera. Everything inside has its own scope, so its helpers never meet the map's helpers of the same name.
  const V3 = (function () {
  // ---------- colours and materials ----------
  const colCache = {};
  function rgb(c) {   // any colour the maps use -> [r, g, b] 0..255
    if (Array.isArray(c)) return c; if (colCache[c]) return colCache[c];
    let o = [200, 60, 200], m;
    if ((m = /^#([0-9a-f]{3})$/i.exec(c))) o = m[1].split('').map(h => parseInt(h + h, 16));
    else if ((m = /^#([0-9a-f]{6})/i.exec(c))) o = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    else if ((m = /^hsla?\(\s*([\d.]+)[,\s]+([\d.]+)%[,\s]+([\d.]+)%/.exec(c))) o = hsl(+m[1], +m[2], +m[3]);
    else if ((m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(c))) o = [+m[1], +m[2], +m[3]];
    return colCache[c] = o;
  }
  function hsl(h, s, l) { h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(100, s)) / 100; l = Math.max(0, Math.min(100, l)) / 100; const f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; }
  const mul = (c, k) => [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)];
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const MAT = { plain: 0, water: 1, leaf: 2, planks: 3, tiles: 4, carpet: 5, grass: 6, sand: 7, stone: 8, wall: 9, metal: 10, glow: 11, wood: 12, floor: 13, glass: 14, fur: 15, cloth: 16, stripes: 17, disc: 18, ring: 19, ceiling: 20, cap: 21, duct: 22, pane: 23, tower: 24, scale: 25, skin: 26, hair: 27 };

  // ---------- a growing triangle mesh: position, normal + material, colour ----------
  function Mesh() { this.cap = 4096; this.n = 0; this.buf = new ArrayBuffer(this.cap * 20); this.views(); }
  Mesh.prototype.views = function () { this.f = new Float32Array(this.buf); this.i = new Int8Array(this.buf); this.u = new Uint8Array(this.buf); };
  Mesh.prototype.v = function (x, y, z, nx, ny, nz, c, m) {
    if (this.n >= this.cap) { const o = this.u; this.cap *= 2; this.buf = new ArrayBuffer(this.cap * 20); this.views(); this.u.set(o); }
    const a = this.n * 5, b = this.n * 20; this.f[a] = x; this.f[a + 1] = y; this.f[a + 2] = z;
    this.i[b + 12] = nx * 127; this.i[b + 13] = ny * 127; this.i[b + 14] = nz * 127; this.u[b + 15] = m;
    this.u[b + 16] = c[0]; this.u[b + 17] = c[1]; this.u[b + 18] = c[2]; this.u[b + 19] = 255; this.n++;
  };
  Mesh.prototype.tri = function (a, b, c, col, m) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.v(a[0], a[1], a[2], nx, ny, nz, col, m); this.v(b[0], b[1], b[2], nx, ny, nz, col, m); this.v(c[0], c[1], c[2], nx, ny, nz, col, m);
  };
  Mesh.prototype.quad = function (a, b, c, d, col, m) { this.tri(a, b, c, col, m); this.tri(a, c, d, col, m); };
  // a box standing on y: centred on x and z; tx, tz shrink its top
  Mesh.prototype.box = function (x, y, z, w, h, d, col, m, tx, tz, turn) {
    const a = w / 2, b = d / 2, A = a * (tx === undefined ? 1 : tx), B = b * (tz === undefined ? 1 : tz), co = turn ? Math.cos(turn) : 1, si = turn ? Math.sin(turn) : 0;
    const p = (X, Y, Z) => [x + X * co - Z * si, y + Y, z + X * si + Z * co];
    const q = [p(-a, 0, -b), p(a, 0, -b), p(a, 0, b), p(-a, 0, b), p(-A, h, -B), p(A, h, -B), p(A, h, B), p(-A, h, B)];
    this.quad(q[7], q[6], q[5], q[4], col, m); this.quad(q[3], q[2], q[6], q[7], col, m); this.quad(q[1], q[0], q[4], q[5], col, m);
    this.quad(q[0], q[3], q[7], q[4], col, m); this.quad(q[2], q[1], q[5], q[6], col, m);
  };
  Mesh.prototype.cyl = function (x, y, z, r0, r1, h, col, m, seg, cap) {
    seg = seg || 8; for (let i = 0; i < seg; i++) {
      const a = i / seg * Math.PI * 2, b = (i + 1) / seg * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), k = (r0 - r1) / (h || 1), l = Math.hypot(1, k);
      const P = (c, s, r, yy) => this.v(x + c * r, yy, z + s * r, c / l, k / l, s / l, col, m);
      P(cb, sb, r0, y); P(ca, sa, r0, y); P(ca, sa, r1, y + h); P(cb, sb, r0, y); P(ca, sa, r1, y + h); P(cb, sb, r1, y + h);
      if (r1 > 0 && cap !== false) this.tri([x, y + h, z], [x + cb * r1, y + h, z + sb * r1], [x + ca * r1, y + h, z + sa * r1], col, m);
    }
  };
  // a lying cylinder along x (axis 0) or z (axis 1)
  Mesh.prototype.log = function (x, y, z, r, len, col, m, axis, end) {
    const seg = 9, P = (u, c, s) => axis ? [x + c * r, y + s * r, z + u] : [x + u, y + s * r, z + c * r];
    for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2, b = (i + 1) / seg * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), h = len / 2;
      this.quad(P(-h, ca, sa), P(h, ca, sa), P(h, cb, sb), P(-h, cb, sb), col, m); this.tri(P(h, 0, 0), P(h, cb, sb), P(h, ca, sa), end || col, m); this.tri(P(-h, 0, 0), P(-h, ca, sa), P(-h, cb, sb), end || col, m); }
  };
  // a ball, smooth, or lumpy like leaves and rock when given a random source
  Mesh.prototype.ball = function (x, y, z, rx, ry, rz, col, m, seg, rings, R, rough) {
    seg = seg || 8; rings = rings || 5; const pt = [];
    for (let j = 0; j <= rings; j++) { const row = [], t = j / rings * Math.PI; for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2, k = R && j && j < rings ? 1 + (R() - 0.5) * (rough || 0.3) : 1; row.push([Math.sin(t) * Math.cos(a) * k, Math.cos(t) * k, Math.sin(t) * Math.sin(a) * k]); } pt.push(row); }
    const W = p => [x + p[0] * rx, y + p[1] * ry, z + p[2] * rz], V = p => { const n = [p[0] / rx, p[1] / ry, p[2] / rz], l = Math.hypot(n[0], n[1], n[2]) || 1, w = W(p); this.v(w[0], w[1], w[2], n[0] / l, n[1] / l, n[2] / l, col, m); };
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const i2 = (i + 1) % seg, a = pt[j][i], b = pt[j][i2], c = pt[j + 1][i2], d = pt[j + 1][i];
      if (R) { if (j) this.tri(W(a), W(b), W(c), col, m); if (j < rings - 1) this.tri(W(a), W(c), W(d), col, m); } else { if (j) { V(a); V(b); V(c); } if (j < rings - 1) { V(a); V(c); V(d); } } }
  };
  Mesh.prototype.data = function () { return new Uint8Array(this.buf, 0, this.n * 20); };
  // ---------- micro cities: thousands of buildings in one strict pattern. From above, geometric dust; from its streets, a skyline ----------
  // Every building comes from a formula, so the same formula also says what is solid where you walk.
  function City(o) {   // o: {x, y, r, band, seed, kind, needle}
    this.x = o.x; this.z = o.y; this.R = o.r; this.h = 40 * sOf(o.band); this.seed = o.seed | 0; this.kind = o.kind; this.needle = !!o.needle; this.p = Math.max(this.h * (o.needle ? 14 : 9), o.r / (o.needle ? 135 : 62)); this.lift = this.h * 0.5; this.lv = {}; this.top = o.needle ? o.r * 2.25 : this.p * 9;
  }
  City.prototype.tall = function (a, b, q) {   // height of a building from its place in the pattern; mirrored places match
    const v = hsh(a, b, this.seed), w = hsh(a, b, this.seed + 7); if (w < 0.055) return 0; const g = (m, s) => Math.exp(-((q - m) / s) * ((q - m) / s));
    return (0.45 + v * v * 1.1) * (1 + 6.5 * g(0, 0.2) + 2.4 * g(0.56, 0.055) + 1.3 * g(0.9, 0.05)) * (v > 0.93 ? 1.8 : 1);
  };
  City.prototype.each = function (p, fn) {   // all buildings at pitch p: fn(x, z, turn, width, depth, height, seed)
    const R = this.R, T = Math.PI * 2;
    if (this.kind === 'polar') { for (let i = 1; (i + 1) * p < R * 0.97; i++) { const c = this.ring(i, p); if (!c) continue; for (let s = 0; s < 8; s++) for (let j = 0; j < c.n; j++) { const t = this.tall(i, Math.min(j, c.n - 1 - j), c.r / R), a = s * T / 8 + c.a0 + (j + 0.5) * c.da; fn(Math.cos(a) * c.r, Math.sin(a) * c.r, a, c.da * c.r * 0.72, p * 0.7, t * p, hsh(i, j + s * 99, 3)); } } return; }
    const n = Math.floor(R / p); for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const t = this.cell(i, j, p); if (t === null) continue; fn(i * p, j * p, 0, p * 0.72, p * 0.72, t * p, hsh(i, j, 3)); }
  };
  City.prototype.ring = function (i, p) { const R = this.R, r = (i + 0.5) * p, q = r / R; if (q < (this.needle ? 0.075 : 0.05) || i % 9 === 0 || Math.abs(q - 0.56) < Math.max(0.012, 0.5 * p / R)) return null; const gap = 0.85 * p / r, w = Math.PI / 4 - gap * 2; if (w <= 0) return null; const n = Math.max(1, Math.round(w * r / p)); return { r, n, a0: gap, da: w / n }; };
  City.prototype.cell = function (i, j, p) { const a = Math.abs(i), b = Math.abs(j), R = this.R, x = a * p, z = b * p; if (a % 7 === 0 || b % 7 === 0) return null; if (this.kind === 'star' ? Math.min(Math.max(x, z) / 0.7, (x + z) / 0.99) > R : Math.max(x, z, (x + z) * 0.72) > R * 0.94) return null; return this.tall(Math.min(a, b), Math.max(a, b), Math.max(x, z) / R); };
  City.prototype.at = function (x, z, pad) {   // height of what stands at a point (0: a street or a park), pad: half a body
    x -= this.x; z -= this.z; const r = Math.hypot(x, z), p = this.p; if (r > this.R) return 0; if (this.needle && r < this.R * 0.034 + pad) return this.top;
    if (this.kind === 'polar') { const i = Math.floor(r / p), c = i > 0 && (i + 1) * p < this.R * 0.97 ? this.ring(i, p) : null; if (!c || Math.abs(r - c.r) > p * 0.35 + pad) return 0; let a = Math.atan2(z, x); if (a < 0) a += Math.PI * 2; a %= Math.PI / 4; const j = Math.floor((a - c.a0) / c.da); if (j < 0 || j >= c.n || Math.abs(a - c.a0 - (j + 0.5) * c.da) * r > c.da * c.r * 0.36 + pad) return 0; return this.tall(i, Math.min(j, c.n - 1 - j), c.r / this.R) * p; }
    const i = Math.round(x / p), j = Math.round(z / p); if (Math.max(Math.abs(x - i * p), Math.abs(z - j * p)) > p * 0.36 + pad) return 0; return (this.cell(i, j, p) || 0) * p;
  };
  City.prototype.list = function (level) {   // the instances of one level of detail: x, z, cos, sin, w, h, d, seed
    const p = this.p * Math.pow(2, level), G = 6, bin = []; for (let i = 0; i < G * G; i++) bin.push([]); const R = this.R, q = v => Math.max(0, Math.min(G - 1, Math.floor((v + R) / (2 * R) * G))); this.each(p, (x, z, a, w, d, h, s) => { if (h > 0) bin[q(z) * G + q(x)].push(x, z, Math.cos(a), Math.sin(a), d, h, w, s); });   // sorted into squares, so only those in view are drawn
    let n = 0; for (const b of bin) n += b.length; const data = new Float32Array(n), parts = []; n = 0; bin.forEach((b, i) => { data.set(b, n); parts.push([n / 8, b.length / 8, ((i % G) + 0.5) * 2 * R / G - R, (Math.floor(i / G) + 0.5) * 2 * R / G - R, R / G * 1.5 + p * 9]); n += b.length; }); return { data, parts };
  };
  City.prototype.base = function () {   // the paved plate it stands on, its ring roads and avenues, and the tower
    const M = new Mesh(), R = this.R, y = this.lift, seg = this.kind === 'polar' ? 96 : this.kind === 'star' ? 8 : 8, P = (r, a, h) => [Math.cos(a) * r, h, Math.sin(a) * r], T = Math.PI * 2, off = seg === 8 ? Math.PI / 8 : 0, E = seg === 8 ? 1.06 : 1.02;
    const band = (r0, r1, h, c) => { for (let i = 0; i < 96; i++) { const a = i / 96 * T, b = (i + 1) / 96 * T; M.quad(P(r1, b, h), P(r1, a, h), P(r0, a, h), P(r0, b, h), c, MAT.plain); } };
    for (let i = 0; i < seg; i++) { const a = i / seg * T + off, b = (i + 1) / seg * T + off; M.tri([0, y, 0], P(R * E, b, y), P(R * E, a, y), [128, 126, 126], MAT.stone); M.quad(P(R * E, b, -(this.sink || 0)), P(R * E, a, -(this.sink || 0)), P(R * E, a, y), P(R * E, b, y), [150, 146, 140], MAT.plain); }
    const e = this.h * 0.03, p = this.p; if (this.kind === 'polar') { band(R * 0.97, R * 0.995, y + e, [196, 190, 178]); band(R * 0.56 - p * 0.35, R * 0.56 + p * 0.35, y + e, [214, 176, 96]); }
    for (let i = 0; i < 8; i += this.kind === 'polar' ? 1 : 2) { const a = i * T / 8, c = Math.cos(a), s = Math.sin(a), w = p * 0.12, L = R * (this.kind === 'star' ? 0.68 : 0.93); M.quad([c * p - s * w, y + e * 1.5, s * p + c * w], [c * L - s * w, y + e * 1.5, s * L + c * w], [c * L + s * w, y + e * 1.5, s * L - c * w], [c * p + s * w, y + e * 1.5, s * p - c * w], [214, 204, 178], MAT.stone); }
    if (this.needle) { const H = this.top, r = R * 0.034, k = [[0, 1], [0.06, 0.72], [0.3, 0.56], [0.55, 0.42], [0.74, 0.34], [0.86, 0.1], [1, 0.012]]; band(0, R * 0.07, y + e, [206, 200, 190]); for (let i = 0; i + 1 < k.length; i++) { const [a, ra] = k[i], [b, rb] = k[i + 1]; M.cyl(0, y + a * H, 0, r * ra, r * rb, (b - a) * H, i & 1 ? [186, 206, 222] : [206, 214, 224], MAT.metal, 16, false); }
      for (const [a, w, g] of [[0.06, 1.05, 0], [0.3, 0.8, 1], [0.55, 0.64, 1], [0.74, 0.9, 0], [0.765, 0.7, 1]]) { M.cyl(0, y + a * H, 0, r * w, r * w, H * 0.007, g ? [120, 226, 255] : [236, 232, 220], g ? MAT.glow : MAT.metal, 16); M.cyl(0, y + a * H, 0, r * w * 0.5, r * w, -H * 0.006, [120, 126, 136], MAT.metal, 16, false); } for (let i = 0; i < 8; i++) { const a = i * T / 8 + T / 16; M.box(Math.cos(a) * r * 1.15, y, Math.sin(a) * r * 1.15, r * 0.3, H * 0.075, r * 0.3, [170, 182, 196], MAT.metal, 0.4, 0.4, a); } }
    return M;
  };
  function citiesOf(m, ground) {   // the cities of a map; on a continent each has a ring of satellite towns
    const out = []; if (m.crown) out.push(new City({ x: m.crown.x, y: m.crown.y, r: m.crown.r, band: m.crown.band, seed: 11, kind: 'polar', needle: true }));
    (m.towns || []).forEach((t, i0) => { const i = t.k === undefined ? i0 : t.k; const r = 40 * sOf(t.band) * 4 * Math.sqrt(Math.max(50, t.pop)), kind = ['polar', 'octagon', 'star'][i % 3]; out.push(new City({ x: t.x, y: t.y, r, band: t.band, seed: i * 31 + 5, kind })); if (t.pop > 3000 && m.theme === 'continent') for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + (i % 2) * Math.PI / 6, x = t.x + Math.cos(a) * r * 1.75, y = t.y + Math.sin(a) * r * 1.75, q = m.grid[Math.floor(y / m.tile)] && m.grid[Math.floor(y / m.tile)][Math.floor(x / m.tile)]; if (/^(grass|field|road|forest|tree|path)$/.test(q)) out.push(new City({ x, y, r: r * 0.36, band: t.band, seed: i * 31 + 90, kind: 'polar' })); } });
    for (const c of out) { let lo = ground(c.x, c.z), hi = lo; for (const k of [0.5, 1.03]) for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, v = ground(c.x + Math.cos(a) * c.R * k, c.z + Math.sin(a) * c.R * k); lo = Math.min(lo, v); hi = Math.max(hi, v); } c.y = m.crown ? ground(c.x, c.z) : hi; c.sink = c.y - lo; } return out;   // on rolling land the plate stands on the highest spot under it, its sides go down to the lowest
  }
  // ---------- a map as a 3D place ----------
  const WATERY = { shallow: 0.6, water: 2.3, deep: 4.2, lily: 0.9, river: 1.5, fluid: 0.6, kelp: 4.2, buoy: 2.3, post: 2.3 };   // how deep, in tiles
  const NATURAL = { grass: 1, tree: 1, flower: 1, sand: 1, wetsand: 1, mud: 1, dune: 1, beachgrass: 1, umbrella: 1, towel: 1, castle: 1, log: 1, shell: 1, tower: 1, reed: 1, bench: 1, rock: 1, path: 1, field: 1, forest: 1, mountain: 1, snow: 1, rockflat: 1, rubble: 1, crater: 1, standing: 1, outside: 1, road: 1 };
  for (const k in WATERY) NATURAL[k] = 1;
  const RISE = { dune: 0.55, mountain: 2.6, snow: 4.4, rockflat: 0.16, crater: -0.4, standing: 0 };
  const GMAT = { grass: 'grass', tree: 'grass', flower: 'grass', forest: 'grass', field: 'grass', outside: 'grass', standing: 'grass', sand: 'sand', wetsand: 'sand', mud: 'sand', dune: 'sand', path: 'sand', beachgrass: 'sand', rubble: 'sand', crater: 'sand', shell: 'sand',
    road: 'stone', walkway: 'stone', plaza: 'stone', rockflat: 'stone', mountain: 'stone', snow: 'stone', floor: 'floor', carpet: 'carpet', tilefloor: 'tiles', deck: 'planks', door: 'floor', duct: 'metal', vent: 'metal', stairs: 'stripes', exit: 'glow' };
  const WALLISH = { wall: 1, sign: 1, ductwall: 1, citywall: 1 };
  const SOFT = { shallow: '#cdbb8c', water: '#a49a78', deep: '#5f6f78', river: '#9a9078', lily: '#6b6a48', kelp: '#5f6f78', buoy: '#a49a78', post: '#a49a78', fluid: '#a49a78' };   // what lies under the water
  const WCOL = { shallow: '#59b7d9', water: '#2f86cf', deep: '#1a4f97', river: '#3f8fd0', lily: '#3f93c9', kelp: '#1a4f97', buoy: '#2f86cf', post: '#2f86cf', fluid: '#7fa9b9' };
  const TONE = { grass: '#75995a', tree: '#6c9052', flower: '#789c5c', field: '#a3b06a', forest: '#5f8048', outside: '#5c7450', standing: '#75995a', sand: '#dcc897', dune: '#d8c290' };   // calmer than on the flat map: here the sun adds to them
  const CH = 24;   // tiles along a chunk
  const hsh = (x, y, k) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(k | 0, 2147483647 - 58); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

  function Scene3(m) {   // m: {w, h, grid, tile, theme, pal, links, labels, props, towns}
    this.m = m; const ts = this.ts = m.tile || TILE, w = m.w, h = m.h, g = m.grid;
    this.open = !!m.sky; this.slab = null; if (m.slabs && m.slabs.length) { this.slab = new Set(); for (const s of m.slabs) for (let y = s.y0; y < s.y1; y++) for (let x = -1; x <= 1; x++) { const X = Math.floor(s.x + s.k * (y + 0.5 - 8)) + x; if (m.grid[y][X] === 'wall' && Math.abs(X + 0.5 - (s.x + s.k * (y + 0.5 - 8))) < 0.95 && !(m.grid[y][X - 1] === 'wall' && m.grid[y][X + 1] === 'wall')) this.slab.add(y * m.w + X); else if (m.grid[y][X] === 'door') this.slab.add(y * m.w + X); } }
    this.drop = m.plan && m.floor > 1 ? 9 * (m.floor - 1) * ts : 0; this.below = this.drop ? getMap({ area: 'central_lobby', floor: 1 }) : null;   // upstairs you look down on the courtyard
    this.cities = []; this.indoor = m.theme === 'building' || m.theme === 'vents'; this.wallH = (m.theme === 'vents' ? 1.7 : m.wallH || 3.5) * ts; this.level = -0.16 * ts; this.chunks = [];
    const under = this.under = [];   // what the ground itself is under furniture, trees and the like
    for (let y = 0; y < h; y++) { const row = []; for (let x = 0; x < w; x++) row.push(this.groundOf(x, y)); under.push(row); }
    // corner heights of every tile; soft land blends with its neighbours, built floors stay flat
    const own = t => (WATERY[t] ? -WATERY[t] : RISE[t] || 0) * ts, roll = !this.indoor && !m.purpose && m.theme !== 'continent', H = this.H = new Float32Array(w * h * 4);
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? null : g[y][x]);
    const corner = (x, y, cx, cy) => {
      const t = g[y][x], me = own(t); if (!NATURAL[t]) return me; let s = 0, n = 0;
      for (let j = cy - 1; j <= cy; j++) for (let i = cx - 1; i <= cx; i++) { const q = at(i, j); if (q === null) continue; if (!NATURAL[q]) return me; s += own(q); n++; }
      let v = s / n; if (roll && v >= 0) v += (Math.sin(cx * 0.21 + 1) * Math.cos(cy * 0.17) + Math.sin(cx * 0.07 + cy * 0.11)) * 0.13 * ts * Math.min(1, Math.min(cx, cy, w - cx, h - cy) / 5); if (v > ts) v *= 0.8 + hsh(cx, cy, 5) * 0.5; return v; };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = (y * w + x) * 4; H[k] = corner(x, y, x, y); H[k + 1] = corner(x, y, x + 1, y); H[k + 2] = corner(x, y, x + 1, y + 1); H[k + 3] = corner(x, y, x, y + 1); }
    this.cities = citiesOf(m, (x, z) => this.ground(x, z));
    for (let cy = 0; cy < h; cy += CH) for (let cx = 0; cx < w; cx += CH) this.chunks.push({ cx, cy, x: cx * ts, z: cy * ts, mesh: null, water: null });
  }
  Scene3.prototype.cityAt = function (x, z) { for (const c of this.cities) if (Math.hypot(x - c.x, z - c.z) < c.R * 1.02) return c; return null; };
  Scene3.prototype.groundOf = function (x, y) {
    const g = this.m.grid, t = g[y][x]; if (t === 'fix') return 'fix'; const T0 = TH[t] || TH.grass;
    if (!T0.tall && t !== 'towel' && t !== 'shell' && t !== 'lily') return t; if (WATERY[t]) return t; if (t === 'tree' || t === 'dune') return 'grass';
    for (let r = 1; r < 4; r++) for (const [dx, dy] of [[0, r], [r, 0], [-r, 0], [0, -r]]) { const q = g[y + dy] && g[y + dy][x + dx]; if (q && !TH[q].tall && !WATERY[q] && q !== 'exit' && q !== 'door' && q !== 'vent' && q !== 'towel' && q !== 'shell') return q; }
    return this.indoor ? 'floor' : T0.base === '#e7d29a' ? 'sand' : 'grass';
  };
  Scene3.prototype.ground = function (x, z) {   // height of the ground at a point
    const m = this.m, ts = this.ts, u = Math.max(0, Math.min(m.w - 1e-6, x / ts)), v = Math.max(0, Math.min(m.h - 1e-6, z / ts)), X = Math.floor(u), Y = Math.floor(v), cc = this.cities.length ? this.cityAt(x, z) : null; if (cc) return cc.y + cc.lift + cc.h * 0.05; const a = u - X, b = v - Y, k = (Y * m.w + X) * 4, H = this.H;
    return a >= b ? H[k] + (H[k + 1] - H[k]) * a + (H[k + 2] - H[k + 1]) * b : H[k] + (H[k + 2] - H[k + 3]) * a + (H[k + 3] - H[k]) * b;   // the same two triangles as the mesh
  };
  Scene3.prototype.tallAt = function (x, z) { const m = this.m; if (!m.hgt) return this.wallH; const X = Math.floor(x / this.ts), Y = Math.floor(z / this.ts); return X < 0 || Y < 0 || X >= m.w || Y >= m.h ? 0 : m.hgt[Y * m.w + X] * this.ts; };
  Scene3.prototype.tileAt = function (x, z) { const X = Math.floor(x / this.ts), Y = Math.floor(z / this.ts), m = this.m; return X < 0 || Y < 0 || X >= m.w || Y >= m.h ? null : m.grid[Y][X]; };
  Scene3.prototype.build = function (c) {
    const PG = this.pane = c.glass = new Mesh(); const M = c.mesh = new Mesh(), Wt = c.water = new Mesh(), m = this.m, ts = this.ts, g = m.grid, H = this.H, w = m.w, h = m.h, pal = m.pal || {}, under = this.under, lvl = this.level;
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? null : g[y][x]);
    const base = (x, y) => { const t = under[y][x]; let c0 = rgb(SOFT[t] || pal[t] || TONE[t] || (TH[t] || TH.grass).base); if (NATURAL[t]) c0 = mul(c0, 0.94 + hsh(x, y, 1) * 0.12); return c0; };
    const soft = (x, y, cx, cy) => {   // colour of a corner: natural ground runs into its neighbours
      if (!NATURAL[g[y][x]] || g[y][x] === 'road') return base(x, y); let r = 0, gg = 0, b = 0, n = 0;
      for (let j = cy - 1; j <= cy; j++) for (let i = cx - 1; i <= cx; i++) { const q = at(i, j); if (q === null || !NATURAL[q] || q === 'road') continue; const k = base(i, j); r += k[0]; gg += k[1]; b += k[2]; n++; } return [r / n, gg / n, b / n]; };
    const shade = (cx, cy) => { let n = 0; for (let j = cy - 1; j <= cy; j++) for (let i = cx - 1; i <= cx; i++) { const q = at(i, j); if (q && TH[q] && TH[q].tall && !WATERY[q]) n++; } return 1 - 0.09 * n; };   // darker at the foot of things
    const HT = (x, y) => (m.hgt ? (x < 0 || y < 0 || x >= w || y >= h ? 0 : m.hgt[y * w + x] * ts) : this.wallH), trim = rgb(pal.wall || TH.wall.base);
    for (let y = c.cy; y < Math.min(h, c.cy + CH); y++) for (let x = c.cx; x < Math.min(w, c.cx + CH); x++) {
      const t = g[y][x], X = (x - c.cx) * ts, Z = (y - c.cy) * ts, k = (y * w + x) * 4, h0 = H[k], h1 = H[k + 1], h2 = H[k + 2], h3 = H[k + 3], R = rng((x * 73856093) ^ (y * 19349663) ^ 77), ut = under[y][x];
      const WHT = HT(x, y), sl = this.slab && this.slab.has(y * w + x); if (sl) this.slant(M, c, x, y, WHT, trim);
      const wall = WALLISH[t] || (t === 'vent' && this.indoor && m.theme !== 'vents');
      if ((t === 'sky' || sl) && this.below) { let q = this.below.grid[y][x]; q = q === 'plant' || q === 'bench' ? 'grass' : q === 'lounger' ? 'tilefloor' : q; const cc = rgb(SOFT[q] ? WCOL[q] : TONE[q] || (WALLISH[q] ? TH.floor : TH[q] || TH.grass).base), Y = -this.drop; M.quad([X, Y, Z + ts], [X + ts, Y, Z + ts], [X + ts, Y, Z], [X, Y, Z], mul(cc, 0.94 + hsh(x, y, 1) * 0.1), MAT[GMAT[q] || 'plain']); }
      if (WALLISH[t] && !sl) M.quad([X, 0, Z + ts], [X + ts, 0, Z + ts], [X + ts, 0, Z], [X, 0, Z], mul(trim, 0.6), MAT.plain);   // seen when the wall over it is cut away
      if (sl) {   // the floor on each side runs up to the slanted wall
        const s = m.slabs.find(q => y >= q.y0 && y < q.y1 && Math.abs(q.x + q.k * (y + 0.5 - 8) - x - 0.5) < 0.95), L = v => Math.max(0, Math.min(1, s.x + s.k * (v - 8) - x)), a = X + L(y) * ts, b = X + L(y + 1) * ts, side = d => { let i = x + d; while (WALLISH[at(i, y)] || at(i, y) === 'door') i += d; const q = under[y][i]; return [q === 'sky' ? null : base(i, y), MAT[GMAT[q] || 'plain']]; }, l = side(-1), r = side(1);
        if (l[0]) M.quad([X, 0, Z + ts], [b, 0, Z + ts], [a, 0, Z], [X, 0, Z], l[0], l[1]); if (r[0]) M.quad([b, 0, Z + ts], [X + ts, 0, Z + ts], [X + ts, 0, Z], [a, 0, Z], r[0], r[1]);
      } else if (t !== 'sky' && ( !(WALLISH[t]))) {   // the ground
        const mt = MAT[GMAT[ut] || (WATERY[ut] ? 'sand' : ut === 'fix' ? (this.indoor ? 'floor' : 'grass') : 'plain')], ca = mul(soft(x, y, x, y), shade(x, y)), cb = mul(soft(x, y, x + 1, y), shade(x + 1, y)), cc = mul(soft(x, y, x + 1, y + 1), shade(x + 1, y + 1)), cd = mul(soft(x, y, x, y + 1), shade(x, y + 1));
        const nrm = (a, b, d, e) => { const nx = -(b - a), nz = -(e - d), l = Math.hypot(nx, ts, nz); return [nx / l, ts / l, nz / l]; }, n1 = nrm(h0, h1, h1, h2), n2 = nrm(h3, h2, h0, h3), V = (px, pz, hh, n, q) => M.v(X + px * ts, hh, Z + pz * ts, n[0], n[1], n[2], q, mt);
        V(0, 0, h0, n1, ca); V(1, 1, h2, n1, cc); V(1, 0, h1, n1, cb); V(0, 0, h0, n2, ca); V(0, 1, h3, n2, cd); V(1, 1, h2, n2, cc);
        // sides where the ground steps down: pool edges, piers, the end of the map
        const side = (nx, ny, a0, a1, b0, b1, p, q) => { const o = at(nx, ny); if (o === null) { b0 = Math.min(a0, 0) - 1.5 * ts; b1 = b0; } else if (WALLISH[o] || o === 'sky') return; if (a0 - b0 < 1e-4 && a1 - b1 < 1e-4) return; const cs = mul(ut === 'deck' ? [104, 74, 44] : base(x, y), 0.72); M.quad([p[0], b0, p[1]], [q[0], b1, q[1]], [q[0], a1, q[1]], [p[0], a0, p[1]], cs, ut === 'deck' ? MAT.wood : MAT.stone); };
        const kk = (i, j) => (j * w + i) * 4;
        side(x, y + 1, h3, h2, y + 1 < h ? H[kk(x, y + 1)] : 0, y + 1 < h ? H[kk(x, y + 1) + 1] : 0, [X, Z + ts], [X + ts, Z + ts]);
        side(x, y - 1, h1, h0, y ? H[kk(x, y - 1) + 2] : 0, y ? H[kk(x, y - 1) + 3] : 0, [X + ts, Z], [X, Z]);
        side(x + 1, y, h2, h1, x + 1 < w ? H[kk(x + 1, y) + 3] : 0, x + 1 < w ? H[kk(x + 1, y)] : 0, [X + ts, Z + ts], [X + ts, Z]);
        side(x - 1, y, h0, h3, x ? H[kk(x - 1, y) + 1] : 0, x ? H[kk(x - 1, y) + 2] : 0, [X, Z], [X, Z + ts]);
      }
      let wet = false; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (WATERY[at(x + a, y + b)]) wet = true;
      if (wet && Math.min(h0, h1, h2, h3) < lvl) {   // the water over it; shallow edges run up the beach
        const wc = (cx, cy, hh) => { let r = 0, gg = 0, b = 0, n = 0; for (let j = cy - 1; j <= cy; j++) for (let i = cx - 1; i <= cx; i++) { const q = at(i, j); if (q && WCOL[q]) { const k2 = rgb(WCOL[q]); r += k2[0]; gg += k2[1]; b += k2[2]; n++; } } const cl = n ? [r / n, gg / n, b / n] : [150, 215, 225]; return mix([176, 216, 220], cl, Math.max(0, Math.min(1, (lvl - hh) / (0.16 * ts)))); };
        const V = (px, pz, q) => Wt.v(X + px * ts, lvl, Z + pz * ts, 0, 1, 0, q, MAT.water), a = wc(x, y, h0), b = wc(x + 1, y, h1), d = wc(x + 1, y + 1, h2), e = wc(x, y + 1, h3); V(0, 0, a); V(1, 1, d); V(1, 0, b); V(0, 0, a); V(0, 1, e); V(1, 1, d);
      }
      if (sl) continue;
      if (wall) {
        const metal = t === 'ductwall', col = metal ? rgb('#7a828c') : mix(trim, [232, 224, 210], 0.62), mt = metal ? MAT.duct : MAT.wall, top = WHT, lo = t === 'vent' ? 0.7 * ts : 0;
        const open = (i, j) => { const q = at(i, j); return q !== null && (!WALLISH[q] || (this.slab && this.slab.has(j * w + i)) || HT(i, j) < WHT - 0.01); }, drop = this.drop, F = (p, q, y0, i, j) => { if (drop && at(i, j) === 'sky') y0 = -drop; M.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], top, q[1]], [p[0], top, p[1]], col, mt); };
        M.quad([X, top, Z + ts], [X + ts, top, Z + ts], [X + ts, top, Z], [X, top, Z], metal ? [70, 76, 84] : mul(trim, 0.62), MAT.cap);
        if (open(x, y + 1) || y + 1 >= h) F([X, Z + ts], [X + ts, Z + ts], lo, x, y + 1); if (open(x, y - 1) || !y) F([X + ts, Z], [X, Z], lo, x, y - 1); if (open(x + 1, y) || x + 1 >= w) F([X + ts, Z + ts], [X + ts, Z], lo, x + 1, y); if (open(x - 1, y) || !x) F([X, Z], [X, Z + ts], lo, x - 1, y);
        if (m.plan && t === 'wall') for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) { const q = at(x + dx, y + dy), i = dx ? y : x, big = WHT > 20 * ts; if (!q || WALLISH[q] || HT(x + dx, y + dy) > 0 || !(WHT < 3 * ts ? i % 3 === 0 : big ? i % 12 > 2 : i % 6 > 0 && i % 6 < 5)) continue;   // windows on the outside
          for (const [a, b] of big ? [[0.1, 0.42], [0.55, 0.87]] : [[0.28, 0.72]]) M.box(X + ts / 2, a * WHT, Z + ts / 2, dx ? ts * 1.05 : ts * 1.001, (b - a) * WHT, dx ? ts * 1.001 : ts * 1.05, [178, 212, 234], MAT.glass); break; }
        if (t === 'vent') { M.box(X + ts / 2, lo, Z + ts / 2, ts, 0.05 * ts, ts, [110, 116, 124], MAT.metal); for (let i = 0; i < 5; i++) for (const zz of [0.03, 0.97]) M.box(X + (0.12 + i * 0.19) * ts, 0, Z + zz * ts, 0.05 * ts, lo, 0.04 * ts, [92, 98, 106], MAT.metal); }
        if (t === 'sign') for (const [zz, o2] of [[-0.03, open(x, y - 1)], [1.03, open(x, y + 1)]]) if (o2) { M.box(X + ts / 2, 1.3 * ts, Z + zz * ts, 0.9 * ts, 0.75 * ts, 0.05 * ts, [60, 44, 30], MAT.cap); M.box(X + ts / 2, 1.36 * ts, Z + (zz < 0 ? zz - 0.03 : zz + 0.03) * ts, 0.78 * ts, 0.63 * ts, 0.03 * ts, [190, 226, 214], MAT.glow); }
        if (t === 'wall' && this.indoor && !m.plan && (y === 0 || y === h - 1 || (y === 1 && at(x, 0) === 'wall')) && x % 5 > 0 && x % 5 < 4 && open(x, y ? (y === 1 ? 2 : y - 1) : 1)) M.box(X + ts / 2, 1.25 * ts, Z + (y > 1 ? -0.02 : 1.02) * ts, 0.94 * ts, 1.4 * ts, 0.05 * ts, [196, 226, 244], MAT.glass);   // windows on the outside
        continue;
      }
      if (t === 'exit' && this.indoor || t === 'door') { const hs = m.plan ? (WHT < 3 * ts ? 0.8 : WHT < 20 * ts ? 0.72 : 0.94) : 0.78, q = t === 'exit' ? [120, 96, 50] : mul(trim, 0.8); M.box(X + ts / 2, hs * WHT, Z + ts / 2, ts, (1 - hs) * WHT, ts, mix(trim, [232, 224, 210], 0.62), MAT.wall); M.box(X + ts / 2, (hs - 0.02) * WHT, Z + ts / 2, ts, 0.03 * WHT, ts * 1.06, q, MAT.cap);
        for (const [dx, e] of [[-1, 0.04], [1, 0.96]]) if (at(x + dx, y) && WALLISH[at(x + dx, y)]) M.box(X + e * ts, 0, Z + ts / 2, 0.09 * ts, hs * WHT, ts * 1.06, q, MAT.cap); }
      this.thing(M, t, x, y, X, Z, (h0 + h1 + h2 + h3) / 4, R, at);
    }
    for (const p of m.props || []) if (Math.floor(p.x / ts / CH) * CH === c.cx && Math.floor(p.y / ts / CH) * CH === c.cy) this.prop(M, p, p.x - c.x, p.y - c.z);
  };
  // one row of a slanted wall, drawn as a straight wall instead of a staircase of blocks
  Scene3.prototype.slant = function (M, c, x, y, H, trim) {
    const ts = this.ts, m = this.m, col = mix(trim, [232, 224, 210], 0.62), cap = mul(trim, 0.62);
    for (const s of m.slabs) { if (y < s.y0 || y >= s.y1) continue; const at = v => s.x + s.k * (v - 8), mid = at(y + 0.5); if (Math.floor(mid) !== x && !(Math.abs(mid - x - 0.5) < 0.95 && !this.slab.has(y * m.w + Math.floor(mid)))) continue;
      const gap = s.gaps.find(q => y >= q[0] && y < q[1]), T = 0.62, lo = gap ? (H < 6 * ts ? 0.66 : 0.72) * H : 0, X0 = at(y) * ts - c.x, X1 = at(y + 1) * ts - c.x, Z0 = y * ts - c.z, Z1 = Z0 + ts, t = T * ts, Q = (a, b, d, e, cc, mt) => M.quad(a, b, d, e, cc, mt), dn = this.drop;
      Q([X1 + t, lo, Z1], [X0 + t, lo, Z0], [X0 + t, H, Z0], [X1 + t, H, Z1], col, MAT.wall); Q([X0 - t, lo, Z0], [X1 - t, lo, Z1], [X1 - t, H, Z1], [X0 - t, H, Z0], col, MAT.wall); Q([X1 - t, H, Z1], [X1 + t, H, Z1], [X0 + t, H, Z0], [X0 - t, H, Z0], cap, MAT.cap);
      if (dn) for (const e of [-1, 1]) Q([X0 + e * t, -dn, Z0], [X1 + e * t, -dn, Z1], [X1 + e * t, 0, Z1], [X0 + e * t, 0, Z0], col, MAT.plain);
      if (gap) { Q([X0 - t, lo, Z0], [X0 + t, lo, Z0], [X1 + t, lo, Z1], [X1 - t, lo, Z1], cap, MAT.cap); const f = [96, 66, 42], u = t * 1.1; if (y === gap[0]) M.quad([X0 + u, 0, Z0], [X0 - u, 0, Z0], [X0 - u, lo, Z0], [X0 + u, lo, Z0], f, MAT.cap); if (y === gap[1] - 1) M.quad([X1 - u, 0, Z1], [X1 + u, 0, Z1], [X1 + u, lo, Z1], [X1 - u, lo, Z1], f, MAT.cap); }
      else if (s.win && y % 6 > 0 && y % 6 < 5) { const a = 0.9 * ts, b = Math.min(H - 0.5 * ts, 0.72 * H + 0.4 * ts), k = t * 1.05; Q([X1 + k, a, Z1], [X0 + k, a, Z0], [X0 + k, b, Z0], [X1 + k, b, Z1], [186, 220, 240], MAT.glass); Q([X0 - k, a, Z0], [X1 - k, a, Z1], [X1 - k, b, Z1], [X0 - k, b, Z0], [186, 220, 240], MAT.glass); }
      return; }
  };
  // a city of tiny people: one house for every few blocks, sized to them
  Scene3.prototype.town = function (M, o, X, Z) {
    const hh = 40 * sOf(o.band), R = rng(o.pop | 0), rad = Math.min(4 * this.ts, hh * 4 * Math.sqrt(Math.max(50, o.pop))), n = 150, y = this.ground(o.x, o.y), u = rad / 13;
    for (let i = 0; i < n; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * rad, k = 1 - r / rad, H = u * (0.7 + R() * 1.2 + k * k * 4), W = u * (0.7 + R() * 0.6), c = hsl(25 + R() * 30, 14 + R() * 20, 55 + R() * 25); M.box(X + Math.cos(a) * r, y, Z + Math.sin(a) * r, W, H, W, c, MAT.wall, 1, 1, R()); if (k < 0.6) M.cyl(X + Math.cos(a) * r, y + H, Z + Math.sin(a) * r, W * 0.75, 0, W * 0.6, [150, 78, 58], MAT.plain, 4); }
  };
  // ---------- things that stand on one tile, or run over several ----------
  Scene3.prototype.thing = function (M, t, x, y, X, Z, Y, R, at) {
    const ts = this.ts, cx = X + ts / 2, cz = Z + ts / 2, B = (a, b, c, w, h, d, col, m, p, q, r) => M.box(X + a * ts, Y + b * ts, Z + c * ts, w * ts, h * ts, d * ts, col, m === undefined ? MAT.plain : m, p, q, r), dk = [92, 62, 38], th = this.m.theme;
    const F1 = this.m.plan ? this.m.fs[y * this.m.w + x] : 0, f = F1 || 1;   // the complex has furniture for every size
    const runs = { bed: 1, table: 1, couch: 1, counter: 1, tower: 1, towel: 1 };
    let nx = 1, ny = 1; if (runs[t]) { if (at(x - 1, y) === t || at(x, y - 1) === t) return; while (at(x + nx, y) === t) nx++; while (at(x, y + ny) === t) ny++; }
    const mx = nx / 2, my = ny / 2;
    if (th === 'continent' && /^(tree|forest|grass|field)$/.test(t)) {   // seen from very high up: woods of tiny trees, bare fields
      if (t === 'tree' || t === 'forest') for (let i = 0; i < 9; i++) { const s = 0.1 + R() * 0.06; M.cyl(X + R() * ts, Y, Z + R() * ts, s * ts, 0, s * 2.6 * ts, hsl(118 + R() * 24, 30, 24 + R() * 10), MAT.leaf, 5, false); }
      return; }
    switch (t) {
      case 'tree': {
        const s = 0.8 + R() * 0.55, ox = (0.3 + R() * 0.4), oz = (0.3 + R() * 0.4), pine = th === 'forest' ? R() < 0.7 : R() < 0.22, H = (pine ? 6.2 : 4.6) * s;
        M.cyl(X + ox * ts, Y - 0.1 * ts, Z + oz * ts, 0.2 * s * ts, 0.11 * s * ts, H * 0.6 * ts, mul([112, 80, 54], 0.8 + R() * 0.4), MAT.wood, 6, false);
        if (pine) for (let i = 0; i < 4; i++) M.cyl(X + ox * ts, Y + (0.22 + i * 0.185) * H * ts, Z + oz * ts, (1.25 - i * 0.27) * s * ts, 0.03 * ts, 0.36 * H * ts, hsl(138 + R() * 14, 36, 24 + i * 3.5), MAT.leaf, 7, false);
        else { const hue = 88 + R() * 34, n = 4; for (let i = 0; i < n; i++) { const a = i / 3 * 6.283 + R(), d = i === 3 ? 0 : 0.62 * s, r = (i === 3 ? 1.05 : 0.85) * s * (0.85 + R() * 0.3); M.ball(X + (ox + Math.cos(a) * d) * ts, Y + H * (i === 3 ? 0.84 : 0.62 + R() * 0.1) * ts, Z + (oz + Math.sin(a) * d) * ts, r * ts, r * 0.86 * ts, r * ts, hsl(hue, 31, 32 + R() * 10), MAT.leaf, 8, 5, R, 0.28); } }
        break; }
      case 'grass': case 'field': case 'forest': case 'outside': {
        if (t === 'forest') { const s = 0.7 + R() * 0.6; for (let i = 0; i < 3; i++) M.cyl(cx, Y + (0.2 + i * 0.5) * s * ts, cz, (0.55 - i * 0.14) * s * ts, 0, 0.9 * s * ts, hsl(135, 34, 22 + i * 4), MAT.leaf, 6, false); break; }
        if (this.m.plan && R() < 0.62) break; const crop = t === 'field', n = crop ? 4 : R() < 0.5 ? 2 : 1;
        for (let i = 0; i < n; i++) { const a = crop ? 0.25 + (i & 1) * 0.5 : R(), b = crop ? 0.25 + (i >> 1) * 0.5 : R(), hh = (crop ? 0.55 : 0.16 + R() * 0.24) * ts, c0 = crop ? hsl(62 + R() * 20, 48, 42 + R() * 10) : hsl(88 + R() * 20, 30, 35 + R() * 12);
          for (let j = 0; j < 3; j++) { const q = j * 2.1 + a * 6, e = 0.07 * ts, lx = Math.cos(q + 1) * hh * 0.35, lz = Math.sin(q + 1) * hh * 0.35, px = X + a * ts, pz = Z + b * ts; M.tri([px - Math.cos(q) * e, Y, pz - Math.sin(q) * e], [px + Math.cos(q) * e, Y, pz + Math.sin(q) * e], [px + lx, Y + hh, pz + lz], c0, MAT.leaf); } }
        break; }
      case 'flower': for (let i = 0; i < 4; i++) { const a = R(), b = R(), hh = (0.3 + R() * 0.25) * ts, c0 = hsl([340, 50, 285, 10, 210][Math.floor(R() * 5)], 72, 66); M.box(X + a * ts, Y, Z + b * ts, 0.03 * ts, hh, 0.03 * ts, [74, 130, 60], MAT.leaf); M.ball(X + a * ts, Y + hh, Z + b * ts, 0.1 * ts, 0.07 * ts, 0.1 * ts, c0, MAT.leaf, 6, 3); } break;
      case 'rock': { const s = 0.5 + R() * 0.35; M.ball(cx, (WATERY[at(x, y + 1)] ? this.level : Y) + 0.2 * s * ts, cz, s * ts, 0.75 * s * ts, s * 0.85 * ts, mul([146, 144, 140], 0.85 + R() * 0.25), MAT.stone, 7, 5, R, 0.42); break; }
      case 'bench': B(0.5, 0.42, 0.5, 1.9, 0.09, 0.62, [150, 100, 58], MAT.wood); B(0.5, 0.75, 0.22, 1.9, 0.42, 0.08, [150, 100, 58], MAT.wood); for (const a of [-0.3, 1.3]) B(a, 0, 0.5, 0.1, 0.44, 0.5, [70, 74, 80], MAT.metal); break;
      case 'lounger': if (F1) { B(0.5, 0.26 * f, 0.5, 0.8 * f, 0.1 * f, 1.5 * f, [236, 240, 244], MAT.cloth); B(0.5, 0.3 * f, 0.5 - 0.7 * f, 0.8 * f, 0.6 * f, 0.12 * f, [236, 240, 244], MAT.cloth); for (const a of [-0.35, 0.35]) for (const b of [-0.6, 0.6]) B(0.5 + a * f, 0, 0.5 + b * f, 0.07 * f, 0.28 * f, 0.07 * f, [150, 156, 162], MAT.metal); break; } B(0.5, 0.32, 0.6, 0.85, 0.1, 1.5, [236, 240, 244], MAT.cloth); B(0.5, 0.4, -0.12, 0.85, 0.65, 0.12, [236, 240, 244], MAT.cloth); for (const a of [0.12, 0.88]) for (const b of [0, 1.2]) B(a, 0, b, 0.07, 0.34, 0.07, [150, 156, 162], MAT.metal); break;
      case 'umbrella': { const c0 = hsl(hsh(x, y, 9) * 360, 62, 58); M.cyl(cx, Y, cz, 0.05 * ts, 0.05 * ts, 3 * ts, [240, 236, 226], MAT.plain, 5); for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283, b = (i + 1) / 8 * 6.283, r = 1.6 * ts, q = i & 1 ? [246, 242, 234] : c0; M.tri([cx, Y + 3.2 * ts, cz], [cx + Math.cos(b) * r, Y + 2.55 * ts, cz + Math.sin(b) * r], [cx + Math.cos(a) * r, Y + 2.55 * ts, cz + Math.sin(a) * r], q, MAT.cloth); } break; }
      case 'monument': if (this.m.plan) { M.cyl(cx, Y, cz, 1.7 * ts, 1.6 * ts, 0.7 * ts, [196, 190, 178], MAT.stone, 14); M.cyl(cx, Y + 0.7 * ts, cz, 0.35 * ts, 0.25 * ts, 1.6 * ts, [176, 170, 158], MAT.stone, 10); M.cyl(cx, Y + 2.2 * ts, cz, 0.5 * ts, 1.1 * ts, 0.3 * ts, [196, 190, 178], MAT.stone, 14); M.ball(cx, Y + 2.8 * ts, cz, 0.4 * ts, 0.45 * ts, 0.4 * ts, [120, 190, 214], MAT.glass, 10, 6); break; } B(0.5, 0, 0.5, 0.7, 2.6, 0.45, [150, 148, 142], MAT.stone, 0.8, 0.8); break;
      case 'towel': B(mx, 0.01, my, Math.max(0.8, nx), 0.04, Math.max(1.4, ny), hsl(hsh(x, y, 3) * 360, 60, 62), MAT.stripes); break;
      case 'castle': B(0.5, 0, 0.5, 0.75, 0.32, 0.75, [222, 196, 138], MAT.sand); for (const a of [0.2, 0.8]) for (const b of [0.2, 0.8]) { M.cyl(X + a * ts, Y, Z + b * ts, 0.13 * ts, 0.12 * ts, 0.5 * ts, [226, 200, 142], MAT.sand, 7); M.cyl(X + a * ts, Y + 0.5 * ts, Z + b * ts, 0.14 * ts, 0, 0.2 * ts, [226, 200, 142], MAT.sand, 7); } break;
      case 'log': M.log(cx, Y + 0.22 * ts, cz, 0.24 * ts, 1.9 * ts, [146, 122, 96], MAT.wood, 0, [196, 170, 132]); break;
      case 'shell': M.ball(X + R() * ts, Y + 0.03 * ts, Z + R() * ts, 0.13 * ts, 0.06 * ts, 0.1 * ts, hsl(20 + R() * 30, 50, 82), MAT.plain, 6, 3); break;
      case 'beachgrass': case 'reed': { const tall = t === 'reed' ? 1.7 : 0.9, yy = WATERY[at(x, y + 1)] || Y < this.level ? Math.min(Y, this.level) : Y; for (let i = 0; i < 9; i++) { const a = X + R() * ts, b = Z + R() * ts, hh = tall * (0.6 + R() * 0.6) * ts, q = R() * 6.3, e = 0.05 * ts; M.tri([a - Math.cos(q) * e, yy, b - Math.sin(q) * e], [a + Math.cos(q) * e, yy, b + Math.sin(q) * e], [a + (R() - 0.5) * 0.5 * ts, yy + hh, b + (R() - 0.5) * 0.5 * ts], hsl(t === 'reed' ? 78 : 66, 34, 40 + R() * 16), MAT.leaf); if (t === 'reed' && i < 3) M.cyl(a, yy + hh * 0.8, b, 0.05 * ts, 0.05 * ts, 0.3 * ts, [106, 70, 40], MAT.plain, 5); } break; }
      case 'kelp': for (let i = 0; i < 3; i++) M.cyl(X + R() * ts, Y, Z + R() * ts, 0.1 * ts, 0.02 * ts, 3.2 * ts, [70, 104, 58], MAT.leaf, 4, false); break;
      case 'lily': M.cyl(cx, this.level, cz, 0.4 * ts, 0.38 * ts, 0.03 * ts, [92, 158, 78], MAT.leaf, 9); if (R() < 0.35) M.ball(cx, this.level + 0.1 * ts, cz, 0.14 * ts, 0.1 * ts, 0.14 * ts, [246, 206, 222], MAT.plain, 6, 3); break;
      case 'buoy': M.ball(cx, this.level + 0.08 * ts, cz, 0.36 * ts, 0.34 * ts, 0.36 * ts, [226, 84, 48], MAT.plain, 9, 6); M.cyl(cx, this.level + 0.3 * ts, cz, 0.05 * ts, 0.05 * ts, 0.5 * ts, [240, 240, 240], MAT.plain, 5); break;
      case 'post': M.cyl(cx, Y, cz, 0.22 * ts, 0.2 * ts, -Y + 1.3 * ts, [112, 82, 54], MAT.wood, 8); break;
      case 'tower': { const s2 = Math.max(nx, 1.6); for (const a of [0.1, 0.9]) for (const b of [0.1, 0.9]) B(a * s2, 0, b * s2, 0.16, 2.1, 0.16, dk, MAT.wood); B(s2 / 2, 2.1, s2 / 2, s2 * 1.1, 0.14, s2 * 1.1, [196, 162, 112], MAT.planks); B(s2 / 2, 2.2, s2 * 0.3, s2 * 0.8, 1.3, s2 * 0.6, [236, 232, 222], MAT.wall); M.cyl(X + s2 / 2 * ts, Y + 3.5 * ts, Z + s2 * 0.4 * ts, s2 * 0.85 * ts, 0, 0.8 * ts, [214, 66, 52], MAT.plain, 4); break; }
      case 'stall': B(0.5, 0, 0.7, 2.4, 1, 0.7, [170, 122, 74], MAT.wood); for (const a of [-0.6, 1.6]) for (const b of [0.1, 1.1]) B(a, 0, b, 0.09, 2.7, 0.09, [232, 226, 214], MAT.plain); for (let i = 0; i < 6; i++) B(-0.55 + i * 0.42, 2.6, 0.6, 0.42, 0.16, 1.6, i & 1 ? [246, 242, 234] : hsl(hsh(x, y, 4) * 360, 62, 56), MAT.cloth); break;
      case 'table': if (F1) { const l = Math.min(nx, ny) * 0.09; B(mx, 0.84 * f, my, nx * 0.94, 0.09 * f, ny * 0.94, [168, 116, 70], MAT.wood); for (const a of [l, nx - l]) for (const b of [l, ny - l]) B(a, 0, b, l, 0.85 * f, l, dk, MAT.wood); break; } B(mx, 0.92, my, nx * 0.96, 0.09, ny * 0.94, [168, 116, 70], MAT.wood); for (const a of [0.12, nx - 0.12]) for (const b of [0.12, ny - 0.12]) B(a, 0, b, 0.1, 0.92, 0.1, dk, MAT.wood); break;
      case 'bed': { const c0 = hsl(hsh(x, y, 6) * 360, 38, 56); if (F1) { B(mx, 0, my, nx * 0.94, 0.4 * f, ny * 0.96, [126, 88, 56], MAT.wood); B(mx, 0.4 * f, my, nx * 0.88, 0.3 * f, ny * 0.92, [240, 238, 232], MAT.cloth); B(mx, 0.66 * f, my + ny * 0.16, nx * 0.92, 0.1 * f, ny * 0.62, c0, MAT.cloth); B(mx, 0, 0.08 * f, nx * 0.96, 1.2 * f, 0.14 * f, [126, 88, 56], MAT.wood); const k = f < 1 ? 1 : 2; for (let i = 0; i < k; i++) B((i + 0.5) * nx / k, 0.68 * f, ny * 0.15, nx / k * 0.74, 0.2 * f, ny * 0.15, [252, 252, 250], MAT.cloth, 0.86, 0.7); break; } B(mx, 0, my, nx * 0.96, 0.4, ny * 0.96, [126, 88, 56], MAT.wood); B(mx, 0.4, my, nx * 0.92, 0.32, ny * 0.92, [240, 238, 232], MAT.cloth); B(mx, 0.7, my + ny * 0.16, nx * 0.95, 0.1, ny * 0.66, c0, MAT.cloth); B(mx, 0, 0.04, nx, 1.35, 0.12, [126, 88, 56], MAT.wood); for (let i = 0; i < Math.max(1, nx >> 1); i++) B((i + 0.5) * nx / Math.max(1, nx >> 1), 0.72, ny * 0.17, Math.min(1.5, nx * 0.4), 0.2, ny * 0.2, [252, 252, 250], MAT.cloth, 0.86, 0.7); break; }
      case 'couch': { const c0 = hsl(hsh(x, y, 7) * 360, 34, 48); if (F1) { B(mx, 0.08 * f, my, nx * 0.97, 0.45 * f, ny * 0.94, c0, MAT.cloth); B(mx, 0.5 * f, ny * 0.86, nx * 0.97, 0.7 * f, ny * 0.24, mul(c0, 0.92), MAT.cloth); for (const a of [0.05, 0.95]) B(a * nx, 0.08 * f, my, nx * 0.08, 0.75 * f, ny * 0.94, mul(c0, 0.86), MAT.cloth); break; } B(mx, 0.1, my, nx * 0.98, 0.5, 1.05, c0, MAT.cloth); B(mx, 0.55, my + 0.42, nx * 0.98, 0.75, 0.3, mul(c0, 0.92), MAT.cloth); for (const a of [0.14, nx - 0.14]) B(a, 0.1, my, 0.28, 0.85, 1.05, mul(c0, 0.86), MAT.cloth); for (let i = 0; i < nx >> 1; i++) B((i + 0.5) * nx / (nx >> 1), 0.58, my - 0.12, nx / (nx >> 1) * 0.9, 0.13, 0.8, mul(c0, 1.12), MAT.cloth, 0.95, 0.95); break; }
      case 'counter': if (F1) { B(mx, 0, my, nx * 0.97, 1.0 * f, ny * 0.9, [206, 212, 214], MAT.wood); B(mx, 1.0 * f, my, nx, 0.08 * f, ny * 0.96, [92, 98, 104], MAT.stone); break; } B(mx, 0, my, nx, 1.02, ny * 0.86, [206, 212, 214], MAT.wood); B(mx, 1.02, my, nx * 1.01, 0.09, ny * 0.95, [92, 98, 104], MAT.stone); if (nx > 2) { B(0.9, 1.11, my, 0.7, 0.03, 0.5, [176, 186, 192], MAT.metal); B(nx - 1, 1.11, my - 0.1, 0.6, 0.45, 0.4, hsl(hsh(x, y, 2) * 360, 24, 52), MAT.plain); } break;
      case 'crate': { const s = 0.8 + R() * 0.15, r = (R() - 0.5) * 0.3; B(0.5, 0, 0.5, s, s, s, [176, 134, 84], MAT.wood, 1, 1, r); B(0.5, s * 0.42, 0.5, s * 1.03, s * 0.12, s * 1.03, [132, 94, 56], MAT.wood, 1, 1, r); if (R() < 0.35) B(0.5, s, 0.5, s * 0.7, s * 0.6, s * 0.7, [196, 152, 98], MAT.wood, 1, 1, r + 0.4); break; }
      case 'plant': M.cyl(cx, Y, cz, 0.22 * ts, 0.3 * ts, 0.5 * ts, [186, 104, 70], MAT.plain, 9); for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283 + R(), r = (0.35 + R() * 0.3) * ts, hh = (1 + R() * 0.7) * ts; M.tri([cx - Math.sin(a) * 0.09 * ts, Y + 0.5 * ts, cz + Math.cos(a) * 0.09 * ts], [cx + Math.sin(a) * 0.09 * ts, Y + 0.5 * ts, cz - Math.cos(a) * 0.09 * ts], [cx + Math.cos(a) * r, Y + hh, cz + Math.sin(a) * r], hsl(118 + R() * 20, 42, 34 + R() * 12), MAT.leaf); } break;
      case 'shower': B(0.5, 0, 0.5, 0.1, 2.9, 0.1, [178, 188, 196], MAT.metal); B(0.5, 2.8, 0.75, 0.1, 0.08, 0.5, [178, 188, 196], MAT.metal); M.cyl(cx, Y + 2.7 * ts, Z + ts, 0.18 * ts, 0.08 * ts, 0.12 * ts, [178, 188, 196], MAT.metal, 8); break;
      case 'standing': B(0.5, 0, 0.5, 0.7, 2.6, 0.45, [150, 148, 142], MAT.stone, 0.8, 0.8); break;
      case 'bld': {   // one height and colour for the whole house, windows on its outer sides
        let ox = x, oy = y; while (at(ox - 1, y) === t && x - ox < 14) ox--; while (at(x, oy - 1) === t && y - oy < 14) oy--; const q = hsh(ox, oy, 31), v = hsh(ox, oy, 32), wild = !(this.m.bldH > 0), H = wild ? 2.8 + q * 1.4 : (this.m.bldH || 1) * (3.5 + q * q * 11), c0 = wild ? hsl(24 + v * 26, 34, 42 + q * 18) : hsl([28, 210, 40, 12, 200][Math.floor(v * 5)], 10 + q * 12, 52 + v * 22);
        B(0.5, 0, 0.5, 1, H, 1, c0, MAT.wall); B(0.5, H, 0.5, 1.02, wild ? 0.5 : 0.18, 1.02, wild ? [142, 84, 52] : mul(c0, 0.6), MAT.cap); for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) if (at(x + dx, y + dy) !== t) for (let f = 0; f < Math.min(9, Math.floor(H / 2.6)); f++) B(0.5 + dx * 0.5, 0.9 + f * 2.6, 0.5 + dy * 0.5, dx ? 0.04 : 0.55, 1.2, dy ? 0.04 : 0.55, hsh(x + f, y, 33) < 0.35 ? [255, 224, 150] : [86, 104, 128], hsh(x + f, y, 33) < 0.35 ? MAT.glow : MAT.glass);
        break; }
    }
  };
  // ---------- the furniture of places with a purpose; sizes are in body heights of whoever the place is for ----------
  Scene3.prototype.prop = function (M, p, X, Z) {
    const u = 40 * p.s, Y = this.ground(p.x, p.y), P = MAT.plain, W = MAT.wood, Me = MAT.metal, C = MAT.cloth, col = rgb(p.c || '#8899aa'), steel = [150, 158, 166], dark = [44, 46, 52], wood = [160, 112, 66], dwood = [104, 70, 42];
    const b = (x, y, z, w, h, d, c, m, q, r, t) => M.box(X + x * u, Y + y * u, Z + z * u, w * u, h * u, d * u, c, m === undefined ? P : m, q, r, t);
    const c = (x, y, z, r, h, cl, r1, m, s) => M.cyl(X + x * u, Y + y * u, Z + z * u, r * u, (r1 === undefined ? r : r1) * u, h * u, cl, m === undefined ? P : m, s || 10), o = (x, y, z, r, cl, ry) => M.ball(X + x * u, Y + y * u, Z + z * u, r * u, (ry || r) * u, r * u, cl, P, 10, 6);
    const lie = (x, y, z, r, l, cl, ax, m) => M.log(X + x * u, Y + y * u, Z + z * u, r * u, l * u, cl, m === undefined ? P : m, ax || 0), flat = (x, z, w, d, cl, m, y) => b(x, 0, z, w, y || 0.012, d, cl, m), line = (x, z, w, d, cl) => b(x, 0, z, w, 0.018, d, cl || [250, 250, 246]);
    const frame = (w, d, cl) => { line(0, -d / 2, w, 0.05, cl); line(0, d / 2, w, 0.05, cl); line(-w / 2, 0, 0.05, d, cl); line(w / 2, 0, 0.05, d, cl); }, legs = (w, d, h, cl, t) => { for (const a of [-1, 1]) for (const e of [-1, 1]) b(a * w / 2, 0, e * d / 2, t || 0.05, h, t || 0.05, cl || dwood, W); };
    const wheels = (xs, r, d) => { for (const x of xs) for (const z of [-d, d]) { lie(x, r, z, r, 0.12, [34, 34, 38], 1); lie(x, r, z, r * 0.5, 0.14, [170, 174, 180], 1, Me); } }, seed = p.seed || 0, R = rng(seed + 5);
    switch (p.k) {
      case 'bed': { const q = hsl(seed, 38, 54), k = p.w || 1; b(0, 0, 0, 0.7 * k, 0.16, 1.25, dwood, W); b(0, 0.16, 0, 0.66 * k, 0.12, 1.2, [240, 238, 232], C); b(0, 0.26, 0.2, 0.69 * k, 0.045, 0.82, q, C); b(0, 0, -0.62, 0.72 * k, 0.5, 0.05, dwood, W); b(0, 0.27, -0.47, 0.56 * k, 0.07, 0.2, [252, 252, 250], C, 0.86, 0.7); break; }
      case 'court': { const so = p.game === 'soccer', w = so ? 11 : 8, d = so ? 6 : 4, ln = p.game === 'volleyball' ? [47, 98, 181] : [250, 250, 246]; flat(0, 0, w, d, rgb({ volleyball: '#edd9a4', soccer: '#63b04e', basketball: '#c98a54', tennis: '#4f8f6a' }[p.game] || '#c98a54'), { volleyball: MAT.sand, soccer: MAT.grass, basketball: MAT.planks }[p.game] || MAT.stone); frame(w, d, ln); line(0, 0, 0.05, d, ln);
        if (p.game === 'volleyball' || p.game === 'tennis') { const top = p.game === 'tennis' ? 0.5 : 1.35, lo = p.game === 'tennis' ? 0 : 0.8; for (const z of [-d * 0.55, d * 0.55]) b(0, 0, z, 0.07, top + 0.05, 0.07, wood, W); for (let i = 0; i <= 5; i++) b(0, lo + (top - lo) * i / 5, 0, 0.02, i === 5 ? 0.05 : 0.014, d * 1.1, [250, 250, 250]); for (let i = 0; i <= 26; i++) b(0, lo, (i / 26 - 0.5) * d * 1.1, 0.014, top - lo, 0.014, [250, 250, 250]); }
        else for (const k of [-1, 1]) { const x = k * (w / 2); if (so) { for (const z of [-0.95, 0.95]) b(x, 0, z, 0.07, 1.05, 0.07, [250, 250, 250]); b(x, 1.0, 0, 0.07, 0.07, 1.95, [250, 250, 250]); line(x - k * 1.5, 0, 0.05, 2.8); line(x - k * 0.75, 1.4, 1.5, 0.05); line(x - k * 0.75, -1.4, 1.5, 0.05); } else { b(x, 0, 0, 0.09, 1.75, 0.09, dark, Me); b(x - k * 0.12, 1.45, 0, 0.05, 0.6, 0.95, [250, 250, 250]); c(x - k * 0.36, 1.52, 0, 0.19, 0.035, [226, 98, 43]); line(x - k * 1.5, 0, 0.05, 1.4); line(x - k * 0.75, 0.7, 1.5, 0.05); line(x - k * 0.75, -0.7, 1.5, 0.05); } } break; }
      case 'diamond': b(0, 0, 0, 3.4, 0.01, 3.4, [201, 155, 98], MAT.sand, 1, 1, 0.785); b(0, 0, 0, 2.3, 0.016, 2.3, [99, 176, 78], MAT.grass, 1, 1, 0.785); c(0, 0, 0, 0.35, 0.05, [201, 155, 98]); for (const [x, z] of [[0, 2.2], [2.2, 0], [0, -2.2], [-2.2, 0]]) b(x, 0, z, 0.22, 0.05, 0.22, [250, 250, 250]); break;
      case 'mat': b(0, 0, 0, 1.28, 0.02, 0.46, col, C); b(0.62, 0, 0, 0.06, 0.06, 0.46, mul(col, 0.7), C); break;
      case 'mirror': b(0, 0.12, 0, p.len || 3, 1.05, 0.05, [170, 190, 200], Me); b(0, 0.17, 0.03, (p.len || 3) - 0.1, 0.95, 0.03, [206, 230, 242], MAT.glass); break;
      case 'ballstack': o(-0.25, 0.2, 0, 0.2, [215, 106, 154]); o(0.2, 0.2, 0.05, 0.2, [74, 159, 208]); o(0, 0.52, 0, 0.2, [123, 191, 90]); break;
      case 'rackballs': b(0, 0.1, 0, 1, 0.05, 0.3, steel, Me); legs(0.95, 0.26, 0.1, dark, 0.04); for (let i = 0; i < 4; i++) o(-0.36 + i * 0.24, 0.26, 0, 0.115, i % 2 ? [245, 240, 220] : [242, 201, 76]); break;
      case 'treadmill': b(0, 0, 0, 1.1, 0.1, 0.42, dark); b(-0.04, 0.1, 0, 0.95, 0.02, 0.32, [22, 22, 24], MAT.stripes); for (const z of [-0.19, 0.19]) b(0.47, 0.1, z, 0.05, 0.64, 0.05, col, Me); b(0.44, 0.7, 0, 0.12, 0.16, 0.44, col); b(0.37, 0.74, 0, 0.02, 0.09, 0.26, [150, 255, 250], MAT.glow); break;
      case 'bike': b(0, 0, 0, 0.8, 0.05, 0.1, dark); b(-0.35, 0, 0, 0.06, 0.05, 0.4, dark); b(0.35, 0, 0, 0.06, 0.05, 0.4, dark); lie(0.24, 0.27, 0, 0.2, 0.07, col, 1); b(-0.15, 0.05, 0, 0.06, 0.4, 0.06, col, Me); b(-0.15, 0.44, 0, 0.24, 0.06, 0.16, dark, C, 0.8, 0.8); b(0.3, 0.27, 0, 0.05, 0.42, 0.05, steel, Me); b(0.3, 0.67, 0, 0.06, 0.04, 0.36, dark); break;
      case 'rower': b(-0.05, 0.08, 0, 1.4, 0.05, 0.1, steel, Me); lie(0.58, 0.2, 0, 0.18, 0.12, col, 1); b(-0.2, 0.13, 0, 0.22, 0.07, 0.22, dark, C); b(-0.7, 0, 0, 0.06, 0.1, 0.36, dark); b(0.4, 0, 0, 0.06, 0.1, 0.36, dark); break;
      case 'benchpress': b(0.05, 0.2, 0, 1, 0.08, 0.26, col, C); b(-0.3, 0, 0, 0.06, 0.2, 0.3, dark, Me); b(0.42, 0, 0, 0.06, 0.2, 0.3, dark, Me); for (const z of [-0.3, 0.3]) b(-0.4, 0, z, 0.05, 0.62, 0.05, steel, Me); lie(-0.38, 0.62, 0, 0.018, 1.3, [210, 214, 220], 1, Me); for (const z of [-0.55, 0.55]) lie(-0.38, 0.62, z, 0.17, 0.07, dark, 1); break;
      case 'squatrack': for (const x of [-0.5, 0.5]) for (const z of [-0.3, 0.3]) b(x, 0, z, 0.06, 1.25, 0.06, col, Me); for (const z of [-0.3, 0.3]) b(0, 1.2, z, 1.06, 0.06, 0.06, col, Me); lie(0, 0.82, 0.36, 0.018, 1.7, [210, 214, 220], 0, Me); for (const x of [-0.72, 0.72]) lie(x, 0.82, 0.36, 0.18, 0.07, dark, 0); break;
      case 'dumbrack': for (const y of [0.15, 0.42]) { b(0, y, 0, 1.6, 0.04, 0.26, steel, Me); for (let i = 0; i < 6; i++) { const x = -0.62 + i * 0.25; lie(x, y + 0.1, 0, 0.025, 0.24, steel, 1, Me); for (const z of [-0.09, 0.09]) lie(x, y + 0.1, z, 0.06, 0.07, y > 0.3 ? col : dark, 1); } } for (const x of [-0.8, 0.8]) b(x, 0, 0, 0.05, 0.62, 0.26, dark, Me); break;
      case 'pullbar': for (const x of [-0.45, 0.45]) { b(x, 0, 0, 0.06, 1.5, 0.06, steel, Me); b(x, 0, 0, 0.08, 0.04, 0.6, dark, Me); } b(0, 1.47, 0, 0.96, 0.05, 0.05, [210, 214, 220], Me); break;
      case 'bag': b(0.5, 0, 0, 0.08, 1.6, 0.08, steel, Me); b(0.5, 0, 0, 0.5, 0.04, 0.6, dark, Me); b(0.25, 1.56, 0, 0.56, 0.06, 0.06, steel, Me); b(0, 1.25, 0, 0.02, 0.32, 0.02, steel, Me); c(0, 0.42, 0, 0.17, 0.84, col, 0.17, C, 12); break;
      case 'kettle': o(0, 0.12, 0, 0.12, col); b(0, 0.27, 0, 0.16, 0.035, 0.04, dark); for (const x of [-0.07, 0.07]) b(x, 0.18, 0, 0.03, 0.1, 0.04, dark); break;
      case 'stall': for (const x of [-0.48, 0.48]) b(x, 0.08, -0.25, 0.04, 1.05, 0.9, [150, 176, 188]); b(0.3, 0.08, 0.2, 0.4, 1.0, 0.04, [176, 200, 210]); b(0, 0, -0.35, 0.22, 0.2, 0.3, [246, 248, 250]); c(0, 0.18, -0.3, 0.17, 0.07, [250, 252, 252]); b(0, 0.25, -0.58, 0.34, 0.24, 0.13, [250, 252, 252]); break;
      case 'sink': b(0, 0.36, -0.1, 0.62, 0.12, 0.42, [250, 252, 252], MAT.stone); b(0, 0, -0.2, 0.1, 0.36, 0.1, [220, 228, 232]); b(0, 0.48, -0.24, 0.04, 0.12, 0.04, steel, Me); b(0, 0.56, -0.18, 0.04, 0.03, 0.14, steel, Me); b(0, 0.72, -0.3, 0.6, 0.6, 0.03, [206, 232, 244], MAT.glass); break;
      case 'showerbox': b(0, 0, -0.3, 1, 0.05, 0.9, [226, 236, 240], MAT.tiles); b(0, 0, -0.74, 1, 1.3, 0.05, [200, 226, 236], MAT.tiles); for (const x of [-0.5, 0.5]) b(x, 0, -0.3, 0.04, 1.3, 0.9, [190, 218, 230], MAT.tiles); b(0, 1.08, -0.6, 0.04, 0.04, 0.26, steel, Me); c(0, 1.02, -0.5, 0.09, 0.05, steel, 0.05, Me); break;
      case 'locker': b(0, 0, -0.1, 0.42, 0.98, 0.36, p.c ? col : [111, 133, 150], Me); b(0, 0.05, 0.09, 0.36, 0.88, 0.02, mul(p.c ? col : [111, 133, 150], 1.14), Me); b(0.12, 0.45, 0.11, 0.03, 0.09, 0.02, [236, 236, 236]); for (let i = 0; i < 3; i++) b(0, 0.74 + i * 0.05, 0.105, 0.2, 0.018, 0.01, dark); break;
      case 'bench2': b(0, 0.22, 0, 1.1, 0.05, 0.3, wood, W); b(0, 0.36, -0.15, 1.1, 0.16, 0.04, wood, W); for (const x of [-0.45, 0.45]) b(x, 0, -0.02, 0.05, 0.38, 0.28, dark, Me); break;
      case 'logseat': lie(0, 0.1, 0, 0.11, 0.8, [126, 86, 52], 0, W); break;
      case 'scoreboard': for (const x of [-0.6, 0.6]) b(x, 0, 0, 0.09, 0.8, 0.09, steel, Me); b(0, 0.6, 0, 1.8, 0.75, 0.12, [29, 43, 29]); for (const x of [-0.45, 0.45]) b(x, 0.75, 0.07, 0.3, 0.42, 0.02, [255, 223, 90], MAT.glow); break;
      case 'picnictable': b(0, 0.38, 0, 1.5, 0.05, 0.6, wood, W); for (const z of [-0.5, 0.5]) b(0, 0.2, z, 1.5, 0.04, 0.2, wood, W); for (const x of [-0.5, 0.5]) { b(x, 0, 0, 0.06, 0.38, 0.4, dwood, W); b(x, 0.16, 0, 0.05, 0.05, 1.05, dwood, W); } c(-0.3, 0.43, 0, 0.09, 0.05, [224, 90, 90]); c(0.2, 0.43, 0.05, 0.11, 0.02, [250, 250, 250]); break;
      case 'grill': b(0, 0, 0, 0.06, 0.4, 0.06, dark, Me); b(0, 0.38, 0, 0.44, 0.13, 0.32, [38, 38, 42], Me); b(0, 0.505, 0, 0.38, 0.015, 0.26, [255, 130, 50], MAT.glow); break;
      case 'bin': c(0, 0, 0, 0.14, 0.42, [63, 107, 74], 0.17); c(0, 0.42, 0, 0.18, 0.05, [44, 76, 52]); break;
      case 'shelter': for (const x of [-1.1, 1.1]) for (const z of [-0.7, 0.7]) b(x, 0, z, 0.09, 1.6, 0.09, dwood, W); M.quad([X - 1.35 * u, Y + 1.55 * u, Z + 0.95 * u], [X + 1.35 * u, Y + 1.55 * u, Z + 0.95 * u], [X + 1.35 * u, Y + 2.1 * u, Z], [X - 1.35 * u, Y + 2.1 * u, Z], [156, 74, 54], P); M.quad([X + 1.35 * u, Y + 1.55 * u, Z - 0.95 * u], [X - 1.35 * u, Y + 1.55 * u, Z - 0.95 * u], [X - 1.35 * u, Y + 2.1 * u, Z], [X + 1.35 * u, Y + 2.1 * u, Z], [140, 64, 48], P); break;
      case 'shelf': case 'sampleshelf': case 'bookshelf': { const bk = p.k === 'bookshelf', n = bk ? 4 : 3, hh = bk ? 1.25 : 1.1, sh = hh / n; b(0, 0, -0.15, 2, hh, 0.04, [120, 88, 58], W); for (const x of [-1, 1]) b(x, 0, 0, 0.05, hh, 0.34, dwood, W); for (let j = 0; j <= n; j++) b(0, j * sh - (j === n ? 0.03 : 0), 0, 2, 0.035, 0.34, [150, 112, 74], W);
        for (let j = 0; j < n; j++) if (bk) for (let x = -0.93; x < 0.9;) { const w = 0.05 + R() * 0.05; b(x + w / 2, j * sh + 0.035, 0, w * 0.9, 0.17 + R() * 0.08, 0.22, hsl(R() * 360, 45, 45)); x += w; } else for (let i = 0; i < 6; i++) { const x = -0.8 + i * 0.32, q = hsl(R() * 360, 45, 58); if (p.k === 'shelf' && R() < 0.4) c(x, j * sh + 0.035, 0.02, 0.08, 0.2, q, 0.07, P, 7); else b(x, j * sh + 0.035, 0.02, 0.2, 0.12 + R() * 0.12, 0.2, q, p.k === 'sampleshelf' ? MAT.glass : P); } break; }
      case 'desk': b(0, 0.38, -0.1, 1.2, 0.05, 0.55, wood, W); for (const x of [-0.53, 0.53]) b(x, 0, -0.1, 0.05, 0.38, 0.5, dwood, W); b(-0.1, 0.43, -0.05, 0.3, 0.025, 0.2, [250, 250, 250]); b(0.42, 0.43, -0.2, 0.03, 0.2, 0.03, [202, 162, 58], Me); c(0.42, 0.61, -0.2, 0.12, 0.09, [47, 122, 79], 0.05); b(0, 0.2, 0.34, 0.3, 0.05, 0.28, [90, 146, 196], C); legs(0.24, 0.05, 0.2, dark, 0.03); break;
      case 'chair': b(0, 0.22, 0, 0.32, 0.05, 0.3, [74, 127, 174], C); b(0, 0.26, -0.14, 0.32, 0.3, 0.04, [90, 146, 196], C); legs(0.27, 0.25, 0.22, steel, 0.03); break;
      case 'terra': {   // a double-sided shelf of small glass worlds: terrariums below, cups above, each with its own ground, plant and shelter
        const L = p.len, D = p.dep, HH = p.hh, G = this.pane, cups = p.kind === 'cups', n = cups ? 3 : 4, sh = (HH - 0.06) / n, glass = [214, 238, 246], Pn = MAT.pane, white = [240, 242, 244];
        const pane = (x, y, z, w, h, d) => { const x0 = X + (x - w / 2) * u, x1 = x0 + w * u, y0 = Y + y * u, y1 = y0 + h * u, z0 = Z + (z - d / 2) * u, z1 = z0 + d * u; for (const zz of [z0, z1]) G.quad([x0, y0, zz], [x1, y0, zz], [x1, y1, zz], [x0, y1, zz], glass, Pn); for (const xx of [x0, x1]) G.quad([xx, y0, z0], [xx, y0, z1], [xx, y1, z1], [xx, y1, z0], glass, Pn); };
        const zc = -D / 2, nb = Math.max(2, Math.round(L / 2.4) + 1); for (let i = 0; i < nb; i++) { const x = (i / (nb - 1) - 0.5) * (L - 0.05); for (const z of [-0.03, -D + 0.03]) b(x, 0, z, 0.05, HH, 0.05, [72, 78, 88], Me); } b(0, 0, zc, L, 0.06, D * 0.96, [60, 64, 72]);
        if (!cups) b(0, HH, zc, L, 0.04, D, [72, 78, 88], Me); if (!cups) b(0, HH + 0.04, zc, Math.min(L * 0.5, 2.6), 0.13, 0.05, hsl(168 + seed % 60, 46, 40), MAT.glow);
        for (let j = 0; j < n; j++) { const y = 0.06 + j * sh, cup = cups || j >= 2, w0 = cup ? 0.19 : 0.46, N = Math.max(2, Math.min(cup ? 34 : 16, Math.floor((L - 0.1) / w0))), w = (L - 0.1) / N; if (j) b(0, y - 0.022, zc, L, 0.022, D, white);
          for (const [f, z] of [[1, -D * 0.25], [-1, -D * 0.75]]) { b(0, y - 0.026, f > 0 ? 0.006 : -D - 0.006, L, 0.034, 0.012, [250, 250, 246]);
            for (let i = 0; i < N; i++) { const x = -L / 2 + 0.05 + (i + 0.5) * w, soil = hsl([32, 44, 24, 96, 200][Math.floor(R() * 5)], 32, 42 + R() * 18), leaf = hsl(90 + R() * 60, 44, 34 + R() * 12), tagc = hsl(R() * 360, 62, 56); b(x, y - 0.024, f > 0 ? 0.014 : -D - 0.014, Math.min(w * 0.6, 0.12), 0.028, 0.006, tagc);
              if (cup) { const r = Math.min(w * 0.42, D * 0.2, 0.085), h = Math.min(sh * 0.66, r * 2.3); c(x, y, z, r * 0.74, h * 0.14, soil, r * 0.8, P, 7); M.cyl(X + x * u, Y + (y + h * 0.14) * u, Z + (z + r * 0.2) * u, r * 0.22 * u, 0, h * (0.3 + R() * 0.3) * u, leaf, MAT.plain, 4, false); for (let q = 0; q < 7; q++) { const a0 = q / 7 * 6.283, a1 = (q + 1) / 7 * 6.283, V = (a, k, yy) => [X + (x + Math.cos(a) * r * k) * u, Y + (y + yy) * u, Z + (z + Math.sin(a) * r * k) * u]; G.quad(V(a0, 0.76, 0), V(a1, 0.76, 0), V(a1, 1, h), V(a0, 1, h), glass, Pn); } c(x, y + h, z, r * 1.06, h * 0.07, R() < 0.5 ? [34, 36, 42] : white, r * 1.06, P, 7); b(x, y + h * 0.42, z + f * r * 0.92, r * 0.8, h * 0.24, 0.006, tagc); }
              else { const W2 = w * 0.92, h = sh * 0.8, d2 = D * 0.42; b(x, y, z, W2 * 0.98, h * 0.13, d2 * 0.98, soil); const hx = x + (R() - 0.5) * W2 * 0.4; if (R() < 0.6) { b(hx, y + h * 0.13, z - f * d2 * 0.2, W2 * 0.26, h * 0.2, d2 * 0.3, [206, 190, 162]); M.cyl(X + hx * u, Y + (y + h * 0.33) * u, Z + (z - f * d2 * 0.2) * u, W2 * 0.21 * u, 0, h * 0.14 * u, hsl(R() * 40, 46, 44), P, 4); } else M.ball(X + hx * u, Y + (y + h * 0.15) * u, Z + (z - f * d2 * 0.15) * u, W2 * 0.15 * u, h * 0.16 * u, d2 * 0.18 * u, [140, 136, 130], P, 6, 4);
                for (let q = 0; q < 3; q++) { const px = x + (R() - 0.5) * W2 * 0.75, pz = z + (R() - 0.5) * d2 * 0.6; M.cyl(X + px * u, Y + (y + h * 0.13) * u, Z + pz * u, W2 * 0.045 * u, 0, h * (0.22 + R() * 0.38) * u, leaf, P, 4, false); } pane(x, y, z, W2, h, d2); b(x, y + h, z, W2, h * 0.05, d2, [40, 44, 52]); b(x, y + h * 0.985, z + f * d2 * 0.3, W2 * 0.7, h * 0.02, d2 * 0.12, [255, 250, 226], MAT.glow); } } } }
        break; }
      case 'checkout': b(0, 0, 0, 1.4, 0.5, 0.45, [122, 90, 134], W); b(0, 0.5, 0, 1.5, 0.05, 0.52, [232, 228, 220], MAT.stone); b(0.3, 0.55, 0, 0.28, 0.2, 0.05, dark); b(0.3, 0.57, -0.03, 0.23, 0.15, 0.02, [140, 255, 224], MAT.glow); break;
      case 'console': b(0, 0, 0, 1, 0.42, 0.4, [92, 106, 120], Me); b(0, 0.42, 0.05, 1, 0.05, 0.5, [60, 72, 84], Me); for (const x of [-0.25, 0.25]) { b(x, 0.5, -0.1, 0.42, 0.28, 0.04, [27, 42, 56]); b(x, 0.53, -0.07, 0.36, 0.22, 0.02, x < 0 ? [88, 208, 232] : [127, 224, 127], MAT.glow); } break;
      case 'kiosk': b(0, 0, 0.1, 2, 0.5, 0.45, [154, 113, 72], W); b(0, 0.5, 0.1, 2.06, 0.04, 0.52, [206, 170, 120], W); for (let i = 0; i < 6; i++) o(-0.8 + i * 0.32, 0.6, 0.1, 0.09, rgb(MAT_COLS[(i + 2) % 8])); for (const x of [-0.97, 0.97]) for (const z of [-0.45, 0.35]) b(x, 0, z, 0.05, 1.35, 0.05, dwood, W); for (let i = 0; i < 8; i++) b(-0.945 + i * 0.27, 1.32, -0.02, 0.27, 0.07, 1.05, i % 2 ? [250, 248, 242] : col, C); break;
      case 'cafetable': c(0, 0, 0, 0.18, 0.03, dark); b(0, 0, 0, 0.05, 0.38, 0.05, steel, Me); c(0, 0.38, 0, 0.36, 0.035, [241, 237, 228], 0.36, P, 14); for (const x of [-0.55, 0.55]) { b(x, 0.22, 0, 0.26, 0.04, 0.26, col); b(x + Math.sign(x) * 0.12, 0.24, 0, 0.03, 0.28, 0.26, col); b(x, 0, 0, 0.04, 0.22, 0.04, steel, Me); } break;
      case 'exambed': b(0, 0.28, 0, 1.4, 0.11, 0.5, [127, 184, 201], C); b(-0.52, 0.39, 0, 0.32, 0.07, 0.4, [250, 250, 250], C, 0.9, 0.9); legs(1.2, 0.4, 0.28, steel, 0.05); b(0.62, 0.3, -0.35, 0.03, 0.85, 0.03, steel, Me); break;
      case 'curtain': for (let i = 0; i < 8; i++) b((i & 1) * 0.03, 0.08, -0.5 + i * 0.13, 0.03, 1.2, 0.14, i % 2 ? [168, 211, 196] : [195, 229, 218], C); b(0, 1.28, 0, 0.03, 0.03, 1.1, steel, Me); break;
      case 'bay': for (const x of [-(p.len || 3) / 2, (p.len || 3) / 2]) line(x, -0.45, 0.05, 1.3, [250, 236, 150]); line(0, -1.1, p.len || 3, 0.05, [250, 236, 150]); break;
      case 'car': wheels([-0.72, 0.72], 0.17, 0.42); b(0, 0.14, 0, 2.4, 0.34, 0.95, col, Me, 0.97, 0.94); b(-0.03, 0.48, 0, 1.45, 0.36, 0.86, [190, 224, 240], MAT.glass, 0.68, 0.84); b(-0.03, 0.83, 0, 1.0, 0.03, 0.74, col, Me); for (const z of [-0.32, 0.32]) { b(1.18, 0.3, z, 0.04, 0.09, 0.18, [255, 246, 200], MAT.glow); b(-1.18, 0.3, z, 0.04, 0.09, 0.18, [220, 40, 40], MAT.glow); } break;
      case 'truck': wheels([-1.3, -0.7, 1.2], 0.24, 0.52); b(-0.5, 0.2, 0, 2.7, 1.0, 1.1, col, Me); b(1.35, 0.2, 0, 1.0, 0.95, 1.1, col, Me, 0.9, 0.95); b(1.5, 0.68, 0, 0.72, 0.34, 1.12, [190, 224, 240], MAT.glass); b(-0.5, 0.55, 0, 2.72, 0.1, 1.12, [250, 250, 250]); b(-0.4, 1.24, 0, 2.6, 0.07, 0.4, [206, 210, 216], MAT.stripes); b(1.3, 1.15, 0, 0.2, 0.1, 0.8, [70, 120, 255], MAT.glow); break;
      case 'bus': wheels([-1.05, 1.0], 0.22, 0.5); b(0, 0.18, 0, 2.9, 1.15, 1.05, col, Me); b(0, 0.7, 0, 2.7, 0.4, 1.07, [190, 224, 240], MAT.glass); b(0, 1.32, 0, 2.8, 0.05, 0.95, [246, 246, 246]); break;
      case 'train': { const L = p.len || 10, n = Math.max(2, Math.round(L / 3.5)), l = L / n; for (const z of [-0.28, 0.28]) b(0, 0, z - 0.2, L + 2, 0.04, 0.05, steel, Me); for (let i = 0; i < n; i++) { const x = -L / 2 + (i + 0.5) * l; b(x, 0.12, -0.2, l * 0.95, 1.2, 0.95, [214, 220, 226], Me); b(x, 0.62, -0.2, l * 0.86, 0.38, 0.97, [120, 170, 200], MAT.glass); b(x, 0.3, -0.2, l * 0.955, 0.1, 0.965, [47, 98, 181]); b(x, 1.32, -0.2, l * 0.8, 0.06, 0.7, [150, 158, 166], Me); } break; }
      case 'timetable': b(0, 0, 0, 0.06, 1.15, 0.06, steel, Me); b(0, 0.7, 0, 0.62, 0.55, 0.07, [28, 40, 58]); for (let i = 0; i < 4; i++) b(0, 0.76 + i * 0.11, 0.04, 0.5, 0.04, 0.01, [255, 206, 90], MAT.glow); break;
      case 'exhibit': { const q = hsl(seed % 360, 38, 55); b(0, 0, 0, 0.6, 0.4, 0.6, [221, 214, 200], MAT.stone); if (seed % 3 === 0) { o(0, 0.6, 0, 0.2, q); o(0, 0.88, 0, 0.1, q); } else if (seed % 3 === 1) c(0, 0.4, 0, 0.22, 0.6, q, 0.01, P, 5); else { c(0, 0.4, 0, 0.07, 0.35, q, 0.05); o(0, 0.85, 0, 0.17, q, 0.11); } break; }
      case 'painting': b(0, 0.55, 0, 0.9, 0.62, 0.05, [170, 130, 62], W); b(0, 0.6, 0.03, 0.8, 0.52, 0.02, col); b(-0.1, 0.62, 0.045, 0.4, 0.24, 0.01, mul(col, 1.35)); break;
      case 'telescope': c(0, 0, 0, 0.35, 0.12, dark); c(0, 0.12, 0, 0.12, 0.5, steel, 0.09, Me); b(0, 0.6, 0, 0.3, 0.2, 0.3, [90, 100, 112], Me); for (let i = 0; i < 7; i++) o(-0.35 + i * 0.13, 0.55 + i * 0.09, 0, 0.13 + i * 0.008, [236, 238, 242]); o(0.52, 1.14, 0, 0.15, [120, 170, 210]); break;
      case 'ring': b(0, 0, 0, 1.7, 0.14, 0.7, [143, 160, 172], Me); for (let i = 0; i < 28; i++) { const a = i / 28 * 6.283; o(Math.cos(a) * 0.76, 0.85 + Math.sin(a) * 0.76, 0, 0.13, [214, 224, 230]); } for (let i = 0; i < 28; i++) { const a = i / 28 * 6.283; b(Math.cos(a) * 0.63, 0.83 + Math.sin(a) * 0.63, 0, 0.09, 0.05, 0.12, [80, 226, 240], MAT.glow); } b(0, 0.32, 0.2, 0.5, 0.08, 1.5, [127, 184, 201], C); break;
      case 'server': b(0, 0, 0, 0.6, 1.2, 0.5, [38, 44, 54], Me); for (let j = 0; j < 7; j++) { b(0, 0.12 + j * 0.15, 0.255, 0.52, 0.1, 0.01, [58, 66, 80], Me); for (let i = 0; i < 3; i++) if (R() < 0.7) b(0.1 + i * 0.06, 0.15 + j * 0.15, 0.265, 0.03, 0.03, 0.01, R() < 0.8 ? [90, 240, 140] : [255, 170, 60], MAT.glow); } break;
      case 'crates': b(-0.25, 0, 0, 0.5, 0.45, 0.45, [160, 122, 74], W); b(0.27, 0, 0.05, 0.45, 0.4, 0.42, [180, 138, 85], W); b(0, 0.45, 0, 0.45, 0.4, 0.4, [168, 129, 78], W, 1, 1, 0.2); break;
      case 'container': b(0, 0, 0, 3.4, 1.25, 1.2, col, Me); for (let i = 0; i < 16; i++) b(-1.6 + i * 0.213, 0.06, 0, 0.06, 1.13, 1.24, mul(col, 0.82), Me); break;
      case 'barn': { const q = p.c ? col : [168, 64, 47], H = 1.7, y2 = Y + H * u, a = 2.2 * u, d = 1.1 * u, tp = Y + 2.65 * u; b(0, 0, -0.9, 4, H, 1.8, q, W); b(0, 0, 0.01, 0.9, 1.15, 0.05, mul(q, 0.5), W); for (const x of [-0.48, 0.48]) b(x, 0, 0.03, 0.08, 1.2, 0.05, [246, 242, 236], W); b(0, 1.15, 0.03, 1.04, 0.08, 0.05, [246, 242, 236], W); const z0 = Z - 0.9 * u;
        M.quad([X - a, y2, z0 + d], [X + a, y2, z0 + d], [X + a, tp, z0], [X - a, tp, z0], [98, 80, 70], P); M.quad([X + a, y2, z0 - d], [X - a, y2, z0 - d], [X - a, tp, z0], [X + a, tp, z0], [86, 70, 62], P); for (const k of [-1, 1]) { const A = [X + k * 2 * u, y2, z0 + d * 0.82], Bb = [X + k * 2 * u, y2, z0 - d * 0.82], T0 = [X + k * 2 * u, tp - 0.1 * u, z0]; if (k > 0) M.tri(A, Bb, T0, q, W); else M.tri(Bb, A, T0, q, W); } break; }
      case 'fence': { const L = p.len || 6; for (let i = 0; i <= L; i++) b(-L / 2 + i, 0, 0, 0.08, 0.6, 0.08, wood, W); for (const y of [0.2, 0.42]) b(0, y, 0, L, 0.07, 0.04, wood, W); break; }
      case 'haybale': lie(0, 0.3, 0, 0.3, 0.6, [214, 180, 92], 1, C); break;
      case 'campfire': for (let i = 0; i < 9; i++) { const a = i / 9 * 6.283; o(Math.cos(a) * 0.4, 0.05, Math.sin(a) * 0.4, 0.09, [132, 130, 126]); } lie(0, 0.07, 0, 0.05, 0.6, dwood, 0, W); lie(0, 0.1, 0, 0.05, 0.6, dwood, 1, W); c(0, 0.08, 0, 0.17, 0.42, [255, 140, 40], 0, MAT.glow, 6); c(0.04, 0.08, 0.05, 0.09, 0.28, [255, 226, 110], 0, MAT.glow, 5); break;
      case 'tent': { const a = 0.95 * u, d = 0.9 * u, tp = Y + 1.1 * u, q = mul(col, 0.85); M.quad([X - a, Y, Z + d], [X, tp, Z + d * 0.9], [X, tp, Z - d * 0.9], [X - a, Y, Z - d], col, C); M.quad([X, tp, Z + d * 0.9], [X + a, Y, Z + d], [X + a, Y, Z - d], [X, tp, Z - d * 0.9], q, C); M.tri([X - a, Y, Z + d], [X + a, Y, Z + d], [X, tp, Z + d * 0.9], q, C); M.tri([X + a, Y, Z - d], [X - a, Y, Z - d], [X, tp, Z - d * 0.9], q, C); M.tri([X - a * 0.3, Y, Z + d * 1.02], [X + a * 0.3, Y, Z + d * 1.02], [X, Y + 0.85 * u, Z + d * 0.95], [40, 34, 34], C); break; }
      case 'statue': b(0, 0, 0, 0.7, 0.3, 0.7, [176, 172, 164], MAT.stone, 0.9, 0.9); b(0, 0.3, 0, 0.5, 0.12, 0.5, [196, 192, 184], MAT.stone); c(0, 0.42, 0, 0.17, 0.42, [150, 156, 150], 0.1, MAT.stone); o(0, 0.94, 0, 0.1, [150, 156, 150]); b(0, 0.74, 0, 0.42, 0.08, 0.1, [150, 156, 150], MAT.stone); break;
      case 'shopfront': b(0, 0, -0.35, 2.2, 1.7, 0.7, [214, 200, 180], MAT.wall); b(-0.35, 0.25, 0.01, 1.1, 0.7, 0.04, [170, 214, 232], MAT.glass); b(0.65, 0, 0.01, 0.42, 1.0, 0.04, dwood, W); for (let i = 0; i < 8; i++) b(-0.96 + i * 0.275, 1.05, 0.2, 0.275, 0.08, 0.45, i % 2 ? [250, 248, 242] : col, C); b(0, 1.3, 0.03, 1.5, 0.24, 0.05, col); break;
      default: b(0, 0, 0, 0.5, 0.5, 0.4, col);
    }
  };
  // ---------- somebody much bigger, as land to walk on ----------
  // The map says where there is body, how high it is and what covers it. Here that becomes hills of fur, skin, scales or cloth.
  function Body3(m) {
    this.m = m; this.cities = []; this.chunks = []; this.indoor = false; this.open = true; this.level = -1e30; this.wallH = 0; this.body = 1; this.reach = m.big ? 160 * m.unit : 14 * TSZ(m); const c = S.cast[m.host] || {}, sh = coatOf(c); this.coat = sh;
    if (m.big) { const st = this.st = Math.max(2, Math.round(m.uw / 240)); this.w = Math.floor(m.uw / st); this.h = Math.floor(m.uh / st); this.ts = st * m.unit; this.u = m.unit; }
    else { this.w = m.w; this.h = m.h; this.ts = TSZ(m); this.u = this.ts * m.w / 1000; }
    const w = this.w, h = this.h, H = this.H = new Float32Array((w + 1) * (h + 1)), pal = m.pal || {};
    if (m.big) for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) { const X = Math.min(m.uw - 1, x * this.st), Y = Math.min(m.uh - 1, y * this.st), i = Y * m.uw + X; H[y * (w + 1) + x] = m.surf[i] ? m.hgt[i] * m.unit : -70 * m.unit; }
    else {   // the small parts: round like a limb, with their own hills (pads, toes, a nose, a knee)
      const ts = this.ts, ins = BODY[m.region] && BODY[m.region].inside, limb = /^(legs|tail)$/.test(m.region) ? 1 : 0; for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) {
        const dx = (x - w / 2) / (w / 2), dy = (y - h / 2) / (h / 2), e = limb ? Math.abs(dx) : Math.pow(Math.pow(Math.abs(dx), 4) + Math.pow(Math.abs(dy), 4), 0.25); let v = ins ? Math.pow(Math.min(1.2, Math.hypot(dx, dy)), 4) * 7 : -Math.pow(Math.min(1.3, e), limb ? 2.4 : 5) * (limb ? 11 : 8);
        for (const q of m.mounds || []) { const a = (x - q.cx) / q.rx, b = (y - q.cy) / q.ry, d = a * a + b * b; if (d < 1 && q.kind !== 'claw' && q.kind !== 'eye') v += Math.min(q.rx, q.ry) * 0.55 * Math.pow(1 - d, 0.6); }
        v += (vn(x * 0.13 + 7, y * 0.13) - 0.5) * 0.7; H[y * (w + 1) + x] = v * ts; }
    }
    const L = S.cast[m.host] ? lookFor(m.host, c) : null, worn = !L ? null : m.region === 'legs' && L.legs === 'long' || m.region === 'pocket' ? L.low : /^(belly|shoulders)$/.test(m.region) ? L.top : null; this.worn = !!worn; if (worn) pal.worn = 'rgb(' + worn.map(Math.round).join() + ')'; if (m.big && L) { m.cols[5] = L.top; m.cols[6] = mul(L.top, 0.72); }   // the same clothes as on the figure
    const kinds = worn ? {} : { skin: [pal.skin, 1], fur: [pal.skin, 1], mound: [pal.skin, 1], cloth: [pal.cloth, 0], seam: [pal.cloth, 0], fold: [pal.cloth || pal.skin, 0] }; this.furry = !worn && !m.big && c.species !== 'Human' && sh === SF_.fur;
    this.colour = m.big ? (x, y) => { const X = Math.min(m.uw - 1, x * this.st), Y = Math.min(m.uh - 1, y * this.st), k = m.surf[Y * m.uw + X]; let q = m.cols[k] || m.cols[1]; if (k === 1 && m.pale) q = mix(q, m.pale, Math.max(0, Math.min(1, ({ hands: 0.45, arms: 0.3 }[m.region] || 0) + (vn(x * 0.09, y * 0.09) - 0.5) * 0.35))); return [mul(q, 0.9 + vn(x * 0.31 + 3, y * 0.31) * 0.2), k === 5 || k === 6 ? MAT.cloth : k === 1 || k === 8 ? MAT.fur : MAT.plain]; }
      : (x, y) => { const t = (m.grid[Math.min(h - 1, y)] || [])[Math.min(w - 1, x)], tint = !worn && m.tint && t === 'mound' ? m.tint[Math.min(h - 1, y) * w + Math.min(w - 1, x)] : null, k = kinds[t] || (worn ? [pal.worn, 0] : kinds[m.region === 'belly' || m.region === 'pocket' ? 'cloth' : 'skin']), q = rgb(tint || k[0] || '#b08060'); return [mul(q, 0.9 + vn(x * 0.21 + 3, y * 0.21) * 0.2), tint && tint !== pal.skin ? MAT.plain : k[1] ? this.furry ? MAT.fur : MAT.plain : MAT.cloth]; };
    if (m.fig) {   // their own picture gives the colours
      const img = picImage(m.fig.pic), F = m.fig; if (img) { const cv = document.createElement('canvas'); cv.width = F.w; cv.height = F.h; const g = cv.getContext('2d'); g.drawImage(img, 0, 0, F.w, F.h); const D = g.getImageData(0, 0, F.w, F.h).data, was = this.colour; this.colour = (x, y) => { const X = Math.min(F.w - 1, Math.floor(x / w * F.w)), Y = Math.min(F.h - 1, Math.floor(y / h * F.h)), i = (Y * F.w + X) * 4; return [[D[i], D[i + 1], D[i + 2]], was(x, y)[1]]; }; }
    }
    for (let cy = 0; cy < h; cy += CH) for (let cx = 0; cx < w; cx += CH) this.chunks.push({ cx, cy, x: cx * this.ts, z: cy * this.ts, mesh: null, water: null });
  }
  Body3.prototype.cityAt = () => null; Body3.prototype.tallAt = () => 0;
  Body3.prototype.air = function (x, y) { const m = this.m; if (!m.big) return false; const s = this.st, X = Math.min(m.uw - 1, x * s), Y = Math.min(m.uh - 1, y * s); return !m.surf[Y * m.uw + X]; };
  Body3.prototype.ground = function (x, z) {
    const w = this.w, u = Math.max(0, Math.min(w - 1e-6, x / this.ts)), v = Math.max(0, Math.min(this.h - 1e-6, z / this.ts)), X = Math.floor(u), Y = Math.floor(v), a = u - X, b = v - Y, k = Y * (w + 1) + X, H = this.H, n = w + 1;
    return a >= b ? H[k] + (H[k + 1] - H[k]) * a + (H[k + n + 1] - H[k + 1]) * b : H[k] + (H[k + n + 1] - H[k + n]) * a + (H[k + n] - H[k]) * b;
  };
  Body3.prototype.tileAt = function (x, z) { const t = tileAtM(this.m, x, z); return t === null || t === 'bodyedge' ? null : t; };
  Body3.prototype.build = function (c) {
    const M = c.mesh = new Mesh(); c.water = new Mesh(); c.glass = new Mesh(); const ts = this.ts, n = this.w + 1, H = this.H, m = this.m, P = (x, y) => H[Math.max(0, Math.min(this.h, y)) * n + Math.max(0, Math.min(this.w, x))], nr = (x, y) => { const a = P(x - 1, y) - P(x + 1, y), b = P(x, y - 1) - P(x, y + 1), l = Math.hypot(a, 2 * ts, b); return [a / l, 2 * ts / l, b / l]; };
    for (let y = c.cy; y < Math.min(this.h, c.cy + CH); y++) for (let x = c.cx; x < Math.min(this.w, c.cx + CH); x++) {
      const q = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]; if (q.every(p => this.air(p[0], p[1]))) continue; const mt = this.colour(x, y)[1], V = i => { const p = q[i], N = nr(p[0], p[1]); M.v((p[0] - c.cx) * ts, P(p[0], p[1]), (p[1] - c.cy) * ts, N[0], N[1], N[2], this.colour(p[0], p[1])[0], mt); }; V(0); V(2); V(1); V(0); V(3); V(2);
    }
    const mt = TSZ(m), own = (x, z) => Math.floor(x / ts / CH) * CH === c.cx && Math.floor(z / ts / CH) * CH === c.cy;
    for (const q of m.mounds || []) { const x = q.cx * mt, z = q.cy * mt; if (!own(x, z)) continue; const y = this.ground(x, z), r = Math.min(q.rx, q.ry) * mt; if (q.kind === 'eye') { M.ball(x - c.x, y - r * 0.15, z - c.z, q.rx * mt, r * 0.75, q.ry * mt, [244, 244, 240], MAT.glass, 18, 10); M.ball(x - c.x, y + r * 0.35, z - c.z, r * 0.62, r * 0.34, r * 0.7, [176, 124, 40], MAT.glass, 16, 8); M.ball(x - c.x, y + r * 0.52, z - c.z, r * 0.34, r * 0.24, r * 0.46, [12, 12, 16], MAT.glass, 14, 8); } else if (q.kind === 'claw') M.cyl(x - c.x, y, z - c.z, q.rx * mt * 1.6, 0, q.ry * mt * 2, [48, 42, 36], MAT.plain, 8); }
    if (this.furry && !m.big) for (let y = c.cy; y < Math.min(m.h, c.cy + CH); y++) for (let x = c.cx; x < Math.min(m.w, c.cx + CH); x++) if (m.grid[y][x] === 'fur') for (let i = 0; i < 3; i++) { const a = (x + hsh(x, y, i)) * mt, b = (y + hsh(x, y, i + 9)) * mt, g = this.ground(a, b), L = (1.2 + hsh(x, y, i + 4) * 1.4) * mt; M.cyl(a - c.x, g - 0.1 * mt, b - c.z, 0.09 * mt, 0.01 * mt, L, mul(this.colour(x, y)[0], 0.8), MAT.leaf, 4, false); }
    for (const l of m.links) { const x = (l.x + l.w / 2) * mt, z = (l.y + l.h / 2) * mt; if (own(x, z)) M.box(x - c.x, this.ground(x, z) - 0.02 * mt * Math.min(l.w, l.h), z - c.z, l.w * mt, 0.06 * mt * Math.min(l.w, l.h), l.h * mt, [226, 178, 74], MAT.glow); }   // the ways on and off
  };
  // Fur, dust, dew and lint around small feet, worked out where you stand. Hairs are as thick as trees to the smallest.
  function bodyCover(H, x, z, cam) {
    const B = sc3, m = S.map, u = B.u, col = q => mul(B.colour(Math.round(x / B.ts), Math.round(z / B.ts))[0], q);
    for (const L of [2.4, 0.45, 0.05, 0.0055, 0.0006]) { const g = L * u, tall = g * 5 / H; if (tall < 0.12 || tall > 60) continue; const n = 11, i0 = Math.floor(x / g), j0 = Math.floor(z / g);
      for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const I = i0 + i, J = j0 + j, a = hsh(I, J, 5), b = hsh(I, J, 6), t = B.tileAt((I + 0.5) * g, (J + 0.5) * g); if (!t) continue; const furry = t === 'pelt' || B.furry && /^(skin|fur|mound)$/.test(t); if (!furry && !(t === 'skin' && a > 0.93)) continue; if (furry && a < 0.25) continue;
        const X = (I + 0.2 + a * 0.6) * g, Z = (J + 0.2 + b * 0.6) * g, e = 1 - smooth(0.7, 1, Math.hypot(i, j) / n), cx = cam[0] - x, cz = cam[2] - z, cl = Math.hypot(cx, cz) || 1, k = ((X - x) * cx + (Z - z) * cz) / cl; if (e <= 0 || Math.hypot(X - x, Z - z) < H * 0.3 || k > 0 && tall > 0.7 && Math.abs((X - x) * cz - (Z - z) * cx) / cl < H * 0.7) continue; const y = B.ground(X, Z);
        eng.draw.spike([X - cam[0], y - cam[1], Z - cam[2]], [(a - 0.5) * g * 3, g * (3 + b * 3) * e, g * (1.2 + a * 1.6)], g * 0.075, col(0.72 + b * 0.5), MAT.leaf, 0.12); } }
    if (!m.big || !m.featCell) return; const L = m.featCell * m.unit, i0 = Math.floor(S.px / L), j0 = Math.floor(S.py / L); if (L * 0.05 / H > 90) return;
    for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) { const f = featureOf(m, i0 + i, j0 + j); if (!f) continue; const X = f.x * m.unit, Z = f.y * m.unit, r = f.r * m.unit, o = [X - cam[0], B.ground(X, Z) - cam[1], Z - cam[2]]; if (f.type === 'pool') { o[1] += r * 0.02; eng.draw.ball(new Fr(o, [1, 0, 0], [0, 1, 0], [0, 0, 1], r), 0, 0, 0, 1, 0.08, 0.75, [120, 196, 226], MAT.water); } else if (f.type === 'boulder' || f.type === 'lint') { o[1] += r * 0.3; eng.draw.blob(o, r * 0.8, f.type === 'lint' ? [206, 206, 214] : [150, 134, 116], f.type === 'lint' ? MAT.cloth : MAT.stone); } else if (f.type === 'crater') eng.draw.ball(new Fr(o, [1, 0, 0], [0, 1, 0], [0, 0, 1], r), 0, 0, 0, 1, 0.05, 0.75, col(0.45), MAT.plain); else eng.draw.ball(new Fr(o, [Math.cos(f.ang), 0, Math.sin(f.ang)], [0, 1, 0], [-Math.sin(f.ang), 0, Math.cos(f.ang)], r), 0, 0, 0, 2, 0.1, 0.16, mix(col(1), [226, 170, 160], 0.5), MAT.plain); }
  }
  // ---------- somebody much bigger, as a real body: a sculpted shape you walk all the way around ----------
  // The body is a distance field: every part is a soft lump or a tapered limb, melted into its neighbours, with clothes as shells on top.
  // Lengths are in body heights (feet at y 0, the crown near 0.95, z is forward). "Up" is always away from the skin under your feet.
  const v3 = { add: (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len: a => Math.hypot(a[0], a[1], a[2]), unit: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, x: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] };
  const HC = [0, 0.862, 0.012], SCULPTS = {};
  function primD(q, x, y, z) {
    let d; if (q.r) { let a = x - q.c[0], b = y - q.c[1], c = z - q.c[2]; if (q.m) { const m = q.m, A = a, B = b, C = c; a = m[0][0] * A + m[0][1] * B + m[0][2] * C; b = m[1][0] * A + m[1][1] * B + m[1][2] * C; c = m[2][0] * A + m[2][1] * B + m[2][2] * C; } const r = q.r, u = a / r[0], v = b / r[1], w = c / r[2], k0 = Math.sqrt(u * u + v * v + w * w), k1 = Math.sqrt(u * u / (r[0] * r[0]) + v * v / (r[1] * r[1]) + w * w / (r[2] * r[2])); d = k1 < 1e-9 ? -Math.min(r[0], r[1], r[2]) : k0 * (k0 - 1) / k1; }
    else { const A = q.a, D = q.D; let a = x - A[0], b = y - A[1], c = z - A[2]; if (q.n) { const n = q.n, t = (a * n[0] + b * n[1] + c * n[2]) * q.s; a += n[0] * t; b += n[1] * t; c += n[2] * t; } let h = (a * D[0] + b * D[1] + c * D[2]) * q.L; h = h < 0 ? 0 : h > 1 ? 1 : h; a -= D[0] * h; b -= D[1] * h; c -= D[2] * h; d = Math.sqrt(a * a + b * b + c * c) - (q.ra + (q.rb - q.ra) * h); if (q.n) d *= q.fl; }
    if (q.cut) for (const c of q.cut) { const e = (x - c[0]) * c[3] + (y - c[1]) * c[4] + (z - c[2]) * c[5]; if (e > d) d = e; } return d;
  }
  const folds = (x, y, z) => 0.0011 * Math.sin(y * 74 + 5 * Math.sin(x * 21 + 1.3) + 3 * Math.sin(z * 27)) + 0.0008 * Math.sin(x * 95 - y * 60 + 4 * Math.sin(y * 33));
  let hitG = 0; const GD = new Float64Array(12);
  function sdf(L, x, y, z, h) {   // h: for a walker this tall, narrower folds and seams than this do not count
    let D = 1e9, g = -1, d = 1e9; hitG = 0; const end = () => { if (g < 0) return; if (g === 1 || g === 2) d += folds(x, y, z); if (d < D) { hitG = g; } const k = 0.0016, e = k - Math.abs(D - d); D = Math.min(D, d) - (e > 0 ? e * e / (4 * k) : 0); };
    for (let i = 0; i < L.length; i++) { const q = L[i]; if (q.g !== g) { end(); g = q.g; d = 1e9; } if (h && q.w && q.w < h) continue; const e = primD(q, x, y, z), k = q.k; if (q.op < 0) { const t = -e, u = k - Math.abs(d - t); d = Math.max(d, t) + (u > 0 ? u * u / (4 * k) : 0); } else { const u = k - Math.abs(d - e); d = Math.min(d, e) - (u > 0 && d < 1e8 ? u * u / (4 * k) : 0); } }
    end(); return D;
  }
  function sdN(L, x, y, z, e, h) { const a = sdf(L, x + e, y - e, z - e, h), b = sdf(L, x - e, y - e, z + e, h), c = sdf(L, x - e, y + e, z - e, h), d = sdf(L, x + e, y + e, z + e, h); return v3.unit([a - b - c + d, -a - b + c + d, -a + b - c + d]); }
  function lands(L, p, h, tol, off) { let q = p; for (let i = 0; i < 14; i++) { const d = sdf(L, q[0], q[1], q[2], h) - (off || 0); if (Math.abs(d) < tol) break; const n = sdN(L, q[0], q[1], q[2], Math.max(1e-5, Math.min(3e-4, Math.abs(d))), h); q = v3.add(q, n, -d * 0.95); } return q; }   // to the skin, the shortest way
  function subset(L, c, R) { const d = sdf(L, c[0], c[1], c[2]), lim = Math.max(d, 0) + 2 * R + 0.022; return L.filter(q => (q.op < 0 ? primD(q, c[0], c[1], c[2]) < R + 0.03 : primD(q, c[0], c[1], c[2]) - (q.cut ? 0.02 : 0) < lim)); }
  // Everything about one body: its parts, its colours and the map of each region.
  function sculpt(name, c) {
    const lk = lookFor(name, c), key = lk.sig + '|' + name, had = SCULPTS[key]; if (had) return had; const L = lk, P = [], wd = L.wide, human = L.human, F = L.fur, FM = human ? 'skin' : L.scaly ? 'scale' : 'fur', skin2 = human ? F : L.pale;
    let part = 'torso', grp = 0; const E = (c2, r, col, k, o) => { const q = Object.assign({ c: c2, r, col, k: k || 0.02, op: 1, g: grp, part, mt: FM }, o || {}); P.push(q); return q; }, T3 = (a, b, ra, rb, col, k, o) => { const q = Object.assign({ a, b, ra, rb, col, k: k || 0.02, op: 1, g: grp, part, mt: FM }, o || {}), D = v3.sub(b, a); q.D = D; q.L = 1 / (v3.dot(D, D) || 1e-9); if (q.fl) { q.n = v3.unit(q.n); q.s = 1 / q.fl - 1; } P.push(q); return q; };
    const turnM = (yaw, pitch, roll) => { const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll || 0), sr = Math.sin(roll || 0); const X = [cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr], Y = [-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr], Z = [sy * cp, -sp, cy * cp]; return [X, Y, Z]; };
    const hip = (0.092 + (L.f > 0 ? 0.01 : 0)) * wd, ch = (0.098 + (L.f < 0 ? 0.012 : 0)) * wd, hx = 0.058 * (0.9 + wd * 0.1), both = f => { for (const s of [-1, 1]) f(s); }, arm = {}, hand = {}, marks = [], mark = (n, p, r) => marks.push({ n, p, r: r || 0.02 });
    // where the limbs go: arms held a little away from the body, so you can walk between them and the sides
    both(s => { const a = [s * (ch + 0.004), 0.712, 0], e = [a[0] + s * 0.075, 0.588, -0.004], w = [e[0] + s * 0.052, 0.476, 0.05], d = v3.unit(v3.sub(w, e)), n0 = [-s, 0.1, 0.25], n = v3.unit(v3.add(n0, d, -v3.dot(n0, d))), b = v3.x(d, n), o = [w[0] + d[0] * 0.03, w[1] + d[1] * 0.03, w[2] + d[2] * 0.03]; arm[s] = { a, e, w }; hand[s] = { o, d, n, b: b[2] > 0 ? b : [-b[0], -b[1], -b[2]] }; });
    const torso = (g, col, mt, f) => { grp = g; const o = mt ? { mt } : {}; part = 'torso'; E([0, 0.675, 0.002], [ch * 1.03 + f, 0.078 + f, 0.074 * wd + f], col, 0.03, o); E([0, 0.585, 0], [hip * 0.9 + f, 0.13, 0.068 * wd + f], col, 0.04, o); if (L.f > 0) E([0, 0.655, 0.036 * wd], [ch * 0.76 + f, 0.043 + f, 0.05 + f], col, 0.03, o); else both(s => E([s * ch * 0.42, 0.682, 0.042 * wd], [ch * 0.5 + f, 0.036 + f, 0.034 + f], col, 0.02, o)); T3([-ch * 0.8, 0.716, -0.004], [ch * 0.8, 0.716, -0.004], 0.036 + f, 0.036 + f, col, 0.03, o); both(s => E([s * ch * 0.46, 0.67, -0.05 * wd], [0.04 + f, 0.055 + f, 0.022 + f], col, 0.02, o)); };
    const hips = (g, col, mt, f) => { grp = g; const o = mt ? { mt } : {}; part = 'legs'; E([0, 0.472, 0], [hip + f, 0.062 + f, 0.078 * wd + f], col, 0.03, o); };
    const legs = (g, col, mt, f, to) => { grp = g; const o = mt ? { mt } : {}; part = 'legs'; both(s => { const h = [s * hx, 0.445, 0], k = [s * (hx + 0.003), 0.247, 0.004], a = [s * (hx + 0.004), 0.058, -0.004], K = q => { if (to) q.cut = [[k[0], to, 0, 0, -1, 0]]; }; K(T3(h, k, 0.06 * wd + f, 0.044 * wd + f, col, 0.025, o)); if (to < 0.24 || !to) { K(E([k[0], k[1] + 0.004, 0.016], [0.034 * wd + f, 0.032 + f, 0.036 * wd + f], col, 0.02, o)); K(T3(k, a, 0.042 * wd + f, 0.026 + f, col, 0.02, o)); K(E([k[0], 0.178, -0.016], [0.033 * wd + f, 0.055 + f, 0.03 * wd + f], col, 0.02, o)); } }); };
    const arms = (g, col, mt, f, to) => { grp = g; const o = mt ? { mt } : {}; part = 'arms'; both(s => { const A = arm[s], up = v3.unit(v3.sub(A.e, A.a)), lo = v3.unit(v3.sub(A.w, A.e)), at = to <= 1 ? v3.add(A.a, v3.sub(A.e, A.a), to) : v3.add(A.e, v3.sub(A.w, A.e), to - 1), dir = to <= 1 ? up : lo, K = q => { if (to < 2) q.cut = [[at[0], at[1], at[2], dir[0], dir[1], dir[2]]]; }; K(E([A.a[0], A.a[1] - 0.004, 0], [0.042 * wd + f, 0.044 + f, 0.042 * wd + f], col, 0.02, o)); K(T3(A.a, A.e, 0.037 * wd + f, 0.03 * wd + f, col, 0.02, o)); if (L.f < 0) K(E(v3.add(v3.add(A.a, v3.sub(A.e, A.a), 0.5), [0, 0, 1], 0.012), [0.026 * wd + f, 0.045 + f, 0.028 * wd + f], col, 0.015, o)); if (to > 1) { K(T3(A.e, A.w, 0.031 * wd + f, 0.0205 + f, col, 0.015, o)); K(E(v3.add(A.e, v3.sub(A.w, A.e), 0.3), [0.029 * wd + f, 0.04 + f, 0.029 * wd + f], col, 0.015, o)); } }); };
    // skin and fur
    torso(0, F, 0, 0); hips(0, F, 0, 0); legs(0, F, 0, 0); arms(0, F, 0, 0, 2); grp = 0; part = 'neck'; T3([0, 0.715, -0.004], [0, 0.81, 0.004], 0.046, 0.039, F, 0.03); both(s => T3([s * 0.03, 0.77, -0.012], [s * ch * 0.72, 0.728, -0.008], 0.022, 0.026, F, 0.03));
    // hands: palm, thumb, four fingers of three pads each
    part = 'hands'; both(s => { const h = hand[s], at = (a, b, n) => [0, 1, 2].map(i => h.o[i] + h.d[i] * a + h.b[i] * b + h.n[i] * n), m = [h.b, h.d, h.n], HCOL = L.paw || F, pad = human ? mix(F, [230, 140, 130], 0.25) : [96, 70, 74];
      E(at(0, 0, 0), [0.0235, 0.03, 0.0115], HCOL, 0.012, { m }); E(at(-0.012, 0.012, 0.006), [0.012, 0.019, 0.009], HCOL, 0.008, { m }); E(at(-0.012, -0.013, 0.005), [0.009, 0.019, 0.008], HCOL, 0.008, { m }); E(at(0.002, 0.001, 0.0165), [0.011, 0.013, 0.0045], HCOL, 0.006, { m, op: -1 });
      const tips = []; for (let i = 0; i < 4; i++) { const b0 = (1.5 - i) * 0.0122, sp = (1.5 - i) * 0.13, l = [0.021, 0.0235, 0.022, 0.017][i], p0 = at(0.022, b0, 0.001), p1 = at(0.022 + l * Math.cos(sp), b0 + l * Math.sin(sp), 0.0035), p2 = at(0.022 + l * 1.75 * Math.cos(sp), b0 + l * 1.8 * Math.sin(sp), 0.0105); T3(p0, p1, 0.0066, 0.006, HCOL, 0.005); T3(p1, p2, 0.006, 0.0048, HCOL, 0.003); tips.push([p1, p2, 0.0048]); }
      { const p0 = at(-0.014, 0.018, 0.004), p1 = at(0.004, 0.034, 0.01), p2 = at(0.018, 0.038, 0.017); T3(p0, p1, 0.0095, 0.0074, HCOL, 0.01); T3(p1, p2, 0.0072, 0.0054, HCOL, 0.004); tips.push([p1, p2, 0.0054]); }
      tips.forEach((t, i) => { const d = v3.unit(v3.sub(t[1], t[0])), k = grp; if (human) { grp = 4; const nb = v3.unit(v3.add(h.n, d, -v3.dot(h.n, d))), c2 = v3.add(v3.add(t[1], nb, -t[2] * 0.82), d, 0.0014); E(c2, [t[2] * 0.72, t[2] * 0.95, t[2] * 0.22], mix(F, [255, 224, 214], 0.6), 0.001, { m: [v3.x(d, nb), d, nb], mt: 'nail', w: 0.004 }); } else { grp = 4; const a = v3.add(t[1], d, t[2] * 0.5), b = v3.add(v3.add(t[1], d, t[2] * 2.5), h.n, 0.0025); T3(a, b, t[2] * 0.5, 0.0003, [52, 46, 42], 0.001, { mt: 'claw' }); } grp = k; if (s > 0) mark(['the first finger', 'the middle finger', 'the ring finger', 'the little finger', 'the thumb'][i], t[1], 0.009); });
      if (!human) { grp = 3; for (const [a, b, ra, rb] of [[0.009, 0, 0.0125, 0.0085], [-0.012, 0.012, 0.0075, 0.0095], [-0.013, -0.012, 0.006, 0.009]]) E(at(a, b, 0.0108), [ra, rb, 0.0038], pad, 0.003, { m, mt: 'pad' }); tips.forEach(t => E(v3.add(t[1], h.n, 0.0024), [0.0042, 0.0042, 0.0034], pad, 0.001, { m, mt: 'pad' })); grp = 0; } if (s > 0) { mark('the hollow of the palm', at(0.002, 0, 0.012), 0.012); mark('the wrist', arm[s].w, 0.014); mark('the back of the hand', at(0, 0, -0.012), 0.014); } });
    // feet: shoes for humans, paws for everyone else
    part = 'feet'; both(s => { const x = s * (hx + 0.006), flat = [[0, 0.0005, 0, 0, -1, 0]]; if (human) { const sh = mul(L.low, 0.55); grp = 5; E([x, 0.026, 0.004], [0.031, 0.034, 0.043], sh, 0.02, { mt: 'cloth', cut: flat }); E([x, 0.02, 0.048], [0.033, 0.024, 0.046], sh, 0.02, { mt: 'cloth', cut: flat }); T3([x, 0.04, -0.004], [x, 0.066, -0.006], 0.032, 0.03, sh, 0.015, { mt: 'cloth' }); E([x, 0.004, 0.028], [0.036, 0.0065, 0.07], [232, 230, 224], 0.002, { mt: 'sole', cut: flat }); for (let i = 0; i < 4; i++) T3([x - 0.013, 0.047 - i * 0.004, 0.022 + i * 0.01], [x + 0.013, 0.047 - i * 0.004, 0.026 + i * 0.01], 0.0022, 0.0022, [236, 236, 232], 0.002, { mt: 'cloth', w: 0.004 }); }
      else { const pc = L.paw || F; grp = 0; E([x, 0.03, 0.008], [0.031, 0.034, 0.044], pc, 0.02, { cut: flat }); E([x, 0.022, 0.044], [0.035, 0.025, 0.04], pc, 0.02, { cut: flat }); for (let i = 0; i < 4; i++) { const tx = x + (i - 1.5) * 0.0172, tz = 0.082 - Math.abs(i - 1.5) * 0.006; grp = 0; E([tx, 0.0145, tz], [0.0102, 0.0145, 0.017], pc, 0.005, { cut: flat }); grp = 4; T3([tx, 0.014, tz + 0.013], [tx, 0.005, tz + 0.027], 0.0042, 0.0004, [52, 46, 42], 0.001, { mt: 'claw' }); if (s > 0) mark(['the big toe', 'the second toe', 'the third toe', 'the little toe'][i], [tx, 0.028, tz], 0.012); } grp = 0; } if (s > 0) { mark('the instep', [x, 0.056, 0.03], 0.018); mark('the heel', [x, 0.03, -0.035], 0.016); } });
    // the head
    part = 'head'; grp = 0; const H = (x, y, z) => [HC[0] + x, HC[1] + y, HC[2] + z], eyes = [], er = human ? 0.0166 : 0.0222, ex = human ? 0.0325 : 0.0385, ey = human ? 0.012 : 0.019, ez = human ? 0.0665 : 0.059, ew = human ? 0.02 : 0.3;
    const seam = (pts, r0, r1, col, o) => { const G0 = P.filter(q => q.g === (o.g === undefined ? 0 : o.g)), n = 5, L2 = []; for (let i = 0; i + 1 < pts.length; i++) for (let j = 0; j < n; j++) L2.push(v3.add(pts[i], v3.sub(pts[i + 1], pts[i]), j / n)); L2.push(pts[pts.length - 1]); const Q = L2.map(q => lands(G0, q, 0, 1e-5)); for (let i = 0; i + 1 < Q.length; i++) { const u = i / (Q.length - 1); T3(Q[i], Q[i + 1], r0 + (r1 - r0) * u, r0 + (r1 - r0) * u, col, 0.0022, { op: -1, w: 0.03, mt: o.mt || 'lip' }); } };   // a fine line pressed into the skin
    const socket = (lid, open) => both(s => { const c0 = H(s * ex, ey, ez), yaw = s * ew, f = [Math.sin(yaw), 0, Math.cos(yaw)], m = turnM(yaw, 0, s * (human ? 0.1 : 0.2)); eyes.push({ s, c: c0, r: er, f }); const g = grp; grp = 0; E(c0, [er * 1.24, er * 1.16, er * 1.24], lid, 0.006, { op: -1 }); E(c0, [er * 1.135, er * 1.135, er * 1.135], lid, 0.004); E(v3.add(v3.add(c0, f, er * 1.02), [0, 1, 0], -er * 0.1), [er * open[0], er * open[1], er * 1.02], mul(lid, 0.55), 0.0022, { op: -1, m }); T3(v3.add(v3.add(c0, f, er * 0.92), m[0], -er * 0.86).map((v, i) => v + (i === 1 ? er * 0.52 : 0)), v3.add(v3.add(c0, f, er * 0.92), m[0], er * 0.86).map((v, i) => v + (i === 1 ? er * 0.52 : 0)), er * 0.1, er * 0.1, mul(lid, 0.82), 0.006, { w: 0.01 }); grp = 6; E(c0, [er, er, er], [244, 243, 238], 0.001, { mt: 'eye', eye: s }); grp = g; if (s > 0) { mark('the left eye', v3.add(c0, f, er), 0.014); } else mark('the right eye', v3.add(c0, f, er), 0.014); });
    if (human) {
      E(H(0, 0.018, -0.008), [0.077, 0.084, 0.086], F, 0.02); E(H(0, -0.034, 0.026), [0.054, 0.055, 0.052], F, 0.03); E(H(0, -0.071, 0.052), [0.019, 0.014, 0.018], F, 0.02); both(s => { E(H(s * 0.036, -0.018, 0.055), [0.024, 0.022, 0.022], mix(F, [226, 120, 110], 0.16), 0.02); T3(H(s * 0.014, 0.034, 0.078), H(s * 0.05, 0.034, 0.062), 0.0085, 0.007, F, 0.014); }); socket(mul(F, 0.95), [0.95, 0.47]);
      T3(H(0, 0.016, 0.079), H(0, -0.013, 0.094), 0.0066, 0.0095, F, 0.012); both(s => { E(H(s * 0.0092, -0.0165, 0.0885), [0.0066, 0.0058, 0.0075], F, 0.006); E(H(s * 0.0056, -0.0225, 0.094), [0.0029, 0.0034, 0.0046], mul(F, 0.42), 0.002, { op: -1, w: 0.012 }); });
      const lip = mix(F, L.f > 0 ? [196, 62, 74] : [176, 92, 84], L.f > 0 ? 0.62 : 0.4); { const G0 = P.slice(), on = (x, y, d) => { const p = lands(G0, H(x, y, 0.09), 0, 1e-5), n = sdN(G0, p[0], p[1], p[2], 5e-4); return v3.add(p, n, d); }; both(s => { T3(on(s * 0.0035, -0.0375, -0.0012), on(s * 0.011, -0.0388, -0.0014), 0.0037, 0.0033, lip, 0.003, { mt: 'lip' }); T3(on(s * 0.011, -0.0388, -0.0014), on(s * 0.0195, -0.0422, -0.0012), 0.0033, 0.0014, lip, 0.003, { mt: 'lip' }); T3(on(0, -0.0482, -0.0014), on(s * 0.0095, -0.0474, -0.0014), 0.0045, 0.0039, lip, 0.003, { mt: 'lip' }); T3(on(s * 0.0095, -0.0474, -0.0014), on(s * 0.0185, -0.0436, -0.0012), 0.0039, 0.0014, lip, 0.003, { mt: 'lip' }); }); seam([H(-0.021, -0.0418, 0.08), H(-0.009, -0.0428, 0.09), H(0, -0.0434, 0.092), H(0.009, -0.0428, 0.09), H(0.021, -0.0418, 0.08)], 0.001, 0.001, mul(lip, 0.42), {}); }
      mark('the lips', H(0, -0.043, 0.088), 0.012); mark('the tip of the nose', H(0, -0.012, 0.104), 0.01); mark('the chin', H(0, -0.072, 0.07), 0.012);
      grp = 7; const hc = L.hairCol; E(H(0, 0.028, -0.014), [0.086, 0.084, 0.092], hc, 0.01, { mt: 'hair' }); E(H(0, -0.032, 0.1), [0.0635, 0.078, 0.082], hc, 0.01, { op: -1, mt: 'hair' }); for (let i = 0; i < 6; i++) { const u = i / 5, a = -0.052 + u * 0.1, r = H(0.028, 0.098, 0.034), t = H(a - 0.006, 0.05 - 0.02 * Math.pow(Math.abs(u - 0.62) * 1.5, 2), 0.086 - Math.pow(Math.abs(a), 2) * 9), mid = H(a * 0.75 + 0.012, 0.084, 0.069 - Math.pow(Math.abs(a), 2) * 6); T3(r, mid, 0.016, 0.0155, hc, 0.009, { mt: 'hair' }); T3(mid, t, 0.0155, 0.0045, hc, 0.009, { mt: 'hair' }); } if (L.longHair) { for (const [x, z, y] of [[-0.075, 0.012, -0.13], [0.075, 0.012, -0.13], [-0.055, -0.05, -0.16], [0.055, -0.05, -0.16], [0, -0.07, -0.17]]) { T3(H(x, 0.02, z), H(x * 1.16, y * 0.55, z - 0.012), 0.027, 0.024, hc, 0.02, { mt: 'hair' }); T3(H(x * 1.16, y * 0.55, z - 0.012), H(x * 1.1, y, z - 0.002), 0.024, 0.007, hc, 0.015, { mt: 'hair' }); } }
      both(s => T3(H(s * 0.017, 0.0385, 0.0855), H(s * 0.049, 0.041, 0.0665), 0.0036, 0.0016, mul(hc, 0.85), 0.002, { mt: 'hair', w: 0.006 })); grp = 0; if (!L.longHair) { part = 'ears'; both(s => { const m = turnM(s * 1.25, 0, 0); E(H(s * 0.079, 0.0, -0.004), [0.013, 0.023, 0.0065], F, 0.006, { m }); E(H(s * 0.0845, 0.002, -0.001), [0.0075, 0.015, 0.0045], mul(F, 0.8), 0.003, { m, op: -1, w: 0.012 }); }); part = 'head'; }
    } else {
      const mz = L.mz, z1 = 0.066 + mz, pale = L.scaly ? F : L.pale; E(H(0, 0.018, 0), [0.083, 0.08, 0.083], F, 0.02); E(H(0, 0.052, -0.012), [0.07, 0.046, 0.068], F, 0.02); both(s => { E(H(s * 0.05, -0.022, 0.034), [0.036, 0.034, 0.036], mix(F, pale, 0.75), 0.024); T3(H(s * 0.013, 0.046, 0.072), H(s * 0.054, 0.053, 0.05), 0.0105, 0.0085, mix(F, L.dark, 0.2), 0.018); });
      if (/^(Fox|Wolf|Coyote|Lynx|Bobcat|Red panda|Raccoon|Badger|Dog)$/.test(L.sp)) both(s => { for (const [y, z, l] of [[-0.012, 0.012, 0.052], [-0.036, 0.018, 0.048], [-0.056, 0.02, 0.036]]) T3(H(s * 0.056, y, z), H(s * (0.056 + l), y - 0.03, z - 0.022), 0.022, 0.002, mix(F, pale, 0.6), 0.014); });
      if (!L.beak) {   // muzzle, lower jaw, the line of the mouth, nose
        const y1 = -0.03, up = z1 > 0.15 ? 0.041 : 0.036; T3(H(0, -0.017, 0.045), H(0, y1 + 0.004, z1 - 0.004), 0.043, up * 0.74, pale, 0.022, { n: [0, 1, 0], fl: 0.9 }); T3(H(0, 0.012, 0.07), H(0, y1 + 0.021, z1 - 0.012), 0.017, 0.0135, mix(F, pale, 0.25), 0.016); both(s => E(H(s * 0.0165, y1 - 0.003, z1 - 0.004), [0.0185, 0.0175, 0.02], pale, 0.01)); T3(H(0, -0.054, 0.03), H(0, y1 - 0.0285, z1 - 0.016), 0.03, 0.0155, pale, 0.007);
        both(s => seam([H(0, y1 - 0.013, z1 + 0.024), H(s * 0.019, y1 - 0.0195, z1 + 0.008), H(s * 0.045, y1 - 0.0165, z1 * 0.62 + 0.016), H(s * 0.062, y1 - 0.004, 0.05)], 0.0026, 0.0014, [56, 32, 36], {})); seam([H(0, y1 + 0.006, z1 + 0.03), H(0, y1 - 0.0135, z1 + 0.026)], 0.0015, 0.0015, [56, 32, 36], {});
        socket(L.mask ? [44, 42, 48] : L.scaly ? mul(F, 0.86) : mix(F, L.dark, 0.45), [0.93, 0.6]); grp = 8; const nc = L.sp === 'Pig' ? [226, 130, 140] : /^(Rabbit|Mouse|Rat|Cat|Sheep)$/.test(L.sp) ? [206, 122, 128] : [44, 38, 42]; if (!L.scaly) { E(H(0, y1 + 0.0185, z1 + 0.0125), [0.0165, 0.0112, 0.0105], nc, 0.004, { mt: 'nose' }); E(H(0, y1 + 0.01, z1 + 0.0165), [0.0075, 0.009, 0.0065], nc, 0.005, { mt: 'nose' }); both(s => E(H(s * 0.0082, y1 + 0.015, z1 + 0.0222), [0.0036, 0.0044, 0.0062], mul(nc, 0.35), 0.0022, { op: -1, w: 0.02, mt: 'nose' })); mark('the tip of the nose', H(0, y1 + 0.022, z1 + 0.022), 0.014); } else { grp = 0; both(s => E(H(s * 0.0125, y1 + 0.0215, z1 + 0.012), [0.0034, 0.0042, 0.006], mul(F, 0.3), 0.002, { op: -1, w: 0.02 })); mark('the snout', H(0, y1 + 0.03, z1), 0.016); }
        grp = 0; mark('the bridge of the nose', H(0, 0.012, 0.09), 0.014); mark('the corner of the mouth', H(0.05, y1 - 0.006, 0.055), 0.012); mark('the chin', H(0, y1 - 0.042, z1 - 0.02), 0.012);
      } else { socket(mix(F, L.dark, 0.4), [0.96, 0.7]); grp = 8; const bc = L.sp === 'Raven' ? [58, 56, 64] : [236, 168, 52]; T3(H(0, -0.006, 0.062), H(0, -0.012, 0.115), 0.028, 0.0145, bc, 0.01, { mt: 'beak' }); T3(H(0, -0.012, 0.115), H(0, -0.036, 0.142), 0.0145, 0.002, bc, 0.012, { mt: 'beak' }); T3(H(0, -0.034, 0.058), H(0, -0.036, 0.112), 0.02, 0.0065, mul(bc, 0.86), 0.004, { mt: 'beak' }); both(s => seam([H(0, -0.03, 0.14), H(s * 0.02, -0.027, 0.1), H(s * 0.036, -0.022, 0.06)], 0.0015, 0.0015, mul(bc, 0.35), { g: 8, mt: 'beak' })); both(s => E(H(s * 0.011, 0.007, 0.096), [0.0026, 0.0024, 0.005], mul(bc, 0.3), 0.001, { op: -1, w: 0.02, mt: 'beak' })); grp = 0; mark('the beak', H(0, 0.012, 0.09), 0.018); }
      part = 'ears'; const inn = mix(L.pale, [226, 150, 150], 0.55); both(s => {
        if (L.ear === 'pointy') { const a = H(s * 0.047, 0.07, -0.004), b = H(s * 0.078, 0.183, -0.014), n = v3.unit([s * 0.42, -0.05, 1]); T3(a, b, 0.0335, 0.0045, L.tipDark ? L.dark : F, 0.012, { n, fl: 0.46 }); T3(v3.add(a, n, 0.0135).map((v, i) => v + (i === 1 ? 0.012 : 0)), v3.add(b, n, 0.0045).map((v, i) => v - (i === 1 ? 0.022 : 0)), 0.0225, 0.002, inn, 0.005, { op: -1, n, fl: 0.5, w: 0.05 }); if (s > 0) mark('the ear tip', b, 0.016); }
        else if (L.ear === 'round') { const r = /Mouse|Rat/.test(L.sp) ? 0.056 : 0.034, o = H(s * (0.062 + r * 0.25), 0.066 + r * 0.6, -0.012), m = turnM(s * 0.35, 0, 0); E(o, [r, r, 0.0125], L.sp === 'Panda' ? [30, 30, 34] : F, 0.012, { m }); E(v3.add(o, m[2], 0.0115), [r * 0.7, r * 0.7, 0.0095], L.sp === 'Panda' ? [46, 44, 48] : inn, 0.005, { m, op: -1, w: 0.05 }); }
        else if (L.ear === 'long') { const a = H(s * 0.033, 0.07, -0.012), b = H(s * 0.052, 0.19, -0.022), e = H(s * 0.068, 0.29, -0.046), n = [s * 0.25, 0, 1]; T3(a, b, 0.022, 0.0265, F, 0.012, { n, fl: 0.5 }); T3(b, e, 0.0265, 0.007, F, 0.01, { n, fl: 0.5 }); T3(v3.add(a, [0, 0.02, 0.0115], 1), v3.add(e, [0, -0.03, 0.007], 1), 0.013, 0.008, inn, 0.005, { op: -1, n, fl: 0.6, w: 0.05 }); if (s > 0) mark('the ear tip', e, 0.016); }
        else if (L.ear === 'side') { const n = [0, 0.35, 1]; T3(H(s * 0.066, 0.052, -0.008), H(s * 0.15, 0.078, -0.016), 0.0245, 0.005, F, 0.012, { n, fl: 0.5 }); T3(H(s * 0.082, 0.054, 0.004), H(s * 0.136, 0.072, -0.004), 0.0145, 0.003, inn, 0.004, { op: -1, n, fl: 0.6, w: 0.05 }); }
        else if (L.ear === 'huge') { E(H(s * 0.135, 0.0, -0.03), [0.078, 0.105, 0.012], F, 0.02, { m: turnM(s * 0.3, 0, 0) }); } });
      part = 'head'; if (L.sp === 'Elephant') { T3(H(0, -0.012, 0.1), H(0, -0.12, 0.14), 0.034, 0.024, F, 0.02); T3(H(0, -0.12, 0.14), H(0, -0.2, 0.19), 0.024, 0.016, F, 0.012); }
      grp = 4; both(s => { if (L.antler) { const cc = [206, 184, 142], o = { mt: 'claw' }, p0 = H(s * 0.034, 0.078, -0.01), p1 = H(s * 0.085, 0.19, -0.03), p2 = H(s * 0.075, 0.3, 0); T3(p0, p1, 0.0115, 0.0092, cc, 0.006, o); T3(p1, p2, 0.009, 0.003, cc, 0.006, o); T3(p1, H(s * 0.15, 0.26, -0.02), 0.008, 0.003, cc, 0.006, o); T3(H(s * 0.058, 0.135, -0.02), H(s * 0.064, 0.19, 0.05), 0.007, 0.003, cc, 0.006, o); } if (L.horns) { const cc = [226, 212, 180], o = { mt: 'claw' }; T3(H(s * 0.045, 0.07, 0), H(s * 0.085, 0.135, -0.03), 0.0165, 0.0115, cc, 0.006, o); T3(H(s * 0.085, 0.135, -0.03), H(s * 0.082, 0.195, -0.08), 0.0115, 0.002, cc, 0.006, o); } }); if (L.sp === 'Unicorn') T3(H(0, 0.082, 0.05), H(0, 0.23, 0.1), 0.0135, 0.0015, [248, 226, 160], 0.002, { mt: 'claw' });
      grp = 7; if (L.mane) { const mc = L.sp === 'Lion' ? hsl(24, 58, 28) : L.dark, o = { mt: 'hair' }; if (L.sp === 'Lion') { for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283, x = Math.cos(a), y = Math.sin(a); T3(H(x * 0.07, y * 0.068 + 0.006, -0.012), H(x * 0.128, y * 0.128 - 0.006, -0.03), 0.034, 0.01, mc, 0.016, o); } } else for (let i = 0; i < 7; i++) E(H((i % 2 - 0.5) * 0.012, 0.09 - i * 0.032, -0.02 - Math.sin(i * 0.5) * 0.06), [0.02, 0.034, 0.032], mc, 0.014, o); } grp = 0;
    }
    mark('the brow', H(0, 0.062, 0.078), 0.014); mark('the crown of the head', H(0, 0.1, -0.01), 0.022); mark('the left cheek', H(0.055, -0.022, 0.055), 0.016); mark('the right cheek', H(-0.055, -0.022, 0.055), 0.016);
    // tail, wings, fin
    const tail = []; if (L.tail && !human) { part = 'tail'; let p = [0, 0.475, -0.066 * wd], a = { bushy: 0.95, thin: 1.0, thick: 1.0, hair: 0.6, stub: 1.5, feather: 1.1 }[L.tail]; const n = { bushy: 5, thin: 7, thick: 6, hair: 4, stub: 1, feather: 2 }[L.tail], len = { bushy: 0.082, thin: 0.065, thick: 0.09, hair: 0.09, stub: 0.045, feather: 0.12 }[L.tail], R = u => L.tail === 'bushy' ? 0.03 + 0.034 * Math.sin(Math.min(1, u * 1.15) * 2.75) : L.tail === 'thick' ? 0.056 * (1 - u) + 0.006 : L.tail === 'thin' ? 0.017 - u * 0.003 : L.tail === 'hair' ? 0.026 - u * 0.016 : 0.036 - u * 0.016; tail.push(p); for (let i = 0; i < n; i++) { const u = (i + 1) / n, q = [0, p[1] - Math.cos(a) * len, p[2] - Math.sin(a) * len], cc = L.tail === 'bushy' && i === n - 1 ? (/^(Fox|Skunk)$/.test(L.sp) ? [246, 244, 238] : L.dark) : /Raccoon|Red panda/.test(L.sp) && i & 1 ? L.dark : L.tail === 'hair' ? L.dark : F; if (q[1] < 0.05) q[1] = 0.05; T3(p, q, R(i / n), L.tail === 'bushy' && i === n - 1 ? 0.008 : R(u), cc, 0.018); tail.push(q); p = q; a += { bushy: 0.36, thin: 0.32, thick: 0.1, hair: -0.12, stub: 0, feather: 0.1 }[L.tail]; } mark('the root of the tail', v3.add(tail[0], [0, 0.03, -0.02], 1), 0.02); mark('the tip of the tail', p, 0.02); }
    if (L.wings) { part = 'torso'; const cc = L.sp === 'Bat' || L.sp === 'Dragon' ? L.dark : F; both(s => { const a = [s * 0.045, 0.69, -0.06], b = [s * 0.21, 0.83, -0.16], e = [s * 0.26, 0.62, -0.21], n = [s * 0.35, 0, 1]; T3(a, b, 0.02, 0.013, cc, 0.012); T3(b, e, 0.013, 0.004, cc, 0.008); for (let i = 0; i < 6; i++) { const u = i / 5, p = [0, 1, 2].map(k => b[k] + (e[k] - b[k]) * u); T3(p, [p[0] * 0.5, 0.52 - u * 0.05, -0.12 - u * 0.05], 0.04, 0.03, mix(cc, L.pale, 0.12 + u * 0.16), 0.012, { n, fl: 0.18 }); } }); } if (L.fin) { part = 'torso'; T3([0, 0.66, -0.05], [0, 0.72, -0.19], 0.05, 0.005, F, 0.015, { n: [1, 0, 0], fl: 0.3 }); }
    // clothes: a top and something below, always
    const CL = { mt: 'cloth' }, low = L.sleeve === 0; torso(1, L.top, 'cloth', 0.0055); part = 'torso'; E([0, 0.482, 0], [hip + 0.009, 0.066, 0.078 * wd + 0.009], L.top, 0.03, CL); both(s => T3([s * 0.03, 0.77, -0.012], [s * ch * 0.72, 0.728, -0.008], 0.029, 0.033, L.top, 0.03, CL)); T3([0, 0.715, -0.004], [0, 0.76, 0], 0.052, 0.048, L.top, 0.03, CL); for (const q of P.filter(q => q.g === 1)) q.cut = [[0, 0.511, 0, 0, -1, 0]]; if (L.sleeve) arms(1, L.top, 'cloth', 0.006, L.sleeve > 1 ? 1.9 : 0.62); part = 'torso'; grp = 1; if (L.hood) { E([0, 0.755, -0.056], [0.066, 0.036, 0.036], L.top, 0.02, CL); T3([-0.055, 0.752, 0.0], [0.055, 0.752, 0.0], 0.03, 0.03, L.top, 0.015, CL); } E([0, 0.788, 0.012], [0.05 + (low ? 0.024 : 0), 0.05 + (low ? 0.02 : 0), 0.062 + (low ? 0.012 : 0)], mul(L.top, 0.75), 0.006, { op: -1, mt: 'cloth' }); part = 'neck'; if (!L.hood) for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283, b = (i + 1) / 14 * 6.283, r = low ? 1.35 : 1, f = t => [Math.cos(t) * 0.0475 * r, 0.7495 - (low ? 0.012 : 0) + Math.sin(-t) * 0.006, 0.004 + Math.sin(t) * 0.045 * r]; if (i < 14) T3(f(a), f(b), 0.0036, 0.0036, mul(L.top, 0.78), 0.002, { mt: 'cloth', w: 0.012 }); }
    hips(2, L.low, 'cloth', 0.0075); if (L.legs === 'skirt') { part = 'legs'; T3([0, 0.515, 0], [0, 0.3, 0.004], hip * 1.02 + 0.006, 0.146 * wd, L.low, 0.02, { mt: 'cloth', n: [0, 0, 1], fl: 0.94, cut: [[0, 0.325, 0, 0, -1, 0]] }); legs(2, L.low, 'cloth', 0.008, 0.34); } else legs(2, L.low, 'cloth', 0.008, L.legs === 'short' ? 0.285 : 0.078); for (const q of P.filter(q => q.g === 2 && !q.cut)) q.cut = [[0, 0.517, 0, 0, 1, 0]]; part = 'legs'; grp = 5; for (let i = 0; i < 20; i++) { const a = i / 20 * 6.283, b = (i + 1) / 20 * 6.283, f = t => [Math.cos(t) * (hip + 0.0065), 0.508, Math.sin(t) * (0.0765 * wd + 0.0065)]; T3(f(a), f(b), 0.0062, 0.0062, mul(L.low, 0.55), 0.002, { mt: 'cloth' }); } E([0, 0.508, 0.0835 * wd], [0.0115, 0.0085, 0.0035], [206, 176, 96], 0.001, { mt: 'metal', w: 0.012 }); grp = 2; if (L.legs !== 'skirt') both(s => seam([[s * hip * 0.55, 0.492, 0.085 * wd], [s * hip * 0.85, 0.478, 0.07 * wd], [s * hip * 1.05, 0.455, 0.03 * wd]], 0.0014, 0.0014, mul(L.low, 0.5), { g: 2, mt: 'cloth' }));
    mark('the belt', [0, 0.508, 0.09 * wd], 0.018); mark('the chest', [0, 0.68, 0.09], 0.03); mark('the folds of the shirt', [0, 0.57, 0.08], 0.03); mark('between the shoulder blades', [0, 0.68, -0.08], 0.026); mark('the small of the back', [0, 0.56, -0.07], 0.026); mark('the nape of the neck', [0, 0.785, -0.045], 0.018); both(s => { const w = s > 0 ? 'left' : 'right'; mark('the ' + w + ' shoulder', [s * ch, 0.755, 0], 0.022); mark('the ' + w + ' knee', [s * hx, 0.25, 0.055], 0.022); mark('the ' + w + ' elbow', v3.add(arm[s].e, [0, 0, -0.03], 1), 0.018); mark('the ' + w + ' hip', [s * (hip + 0.01), 0.47, 0], 0.022); });
    P.forEach((q, i) => { q.i = i; }); P.sort((a, b) => a.g - b.g || a.i - b.i);
    const B = SCULPTS[key] = { P, L, eyes, tail, arm, hand, hx, hip, marks, name, key }; const ks = Object.keys(SCULPTS); if (ks.length > 6) delete SCULPTS[ks[0]];
    B.charts = chartsOf(B); for (const k of marks) { k.p = lands(P, k.p, 0, 1e-6); k.region = regionAt(B, k.p); } return B;
  }
  // The colour, the stuff and the part at a point of the skin.
  function skinAt(L, p, soft) {
    sdf(L, p[0], p[1], p[2]); const g = hitG; let m = 1e9, best = null, cut = null, cd = 1e9; const near = []; for (const q of L) { if (q.g !== g) continue; const d = primD(q, p[0], p[1], p[2]); if (q.op < 0) { if (Math.abs(d) < cd) { cd = Math.abs(d); cut = q; } continue; } near.push([d, q]); if (d < m) { m = d; best = q; } } if (!best) return [[180, 140, 110], 'skin', null];
    if (best.mt === 'eye') return [[244, 243, 238], 'eye', best]; let r = 0, a = 0, b = 0, w = 0; if (soft) { let o = null, od = 1e9; for (const q of L) { if (q.g === g || q.op < 0) continue; const d = primD(q, p[0], p[1], p[2]); if (d < od) { od = d; o = q; } } const u = 0.5 * (1 - (od - Math.min(0.0005, Math.max(-0.0005, m))) / soft); if (o && o.mt !== 'eye' && u > 0) { let sub = 1e9; for (const q of L) if (q.g === o.g && q.op < 0) sub = Math.min(sub, primD(q, p[0], p[1], p[2])); const k = Math.min(0.5, u); if (sub > 0.001) { const S0 = skinAt(L, p); return [mix(S0[0], o.col, k), S0[1], S0[2]]; } } } const t = g ? 0.0015 : 0.006; for (const [d, q] of near) { const k = Math.exp(-(d - m) / (q.mt === 'lip' ? 0.0012 : t)); if (k < 0.01) continue; r += q.col[0] * k; a += q.col[1] * k; b += q.col[2] * k; w += k; } const C0 = [r / w, a / w, b / w]; return [cut && cd < 0.0024 ? mix(cut.col, C0, smooth(0.0004, 0.0024, cd)) : C0, best.mt, best];
  }
  const G_MAT = { fur: 'fur', skin: 'skin', scale: 'scale', cloth: 'cloth', hair: 'hair' }, SURF_OF = { fur: 1, pad: 2, skin: 3, claw: 3, cloth: 5, scale: 7, hair: 1 };
  // Which region a point belongs to.
  function regionAt(B, p) {
    const L = B.P; let best = null, m = 1e9; for (const q of L) { if (q.op < 0) continue; const d = primD(q, p[0], p[1], p[2]); if (d < m - 1e-6) { m = d; best = q; } } const t = best.part; if (t === 'head') { const d = v3.unit(v3.sub(p, HC)); return d[2] > 0.3 ? 'face' : 'head'; } if (t === 'neck') return p[1] > 0.8 ? 'head' : 'shoulders'; if (t === 'torso') return p[1] > 0.722 ? 'shoulders' : p[2] >= 0 ? 'belly' : 'back'; if (t === 'legs' && p[1] > 0.5) return p[2] >= 0 ? 'belly' : 'back'; return t;
  }
  // Each region has a flat map underneath (for what the game keeps track of): to turns a point into map fractions, from finds the point back.
  function chartsOf(B) {
    const C = {}, cast = (L, o, d, far) => { let t = 0; for (let i = 0; i < 90 && t < far; i++) { const e = sdf(L, o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t); if (e < 1e-5) { for (let j = 0; j < 16; j++) { const e2 = sdf(L, o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t); t += e2; if (Math.abs(e2) < 1e-13) break; } return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]; } t += Math.max(e * 0.8, 2e-5); } return null; }, of = (...k) => B.P.filter(q => k.indexOf(q.part) >= 0), clamp = v => Math.max(0.004, Math.min(0.996, v));
    // around a chain of bones: across is the angle, down is the length
    const chain = (list, bones, front, rad, rim) => { const N = bones.length, segs = bones.map(pt => { const l = [0]; for (let i = 1; i < pt.length; i++) l.push(l[i - 1] + v3.len(v3.sub(pt[i], pt[i - 1]))); return { pt, l, T: l[l.length - 1] }; }), T = segs[0].T, m = rim || 0.12, base = (S, i) => { const d = v3.unit(v3.sub(S.pt[i + 1], S.pt[i])), e1 = v3.unit(v3.add(front, d, -v3.dot(front, d))); return [d, e1, v3.x(d, e1)]; };
      return { w: N * 6.283 * rad, h: T * (1 + 2 * m), to: p => { let best = null; segs.forEach((S, n) => { for (let i = 0; i + 1 < S.pt.length; i++) { const D = v3.sub(S.pt[i + 1], S.pt[i]), l2 = v3.dot(D, D), q = v3.sub(p, S.pt[i]), t0 = v3.dot(q, D) / l2, t = Math.max(i ? 0 : -9, Math.min(i + 2 < S.pt.length ? 1 : 9, t0)), r = v3.len(v3.add(q, D, -t)); if (!best || r < best.r) best = { r, n, i, t, S }; } }); const [d, e1, e2] = base(best.S, best.i), q = v3.sub(p, best.S.pt[best.i]), a = Math.atan2(v3.dot(q, e2), v3.dot(q, e1)), s = (best.S.l[best.i] + best.t * (best.S.l[best.i + 1] - best.S.l[best.i])) / T; return [clamp((best.n + 0.5 + a / 6.2832) / N), clamp((s + m) / (1 + 2 * m))]; },
        from: (u, v) => { const n = Math.min(N - 1, Math.floor(u * N)), a = (u * N - n - 0.5) * 6.2832, S = segs[n], s = (v * (1 + 2 * m) - m) * T; let i = 0; while (i + 2 < S.pt.length && s > S.l[i + 1]) i++; const [d, e1, e2] = base(S, i), o = v3.add(S.pt[i], d, s - S.l[i]), k = [0, 1, 2].map(j => e1[j] * Math.cos(a) + e2[j] * Math.sin(a)); return cast(list, v3.add(o, k, 0.17), [-k[0], -k[1], -k[2]], 0.17); } }; };
    // seen from a direction, flat
    const flat = (list, sides, w, h) => { const N = sides.length; return { w: w * N, h, to: p => { let n = 0, bd = 1e9; sides.forEach((s, i) => { const q = v3.sub(p, s.o), d = v3.len(q) - v3.dot(q, s.n) * 0.6; if (d < bd) { bd = d; n = i; } }); const s = sides[n], q = v3.sub(p, s.o); return [(n + clamp(v3.dot(q, s.r) / w + 0.5)) / N, clamp(v3.dot(q, s.d) / h + 0.5)]; }, from: (u, v) => { const n = Math.min(N - 1, Math.floor(u * N)), s = sides[n], a = (u * N - n - 0.5) * w, b = (v - 0.5) * h; return cast(list, [0, 1, 2].map(i => s.o[i] + s.r[i] * a + s.d[i] * b + s.n[i] * 0.16), [-s.n[0], -s.n[1], -s.n[2]], 0.32); } }; };
    // seen from a direction, wrapped like a globe
    const globe = (list, axis, up, ang, rad) => { const c = v3.unit(axis), r = v3.unit(v3.x(up, c)), u2 = v3.x(c, r); return { w: 2 * ang * rad, h: 2 * ang * rad, to: p => { const d = v3.unit(v3.sub(p, HC)), a = v3.dot(d, r), b = v3.dot(d, u2), s = Math.hypot(a, b), t = Math.atan2(s, v3.dot(d, c)); return s < 1e-12 ? [0.5, 0.5] : [clamp(0.5 + t * a / s / (2 * ang)), clamp(0.5 - t * b / s / (2 * ang))]; }, from: (u, v) => { const a = (u - 0.5) * 2 * ang, b = -(v - 0.5) * 2 * ang, t = Math.hypot(a, b); if (t > 3.1) return null; const s = t < 1e-9 ? 0 : Math.sin(t) / t, d = [0, 1, 2].map(i => c[i] * Math.cos(t) + r[i] * a * s + u2[i] * b * s); return cast(list, v3.add(HC, d, 0.36), [-d[0], -d[1], -d[2]], 0.36); } }; };
    const tor = of('torso', 'legs'), A = B.arm, H = B.hand, x = B.hx + 0.006, neg = a => [-a[0], -a[1], -a[2]];
    C.feet = flat(of('feet'), [-1, 1].map(s => ({ o: [s * x, 0.02, 0.026], r: [1, 0, 0], d: [0, 0, -1], n: [0, 1, 0] })), 0.1, 0.2); C.feet.from2 = C.feet.from;
    C.legs = chain(of('legs'), [-1, 1].map(s => [[s * B.hx, 0.5, 0], [s * B.hx, 0.05, 0]]), [0, 0, 1], 0.055, 0.03);
    const torso = (front, rad) => { const q = chain(tor, [[[0, 0.735, 0], [0, 0.45, 0]]], front, rad, 0.05); return q; }; C.belly = torso([0, 0, 1], 0.09); C.back = torso([0, 0, -1], 0.09);
    C.shoulders = flat(of('torso', 'neck', 'arms'), [{ o: [0, 0.74, 0], r: [1, 0, 0], d: [0, 0, 1], n: [0, 1, 0] }], 0.36, 0.22);
    C.arms = chain(of('arms'), [-1, 1].map(s => [A[s].a, A[s].e, A[s].w]), [0, 0, 1], 0.034, 0.1);
    C.hands = flat(of('hands'), [-1, 1].flatMap(s => [{ o: v3.add(H[s].o, H[s].d, 0.012), r: H[s].b, d: neg(H[s].d), n: H[s].n }, { o: v3.add(H[s].o, H[s].d, 0.012), r: H[s].b, d: neg(H[s].d), n: neg(H[s].n) }]), 0.1, 0.13);
    C.head = globe(of('head', 'neck'), [0, 0.7, -0.72], [0, 0.72, 0.7], 2.5, 0.085); C.face = globe(of('head'), [0, -0.05, 1], [0, 1, 0], 1.6, 0.095);
    { const e = of('ears'), c = e.filter(q => q.op > 0), mid = s => { let n = 0, o = [0, 0, 0]; for (const q of c) for (const p of q.r ? [q.c] : [q.a, q.b]) if (p[0] * s > 0) { o = v3.add(o, p, 1); n++; } return n ? o.map(v => v / n) : null; }; if (mid(1)) C.ears = flat(e, [-1, 1].flatMap(s => [[0, 0, 1], [0, 0, -1]].map(n => ({ o: mid(s), r: [1, 0, 0], d: [0, -1, 0], n }))), 0.24, 0.3); }
    if (!C.ears) C.ears = C.head; if (B.tail.length) C.tail = chain(of('tail'), [B.tail], [0, 1, 0.4], 0.045, 0.1); else C.tail = C.back; return C;
  }
  // What the region maps are made of, in the shape the map code expects.
  function regionShape(host, c, region, coat) {
    const B = sculpt(host, c), R = B.charts[region] || B.charts.belly, W = 1000, H = Math.max(200, Math.min(2200, Math.round(W * R.h / R.w))), gw = 48, gh = Math.max(16, Math.min(70, Math.round(gw * H / W))), G = new Uint8Array(gw * gh); for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const p = R.from((x + 0.5) / gw, (y + 0.5) / gh); if (!p) continue; const s = skinAt(B.P, p); G[y * gw + x] = s[1] === 'fur' ? (coat || 1) : s[1] === 'scale' ? 7 : SURF_OF[s[1]] || 3; }
    const marks = B.marks.filter(k => k.region === region).map(k => { const q = R.to(k.p); return { x: q[0] * W, y: q[1] * H, r: Math.max(24, k.r / R.w * W * 1.3), name: k.n }; }), at = p => { const q = R.to(lands(B.P, p, 0, 1e-6)); return [q[0] * W, q[1] * H]; }, s0 = B.hx + 0.006;
    const start = { feet: [s0, 0.055, 0.06], legs: [B.hx, 0.26, 0.06], belly: [0.01, 0.6, 0.1], back: [0.01, 0.62, -0.1], shoulders: [B.arm[1].a[0] * 0.5, 0.745, -0.07], arms: v3.add(v3.add(B.arm[1].a, v3.sub(B.arm[1].e, B.arm[1].a), 0.75), [0, 0, 1], 0.05), hands: v3.add(v3.add(B.hand[1].o, B.hand[1].d, 0.024), B.hand[1].n, 0.02), head: [0, 0.96, -0.075], face: [0.03, 0.9, 0.12], ears: B.charts.ears ? B.charts.ears.from(0.62, 0.55) || [0.06, 0.95, 0.03] : [0.08, 0.86, 0], tail: B.tail.length ? v3.add(B.tail[Math.min(2, B.tail.length - 1)], [0, 0.06, 0], 1) : [0, 0.5, -0.1] }[region];
    return { solid3: 1, W, H, G, gw, gh, unit: R.w / W, marks, start: at(start), outAt: region === 'feet' ? at([s0, 0.03, 0.078]) : region === 'hands' ? at(v3.add(B.hand[1].o, B.hand[1].d, 0.075)) : null, pocketAt: region === 'legs' ? at([B.hip * 0.85, 0.476, 0.06]) : null };
  }

  // ---------- standing on it: where you are, what is up, and the meshes ----------
  function eyeCol(L, x, y, t) {   // the colour of an eyeball, t away from where it looks
    const ic = L.eye, slit = /^(Cat|Fox|Big Cat|Lynx|Bobcat|Dragon|Crocodile|Alligator|Lizard|Monitor Lizard)$/.test(L.sp), R = L.human ? 0.46 : 0.58, r = t / R, a = Math.atan2(y, x), pu = slit ? Math.hypot(x / 0.4, y) / R : r / 0.44; if (pu < 0.98 && r < 0.95) return [10, 9, 13]; if (r < 1) { const s = 0.72 + 0.5 * vn(a * 9 + 40, r * 2.2) + 0.25 * Math.sin(a * 46) * 0.4; return r > 0.88 ? mul(ic, 0.35) : mul(ic, s * (0.75 + 0.5 * r)); } const v = vn(a * 4 + 9, t * 6); return r < 1.06 ? mul(ic, 0.3) : [246 - v * 8, 243 - v * 14 - t * 10, 238 - v * 14 - t * 12];
  }
  function eyeMesh(L) {   // one eyeball, looking along z
    const M = new Mesh(), n = 40, m = 26, R = L.human ? 0.46 : 0.58, col = (x, y, t) => eyeCol(L, x, y, t);
    const P = (i, j) => { const u = j / m, t = Math.pow(u, 0.9) * 1.9, a = i / n * 6.2832; return [Math.sin(t) * Math.cos(a), Math.sin(t) * Math.sin(a), Math.cos(t), t]; }, V = (i, j) => { const p = P(i, j), bulge = p[3] < R ? 1 + 0.06 * (1 - (p[3] / R) ** 2) : 1, c = col(p[0], p[1], p[3]); M.v(p[0] * bulge, p[1] * bulge, p[2] * bulge, p[0], p[1], p[2], c, MAT.glass); };
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { V(i, j); V(i, j + 1); V(i + 1, j + 1); V(i, j); V(i + 1, j + 1); V(i + 1, j); } return M;
  }
  const MATS3 = { fur: 'fur', skin: 'skin', cloth: 'cloth', hair: 'hair', pad: 'skin', lip: 'skin', nose: 'glass', beak: 'plain', claw: 'glass', nail: 'glass', metal: 'metal', scale: 'scale', sole: 'plain', eye: 'glass' };
  function vcol(B, L, p, f) { const s = skinAt(L, p, 0.0024), k = 0.93 + 0.14 * vn(p[0] * f + p[2] * f * 0.7 + 90, p[1] * f + p[2] * f * 0.3); let c = s[0]; if (s[1] === 'eye') { const e = B.eyes.find(q => q.s === s[2].eye); if (e) { const z = e.look || e.f, d = v3.unit(v3.sub(p, e.c)), x = v3.unit(v3.x([0, 1, 0], z)), y = v3.x(z, x); return [eyeCol(B.L, v3.dot(d, x), v3.dot(d, y), Math.acos(Math.min(1, v3.dot(d, z)))), MAT.glass, s]; } } if (s[1] === 'fur' && B.L.sp === 'Tiger') { const q = Math.sin(p[1] * 95 + 5 * Math.sin(p[0] * 26) + 4 * vn(p[0] * 40, p[2] * 40)); if (q > 0.62) c = mix(c, [36, 26, 22], 0.85); } if (s[1] === 'fur' && /leopard|Cheetah/i.test(B.L.sp) && vn(p[0] * 130 + p[2] * 60, p[1] * 130 + p[2] * 50) > 0.74) c = mul(c, 0.4); return [mul(c, k), MAT[MATS3[s[1]] || 'plain'], s]; }
  function Giant3(m) {
    const c = S.cast[m.host] || {}; this.m = m; this.host = m.host; this.B = sculpt(m.host, c); this.solid = 1; this.body = 1; this.sig = this.B.key; this.K = 40 * sOf(c.band || 'Medium'); this.cities = []; this.indoor = false; this.open = true; this.level = -1e30; this.wallH = 0; this.ts = this.K * 0.06; this.w = this.h = 26; this.reach = 0;
    this.p = null; this.R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]; this.ox = S.px; this.oz = S.py; this.lx = this.ly = null; this.pat = []; this.hair = new Map(); this.sw = 0; this.chunks = [];
    // the meshes, piece by piece: finer on the head, the hands and the feet
    const P = this.B.P, H = this.B.hand, box = (o, r, cs, skip) => ({ a: v3.add(o, r, -1), b: v3.add(o, r, 1), cs, skip }), ears = this.B.L.ear === 'long' ? 0.2 : this.B.L.antler ? 0.21 : 0.13; const zones = [box([0, HC[1] - 0.012, HC[2] + 0.1], [0.072, 0.068, 0.085], 0.0019), box([0, HC[1] + (ears - 0.09) / 2 + 0.01, HC[2] + 0.03], [0.24, (ears + 0.12) / 2 + 0.03, 0.2], 0.0032), box(v3.add(H[1].o, H[1].d, 0.012), [0.056, 0.062, 0.056], 0.0021), box(v3.add(H[-1].o, H[-1].d, 0.012), [0.056, 0.062, 0.056], 0.0021), box([0, 0.036, 0.03], [0.125, 0.04, 0.1], 0.003)], N = 14; this.N = N; zones.push({ a: [-0.42, 0, -0.62], b: [0.42, 0.99, 0.2], cs: 0.006, skip: zones.slice() });
    zones[1].skip = [zones[0]]; for (const z of zones) { const s = N * z.cs, R = s * 0.87; for (let x = z.a[0]; x < z.b[0]; x += s) for (let y = z.a[1] - z.cs; y < z.b[1]; y += s) for (let q = z.a[2]; q < z.b[2]; q += s) { const o = [x, y, q], mid = v3.add(o, [s, s, s], 0.5); if (Math.abs(sdf(P, mid[0], mid[1], mid[2])) > R * 1.9 + 0.012) continue; this.chunks.push({ o, mid, R, cs: z.cs, skip: z.skip, mesh: null, water: null }); } }
    this.near = q => v3.len(v3.sub(q.mid, this.p || [0, 0.5, 0.3])); this.place(S.px, S.py);
  }
  Giant3.prototype.cityAt = () => null; Giant3.prototype.tallAt = () => 0; Giant3.prototype.tileAt = function () { return 'pelt'; };
  Giant3.prototype.build = function (c) {   // one piece of the skin, as smooth triangles
    const M = c.mesh = new Mesh(), N = this.N, n = N + 2, cs = c.cs, L = subset(this.B.P, c.mid, c.R + cs * 2), D = new Float64Array(n * n * n), o = c.o, id = (i, j, k) => (k + 1) * n * n + (j + 1) * n + i + 1; c.water = c.glass = null; if (!L.length) return;
    { const e = sdf(L, c.mid[0], c.mid[1], c.mid[2]); if (Math.abs(e) > c.R * 1.45 + 0.003) return; }
    for (let k0 = -1; k0 <= N; k0 += 4) for (let j0 = -1; j0 <= N; j0 += 4) for (let i0 = -1; i0 <= N; i0 += 4) {   // blocks of 4 far from the skin need one look only
      const e = sdf(L, o[0] + (i0 + 1.5) * cs, o[1] + (j0 + 1.5) * cs, o[2] + (k0 + 1.5) * cs), far = Math.abs(e) > cs * 4.6 + 0.001; for (let k = k0; k < k0 + 4; k++) for (let j = j0; j < j0 + 4; j++) for (let i = i0; i < i0 + 4; i++) D[id(i, j, k)] = far ? e : sdf(L, o[0] + i * cs, o[1] + j * cs, o[2] + k * cs); }
    const vt = new Map(), cell = (i, j, k) => { const key = id(i, j, k); if (vt.has(key)) return vt.get(key); let x = 0, y = 0, z = 0, q = 0; const C = (a, b) => D[id(i + (a & 1), j + (a >> 1 & 1), k + (a >> 2))]; for (const [a, b] of EDGES) { const da = C(a), db = C(b); if (da < 0 === db < 0) continue; const t = da / (da - db); x += (a & 1) + ((b & 1) - (a & 1)) * t; y += (a >> 1 & 1) + ((b >> 1 & 1) - (a >> 1 & 1)) * t; z += (a >> 2) + ((b >> 2) - (a >> 2)) * t; q++; } let p = [o[0] + (i + x / q) * cs, o[1] + (j + y / q) * cs, o[2] + (k + z / q) * cs]; const d = sdf(L, p[0], p[1], p[2]); let nn = sdN(L, p[0], p[1], p[2], 0.0007); p = v3.add(p, nn, -Math.max(-cs * 0.6, Math.min(cs * 0.6, d))); nn = sdN(L, p[0], p[1], p[2], 0.0007); let out = false; if (c.skip) for (const z of c.skip) if ([0, 1, 2].every(a => p[a] > z.a[a] + 0.012 && p[a] < z.b[a] - 0.012)) out = true; const v = { p, n: nn, c: null, out }; if (!out) v.c = vcol(this.B, L, p, 260); vt.set(key, v); return v; };
    const put = v => M.v((v.p[0] - c.mid[0]), (v.p[1] - c.mid[1]), (v.p[2] - c.mid[2]), v.n[0], v.n[1], v.n[2], v.c[0], v.c[1]), quad = (a, b, e, f, flip) => { if (a.out || b.out || e.out || f.out) { if (!(a.c && b.c && e.c && f.c)) return; } const t = flip ? [a, e, b, a, f, e] : [a, b, e, a, e, f]; for (const v of t) put(v); };
    for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const s = D[id(i, j, k)] < 0; if (s !== D[id(i + 1, j, k)] < 0) quad(cell(i, j - 1, k - 1), cell(i, j, k - 1), cell(i, j, k), cell(i, j - 1, k), !s); if (s !== D[id(i, j + 1, k)] < 0) quad(cell(i - 1, j, k - 1), cell(i - 1, j, k), cell(i, j, k), cell(i, j, k - 1), !s); if (s !== D[id(i, j, k + 1)] < 0) quad(cell(i - 1, j - 1, k), cell(i, j - 1, k), cell(i, j, k), cell(i - 1, j, k), !s); }
  };
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  Giant3.prototype.unit = function () { return this.m.unit / this.K; };
  Giant3.prototype.find = function (x, y) { const m = this.m, R = this.B.charts[m.region]; if (!R) return null; return R.from(x / m.unit / m.uw, y / m.unit / m.uh); };   // a place on the map, as a point of the body
  Giant3.prototype.tall = function () { return tallOn(this.host, S.myBand); };
  Giant3.prototype.place = function (x, y) {   // put the player where the map says
    const h = this.tall(); let p = this.find(x, y); if (!p && this.m.shape) p = this.find(this.m.shape.start[0] * this.m.unit, this.m.shape.start[1] * this.m.unit); if (!p) p = this.p || lands(this.B.P, [0, 0.6, 0.12], h * 0.4, 1e-9); p = lands(this.B.P, p, h * 0.4, h * 1e-3); this.p = p; this.loc = null; { const L = this.list(), g = sdN(L, p[0], p[1], p[2], h * 0.05, h * 0.4); this.c = lands(L, v3.add(p, g, h * 0.3), h * 0.4, h * 2e-3, h * 0.3); this.tallWas = h; this.foot(); } const n = this.up(p, h), up0 = Math.abs(n[1]) > 0.9 ? [0, 0, -1] : [0, 1, 0]; let f = v3.unit(v3.add(up0, n, -v3.dot(up0, n))); if (n[1] > 0.9 && this.m.region !== 'back') f = v3.unit(v3.add([0, 0, 1], n, -n[2])); const b = [-f[0], -f[1], -f[2]]; this.R = [v3.x(n, b), n, b]; this.lx = S.px; this.ly = S.py; this.ox = S.px; this.oz = S.py; this.sw = null; C.snap = true;
  };
  Giant3.prototype.list = function () { const q = this.loc; if (q && v3.len(v3.sub(q.c, this.p)) < q.R * 0.4) return q.L; const R = Math.max(0.012, Math.min(0.3, this.tall() * 2)); this.loc = { c: this.p, R, L: subset(this.B.P, this.p, R * 1.6) }; return this.loc.L; };
  // You are followed by a point a little above the skin: there every edge is rounded, so you walk over an ear tip instead of balancing on it.
  Giant3.prototype.up = function (p, h) { const c = this.c || p; return sdN(this.list(), c[0], c[1], c[2], Math.max(1e-9, h * 0.12), h * 0.4); };
  Giant3.prototype.foot = function () { const h = this.tall(), n = this.up(this.p, h); this.p = v3.add(this.c, n, -h * 0.3); };
  Giant3.prototype.at = function (q) { const d = v3.sub(q, this.p), R = this.R, K = this.K; return [this.ox + v3.dot(d, R[0]) * K, v3.dot(d, R[1]) * K, this.oz + v3.dot(d, R[2]) * K]; };   // a point of the body in the view's own space, where up is up for you
  Giant3.prototype.back = function (x, y, z) { const R = this.R, a = (x - this.ox) / this.K, b = y / this.K, c = (z - this.oz) / this.K; return [0, 1, 2].map(i => this.p[i] + R[0][i] * a + R[1][i] * b + R[2][i] * c); };
  Giant3.prototype.ground = function (x, z) { const a = (x - this.ox) / this.K, c = (z - this.oz) / this.K, r = Math.hypot(a, c), h = this.tall(); if (r < h * 1e-3) return 0; const L = r < 0.03 ? this.list() : this.B.P; let y = Math.min(r * 0.8, 0.08), best = null; for (let i = 0; i < 40; i++) { const q = this.back(x, y * this.K, z), d = sdf(L, q[0], q[1], q[2], h * 0.4); if (Math.abs(d) < h * 0.01) { best = y; break; } y -= d * 0.9; if (y < -0.3) break; } return best === null ? -r * this.K : best * this.K; };
  // One stride along the skin. The frame you stand in turns with the skin, so forward stays forward.
  Giant3.prototype.walk = function (d, far) {
    const h = this.tall(), n = Math.max(1, Math.min(24, Math.ceil(far / (h * 0.2)))), go = Math.min(far, 0.02) / n; let moved = false;
    for (let i = 0; i < n; i++) { const R = this.R, L = this.list(), t = v3.unit([0, 1, 2].map(k => R[0][k] * d[0] + R[2][k] * d[1])); const q = lands(L, v3.add(this.c, t, go), h * 0.4, h * 2e-3, h * 0.3); if (q[1] < 0.004 + h * 0.3 && q[1] < this.c[1]) break; const was = v3.sub(q, this.c), l = v3.len(was); if (l < go * 0.02) break; if (l > go * 3 + h) break; this.c = q; this.foot(); this.ox += d[0] * l * this.K; this.oz += d[1] * l * this.K; moved = true; this.lean(1 - Math.exp(-l / (h * 0.45))); }
    if (moved) this.tell(); return moved;
  };
  Giant3.prototype.lean = function (k) { const h = this.tall(), n = this.up(this.p, h), R = this.R, u = v3.unit(v3.add(v3.add([0, 0, 0], R[1], 1 - k), n, k)); let r = v3.unit(v3.add(R[0], u, -v3.dot(R[0], u))); this.R = [r, u, v3.x(r, u)]; };
  Giant3.prototype.tell = function () {   // the map underneath follows: which region this is, and where on it
    const h = this.tall(), at = regionAt(this.B, this.p); let m = this.m; if (at !== m.region && this.B.charts[at] && regionOpen(this.host, at) && (!this.sw || v3.len(v3.sub(this.sw, this.p)) > Math.min(h * 0.5, 0.015) + 0.003)) { this.sw = this.p; onPart(this.host, at); m = this.m = S.map; }
    const q = this.B.charts[m.region].to(this.p); S.px = q[0] * m.uw * m.unit; S.py = q[1] * m.uh * m.unit; this.lx = S.px; this.ly = S.py;
  };
  Giant3.prototype.boom = function (x, y, z, X, Y, Z, H) { const a = this.back(x, y, z), b = this.back(X, Y, Z), D = v3.sub(b, a), l = v3.len(D), u = v3.unit(D), r = 0.07 * H / this.K; let t = 0.5 * H / this.K; while (t < l) { const p = v3.add(a, u, t), d = sdf(this.B.P, p[0], p[1], p[2], r * 4); if (d < r) break; t += Math.max(d * 0.8, r * 0.5); } return Math.min(1, Math.max(t, 0.9 * H / this.K) / l); };   // how far back the camera can go
  // Closer than the meshes can show, the skin round your feet is made again, finer and finer.
  Giant3.prototype.patches = function (H) {
    const h = H / this.K, want = []; if (h < 0.012) { let r = Math.min(0.014, Math.max(7 * h, 1e-9)); for (;;) { want.push(r); if (r >= 0.0125) break; r = Math.min(0.014, r * 3.2); } } if (want.length !== this.pat.length || want.some((r, i) => Math.abs(this.pat[i].r / r - 1) > 0.12)) { for (const q of this.pat) eng.drop(q.v); this.pat = want.map(r => ({ r, v: null, c: null })); }
    let left = C.snap ? 99 : 1; for (const q of this.pat) { if (q.v && v3.len(v3.sub(q.c, this.p)) < q.r * 0.22) continue; if (left-- <= 0 && q.v && v3.len(v3.sub(q.c, this.p)) < q.r * 0.6) continue; eng.drop(q.v); const M = new Mesh(), n = 34, L = subset(this.B.P, this.p, q.r * 1.5), R = this.R, V = [], hh = Math.min(h * 0.4, 0.05), tol = q.r * 1e-3, f = 9 / q.r; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const a = (i / n * 2 - 1), b = (j / n * 2 - 1), s = Math.max(Math.abs(a), Math.abs(b)) / (Math.hypot(a, b) || 1), x = a * s * q.r, z = b * s * q.r, p = lands(L, [0, 1, 2].map(k => this.p[k] + R[0][k] * x + R[2][k] * z), 0, tol), nn = sdN(L, p[0], p[1], p[2], Math.max(1e-5, q.r * 0.03)), cc = vcol(this.B, L, p, 260), g = 0.92 + 0.16 * vn((p[0] + p[2] * 0.7) * f % 200 + 220, p[1] * f % 200 + 220 + p[2] * f * 0.3 % 90); V.push([v3.sub(p, this.p), nn, mul(cc[0], cc[1] === MAT.glass ? 1 : g), cc[1]]); }
      const put = v => M.v(v[0][0] / q.r, v[0][1] / q.r, v[0][2] / q.r, v[1][0], v[1][1], v[1][2], v[2], v[3]); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; for (const k of [a, a + n + 1, a + n + 2, a, a + n + 2, a + 1]) put(V[k]); } q.v = eng.vbo(M); q.c = this.p; }
  };
  // What to draw: each piece with its own turn, size and place, relative to the eye.
  Giant3.prototype.parts = function (cam) {
    const R = this.R, K = this.K, out = [], rot = k => [R[0][0] * k, R[1][0] * k, R[2][0] * k, R[0][1] * k, R[1][1] * k, R[2][1] * k, R[0][2] * k, R[1][2] * k, R[2][2] * k], base = rot(K), H9 = this.tall(), rel = q => { const a = this.at(q); return [a[0] - cam[0], a[1] - cam[1], a[2] - cam[2]]; }; let hole = 0;
    for (const q of this.pat) if (q.v) { out.push({ v: q.v, m: rot(K * q.r), o: rel(q.c), r: q.r * K * 1.2, hole: hole * K, b: [0, 0, 0], k: q.r, fine: 1 }); hole = q.r * 0.7; }
    for (const c of this.chunks) if (c.v) out.push({ v: c.v, m: base, o: rel(c.mid), r: c.R * K * 1.3, hole: hole * K, b: c.mid, k: 1 });
    if (!this.eye) this.eye = eng.vbo(eyeMesh(this.B.L)); for (const e of this.B.eyes) { const to = v3.unit(v3.sub(v3.add(this.p, R[1], this.tall()), e.c)), a = v3.dot(to, e.f); let z = a > 0.8 ? to : a > -0.2 ? v3.unit(v3.add(v3.add([0, 0, 0], e.f, 1), v3.unit(v3.add(to, e.f, -a)), 0.62)) : e.f; const was = e.look || e.f; z = e.look = v3.unit(v3.add(v3.add([0, 0, 0], was, 0.9), z, 0.1)); const x = v3.unit(v3.x([0, 1, 0], z)), y = v3.x(z, x), k = K * e.r * 1.006, T = [x, y, z].flatMap(v => [v3.dot(v, R[0]) * k, v3.dot(v, R[1]) * k, v3.dot(v, R[2]) * k]); out.push({ v: this.eye, m: T, o: rel(e.c), r: k * 1.2, hole: H9 < 0.0012 ? hole * K : 0, b: [0, 0, 0], k: 1 }); }
    return out;
  };
  Giant3.prototype.free = function () { for (const q of this.pat) eng.drop(q.v); this.pat = []; eng.drop(this.eye); this.eye = null; };
  // whiskers and lashes: thin things the skin itself is too coarse for
  Giant3.prototype.trims = function (cam, H) {
    if (H / this.K < 0.0004) return; const L = this.B.L, o = this.at([0, 0, 0]), R = this.R, F = new Fr([o[0] - cam[0], o[1] - cam[1], o[2] - cam[2]], [R[0][0], R[1][0], R[2][0]], [R[0][1], R[1][1], R[2][1]], [R[0][2], R[1][2], R[2][2]], this.K), D = eng.draw; if (!this.whisk) { const W = this.whisk = [], H0 = (x, y, z) => [HC[0] + x, HC[1] + y, HC[2] + z]; if (!L.human && !L.beak && !L.scaly && !/^(Horse|Unicorn|Pegasus|Cow|Sheep|Goat|Elephant|Pig)$/.test(L.sp)) for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { const z = 0.054 + L.mz - i * 0.006, p = lands(this.B.P, H0(s * 0.034, -0.026 - (i % 2) * 0.009, z), 0, 1e-5), e = [p[0] + s * (0.075 + i * 0.008), p[1] + 0.014 - i * 0.011, p[2] - 0.012 - i * 0.008], q = [p[0] + s * 0.04, p[1] + 0.008 - i * 0.004, p[2] + 0.004]; W.push([p, q, 0.0009, 0.0006], [q, e, 0.0006, 0.0001]); } this.lash = []; for (const e of this.B.eyes) for (let i = 0; i < (L.f > 0 ? 15 : L.human ? 11 : 0); i++) { const u = i / (L.f > 0 ? 14 : 10) * 2 - 1, r = e.r, z = e.f, x = [z[2], 0, -z[0]], a = [0, 1, 2].map(k => e.c[k] + x[k] * u * r * 0.84 + z[k] * r * (1.12 - u * u * 0.5) + (k === 1 ? r * (0.4 - u * u * 0.26) : 0)), b = [0, 1, 2].map(k => a[k] + x[k] * u * r * 0.22 + z[k] * r * 0.3 + (k === 1 ? r * (L.f > 0 ? 0.24 : 0.08) : 0)); this.lash.push([a, b, 0.00045, 0.0001]); } }
    for (const w of this.whisk) D.tube(F, w[0], w[1], w[2], w[3], [236, 234, 228], MAT.plain); for (const w of this.lash) D.tube(F, w[0], w[1], w[2], w[3], [30, 24, 24], MAT.plain);
  };
  // Fur up close: hairs that stand where they stand, as thick as trees to the smallest.
  Giant3.prototype.cover = function (H, cam) {
    const h = H / this.K, m = this.m, R0 = this.B.charts[m.region], q0 = R0.to(this.p), D = eng.draw, put = (e, g, f) => { const a = this.at(e.p), nn = v3.add(v3.add([0, 0, 0], e.n, 1), e.t, 0.55), u = [0, 1, 2].map(i => v3.dot(nn, this.R[i]) * e.l * f * this.K), o = [a[0] - cam[0], a[1] - cam[1], a[2] - cam[2]], cx = cam[0] - this.ox, cz = cam[2] - this.oz, cl = Math.hypot(cx, cz) || 1, dx = a[0] - this.ox, dz = a[2] - this.oz, k = (dx * cx + dz * cz) / cl; if (Math.hypot(dx, dz) < H * 0.3 || k > 0 && e.l / h > 0.7 && Math.abs(dx * cz - dz * cx) / cl < H * 0.7) return; D.spike(o, u, g * this.K, e.c, MAT.leaf, 0.12); };
    for (const g of [0.0026, 0.00055, 0.00007, 0.000009, 0.0000012, 1.6e-7, 2.1e-8, 2.8e-9, 3.7e-10]) { const tall = g * 5 / h; if (tall < 0.1 || tall > 45) continue; const n = 10, i0 = Math.floor(q0[0] * R0.w / g), j0 = Math.floor(q0[1] * R0.h / g); for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const e0 = 1 - smooth(0.7, 1, Math.hypot(i, j) / n); if (e0 <= 0) continue; const I = i0 + i, J = j0 + j, key = m.region + g + ':' + I + ':' + J; let e = this.hair.get(key); if (e === undefined) { if (this.hair.size > 9000) this.hair.clear(); e = null; const a = hsh(I, J, 5), b = hsh(I, J, 6); if (a > 0.2) { const u = (I + 0.2 + a * 0.6) * g / R0.w, v = (J + 0.2 + b * 0.6) * g / R0.h, p = u > 0.004 && u < 0.996 && v > 0.004 && v < 0.996 ? R0.from(u, v) : null; if (p) { const L = this.list(), s = skinAt(L, p); if ((s[1] === 'fur' || s[1] === 'hair' || s[1] === 'skin' && a > 0.94) && regionAt({ P: L }, p) === m.region) { const nn = sdN(L, p[0], p[1], p[2], 2e-4), dn = v3.unit(v3.add([(a - 0.5) * 0.6, -1, (b - 0.5) * 0.6], nn, nn[1])); e = { p, n: nn, t: dn, l: g * (3 + b * 3), c: mul(s[0], 0.72 + b * 0.5) }; } } } this.hair.set(key, e); } if (e && v3.dot(e.n, this.R[1]) > 0.1) put(e, g * 0.075, e0); } }
    if (!m.featCell) return; const L = m.featCell, U = m.unit / this.K, i0 = Math.floor(S.px / m.unit / L), j0 = Math.floor(S.py / m.unit / L); if (L * U * 0.05 / h > 90) return;
    for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const f = featureOf(m, i0 + i, j0 + j); if (!f) continue; if (f.p3 === undefined) f.p3 = this.find(f.x * m.unit, f.y * m.unit); if (!f.p3) continue; const a = this.at(f.p3), r = f.r * m.unit, o = [a[0] - cam[0], a[1] - cam[1], a[2] - cam[2]], F = new Fr(o, [1, 0, 0], [0, 1, 0], [0, 0, 1], r), cc = f.c3 || (f.c3 = skinAt(this.B.P, f.p3)[0]); if (f.type === 'pool') D.ball(F, 0, 0.05, 0, 0.8, 0.45, 0.75, [150, 206, 230], MAT.glass); else if (f.type === 'boulder' || f.type === 'lint') { o[1] += r * 0.3; D.blob(o, r * 0.8, f.type === 'lint' ? [206, 206, 214] : [150, 134, 116], f.type === 'lint' ? MAT.cloth : MAT.stone); } else if (f.type === 'crater') D.ball(F, 0, 0, 0, 1, 0.05, 0.75, mul(cc, 0.6), MAT.plain); else D.ball(F, 0, 0, 0, 1.8, 0.1, 0.16, mix(cc, [226, 170, 160], 0.5), MAT.plain); }
  };
  // ---------- people: posed every frame from balls, tapered tubes and boxes; always drawn dressed ----------
  const SPX = {   // species -> ears, muzzle length, tail, extras
    pointy: /^(Cat|Fox|Wolf|Dog|Big Cat|Coyote|Bobcat|Tiger|Snow leopard|Cheetah|Cougar|Lynx|Kangaroo|Bat|Griffin)$/, round: /^(Mouse|Rat|Hamster|Bear|Panda|Raccoon|Red panda|Guinea pig|Sugar glider|Pig|Lion|Otter|Badger|Ferret|Stoat|Skunk|Hyena|Opossum|Hedgehog|Squirrel|Rhinoceros)$/, long: /^(Rabbit)$/, side: /^(Horse|Unicorn|Pegasus|Goat|Sheep|Cow|Elk|Moose|Deer)$/, huge: /^(Elephant)$/,
    muzzleL: /^(Horse|Unicorn|Pegasus|Deer|Elk|Moose|Cow|Goat|Sheep|Crocodile|Alligator|Dragon|Wolf|Fox|Dog|Coyote|Allosaurus|Velociraptor|Brontosaurus|Stegosaurus|Kangaroo|Shark|Dolphin)$/, beak: /^(Raven|Parrot|Chicken|Ostrich|Griffin)$/,
    bushy: /^(Fox|Wolf|Squirrel|Skunk|Raccoon|Red panda|Coyote|Dog|Sugar glider|Stoat|Ferret|Badger)$/, thin: /^(Cat|Mouse|Rat|Big Cat|Lion|Tiger|Snow leopard|Cheetah|Cougar|Bobcat|Cow|Opossum|Elephant|Rhinoceros|Pig|Kangaroo)$/, thick: /^(Lizard|Monitor Lizard|Alligator|Crocodile|Allosaurus|Brontosaurus|Stegosaurus|Velociraptor|Dragon|Otter|Whale|Dolphin|Shark|Seal)$/, hair: /^(Horse|Unicorn|Pegasus)$/, stub: /^(Rabbit|Bear|Deer|Elk|Moose|Goat|Sheep|Hamster|Panda|Hedgehog)$/, feather: /^(Raven|Parrot|Chicken|Ostrich)$/,
    wings: /^(Dragon|Pegasus|Griffin|Raven|Parrot|Bat)$/, antler: /^(Deer|Elk|Moose)$/, horns: /^(Dragon|Goat|Cow|Sheep)$/, scaly: /^(Lizard|Monitor Lizard|Alligator|Crocodile|Allosaurus|Brontosaurus|Stegosaurus|Velociraptor|Dragon|Shark|Dolphin|Whale|Seal)$/,
  };
  const first = (sp, list) => { for (const k of list) if (SPX[k].test(sp)) return k; return null; };
  function lookFor(name, c) {   // everything about a character that does not change from frame to frame
    const sig = [c.species, c.band, c.gender, (c.clothes || []).join(), JSON.stringify(c.wear || 0), JSON.stringify(c.look || 0), (c.traits || []).length].join('|'); if (c._L && c._L.sig === sig) return c._L;
    const R = rng(hash(name)), sp = c.species || 'Human', human = sp === 'Human', lk = c.look, L = { sig, sp, human };
    const wild = { Fox: [22, 78, 50], Wolf: [215, 8, 48], Cat: [28, 40, 48], Tiger: [28, 82, 52], Lion: [38, 60, 56], Bear: [24, 40, 28], Panda: [0, 0, 92], Raccoon: [220, 6, 45], Rabbit: [30, 22, 68], Mouse: [30, 10, 58], Rat: [25, 14, 42], Deer: [26, 48, 46], Horse: [22, 48, 34], Cow: [25, 12, 82], Sheep: [40, 18, 88], Pig: [350, 52, 78], Dragon: [150 + R() * 200, 45, 40], Raven: [230, 18, 16], Parrot: [130, 62, 42], Dog: [30, 45, 50], Skunk: [0, 0, 14], Otter: [24, 36, 34], Squirrel: [18, 55, 42], Elephant: [215, 8, 56], Dolphin: [208, 28, 56], Shark: [210, 16, 50], Alligator: [100, 26, 32], Crocodile: [95, 28, 34], Lizard: [110, 42, 40], Unicorn: [280, 24, 88], Pegasus: [210, 20, 88] }[sp];
    const f = lk ? [lk.h, lk.s, lk.l] : human ? [22 + R() * 14, 42, 48 + R() * 28] : wild || [20 + R() * 25, 25 + R() * 30, 32 + R() * 30], H = (h, s, l) => hsl(h, s, l);
    L.fur = H(f[0], f[1], f[2]); L.dark = H(f[0], Math.max(6, f[1] - 8), Math.max(10, f[2] - 20)); L.pale = H(f[0], Math.min(f[1], 24), Math.min(93, f[2] + 32)); L.paw = human ? null : /^(Fox|Wolf|Raccoon|Red panda|Coyote|Deer|Horse|Cow|Goat|Moose|Elk)$/.test(sp) ? L.dark : L.fur;
    const names = c.clothes || [], topName = names.find(x => /Shirt|Top|Sleeve|Neck|Polo|Hoodie|Tunic|Bra|Turtleneck/.test(x) && !/Bottom/.test(x)) || '', lowName = names.find(x => /Jeans|Shorts|Slacks|Pants|Skirt|Trunks|Speedo|Bottom/.test(x)) || '', text = (names.join(' ') + ' ' + (c.lookText || '')).toLowerCase(), wear = c.wear || {};
    L.top = wear.top ? H(wear.top[1], wear.top[2], wear.top[3]) : H(topName ? hash(topName) % 360 : R() * 360, 48, 50); L.low = wear.bottom ? H(wear.bottom[1], wear.bottom[2], wear.bottom[3]) : /Jean/.test(lowName) ? H(215, 42, 36) : H(lowName ? hash(lowName) % 360 : 200 + R() * 60, 28, 32);
    L.sleeve = /hoodie|long[- ]sleeve|turtleneck|sweater|jacket|\bcoat\b|uniform/.test(text) ? 2 : /bra\b|bikini top|halter|crop top|tank|tube|vest/.test(text) ? 0 : 1;
    L.legs = /skirt|dress/.test(text) ? 'skirt' : /shorts|speedo|trunks|bikini bottom|hot pants/i.test(lowName) || /\bshorts\b/.test(text) ? 'short' : 'long'; L.hood = /hoodie/.test(text); if (/\bdress\b/.test(text) && !wear.bottom) L.low = L.top;
    const g = String(c.gender || '').toLowerCase(); L.f = /^f|woman|girl|she/.test(g) ? 1 : /^m|man|boy|he\b/.test(g) ? -1 : 0; const tr = (c.traits || []).join(' '); L.wide = /Chubby|Plump|Heavy|Fat|Curvy/i.test(tr) ? 1.24 : /Muscular|Athletic/i.test(tr) ? 1.08 : /Slim|Skinny|Thin/i.test(tr) ? 0.88 : 1; if (/^(Bear|Elephant|Rhinoceros|Panda|Cow|Pig|Whale)$/.test(sp)) L.wide *= 1.12;
    L.ear = first(sp, ['pointy', 'round', 'long', 'side', 'huge']); L.tail = first(sp, ['bushy', 'thin', 'thick', 'hair', 'stub', 'feather']); L.mz = human ? 0 : SPX.beak.test(sp) ? 0.1 : SPX.muzzleL.test(sp) ? 0.115 : 0.062; L.beak = SPX.beak.test(sp); L.wings = SPX.wings.test(sp); L.antler = SPX.antler.test(sp); L.horns = SPX.horns.test(sp); L.scaly = SPX.scaly.test(sp);
    L.hairCol = human ? H([24, 38, 12, 0, 210][Math.floor(R() * 5)], 38, 14 + R() * 34) : L.dark; L.longHair = L.f > 0 || /long hair/.test(text); L.eye = H(R() < 0.5 ? 35 + R() * 30 : 100 + R() * 130, 62, 44); L.mask = sp === 'Raccoon'; L.tipDark = /^(Fox|Wolf|Red panda|Coyote)$/.test(sp); L.mane = /^(Lion|Horse|Unicorn|Pegasus)$/.test(sp); L.ph = R() * 10; L.fin = /^(Shark|Dolphin|Whale)$/.test(sp);
    c._L = L; return L;
  }
  // a local frame: origin o and axes in world units (already scaled to the body)
  function Fr(o, x, y, z, k) { this.o = o; this.x = x; this.y = y; this.z = z; this.k = k; }
  Fr.prototype.p = function (a, b, c) { const o = this.o, x = this.x, y = this.y, z = this.z, k = this.k; return [o[0] + (x[0] * a + y[0] * b + z[0] * c) * k, o[1] + (x[1] * a + y[1] * b + z[1] * c) * k, o[2] + (x[2] * a + y[2] * b + z[2] * c) * k]; };
  Fr.prototype.turn = function (a, b, c, pitch, yaw, roll) {   // a frame inside this one, moved to (a,b,c) and turned
    let X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1]; const rx = (v, t) => { const q = Math.cos(t), s = Math.sin(t); return [v[0], v[1] * q - v[2] * s, v[1] * s + v[2] * q]; }, ry = (v, t) => { const q = Math.cos(t), s = Math.sin(t); return [v[0] * q + v[2] * s, v[1], -v[0] * s + v[2] * q]; }, rz = (v, t) => { const q = Math.cos(t), s = Math.sin(t); return [v[0] * q - v[1] * s, v[0] * s + v[1] * q, v[2]]; };
    const all = v => ry(rx(rz(v, roll || 0), pitch || 0), yaw || 0), w = v => [0, 1, 2].map(i => this.x[i] * v[0] + this.y[i] * v[1] + this.z[i] * v[2]); return new Fr(this.p(a, b, c), w(all(X)), w(all(Y)), w(all(Z)), this.k);
  };
  function figure(E, L, base, st) {   // st: {pose, phase, go (0..1), t, far}
    const D = E.draw, t = st.t + L.ph, sw = Math.sin(st.phase) * st.go, sw2 = Math.cos(st.phase) * st.go, wd = L.wide, pose = st.pose, far = st.far, FM = MAT.fur, CM = MAT.cloth;
    const ball = (F, x, y, z, rx, ry, rz, c, m) => D.ball(F, x, y, z, rx, ry, rz, c, m === undefined ? FM : m), tube = (F, a, b, r0, r1, c, m, fl) => D.tube(F, a, b, r0, r1, c, m === undefined ? FM : m, fl);
    // legs first: the lowest foot stands on the ground
    const sit = pose === 'sit', squat = pose === 'squat', lie = pose === 'lie', swim = pose === 'swim', hipY = 0.46, TL = 0.215, SL = 0.205, leg = [];
    for (const s of [-1, 1]) { const v = s * sw, a = sit ? 1.5 : squat ? 1.95 : swim ? Math.sin(t * 5 + s) * 0.3 : v * 0.62, k = sit ? 0.15 : squat ? 2.5 : swim ? 0.35 : Math.max(0, 0.12 * st.go + (v < 0 ? 1 : 0.35) * Math.max(0, s * sw2) * 0.95), h = [s * 0.058 * (0.9 + wd * 0.1), hipY, 0], kn = [h[0] + s * (sit || squat ? 0.05 : 0.004), h[1] - Math.cos(a) * TL, Math.sin(a) * TL], an = [kn[0], kn[1] - Math.cos(a - k) * SL, kn[2] + Math.sin(a - k) * SL]; leg.push({ s, h, kn, an, a, k }); }
    const low = lie || swim ? 0 : Math.min(leg[0].an[1], leg[1].an[1]) - 0.042; let B = base; if (low) B = base.turn(0, -low - (sit ? 0.0 : 0), 0); if (sit) B = B.turn(0, 0, 0, 0, 0, 0);
    if (lie) B = base.turn(0, 0.085 * wd, 0.45, -Math.PI / 2 + 0.02, 0, 0); else if (swim) B = base.turn(0, 0.62, -0.42, 1.25, 0, 0);
    const br = Math.sin(t * 1.7) * 0.004, sway = sw * 0.09;
    for (const g of leg) {
      const bare = L.legs !== 'long', c1 = L.low, c2 = bare ? L.fur : L.low, m2 = bare ? FM : CM; tube(B, g.h, g.kn, 0.062 * wd, 0.046 * wd, L.legs === 'skirt' ? L.fur : c1, L.legs === 'skirt' ? FM : CM); ball(B, g.kn[0], g.kn[1], g.kn[2], 0.046 * wd, 0.046 * wd, 0.046 * wd, c2, m2);
      tube(B, g.kn, [g.an[0], g.an[1] + 0.015, g.an[2]], 0.045 * wd, 0.031, c2, m2); const F = B.turn(g.an[0], g.an[1], g.an[2], lie ? 0.3 : sit ? -0.5 : swim ? 1 : g.v || 0, 0, 0), pc = L.human ? L.low : L.paw || L.fur;
      ball(F, 0, -0.012, 0.028, 0.036, 0.03, 0.062, L.human ? mul(L.low, 0.55) : pc, L.human ? CM : FM); if (!L.human && !far) for (const q of [-1, 0, 1]) ball(F, q * 0.02, -0.022, 0.082 - Math.abs(q) * 0.006, 0.014, 0.014, 0.016, pc);
    }
    // body
    const hip = (0.092 + (L.f > 0 ? 0.01 : 0)) * wd, ch = (0.094 + (L.f < 0 ? 0.012 : 0)) * wd, T0 = B.turn(0, hipY, 0, (squat ? 0.35 : sit ? 0.08 : 0.05 * st.go), sway, 0), y = v => v - hipY;
    ball(T0, 0, y(0.475), 0, hip, 0.068, 0.078 * wd, L.low, CM); tube(T0, [0, y(0.5), 0], [0, y(0.665), 0.004], hip * 0.93, ch, L.top, CM, 0.76); ball(T0, 0, y(0.69), 0.004, ch * 1.03, 0.066 + br, 0.074 * wd, L.top, CM); if (L.f > 0) ball(T0, 0, y(0.655), 0.034 * wd, ch * 0.8, 0.044, 0.056, L.top, CM);
    if (L.legs === 'skirt' && !lie) tube(T0, [0, y(0.335), sit ? 0.1 : 0], [0, y(0.505), 0], 0.15 * wd, hip * 0.98, L.low, CM, 0.85); if (!far) tube(T0, [0, y(0.497), 0], [0, y(0.512), 0], hip * 1.0, hip * 1.0, mul(L.low, 0.6), CM, 0.82);
    // arms
    for (const s of [-1, 1]) {
      const v = -s * sw, a = sit ? 0.5 : squat ? 0.9 : swim ? Math.sin(t * 4 + s * 1.57) * 1.2 + 1.8 : lie ? 0.1 : v * 0.75 + 0.04 + Math.sin(t * 1.1) * 0.015, bend = sit || squat ? 0.7 : 0.22 + st.go * 0.55, sp = [s * (ch + 0.014), y(0.715), 0], out = s * (0.17 + (lie ? 0.2 : 0)), e = [sp[0] + Math.sin(out) * 0.145, sp[1] - Math.cos(a) * 0.145, Math.sin(a) * 0.145], w = [e[0] + Math.sin(out * 0.4) * 0.135, e[1] - Math.cos(a + bend) * 0.135, e[2] + Math.sin(a + bend) * 0.135], c1 = L.sleeve ? L.top : L.fur, c2 = L.sleeve > 1 ? L.top : L.fur;
      ball(T0, sp[0], sp[1], sp[2], 0.042 * wd, 0.042, 0.042 * wd, c1, L.sleeve ? CM : FM); tube(T0, sp, e, 0.039 * wd, 0.032 * wd, c1, L.sleeve ? CM : FM); ball(T0, e[0], e[1], e[2], 0.032 * wd, 0.032 * wd, 0.032 * wd, c2, L.sleeve > 1 ? CM : FM); tube(T0, e, w, 0.031 * wd, 0.024, c2, L.sleeve > 1 ? CM : FM);
      const hc = L.human ? L.fur : L.paw || L.fur; ball(T0, w[0], w[1] - 0.014, w[2] + 0.006, 0.028, 0.034, 0.026, hc);
    }
    // head
    const N = T0.turn(0, y(0.745), 0.004, 0, 0, 0); tube(N, [0, -0.02, 0], [0, 0.07, 0.006], 0.044, 0.038, L.fur); if (L.hood) ball(N, 0, 0.0, -0.05, 0.075, 0.05, 0.05, L.top, CM);
    const look = st.go > 0.2 ? 0 : Math.sin(t * 0.43) * 0.28, Hd = N.turn(0, 0.115, 0.008, (lie ? -0.1 : swim ? -1.1 : squat ? -0.3 : 0) + Math.sin(t * 0.7) * 0.03, look, 0), F = L.fur; ball(Hd, 0, 0.015, 0, 0.088, 0.092, 0.088, F);
    if (L.human) { ball(Hd, 0, 0.045, -0.014, 0.095, 0.082, 0.092, L.hairCol, CM); if (L.longHair) { ball(Hd, 0, -0.02, -0.055, 0.085, 0.12, 0.045, L.hairCol, CM); } ball(Hd, 0, -0.005, 0.088, 0.012, 0.016, 0.014, mul(F, 0.94)); ball(Hd, 0, -0.04, 0.074, 0.022, 0.006, 0.01, [176, 84, 84]); }
    else if (L.beak) { tube(Hd, [0, -0.012, 0.06], [0, -0.035, 0.06 + L.mz], 0.036, 0.004, L.sp === 'Raven' ? [52, 50, 56] : [236, 168, 52], MAT.plain); }
    else { const z0 = 0.05, z1 = 0.062 + L.mz; tube(Hd, [0, -0.022, z0], [0, -0.03, z1], 0.052, 0.034, L.scaly ? F : L.pale, FM, 0.85); ball(Hd, 0, -0.03, z1, 0.034, 0.029, 0.03, L.scaly ? F : L.pale); ball(Hd, 0, -0.012, z1 + 0.024, 0.015, 0.011, 0.011, L.sp === 'Pig' ? [226, 130, 140] : [26, 22, 24], MAT.glass); if (!far) ball(Hd, 0, -0.052, z1 * 0.8, 0.026, 0.01, z1 * 0.32, mul(L.pale, 0.82));
      if (!far && !L.scaly) for (const s of [-1, 1]) ball(Hd, s * 0.05, -0.025, 0.045, 0.036, 0.034, 0.036, L.pale); }
    const blink = (t * 0.27) % 1 > 0.975 ? 0.12 : 1; if (!far) for (const s of [-1, 1]) { const ex = s * 0.036, ey = 0.022, ez = L.human ? 0.079 : 0.078; if (L.mask) ball(Hd, ex, ey, 0.07, 0.03, 0.022, 0.018, [34, 32, 36]); ball(Hd, ex, ey, ez - 0.004, 0.0195, 0.022 * blink, 0.012, [246, 246, 244], MAT.glass); ball(Hd, ex + s * 0.001, ey, ez + 0.004, 0.012, 0.015 * blink, 0.008, L.eye, MAT.glass); ball(Hd, ex + s * 0.001, ey, ez + 0.009, 0.0065, 0.009 * blink, 0.005, [12, 12, 16], MAT.glass); ball(Hd, ex, ey + 0.032, ez - 0.008, 0.021, 0.006, 0.01, L.human ? L.hairCol : L.dark); }
    // ears, horns
    const tw = Math.sin(t * 2.3) > 0.97 ? 0.15 : 0, inn = L.human ? F : mix(L.pale, [226, 150, 150], 0.5);
    for (const s of [-1, 1]) {
      if (L.ear === 'pointy') { const a = [s * 0.05, 0.075, -0.005], b = [s * (0.078 + tw * 0.1), 0.19, -0.015]; tube(Hd, a, b, 0.04, 0.003, L.tipDark ? L.dark : F, FM, 0.5); if (!far) tube(Hd, [a[0], a[1] + 0.005, 0.016], [b[0], b[1] - 0.03, 0.0], 0.024, 0.002, inn, FM, 0.35); }
      else if (L.ear === 'round') { const r = /Mouse|Rat/.test(L.sp) ? 0.058 : 0.034; ball(Hd, s * 0.072, 0.09, -0.01, r, r, 0.014, L.sp === 'Panda' ? [24, 24, 26] : F); if (!far) ball(Hd, s * 0.072, 0.09, 0.0, r * 0.68, r * 0.68, 0.01, inn); }
      else if (L.ear === 'long') { tube(Hd, [s * 0.034, 0.08, -0.01], [s * 0.055, 0.2, -0.02], 0.024, 0.027, F, FM, 0.5); tube(Hd, [s * 0.055, 0.2, -0.02], [s * (0.07 + tw * 0.2), 0.3, -0.045], 0.027, 0.005, F, FM, 0.5); if (!far) tube(Hd, [s * 0.036, 0.1, 0.004], [s * 0.062, 0.26, -0.018], 0.014, 0.01, inn, FM, 0.4); }
      else if (L.ear === 'side') { tube(Hd, [s * 0.07, 0.06, -0.01], [s * 0.155, 0.085 + tw * 0.1, -0.02], 0.026, 0.006, F, FM, 0.55); }
      else if (L.ear === 'huge') ball(Hd, s * 0.14, 0.0, -0.03, 0.085, 0.11, 0.014, F);
      else if (L.human && !L.longHair) ball(Hd, s * 0.088, 0.008, 0, 0.012, 0.022, 0.016, F);
      if (L.antler) { const c = [214, 192, 150], p0 = [s * 0.036, 0.09, -0.01], p1 = [s * 0.085, 0.2, -0.03], p2 = [s * 0.075, 0.31, 0.0]; tube(Hd, p0, p1, 0.011, 0.009, c); tube(Hd, p1, p2, 0.009, 0.003, c); tube(Hd, p1, [s * 0.15, 0.27, -0.02], 0.008, 0.003, c); tube(Hd, [s * 0.06, 0.145, -0.02], [s * 0.065, 0.2, 0.05], 0.007, 0.003, c); }
      if (L.horns) { const c = [228, 214, 182]; tube(Hd, [s * 0.05, 0.08, 0.0], [s * 0.09, 0.14, -0.03], 0.016, 0.011, c); tube(Hd, [s * 0.09, 0.14, -0.03], [s * 0.085, 0.2, -0.08], 0.011, 0.002, c); }
    }
    if (L.sp === 'Unicorn') tube(Hd, [0, 0.09, 0.05], [0, 0.25, 0.1], 0.014, 0.002, [248, 226, 160], MAT.glass); if (L.sp === 'Elephant') { tube(Hd, [0, -0.02, 0.09], [0, -0.14, 0.13], 0.034, 0.024, F); tube(Hd, [0, -0.14, 0.13], [0, -0.22, 0.18], 0.024, 0.017, F); }
    if (L.mane) { const c = L.sp === 'Lion' ? hsl(24, 58, 28) : L.dark; if (L.sp === 'Lion') { ball(Hd, 0, 0.005, -0.045, 0.135, 0.14, 0.07, c, FM); } else for (let i = 0; i < 5; i++) ball(Hd, 0, 0.1 - i * 0.045, -0.03 - Math.sin(i * 0.7) * 0.06, 0.024, 0.045, 0.038, c); }
    if (L.fin) tube(T0, [0, y(0.66), -0.05], [0, y(0.72), -0.19], 0.05, 0.004, L.fur, FM, 0.3);
    // tail
    if (L.tail && !lie) { const wag = Math.sin(t * 2.1) * 0.1 + sw * 0.25; let p = [0, y(0.475), -0.07 * wd], a = { bushy: 0.75, thin: 0.9, thick: 1.0, hair: 0.5, stub: 1.5, feather: 1.1 }[L.tail]; const n = { bushy: 4, thin: 7, thick: 5, hair: 4, stub: 1, feather: 2 }[L.tail], len = { bushy: 0.095, thin: 0.065, thick: 0.1, hair: 0.09, stub: 0.045, feather: 0.12 }[L.tail], cc = L.tail === 'hair' ? L.dark : L.fur;
      for (let i = 0; i < n; i++) { const u = (i + 1) / n, r = L.tail === 'bushy' ? [0.032, 0.056, 0.06, 0.036, 0.006][i] : L.tail === 'thin' ? 0.017 : L.tail === 'thick' ? 0.062 * (1 - i / n) + 0.004 : L.tail === 'hair' ? 0.026 : 0.034, r1 = L.tail === 'bushy' ? [0.056, 0.06, 0.036, 0.005][i] : L.tail === 'thin' ? 0.015 : L.tail === 'thick' ? 0.062 * (1 - u) + 0.004 : L.tail === 'hair' ? 0.028 * (1.05 - u * 0.8) : 0.014, q = [p[0] + Math.sin(wag * (i + 1)) * len, p[1] - Math.cos(a) * len, p[2] - Math.sin(a) * len], c = L.tail === 'bushy' && i === n - 1 ? (/^(Fox|Skunk)$/.test(L.sp) ? [246, 244, 238] : L.dark) : /Raccoon|Red panda/.test(L.sp) && i & 1 ? L.dark : cc; tube(T0, p, q, r, r1, c); ball(T0, q[0], q[1], q[2], r1, r1, r1, c); p = q; a += { bushy: 0.42, thin: 0.36, thick: 0.1, hair: -0.12, stub: 0, feather: 0.1 }[L.tail]; } }
    if (L.wings) { const fl = 0.5 + Math.sin(t * 1.3) * 0.06, c = L.sp === 'Bat' || L.sp === 'Dragon' ? L.dark : L.fur; for (const s of [-1, 1]) { const a = [s * 0.045, y(0.69), -0.07], b = [s * (0.15 + fl * 0.12), y(0.83), -0.16], e = [s * (0.12 + fl * 0.28), y(0.62), -0.21]; tube(T0, a, b, 0.02, 0.014, c); tube(T0, b, e, 0.014, 0.004, c); for (let i = 0; i < 6; i++) { const u = i / 5, p = [b[0] + (e[0] - b[0]) * u, b[1] + (e[1] - b[1]) * u, b[2] + (e[2] - b[2]) * u]; tube(T0, p, [p[0] * 0.55, y(0.5) - u * 0.1, -0.12 - u * 0.05], 0.045, 0.034, mix(c, L.pale, 0.15 + u * 0.2), FM, 0.18); } } }
  }
  // ---------- the WebGL2 renderer ----------
  // Everything is drawn relative to the camera, worked out in doubles first, so a Dust-sized eye next to a Giant stays steady.
  const FRAG = `
precision highp float; precision highp int;
in vec3 vL, vR, vN; in vec3 vC; flat in int vM; out vec4 oC;
uniform vec3 uSun, uSkyA, uSkyB, uSunC, uAmb, uCam, uFocus; uniform float uHole, uBK; uniform vec3 uBO; uniform float uT, uTs, uH, uHaze, uRoomOn, uCut, uShadow, uFar, uNear, uInst, uSlice; uniform vec2 uFwd, uQ; uniform vec4 uRoom; uniform vec4 uG0, uG1, uG2, uG3; uniform mat4 uSM; uniform highp sampler2DShadow uSh;
float h2(ivec2 p){ p &= 255; int h = p.x*374761393 + p.y*668265263; h = (h ^ (h >> 13)) * 1274126177; return float((h ^ (h >> 16)) & 65535) / 65535.; }
float vn(vec2 p){ vec2 i = floor(p), f = p - i; f = f*f*(3.-2.*f); ivec2 k = ivec2(i); return mix(mix(h2(k), h2(k+ivec2(1,0)), f.x), mix(h2(k+ivec2(0,1)), h2(k+ivec2(1,1)), f.x), f.y); }
float grain(vec4 g){ vec2 p = vR.xz / g.z + g.xy; float w = max(length(dFdx(p)), length(dFdy(p))); return (vn(p) - .5) * (1. - smoothstep(.35, .9, w)) * g.w; }
float grid(vec2 p, float w){ vec2 d = abs(fract(p) - .5), f = max(fwidth(p), vec2(1e-5)); vec2 l = smoothstep(.5 - w - f, .5 - w + f, d); return max(l.x, l.y) * (1. - smoothstep(.3, .8, max(f.x, f.y))); }
void main(){
  float dist = length(vR); vec3 V = -vR / max(dist, 1e-9), N = normalize(vN);
#ifdef LOGD
  float w = 1. / gl_FragCoord.w; if (w < uNear) discard; gl_FragDepth = clamp(log2(w / uNear) / log2(uFar / uNear), 0., 1.);
#endif
  if (vM == 18) { float r = length(vL.xz); oC = vec4(0., 0., 0., .42 * uShadow * smoothstep(1., .25, r)); return; }
  if (vM == 19) { float r = length(vL.xz); oC = vec4(vC, smoothstep(.8, .86, r) * smoothstep(1., .94, r) * .9); return; }
  if (uBK > 0. && uHole > 0. && dot(vR + uCam, vR + uCam) < uHole * uHole) discard;     // here a finer piece of skin is drawn
  if (!gl_FrontFacing) N = -N;
  vec3 W = vR + uCam;                                     // from the focus point, in world units
  if (uCut > 0. && uInst < .5 && vM != 1) {                          // what stands between you and the camera thins out
    vec3 c = -uCam; float L = length(c), a = dot(vR, c / L), r = length(vR - c / L * a);
    if (a < L - .25 * uH && W.y > .3 * uH && a > 0.) { float k = smoothstep(uCut * 1.25, uCut * .8, r / (.45 + .55 * a / L)); if (k > .02 && fract(52.98 * fract(.067 * floor(gl_FragCoord.x) + .00584 * floor(gl_FragCoord.y))) < k * 1.02) discard; }
  }
  if (vM == 23) { float fr = pow(1. - abs(dot(N, V)), 3.); oC = vec4(mix(vC, vec3(1.), .5), .1 + .4 * fr); return; }
  if (uSlice > 0. && uInst < .5 && (vM == 9 || vM == 21 || vM == 22 || vM == 14)) {   // indoors the walls on the camera's side are cut low, like a doll's house
    float s = dot(W.xz, uFwd) / uTs, lim = mix(uSlice, 60. * uTs, smoothstep(.6, 2.2, s)); if (W.y > lim) discard;
    if (vM != 14 && !gl_FrontFacing) { oC = vec4(vM == 22 ? vec3(.26, .28, .31) : vec3(.33, .29, .26), 1.); if (uRoomOn > .5) { vec2 a = max(uRoom.xy - W.xz, W.xz - uRoom.zw); oC.rgb *= mix(1., .4, smoothstep(0., 1.1 * uTs, max(a.x, a.y))); } return; }
  }
  vec3 col = vC; float gl = 0., sp = 0., gr = 0.; vec2 q = vL.xz / uTs + uQ;
  bool top = N.y > .6;
  if (vM == 6 || vM == 7 || vM == 8 || vM == 13 || vM == 5 || vM == 12 || vM == 9 || vM == 3 || vM == 4) if (top) gr = grain(uG0) * .22 + grain(uG1) * .21 + grain(uG2) * .19 + grain(uG3) * .16;
  if (vM == 6) { col *= 1. + (vn(q * 3.) - .5) * .22 + (vn(q * .55) - .5) * .2; gr *= 1.4; }
  else if (vM == 7) { col *= 1. + (vn(q * 5.) - .5) * .1 + (vn(q * .7) - .5) * .1; gr *= 1.5; }
  else if (vM == 8) { col *= 1. + (vn(q * 2.3) - .5) * .16; }
  else if (vM == 13) { gr *= .4; vec2 p = q * vec2(.26, 1.9); p.x += floor(p.y) * .37; col *= vec3(1., .955, .88) * (.93 + .14 * h2(ivec2(floor(p)))); col *= .97 + .06 * vn(q * vec2(1.6, 22.)); col *= 1. - .22 * grid(p, .015); sp = .1; }
  else if (vM == 4) { gr *= .4; col *= 1. - .3 * grid(q * 1.5, .03); sp = .35; }
  else if (vM == 5) { col *= .93 + .14 * vn(q * 14.); vec2 e = abs(fract(q * .5) - .5); col *= 1. + .07 * step(e.x + e.y, .3); }
  else if (vM == 3) { vec2 p = q * vec2(.33, 2.2); p.x += floor(p.y) * .43; col *= .84 + .3 * h2(ivec2(floor(p))); col *= 1. - .45 * grid(p, .05); col *= .94 + .12 * vn(q * vec2(2., 26.)); }
  else if (vM == 12) { col *= .9 + .2 * vn(vec2(vL.x + vL.z, vL.y) / uTs * vec2(1.4, 13.)); }
  else if (vM == 9) { float y = vL.y / uTs; col *= .985 + .03 * vn(vec2(vL.x + vL.z, vL.y) / uTs * 9.); if (y < .26 && !top) col *= .62; col *= .8 + .2 * smoothstep(0., 1.4, y); }
  else if (vM == 10 || vM == 22) { sp = .5; col *= .95 + .1 * vn((vL.xz + vL.yy) / uTs * vec2(2., 17.)); }
  else if (vM == 14) { sp = .9; }
  else if (vM == 17) { col *= .82 + .3 * step(.5, fract(q.x * 2.)); }
  else if (vM == 15) { sp = .05; }
  else if (vM == 20) { vec2 p = abs(fract(q / 4.) - .5); gl = step(max(p.x, p.y * 2.2), .2) * 1.2; col = mix(col * (1. - .12 * grid(q / 2., .015)), vec3(1.), min(gl, 1.)); }
  if (vM == 24) { if (top) col *= 1.12; else { vec2 p = vL.xy * vec2(1.1, .8), f = fract(p); float w = max(fwidth(p.x), fwidth(p.y)), k = step(.24, f.x) * step(f.x, .76) * step(.3, f.y) * step(f.y, .78), on = step(.72, h2(ivec2(floor(p)) + int(vL.z * 200.))), a = 1. - smoothstep(.35, .9, w); col = mix(col, mix(vec3(.27, .35, .44), vec3(1., .88, .56), on), k * a * .85 + (1. - a) * .12); gl = k * on * a * .7; } sp = .12; }
  if (vM == 11) gl = .55 + .2 * sin(uT * 2.4);
  if (uBK > 0. && uInst < .5) { vec3 b = vL * uBK + uBO, bn = pow(abs(normalize(cross(dFdx(b), dFdy(b)) + 1e-12)), vec3(5.)), T = normalize(cross(N, vec3(.31, .9, .3)));       // the skin of someone very big: fur, cloth, scales, bare skin
    if (vM == 15 || vM == 27) { bn /= bn.x + bn.y + bn.z; float q9 = vM == 27 ? 1500. : 900., wv = (vn(b.xy * 60. + b.z * 40.) - .5) * .0022; vec3 e = b * q9; float w = length(fwidth(b)) * q9, a = 1. - smoothstep(.5, 1.6, w), a2 = 1. - smoothstep(.5, 1.6, w * .4); vec2 pz = vec2(e.x + wv * q9, e.y * .13), px = vec2(e.z + wv * q9 + 31., e.y * .13), py = vec2(e.x + wv * q9 + 77., e.z * .13); float f1 = vn(pz) * bn.z + vn(px) * bn.x + vn(py) * bn.y - .5, f2 = vn(pz * .37 + 9.) * bn.z + vn(px * .37 + 9.) * bn.x + vn(py * .37 + 9.) * bn.y - .5; col *= 1. + f1 * .5 * a + f2 * .3 * a2; N = normalize(N + T * (f1 * .7 * a + f2 * .5 * a2)); sp = vM == 27 ? .16 : .03; }
    else if (vM == 16) { vec2 p = vec2(b.x + b.z * .8, b.y - b.z * .35) * 520.; float a = 1. - smoothstep(.25, .6, max(fwidth(p.x), fwidth(p.y))), u = sin(p.x * 6.283) * sin(p.y * 6.283); col *= 1. + u * .06 * a; col *= .95 + .1 * vn(p * .11); }
    else if (vM == 25) { vec2 p = vec2(b.x + b.z * .8, b.y - b.z * .4) * 95.; p.x += .5 * mod(floor(p.y), 2.); vec2 f = fract(p) - .5; float r = length(f * vec2(1., .9)), a = 1. - smoothstep(.25, .7, max(fwidth(p.x), fwidth(p.y))); col *= mix(1., 1.12 - .5 * smoothstep(.3, .56, r), a); N = normalize(N + (T * f.x + cross(N, T) * f.y) * .55 * a); sp = .22; }
    else if (vM == 26) { float f1 = vn(vec2(b.x + b.z, b.y) * 420.) - .5; col *= 1. + f1 * .07; sp = .07; } }
  col *= 1. + gr; col = col * col;                        // to light
  if (vM == 1) { vec2 p = q * 1.7; float fw = 1. / (1. + 5. * max(fwidth(p.x), fwidth(p.y))); fw *= fw; float a = vn(p + uT * .45) + vn(p * 2.1 - uT * .6) * .5, b = vn(p.yx + 31. - uT * .4) + vn(p.yx * 2.3 + uT * .5) * .5; N = normalize(vec3((a - .75) * .34 * fw + grain(uG1) * .3, 1., (b - .75) * .34 * fw + grain(uG2) * .3)); }
  float ndl = max(dot(N, uSun), 0.), sh = 1.;
  if (uShadow > .5 && ndl > 0.) { vec4 s = uSM * vec4(W + N * uH * .012, 1.); vec3 c = s.xyz * .5 + .5; vec2 e = abs(s.xy);
    if (max(e.x, e.y) < .98) { float t = 0., px = 1. / 2048.; c.z = min(c.z, 1.) - .0012; for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) t += texture(uSh, vec3(c.xy + vec2(i, j) * px * 1.2, c.z)); sh = mix(t / 9., 1., smoothstep(.8, .98, max(e.x, e.y))); } }
  if (vM == 2) ndl = ndl * .7 + .3;                       // leaves let light through
  float wrap = vM == 15 || vM == 16 || vM > 24 ? .18 : 0.; vec3 amb = mix(uAmb * vec3(.62, .56, .52), uAmb, N.y * .5 + .5);
  vec3 lit = col * (amb + uSunC * (max(ndl, wrap * (dot(N, uSun) * .5 + .5)) * mix(.0, 1., sh)));
  vec3 Hf = normalize(uSun + V); float fr = pow(1. - max(dot(N, V), 0.), 4.);
  if (vM == 1) { lit = mix(lit, uSkyA * uSkyA, .1 + .4 * fr); lit += uSunC * pow(max(dot(N, Hf), 0.), 180.) * 1.3 * sh; }
  else { lit += uSunC * sp * pow(max(dot(N, Hf), 0.), 48.) * sh; if (vM == 14) lit = mix(lit, uSkyA * uSkyA, fr * .6); }
  if (uInst > .5) lit += col * fr * .5;                   // a thin rim keeps people readable
  lit = mix(lit, col * 1.25, min(gl, 1.));
  if (uRoomOn > .5 && uInst < .5) { vec2 a = max(uRoom.xy - W.xz, W.xz - uRoom.zw); lit *= mix(1., .16, smoothstep(0., 1.1 * uTs, max(a.x, a.y))); }
  float hz = clamp(.17 * log2(max(dist / uHaze, 1.)), 0., .62); lit = mix(lit, uSkyB * uSkyB, hz);
  lit = lit / (1. + max(lit - .72, 0.) * .55);
  oC = vec4(sqrt(max(lit, 0.)), 1.);
}`;
  const VS_STATIC = `
layout(location=0) in vec3 aP; layout(location=1) in vec4 aN; layout(location=2) in vec4 aC; uniform vec3 uOrg; uniform mat4 uVP; uniform mat3 uRot; uniform float uT, uTs, uSolid;
out vec3 vL, vR, vN; out vec3 vC; flat out int vM;
void main(){ vec3 p = aP; vM = int(aN.w * 127. + .5); if (uSolid > .5) { vL = p; vR = uRot * p + uOrg; vN = normalize(mat3(normalize(uRot[0]), normalize(uRot[1]), normalize(uRot[2])) * aN.xyz); vC = aC.rgb; gl_Position = uVP * vec4(vR, 1.); ZFIX return; } if (vM == 2) { float k = clamp(p.y / uTs, 0., 6.) * .018 * uTs; p.x += sin(uT * 1.4 + p.x / uTs * .8 + p.z / uTs * .5) * k; p.z += cos(uT * 1.1 + p.z / uTs * .7) * k * .6; }
  vL = p; vR = p + uOrg; vN = aN.xyz; vC = aC.rgb; gl_Position = uVP * vec4(vR, 1.); ZFIX }`;
  const VS_INST = `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aQ; layout(location=3) in vec3 iX; layout(location=4) in vec3 iY; layout(location=5) in vec3 iZ; layout(location=6) in vec3 iO; layout(location=7) in vec4 iC; layout(location=8) in float iT; uniform mat4 uVP;
out vec3 vL, vR, vN; out vec3 vC; flat out int vM;
void main(){ float k = mix(1., iT, aP.y); vec3 p = vec3(aP.x * k, aP.y, aP.z * k); vL = p; vR = iO + iX * p.x + iY * p.y + iZ * p.z;
  vN = iX * (aQ.x / max(dot(iX, iX), 1e-30)) + iY * (aQ.y / max(dot(iY, iY), 1e-30)) + iZ * (aQ.z / max(dot(iZ, iZ), 1e-30)); vN = normalize(vN * length(iY)); vC = iC.rgb / 255.; vM = int(iC.w + .5); gl_Position = uVP * vec4(vR, 1.); ZFIX }`;
  // a building of a city: one box, placed, turned and stretched by its instance; vL is measured in bodies so windows keep their size
  const VS_CITY = `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aQ; layout(location=3) in vec4 iA; layout(location=4) in vec4 iB; uniform vec3 uOrg; uniform mat4 uVP; uniform float uBody;
out vec3 vL, vR, vN; out vec3 vC; flat out int vM;
void main(){ vec3 s = iB.xyz, p = aP * s; vec2 c = iA.zw; vR = vec3(iA.x + p.x * c.x - p.z * c.y, p.y, iA.y + p.x * c.y + p.z * c.x) + uOrg; vN = vec3(aQ.x * c.x - aQ.z * c.y, aQ.y, aQ.x * c.y + aQ.z * c.x);
  vL = vec3((abs(aQ.x) > .5 ? p.z : p.x) / uBody, p.y / uBody, iB.w); float k = iB.w; vC = mix(mix(vec3(.80, .77, .71), vec3(.66, .69, .74), step(.55, k)), vec3(.88, .86, .82), step(.8, k)) * (.86 + .2 * fract(k * 17.)); vM = 24; gl_Position = uVP * vec4(vR, 1.); ZFIX }`;
  const SKY_V = `out vec2 vP; void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1.; vP = p; gl_Position = vec4(p, 1., 1.); }`;
  const SKY_F = `precision highp float; in vec2 vP; out vec4 oC; uniform vec3 uF, uRt, uUp, uSkyA, uSkyB, uSun; uniform float uTan, uAsp, uT;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); } float n(vec2 p){ vec2 i = floor(p), f = p - i; f = f*f*(3.-2.*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
void main(){ vec3 d = normalize(uF + uRt * vP.x * uTan * uAsp + uUp * vP.y * uTan); vec3 c = mix(uSkyB, uSkyA, smoothstep(-.02, .55, d.y)); if (d.y > .02 && uSkyA.b > .5) { vec2 p = d.xz / (d.y + .12) * 1.1 + uT * .006; float k = n(p) * .55 + n(p * 2.3) * .3 + n(p * 5.1) * .15; c = mix(c, vec3(1.), smoothstep(.52, .8, k) * .75 * smoothstep(.02, .25, d.y)); c += vec3(1., .92, .7) * pow(max(dot(d, uSun), 0.), 700.); } if (d.y < 0.) c = mix(c, uSkyB * .8, smoothstep(0., -.4, d.y)); oC = vec4(c, 1.); }`;

  function Engine(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' }); if (!gl) throw new Error('this browser has no WebGL 2');
    this.gl = gl; this.cv = canvas; const E = this;
    const prog = (v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const o = gl.createShader(t); gl.shaderSource(o, '#version 300 es\n' + s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('shader: ' + gl.getShaderInfoLog(o)); gl.attachShader(p, o); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('link: ' + gl.getProgramInfoLog(p)); const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); } return { p, u }; };
    const SF = 'precision mediump float; void main(){}', PRE = 'precision highp float; precision highp int;\n';
    this.P = {}; const pair = k => { const l = k === 'log', d = l ? '#define LOGD\n' : '', z = l ? 'gl_Position.z = 0.;' : ''; this.P[k] = { s: prog(PRE + VS_STATIC.replaceAll('ZFIX', z), d + FRAG), i: prog(PRE + VS_INST.replace('ZFIX', z), d + FRAG), c: prog(PRE + VS_CITY.replace('ZFIX', z), d + FRAG) }; };
    this.pair = k => this.P[k] || (pair(k), this.P[k]); this.pair('std');
    const cl = 'gl_Position.z = clamp(gl_Position.z, -1., 1.);'; this.P.sh = { s: prog(PRE + VS_STATIC.replaceAll('ZFIX', cl), SF), i: prog(PRE + VS_INST.replace('ZFIX', cl), SF), c: prog(PRE + VS_CITY.replace('ZFIX', cl), SF) }; this.sky = prog(SKY_V, SKY_F); this.skyVAO = gl.createVertexArray();
    // the shapes people are made of
    const shape = pts => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW); const vao = gl.createVertexArray(), ib = gl.createBuffer(); gl.bindVertexArray(vao); for (const [l, o] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, o); } gl.bindBuffer(gl.ARRAY_BUFFER, ib); [[3, 3, 0], [4, 3, 12], [5, 3, 24], [6, 3, 36], [7, 4, 48], [8, 1, 64]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 68, o); gl.vertexAttribDivisor(l, 1); }); gl.bindVertexArray(null); return { b, vao, ib, n: pts.length / 6, a: new Float32Array(17 * 256), c: 0 }; };
    const sphere = (S, R) => { const o = [], P = (i, j) => { const t = j / R * Math.PI, a = i / S * Math.PI * 2, x = Math.sin(t) * Math.cos(a), y = Math.cos(t), z = Math.sin(t) * Math.sin(a); o.push(x, y, z, x, y, z); }; for (let j = 0; j < R; j++) for (let i = 0; i < S; i++) { P(i, j); P(i + 1, j); P(i + 1, j + 1); P(i, j); P(i + 1, j + 1); P(i, j + 1); } return o; };
    const tube = S => { const o = []; for (let i = 0; i < S; i++) { const a = i / S * Math.PI * 2, b = (i + 1) / S * Math.PI * 2, A = [Math.cos(a), Math.sin(a)], B = [Math.cos(b), Math.sin(b)], q = (p, y) => o.push(p[0], y, p[1], p[0], 0, p[1]); q(B, 0); q(A, 0); q(A, 1); q(B, 0); q(A, 1); q(B, 1); o.push(0, 1, 0, 0, 1, 0, B[0], 1, B[1], 0, 1, 0, A[0], 1, A[1], 0, 1, 0, 0, 0, 0, 0, -1, 0, A[0], 0, A[1], 0, -1, 0, B[0], 0, B[1], 0, -1, 0); } return o; };
    const disc = () => [-1, 0, -1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, -1, 0, 1, 0, -1, 0, -1, 0, 1, 0, -1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0];
    this.S = { ball: shape(sphere(16, 11)), tube: shape(tube(14)), disc: shape(disc()) }; const S = this.S;
    const put = (s, X, Y, Z, O, c, m, t) => { if ((s.c + 1) * 17 > s.a.length) { const o = s.a; s.a = new Float32Array(o.length * 2); s.a.set(o); } const a = s.a; let i = s.c++ * 17; a[i++] = X[0]; a[i++] = X[1]; a[i++] = X[2]; a[i++] = Y[0]; a[i++] = Y[1]; a[i++] = Y[2]; a[i++] = Z[0]; a[i++] = Z[1]; a[i++] = Z[2]; a[i++] = O[0]; a[i++] = O[1]; a[i++] = O[2]; a[i++] = c[0]; a[i++] = c[1]; a[i++] = c[2]; a[i++] = m; a[i] = t; };
    const sc = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
    this.draw = {
      ball: (F, x, y, z, rx, ry, rz, c, m) => put(S.ball, sc(F.x, rx * F.k), sc(F.y, ry * F.k), sc(F.z, rz * F.k), F.p(x, y, z), c, m, 1),
      tube: (F, a, b, r0, r1, c, m, fl) => { const A = F.p(a[0], a[1], a[2]), B = F.p(b[0], b[1], b[2]), Y = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], l = Math.hypot(Y[0], Y[1], Y[2]) || 1e-12; let u = F.x, d = (u[0] * Y[0] + u[1] * Y[1] + u[2] * Y[2]) / l; if (Math.abs(d) > 0.95) { u = F.z; d = (u[0] * Y[0] + u[1] * Y[1] + u[2] * Y[2]) / l; } let U = [0, 1, 2].map(i => u[i] - Y[i] / l * d); const q = Math.hypot(U[0], U[1], U[2]) || 1; U = sc(U, 1 / q); const V = [(U[1] * Y[2] - U[2] * Y[1]) / l, (U[2] * Y[0] - U[0] * Y[2]) / l, (U[0] * Y[1] - U[1] * Y[0]) / l], k = r0 * F.k; put(S.tube, sc(U, k), Y, sc(V, k * (fl || 1)), A, c, m, r1 / r0); },
      disc: (o, r, c, m) => put(S.disc, [r, 0, 0], [0, r, 0], [0, 0, r], o, c, m, 1),
      spike: (o, up, r, c, m, t) => put(S.tube, [r, 0, 0], up, [0, 0, r], o, c, m, t), blob: (o, r, c, m) => put(S.ball, [r, 0, 0], [0, r * 0.75, 0], [0, 0, r], o, c, m, 1),
    };
    { const o = [], q = (n, a, b, c, d) => { for (const p of [a, b, c, a, c, d]) o.push(p[0], p[1], p[2], n[0], n[1], n[2]); }, h = 0.5; q([0, 1, 0], [-h, 1, h], [h, 1, h], [h, 1, -h], [-h, 1, -h]); q([0, 0, 1], [-h, 0, h], [h, 0, h], [h, 1, h], [-h, 1, h]); q([0, 0, -1], [h, 0, -h], [-h, 0, -h], [-h, 1, -h], [h, 1, -h]); q([1, 0, 0], [h, 0, h], [h, 0, -h], [h, 1, -h], [h, 1, h]); q([-1, 0, 0], [-h, 0, -h], [-h, 0, h], [-h, 1, h], [-h, 1, -h]); this.cube = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.cube); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(o), gl.STATIC_DRAW); }
    // the shadow picture
    this.sm = 2048; this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.sm, this.sm); for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
    this.fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.tex, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.scene = null;
  }
  Engine.prototype.vbo = function (M) { const gl = this.gl; if (!M || !M.n) return null; const b = gl.createBuffer(), vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, M.data(), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, 20, 12); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 20, 16); gl.bindVertexArray(null); return { b, vao, n: M.n }; };
  Engine.prototype.drop = function (v) { if (v) { this.gl.deleteBuffer(v.b); this.gl.deleteVertexArray(v.vao); } };
  Engine.prototype.city = function (c, level) {   // the buildings of a city at one level of detail, made when first needed
    if (c.lv[level]) return c.lv[level]; const gl = this.gl, L = c.list(level), d = L.data, b = gl.createBuffer(), vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.cube); for (const [l, o] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, o); }
    gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); for (const [l, o] of [[3, 0], [4, 16]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, o); gl.vertexAttribDivisor(l, 1); } gl.bindVertexArray(null); return c.lv[level] = { b, vao, n: d.length / 8, parts: L.parts };
  };
  Engine.prototype.setScene = function (s) { if (this.scene && this.scene.free) this.scene.free(); if (this.scene) for (const c of this.scene.cities || []) { for (const k in c.lv) this.drop(c.lv[k]); c.lv = {}; this.drop(c.v); c.v = null; } if (this.scene) for (const c of this.scene.chunks) { this.drop(c.v); this.drop(c.w); this.drop(c.g); c.v = c.w = c.g = null; c.built = false; } for (const l of this.lids || []) this.drop(l.v); this.lids = []; this.scene = s; if (s && s.indoor && s.m.hgt) { const m = s.m, ts = s.ts, by = {}; for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w;) { const h = m.hgt[y * m.w + x]; let n = 1; while (x + n < m.w && m.hgt[y * m.w + x + n] === h) n++; if (h) { const M = by[h] || (by[h] = new Mesh()), a = x * ts, b = (x + n) * ts, c = y * ts, d = c + ts; M.quad([a, 0, c], [b, 0, c], [b, 0, d], [a, 0, d], [236, 236, 232], MAT.ceiling); } x += n; } for (const h in by) this.lids.push({ h: +h * ts, v: this.vbo(by[h]) }); } else if (s && s.indoor) { const M = new Mesh(), W = s.m.w * s.ts, H = s.m.h * s.ts; M.quad([0, 0, 0], [W, 0, 0], [W, 0, H], [0, 0, H], [236, 236, 232], MAT.ceiling); this.lids.push({ h: s.wallH, v: this.vbo(M) }); } };
  Engine.prototype.ready = function (x, z, ms) {   // build the chunks nearest the player first, a few milliseconds a frame
    const s = this.scene; if (!s) return true; const t0 = performance.now(), w = CH * s.ts / 2, left = s.chunks.filter(c => !c.built); if (!left.length) return true; if (s.near) { for (const c of left) c.far = s.near(c); left.sort((a, b) => a.far - b.far); } else left.sort((a, b) => Math.hypot(a.x + w - x, a.z + w - z) - Math.hypot(b.x + w - x, b.z + w - z));
    for (const c of left) { s.build(c); c.v = this.vbo(c.mesh); c.w = this.vbo(c.water); c.g = this.vbo(c.glass); c.mesh = c.water = c.glass = null; c.built = true; if (performance.now() - t0 > ms) break; } return left.every(c => c.built);
  };
  Engine.prototype.lose = function () { const gl = this.gl; try { this.setScene(null); const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } catch (e) {} };
  const mat4 = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const SUN = norm([0.42, 0.8, 0.45]), SUNX = norm(cross([0, 1, 0], SUN)), SUNY = cross(SUN, SUNX);
  // v: {cam, focus (world, doubles), yaw, pitch, h (body height), fov, room, shadows, cut, t, first}
  Engine.prototype.frame = function (v) {
    const gl = this.gl, s = this.scene, W = this.cv.width, H = this.cv.height, cam = v.cam, fo = v.focus; if (!s || gl.isContextLost()) return;
    const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch), f = [sy * cp, -sp, -cy * cp], rt = [cy, 0, sy], up = cross(rt, f), tan = Math.tan(v.fov / 2), asp = W / H, log = v.h < 0.35 * s.ts, near = v.h * (log ? 0.03 : 0.06), far = Math.hypot(s.w || s.m.w, s.h || s.m.h) * s.ts * 1.6 + 60 * s.ts + 60 * v.h;
    const VM = [rt[0], up[0], -f[0], 0, rt[1], up[1], -f[1], 0, rt[2], up[2], -f[2], 0, 0, 0, 0, 1], PM = [1 / (tan * asp), 0, 0, 0, 0, 1 / tan, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, -2 * far * near / (far - near), 0], VP = mat4(PM, VM); this.VP = VP; this.view = { f, rt, up, tan, asp, W, H, cam };
    const inn = s.indoor && !s.open, rel = [cam[0] - fo[0], cam[1] - fo[1], cam[2] - fo[2]], out = s.m.theme === 'vents', skyA = inn ? [0.1, 0.11, 0.14] : [0.36, 0.6, 0.92], skyB = inn ? [0.15, 0.16, 0.19] : [0.78, 0.87, 0.95], amb = out ? [0.4, 0.43, 0.5] : inn ? [0.72, 0.7, 0.68] : [0.5, 0.57, 0.68], sun = out ? [0.35, 0.36, 0.4] : inn ? [0.52, 0.49, 0.44] : [1.12, 1.03, 0.86];
    for (const k in this.S) { const q = this.S[k]; gl.bindBuffer(gl.ARRAY_BUFFER, q.ib); gl.bufferData(gl.ARRAY_BUFFER, q.a.subarray(0, Math.max(17, q.c * 17)), gl.DYNAMIC_DRAW); }
    const w = CH * s.ts, near2 = (c, r) => { const x = Math.max(c.x - fo[0], fo[0] - c.x - w, 0), z = Math.max(c.z - fo[2], fo[2] - c.z - w, 0); return Math.hypot(x, z) < r; };
    const seen = c => { const m = w * 0.5, X = c.x + m - cam[0], Z = c.z + m - cam[2], r = m * 1.5 + 5 * s.ts + (s.reach || 0), Y = -cam[1], d = X * f[0] + Y * f[1] + Z * f[2]; if (d < -r) return false; const a = X * rt[0] + Z * rt[2], b = X * up[0] + Y * up[1] + Z * up[2], ka = Math.hypot(1, tan * asp), kb = Math.hypot(1, tan); return (Math.abs(a) - d * tan * asp) / ka < r && (Math.abs(b) - d * tan) / kb < r; };
    const st = (P, c, b) => { gl.uniform3f(P.u.uOrg, c.x - b[0], -b[1], c.z - b[2]); if (P.u.uQ) gl.uniform2f(P.u.uQ, c.cx, c.cy); };
    // cities in view, each at the coarsest pattern that still looks like single buildings on screen
    const towns = []; for (const c of s.cities) { const X = c.x - cam[0], Y = c.y - cam[1], Z = c.z - cam[2], r = c.R + c.top * 0.5, d = X * f[0] + (Y + c.top * 0.4) * f[1] + Z * f[2], D = Math.max(Math.hypot(X, Y, Z) - c.R, Math.abs(Y) * 0.6, v.h), px = H / (2 * tan * D); if (d < -r || c.R * px < 0.7) continue; const a = X * rt[0] + Z * rt[2]; if (Math.abs(a) > (d + r) * tan * asp * 1.1 + r * 1.3) continue; let l = 0; while (l < 3 && c.p * Math.pow(2, l) * px < 1.05) l++; if (!c.v) c.v = this.vbo(c.base()); towns.push([c, this.city(c, l)]); }
    const drawTowns = (P, b, body) => { for (const [c, q] of towns) { gl.uniform3f(P.u.uOrg, c.x - b[0], c.y + c.lift - b[1], c.z - b[2]); if (body && P.u.uBody) gl.uniform1f(P.u.uBody, c.h); gl.bindVertexArray(q.vao); gl.bindBuffer(gl.ARRAY_BUFFER, q.b); for (const [i0, n, cx2, cz2, r] of q.parts) { if (!n) continue; if (b === cam) { const X = c.x + cx2 - cam[0], Y = c.y - cam[1], Z = c.z + cz2 - cam[2], d = X * f[0] + Y * f[1] + Z * f[2]; if (d < -r || (Math.abs(X * rt[0] + Z * rt[2]) - d * tan * asp) / Math.hypot(1, tan * asp) > r) continue; } gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, i0 * 32); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 32, i0 * 32 + 16); gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, n); this.built += n; } } }; this.built = 0;
    const drawBase = (P, b) => { for (const [c] of towns) if (c.v) { gl.uniform3f(P.u.uOrg, c.x - b[0], c.y - b[1], c.z - b[2]); if (P.u.uQ) gl.uniform2f(P.u.uQ, 0, 0); gl.bindVertexArray(c.v.vao); gl.drawArrays(gl.TRIANGLES, 0, c.v.n); } };
    const parts = s.solid ? s.parts(cam) : [], chunks = s.solid ? [] : s.chunks, solids = (P, off, all) => { gl.uniform1f(P.u.uSolid, 1); for (const q of parts) { const o = q.o; if (all) { if (q.fine) continue; } else { const d = o[0] * f[0] + o[1] * f[1] + o[2] * f[2]; if (d < -q.r || (Math.abs(o[0] * rt[0] + o[2] * rt[2]) - d * tan * asp) / Math.hypot(1, tan * asp) > q.r || (Math.abs(o[0] * up[0] + o[1] * up[1] + o[2] * up[2]) - d * tan) / Math.hypot(1, tan) > q.r) continue; } gl.uniformMatrix3fv(P.u.uRot, false, q.m); gl.uniform3f(P.u.uOrg, o[0] + off[0], o[1] + off[1], o[2] + off[2]); if (P.u.uBK) { gl.uniform1f(P.u.uBK, q.k); gl.uniform3fv(P.u.uBO, q.b); gl.uniform1f(P.u.uHole, q.hole); } gl.bindVertexArray(q.v.vao); gl.drawArrays(gl.TRIANGLES, 0, q.v.n); } gl.uniform1f(P.u.uSolid, 0); if (P.u.uBK) gl.uniform1f(P.u.uBK, 0); };
    let SM = null; gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.depthMask(true);
    if (v.shadows) {   // the sun's view, centred on the focus. For tiny eyes the ground itself is left out: it is too coarse there to shade itself
      const R = v.shadowR, dz = R * 3; SM = new Float32Array([SUNX[0] / R, SUNY[0] / R, -SUN[0] / dz, 0, SUNX[1] / R, SUNY[1] / R, -SUN[1] / dz, 0, SUNX[2] / R, SUNY[2] / R, -SUN[2] / dz, 0, 0, 0, 0, 1]); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.viewport(0, 0, this.sm, this.sm); gl.clear(gl.DEPTH_BUFFER_BIT);
      const A = this.P.sh.s; gl.useProgram(A.p); gl.uniformMatrix4fv(A.u.uVP, false, SM); gl.uniform1f(A.u.uT, v.t); gl.uniform1f(A.u.uTs, s.ts); if (parts.length && R > 0.1 * s.K) solids(A, rel, true); if (R > 0.2 * s.ts) for (const c of chunks) if (c.v && near2(c, R * 1.4 + 4 * s.ts)) { st(A, c, fo); gl.bindVertexArray(c.v.vao); gl.drawArrays(gl.TRIANGLES, 0, c.v.n); }
      if (towns.length) { const Q = this.P.sh.c; gl.useProgram(Q.p); gl.uniformMatrix4fv(Q.u.uVP, false, SM); drawTowns(Q, fo, 1); }
      const B = this.P.sh.i, T = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, rel[0], rel[1], rel[2], 1]); gl.useProgram(B.p); gl.uniformMatrix4fv(B.u.uVP, false, mat4(SM, T)); for (const k of ['ball', 'tube']) { const q = this.S[k]; if (q.c) { gl.bindVertexArray(q.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, q.n, q.c); } } gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, W, H); gl.clear(gl.DEPTH_BUFFER_BIT); gl.disable(gl.DEPTH_TEST); gl.useProgram(this.sky.p); { const u = this.sky.u; gl.uniform3fv(u.uF, f); gl.uniform3fv(u.uRt, rt); gl.uniform3fv(u.uUp, up); gl.uniform3fv(u.uSkyA, skyA); gl.uniform3fv(u.uSkyB, skyB); gl.uniform3fv(u.uSun, SUN); gl.uniform1f(u.uTan, tan); gl.uniform1f(u.uAsp, asp); gl.uniform1f(u.uT, v.t); gl.bindVertexArray(this.skyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); } gl.enable(gl.DEPTH_TEST);
    const gl9 = Math.log(0.09 * v.h) / Math.log(9), g0 = Math.floor(gl9), gf = gl9 - g0, G = [1 - gf, 1, 1, gf].map((k, i) => { const c = Math.pow(9, g0 + i); return [((cam[0] / c) % 256 + 256) % 256, ((cam[2] / c) % 256 + 256) % 256, c, k]; }), pr = this.pair(log ? 'log' : 'std');
    const common = (P, inst) => { const u = P.u; gl.useProgram(P.p); gl.uniformMatrix4fv(u.uVP, false, VP); gl.uniform3fv(u.uSun, SUN); gl.uniform3fv(u.uSkyA, skyA); gl.uniform3fv(u.uSkyB, skyB); gl.uniform3fv(u.uSunC, sun); gl.uniform3fv(u.uAmb, amb); gl.uniform3fv(u.uCam, rel); gl.uniform1f(u.uT, v.t); gl.uniform1f(u.uTs, s.ts); gl.uniform1f(u.uH, v.h); gl.uniform1f(u.uHaze, v.haze || Math.min(v.h * 30, 5e4)); gl.uniform1f(u.uCut, v.cut || 0); gl.uniform1f(u.uSlice, v.slice || 0); gl.uniform2f(u.uFwd, sy, -cy); gl.uniform1f(u.uShadow, v.shadows ? 1 : 0); gl.uniform1f(u.uFar, far); gl.uniform1f(u.uNear, near); gl.uniform1f(u.uInst, inst); gl.uniform1f(u.uRoomOn, v.room ? 1 : 0); if (v.room) gl.uniform4f(u.uRoom, v.room[0] - fo[0], v.room[1] - fo[2], v.room[2] - fo[0], v.room[3] - fo[2]); gl.uniform4fv(u.uG0, G[0]); gl.uniform4fv(u.uG1, G[1]); gl.uniform4fv(u.uG2, G[2]); gl.uniform4fv(u.uG3, G[3]); if (SM) gl.uniformMatrix4fv(u.uSM, false, SM); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(u.uSh, 0); };
    common(pr.i, 1); for (const k of ['ball', 'tube']) { const q = this.S[k]; if (q.c) { gl.bindVertexArray(q.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, q.n, q.c); } }
    common(pr.s, 0); let n = 0; if (parts.length) solids(pr.s, [0, 0, 0], false); for (const c of chunks) { if (!c.built || !seen(c)) continue; st(pr.s, c, cam); for (const o of [c.v, c.w]) if (o) { gl.bindVertexArray(o.vao); gl.drawArrays(gl.TRIANGLES, 0, o.n); n += o.n; } } this.tris = n / 3; drawBase(pr.s, cam); if (towns.length) { common(pr.c, 0); gl.uniform1f(pr.c.u.uCut, v.h < s.ts * 0.05 ? 0 : v.cut || 0); this.built = 0; drawTowns(pr.c, cam, 1); common(pr.s, 0); }
    for (const l of this.lids) if (cam[1] < l.h && l.v) { gl.uniform1f(pr.s.u.uCut, 0); if (pr.s.u.uQ) gl.uniform2f(pr.s.u.uQ, 0, 0); gl.uniform3f(pr.s.u.uOrg, -cam[0], l.h - 0.02 * s.ts - cam[1], -cam[2]); gl.bindVertexArray(l.v.vao); gl.drawArrays(gl.TRIANGLES, 0, l.v.n); }
    { let on = false; for (const c of chunks) if (c.g && seen(c)) { if (!on) { on = true; common(pr.s, 0); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); } st(pr.s, c, cam); gl.bindVertexArray(c.g.vao); gl.drawArrays(gl.TRIANGLES, 0, c.g.n); } if (on) { gl.depthMask(true); gl.disable(gl.BLEND); } }
    const d = this.S.disc; if (d.c) { common(pr.i, 1); gl.uniform1f(pr.i.u.uShadow, 1); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.bindVertexArray(d.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, d.n, d.c); gl.depthMask(true); gl.disable(gl.BLEND); }
    gl.bindVertexArray(null);
  };
  Engine.prototype.begin = function () { for (const k in this.S) this.S[k].c = 0; };
  Engine.prototype.project = function (x, y, z) { const q = this.view; if (!q) return null; const X = x - q.cam[0], Y = y - q.cam[1], Z = z - q.cam[2], d = X * q.f[0] + Y * q.f[1] + Z * q.f[2]; if (d <= 0) return null; return { x: (0.5 + (X * q.rt[0] + Z * q.rt[2]) / (d * q.tan * q.asp) / 2) * q.W, y: (0.5 - (X * q.up[0] + Y * q.up[1] + Z * q.up[2]) / (d * q.tan) / 2) * q.H, d, k: q.H / (2 * q.tan * d) }; };

  // ---------- the view: camera, people, labels ----------
  const DEF = { mode: 'follow', shadows: true, names: true, sharp: 1 }, set = Object.assign({}, DEF);
  const C = { yaw: 0, pitch: 0.5, dist: 6, h: 40, focus: null, fx: 0, fy: 0, fz: 0, snap: true }, A = {};   // camera; A: how each person stands right now
  let eng = null, cv = null, ov = null, stage = null, pick = null, picked = null, pickSig = '', shown = [], sceneOf = null, sceneKey = '', sc3 = null, last = 0, clock = 0, ro = null, turn = 0;
  const el = (t, css, tx) => { const e = document.createElement(t); e.style.cssText = css; if (tx) e.textContent = tx; return e; };
  const can = m => !!(m && (m.grid || m.big));
  const townsOf = m => citiesHere().filter(c => !(m.crown && Math.hypot(c.x - m.crown.x, c.y - m.crown.y) < m.crown.r)).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, 60).map(c => ({ x: c.x, y: c.y, pop: c.pop, band: c.band, k: hash(String(c.id)) % 997 }));
  // Walking: forward is where the camera looks. The map's own step calls this for you while the 3D view is on.
  function heading() {
    let f = (S.keys.w || S.keys.arrowup ? 1 : 0) - (S.keys.s || S.keys.arrowdown ? 1 : 0), r = (S.keys.d || S.keys.arrowright ? 1 : 0) - (S.keys.a || S.keys.arrowleft ? 1 : 0); const l = Math.hypot(f, r); if (!l) return null;
    f /= l; r /= l; return [Math.sin(C.yaw) * f + Math.cos(C.yaw) * r, -Math.cos(C.yaw) * f + Math.sin(C.yaw) * r];
  }
  function stops(m, x, y) { if (m.big || m.host) { const t = tileAtM(m, x, y); return !t || t === 'bodyedge' || t === 'clawtile'; } const s = sOf(S.myBand), h = 40 * s, c = sc3 && sc3.m === m && sc3.cities.length ? sc3.cityAt(x, y) : null; return c && h < c.p * 0.6 ? c.at(x, y, h * 0.16) > h * 0.4 : blockedFor(S.myBand, x, y); }
  function walk(dt, part) {   // one part of this frame's way; true when you moved
    const d = heading(); if (!d || S.deaths[S.me]) return false; const m = S.map; if (m.solid3) { if (!sc3 || !sc3.solid || sc3.m !== m) return false; S.dir = Math.abs(d[0]) > Math.abs(d[1]) ? (d[0] < 0 ? 1 : 2) : d[1] < 0 ? 3 : 0; if (S.px !== sc3.lx || S.py !== sc3.ly) sc3.place(S.px, S.py); return sc3.walk(d, 1.6 * sOn(m, S.myBand) * dt * S.frames / sc3.K); }
    const ts = TSZ(m), s = sOf(S.myBand), t = tileAtM(m, S.px, S.py), wet = t && WATERY[t] && s < 3 ? 0.55 : 1, sec = S.frames / 60, pad = m.big || s / (ts / TILE) >= 3 ? 0 : Math.min(5 * s, 0.3 * ts), x0 = S.px, y0 = S.py;
    let go = 1.6 * s * dt * S.frames * wet; if (!m.big) go = Math.min(go, 18 * ts * Math.max(1, s / (ts / TILE)) * sec * part); const town = sc3 && sc3.m === m && 40 * s < ts * 0.05 ? sc3.cityAt(S.px, S.py) : null, slow = town && 40 * s < town.p * 0.6; if (slow) go = Math.min(go, town.p * 9 * sec * part);   // in a city time runs only so fast that you still see its streets
    const ok = (x, z) => { const a = x !== S.px ? [Math.sign(x - S.px), 0] : [0, Math.sign(z - S.py)]; for (const k of [-0.7, 0, 0.7]) if (stops(m, x + a[0] * pad + (a[0] ? 0 : k * pad), z + a[1] * pad + (a[1] ? 0 : k * pad))) return false; return true; };
    for (let n = Math.ceil(go / (slow ? Math.min(0.25 * ts, town.p * 0.12) : m.big ? Math.max(0.25 * ts, go / 40) : 0.25 * ts)), i = 0; i < n; i++) { const q = go / n, X = S.px + d[0] * q, Z = S.py + d[1] * q, free = stops(m, S.px, S.py); if (d[0] && (free || ok(X, S.py))) S.px = X; if (d[1] && (free || ok(S.px, Z))) S.py = Z; }
    S.dir = Math.abs(d[0]) > Math.abs(d[1]) ? (d[0] < 0 ? 1 : 2) : d[1] < 0 ? 3 : 0; return S.px !== x0 || S.py !== y0;
  }
  function stand3(n, x, z, pose, me, dt) {   // smooth position, heading and stride of someone
    const s = 40 * sOn(S.map, S.cast[n].band), a = A[n] || (A[n] = { x, z, yaw: me ? Math.PI - C.yaw : Math.PI * (hash(n) % 100) / 50, phase: 0, go: 0, y: null }), far = Math.hypot(x - a.x, z - a.z); let vx = x - a.x, vz = z - a.z;
    if (far > s * 12 && !(me && warp() > 1) || a.map !== S.map) { a.x = x; a.z = z; vx = vz = 0; a.y = null; a.map = S.map; } else { const k = me ? 1 : 1 - Math.exp(-dt * 14); a.x += vx * k; a.z += vz * k; vx *= k; vz *= k; }
    const v = Math.hypot(vx, vz) / Math.max(dt, 1e-3) / s; a.v = (a.v || 0) + (v - (a.v || 0)) * (1 - Math.exp(-dt * 9)); if (v > 0.12) { const y = Math.atan2(vx, vz); let d = (y - a.yaw + Math.PI) % (Math.PI * 2); if (d < 0) d += Math.PI * 2; a.yaw += (d - Math.PI) * (1 - Math.exp(-dt * 11)); }
    a.go += ((v > 0.12 ? Math.min(1, 0.45 + v * 0.22) : 0) - a.go) * (1 - Math.exp(-dt * 10)); a.phase += dt * Math.min(16, 3.4 + v * 2.3) * (a.go > 0.03 ? 1 : 0);
    const g = sc3.ground(a.x, a.z), lv = sc3.level, dep = lv - g; const bd = pose === 'lie' ? bedUnder(n, a.x, a.z) : null, seat = pose === 'sit' && !sc3.body ? seatUnder(S.map, a.x, a.z, s) : 0; let y = g + (bd ? bd.top : seat), ps = pose === 'sit' || pose === 'squat' || pose === 'lie' ? pose : 'stand'; if (dep > 0 && s < dep * 1.45) { ps = 'swim'; y = lv - 0.6 * s; } a.y = a.y === null || Math.abs(a.y - y) > s ? y : a.y + (y - a.y) * (1 - Math.exp(-dt * 12)); a.ps = ps; a.s = s; if (bd) { a.yaw = 0; a.y = y; } const w = picked === n && a.go < 0.05 && A[S.me]; if (w) { let d = (Math.atan2(w.x - a.x, w.z - a.z) - a.yaw + Math.PI) % (Math.PI * 2); if (d < 0) d += Math.PI * 2; a.yaw += (d - Math.PI) * (1 - Math.exp(-dt * 5)); } return a;
  }
  const COVER = [{ on: /^(grass|flower|tree|field|forest|bench)$/, r: 0.07, up: 2.1, gap: 0.62, c: [86, 34, 33] }, { on: /^carpet$/, r: 0.02, up: 0.16, gap: 0.062, c: null }, { on: /^(sand|dune|wetsand|path|beachgrass|shell|mud|towel)$/, r: 0.0105, gap: 0.03, c: [38, 44, 66] }, { on: /./, r: 0.05, gap: 0.75, c: [32, 12, 46] }, { on: /./, r: 0.009, gap: 0.11, c: [30, 12, 52] }, { on: /./, r: 0.0016, gap: 0.018, c: [210, 10, 58] }, { on: /./, r: 0.0003, gap: 0.0032, c: [34, 14, 56] }, { on: /./, r: 0.00006, gap: 0.0006, c: [200, 12, 60] }];
  function cover(h, x, z, cam) {
    for (const q of COVER) { const size = (q.up || q.r * 2) / h; if (size < 0.03 || size > 60) continue; const n = 13, fade = smooth(0.03, 0.07, size) * (1 - smooth(35, 60, size)) * (1 - smooth(0.13, 0.26, h / (n * q.gap))), i0 = Math.floor(x / q.gap), j0 = Math.floor(z / q.gap), seed = Math.round(q.r * 1e6);
      for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const I = i0 + i, J = j0 + j, a = hsh(I, J, seed), b = hsh(I, J, seed + 1); if (!q.up && a > 0.62) continue; const X = (I + 0.15 + a * 0.7) * q.gap, Z = (J + 0.15 + b * 0.7) * q.gap, t = sc3.tileAt(X, Z); if (!t || WATERY[t] || (sc3.cities.length && sc3.cityAt(X, Z)) || !q.on.test(t) || (TH[t] || {}).solid && t !== 'tree') continue; if (Math.hypot(X - x, Z - z) < q.r + h * 0.35) continue; if (q.up && size > 0.8) { const cx = cam[0] - x, cz = cam[2] - z, cl = Math.hypot(cx, cz), u = cl ? ((X - x) * cx + (Z - z) * cz) / cl : 0; if (u > 0 && Math.abs((X - x) * cz - (Z - z) * cx) / (cl || 1) < q.r + h * 0.75) continue; }   // none between you and the camera
        const e = (1 - smooth(0.7, 1, Math.hypot(i, j) / n)) * fade; if (e <= 0) continue; const c = hsh(I, J, seed + 2), o = [X - cam[0], sc3.ground(X, Z) - cam[1], Z - cam[2]], cc = q.c ? hsl(q.c[0] + c * 18, q.c[1] + a * 14, q.c[2] + b * 16) : mul(rgb((S.map.pal && S.map.pal.carpet) || TH.carpet.base), 0.7 + c * 0.5);
        if (q.up) eng.draw.spike(o, [(a - 0.5) * q.up * 0.7, q.up * (0.5 + c * 0.7) * e, (b - 0.5) * q.up * 0.7], q.r, cc, MAT.leaf, q.c ? 0.08 : 0.8); else { const r = q.r * (0.6 + c * 0.9) * e; o[1] += r * 0.5; eng.draw.blob(o, r, cc, MAT.stone); } } }
  }
  const smooth = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  function labels(g, list, names, H, room, fp) {
    const W = ov.width, HH = ov.height, z = Math.max(1, HH / 460), m = S.map, ts = TSZ(m), tag = (t, x, y, bg, fg, f) => { g.font = (f || 11) * z + 'px sans-serif'; const w = g.measureText(t).width + 10 * z; x = Math.max(w / 2 + 2, Math.min(W - w / 2 - 2, x)); y = Math.max(26 * z, Math.min(HH - 12 * z, y)); g.fillStyle = bg; g.beginPath(); if (g.roundRect) g.roundRect(x - w / 2, y - 9 * z, w, 17 * z, 5 * z); else g.rect(x - w / 2, y - 9 * z, w, 17 * z); g.fill(); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, x, y); };
    if (set.names) {
      const used = []; if (sc3.solid) solidLabels(tag, H, used); else for (const l of m.links.concat(m.labels.filter(q => !/^to /.test(q.text)))) { if (l.kind === 'vent' && H > 0.9 * ts) continue; const x = (l.x + (l.w || 0) / 2) * ts, y = (l.y + (l.h || 0) / 2) * ts; if (room && (x < room[0] - ts || x > room[2] + ts || y < room[1] - ts || y > room[3] + ts)) continue; const q = eng.project(x, sc3.ground(x, y) + (l.kind ? 2.9 : 0.4) * ts, y); if (!q || q.x < 0 || q.x > W || q.y < 0 || q.y > HH || q.d > Math.max(46 * ts, H * 24) || used.some(u => Math.abs(u[0] - q.x) < 70 * z && Math.abs(u[1] - q.y) < 16 * z)) continue; used.push([q.x, q.y]); tag(l.label || l.text, q.x, q.y, l.kind ? 'rgba(140,98,10,0.88)' : 'rgba(20,24,30,0.55)', l.kind ? '#fff3cf' : '#e6ebf0', 10); }
      const put = []; for (const [n, a, px] of names) { const q = eng.project(a.x, a.y + a.s * (a.ps === 'lie' ? 0.35 : a.ps === 'sit' || a.ps === 'squat' ? 0.75 : 1.12), a.z), b = sOf(S.cast[n].band) / sOf(S.myBand); if (!q) continue; if (q.x < -40 || q.x > W + 40 || (q.y < 0 && a.s * q.k < HH * 0.5)) continue; const dead = S.deaths[n], t = dead ? firstOf(n) + ' (' + deathWord(dead) + ')' : n === S.me ? n + ' (you)' : n + (S.cast[n].band !== S.myBand ? ' - ' + S.cast[n].band : ''); if (px * HH < 5) { g.strokeStyle = '#ffd650'; g.lineWidth = 1.5 * z; g.beginPath(); g.arc(q.x, q.y, 6 * z, 0, 7); g.stroke(); } let ty = q.y - 12 * z; for (let i = 0; i < 6 && put.some(p => Math.abs(p[0] - q.x) < 88 * z && Math.abs(p[1] - ty) < 18 * z); i++) ty -= 18 * z; put.push([q.x, ty]); tag(t, q.x, ty, n === S.me ? 'rgba(70,56,8,0.82)' : 'rgba(12,16,24,0.74)', n === S.me ? '#ffe89a' : '#ffffff'); }
    }
    g.fillStyle = 'rgba(12,14,18,0.6)'; g.fillRect(0, 0, W, 19 * z); g.fillStyle = '#eef2f6'; g.font = 11 * z + 'px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText((m.plan ? planName(planZoneAt(m, S.px, S.py)) : m.name) + (m.floors > 1 ? ', floor ' + m.floor : '') + '   |   ' + (C.focus ? 'watching ' + C.focus : S.myBand + ' size') + (warp() > 1 ? '   |   time x' + warp().toLocaleString() : ''), 7 * z, 10 * z);
    if (S.atLink) tag('X: ' + S.atLink.label + (S.atLink.kind === 'vent' && !smallEnough(S.myBand) ? ' (too small for you)' : ''), W / 2, HH - 20 * z, 'rgba(255,214,80,0.95)', '#2a2106', 13);
  }
  function solidLabels(tag, H, used) {   // the places on someone's body, on the side you can see
    const W = ov.width, HH = ov.height, z = Math.max(1, HH / 460), cam = eng.view.cam, L = sc3.B.marks.map(k => [k.p, k.n, 0]); for (const l of S.map.links) if (l.x >= 0) { const p = sc3.find((l.x + l.w / 2) * TSZ(S.map), (l.y + l.h / 2) * TSZ(S.map)); if (p) L.unshift([p, l.label, 1]); }
    for (const [p, text, way] of L) { const a = sc3.at(p), o = [cam[0] - a[0], cam[1] - a[1], cam[2] - a[2]], d = Math.hypot(o[0], o[1], o[2]); if (d > Math.max(H * 40, sc3.K * 0.06, C.dist * H * 3) || d > sc3.K * 0.7) continue; const n = sdN(sc3.B.P, p[0], p[1], p[2], 0.002), R = sc3.R, q3 = [v3.dot(n, R[0]), v3.dot(n, R[1]), v3.dot(n, R[2])]; if (v3.dot(q3, o) < 0.12 * d) continue; const q = eng.project(a[0] + q3[0] * H * 0.4, a[1] + q3[1] * H * 0.4, a[2] + q3[2] * H * 0.4); if (!q || q.x < 0 || q.x > W || q.y < 24 * z || q.y > HH || used.some(u => Math.abs(u[0] - q.x) < 84 * z && Math.abs(u[1] - q.y) < 17 * z)) continue; used.push([q.x, q.y]); tag(text, q.x, q.y, way ? 'rgba(140,98,10,0.88)' : 'rgba(20,24,30,0.5)', way ? '#fff3cf' : '#e6ebf0', 10); if (used.length > 11) break; }
  }
  // people in the background, boats and rifts: simple shapes of the right size in the right spot
  function lookLocal(p) { if (p._c) return p._c; const c = { species: p.species, band: p.band, gender: p.gender, clothes: [p.top[1], p.bottom[1]], wear: {}, look: null, traits: [], lookText: '' }, L = lookFor(p.id, c); L.top = rgb(p.shirt); L.low = rgb(p.pants); L.fur = rgb(p.fur); Object.defineProperty(p, '_c', { value: L, enumerable: false }); return L; }
  function extras(cam, H, seen, dt) {
    const M0 = S.map; if (M0.crowd) { const cb = crowdBand(M0), s = 40 * sOf(cb), L = M0.crowd.map((p, i) => [p, i, Math.hypot(p.x - cam[0], p.y - cam[2])]).filter(q => !q[0].gone && q[2] < s * 90).sort((a, b) => a[2] - b[2]).slice(0, 60); for (const [p, i] of L) { const who = crowdPerson(M0, i), mv = !!(p.vx || p.vy), g = sc3.ground(p.x, p.y); if (mv) p.yaw3 = Math.atan2(p.vx, p.vy); p.ph3 = (p.ph3 || i) + (mv ? dt * 7 : 0); const a = p.yaw3 === undefined ? p.yaw3 = i * 2.4 : p.yaw3, F = new Fr([p.x - cam[0], g - cam[1], p.y - cam[2]], [Math.cos(a), 0, -Math.sin(a)], [0, 1, 0], [Math.sin(a), 0, Math.cos(a)], s), px = s / Math.max(1e-9, Math.hypot(F.o[0], F.o[1], F.o[2])); if (px < 0.006) continue; figure(eng, lookLocal(who), F, { pose: 'stand', phase: p.ph3, go: mv ? 0.6 : 0, t: clock, far: px < 0.07 }); eng.draw.disc([F.o[0], F.o[1] + 0.004 * s, F.o[2]], 0.24 * s, [0, 0, 0], MAT.disc); } }
    const m = S.map, near = (x, y, s) => Math.hypot(x - cam[0], y - cam[2]) < Math.max(s * 220, H * 60), at = (x, y, h, s, a) => new Fr([x - cam[0], h - cam[1], y - cam[2]], [Math.cos(a), 0, -Math.sin(a)], [0, 1, 0], [Math.sin(a), 0, Math.cos(a)], s);
    for (const l of localsHere()) { const p = l.p, s = 40 * sOf(p.band); if (!near(l.x, l.y, s) || !seen({ x: l.x, z: l.y, s })) continue; const o = l.o || (l.p._w || Object.defineProperty(l.p, '_w', { value: {}, enumerable: false }) && l.p._w), mv = !!(l.o && (l.o.vx || l.o.vy)), g = sc3.ground(l.x, l.y), dep = sc3.level - g, swim = dep > 0 && s < dep * 1.45, ps = swim ? 'swim' : /^(sit|squat|lie)$/.test(p.pose) ? p.pose : 'stand'; if (o.yaw3 === undefined) o.yaw3 = (hash(p.id) % 628) / 100; if (mv) o.yaw3 = Math.atan2(l.o.vx, l.o.vy); o.ph3 = (o.ph3 || hash(p.id) % 9) + (mv ? dt * 7 : 0);
      const F = at(l.x, l.y, swim ? sc3.level - 0.6 * s : g, s, o.yaw3), px = s / Math.max(1e-9, Math.hypot(F.o[0], F.o[1], F.o[2])); if (px < 0.004) continue; figure(eng, lookLocal(p), F, { pose: ps, phase: o.ph3, go: mv ? 0.6 : 0, t: clock, far: px < 0.07 }); if (!swim) eng.draw.disc([F.o[0], g - cam[1] + 0.004 * s, F.o[2]], 0.24 * s, [0, 0, 0], MAT.disc); }
    for (const b of boatsHere()) { if (b.gone) continue; const L = shipLen(b), W = shipWide(b) * 0.92, y = Math.max(sc3.level, sc3.ground(b.x, b.y)); if (!near(b.x, b.y, L * 0.4)) continue; const F = at(b.x, b.y, y + Math.sin(clock * 1.1 + (b.seed || 0) % 7) * W * 0.04, L, Math.cos(b.a) < 0 ? -Math.PI / 2 : Math.PI / 2), w = W / L, D = eng.draw;   // z is forward; like on the 2D map a ship lies east or west, so its sides are where you can board
      D.ball(F, 0, w * 0.12, 0, w * 0.5, w * 0.42, 0.5, [240, 238, 230], MAT.plain); D.ball(F, 0, 0, 0, w * 0.51, w * 0.26, 0.5, [35, 69, 111], MAT.plain);
      if (b.kind === 'cruise') { for (let i = 0; i < 4; i++) D.ball(F, 0, w * (0.55 + i * 0.26), -0.03, w * (0.42 - i * 0.05), w * 0.17, 0.36 - i * 0.05, i % 2 ? [205, 214, 226] : [250, 250, 248], MAT.plain); D.tube(F, [0, w * 1.4, -0.12], [0, w * 2, -0.14], w * 0.12, w * 0.12, [199, 71, 61], MAT.plain); }
      else { D.tube(F, [0, w * 0.3, 0.06], [0, 0.62, 0.06], 0.012, 0.008, [122, 88, 54], MAT.wood); D.ball(F, 0, 0.36, -0.05, 0.008, 0.2, 0.12, [246, 242, 228], MAT.plain); } }
    for (let p of portalsHere()) { if (sc3.solid) { const q = sc3.find(p.x, p.y); if (!q) continue; const a = sc3.at(q); p = Object.assign({}, p, { x: a[0], y: a[2] }); } const h = sc3.solid ? 64 * sOn(S.map, S.myBand) : ph(p), g = sc3.ground(p.x, p.y), F = at(p.x, p.y, g, h, -C.yaw), dev = /device|vendor/.test(p.kind); if (!near(p.x, p.y, h)) continue; const y = 0.62 + Math.sin(clock * 1.6) * 0.05; eng.draw.ball(F, 0, y, 0, 0.32, 0.5, 0.02, dev ? [255, 70, 60] : [255, 80, 180], MAT.glow); eng.draw.ball(F, 0, y, 0.012, 0.28, 0.46, 0.02, dev ? [10, 30, 100] : [60, 14, 96], MAT.plain); for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2 + clock * 1.2; eng.draw.ball(F, Math.cos(a) * 0.2, y + Math.sin(a) * 0.33, 0.034, 0.012, 0.012, 0.012, [255, 190, 230], MAT.glow); } }
    const now = Date.now(); S.fx = S.fx.filter(f => now - f.t0 < f.dur * 2.4); for (const f of S.fx) { if (f.map !== m.id || !/^(stomp|sit)$/.test(f.kind) || !S.cast[f.a]) continue; const q = f.at || posOf(f.b), p = (now - f.t0) / f.dur; if (!q || p < 0.55 || p > 1.4) continue; const s = 40 * sOf(S.cast[f.a].band), k = (p - 0.55) / 0.85; for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2, r = s * (0.12 + k * 0.4), x = q.x + Math.cos(a) * r, z = q.y + Math.sin(a) * r; eng.draw.blob([x - cam[0], sc3.ground(x, z) + s * 0.03 * (1 + k) - cam[1], z - cam[2]], s * 0.04 * (1 - k), [200, 190, 170], MAT.stone); } }   // dust where a foot came down
  }

  // Arrows at the edge for who and what is out of sight: people, the nearest settlements, rifts and the next cruise ship, with how far in your steps.
  function pointers(g) {
    if (sc3.solid) return;
    const W = ov.width, H = ov.height, z = Math.max(1, H / 460), step = 16 * sOf(S.myBand), far = o => Math.hypot(o.x - S.px, o.y - S.py), used = [], list = [], ship = cruiseNear(), me = S.cast[S.me];
    for (const c of citiesHere().sort((a, b) => far(a) - far(b)).slice(0, 4)) list.push([c, c.name, '#ffd36b', 1]); for (const p of portalsHere()) list.push([p, 'Rift', '#ff8fd6', 0]); if (ship) list.push([ship.b, 'Cruise ship', '#a9dcff', 1]);
    if (me) for (const n in S.npcPos) if (S.cast[n] && !S.npcPos[n].gone) list.push([S.npcPos[n], firstOf(n), '#ffffff', 0]);
    for (const [o, name, col, mark] of list) {
      const d = far(o), q = eng.project(o.x, sc3.ground(o.x, o.y), o.y), inside = q && q.x > 0 && q.x < W && q.y > 20 * z && q.y < H, lab = name + ' ' + (d / step >= 1e4 ? (d / step / 1000).toFixed(0) + 'k' : Math.round(d / step).toLocaleString()) + ' steps'; if (inside && !mark || d < step * 2) continue;
      let x, y; if (inside) { x = q.x; y = q.y - 16 * z; } else { const dx = (o.x - S.px) / d, dz = (o.y - S.py) / d, f = dx * Math.sin(C.yaw) - dz * Math.cos(C.yaw), r = dx * Math.cos(C.yaw) + dz * Math.sin(C.yaw), k = Math.min((W / 2 - 14 * z) / Math.max(1e-6, Math.abs(r)), (H / 2 - 30 * z) / Math.max(1e-6, Math.abs(f))); x = W / 2 + r * k; y = H / 2 - f * k;
        g.save(); g.translate(x, y); g.rotate(Math.atan2(-f, r)); g.fillStyle = col; g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = z; g.beginPath(); g.moveTo(9 * z, 0); g.lineTo(-6 * z, -7 * z); g.lineTo(-6 * z, 7 * z); g.closePath(); g.fill(); g.stroke(); g.restore(); x -= r * 34 * z; y += f * 16 * z; }
      g.font = 'bold ' + 10 * z + 'px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; const w = g.measureText(lab).width + 8 * z; x = Math.max(w / 2 + 2, Math.min(W - w / 2 - 2, x)); y = Math.max(30 * z, Math.min(H - 34 * z, y)); for (let i = 0; i < 6 && used.some(u => Math.abs(u[0] - x) < (u[2] + w) / 2 && Math.abs(u[1] - y) < 14 * z); i++) y += (y > H / 2 ? -14 : 14) * z; used.push([x, y, w]);
      g.fillStyle = 'rgba(10,14,20,0.78)'; g.fillRect(x - w / 2, y - 7 * z, w, 14 * z); g.fillStyle = col; g.fillText(lab, x, y);
    }
  }

  function frame(now) {
    const dt = Math.min(0.1, Math.max(0.001, (now - (last || now - 16)) / 1000)), m = S.map; last = now; clock += dt; if (turn) C.yaw += turn * dt * 1.9;
    const g = ov.getContext('2d'); g.clearRect(0, 0, ov.width, ov.height);
    if (!m || !S.loaded) { g.fillStyle = '#15171c'; g.fillRect(0, 0, ov.width, ov.height); g.fillStyle = '#dfe4ea'; g.font = Math.round(ov.height / 26) + 'px sans-serif'; g.textAlign = 'center'; g.fillText('Reading your game...', ov.width / 2, ov.height / 2); return; }
    if (eng.gl.isContextLost()) { g.fillStyle = '#15171c'; g.fillRect(0, 0, ov.width, ov.height); g.fillStyle = '#dfe4ea'; g.font = Math.round(ov.height / 26) + 'px sans-serif'; g.textAlign = 'center'; g.fillText('The graphics card dropped the picture. Close this window and open it again.', ov.width / 2, ov.height / 2); return; }
    const towns = m.host || m.city || m.ship ? [] : townsOf(m), key = portalsHere().length + '|' + (m.props ? m.props.length + (m.props.filter(p => p.k === 'bed').map(p => p.who + p.x)).join() : '') + '|' + (m.sig || '') + (m.fig && picImage(m.fig.pic) ? 'p' : '') + '|' + towns.map(t => [t.x, t.y, t.pop].join()).join(';'); if (m.solid3 && sc3 && sc3.solid && sc3.host === m.host && sceneOf !== m && sc3.K === 40 * sOf(S.cast[m.host].band) && sc3.sig === lookFor(m.host, S.cast[m.host]).sig + '|' + m.host) { sc3.m = sceneOf = m; sceneKey = key; } if (sceneOf !== m || sceneKey !== key) { const same3 = sceneOf === m; sceneOf = m; sceneKey = key; m.towns = towns; sc3 = m.solid3 ? new Giant3(m) : m.big || m.host ? new Body3(m) : new Scene3(m); eng.setScene(sc3); if (!same3) { for (const n in A) A[n].map = null; C.snap = true; } C.dist = Math.min(C.dist, maxD()); }
    if (sc3.solid) { if (S.px !== sc3.lx || S.py !== sc3.ly || sc3.tallWas !== sc3.tall()) { sc3.place(S.px, S.py); for (const n in A) A[n].map = null; } else sc3.lean(1 - Math.exp(-dt * 7)); } const PX = sc3.solid ? sc3.ox : S.px, PY = sc3.solid ? sc3.oz : S.py;
    const ts = sc3.ts, me = S.me && S.cast[S.me] ? S.me : null; eng.ready(C.fx || S.px, C.fz || S.py, C.snap ? 60 : sc3.solid ? ((sc3.made = (sc3.made || 0) + 1) < 25 ? 45 : 14) : 7);
    const poseOf = (n, p) => { const d = S.deaths[n], al = actLook(n); return d ? 'lie' : al ? al.pose : p; }, list = []; if (me) list.push([me, stand3(me, PX, PY, poseOf(me, S.moved ? 'walk' : S.myPose), true, dt)]);
    for (const n in S.npcPos) if (S.cast[n] && n !== me && !S.npcPos[n].gone) { let p = S.npcPos[n]; if (sc3.solid) { const q = sc3.find(p.x, p.y); if (!q) continue; const a = sc3.at(q); p = { x: a[0], y: a[2], pose: p.pose }; } list.push([n, stand3(n, p.x, p.y, poseOf(n, p.pose), false, dt)]); }
    if (C.focus && !list.some(q => q[0] === C.focus)) C.focus = null; const fn = C.focus || me, fa = fn ? A[fn] : { x: PX, z: PY, y: sc3.ground(PX, PY), s: 40, ps: 'stand' }, h = fa.s;
    // the camera
    const fp = set.mode === 'first' && !C.focus, k = C.snap ? 1 : 1 - Math.exp(-dt * 9), want = warp() > 1 ? Math.max(h, (fa.v || 0) * h / 4) : h, sm = C.snap ? 1 : 1 - Math.exp(-dt * (want > C.h ? 9 : 4)); C.h = Math.exp(Math.log(C.h) + (Math.log(want) - Math.log(C.h)) * sm);   // moving very fast lifts the view, so time running fast stays readable
    const H = C.h, eye = fa.ps === 'sit' || fa.ps === 'squat' ? 0.5 : fa.ps === 'lie' ? 0.16 : fa.ps === 'swim' ? 0.78 : 0.9, ty = fa.y + (fp ? eye : 0.62 * (eye / 0.9)) * H;
    C.fx += (fa.x - C.fx) * (fp ? 1 : k); C.fz += (fa.z - C.fz) * (fp ? 1 : k); C.fy += (ty - C.fy) * (fp ? Math.min(1, k * 2) : k); { const m1 = 0.22 * H, cl = (c, t) => Math.max(t - m1, Math.min(t + m1, c)); C.fx = cl(C.fx, fa.x); C.fz = cl(C.fz, fa.z); C.fy = cl(C.fy, ty); }   // never left behind
    C.snap = false; const D = fp ? 0 : (set.mode === 'above' ? Math.max(C.dist, 9) : C.dist) * H, pitch = set.mode === 'above' ? 1.12 : C.pitch, cp = Math.cos(pitch), cam = [C.fx - Math.sin(C.yaw) * cp * D, C.fy + Math.sin(pitch) * D, C.fz + Math.cos(C.yaw) * cp * D]; if (!fp) { const gy = sc3.solid ? -1e30 : Math.max(sc3.ground(cam[0], cam[2]), sc3.level) + 0.12 * H; if (cam[1] < gy) cam[1] = gy; if (sc3.solid) { cam[0] = C.fx - Math.sin(C.yaw) * cp * D; cam[1] = C.fy + Math.sin(pitch) * D; cam[2] = C.fz + Math.cos(C.yaw) * cp * D; const t = sc3.boom(C.fx, C.fy, C.fz, cam[0], cam[1], cam[2], H); cam[0] = C.fx + (cam[0] - C.fx) * t; cam[1] = C.fy + (cam[1] - C.fy) * t; cam[2] = C.fz + (cam[2] - C.fz) * t; } else if (sc3.body) for (let i = 1; i < 8; i++) { const u = i / 8, y = C.fy + (cam[1] - C.fy) * u, q = sc3.ground(C.fx + (cam[0] - C.fx) * u, C.fz + (cam[2] - C.fz) * u) + 0.1 * H; if (y < q) cam[1] += (q - y) / u; } }
    const vis = m.fog && !m.revealed ? visibleRect(m, fa.x, fa.z) : null, room = vis ? [vis.x0 * ts, vis.y0 * ts, (vis.x0 + vis.w) * ts, (vis.y0 + vis.h) * ts] : null, seen = a => !room || (a.x >= room[0] - ts && a.x <= room[2] + ts && a.z >= room[1] - ts && a.z <= room[3] + ts) || a.s > sc3.tallAt(a.x, a.z) * 1.1;
    eng.begin(); const names = [];
    for (const [n, a] of list) { if (!seen(a)) continue; const o = [a.x - cam[0], a.y - cam[1], a.z - cam[2]], d = Math.hypot(o[0], o[1] + a.s * 0.5, o[2]), px = a.s / Math.max(d, 1e-9); if (!(fp && n === me)) { if (S.deaths[n] && !/^(choke|still)$/.test(S.deaths[n].how)) { eng.draw.disc([o[0], sc3.ground(a.x, a.z) - cam[1] + 0.006 * a.s, o[2]], 0.34 * a.s, [120, 40, 36], MAT.disc); names.push([n, a, px]); continue; } if (px > 0.004) figure(eng, lookFor(n, S.cast[n]), new Fr(o, [Math.cos(a.yaw), 0, -Math.sin(a.yaw)], [0, 1, 0], [Math.sin(a.yaw), 0, Math.cos(a.yaw)], a.s), { pose: a.ps, phase: a.phase, go: a.go, t: clock, far: px < 0.07 }); names.push([n, a, px]); if (a.ps !== 'swim') eng.draw.disc([o[0], sc3.ground(a.x, a.z) - cam[1] + 0.004 * a.s, o[2]], 0.24 * a.s, [0, 0, 0], MAT.disc); } }
    if (me && !fp) { const a = A[me]; eng.draw.disc([a.x - cam[0], (a.ps === 'swim' ? sc3.level : sc3.ground(a.x, a.z)) - cam[1] + 0.012 * H, a.z - cam[2]], Math.max(0.34 * a.s, 0.2 * H), [255, 214, 80], MAT.ring); }
    if (picked && A[picked] && names.some(q => q[0] === picked)) { const a = A[picked]; eng.draw.disc([a.x - cam[0], (a.ps === 'swim' ? sc3.level : sc3.ground(a.x, a.z)) - cam[1] + 0.012 * a.s, a.z - cam[2]], 0.38 * a.s, [120, 220, 255], MAT.ring); }
    extras(cam, H, seen, dt);
    if (sc3.solid) { sc3.patches(H); sc3.trims(cam, H); sc3.cover(H, cam); } else if (sc3.body) bodyCover(H, C.fx, C.fz, cam); else if (H < 0.6 * ts) cover(H, C.fx, C.fz, cam);
    const span = fp ? 14 * H : Math.max(D * 1.7, 7 * H); eng.frame({ cam, focus: [C.fx, C.fy - (fp ? eye : 0.62) * H, C.fz], yaw: C.yaw, pitch, h: H, haze: sc3.solid ? Math.max(120 * H, 5 * D) : 0, fov: fp ? 1.2 : 0.82, room, shadows: set.shadows, shadowR: span, cut: fp || sc3.body ? 0 : 1.05 * H, slice: sc3.indoor && !fp && H < Math.max(sc3.tallAt(C.fx, C.fz), m.plan ? 56 * ts : 0) * 1.2 ? Math.max(0.5 * ts, 0.4 * H) : 0, t: clock });
    shown = names; pointers(g); labels(g, list, names, H, room, fp); drawPick();
  }

  // ---------- people: pick one, then choose what to do ----------
  // A choice only writes a sentence into the action box. The player reads it, changes it and sends it.
  function choices(n) {   // [label, sentence, what to run]
    const c = S.cast[n], r = sOf(S.myBand) / sOf(c.band), t = nearby().find(q => q.name === n), o = [];
    if (t) for (const a of actionsFor(t)) o.push([a[0], a[1] || a[0], () => doAction(t, a[0], a[1], a[2])]);   // within a step: everything the map offers
    else if (r <= 0.4) o.push(['Call up', 'I call up to ' + n + '.']); else o.push(['Talk', 'I talk to ' + n + '.']);
    o.push(['Look', 'I take a good look at ' + n + '.'], ['Wave', 'I wave to ' + n + '.']); if (!t) o.push(['Walk over', 'I walk over to ' + n + '.', () => walkOver(n)]); if (!S.map.host) { const on = (S.pose[n] || {}).pose === 'lie'; o.push([on ? 'Show standing' : 'Show lying in bed', 'Only changes the view, not the story', () => setLie(n, !on)]); } return o;
  }
  function walkOver(n) { const p = S.npcPos[n], gap = 14 * Math.max(sOf(S.myBand), sOf(S.cast[n].band)), dx = S.px - p.x, dz = S.py - p.y, d = Math.hypot(dx, dz) || 1, x = p.x + dx / d * gap, y = p.y + dz / d * gap, q = blockedFor(S.myBand, x, y) ? openNear(x, y, S.myBand) : { x, y }; S.px = q.x; S.py = q.y; S.menuSig = ''; drawMenu(); return fill('I walk over to ' + n + '.'); }
  function choose(i) { const n = picked, o = n && S.npcPos[n] && S.cast[n] && choices(n)[i]; if (!o) return; const q = o[2] ? o[2]() : fill(o[1]); if (q && q.catch) q.catch(e => T.log('3D action: ' + e.message)); }
  function drawPick() {
    if (!pick) return; if (picked && !(S.npcPos[picked] && S.cast[picked])) picked = null; const n = picked, o = n ? choices(n) : [], sig = n ? n + o.map(q => q[0]).join() : ''; if (sig === pickSig) return; pickSig = sig; pick.textContent = ''; pick.style.display = n ? 'flex' : 'none'; if (!n) return;
    pick.appendChild(el('b', 'margin-right:4px;', n)); o.forEach((q, i) => { const e = el('button', 'padding:3px 9px;border-radius:5px;border:1px solid rgba(120,220,255,0.7);background:rgba(120,220,255,0.18);color:#fff;cursor:pointer;font:12px sans-serif;', (i + 1) + '. ' + q[0]); e.type = 'button'; e.title = q[1]; e.addEventListener('click', () => { choose(i); if (cv) cv.focus(); }); pick.appendChild(e); });
    const x = el('button', 'padding:3px 8px;border-radius:5px;border:1px solid rgba(180,190,200,0.5);background:transparent;color:#fff;cursor:pointer;font:12px sans-serif;', 'Close'); x.type = 'button'; x.addEventListener('click', () => { picked = null; if (cv) cv.focus(); }); pick.appendChild(x);
  }
  function pickAt(mx, my) {   // who is under the mouse: the closest body on screen, or its name
    const r = cv.getBoundingClientRect(), x = (mx - r.left) / r.width * cv.width, y = (my - r.top) / r.height * cv.height, z = Math.max(1, cv.height / 460); let best = null, bd = 1e9;
    for (const [n, a] of shown) { if (n === S.me) continue; const f = eng.project(a.x, a.y, a.z), t = eng.project(a.x, a.y + a.s, a.z), m = eng.project(a.x, a.y + a.s / 2, a.z); if (!m) continue; const y0 = t ? t.y : 0, y1 = f ? f.y : cv.height, w = Math.max(14 * z, a.s * 0.2 * m.k); if (Math.abs(x - m.x) > w || y < y0 - 26 * z || y > y1 + 8 * z) continue; if (m.d < bd) { bd = m.d; best = n; } } return best;
  }
  const others = () => Object.keys(S.npcPos).filter(n => S.cast[n] && !S.npcPos[n].gone);
  function pickNext() { const d = n => Math.hypot(S.npcPos[n].x - S.px, S.npcPos[n].y - S.py), l = others().sort((a, b) => d(a) - d(b)); if (!l.length) { setHint('No one else is here.'); return; } picked = l[(l.indexOf(picked) + 1) % l.length]; }
  function nextFocus() { const l = others(); if (!l.length) { setHint('No one else is here.'); return; } const i = l.indexOf(C.focus); C.focus = i + 1 < l.length ? l[i + 1] : null; if (C.focus) setHint('Watching ' + C.focus + '. Tab: next, Esc: back to you.'); }

  // ---------- the stage: made when 3D is switched on, given back when it is switched off ----------
  function size() { if (!cv) return; const w = Math.max(240, cv.clientWidth), h = Math.max(150, cv.clientHeight), k = Math.min(2, window.devicePixelRatio || 1) * set.sharp, s = Math.min(1, Math.sqrt(2.6e6 / (w * h * k * k))); cv.width = ov.width = Math.round(w * k * s); cv.height = ov.height = Math.round(h * k * s); }
  function open(host) {   // throws when the browser has no WebGL2
    close(); stage = el('div', 'position:relative;width:100%;background:#15171c;border-radius:6px;overflow:hidden;'); const c = el('canvas', 'display:block;width:100%;height:min(66vh,560px);outline:none;cursor:grab;touch-action:none;'), o = el('canvas', 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;'); c.tabIndex = 0; stage.appendChild(c); stage.appendChild(o); host.insertBefore(stage, host.firstChild);
    try { eng = new Engine(c); } catch (e) { stage.remove(); stage = null; throw e; } cv = c; ov = o;
    stage.addEventListener('fullscreenchange', () => { if (!stage) return; const f = document.fullscreenElement === stage; c.style.height = f ? '100%' : 'min(66vh,560px)'; stage.style.height = f ? '100%' : ''; });
    let drag = null, went = 0; pick = el('div', 'display:none;position:absolute;left:8px;top:32px;max-width:calc(100% - 16px);box-sizing:border-box;flex-wrap:wrap;gap:4px;align-items:center;padding:6px 8px;border-radius:6px;background:rgba(10,16,24,0.82);color:#fff;font:12px sans-serif;'); pickSig = ''; stage.appendChild(pick);
    c.addEventListener('pointerdown', e => { c.focus(); went = 0; drag = [e.clientX, e.clientY]; try { c.setPointerCapture(e.pointerId); } catch (x) {} c.style.cursor = 'grabbing'; });
    c.addEventListener('pointermove', e => { if (!drag) return; went += Math.abs(e.clientX - drag[0]) + Math.abs(e.clientY - drag[1]); C.yaw += (e.clientX - drag[0]) * 0.0062; C.pitch = Math.max(set.mode === 'first' ? -1.35 : -0.1, Math.min(1.4, C.pitch + (e.clientY - drag[1]) * 0.005)); drag = [e.clientX, e.clientY]; });
    for (const k of ['pointerup', 'pointercancel']) c.addEventListener(k, e => { if (drag && k === 'pointerup' && went < 5 && eng && sc3) picked = pickAt(e.clientX, e.clientY); drag = null; c.style.cursor = 'grab'; });
    c.addEventListener('wheel', e => { e.preventDefault(); if (set.mode === 'first') { if (e.deltaY > 0) { set.mode = 'follow'; C.dist = 1.6; drawBar(); } return; } C.dist = Math.max(1.3, Math.min(maxD(), C.dist * Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * (sc3 && sc3.solid ? 0.006 : 0.0035)))); }, { passive: false });
    c.addEventListener('keydown', key); c.addEventListener('keyup', e => { const k = (e.key || '').toLowerCase(); if (k === 'q' || k === 'e') { turn = 0; e.stopPropagation(); } else onKeyUp(e); }); c.addEventListener('blur', () => { S.keys = {}; turn = 0; });
    if (window.ResizeObserver) { ro = new ResizeObserver(size); ro.observe(c); } size(); C.snap = true; last = 0;
  }
  function close() { if (ro) ro.disconnect(); if (eng) eng.lose(); if (stage) stage.remove(); ro = eng = cv = ov = stage = pick = sceneOf = sc3 = null; picked = null; shown = []; turn = 0; for (const n in A) delete A[n]; }
  function key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return; const k = (e.key || '').toLowerCase(), own = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'q' || k === 'e') { turn = k === 'q' ? -1 : 1; own(); return; }
    if (/^[1-9]$/.test(k)) { if (picked) choose(+k - 1); own(); return; }
    if (k === 'escape' && picked) picked = null; else if (k === 'escape' && C.focus) C.focus = null; else if (k === 'tab') nextFocus(); else if (k === 't') pickNext(); else if (k === 'r') { if (nearSign()) readSign(); else if (trunkNear()) climbHair(); } else if (k === 'f') { set.mode = { follow: 'first', first: 'above', above: 'follow' }[set.mode]; saveSettings(); }
    else if (k === '+' || k === '=') C.dist = Math.max(1.3, C.dist * (sc3 && sc3.solid ? 0.62 : 0.8)); else if (k === '-') C.dist = Math.min(maxD(), C.dist * (sc3 && sc3.solid ? 1.6 : 1.25));
    else { if (C.focus && /^([wasd]|arrow\w+)$/.test(k)) C.focus = null; onKey(e); return; } own(); drawBar();
  }
  function bar(add) {
    const mode = m => () => { set.mode = m; C.focus = null; saveSettings(); drawBar(); }, flip = k => () => { set[k] = !set[k]; saveSettings(); drawBar(); };
    add('Follow', mode('follow'), set.mode === 'follow'); add('Your eyes', mode('first'), set.mode === 'first'); add('From above', mode('above'), set.mode === 'above'); add('Next person', () => { nextFocus(); drawBar(); }, !!C.focus); add('Names', flip('names'), set.names); add('Shadows', flip('shadows'), set.shadows);
    add('Sharp', () => { set.sharp = set.sharp > 0.8 ? 0.6 : 1; saveSettings(); size(); drawBar(); }, set.sharp > 0.8);
    add('Full screen', () => { if (document.fullscreenElement) document.exitFullscreen(); else if (stage && stage.requestFullscreen) stage.requestFullscreen().catch(() => setHint('Full screen is not allowed here.')); }, false);
  }
  const keep = () => ({ mode: set.mode, shadows: set.shadows, names: set.names, sharp: set.sharp });
  function load(s) { if (!s || typeof s !== 'object') return; if (/^(follow|first|above)$/.test(s.mode)) set.mode = s.mode; for (const k of ['shadows', 'names']) if (typeof s[k] === 'boolean') set[k] = s[k]; if (s.sharp === 1 || s.sharp === 0.6) set.sharp = s.sharp; }
  const maxD = () => (sc3 && sc3.solid ? Math.max(60, 1.7 / sc3.tall()) : 60);   // on a body: out to where you see all of it
  return { can, shapeOf: regionShape, hasEars: n => { const L = lookFor(n, S.cast[n]); return !!L.ear || L.human && !L.longHair; }, yaw(a) { C.yaw += a; }, look(d) { C.dist = d; }, open, close, frame, walk, bar, keep, load, get on() { return !!eng; }, get canvas() { return cv; }, focus() { if (cv) cv.focus(); }, snap() { C.snap = true; }, photo() { if (!eng || !sc3) return null; frame(performance.now()); return cv; } };
  })();

  // ---------- the turn map: one line of map in the bar above the action box ----------
  // Holding Shift speeds up time for micro and small players: everything runs faster, NPCs too,
  // so you cover ground while the world shows how slow you really are.
  // Defaults are set so a room takes about ten seconds to cross while Shift is held. [ and ] change it.
  const WARP = { 'Reduced Dust': 40000, 'Dust': 3000, 'Speck': 250, 'Inchling': 25, 'Tiny': 4, 'Small': 2 };
  const WARP_STEPS = [2, 4, 10, 25, 100, 250, 1000, 3000, 10000, 40000, 100000, 400000];
  // On a big body part Shift is set so that crossing it takes about half a minute, whatever the two sizes are.
  function bigWarp() { const m = S.map; return m && (m.big || m.host) ? Math.max(1, (m.big ? m.unit * m.uw : m.w * TSZ(m)) / crossTime() / (1.6 * sOn(m, S.myBand) * 60) * S.bigMul) : 0; }
  function crossTime() { return S.map && S.map.big ? CROSS_SECONDS : PART_SECONDS; }
  function warpSetting() { const b = bigWarp(); if (b) return b < 10 ? Math.round(b * 10) / 10 : Math.round(b); return S.warpSet[S.myBand] || WARP[S.myBand] || 1; }
  function warp() { return S.keys.shift && (WARP[S.myBand] || bigWarp() > 1) ? warpSetting() : 1; }
  function changeWarp(dir) {
    if (S.map && (S.map.big || S.map.host)) { S.bigMul = Math.max(0.125, Math.min(8, S.bigMul * (dir > 0 ? 2 : 0.5))); drawBar(); setHint('Hold Shift: about ' + Math.round(crossTime() / S.bigMul) + ' seconds to cross.'); return; }
    if (!WARP[S.myBand]) return;
    const cur = warpSetting(); let i = WARP_STEPS.findIndex(v => v >= cur); if (i < 0) i = WARP_STEPS.length - 1;
    S.warpSet[S.myBand] = WARP_STEPS[Math.max(0, Math.min(WARP_STEPS.length - 1, i + dir))];
    drawBar(); setHint('Hold Shift: time x' + warpSetting().toLocaleString() + '.');
    saveSettings();
  }
  // Time runs in up to 8 slices a frame; each slice is warp/8 frames long. Others' moves are capped per slice,
  // so at high speed big NPCs blur across the room while you creep.
  function tick() {
    if (!S.map) return;
    ensureLife(S.map); ensureLocals(S.map); ensureActs(S.map); tickActs(S.map); if (S.aboard && !S.map.ship) { S.aboard = null; S.shipReturn = null; }
    const now = performance.now(); S.frames = Math.max(0.2, Math.min(8, (now - (S.lastTick || now - 16.7)) / 16.67)); S.lastTick = now;
    const W = warp(), n = Math.min(8, Math.ceil(W)), dt = W / n;
    let moved = false;
    for (let i = 0; i < n; i++) { stepOnce(dt, 1 / n); moved = moved || S.moved; checkSteps(); if (!S.map) break; }
    S.moved = moved; S.tz = Math.max(0, Math.min(1, S.tz + (S.map && (S.map.big || S.map.host) && moved && W > 8 ? 0.12 : -0.12)));
    if (S.menuTick % 10 === 0) { if (S.map.ship) { if (S.outer) bumpBoats(S.outer.map, S.outer.npcPos); } else bumpBoats(S.map, S.npcPos); }
    if (++S.menuTick % 15 === 0) { meetLife(); drawMenu(); }
  }
  function stepOnce(dt, part) {
    const ms = sOf(S.myBand), swim = /^(water|fluid|shallow|deep|lily|river)$/.test(tileAt(S.px, S.py)) && ms < 3;
    const sp = S.deaths[S.me] ? 0 : Math.min(1.6 * ms * dt * (swim ? 0.55 : 1) * (S.map.big ? terrainSpeed(S.map, S.px, S.py) : /^(mound|fold)$/.test(tileAt(S.px, S.py)) ? 0.6 : 1), 4, (S.map.big && warp() === 1 ? 0.8 : 0.25) * TSZ(S.map));   // slower up a hill   // 1.6 px a frame in your own view; slower swimming
    const fast = S.map.big && warp() > 1, spd = fast && !S.deaths[S.me] ? 1.6 * ms * dt * S.frames : sp;
    let dx = 0, dy = 0;
    if (S.keys.w || S.keys.arrowup) { dy -= spd; S.dir = 3; }
    if (S.keys.s || S.keys.arrowdown) { dy += spd; S.dir = 0; }
    if (S.keys.a || S.keys.arrowleft) { dx -= spd; S.dir = 1; }
    if (S.keys.d || S.keys.arrowright) { dx += spd; S.dir = 2; }
    S.moved = false; const in3 = V3.on && !!(dx || dy);   // in 3D the camera says which way is forward
    if ((dx || dy) && S.act[S.me]) stopMyAct();
    if (dx || dy) {
      const pile = (x, y) => !!(S.map.big && !fast && terrainBlock(S.map, x, y) && !terrainBlock(S.map, S.px, S.py));   // a mound in your way
      if (in3) S.moved = V3.walk(dt, part || 1);
      else if (!blockedFor(S.myBand, S.px + dx, S.py) && !pile(S.px + dx, S.py)) { S.px += dx; S.moved = true; }
      if (!in3 && !blockedFor(S.myBand, S.px, S.py + dy) && !pile(S.px, S.py + dy)) { S.py += dy; S.moved = true; }
      S.step += 0.15;
      if (S.squat) { S.squat = null; drawMenu(); }
      if (S.myPose !== 'swim') S.myPose = 'stand'; if (S.bed[S.me] || S.pose[S.me]) { if (S.bed[S.me]) getUp(S.me, S.bed[S.me]); delete S.bed[S.me]; delete S.pose[S.me]; }   // you got up
      if (S.map.big) { const lm = landmarkAt(S.map, S.px, S.py), k = lm && lm.name; if (k && k !== S.mark) { S.mark = k; markFound(k, lm.x, lm.y); const ins = BODY[S.map.region].inside ? 'in ' : 'on '; queue('[Map: I am ' + ins + S.map.host + "'s " + S.map.region + ', at ' + k + '.]', 'You reach ' + k + '.'); } }
      let l = linkAt(S.map, S.px, S.py) || planLink(S.map, S.px, S.py); if (l && l.kind === 'zone' && S.atLink && S.atLink.kind === 'zone' && S.atLink.to.area === l.to.area) l = S.atLink;
      if (l && l !== S.atLink && l.kind !== 'zone' && walksOver(S.map, l)) { takeLink(l, true).catch(e => T.log('walk: ' + e.message)); return; }   // the next part begins here; you arrive standing on its way back, so it does not flip you round
      if (l !== S.atLink) { S.atLink = l; S.menuSig = ''; drawMenu(); }   // standing on a way through: X takes it
    } else S.step = 0;
    if (S.map.crowd) tickCrowd(S.map, dt);
    tickLocals(S.map, dt);
    if (S.map.ship) { if (S.outer) tickBoats(S.outer.map, dt); } else tickBoats(S.map, dt);
    if (S.riding) { if (dx || dy || !S.map.boats || S.map.boats.indexOf(S.riding) < 0) { S.riding = null; setHint('You step off.'); } else { S.px = S.riding.x; S.py = S.riding.y; } }
    if (S.outer && parseBody(S.cur.area)) tickNpcs(S.outer.map, S.outer.npcPos, dt);   // the one you ride keeps going
    else tickNpcs(S.map, S.npcPos, dt);
  }
  // ---------- hidden micro life: camps, villages and ports nobody notices, and boats on every water ----------
  // All of it lives in the module only. The story hears about a place or a boat when someone finds it: a macro who
  // searches a spot, or a micro who comes across it. Settlements are micro cities (S.cities) marked wild.
  const LIFE_NEAR = 2500;   // how far a micro can hail a ship, in their own steps
  const LIFE_NAMES = ['Crumb', 'Dew', 'Lint', 'Button', 'Thimble', 'Clover', 'Bramble', 'Puddle', 'Splinter', 'Acorn', 'Cork', 'Ribbon', 'Pepper', 'Marble', 'Matchstick', 'Willow'];
  const LIFE_ENDS = ['camp', 'nook', 'stead', 'hollow', 'rest', 'bend', 'landing', 'reach', 'cross', 'burrow'];
  const PORT_ENDS = ['port', 'harbor', 'quay', 'wharf', 'haven', 'landing'];
  const CRUISE_NAMES = ['Dewdrop Queen', 'Grand Meniscus', 'Surface Tension', 'Empress of the Drip', 'Ripple Royale', 'Bubble Baroness', 'Spirit of the Splash', 'Lady Condensation', 'Majesty of the Mist', 'Golden Droplet'];
  const BOAT_NAMES = ['Little Drip', 'Bobber', 'Lucky Crumb', 'Second Wind', 'Soggy Biscuit', 'Tide Tickler', 'Leaf Me Be', 'Splish', 'Gutter Runner', 'Crustacean', 'Drift Away', 'Pond Hopper'];
  const BOATS = {
    cruise: { len: 48, wide: 6, sp: 0.4, label: 'cruise ship', made: ['a polished cork hull with foil trim', 'a sealed peanut-shell hull with matchstick decks', 'a carved foam hull lacquered with nail polish', 'an old soap-dish hull with button portholes'], pax: [220, 900] },
    ferry: { len: 11, wide: 3, sp: 0.6, label: 'ferry', made: ['a cork shard with thread railings', 'half a walnut shell'], pax: [15, 60] },
    sail: { len: 9, wide: 2, sp: 0.8, label: 'sailboat', made: ['a folded-paper hull', 'a sunflower-seed hull with a petal sail'], pax: [2, 8] },
    cap: { len: 7, wide: 3, sp: 0.35, label: 'bottle-cap galleon', made: ['a bottle cap'], pax: [8, 30] },
    canoe: { len: 4, wide: 1.2, sp: 0.7, label: 'leaf canoe', made: ['a folded leaf'], pax: [1, 3] },
    raft: { len: 5, wide: 2, sp: 0.3, label: 'foam raft', made: ['a packing-peanut fragment'], pax: [1, 6] },
  };
  const WATERY = /^(water|shallow|deep|lily|river|kelp)$/;
  const people = n => n.toLocaleString() + ' adult' + (n === 1 ? '' : 's');
  function lifeOk(m) {   // where hidden life belongs: ordinary places, not bodies, vents, cities or ships
    if (S.lifeOff || !m || m.big || m.city || m.ship || m.host || !m.grid) return false;
    const id = String(m.id); if (id.indexOf('__') === 0 && id.indexOf('__here') !== 0) return false;
    const L = DATA.locations[S.loc]; if (m.theme === 'sky' || (L && (L.region === 'Micro Sky Archipelago' || L.name === 'Microcrown City'))) return false;
    return true;
  }
  function puddleAt(m, x, y) { if (!m || !m.puddles) return null; for (const p of m.puddles) if (((x - p.x) / p.r) ** 2 + ((y - p.y) / (p.r * 0.7)) ** 2 <= 1) return p; return null; }
  function wetAt(m, x, y) { const t = tileAtM(m, x, y); return !!t && WATERY.test(t); }
  function spotAt(m, x, y) {   // where on the map this is, in words
    if (puddleAt(m, x, y)) return 'on a puddle';
    const ts = TSZ(m), tx = Math.floor(x / ts), ty = Math.floor(y / ts);
    const near = { bench: 'under a bench', tree: 'among the roots of a tree', castle: 'inside an abandoned sandcastle', towel: 'in the folds of a beach towel', umbrella: 'at the foot of an umbrella', bed: 'under a bed', couch: 'under a couch', table: 'under a table', counter: 'behind a counter', plant: 'in a plant pot', crate: 'between storage crates', lounger: 'under a lounger', log: 'inside a driftwood log', shell: 'in an empty seashell', rock: 'in the shade of a rock', flower: 'in a flower bed', stall: 'under a market stall', reed: 'among the reeds', tower: 'under the lifeguard tower', wall: 'in a crack at the foot of a wall' };
    const own = m.grid[ty] && m.grid[ty][tx]; if (own && WATERY.test(own)) return 'on the water';
    for (let r = 0; r <= 2; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const t = m.grid[ty + dy] && m.grid[ty + dy][tx + dx]; if (t && WATERY.test(t)) return "at the water's edge"; if (t && near[t]) return near[t]; }
    return { grass: 'deep in the grass', sand: 'in the sand', wetsand: 'in the damp sand', dune: 'on a dune', path: 'in a crack in the path', deck: 'between two deck boards', carpet: 'in the carpet', tilefloor: 'along the grout of the floor tiles', floor: 'in a seam of the floor' }[own] || 'in a quiet corner';
  }
  function makeWild(id, m, x, y, kind, band, R, spot) {
    if (S.cities[id]) return S.cities[id];
    const pick = a => a[Math.floor(R() * a.length)], span = { camp: [6, 40], village: [80, 700], port: [120, 1500] }[kind], small = band === 'Inchling' ? 8 : 1;
    const seed = hash(id), c = { id, loc: S.loc, area: m.id, floor: m.floor || 1, name: pick(LIFE_NAMES) + pick(kind === 'port' ? PORT_ENDS : LIFE_ENDS), pop: Math.max(5, Math.round((span[0] + R() * R() * (span[1] - span[0])) / small)), band, seed, craters: [], damage: 0, wild: true, kind, known: false, x, y };
    const taken = n => Object.values(S.cities).some(o => o.loc === S.loc && o.name === n), ends = kind === 'port' ? PORT_ENDS : LIFE_ENDS;
    for (let k = 0; taken(c.name) && k < LIFE_NAMES.length * ends.length; k++) c.name = LIFE_NAMES[(seed + k) % LIFE_NAMES.length] + ends[(seed + Math.floor(k / LIFE_NAMES.length)) % ends.length];
    c.spot = spot || spotAt(m, x, y); c.lore = cityLore(c); S.cities[id] = c; return c;
  }
  function makeBoat(id, kind, band, x, y, water, R) {
    if (S.aboard && S.aboard.id === id) return S.aboard;
    const B = BOATS[kind], pick = a => a[Math.floor(R() * a.length)];
    return { id, kind, band, x, y, a: R() * Math.PI * 2, t: 100 + R() * 400, stay: 0, name: pick(kind === 'cruise' ? CRUISE_NAMES : BOAT_NAMES), pax: Math.round(B.pax[0] + R() * (B.pax[1] - B.pax[0])), made: pick(B.made), water, seed: hash(id), known: S.knownBoats.indexOf(id) >= 0, loc: S.loc, area: m0(id) };
  }
  function m0(id) { return id.split('@')[1] || ''; }
  const shipLen = b => BOATS[b.kind].len * 40 * sOf(b.band);
  const shipWide = b => BOATS[b.kind].wide * 40 * sOf(b.band);
  function ensureLife(m) {   // made once for each map and size of visitor, the same every time
    if (!m) return; const mic = isMicro(S.myBand), sig = (S.lifeOff ? 'off' : S.loc + '|' + (mic ? S.myBand : 'macro')); if (m.lifeSig === sig) return;
    m.lifeSig = sig; m.puddles = null; m.boats = []; if (!lifeOk(m)) return;
    const cont = isContinentLoc(), key = S.loc + '|' + m.id + '|' + (m.floor || 1), at = '@' + m.id, R = rng(hash('life|' + key)), ts = TSZ(m), pick = a => a[Math.floor(R() * a.length)];
    const wet = [], open = [], shore = [];
    for (let y = 2; y < m.h - 2; y++) for (let x = 2; x < m.w - 2; x++) {
      const t = m.grid[y][x]; if (WATERY.test(t)) { if (t !== 'lily') wet.push([x, y]); continue; }
      if (TH[t].solid || t === 'exit' || t === 'stairs' || t === 'vent') continue;
      open.push([x, y]); if (WATERY.test(m.grid[y][x + 1]) || WATERY.test(m.grid[y][x - 1]) || WATERY.test(m.grid[y + 1][x]) || WATERY.test(m.grid[y - 1][x])) shore.push([x, y]);
    }
    const mid = (p, r) => [(p[0] + 0.15 + 0.7 * r()) * ts, (p[1] + 0.15 + 0.7 * r()) * ts], BANDS4 = ['Dust', 'Speck', 'Speck', 'Inchling', 'Dust', 'Reduced Dust'];
    if (!cont && open.length) {
      const n = Math.max(3, Math.min(9, 2 + Math.round(m.w * m.h / 1800)));
      for (let i = 0; i < n; i++) { const port = i < 2 && shore.length > 0, p = mid(pick(port ? shore : open), R); makeWild('w' + hash(key + i).toString(36), m, p[0], p[1], port ? 'port' : R() < 0.55 ? 'camp' : 'village', pick(BANDS4), R); }
    }
    if (wet.length > 5) {   // real water: a sea, a pond, a pool, a bathtub
      const bands = cont ? [continentBand()] : mic ? [S.myBand, S.myBand, 'Speck', 'Inchling'] : ['Speck', 'Inchling', 'Dust'], w = m.id && isWaterId(m.id) ? 'the open water' : m.theme === 'building' ? 'a full bathtub' : { pool: 'the pool', shore: 'the shallows', tidepools: 'a tide pool', openwater: 'the open water', continent: 'the coast' }[m.theme] || 'the water';
      const cr = Math.min(wet.length > 200 ? 3 : 1, bands.length + (cont ? 2 : 0)), sm = Math.min(9, 2 + Math.round(wet.length / 60));
      for (let i = 0; i < cr + sm; i++) { const p = mid(pick(wet), R); m.boats.push(makeBoat('b' + i + (mic ? S.myBand[0] : '') + at + '@' + hash(key).toString(36), i < cr ? 'cruise' : pick(['ferry', 'sail', 'sail', 'cap', 'canoe', 'raft']), bands[i % bands.length], p[0], p[1], w, R)); }
    }
    if (mic && !cont) lifeNearMicro(m, key, at);
    if (mic && m === S.map && wet.length > 5) { const b = m.boats.find(q => q.kind === 'cruise' && q.band === S.myBand && q !== S.aboard && !puddleAt(m, q.x, q.y)), step = 16 * sOf(S.myBand); let put = !b; for (let far = 700 * step; !put && far < TSZ(m) * 40; far *= 1.6) for (let i = 0; i < 12 && !put; i++) { const x = S.px + Math.cos(i * 0.52) * far, y = S.py + Math.sin(i * 0.52) * far; if (wetAt(m, x, y) && !puddleAt(m, x, y)) { b.x = x; b.y = y; put = true; } } }   // one within reach of where you swim out
    m.boats = m.boats.filter(b => S.sunk.indexOf(b.id) < 0);
    { const used = {}; for (const b of m.boats) { if (b === S.aboard) { used[b.name] = 1; continue; } const N = b.kind === 'cruise' ? CRUISE_NAMES : BOAT_NAMES; let i = N.indexOf(b.name), k = 0; while (used[b.name] && k++ < N.length) b.name = N[++i % N.length]; used[b.name] = 1; } }
    if (S.aboard && S.aboard.area === m.id && S.aboard.loc === S.loc && m.boats.indexOf(S.aboard) < 0) m.boats.push(S.aboard);
  }
  // A micro lands among neighbours: a puddle with its port and its ships a short walk off, and a camp the other way.
  function lifeNearMicro(m, key, at) {
    const s = sOf(S.myBand), a0 = anchor(), R = rng(hash('puddle|' + key + S.myBand)), step = 16 * s, off = R() * Math.PI * 2;
    const free = (x, y) => { const t = tileAtM(m, x, y); return !!t && !TH[t].solid && !WATERY.test(t) && !linkAt(m, x, y); };
    let pd = null;
    for (let r = Math.min(16000 * s, 60); !pd && r > 2600 * s; r *= 0.6) for (let i = 0; i < 16 && !pd; i++) {
      const a = off + i * Math.PI / 8, x = a0.x + Math.cos(a) * (r + 130 * step), y = a0.y + Math.sin(a) * (r * 0.7 + 130 * step);
      if ([[0, 0], [1, 0], [-1, 0], [0, 0.7], [0, -0.7]].every(k => free(x + k[0] * r, y + k[1] * r))) pd = { x, y, r, a };
    }
    if (pd) {
      m.puddles = [pd]; pd.name = m.theme === 'building' ? 'a puddle from a dripping pipe' : 'a puddle';
      const pr = rng(hash('port' + key + S.myBand)), pa = pd.a + Math.PI + 0.5, c = { band: S.myBand, pop: 400 }, d = cityDiameter(c) / 2;
      const px = pd.x + Math.cos(pa) * (pd.r + d * 0.9), py = pd.y + Math.sin(pa) * (pd.r * 0.7 + d * 0.8);
      const port = makeWild('p' + hash(key + S.myBand).toString(36), m, px, py, 'port', S.myBand, pr, 'on the shore of ' + pd.name); pd.port = port.id;
      for (let i = 0; i < 7; i++) { const an = pr() * Math.PI * 2, rr = pd.r * (i ? 0.2 + pr() * 0.6 : 0.3);
        m.boats.push(makeBoat('u' + i + S.myBand[0] + at + '@' + hash(key).toString(36), i ? pick2(pr, ['ferry', 'sail', 'sail', 'cap', 'canoe', 'raft']) : 'cruise', S.myBand, pd.x + Math.cos(an) * rr, pd.y + Math.sin(an) * rr * 0.7, pd.name, pr)); }
    }
    const an = pd ? pd.a + Math.PI * 0.8 : off;
    for (let i = 0; i < 12; i++) { const a = an + i * 0.5, dd = 240 * step + 1200 * s, x = a0.x + Math.cos(a) * dd, y = a0.y + Math.sin(a) * dd; if (free(x, y)) { makeWild('n' + hash(key + S.myBand).toString(36), m, x, y, 'camp', S.myBand, rng(hash('camp' + key + S.myBand))); break; } }
  }
  function pick2(R, a) { return a[Math.floor(R() * a.length)]; }
  function lifeSeen(o) { return isMicro(S.myBand) || !!o.known || isContinentLoc(); }   // micros see each other; a macro only what they found
  function boatsHere() { return S.map && S.map.boats ? S.map.boats.filter(lifeSeen) : []; }
  function hullDist(b, x, y) { return Math.hypot(Math.max(0, Math.abs(x - b.x) - shipLen(b) / 2), Math.max(0, Math.abs(y - b.y) - shipWide(b) / 2)); }
  function boatNear() { let best = null; for (const b of boatsHere()) { if (b.gone) continue; const d = hullDist(b, S.px, S.py); if (d <= reach() * 1.5 && (!best || d < best.d)) best = { b, d }; } return best && best.b; }
  function cruiseNear() {   // the closest cruise ship a micro could hail
    if (!isMicro(S.myBand)) return null; let best = null;
    for (const b of boatsHere()) { if (b.kind !== 'cruise' || b.gone || b.caught || sf(S.myBand) / sf(b.band) >= stepRatio()) continue; const d = hullDist(b, S.px, S.py); if (!best || d < best.d) best = { b, d }; } return best;
  }
  function tickBoats(m, dt) {
    if (!m || !m.boats) return;
    for (const b of m.boats) {
      if (b.gone || b.caught) continue;
      const L = shipLen(b), v = Math.min(BOATS[b.kind].sp * (b.hail ? 14 : 1) * sOf(b.band) * dt, 0.25 * TSZ(m)), ok = a => wetAt(m, b.x + Math.cos(a) * (v + L * 0.55), b.y + Math.sin(a) * (v + L * 0.3));
      if (b.berth && (b.hail || b.stay <= 0)) { b.x = b.berth.x; b.y = b.berth.y; b.berth = null; }   // back off the bank
      if (b.hail && m === S.map) {   // coming to pick you up
        const dx = S.px - b.x, dy = S.py - b.y; b.a = Math.atan2(dy, dx);
        const gap = hullDist(b, S.px, S.py), stuck = !ok(b.a);
        if (stuck && gap > reach() && gap < 90 * 16 * sOf(S.myBand)) { b.berth = { x: b.x, y: b.y }; for (let i = 0; i < 400 && hullDist(b, S.px, S.py) > reach() * 0.7; i++) { b.x += dx * 0.005; b.y += dy * 0.005; } }   // the bow noses up to the bank
        if (gap <= reach() || stuck) { b.hail = false; b.stay = 4000; b.away = hullDist(b, S.px, S.py) > reach() * 1.5; b.arrived = true; setHint(b.away ? 'The ' + b.name + ' is as close as it can get. Walk or swim out to it.' : 'The ' + b.name + ' is alongside. You can board.'); S.menuSig = ''; continue; }
      } else if (b.stay > 0) { b.stay -= dt; continue; }
      else { b.t -= dt; if (b.t <= 0) { b.t = 300 + Math.random() * 900; b.a += (Math.random() - 0.5) * 1.2; } for (let i = 0; i < 8 && !ok(b.a); i++) b.a += 0.8; if (!ok(b.a)) continue; }
      b.x += Math.cos(b.a) * v; b.y += Math.sin(b.a) * v;
    }
  }
  // --- finding things ---
  function boatNoun(b) { return 'the ' + b.band + '-scale ' + BOATS[b.kind].label + ' ' + b.name; }
  function cityNoun(c) { return c.wild ? 'the hidden ' + c.band + '-scale ' + c.kind + ' of ' + c.name : 'the micro city of ' + c.name; }
  function heightText(a, b) { const k = Math.cbrt(sf(a) / sf(b)), n = v => v >= 20 ? Math.round(v).toLocaleString() : v.toFixed(1); return a === b ? 'the same size as its people' : k > 1 ? 'about ' + n(k) + ' times as tall as its people' : 'far smaller than its people, about 1/' + n(1 / k) + ' of their height'; }
  function wildTag(c, extra, where) {
    const me = S.cast[S.me];
    return '[Map: ' + cityNoun(c) + ', ' + (where || c.spot) + ': ' + people(c.pop) + ', ' + (c.kind === 'port' ? 'living by their docks, houseboats and ferries' : c.kind === 'camp' ? 'living in shelters of scraps and lint' : 'living in huts among small gardens') + ', known for ' + c.lore.known + '; they believe ' + c.lore.belief + '. ' + Math.round(c.damage * 100) + '% destroyed.' + (me ? ' I am ' + heightText(me.band, c.band) + '.' : '') + (extra ? ' ' + extra : '') + ']';
  }
  function boatTag(b, extra) { return '[Map: ' + boatNoun(b) + ', built from ' + b.made + ', with ' + people(b.pax) + ' aboard, ' + (/bathtub|pool/.test(b.water) ? 'in ' : 'on ') + b.water + '.' + (extra ? ' ' + extra : '') + ']'; }
  function learn(o) { o.known = true; if (o.made && S.knownBoats.indexOf(o.id) < 0) { S.knownBoats.push(o.id); if (S.knownBoats.length > 200) S.knownBoats.shift(); } }
  function searchMicros(quiet) {
    const m = S.map; if (!m || !lifeOk(m) || isMicro(S.myBand)) return false; ensureLife(m);
    const r = Math.max(reach() * 2, 24), d = o => Math.hypot(o.x - S.px, o.y - S.py), spot = quiet ? 'there' : spotAt(m, S.px, S.py);
    const list = Object.values(S.cities).filter(c => c.wild && !c.known && c.loc === S.loc && c.area === m.id && (c.floor || 1) === (m.floor || 1)).concat((m.boats || []).filter(b => !b.known)).filter(o => d(o) <= r).sort((a, b) => d(a) - d(b));
    let hit = list[0] || null;
    if (!hit) {   // nothing waiting right here: they are nearly everywhere, so most spots turn some up
      const cell = Math.floor(S.px / (TSZ(m) * 4)) + ',' + Math.floor(S.py / (TSZ(m) * 4)), id = 's' + hash(S.loc + '|' + m.id + '|' + (m.floor || 1) + '|' + cell).toString(36), R = rng(hash(id)), made = Object.values(S.cities).filter(c => c.id[0] === 's' && c.wild && c.loc === S.loc && c.area === m.id).length;
      if (!S.cities[id] && R() < 0.9 && made < 40) {
        const p = [S.px + (R() - 0.5) * reach(), S.py + reach() * 0.3];
        if (wetAt(m, p[0], p[1])) { hit = makeBoat('f' + cell + '@' + m.id, pick2(R, ['cruise', 'sail', 'cap', 'ferry']), pick2(R, ['Dust', 'Speck', 'Inchling']), p[0], p[1], spotAt(m, p[0], p[1]).replace(/^on /, ''), R); if (hit.known) hit = null; else m.boats.push(hit); }
        else hit = makeWild(id, m, p[0], p[1], R() < 0.7 ? 'camp' : 'village', pick2(R, ['Dust', 'Speck', 'Speck', 'Inchling']), R);
      }
    }
    if (!hit) { const old = Object.values(S.cities).some(c => c.wild && c.known && c.loc === S.loc && c.area === m.id && d(c) <= r); queue(old ? '[Map: I search ' + spot + ' again and find no one new, only the micros I already know.]' : '[Map: I search ' + spot + ' and find no micros this time.]', old ? 'No one new here.' : 'Nothing but dust this time.'); return true; }
    learn(hit); if (hit.made) hit.stay = 1500;
    queue(hit.made ? boatTag(hit, 'I just found it.') : wildTag(hit, 'I just found it.', quiet && 'right where I searched'), 'Found: ' + (hit.made ? boatNoun(hit) : cityNoun(hit)) + '.');
    T.log('found: ' + (hit.made ? boatNoun(hit) : cityNoun(hit)) + ' in ' + m.name); S.menuSig = ''; drawMenu(); return true;
  }
  const SEARCH_RE = /\b(search(?:es|ing)?|look(?:s|ing)?|scan(?:s|ning)?|hunt(?:s|ing)?|check(?:s|ing)?|listen(?:s|ing)?|peer(?:s|ing)?|inspect(?:s|ing)?|comb(?:s|ing)?)\b[^.!?]{0,60}\b(micros?|tiny (?:people|ones)|specks?|inchlings?|dust[- ](?:people|sized)|micro[- ](?:boats?|ships?|cit\w+|villages?|camps?))\b/i;
  function searchFromLine(text) { if (S.searched) { S.searched = false; return; } if (S.map && !isMicro(S.myBand) && SEARCH_RE.test(String(text || '').replace(/\[[^\]]*\]/g, ''))) searchMicros(true); }
  function meetLife() {   // a micro comes across a place or a ship for the first time
    if (!S.map || !isMicro(S.myBand) || !S.me || S.map.ship || S.map.city) return;
    const c = cityNear(); if (c && c.wild && !c.known) { learn(c); queue(wildTag(c, 'I come across it.'), 'You come across ' + c.name + '.'); }
    const b = boatNear(); if (b && !b.known) { learn(b); queue(boatTag(b, 'I am right beside it.'), 'You reach ' + boatNoun(b) + '.'); }
  }
  function boatActions(b) {
    const ratio = sf(S.myBand) / sf(b.band), nm = boatNoun(b), a = [];
    if (b.caught && b.caught.n === S.me) return [['Pull it out', 'I carefully free ' + nm + ' from ' + b.caught.place + ' and set it back on the water.', 'free'], ['Leave it there', 'I notice ' + nm + ' caught in ' + b.caught.place + ' and leave it there.', 'keep']];
    if (ratio < stepRatio()) {
      if (b.kind === 'cruise') a.push([ratio < 1 / stepRatio() ? 'Stow away' : 'Board', ratio < 1 / stepRatio() ? 'I slip aboard ' + nm + ' as a stowaway.' : 'I walk up the gangway and board ' + nm + '.', 'board']);
      else a.push(['Hitch a ride', 'I ask the crew of ' + nm + ' for a ride and climb aboard.', 'ride']);
      a.push(['Wave to the crew', 'I wave to the people aboard ' + nm + '.']); return a;
    }
    a.push(['Peer at it', 'I lean down and peer at ' + nm + '.']); a.push(['Make a wave', 'I trail a finger through the water and send a wave at ' + nm + '.', 'rock']);
    a.push(['Blow on it', 'I blow gently on ' + nm + ' and send it drifting.', 'rock']); a.push(['Lift it out', 'I lift ' + nm + ' out of the water in my palm, passengers and all.']);
    a.push(['Keep it', 'I keep ' + nm + ' as my new bath toy.']);
    if (stompOn()) a.push(['Capsize it', 'I push ' + nm + ' under with one fingertip.', 'rock']);
    return a;
  }
  async function doBoatAction(b, label, text, kind) {
    if (kind === 'board') { await boardShip(b, text); return; }
    learn(b);
    if (kind === 'ride') { S.riding = b; b.stay = 0; setHint('You are riding along. Walk to step off.'); }
    if (kind === 'free') freeBoat(S.map, b); if (kind === 'keep') b.caught.until = (S.turnNo || 0) + 12;
    if (kind === 'rock') { b.rock = Date.now(); b.stay = 0; if (/^Blow|^Make/.test(label)) b.a = Math.atan2(b.y - S.py, b.x - S.px); }
    queue(boatTag(b, kind === 'ride' ? 'I am riding on it.' : label + '.'), label + ': ' + b.name + '.'); await fill(text); S.menuSig = ''; drawMenu();
  }
  function hailShip(b) { b.hail = true; b.stay = 0; b.known || learn(b); setHint('The ' + b.name + ' turns toward you. Hold Shift on the map to make the wait shorter.'); S.menuSig = ''; drawMenu(); fill('I wave down the cruise ship ' + b.name + '.'); }
  // --- aboard a cruise ship: three decks, each its own floor ---
  function shipMapId(b) { return '__ship|' + b.id; }
  async function boardShip(b, text) {
    learn(b); S.riding = null; S.aboard = b; b.hail = false; b.stay = 0;
    S.shipReturn = { loc: S.loc, area: S.cur.area, floor: S.cur.floor, px: S.px, py: S.py }; S.outer = { map: S.map, npcPos: S.npcPos }; S.npcPos = {};
    S.cur = { area: shipMapId(b), floor: 1 }; delete S.maps[S.cur.area + '|1']; delete S.maps[S.cur.area + '|2']; delete S.maps[S.cur.area + '|3']; S.map = getMap(S.cur);
    const l = S.map.links.find(k => k.to.area === '__shipexit'); S.px = (l.x + 1) * S.map.tile; S.py = (l.y - 1.5) * S.map.tile;
    S.atLink = null; S.menuSig = ''; drawBar(); drawMenu();
    queue(shipTag(b), 'You are aboard the ' + b.name + '. X uses the stairs and the gangway.'); await fill(text);
  }
  const DECKS = ['', 'promenade deck', 'sun deck', 'cabin deck'];
  function shipTag(b) { return '[Map: I am aboard ' + boatNoun(b) + ', on its ' + DECKS[(S.map && S.map.floor) || 1] + '. It is built from ' + b.made + ', carries ' + people(b.pax) + ' and is cruising ' + b.water + '.]'; }
  function shipPort() {   // where the gangway goes down: the nearest port on that map
    const r = S.shipReturn, b = S.aboard; if (!r || !b) return null; let best = null;
    for (const k in S.cities) { const c = S.cities[k]; if (!c.wild || c.kind !== 'port' || c.loc !== r.loc || c.area !== r.area || (c.floor || 1) !== (r.floor || 1) || c.damage >= 1) continue; const d = Math.hypot(c.x - b.x, c.y - b.y) - (c.band === b.band ? 1e6 : 0); if (!best || d < best.d) best = { c, d }; }
    return best && best.c;
  }
  async function leaveShip() {
    const b = S.aboard, r = S.shipReturn || { loc: S.loc, area: startArea(), floor: 1 }, back = S.outer && S.outer.map.id === r.area ? S.outer : null, held = b && b.caught;
    leaveMap(); S.cur = { area: r.area, floor: r.floor || 1 }; if (back) { S.map = back.map; S.npcPos = back.npcPos; } else { S.map = getMap(S.cur); S.npcPos = {}; }
    S.outer = null; if (S.map.boats && b && S.map.boats.indexOf(b) < 0) S.map.lifeSig = ''; S.shipReturn = r; ensureLife(S.map); const port = held ? null : shipPort(); S.aboard = null; S.shipReturn = null; syncActors();
    if (port) { const d = cityDiameter(port) / 2, pd = (S.map.puddles || []).find(q => q.port === port.id); let a = pd && b ? Math.atan2(pd.y - port.y, pd.x - port.x) : Math.PI / 2;
      S.px = port.x + Math.cos(a + 1.2) * (d + 10 * sOf(S.myBand)); S.py = port.y + Math.sin(a + 1.2) * (d * 0.8 + 10 * sOf(S.myBand)); learn(port);
      if (pd && b && S.map.boats.indexOf(b) >= 0) { b.x = port.x + Math.cos(a) * (d + shipLen(b) * 0.7); b.y = port.y + Math.sin(a) * (d * 0.8 + shipLen(b) * 0.6); b.stay = 3000; } }
    else if (b) { S.px = b.x; S.py = b.y + shipWide(b); } else arrive(null);
    if (blockedFor(S.myBand, S.px, S.py)) { const p = openNear(S.px, S.py, S.myBand); S.px = p.x; S.py = p.y; }
    S.atLink = null; S.menuSig = ''; drawBar(); drawMenu();
    if (port) queue(wildTag(port, 'I just came ashore here' + (b ? ' from the ' + b.name : '') + '.'), 'Ashore at ' + port.name + '.');
    await fill('I walk down the gangway' + (b ? ' of the ' + b.name : '') + (port ? ' at the port of ' + port.name : '') + '.');
  }
  function buildShip(m, R) {
    const b = S.aboard || { id: 'x', name: 'lost ship', band: S.myBand, kind: 'cruise', pax: 200, made: BOATS.cruise.made[0], water: 'the water' };
    m.w = 120; m.h = 34; m.tile = 16 * sOf(b.band); m.ship = b.id; m.band = b.band; m.floors = 3; m.theme = 'ship'; m.name = b.name + ', ' + DECKS[m.floor];
    const g = m.grid = newGrid(m.w, m.h, 'water'), cy = 17, half = x => x > 96 ? 14 * Math.sqrt(Math.max(0, 1 - ((x - 96) / 23) ** 2)) : x < 8 ? 9 + x * 0.6 : 14;
    const base = m.floor === 2 ? 'deck' : 'floor', inside = (x, y) => x >= 2 && x < 118 && Math.abs(y - cy + 0.5) <= half(x);
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (inside(x, y)) g[y][x] = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1) ? 'wall' : base;
    const put = (x, y, t) => { if (g[y] && g[y][x] === base || g[y] && (g[y][x] === 'tilefloor' || g[y][x] === 'carpet')) g[y][x] = t; };
    const room = (x0, y0, w, h, name, floor) => { rect(g, x0, y0, w, h, 'wall'); rect(g, x0 + 1, y0 + 1, w - 2, h - 2, floor || 'carpet'); const dy = y0 < cy ? y0 + h - 1 : y0, dx = x0 + (w >> 1) - 1; rect(g, dx, dy, 3, 1, 'door'); m.labels.push({ x: x0 + w / 2, y: y0 + 1.9, text: name }); };
    if (m.floor === 1) {
      for (let x = 6; x < 100; x++) for (let y = cy - 2; y < cy + 2; y++) g[y][x] = 'carpet';
      room(30, 5, 26, 9, 'Grand buffet', 'tilefloor'); for (let x = 33; x < 54; x += 4) { put(x, 8, 'counter'); put(x, 11, 'table'); }
      room(58, 5, 24, 9, 'Theater'); rect(g, 60, 7, 20, 1, 'deck'); for (let x = 61; x < 80; x += 2) { put(x, 9, 'couch'); put(x, 11, 'couch'); }
      room(30, 20, 18, 9, 'Shops'); for (let x = 32; x < 46; x += 3) put(x, 25, 'counter');
      room(50, 20, 18, 9, 'Casino'); for (let x = 53; x < 66; x += 4) put(x, 25, 'table');
      room(70, 20, 14, 9, 'Spa', 'tilefloor'); rect(g, 74, 24, 6, 3, 'water');
      room(94, 10, 14, 13, "Captain's bridge", 'floor'); g[16][94] = g[17][94] = 'door'; rect(g, 105, 13, 1, 7, 'counter');
      m.labels.push({ x: 20, y: 24, text: 'Atrium' }); for (const p of [[10, 8], [18, 8], [10, 26], [26, 8]]) put(p[0], p[1], 'plant');
      const gx = 14, gy = cy + 12; rect(g, gx, gy, 4, 2, 'exit'); m.links.push({ x: gx, y: gy, w: 4, h: 2, to: { area: '__shipexit', floor: 1 }, label: 'Down the gangway, off the ship', kind: 'exit' }); m.labels.push({ x: gx + 2, y: gy - 1, text: 'to the gangway' });
    } else if (m.floor === 2) {
      rect(g, 44, 10, 28, 14, 'tilefloor'); rect(g, 46, 12, 24, 10, 'water'); m.labels.push({ x: 58, y: 17, text: 'Swimming pool' });
      for (let x = 40; x < 78; x += 3) { put(x, 7, 'lounger'); put(x, 27, 'lounger'); if (R() < 0.4) put(x + 1, 6, 'umbrella'); if (R() < 0.4) put(x + 1, 28, 'umbrella'); }
      for (let x = 82; x < 90; x++) put(x, 8, 'counter'); m.labels.push({ x: 86, y: 6.6, text: 'Droplet Bar' }); for (const p of [[84, 11], [88, 11]]) put(p[0], p[1], 'table');
      m.labels.push({ x: 110, y: 15, text: 'Bow lookout' }); put(112, 12, 'bench'); put(112, 21, 'bench'); for (let x = 30; x < 40; x += 4) put(x, 17, 'plant');
    } else {
      for (let x = 6; x < 108; x++) for (let y = cy - 2; y < cy + 2; y++) if (inside(x, y) && g[y][x] !== 'wall') g[y][x] = 'carpet';
      for (let i = 0, x = 30; x < 92; x += 10, i++) { room(x, 5, 10, 10, 'Cabin ' + (301 + i * 2)); rect(g, x + 2, 8, 3, 2, 'bed'); put(x + 7, 8, 'table'); room(x, 19, 10, 10, 'Cabin ' + (302 + i * 2)); rect(g, x + 2, 24, 3, 2, 'bed'); put(x + 7, 25, 'table'); }
      m.labels.push({ x: 16, y: 24, text: 'Crew quarters' });
    }
    const st = (x, to) => { rect(g, x, cy - 6, 3, 2, 'stairs'); m.links.push({ x, y: cy - 6, w: 3, h: 2, to: { area: m.id, floor: to }, label: 'Stairs to the ' + DECKS[to], kind: 'stairs' }); m.labels.push({ x: x + 1.5, y: cy - 6.6, text: 'to the ' + DECKS[to] }); };
    [1, 2, 3].filter(f => f !== m.floor).forEach((f, i) => st(9 + i * 16, f));
    m.crowd = []; const n = Math.min(70, 25 + Math.round(b.pax / 12)), ok = []; for (let y = 2; y < m.h - 2; y++) for (let x = 3; x < m.w - 3; x++) if (/^(deck|floor|carpet|tilefloor)$/.test(g[y][x])) ok.push([x, y]);
    for (let i = 0; i < n; i++) { const p = ok[Math.floor(R() * ok.length)]; m.crowd.push({ x: (p[0] + 0.5) * m.tile, y: (p[1] + 0.5) * m.tile, vx: 0, vy: 0, t: 0, hue: Math.floor(R() * 360) }); }
  }
  function crowdBand(m) { return m.ship ? m.band : S.cities[m.city] ? S.cities[m.city].band : 'Dust'; }
  function shipActivities() {
    const n = S.aboard ? 'the ' + S.aboard.name : 'the ship', f = S.map.floor;
    return f === 1 ? [['Buffet', 'I help myself at the Grand buffet on ' + n + '.'], ['Theater', 'I take a seat in the theater of ' + n + ' for the evening show.'], ['Casino', 'I play a round at the casino on ' + n + '.'], ['Meet the captain', 'I ask to meet the captain of ' + n + '.']]
      : f === 2 ? [['Swim', 'I dive into the pool on the sun deck of ' + n + '.'], ['Droplet Bar', 'I order a drink at the Droplet Bar on ' + n + '.'], ['Lookout', 'I lean on the rail at the bow of ' + n + ' and look out over the water.'], ['Chat', 'I strike up a conversation with another passenger on ' + n + '.']]
      : [['Rest', 'I rest in my cabin on ' + n + '.'], ['Explore', 'I wander the cabin deck of ' + n + '.']];
  }
  function lifeMenu(root) {   // the rows under the map
    const row = (title, acts) => { const r = document.createElement('div'); r.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:3px 0;'; if (title) { const n = document.createElement('b'); n.style.cssText = 'margin-right:4px;color:#a9dcff;'; n.textContent = title; r.appendChild(n); } for (const a of acts) r.appendChild(btn(a[0], a[1], false)); root.appendChild(r); };
    if (S.map && S.map.ship) { row((S.aboard ? S.aboard.name : 'Ship') + ':', shipActivities().map(a => [a[0], () => { queue(shipTag(S.aboard || { band: S.myBand, kind: 'cruise', name: 'lost ship', made: 'cork', pax: 200, water: 'the water' }), 'Aboard.'); fill(a[1]); }])); return; }
    const b = boatNear(); if (b) row(b.name + ' (' + b.band + ' ' + BOATS[b.kind].label + ', ' + b.pax + ' aboard):', boatActions(b).map(a => [a[0], () => doBoatAction(b, a[0], a[1], a[2])]));
    const n = cruiseNear(); if (n && (!b || b !== n.b) && n.d <= LIFE_NEAR * 16 * sOf(S.myBand)) row('', [[n.b.hail ? 'The ' + n.b.name + ' is coming...' : 'Hail the ' + n.b.name, () => hailShip(n.b)]]);
    if (S.map && lifeOk(S.map) && !isMicro(S.myBand)) row('', [['Search for micros here', async () => { if (searchMicros()) { S.searched = true; await fill('I search ' + spotAt(S.map, S.px, S.py) + ' for micros.'); } }]]);
  }
  function lifeSig() { const b = boatNear(), n = cruiseNear(); return [b && b.id, n && n.d <= LIFE_NEAR * 16 * sOf(S.myBand) ? n.b.id + !!n.b.hail : 0, S.map && S.map.ship, S.lifeOff, (l => l && l.p.id + !!l.p.met)(localNear())]; }

  function garmentOf(c) { const L = (c.clothes || []); return L.length ? L[hash(c.species + L.join()) % L.length].toLowerCase() : 'clothes'; }
  function bumpChoices(n, inPuddle) {   // what can happen, by body and clothes
    const c = S.cast[n], b = hostBody(c), my = n === S.me ? 'my' : n.split(' ')[0] + "'s", out = [];
    if (inPuddle) return [[1, 'is swamped by the wave from ' + my + ' foot and spins across the puddle', 'hit']];
    out.push([4, 'crashes bow first into ' + my + ' leg', 'hit'], [1.5, 'scrapes along ' + my + ' side and is spun around', 'hit']);
    if (b.tail) out.push([1.5, 'runs into ' + my + ' tail and gets tangled in it', 'caught', my + ' tail']);
    if (b.top || b.bottom) { const w = garmentOf(c); out.push([3, 'is swept into the wet folds of ' + my + ' ' + w + ' and caught there', 'caught', 'the folds of ' + my + ' ' + w]); }
    return out;
  }
  function boatHit(m, b, n, list, pickNo) {
    const now = Date.now(), tot = list.reduce((q, o) => q + o[0], 0); let r = Math.random() * tot, o = list[0]; for (const e of list) { if ((r -= e[0]) <= 0) { o = e; break; } } if (pickNo !== undefined) o = list[pickNo];
    const mine = b === S.aboard ? ' and me among them' : b === S.riding ? ', me riding along,' : ''; b.bumpAt = now + 14000; S.bumpAt = now + 7000; b.hit = b.rock = now; b.stay = 0; b.hail = false; learn(b);
    let end = o[2]; if (end === 'hit') { b.dents = (b.dents || 0) + 1; if (b.dents >= 3) end = 'sunk'; }
    const txt = o[1] + (o[2] === 'hit' ? end === 'sunk' ? ', breaks up and sinks' : ['', ', cracking its hull', ', cracking its hull further'][Math.min(2, b.dents)] : '');
    queue('[Map: In the water, ' + boatNoun(b) + ', built from ' + b.made + ', with ' + people(b.pax) + ' aboard' + mine + ', ' + txt + '. It was an accident' + (n === S.me ? '.' : '; how ' + n.split(' ')[0] + ' reacts is up to them.') + ']', 'The ' + b.name + ' ' + txt + '.');
    T.log('boat: ' + b.name + ' ' + txt);
    if (end === 'caught') b.caught = { n, place: o[3], where: /tail/.test(o[3]) ? 'tail' : 'body', until: (S.turnNo || 0) + 3 };
    if (end === 'sunk') { b.gone = now; if (S.sunk.indexOf(b.id) < 0) S.sunk.push(b.id); if (S.sunk.length > 200) S.sunk.shift(); if (b === S.riding) { S.riding = null; setHint('The ' + b.name + ' is gone. You are in the water.'); } if (b === S.aboard) overboard(b); }
    const fx = end === 'sunk' ? 'boatSink' : end === 'caught' ? 'boatCatch' : 'boatHit';
    try { addFx(fx, n, null, { at: { x: b.x, y: b.y }, boat: b.id, band: b.band, what: ({ boatHit: 'Ship hit', boatSink: 'Ship sunk', boatCatch: 'Ship caught' })[fx] + ': ' + b.name, dur: end === 'sunk' ? 2400 : 1800 }); } catch (e) { T.log('boatfx: ' + e.message); }
    S.menuSig = ''; drawMenu();
  }
  function bumpBoats(m, pos) {
    if (!m || !m.boats || !m.boats.length) return; const now = Date.now(), who = [];
    m.boats = m.boats.filter(b => !b.gone || now - b.gone < 2600);
    for (const n in pos) if (S.cast[n] && !pos[n].gone) who.push({ n, x: pos[n].x, y: pos[n].y }); if (m === S.map && S.me && S.cast[S.me]) who.push({ n: S.me, x: S.px, y: S.py });
    for (const b of m.boats) {
      if (b.gone) continue; if (b.caught) { const h = who.find(a => a.n === b.caught.n); if (!h || (S.turnNo || 0) > b.caught.until) freeBoat(m, b); else { b.x = h.x + (b.caught.where === 'tail' ? 6 : 2) * sOf(S.cast[h.n].band); b.y = h.y + 1e-5; } continue; }
      for (const a of who) {
        const c = S.cast[a.n], me = a.n === S.me, mine = b === S.aboard || b === S.riding; if (sf(c.band) / sf(b.band) < stepRatio() || !wetAt(m, a.x, a.y)) continue;
        const s = sOf(c.band), pd = puddleAt(m, a.x, a.y); if (hullDist(b, a.x, a.y) > (pd ? 8 : 13) * s) continue;
        if (!me && !mine && !(isMicro(S.myBand) ? Math.hypot(b.x - S.px, b.y - S.py) < 3000 * 16 * sOf(S.myBand) : b.known)) continue;   // nobody here would see it
        if (now < (b.bumpAt || 0) || now < (S.bumpAt || 0)) continue; b.bumpAt = now + 1500; if (Math.random() > 0.35) continue;
        const stuck = m.boats.filter(q => q.caught && q.caught.n === a.n).length; boatHit(m, b, a.n, bumpChoices(a.n, !!pd).filter(o => stuck < 3 || !/caught|inside/.test(o[2]))); break;
      }
    }
  }
  function freeBoat(m, b) { b.caught = null; b.bumpAt = Date.now() + 14000; if (!wetAt(m, b.x, b.y)) { const w = findTileNear(m, 'water', b.x, b.y); if (w) { b.x = w.x; b.y = w.y; } } S.menuSig = ''; }
  function overboard(b) {   // the ship broke up with you aboard
    const r = S.shipReturn || { area: startArea(), floor: 1 }, back = S.outer && S.outer.map.id === r.area ? S.outer : null; leaveMap(); S.cur = { area: r.area, floor: r.floor || 1 };
    if (back) { S.map = back.map; S.npcPos = back.npcPos; } else { S.map = getMap(S.cur); S.npcPos = {}; } S.outer = null; S.aboard = null; S.shipReturn = null; S.px = b.x; S.py = b.y; S.atLink = null; syncActors(); S.menuSig = ''; drawBar(); setHint('The ' + b.name + ' breaks up. You are in the water.');
  }

  // ---------- locals: background people the module keeps itself, until someone talks to them ----------
  // Each has a name, age, species, size, colours, clothes and something they are doing, all from a seed, so they cost the
  // story nothing. When the player approaches one, a [Map: ...] tag hands those facts to the story and Voyage makes the NPC.
  // From then on the real NPC stands where the local stood. Those you have met are kept in locals.json with this save.
  const LOCAL_SPECIES = {   // coat (h, s, l), ears: 0 pointed 1 long 2 round 3 none, colour word
    Fox: [[18, 70, 48], 0, 'russet'], Wolf: [[215, 8, 50], 0, 'grey'], Rabbit: [[30, 30, 70], 1, 'cream'], Cat: [[28, 45, 55], 0, 'ginger'], Dog: [[32, 45, 45], 0, 'tan'], Bear: [[24, 40, 30], 2, 'brown'], Raccoon: [[210, 6, 46], 2, 'grey'], Otter: [[25, 38, 34], 2, 'brown'], Deer: [[28, 48, 50], 0, 'tan'], Horse: [[20, 48, 32], 0, 'chestnut'], Lion: [[38, 58, 58], 2, 'golden'], Tiger: [[26, 82, 54], 2, 'orange'], Badger: [[0, 0, 38], 2, 'grey'], Goat: [[35, 20, 82], 0, 'white'], Sheep: [[40, 25, 88], 2, 'cream'], Cow: [[25, 30, 40], 2, 'brown'], Kangaroo: [[24, 42, 52], 1, 'tan'], Hyena: [[36, 32, 52], 2, 'sandy'], Skunk: [[0, 0, 16], 2, 'black'], Squirrel: [[16, 58, 42], 0, 'red'], 'Red panda': [[12, 62, 40], 2, 'red'], Lizard: [[110, 32, 42], 3, 'green'], Crocodile: [[95, 28, 34], 3, 'green'], Raven: [[230, 15, 16], 3, 'black'], Owl: [[30, 32, 48], 0, 'brown'], Dragon: [[350, 52, 42], 0, 'crimson'], Cougar: [[30, 45, 56], 2, 'tan'], Hedgehog: [[28, 28, 40], 2, 'brown'], Human: [[24, 45, 62], 3, 'brown'],
  };
  const LOCAL_F = ['Renna', 'Odessa', 'Tamsin', 'Bryony', 'Colette', 'Imani', 'Petra', 'Saoirse', 'Delphine', 'Marisol', 'Yvette', 'Noor', 'Greta', 'Hazel', 'Rosalind', 'Ingrid', 'Carmen', 'Winona', 'Juniper', 'Thea', 'Priya', 'Lorna', 'Adaeze', 'Bettina', 'Camille', 'Dagny', 'Esme', 'Fern', 'Ottilie', 'Zelda'];
  const LOCAL_M = ['Alden', 'Bram', 'Cormac', 'Dmitri', 'Emeka', 'Fergus', 'Gustavo', 'Hollis', 'Idris', 'Jorah', 'Kenji', 'Leopold', 'Mateo', 'Nils', 'Otis', 'Pascal', 'Quincy', 'Rafael', 'Soren', 'Tobias', 'Ulric', 'Viktor', 'Wendell', 'Yusuf', 'Anselm', 'Barnaby', 'Cyril', 'Desmond', 'Elio', 'Rowan'];
  const LOCAL_L = ['Ashdown', 'Birch', 'Calloway', 'Drummond', 'Eastlake', 'Fairburn', 'Garrick', 'Hollins', 'Ibarra', 'Jessup', 'Kowalski', 'Lindqvist', 'Marlowe', 'Nakamura', 'Okafor', 'Pemberton', 'Quill', 'Rourke', 'Sandoval', 'Thackeray', 'Underhill', 'Vance', 'Whitlock', 'Yates', 'Zielinski', 'Brandt', 'Castellan', 'Devereux'];
  const LOCAL_COL = [['red', 2, 62, 46], ['navy', 225, 50, 28], ['green', 125, 36, 38], ['purple', 275, 42, 46], ['yellow', 50, 78, 56], ['teal', 180, 50, 38], ['grey', 0, 0, 55], ['white', 0, 0, 92], ['black', 0, 0, 16], ['pink', 335, 60, 70], ['orange', 24, 82, 54], ['blue', 215, 55, 50]];
  const DOING = {   // what someone might be doing here, and how it looks
    restroom: [['washing their hands', 'stand'], ['fixing their hair in the mirror', 'stand'], ['waiting for a stall', 'stand'], ['drying off with a towel', 'stand']], volleyball: [['cheering from the side of the court', 'stand'], ['waiting for the next game', 'sit'], ['stretching before a game', 'stand']], basketball: [['waiting for the next game', 'sit']], tennis: [['watching the match', 'sit']], sports: [['cheering from the sideline', 'stand'], ['jogging around the field', 'walk'], ['lacing up their cleats', 'sit']],
    yoga: [['rolling out a mat', 'squat'], ['sipping water between poses', 'sit']], gym: [['refilling a water bottle', 'stand'], ['resting between sets', 'sit'], ['wiping down a machine', 'stand'], ['checking the class schedule', 'stand']], picnic: [['eating a sandwich', 'sit'], ['tending a grill', 'stand'], ['unpacking a picnic basket', 'squat'], ['playing cards with friends', 'sit'], ['strolling between the tables', 'walk']], shop: [['browsing the shelves', 'walk'], ['comparing two price tags', 'stand'], ['restocking a shelf', 'stand'], ['running the register', 'stand'], ['carrying a full basket', 'walk']],
    library: [['reading at a table', 'sit'], ['looking for a book', 'walk'], ['shelving returns', 'stand'], ['taking notes', 'sit']], food: [['eating noodles', 'sit'], ['waiting in line to order', 'stand'], ['carrying a tray', 'walk'], ['nursing a coffee', 'sit'], ['clearing tables', 'walk']], clinic: [['waiting for their appointment', 'sit'], ['filling in a form', 'sit'], ['checking patients in', 'stand']], post: [['mailing a parcel', 'stand'], ['waiting in line', 'stand'], ['sorting letters', 'stand']], fire: [['checking the hoses', 'squat'], ['polishing a truck', 'stand'], ['drinking coffee between calls', 'sit']], parking: [['looking for their keys', 'stand'], ['loading a trunk', 'stand']], machines: [['checking a server rack', 'stand'], ['running a cable', 'squat']],
    transit: [['waiting for the next train', 'stand'], ['checking the timetable', 'stand'], ['dozing on a bench', 'sit'], ['hurrying with a suitcase', 'walk'], ['listening to music', 'stand']], museum: [['studying an exhibit', 'stand'], ['sketching a statue', 'sit'], ['leading a small tour', 'walk']], observatory: [['lining up the telescope', 'stand'], ['updating a star chart', 'sit']], market: [['calling out their prices', 'stand'], ['haggling over fruit', 'stand'], ['browsing the stalls', 'walk'], ['carrying shopping bags', 'walk'], ['tasting a sample', 'stand']], farm: [['hoeing a row', 'stand'], ['carrying a feed sack', 'walk'], ['picking fruit', 'stand']], camp: [['feeding the campfire', 'squat'], ['whittling a stick', 'sit'], ['coming back from a hike', 'walk']], yard: [['driving pallets around on foot', 'walk'], ['checking a shipping list', 'stand']], square: [['window shopping', 'walk'], ['eating lunch on a bench', 'sit'], ['playing guitar for tips', 'stand'], ['waiting for a friend', 'stand'], ['walking home with groceries', 'walk']], scanner: [['calibrating the scanner', 'stand'], ['writing up results', 'sit']],
    shore: [['sunbathing on a towel', 'lie'], ['building a sandcastle', 'squat'], ['walking along the water', 'walk'], ['reading under the sun', 'sit'], ['putting on sunscreen', 'sit'], ['looking for shells', 'walk'], ['swimming', 'swim'], ['floating on their back', 'swim']], openwater: [['swimming laps', 'swim'], ['treading water', 'swim']], pool: [['lounging by the water', 'lie'], ['swimming laps', 'swim'], ['dangling their feet in the water', 'sit'], ['fetching a towel', 'walk'], ['ordering at the snack bar', 'stand']], tidepools: [['peering into a tide pool', 'squat'], ['photographing a starfish', 'squat']], pier: [['fishing', 'sit'], ['leaning on the rail', 'stand'], ['untangling a line', 'sit']], deck: [['strolling with an ice cream', 'walk'], ['people-watching from a bench', 'sit'], ['leaning on the rail', 'stand']],
    lab: [['checking samples', 'stand'], ['reading a clipboard', 'walk'], ['arguing over a chart', 'stand'], ['wheeling a cart', 'walk']], building: [['waiting for someone', 'stand'], ['checking their phone', 'stand'], ['carrying a box', 'walk'], ['chatting on a call', 'walk'], ['looking for a room number', 'walk']], path: [['jogging', 'walk'], ['out for a walk', 'walk'], ['resting on the verge', 'sit']], forest: [['hiking', 'walk'], ['looking for birdsong', 'stand']], flower: [['smelling the flowers', 'stand'], ['sketching', 'sit'], ['weeding a bed', 'squat']], sand: [['walking barefoot', 'walk'], ['napping in the sun', 'lie']], grass: [['reading on the grass', 'sit'], ['throwing a frisbee', 'stand'], ['napping on a blanket', 'lie'], ['walking', 'walk'], ['having a snack', 'sit'], ['listening to music', 'sit']],
    micro: [['hauling a crumb home', 'walk'], ['scouting for water', 'walk'], ['mending a lint tent', 'squat'], ['trading pollen grains', 'stand'], ['resting on the trail', 'sit'], ['watching the sky for giants', 'stand']], town: [['selling crumbs from a cart', 'stand'], ['mending a net', 'sit'], ['carrying a bundle of thread', 'walk'], ['arguing about the price of dew', 'stand'], ['on their way to work', 'walk'], ['sweeping a doorstep', 'stand']], ship: [['sipping a drink at the rail', 'stand'], ['on duty in a crew uniform', 'walk'], ['looking for their cabin', 'walk'], ['showing off holiday photos', 'stand'], ['sunning on deck', 'stand']],
  };
  const ACT_DOING = { treadmill: 'running on a treadmill', bike: 'pedalling an exercise bike', bench: 'bench pressing', squats: 'doing barbell squats', bag: 'working a punching bag', yoga: 'holding a yoga pose', rower: 'on a rowing machine', volleyball: 'playing volleyball', soccer: 'playing soccer', basketball: 'playing basketball', tennis: 'playing tennis', catch: 'playing catch' };
  const LOCAL_N = { restroom: 3, volleyball: 4, basketball: 3, tennis: 3, sports: 4, yoga: 2, gym: 4, picnic: 9, shop: 6, library: 7, food: 12, clinic: 6, post: 5, fire: 4, parking: 3, machines: 3, transit: 11, museum: 8, observatory: 2, market: 13, farm: 3, camp: 3, yard: 4, square: 11, scanner: 3, shore: 13, openwater: 3, pool: 8, tidepools: 4, pier: 5, deck: 8, building: 6, path: 5, forest: 2, flower: 4, sand: 5, grass: 7 };
  function bandNear(s) { let best = 'Medium', d = 9; for (const b in DATA.sizeBands) { const e = Math.abs(Math.log(sOf(b) / s)); if (e < d) { d = e; best = b; } } return best; }
  function areaBands(m) {   // who an area is built for
    const n = String(m.name).toLowerCase(); if (/\b(huge|giant|colossus|extreme leviathan)\b/.test(n)) return ['Giant', 'Giant', 'Extreme Leviathan', 'Colossus']; if (/\bvery large\b/.test(n)) return ['Very Large']; if (/\blarge\b/.test(n)) return ['Large', 'Very Large']; if (/\b(tiny|small)\b/.test(n)) return ['Tiny', 'Small', 'Small']; if (/\bmedium\b/.test(n)) return ['Medium', 'Medium', 'Large', 'Very Large'];
    return ['Medium', 'Medium', 'Medium', 'Small', 'Small', 'Large', 'Large', 'Tiny', 'Very Large'];
  }
  function person(id, band, doing, pose) {   // the same id is always the same person
    if (S.met[id]) return S.met[id]; const R = rng(hash('who|' + id)), pick = a => a[Math.floor(R() * a.length)], female = R() < 0.5, names = Object.keys(LOCAL_SPECIES).filter(k => k !== 'Human'), sp = S.humanWorld || R() < 0.03 ? 'Human' : pick(names), L = LOCAL_SPECIES[sp], top = pick(['T-Shirt', 'Hoodie', 'Polo', 'V-Neck', 'Turtleneck', 'Tunic', 'Crop Top', 'Long Sleeve']), bottom = pick(['Jeans', 'Slacks', 'Sweat Pants', 'Jean Shorts', 'Skirt', 'Basketball Shorts']), tc = pick(LOCAL_COL), bc = pick(LOCAL_COL);
    return { id, name: pick(female ? LOCAL_F : LOCAL_M) + ' ' + pick(LOCAL_L), age: 21 + Math.floor(R() * 40), gender: female ? 'female' : 'male', species: sp, band, top: [tc[0], top], bottom: [bc[0], female || bottom !== 'Skirt' ? bottom : 'Jeans'], doing, pose, fur: hsl(L[0][0], L[0][1], Math.max(12, Math.min(92, L[0][2] + (R() - 0.5) * 12))), dark: hsl(L[0][0], L[0][1], Math.max(8, L[0][2] - 18)), coat: L[2], ear: L[1], shirt: hsl(tc[1], tc[2], tc[3]), pants: hsl(bc[1], bc[2], bc[3]) };
  }
  function ensureLocals(m) {
    if (!m || m.big || m.host || S.crowdOff || !m.grid) return; const sig = S.loc + '|' + (isMicro(S.myBand) ? S.myBand : 'macro') + '|' + !!S.humanWorld; if (m.localSig === sig) return; m.localSig = sig; m.locals = [];
    const id = String(m.id); if (m.city || m.ship || id === '__vents' || isContinentLoc()) return;
    const L = DATA.locations[S.loc], microTown = !!L && (L.name === 'Microcrown City' || L.region === 'Micro Sky Archipelago'), key = S.loc + '|' + m.id + '|' + (m.floor || 1) + '|' + Math.floor((S.turnNo || 0) / 20), R = rng(hash('locals|' + key)), pick = a => a[Math.floor(R() * a.length)], ts = TSZ(m);
    const add = (pid, band, d, x, y) => { if (S.gone[pid] || m.locals.some(q => q.p.id === pid)) return; const p = person(pid, band, d[0], d[1]); m.locals.push({ p, x, y, hx: x, hy: y, t: R() * 200, vx: 0, vy: 0, dir: Math.floor(R() * 3), ph: R() * 9 }); };
    if (!microTown) {
      const nm = m.name.toLowerCase(), lab = S.loc === 'Moncton Research Laboratory', kind = m.purpose || (lab ? 'lab' : DOING[m.theme] ? m.theme : 'grass'), remote = /\b(trail|pass|peak|cabin|overlook|ridge|grove|stone circle|preserve|reserve)\b/.test(nm), bands = m.purpose && m.s < 0.9 ? ['Small', 'Small', 'Tiny'] : areaBands(m);
      let n = remote ? 2 : m.floor > 1 || /hallway|corridor/.test(nm) ? 4 : LOCAL_N[kind] || 5; if (!m.purpose && !remote) n = Math.round(n * 1.6); const list = DOING[kind] || DOING.building, mid = anchor();
      for (let i = 0; i < n; i++) {
        const d = list[(i + Math.floor(R() * 2)) % list.length], b = pick(bands); let q = null;
        for (let k = 0; k < 24 && !q; k++) { const close = !m.purpose && i % 2 === 0 && d[1] !== 'swim' && k < 12, x = close ? mid.x + (R() - 0.5) * 40 * ts : (3 + R() * (m.w - 6)) * ts, y = close ? mid.y + (R() - 0.5) * 22 * ts : (3 + R() * (m.h - 5)) * ts, t = tileAtM(m, x, y), wet = !!t && WATERY.test(t); if (!t || linkAt(m, x, y) || (d[1] === 'swim' ? !wet : wet || TH[t].solid) || (m.props || []).some(p => !p.flat && Math.abs(p.x - x) < 26 * p.s && Math.abs(p.y - y) < 12 * p.s)) continue; if (m.locals.some(o => Math.hypot(o.x - x, o.y - y) < 14 * sOf(b))) continue; q = [x, y]; }
        if (q) add('l' + hash(key + i).toString(36), b, d, q[0], q[1]);
      }
    }
    if (isMicro(S.myBand) && (microTown || lifeOk(m))) {   // neighbours of a micro's own size, within a walk
      const a = anchor(), step = 16 * sOf(S.myBand);
      for (let i = 0; i < (microTown ? 12 : 7); i++) for (let k = 0; k < 8; k++) { const an = R() * 6.283, d = (14 + (microTown ? 160 : 420) * R() * R()) * step, x = a.x + Math.cos(an) * d, y = a.y + Math.sin(an) * d * 0.8, t = tileAtM(m, x, y); if (!t || TH[t].solid || WATERY.test(t)) continue; add('m' + S.myBand[0] + hash(key + 'n' + i).toString(36), S.myBand, DOING[microTown ? 'town' : 'micro'][i % 6], x, y); break; }
    }
    for (const k in S.met) { const p = S.met[k]; if (p.at && p.at[0] === S.loc && p.at[1] === m.id && !S.gone[k] && p.at[2] !== undefined) add(k, p.band, [p.doing, p.pose], p.at[2], p.at[3]); }   // those you met before are still around
  }
  function tickLocals(m, dt) {
    if (!m || !m.locals || S.map !== m) return; const k0 = Math.min(dt, MACRO_WARP);
    for (const o of m.locals) { if (o.p.pose !== 'walk' || o.still > Date.now()) { o.vx = o.vy = 0; continue; } const s = sOf(o.p.band), k = isMicro(o.p.band) ? dt : k0; o.t -= k; if (o.t <= 0) { o.t = 60 + Math.random() * 160; const r = Math.random(), v = 0.5 * s, back = Math.hypot(o.x - o.hx, o.y - o.hy) > 200 * s; o.vx = o.vy = 0; if (back) { const a = Math.atan2(o.hy - o.y, o.hx - o.x); o.vx = Math.cos(a) * v; o.vy = Math.sin(a) * v; } else if (r < 0.25) o.vx = v; else if (r < 0.5) o.vx = -v; else if (r < 0.65) o.vy = v; else if (r < 0.8) o.vy = -v; o.dir = Math.abs(o.vx) >= Math.abs(o.vy) ? (o.vx < 0 ? 1 : 2) : o.vy < 0 ? 3 : 0; }
      const x = o.x + Math.max(-4, Math.min(4, o.vx * k)), y = o.y + Math.max(-4, Math.min(4, o.vy * k)), t = tileAtM(m, x, y); if (t && !TH[t].solid && !WATERY.test(t) && !linkAt(m, x, y)) { o.x = x; o.y = y; } else o.t = 0; }
  }
  // everyone in the background who can be spoken to, with where they are right now
  function crowdPerson(m, i) { const band = crowdBand(m), d = DOING[m.ship ? 'ship' : 'town'], id = 'c' + hash(m.id + '|' + (m.floor || 1) + '|' + i).toString(36); const c = m.crowd && m.crowd[i]; if (c && c.who && !S.met[id]) return c.who; const p = person(id, band, d[i % d.length][0], d[i % d.length][1]); if (c) c.who = p; return p; }
  function localsHere() {
    const m = S.map, out = []; if (!m || S.crowdOff) return out; for (const o of m.locals || []) out.push({ p: o.p, x: o.x, y: o.y, o });
    for (const e of m.extras || []) if (!e.off && e.who) out.push({ p: e.who, x: e.x, y: e.y, act: e.act }); for (const G of m.games || []) for (const q of G.seats || []) if (!q.n && q.who) out.push({ p: q.who, x: q.x, y: q.y, act: G.kind }); return out;
  }
  function localNear() {
    if (!S.map || !S.me || !S.cast[S.me]) return null; const r = reach(); let best = null; const m = S.map;
    for (const l of localsHere()) { const d = Math.hypot(l.x - S.px, l.y - S.py) - 10 * sOf(l.p.band); if (d <= r && (!best || d < best.d)) best = Object.assign({ d }, l); }
    if (m.crowd && sf(S.myBand) / sf(crowdBand(m)) < stepRatio()) m.crowd.forEach((c, i) => { const d = Math.hypot(c.x - S.px, c.y - S.py); if (!c.gone && d <= r * 1.2 && (!best || d < best.d)) best = { d, x: c.x, y: c.y, c, i, p: null }; });
    if (best && !best.p) best.p = crowdPerson(m, best.i); return best;
  }
  const an = w => (/^[aeiou]/i.test(w) ? 'an ' : 'a ') + w;
  function localShort(p) { return (p.met ? p.name.split(' ')[0] + ', ' : '') + p.species.toLowerCase() + ' ' + p.doing.replace(/\btheir\b/g, p.gender === 'female' ? 'her' : 'his'); }
  function localFacts(p) { const her = p.gender === 'female' ? 'her' : 'his', coat = p.species === 'Human' ? p.coat + ' hair' : p.coat + (/Lizard|Crocodile|Dragon/.test(p.species) ? ' scales' : /Raven|Owl/.test(p.species) ? ' feathers' : ' fur'); return p.name + ', age ' + p.age + ', ' + p.gender + ' ' + p.species.toLowerCase() + ', ' + p.band + ' size band, ' + coat + ', wearing ' + an(p.top[0]) + ' ' + p.top[1].toLowerCase() + ' and ' + p.bottom[0] + ' ' + p.bottom[1].toLowerCase() + ', ' + p.doing.replace(/\btheir\b/g, her); }
  function introduce(l, how) {   // the hand-over: from here on they belong to the story
    const p = l.p, m = S.map; p.met = true; p.at = [S.loc, m.id, l.x, l.y]; p.turn = S.turnNo || 0; S.met[p.id] = p; S.pending = S.pending.filter(q => q.id !== p.id); S.pending.push({ id: p.id, name: p.name, until: (S.turnNo || 0) + 4, x: l.x, y: l.y, map: m.id, floor: m.floor || 1, act: l.act || null }); if (l.o) l.o.still = Date.now() + 120000;
    queue('[Map: ' + (how || 'I approach') + ' someone from the background who now joins the scene as a full NPC: ' + localFacts(p) + '. Keep these facts and fill in the rest. I only know what I can see or what they tell me.]', 'You approach ' + localShort(p) + '.');
    T.log('local: ' + p.name + ' (' + p.species + ', ' + p.band + ') handed to the story'); S.menuSig = '';
    const ids = Object.keys(S.met); if (ids.length > 150) for (const k of ids.sort((a, b) => S.met[a].turn - S.met[b].turn).slice(0, ids.length - 150)) if (!S.gone[k]) delete S.met[k];
  }
  function localActions(l) {
    const p = l.p, r = sf(S.myBand) / sf(p.band), it = p.met ? p.name.split(' ')[0] : 'the ' + p.species.toLowerCase() + ' ' + p.doing.replace(/\btheir\b/g, p.gender === 'female' ? 'her' : 'his'), a = [];
    if (r >= stepRatio()) { a.push(['Greet', 'I crouch down and quietly greet ' + it + '.'], ['Pick up', 'I reach down to pick up ' + it + '.'], ['Watch', 'I lean in close and watch ' + it + '.']); return a; }
    if (r <= 1 / stepRatio()) { a.push(['Call up', 'I wave and call up to ' + it + ', trying to be noticed.'], ['Watch', 'I watch ' + it + ' from the ground.']); return a; }
    a.push(['Say hello', 'I walk up to ' + it + ' and say hello.'], ['Ask what is going on', 'I ask ' + it + ' what is going on around here.'], ['Join in', 'I ask ' + it + ' if I can join in.'], ['Flirt', 'I flirt with ' + it + '.']); return a;
  }
  async function doLocal(l, text) { introduce(l); await fill(text); drawMenu(); }
  function meetResident(c) { const i = Object.keys(S.met).filter(k => k.indexOf('r' + c.id + '.') === 0).length, d = DOING.town, p = person('r' + c.id + '.' + i, c.band, d[(hash(c.id) + i) % d.length][0], d[(hash(c.id) + i) % d.length][1]); return { p, x: c.x, y: c.y }; }
  // "I talk to the fox by the grill": the player's own words can pick someone out too
  const TALK_RE = /\b(?:talk|speak|chat|walk (?:up|over) to|go (?:up|over) to|approach|greet|say (?:hi|hello)|hello to|ask|tell|wave (?:to|at)|flirt|join|sit (?:down )?(?:next to|beside|with)|call (?:out )?to|help|compliment|tease|pick up|grab|poke|tap)\b/i;
  function localFromLine(text) {
    const t = String(text || '').replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"/g, ' ').toLowerCase(); if (!S.map || !TALK_RE.test(t) || S.events.some(e => /now joins the scene/.test(e))) return;
    for (const n in S.cast) if (n !== S.me) { if (new RegExp('\\b' + n.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '.') + '\\b').test(t)) return; }   // someone the story already knows
    let best = null; for (const l of localsHere()) { const p = l.p, first = p.name.split(' ')[0].toLowerCase(); let k = p.met && new RegExp('\\b' + first + '\\b').test(t) ? 9 : 0; if (new RegExp('\\b' + p.species.toLowerCase() + '\\b').test(t)) k += 3; for (const w of p.doing.toLowerCase().split(/\W+/)) if (w.length > 4 && !/^(their|with|about|while|between)$/.test(w) && t.indexOf(w.replace(/(ing|s)$/, '')) >= 0) k += 2; if (t.indexOf(p.top[0] + ' ' + p.top[1].toLowerCase()) >= 0) k += 3; const d = Math.hypot(l.x - S.px, l.y - S.py) / (16 * sOf(S.myBand)); if (k && (!best || k > best.k || (k === best.k && d < best.d))) best = { l, k, d }; }
    if (!best && /\b(?:someone|somebody|a stranger|the nearest person|a (?:local|passer-?by|bystander|resident|passenger|vendor|clerk))\b/.test(t)) { const c = localNear() || localsHere().sort((a, b) => Math.hypot(a.x - S.px, a.y - S.py) - Math.hypot(b.x - S.px, b.y - S.py))[0]; if (c) best = { l: c }; }
    if (best) introduce(best.l, 'I turn to');
  }
  function settleLocals() {   // after a turn: has Voyage made them? then the real one takes their place
    for (const q of S.pending.slice()) {
      const first = q.name.split(' ')[0].toLowerCase(), n = Object.keys(S.cast).find(k => k !== S.me && (k.toLowerCase() === q.name.toLowerCase() || k.split(' ')[0].toLowerCase() === first));
      if (!n) { if ((S.turnNo || 0) > q.until) S.pending = S.pending.filter(e => e !== q); continue; }
      S.pending = S.pending.filter(e => e !== q); S.gone[q.id] = n; S.guest[n] = q.map.indexOf('__') === 0 && q.map.indexOf('__here') !== 0 ? q.map + '|' + q.floor : undefined; if (!S.guest[n]) delete S.guest[n];
      if (S.map && S.map.id === q.map && (S.map.floor || 1) === q.floor) { const m = S.map; S.npcPos[n] = { x: q.x, y: q.y, ax: q.x, ay: q.y, dir: 0, t: 60, vx: 0, vy: 0, area: m.id, moved: false }; if (m.locals) m.locals = m.locals.filter(o => o.p.id !== q.id); if (m.crowd) m.crowd.forEach((c, i) => { if (crowdPerson(m, i).id === q.id) c.gone = true; }); m.actSig = ''; }
      if (q.act && !S.act[n]) S.act[n] = { k: q.act, c: null }; if (!S.sprites[n]) S.sprites[n] = { seed: hash(n) }; T.log('local: ' + n + ' is an NPC now');
    }
  }
  function dressExtras(m) {   // the people playing and exercising get names too; those who joined the story step out
    if (S.crowdOff) { m.extras = []; return; } const base = S.loc + '|' + m.id + '|' + Math.floor((S.turnNo || 0) / 20);
    (m.extras || []).forEach((e, i) => { const id = 'x' + hash(base + 'e' + i).toString(36); e.who = person(id, bandNear(e.s), ACT_DOING[e.act] || 'exercising', 'stand'); if (S.gone[id]) e.off = true; });
    (m.games || []).forEach((G, j) => (G.seats || []).forEach((q, i) => { if (q.n) return; let id = 'x' + hash(base + 'g' + j + '.' + i).toString(36); if (S.gone[id]) id += 'b'; q.who = person(id, bandNear(q.s), ACT_DOING[G.kind] || 'playing', 'stand'); }));
  }
  // ---------- places with a purpose, and people doing what the place is for ----------
  // What a place is for comes from its name (or a location's description). Its things are props: drawn true to scale in
  // body heights of whoever the place is built for. What people do comes from the story ("Della does yoga on a purple mat").
  const PURPOSES = [
    ['restroom', /\b(rest ?rooms?|bath ?rooms?|wash ?rooms?|toilets?|locker rooms?|changing rooms?)\b/], ['volleyball', /\bvolleyball\b/], ['yoga', /\b(yoga|pilates|meditation)\b/],
    ['gym', /\b(gym|gymnasium|fitness|weight room|workout)\b/], ['basketball', /\bbasketball\b/], ['tennis', /\b(tennis|badminton|pickleball)\b/], ['sports', /\b(sports? (?:fields?|space)|soccer|football|baseball|recreation fields?)\b/],
    ['picnic', /\bpicnic\b/], ['scanner', /\bscanner\b/], ['shop', /\b(shelves|emporium|shops?|store|boutique|pet market|pet stall|pet gallery|pet pavilion|coastal exchange)\b/], ['library', /\b(library|bookstore|reading room|tissue archive)\b/],
    ['food', /\b(food court|caf[eé]s?|restaurant|diner|bakery|bistro|cafeteria|buffet)\b/], ['clinic', /\b(clinic|hospital|infirmary)\b/], ['post', /\bpost office\b/], ['fire', /\bfire (?:and rescue )?station\b/], ['parking', /\b(parking|garage)\b/],
    ['machines', /\b(network relay|network hub|power station|network services|server room)\b/], ['transit', /\b(transit (?:plaza|terminal)|terminal|rail depot|train station|bus station|trailhead station|central exchange)\b/],
    ['museum', /\b(museum|gallery)\b/], ['observatory', /\bobservatory\b/], ['market', /\b(market|bazaar)\b/], ['farm', /\b(farmstead|farm|orchard|harvest fields?|community garden|pastures)\b/], ['camp', /\b(forest camp|campsite|campground|cabin)\b/],
    ['yard', /\b(industrial yard|warehouse|loading bay|delivery center)\b/], ['square', /\b(plaza|square|civic center|residential arcade|west gate)\b|^moncton$/],
  ];
  const INDOORS = { restroom: 'tilefloor', yoga: 'deck', gym: 'floor', scanner: 'tilefloor', shop: 'floor', library: 'carpet', food: 'tilefloor', clinic: 'tilefloor', post: 'floor', fire: 'floor', parking: 'road', machines: 'floor', transit: 'floor', museum: 'floor', observatory: 'carpet' };
  const OUTDOORS = { volleyball: 'sand', basketball: 'road', tennis: 'grass', sports: 'grass', picnic: 'grass', market: 'plaza', farm: 'grass', camp: 'grass', yard: 'road', square: 'plaza' };
  function purposeOf(id, nm) {
    const L = DATA.locations[S.loc]; if (L && L.region !== 'Everyday Destinations') return null; if (L && L.name === 'Microcrown City') return null;
    const t = String(nm || '').toLowerCase().replace(/[_-]/g, ' '); if (/\b(hallway|corridor|lobby|section|pools?|hot tub|swimming)\b/.test(t)) return null;
    for (const [k, re] of PURPOSES) if (re.test(t)) return k;
    return null;
  }
  function placeBand(nm) { const n = String(nm || '').toLowerCase(); return /\b(huge|giant|extreme leviathan)\b/.test(n) ? 'Giant' : /\bcolossus\b/.test(n) ? 'Colossus' : /\bvery large\b/.test(n) ? 'Very Large' : /\blarge\b/.test(n) ? 'Large' : /\b(tiny|small)\b/.test(n) ? 'Small' : 'Medium'; }
  const MAT_COLS = ['hsl(275,42%,55%)', 'hsl(180,48%,42%)', 'hsl(335,58%,66%)', 'hsl(215,55%,52%)', 'hsl(120,34%,45%)', 'hsl(24,75%,56%)', 'hsl(52,70%,58%)', 'hsl(350,60%,48%)'];
  const ROOMY = { restroom: [15, 10], volleyball: [21, 14], basketball: [20, 13], tennis: [20, 13], sports: [22, 13], yoga: [13, 10], gym: [26, 13], picnic: [20, 13], shop: [15, 11], library: [16, 12], food: [17, 12], clinic: [15, 9], post: [13, 8], fire: [22, 11], parking: [22, 11], machines: [13, 9], transit: [22, 11], museum: [16, 11], observatory: [13, 9], scanner: [12, 8], market: [19, 12], farm: [24, 15], camp: [17, 12], yard: [22, 13], square: [18, 12] };
  function innOf(kind, nm) { return INDOORS[kind] || (/\b(hall|pavilion)\b/i.test(nm || '') ? 'floor' : null); }
  const ALL_SIZES = /\b(?:all-size|cross-scale|every size|multiple size|all size)\b/i;   // halls for everyone: high enough for a Colossus
  function buildPurpose(m, R, info, kind) {
    const id0 = m.id;
    const inn = innOf(kind, info.name), base = inn || OUTDOORS[kind], sz = kind === 'shop' && isPetShop(info.name) ? [21, 15] : ROOMY[kind] || [18, 12], mixed = !!inn && ALL_SIZES.test(info.name + ' ' + (String(id0).indexOf('__here') === 0 ? locText() : '')), s1 = sOf(builtFor(id0, info.name)), s = inn ? roomFor(id0, s1, mixed ? s1 * 16.7 : 0) : s1, ts = m.tile = TILE * s;   // sized in body heights of whoever it is for
    if (inn) { m.s0 = s; m.base = s1; m.high = mixed ? s1 * 16.7 : 0; } if (mixed) m.wallH = 56; m.w = Math.round(sz[0] * 2.5 * (mixed ? 2 : 1)); m.h = Math.round(sz[1] * 2.5 * (mixed ? 2 : 1)); m.purpose = kind; m.floors = 1; m.props = []; m.extras = []; m.games = [];
    const g = m.grid = newGrid(m.w, m.h, base), u = 40 * s, W = m.w * ts, H = m.h * ts, cy = H / 2, top = 2.1 * ts, pick = a => a[Math.floor(R() * a.length)];
    m.pal = { fix: TH[base].base }; m.s = s;
    const put = (k, x, y, o) => { const p = Object.assign({ k, x, y, s }, o || {}); m.props.push(p); if (p.solid) { const hw = p.solid * 40 * p.s / 2; for (let X = Math.floor((x - hw) / ts); X <= (x + hw) / ts; X++) for (let Y = Math.floor((y - 0.25 * 40 * p.s) / ts); Y <= Math.floor(y / ts); Y++) if (g[Y] && g[Y][X] === base) g[Y][X] = 'fix'; } return p; };
    const lab = (x, y, text) => m.labels.push({ x: x / ts, y: y / ts, text });
    const row = (n, x0, dx, fn) => { for (let i = 0; i < n && x0 + i * dx < W - 0.6 * u; i++) fn(x0 + i * dx, i); };
    const fit = (dx, from, to) => Math.max(1, Math.floor(((to || W) - from) / dx));
    const ex = (act, prop, x, y, o) => m.extras.push(Object.assign({ act, prop, x, y, s: prop ? prop.s : s, hue: Math.floor(R() * 360), ear: Math.floor(R() * 4), ph: R() * 10 }, o || {}));
    const back = top + 0.35 * u, front = H - 1.9 * ts;   // the line things stand on along the back wall, and at the front
    if (kind === 'restroom') {
      const n = Math.min(8, fit(1.05 * u, 0.9 * u, W * 0.6)); row(n, 1 * u, 1.05 * u, x => put('stall', x, top + 1.0 * u, { solid: 0.9 })); lab(1 * u + n * 0.5 * u, top + 1.45 * u, 'Stalls');
      const sx = 1 * u + n * 1.05 * u + 0.5 * u; row(Math.min(5, fit(0.75 * u, sx, W - u)), sx, 0.75 * u, x => put('sink', x, back + 0.2 * u, { solid: 0.5 })); lab(sx + u, back + 0.75 * u, 'Sinks');
      row(Math.min(4, fit(1.1 * u, u, W * 0.5)), u, 1.1 * u, x => put('showerbox', x, front, { solid: 0.9 })); lab(2.2 * u, front + 14 * s, 'Showers');
      const bx = W * 0.56; row(Math.min(6, fit(0.45 * u, bx, W * 0.8)), bx, 0.45 * u, x => put('locker', x, front, { solid: 0.4 })); lab(bx + 0.9 * u, front + 14 * s, 'Lockers');
      row(3, W * 0.86, 0.42 * u, x => put('stall', x, front - 0.1 * u, { s: s * 0.35, solid: 0.9 })); lab(W * 0.89, front + 14 * s, 'Smaller fixtures');
    } else if (kind === 'volleyball' || kind === 'basketball' || kind === 'tennis') {
      const cw = 8 * u, cs = s, nx = 2, ny = 2;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = W * (i + 0.5) / nx, y = H * (j + 0.5) / ny, c = put('court', x, y, { game: kind, s: cs, flat: true }); lab(x, y - cw * 0.31, (kind === 'volleyball' ? 'Volleyball' : kind === 'tennis' ? 'Tennis' : 'Basketball') + ' court ' + (j * nx + i + 1)); if ((i + j) % 2 === 0) m.games.push({ kind, court: c, seats: [], hue: R() * 360 }); }
      row(4, W * 0.2, W * 0.2, x => put('bench2', x, H - 34 * s)); if (kind === 'volleyball') put('rackballs', W * 0.08, top + 0.6 * u, {});
    } else if (kind === 'sports') {
      const cw = 11 * u, c = put('court', W * 0.36, H * 0.5, { game: 'soccer', s: cw / 440, flat: true }); lab(c.x, H * 0.5 - cw * 0.33, 'Soccer field'); m.games.push({ kind: 'soccer', court: c, seats: [], hue: R() * 360 });
      const ds = s; put('diamond', W * 0.84, H * 0.62, { s: ds, flat: true }); lab(W * 0.84, H * 0.62 - ds * 170, 'Baseball diamond'); put('bench2', W * 0.7, H - 34 * s); put('bench2', W * 0.9, H - 34 * s); put('scoreboard', W * 0.36, top + 0.4 * u);
    } else if (kind === 'yoga' || kind === 'gym') {
      const yoga = kind === 'yoga', yx = yoga ? 0.9 * u : 0.9 * u, yy = yoga ? top + 1.2 * u : cy + 1.6 * u, yw = yoga ? W - u : W * 0.44, mats = [];
      if (!yoga) rect(g, 2, Math.floor((cy + 1.1 * u) / ts), Math.floor(yw / ts), m.h - Math.floor((cy + 1.1 * u) / ts) - 2, 'deck');
      for (let y = yy; y < H - 0.4 * u && mats.length < 24; y += yoga ? 1.55 * u : 0.95 * u) for (let x = yx + 0.3 * u; x < yx + yw - 0.9 * u && mats.length < 24; x += yoga ? 2.1 * u : 1.65 * u) mats.push(put('mat', x, y, { c: MAT_COLS[mats.length * 3 % 8], flat: true }));
      put('mirror', yx + yw / 2 - 0.4 * u, yoga ? top + 0.1 * u : cy + 1.05 * u, { len: Math.min(6, yw / u - 1) }); lab(yx + 1.2 * u, yoga ? top + 0.7 * u : cy + 1.25 * u, 'Yoga studio'); put('ballstack', yx + yw - 0.6 * u, H - 0.4 * u);
      mats.filter((q, i) => i % 3 === 1).slice(0, 4).forEach(q => ex('yoga', q, q.x, q.y));
      if (!yoga) {
        const y1 = back + 0.9 * u, ec = i => MAT_COLS[(i * 5 + 3) % 8]; lab(2.4 * u, top + 0.3 * u, 'Cardio'); const A = [];
        row(4, 1 * u, 1.35 * u, (x, i) => A.push(put('treadmill', x, y1, { c: ec(i) }))); row(3, 1 * u, 1.3 * u, (x, i) => A.push(put('bike', x, y1 + 1.35 * u, { c: ec(i + 1) }))); row(2, 5.2 * u, 1.8 * u, (x, i) => A.push(put('rower', x, y1 + 1.35 * u, { c: ec(i + 4) })));
        const wx = Math.max(9 * u, W * 0.5); lab(wx + 1.6 * u, top + 0.3 * u, 'Free weights'); row(3, wx, 1.7 * u, (x, i) => A.push(put('benchpress', x, y1 + 0.1 * u, { c: ec(i + 2) }))); row(2, wx + 5.4 * u, 1.5 * u, (x, i) => A.push(put('squatrack', x, y1 + 0.1 * u, { c: ec(i) }))); put('dumbrack', wx + 1.2 * u, y1 + 1.35 * u, { c: ec(6) }); row(2, wx + 4 * u, 1.3 * u, x => A.push(put('pullbar', x, y1 + 1.5 * u)));
        const bx = W * 0.54; lab(bx + 1 * u, cy + 1.25 * u, 'Boxing and kettlebells'); row(2, bx, 1.6 * u, (x, i) => A.push(put('bag', x, cy + 2.9 * u, { c: ec(i * 3 + 2) }))); row(3, bx + 3.5 * u, 0.8 * u, (x, i) => put('kettle', x, cy + 2.9 * u, { c: ec(i) })); row(8, bx + 3 * u, 0.45 * u, x => put('locker', x, H - 24 * s, { solid: 0.4 })); lab(bx + 4.6 * u, H - 10 * s, 'Lockers');
        row(3, W * 0.88, 1.4 * u * 0.33, (x, i) => put(['treadmill', 'bike', 'mat'][i], x, y1 + 1.2 * u, { s: s * 0.33, c: ec(i), flat: i === 2 })); lab(W * 0.9, y1 + 0.5 * u, 'Small sizes');
        for (const [k, act] of [['treadmill', 'treadmill'], ['bike', 'bike'], ['benchpress', 'bench'], ['squatrack', 'squats'], ['bag', 'bag']]) { const q = A.filter(p => p.k === k), p = q[Math.floor(R() * q.length)]; if (p && R() < 0.8) ex(act, p, p.x, p.y); }
      }
    } else if (kind === 'picnic') {
      rect(g, 0, (m.h >> 1) - 1, m.w, 3, 'path'); let n = 0;
      for (let y = 1.8 * u; y < H - 0.3 * u; y += 2 * u) { if (Math.abs(y - cy) < 0.6 * u) continue; for (let x = 1.8 * u; x < W - u; x += 3.2 * u) { n++; if (n % 4 === 0) put('shelter', x, y + 0.3 * u); put('picnictable', x, y); if (n % 2) put('grill', x + 1.4 * u, y - 0.2 * u); if (n % 3 === 0) put('bin', x - 1.3 * u, y); } }
      scatter(g, m.w, m.h, 26, 'tree', R, ['grass'], { x0: 2, y0: 2, w: m.w - 4, h: 5 }); lab(W / 2, 30 * s, info.name);
    } else if (kind === 'shop' && isPetShop(info.name)) {   // aisles of terrariums and cups, all open to each other
      for (let j = 0; j < 4; j++) for (const x of [W * 0.27, W * 0.73]) put('terra', x, back + 1.3 * u + j * 2.6 * u, { solid: 7.4, len: 7.4, dep: 0.62, hh: 1.1, kind: 'mix', seed: Math.floor(R() * 999) });
      for (const x of [W * 0.3, W * 0.5]) put('terra', x, H - 2.0 * u, { solid: 3.2, len: 3.2, dep: 0.8, hh: 0.75, kind: 'cups', seed: Math.floor(R() * 999) }); put('checkout', W - 2.4 * u, H - 1.9 * u, { solid: 1.2 }); lab(W - 2.4 * u, H - 2.9 * u, 'Checkout'); lab(W / 2, back + 0.2 * u, info.name);
    } else if (kind === 'shop') {
      for (let j = 0, y = back + 0.6 * u; y < H - 0.2 * u && j < 8; y += 1.5 * u, j++) { if (Math.abs(y - cy) < 0.55 * u) continue; for (let x = 1.4 * u; x < W - 3 * u; x += 2.3 * u) put('shelf', x, y, { solid: 2, seed: Math.floor(R() * 999) }); }
      put('checkout', W - 1.4 * u, H - 0.5 * u, { solid: 1.2 }); lab(W - 1.4 * u, H - 1.4 * u, 'Checkout'); lab(W / 2, back, info.name);
    } else if (kind === 'library') {
      const arc = /archive/.test(info.name); for (let y = back + 0.7 * u, j = 0; y < cy - 0.4 * u && j < 3; y += 1.3 * u, j++) for (let x = 1.3 * u; x < W - u; x += 2.2 * u) put(arc ? 'sampleshelf' : 'bookshelf', x, y, { solid: 1.9, seed: Math.floor(R() * 999) });
      for (let y = cy + 1.3 * u; y < H - 0.2 * u; y += 1.5 * u) for (let x = 1.6 * u; x < W - u; x += 2.6 * u) put('desk', x, y, { solid: 1.2 }); lab(W / 2, cy + 0.8 * u, arc ? 'Sample stations' : 'Reading tables');
    } else if (kind === 'food') {
      row(5, 1.6 * u, (W - 2 * u) / 5, (x, i) => { put('kiosk', x, back + 0.7 * u, { c: MAT_COLS[i], solid: 2 }); lab(x, back + 1.15 * u, ['Noodles', 'Grill', 'Bakery', 'Salads', 'Coffee'][i]); });
      for (let y = cy + 1.1 * u; y < H; y += 1.4 * u) for (let x = 1.3 * u; x < W - 0.6 * u; x += 2 * u) put('cafetable', x, y, { c: pick(MAT_COLS) });
    } else if (kind === 'clinic') {
      row(Math.min(5, fit(2.2 * u, u)), 1.6 * u, 2.2 * u, (x, i) => { put('exambed', x, back + 0.8 * u, { solid: 1.4 }); put('curtain', x + 1.05 * u, back + 0.8 * u); lab(x, back + 1.15 * u, 'Exam ' + (i + 1)); }); put('checkout', W * 0.8, cy + 1.6 * u, { solid: 1.2 }); lab(W * 0.8, cy + 0.6 * u, 'Front desk'); row(6, 1.2 * u, 0.8 * u, x => put('chair', x, cy + 1.8 * u)); lab(3 * u, cy + 1 * u, 'Waiting area');
    } else if (kind === 'post') {
      row(4, 1.8 * u, (W - 3 * u) / 4, (x, i) => { put('checkout', x, back + 0.9 * u, { solid: 1.2 }); lab(x, back, 'Window ' + (i + 1)); }); row(Math.min(18, fit(0.46 * u, u)), u, 0.46 * u, x => put('locker', x, H - 24 * s, { solid: 0.4, c: '#2f5f9e' })); lab(W / 2, H - 10 * s, 'Parcel lockers'); row(4, W * 0.3, 1.6 * u, x => put('crates', x, cy + 1.6 * u));
    } else if (kind === 'fire' || kind === 'parking') {
      const fire = kind === 'fire', dx = fire ? 5 * u : 3.4 * u; for (const y of [back + 1.3 * u, H - 0.5 * u]) for (let x = dx * 0.6, i = 0; x < W - dx * 0.4; x += dx, i++) { put('bay', x, y + 0.15 * u, { flat: true, len: dx / u * 0.92 }); if (R() < 0.75) put(fire ? 'truck' : 'car', x, y, { c: fire ? '#c0392b' : pick(MAT_COLS), solid: fire ? 3.6 : 2.2 }); }
      if (fire) { row(6, W * 0.72, 0.46 * u, x => put('locker', x, cy - 0.4 * u, { c: '#b8862b' })); lab(W * 0.76, cy - 1.4 * u, 'Turnout gear'); }
    } else if (kind === 'transit') {
      rect(g, 1, 3, m.w - 2, Math.max(3, Math.round(1.1 * u / ts)), 'road'); put('train', W * 0.45, top + 1.0 * u, { len: Math.min(14, W / u * 0.7) }); lab(W / 2, top + 1.45 * u, 'Platform 1'); row(5, 2 * u, W / 5, (x, i) => { put('bench2', x, top + 2.1 * u); if (i % 2) put('timetable', x + 1.2 * u, top + 2.1 * u); });
      row(4, 2.4 * u, (W - 3 * u) / 4, (x, i) => { put('bay', x, H - 0.4 * u, { flat: true, len: 3.2 }); if (i % 2 === 0) put('bus', x, H - 0.5 * u, { c: pick(MAT_COLS), solid: 2.8 }); }); lab(W / 2, H - 1.8 * u, 'Bus bays');
    } else if (kind === 'museum') { for (let y = back + 1 * u; y < H; y += 1.8 * u) { if (Math.abs(y - cy) < 0.5 * u) continue; for (let x = 1.5 * u; x < W - 0.8 * u; x += 2.4 * u) put('exhibit', x, y, { seed: Math.floor(R() * 999), solid: 0.6 }); } row(6, 1.6 * u, W / 6, (x, i) => put('painting', x, top + 0.1 * u, { c: MAT_COLS[i] })); lab(W / 2, top + 0.8 * u, info.name); }
    else if (kind === 'observatory') { put('telescope', W / 2, cy - 0.6 * u, { s: s * 2, solid: 1 }); row(6, 1.4 * u, W / 6, x => put('desk', x, H - 0.4 * u, { solid: 1.2 })); lab(W / 2, cy, 'The telescope'); }
    else if (kind === 'scanner') { put('ring', W / 2, cy - 0.5 * u, { s: s * 1.7 }); lab(W / 2, cy + 0.4 * u, 'Body scanner'); row(5, W * 0.2, 1.4 * u, x => put('console', x, H - 0.4 * u, { solid: 1 })); lab(W * 0.2 + 2.6 * u, H - 1.3 * u, 'Control desks'); }
    else if (kind === 'machines') { for (let y = back + 0.9 * u; y < H; y += 1.7 * u) { if (Math.abs(y - cy) < 0.5 * u) continue; for (let x = 1.2 * u; x < W - 0.6 * u; x += 1.3 * u) put('server', x, y, { solid: 0.8, seed: Math.floor(R() * 999) }); } }
    else if (kind === 'market') { rect(g, 0, (m.h >> 1) - 2, m.w, 4, 'path'); for (let y = 1.7 * u; y < H; y += 2.1 * u) { if (Math.abs(y - cy) < 0.7 * u) continue; for (let x = 1.5 * u, i = 0; x < W - u; x += 2.6 * u, i++) put('kiosk', x, y, { c: pick(MAT_COLS), solid: 2 }); } lab(W / 2, 26 * s, info.name); }
    else if (kind === 'farm') { for (let y = Math.floor(m.h * 0.5) + 4; y < m.h - 3; y++) for (let x = 3; x < m.w - 3; x++) if (Math.floor(x / 14) % 2 === 0) g[y][x] = 'field'; if (/orchard/.test(info.name.toLowerCase())) for (let y = 8; y < m.h / 2 - 3; y += 6) for (let x = 6; x < m.w - 6; x += 7) g[y][x] = 'tree'; else { put('barn', W * 0.25, cy - 0.7 * u, { solid: 4 }); put('fence', W * 0.68, cy - 0.7 * u, { len: Math.min(12, W / u * 0.5) }); row(3, W * 0.55, 1.6 * u, x => put('haybale', x, cy - 1.4 * u)); } rect(g, 0, (m.h >> 1) - 1, m.w, 3, 'path'); lab(W / 2, 30 * s, info.name); }
    else if (kind === 'camp') { scatter(g, m.w, m.h, 120, 'tree', R, ['grass'], { x0: 2, y0: 2, w: m.w - 4, h: Math.floor(m.h * 0.3) }); put('campfire', W / 2, cy); if (/cabin/.test(info.name.toLowerCase())) put('barn', W * 0.5, cy - 1.6 * u, { solid: 4, c: '#7a5230' }); [[-3.4, -0.6], [3.4, -0.6], [-2.6, 1.9], [2.6, 1.9]].forEach((k, i) => put('tent', W / 2 + k[0] * u, cy + k[1] * u, { c: MAT_COLS[i * 2], solid: 1.6 })); row(4, W / 2 - 1.5 * u, u, x => put('logseat', x, cy + 0.9 * u)); lab(W / 2, 30 * s, info.name); }
    else if (kind === 'yard') { for (let y = back + 1 * u; y < H; y += 2 * u) { if (Math.abs(y - cy) < 0.7 * u) continue; for (let x = 2.2 * u; x < W - u; x += 4.2 * u) if (R() < 0.75) put('container', x, y, { c: pick(MAT_COLS), solid: 3.4 }); else put('crates', x, y); } }
    else if (kind === 'square') { blob(g, m.w / 2, m.h / 2, m.w * 0.2, m.h * 0.22, 'path', R); put('statue', W / 2, cy, { solid: 0.9, s: s * 1.6 }); row(6, 1.5 * u, (W - 2 * u) / 6, (x, i) => { put('shopfront', x, back + 1.2 * u, { c: MAT_COLS[i], solid: 2.2 }); put('bench2', x, H - 0.8 * u); }); lab(W / 2, cy + 0.4 * u, info.name); }
    const brd = inn ? 'wall' : base === 'sand' ? 'beachgrass' : 'tree';
    for (let x = 0; x < m.w; x++) { g[0][x] = brd; if (inn) g[1][x] = 'wall'; g[m.h - 1][x] = brd; } for (let y = 0; y < m.h; y++) { g[y][0] = brd; g[y][m.w - 1] = brd; }
    if (inn) { m.theme = 'building'; for (let y = (m.h >> 1) - 2; y < (m.h >> 1) + 2; y++) for (let x = 1; x < m.w - 1; x++) if (TH[g[y][x]].solid) g[y][x] = base; const vx = 3 + Math.floor(R() * (m.w - 6)); g[1][vx] = 'vent'; m.links.push({ x: vx, y: 1, w: 1, h: 1, to: { area: '__vents', floor: 1, grate: m.id + '|' + m.floor + '|c' }, label: 'vent', kind: 'vent', room: 'c' }); }
    if (m.floor === 1) { const th = m.theme; m.theme = 'hall'; addExits(m, R); m.theme = th;
      for (const l of m.links) if (l.kind === 'exit') { const x0 = (l.x - 1.5) * ts, x1 = (l.x + l.w + 1.5) * ts, y0 = (l.y - 1) * ts, y1 = (l.y + l.h + 3) * ts; m.props = m.props.filter(p => { const hw = (p.solid || 0.8) * 20 * p.s, hit = !p.flat && p.x + hw > x0 && p.x - hw < x1 && p.y > y0 && p.y - 0.4 * 40 * p.s < y1; if (hit) m.extras = m.extras.filter(e => e.prop !== p); return !hit; }); }
      m.labels = m.labels.filter(q => /^to /.test(q.text) || !m.links.some(l => l.kind === 'exit' && Math.abs(l.x + l.w / 2 - q.x) < 9 && Math.abs(l.y + l.h / 2 - q.y) < 4));
      if (inn) for (let y = 2; y < m.h - 1; y++) for (let x = 1; x < m.w - 1; x++) if ((g[y][x] === 'path' && kind !== 'market') || (g[y][x] === 'fix' && !m.props.some(p => p.solid && Math.abs(p.x - (x + 0.5) * ts) < p.solid * 20 * p.s + ts && Math.abs(p.y - (y + 0.5) * ts) < 0.5 * 40 * p.s))) g[y][x] = base; }
  }
  // --- what people do ---
  const ACTS = [
    ['volleyball', /\b(?:beach )?volley ?ball\b/, 'game'], ['basketball', /\bbasketball\b|\bshoot(?:s|ing)? hoops\b/, 'game'], ['tennis', /\b(?:tennis|badminton|pickleball)\b/, 'game'], ['soccer', /\bsoccer\b|\bkick(?:s|ing)? (?:a|the) (?:soccer )?ball (?:back|around|to)/, 'game'], ['catch', /\b(?:play(?:s|ing)? catch|frisbee|toss(?:es|ing)? (?:a|the) (?:\w+ )?ball (?:back and forth|to))\b/, 'game'],
    ['yoga', /\b(?:yoga|pilates|downward[- ](?:facing )?dog|warrior (?:one|two|three|pose|i{1,3})|child'?s pose|tree pose|cobra pose|cat[- ]cow|lotus (?:pose|position)|savasana|corpse pose|sun salutations?|plank(?:s|ing)?)\b/, 'mat'],
    ['bike', /\b(?:stationary|exercise|spin(?:ning)?) (?:bike|cycle)|\bspin class\b|\bpedal(?:s|ing)\b/, 'bike'], ['treadmill', /\b(?:treadmill|elliptical)\b/, 'treadmill'], ['rower', /\browing machine|\brower\b|\bergometer\b/, 'rower'], ['bench', /\bbench[- ]press\w*|\bchest press\w*/, 'benchpress'], ['squats', /\b(?:squat rack|barbell squats?|(?:does|doing|do|rep\w*|sets? of|heavy) (?:\w+ ){0,2}squats|deadlifts?|deadlifting)\b/, 'squatrack'],
    ['pullup', /\b(?:pull|chin)[- ]?ups?\b/, 'pullbar'], ['bag', /\b(?:punching|heavy|boxing) bag\b|\bshadow[- ]?box\w*/, 'bag'], ['kettle', /\bkettlebells?\b/, 'kettle'], ['curls', /\b(?:dumb ?bells?|bicep curls?|curls? (?:a |the |her |his |their )?(?:weights?|barbell)|hand weights|free weights|lift(?:s|ing)? weights)\b/, null], ['pushup', /\b(?:push|press)[- ]?ups?\b/, 'mat'], ['situp', /\b(?:sit[- ]?ups?|crunches)\b/, 'mat'], ['jacks', /\b(?:jumping jacks?|jump(?:s|ing)? rope|skipping rope|aerobics|zumba)\b/, null], ['stretch', /\b(?:stretch(?:es|ing)? (?:out )?(?:her|his|their|before|after|on|for)|warm(?:s|ing) up|cool(?:s|ing) down|toe touches)\b/, 'mat'],
  ];
  const ACT_KIND = {}; for (const a of ACTS) ACT_KIND[a[0]] = a[2];
  const NOT_NOW = /\b(?:used to|will|would|could|might|maybe|later|tomorrow|yesterday|earlier|want(?:s|ed)? to|wanna|suggest\w*|offer\w*|invite\w*|ask(?:s|ed|ing)? (?:if|whether|you|about)|talk(?:s|ing)? about|mention\w*|plan(?:s|ning) to|instead of|no longer|not |n't |never|teach\w* you|about to|let's|how about|want to)\b|\?/i;
  const ENDED = /\b(?:stop(?:s|ped)?|finish(?:es|ed)?|quit(?:s)?|ends?|ended|done|steps? off|climbs? off|gets? off|hops? off|leaves? the court|walks? off|rolls? up (?:her|his|their|the) mat|sets? down|puts? down|racks? the|takes? a break|game is over|calls? it a day)\b/i;
  const MORE_COLS = [['magenta', 315, 70, 50], ['turquoise', 174, 60, 50], ['lavender', 265, 50, 76], ['maroon', 350, 60, 26], ['lime', 90, 65, 50], ['aqua', 185, 65, 55], ['coral', 12, 80, 66], ['mint', 150, 45, 72], ['peach', 24, 80, 76], ['burgundy', 345, 55, 28], ['indigo', 250, 50, 38], ['lilac', 285, 42, 74], ['rose', 345, 62, 66], ['olive', 70, 40, 36]];
  function colourOf(text, noun) {   // "a purple yoga mat", "her mat is teal"
    const list = COLORS.concat(MORE_COLS), names = list.map(c => c[0]).join('|');
    let m = text.match(new RegExp('\\b(dark|deep|light|pale|bright)?\\s*(' + names + ')\\b(?:[\\s-]+(?!and\\b)\\w+){0,2}?[\\s-]+(?:' + noun + ')\\b', 'i')) || text.match(new RegExp('\\b(?:' + noun + ')s?\\b,?\\s+(?:(?:is|was|in|of)\\s+)?(?:an?\\s+)?(dark|deep|light|pale|bright)?\\s*(' + names + ')\\b', 'i'));
    if (!m) return null; const c = list.find(q => q[0] === m[2].toLowerCase()), sh = { dark: -14, deep: -10, light: 16, pale: 18, bright: 6 }[(m[1] || '').toLowerCase()] || 0; return 'hsl(' + c[1] + ',' + c[2] + '%,' + Math.max(10, Math.min(90, c[3] + sh)) + '%)';
  }
  const NOUNS = { yoga: 'mat|one', stretch: 'mat|one', pushup: 'mat|one', situp: 'mat|one', volleyball: 'volleyball|ball', soccer: 'ball|soccer ball', basketball: 'ball|basketball', tennis: 'ball', catch: 'ball|frisbee', bike: 'bike|cycle', treadmill: 'treadmill|elliptical', rower: 'rower|machine', bench: 'bench', bag: 'bag', kettle: 'kettlebells?', curls: 'dumb ?bells?|weights', squats: 'rack|plates|barbell' };
  function yogaPose(t) { return /downward|\bdog\b|child'?s pose|cat[- ]cow/i.test(t) ? 'squat' : /plank|cobra|savasana|corpse/i.test(t) ? 'lie' : /lotus|seated|cross[- ]legged|meditat/i.test(t) ? 'sit' : /tree pose|warrior|mountain pose|standing/i.test(t) ? 'stand' : null; }
  function detectActs(text, me) {   // me: the line is the player's own ("I ...")
    if (!text) return; const names = Object.keys(S.cast), sents = text.replace(/\s+/g, ' ').split(/(?<=[.!?\u2026])\s+(?=[A-Z"'\u201c])/).flatMap(q => ACTS.filter(a => a[1].test(q.toLowerCase())).length > 1 ? q.split(/\s*(?:;|,?\s\b(?:while|whereas|as|and|but)\b)\s+(?=(?:[A-Z]|you\b))|,\s+(?=[A-Z][\w'-]*\s+(?:is|\w+s|\w+ing)\b)/) : [q]), hit = {}; let last = [];
    const who = s => { const out = []; for (const n of names) { if (n === S.me) continue; const f = n.split(' ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), re = new RegExp('\\b' + f + '\\b(?!\\s+(?:watch|look|glanc|wav|cheer|stare|star))', 'g'); let m; if ((m = re.exec(s))) out.push({ n, i: m.index }); } const y = s.search(me ? /\bI\b/ : /\b[Yy]ou\b(?!r)/); if (y >= 0 && S.me) out.push({ n: S.me, i: y }); return out.sort((a, b) => a.i - b.i); };
    sents.forEach((s, k) => {
      let ps = who(s); const pron = /^["\u201c]?(?:She|He|They|Both|The (?:two|pair)|Together|Her|His|Their)\b/.test(s); if (pron) { const extra = last.filter(p => !ps.some(q => q.n === p)); ps = extra.map(n => ({ n, i: -1 })).concat(ps); }
      const plain = s.replace(/["\u201c][^"\u201d]*["\u201d]/g, ' ');   // what people say is not what they do
      const A = ACTS.find(a => a[1].test(plain.toLowerCase()));
      if (A && !NOT_NOW.test(plain) && !ENDED.test(plain)) {
        const at = plain.toLowerCase().search(A[1]); let who2;
        if (A[2] === 'game') who2 = ps; else { const before = ps.filter(p => p.i <= at); who2 = before.length ? [before[before.length - 1]] : ps.slice(0, 1); for (let i = before.length - 2; i >= 0; i--) { const a = before[i], b = before[i + 1]; if (a.i < 0 || /^[\w'-]*(?:\s[A-Z][\w'-]*)?(?:,|,? and|\s&|\s)*\s*$/.test(s.slice(a.i, b.i))) who2.unshift(a); else break; }
          for (const p of ps) if (p.i > at && /\b(?:while|and|beside|next to|with|as)\b/.test(s.slice(at, p.i)) && /\b(?:mat|one|same|too|join|bike|treadmill|beside|next to|with)\b/.test(s.slice(at))) who2.push(p); }
        who2.forEach(p => { const nx = who2.filter(q => q.i > p.i).map(q => q.i)[0], seg = who2.length > 1 && p.i >= 0 ? s.slice(p.i, nx || s.length) : s, N = NOUNS[A[0]]; let c = N && colourOf(seg, N); if (!c && N && who2.length === 1 && sents[k + 1] && /^(?:She|He|They|Her|His|Their|The)\b/.test(sents[k + 1])) c = colourOf(sents[k + 1], N); const old = S.act[p.n] || {};
          hit[p.n] = { k: A[0], c: c || (old.k === A[0] ? old.c : null), striped: /\bstriped\b/i.test(seg) || (old.k === A[0] && !!old.striped), pose: A[0] === 'yoga' ? yogaPose(seg) || yogaPose(s) : null }; });
      } else if (ENDED.test(plain)) for (const p of ps) { delete hit[p.n]; if ((S.act[p.n] || (S.map && S.map.purpose)) && (A || /\b(?:playing|game|court|mat|workout|set|machine|bike|treadmill|break|bench|bar|weights?|rack|exercis\w*)\b/i.test(plain))) { S.act[p.n] = { k: 'none' }; T.log('activity ended: ' + p.n); } }
      else if (/\b(?:exercis\w*|work(?:s|ing) out)\b/i.test(plain) && !NOT_NOW.test(plain)) for (const p of ps) if (!hit[p.n] && !S.act[p.n]) hit[p.n] = { k: ['treadmill', 'bench', 'bike', 'curls', 'squats', 'yoga'][hash(p.n) % 6], c: null };
      if (ps.length) last = ps.map(p => p.n);
    });
    for (const n in S.act) if (!me && !hit[n] && n !== S.me && S.pose[n] && S.pose[n].pose !== 'free' && S.act[n].k !== 'none') delete S.act[n];   // the story has them doing something else now
    for (const n in hit) { S.act[n] = hit[n]; T.log('activity ' + n + ': ' + hit[n].k + (hit[n].c ? ' ' + hit[n].c : '') + (hit[n].pose ? ' (' + hit[n].pose + ')' : '')); }
    if (S.map) S.map.actSig = '';
  }
  // --- who stands where: worked out again when the scene changes ---
  function bandS(n) { return S.cast[n] ? sOf(S.cast[n].band) : 1; }
  function propFor(m, act, n, near) {   // a free one of the right kind and size, else one is set up where they are
    const kind = ACT_KIND[act.k], s = bandS(n); if (!kind || kind === 'game') return null;
    const ok = (m.props || []).filter(p => p.k === kind && !p.user && p.s > s * 0.62 && p.s < s * 2.2).sort((a, b) => (a.ex ? 1 : 0) - (b.ex ? 1 : 0) || Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y));
    let p = ok[0]; if (p) { const e = m.extras.find(q => q.prop === p); if (e) e.off = true; } else { const at = spotFree(m, near.x, near.y, 1.4 * 40 * s, 0.6 * 40 * s, n); p = { k: kind, x: at.x, y: at.y, s, temp: true, flat: kind === 'mat', c: MAT_COLS[hash(n) % 8] }; m.temp.push(p); }
    p.user = n; if (p.c0 === undefined) p.c0 = p.c; if (act.c) p.c = act.c; p.striped = !!act.striped; return p;
  }
  function spotFree(m, x, y, w, h, n) {   // open ground for something this big, near here and off the others
    const ts = TSZ(m), W = m.w * ts, H = m.h * ts; let best = null, bs = 1e9; const cx = Math.max(w / 2 + ts, Math.min(W - w / 2 - ts, x)), cyy = Math.max(h + ts * 2, Math.min(H - ts, y));
    for (let r = 0; r < 7; r++) for (let i = 0; i < (r ? 8 : 1); i++) { const a = i * Math.PI / 4, px = Math.max(w / 2 + ts, Math.min(W - w / 2 - ts, cx + Math.cos(a) * r * w * 0.7)), py = Math.max(h + ts * 2, Math.min(H - ts, cyy + Math.sin(a) * r * h * 1.4)); let bad = r * 0.4;
      for (let j = 0; j <= 4; j++) for (let k = 0; k <= 4; k++) { const t = tileAtM(m, px + (j / 4 - 0.5) * w, py - (k / 4) * h); if (!t || TH[t].solid) bad += 3; } for (const q of (m.temp || []).concat((m.props || []).filter(p => p.k !== 'court' && p.k !== 'mirror'))) if (Math.abs(q.x - px) < (w + 44 * q.s) / 2 && Math.abs(q.y - py) < Math.max(h, 26 * q.s)) bad += 6; if (bad < bs) { bs = bad; best = { x: px, y: py }; } }
    return best || { x, y };
  }
  function posObj(n) { return n === S.me ? { get x() { return S.px; }, set x(v) { S.px = v; }, get y() { return S.py; }, set y(v) { S.py = v; } } : S.npcPos[n]; }
  function ensureActs(m) {
    if (!m || m.big || m.ship || m.city || m.id === '__vents' || !m.grid) return;
    const here = Object.keys(S.npcPos).filter(n => S.cast[n] && !S.dead[n]), sig = here.join() + '|' + JSON.stringify(S.act) + '|' + here.map(n => (S.pose[n] || {}).pose || '').join() + '|' + S.myBand; if (m.actSig === sig) return; m.actSig = sig;
    m.temp = []; m.stations = {}; m.extras = m.extras || []; m.games = (m.games || []).filter(q => !q.temp); for (const p of m.props || []) { p.user = null; if (p.c0 !== undefined) p.c = p.c0; p.striped = false; } for (const e of m.extras) e.off = false; for (const p of m.props || []) p.ex = m.extras.some(e => e.prop === p);
    const acts = {}; for (const n of here) if (S.act[n]) acts[n] = S.act[n]; if (S.me && S.act[S.me]) acts[S.me] = S.act[S.me];
    // with nothing else told, people in a place with a purpose use it
    for (const n of here) if (!acts[n] && !isMicro(S.cast[n].band) && ((S.pose[n] || { pose: 'free' }).pose === 'free')) { const k = { gym: ['treadmill', 'bike', 'bench', 'squats', 'curls', 'bag', 'yoga', 'rower'][hash(n) % 8], yoga: 'yoga', volleyball: 'volleyball', basketball: 'basketball', tennis: 'tennis', sports: 'soccer' }[m.purpose]; if (k) acts[n] = { k, auto: true }; }
    const teams = {}; for (const n in acts) { const a = acts[n]; if (ACT_KIND[a.k] === 'game') { (teams[a.k] = teams[a.k] || []).push(n); continue; } if (a.k === 'none') continue; const near = posObj(n) || { x: S.px, y: S.py }, p = propFor(m, a, n, near), sp = p || !m.purpose ? null : spotFree(m, near.x, near.y, 44 * bandS(n), 26 * bandS(n), n); m.stations[n] = { a, p, x: p ? p.x : (sp || near).x, y: p ? p.y : (sp || near).y, t0: hash(n) % 1000 / 100 }; }
    for (const k in teams) {
      const told = teams[k].filter(n => !acts[n].auto), T1 = told.length > 1 ? told : teams[k], s = Math.max(...T1.map(bandS)), W = m.w * TSZ(m); let gm = (m.games || []).find(q => q.kind === k && q.court.s > s * 0.4 && q.court.s < s * 2.2), court = gm && gm.court;
      if (!gm) { court = (m.props || []).find(p => p.k === 'court' && p.game === k && p.s > s * 0.4 && p.s < s * 2.2); if (!court) { const wide = k === 'soccer' ? 11 : 8, cs = Math.min(s, W * 0.8 / (wide * 40)), nr = posObj(T1[0]) || { x: S.px, y: S.py }, at = spotFree(m, nr.x, nr.y + 80 * cs, wide * 40 * cs, 160 * cs); court = { k: 'court', game: k, x: at.x, y: at.y - 80 * cs, s: cs, flat: true, temp: true, bare: k === 'catch' }; m.temp.push(court); } gm = { kind: k, court, temp: true, hue: hash(T1[0]) % 360 }; m.games.push(gm); }
      gm.named = T1; gm.c = T1.map(n => acts[n].c).find(Boolean) || null; gm.solo = !court.temp || T1.length < 2;
    }
    for (const q of m.games) { const nm = (q.named || []).filter(n => acts[n] && acts[n].k === q.kind); q.named = nm; const full = !q.court.temp && !S.crowdOff, want = Math.max(nm.length, nm.length >= 2 ? nm.length : full || nm.length === 1 ? (q.kind === 'soccer' ? 6 : 4) : 0); q.seats = [];
      for (let i = 0; i < want; i++) { const side = i % 2 ? 1 : -1, slot = Math.floor(i / 2), per = Math.ceil(want / 2), wide = q.kind === 'soccer' ? 4 : 2.3, hx = q.court.x + side * wide * 40 * q.court.s * (0.75 + 0.25 * (slot % 2)), hy = q.court.y + (per > 1 ? (slot / (per - 1) - 0.5) * 2.4 : 0.1) * 40 * q.court.s; q.seats.push({ n: nm[i] || null, side, hx, hy, x: hx, y: hy, tx: hx, ty: hy, hue: (q.hue + i * 77) % 360, ear: i % 4, s: nm[i] ? bandS(nm[i]) : q.court.s, hop: 0 }); if (nm[i]) { const o = posObj(nm[i]); if (o) { o.x = hx; o.y = hy; } } } q.ball = null; }
    for (const n of here) if (!busyIn(m, n) && S.act[n]) { const o = S.npcPos[n], u = 40 * bandS(n), on = (m.props || []).find(p => /^(mat|treadmill|bike|rower|benchpress|squatrack|pullbar|bag)$/.test(p.k) && Math.abs(p.x - o.x) < 0.7 * 40 * p.s && Math.abs(p.y - o.y) < 0.4 * 40 * p.s); if (on) o.y = Math.min((m.h - 2) * TSZ(m), on.y + 0.85 * u); }   // step off the machine
    for (const n of here) if (!busyIn(m, n)) for (const c of (m.props || []).concat(m.temp)) if (c.k === 'court' && m.games.some(q => q.court === c && q.seats.length)) { const o = S.npcPos[n], k = 40 * c.s; if (Math.abs(o.x - c.x) < 4.2 * k && Math.abs(o.y - c.y) < 2.2 * k) o.y = Math.min(m.h * TSZ(m) - 1.5 * TSZ(m), c.y + 2.6 * k); }   // off the court when not playing
    dressExtras(m);
    if (S.me && m.stations[S.me]) { S.px = m.stations[S.me].x; S.py = m.stations[S.me].y; }
  }
  // one moment of an exercise: pose, facing, frame, lift off the ground, and what is in their hands
  function actState(st, t) {
    const k = st.a.k, w = Math.sin(t * 2.6), up = (w + 1) / 2, f3 = Math.floor(t * 6) % 3;
    switch (k) {
      case 'treadmill': return { pose: 'walk', dir: 2, fr: f3, lift: 0.13 }; case 'bike': return { pose: 'sit', dir: 2, fr: 1, lift: 0.2, dx: -0.12 }; case 'rower': return { pose: 'sit', dir: 2, fr: 1, lift: 0.06, dx: -0.15 + 0.16 * Math.sin(t * 2.2) }; case 'bench': return { pose: 'lie', dir: 0, fr: 1, lift: 0.22, gear: ['bar', 0.5 + 0.28 * up] }; case 'squats': return { pose: w < -0.2 ? 'squat' : 'stand', dir: 0, fr: 1, lift: 0, gear: ['bar', w < -0.2 ? 0.58 : 0.8] };
      case 'curls': return { pose: 'stand', dir: 0, fr: 1, lift: 0, gear: ['bells', up] }; case 'kettle': return { pose: w < -0.1 ? 'squat' : 'stand', dir: 0, fr: 1, lift: 0, gear: ['kettle', up] }; case 'pullup': return { pose: 'stand', dir: 3, fr: 1, lift: 0.3 + 0.28 * up }; case 'pushup': return { pose: 'lie', dir: 0, fr: 1, lift: 0.09 * up }; case 'situp': return { pose: w > 0 ? 'sit' : 'lie', dir: 0, fr: 1, lift: 0 };
      case 'jacks': return { pose: 'walk', dir: 0, fr: Math.floor(t * 4) % 2 ? 0 : 2, lift: Math.abs(Math.sin(t * 6)) * 0.16 }; case 'bag': return { pose: 'walk', dir: 2, fr: Math.floor(t * 3) % 2 ? 0 : 1, lift: 0, dx: -0.42 + 0.06 * Math.sin(t * 9) }; case 'stretch': return { pose: ['stand', 'sit', 'squat'][Math.floor(t / 5) % 3], dir: 0, fr: 1, lift: 0 };
      case 'yoga': return { pose: st.a.pose || ['stand', 'squat', 'lie', 'sit'][Math.floor(t / 7) % 4], dir: 0, fr: 1, lift: 0.01 * Math.sin(t) };
    } return { pose: 'stand', dir: 0, fr: 1, lift: 0 };
  }
  function tickActs(m) {
    if (!m || !m.stations) return; const now = Date.now(), t = now / 1000;
    for (const n in m.stations) { const st = m.stations[n], me = n === S.me, p = me ? null : S.npcPos[n]; if (!me && !p) continue; const q = actState(st, t + st.t0), u = 40 * bandS(n), x = st.x + (q.dx || 0) * u, y = st.y; if (me) { S.px = x; S.py = y; } else { p.x = x; p.y = y; p.pose = q.pose; p.dir = q.dir; p.vx = p.vy = 0; } st.now = q; if (st.p) st.p.busy = true; }
    for (const p of m.props || []) p.busy = !!p.user || ((m.extras || []).some(e => e.prop === p && !e.off));
    for (const g of m.games || []) {
      if (g.seats.length < 2) continue; const u = 40 * g.court.s, high = { volleyball: 1.8, tennis: 0.9, basketball: 1.2, soccer: 0.12, catch: 1.1 }[g.kind] || 1, r0 = { volleyball: 0.85, tennis: 0.5, basketball: 0.7, soccer: 0.06, catch: 0.7 }[g.kind] || 0.6;
      if (!g.ball || now - g.ball.t0 > g.ball.dur) { const from = g.ball ? g.ball.to : g.seats[0], others = g.seats.filter(q => q !== from && (g.kind === 'catch' || g.seats.length < 3 || q.side !== from.side || Math.random() < 0.25)), to = others[Math.floor(Math.random() * others.length)] || g.seats.find(q => q !== from); if (now - (g.ball ? g.ball.t0 + g.ball.dur : now) > 4000) { from.x = from.hx; from.y = from.hy; }
        to.tx = to.hx + (Math.random() - 0.5) * 0.9 * u; to.ty = to.hy + (Math.random() - 0.5) * 0.7 * u; from.hop = now; g.ball = { from, to, x0: from.x, y0: from.y, t0: now, dur: g.kind === 'soccer' ? 1100 : 1150 + Math.random() * 350, high, r0 }; }
      const b = g.ball, k = Math.min(1, (now - b.t0) / b.dur);
      for (const q of g.seats) { const gx = q === b.to ? q.tx : q.hx, gy = q === b.to ? q.ty : q.hy, dx = gx - q.x, dy = gy - q.y, d = Math.hypot(dx, dy), v = Math.min(d, 0.045 * u * Math.min(3, S.frames || 1)); if (d > 0.02 * u) { q.x += dx / d * v; q.y += dy / d * v; q.run = true; } else q.run = false; if (q.n) { const o = posObj(q.n); if (o) { o.x = q.x; o.y = q.y; if (q.n !== S.me) { o.pose = q.run ? 'walk' : 'stand'; o.dir = q.side < 0 ? 2 : 1; o.vx = o.vy = 0; } } } }
      b.x = b.x0 + (b.to.tx - b.x0) * k; b.y = b.y0 + (b.to.ty - b.y0) * k; b.h = b.r0 + b.high * 4 * k * (1 - k);
    }
  }
  function seatOf(n) { const m = S.map; if (m && m.games) for (const g of m.games) for (const q of g.seats) if (q.n === n) return q; return null; }
  function busyIn(m, n) { return !!(m.stations[n] || m.games.some(q => q.seats.some(x => x.n === n))); }
  function busyActor(n) { const m = S.map; return !!(m && ((m.stations && m.stations[n]) || seatOf(n))); }
  function actLook(n) {   // how to draw someone who is doing something: pose, facing, frame, lift
    const m = S.map, st = m && m.stations && m.stations[n]; if (st && st.now) return st.now; const q = seatOf(n); if (!q) return null; const k = (Date.now() - q.hop) / 420; return { pose: q.run ? 'walk' : 'stand', dir: q.side < 0 ? 2 : 1, fr: q.run ? Math.floor(Date.now() / 130) % 3 : k < 1 ? 0 : 1, lift: k < 1 ? Math.sin(Math.PI * k) * 0.28 : 0 };
  }
  function stopMyAct() { if (S.me && S.act[S.me]) { delete S.act[S.me]; if (S.map) S.map.actSig = ''; setHint('You stop.'); } }
  function shown(P, z, p, W, H, w) { const q = P(p.x, p.y), k = 40 * p.s * z * (w || 2.4); return q[0] + k > 0 && q[0] - k < W && q[1] + k > 0 && q[1] - k < H * 1 + k; }
  function setHint(t) { if (S.hint) S.hint.textContent = t; }

  // ---------- the window: view buttons, map, interaction menu ----------
  function btn(text, onClick, on) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = text;
    b.style.cssText = 'font:12px sans-serif;padding:4px 9px;border-radius:5px;border:1px solid #666;cursor:pointer;' +
      (on ? 'background:#ffe680;color:#111;border-color:#ffe680;' : 'background:#2a2a2a;color:#eee;');
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); try { onClick(); } catch (x) { T.log('button: ' + x.message); } if (S.canvas) S.canvas.focus(); });
    return b;
  }
  function nearSign() {
    const m = S.map; if (!m || !m.signs || !m.fog || m.revealed) return null;
    const ts = TSZ(m), r = Math.max(reach(), ts * 1.6);
    return m.signs.find(q => Math.hypot((q.x + 0.5) * ts - S.px, (q.y + 1) * ts - S.py) <= r) || null;
  }
  function readSign() {
    const m = S.map; if (!m) return;
    m.revealed = true; S.revealed[m.id + '|' + m.floor] = true; S.menuSig = ''; drawMenu();
    setHint('The sign shows the whole of ' + m.name + (m.floors > 1 ? ', floor ' + m.floor : '') + '.');
  }
  function drawMenu() {
    if (!S.menu) return;
    const near = nearby(), al = S.atLink && S.atLink.label, pn = portalNear(), cn = cityNear(), cs = cn ? cn.id + ':' + cn.damage.toFixed(2) : '', vr = S.map && S.map.fog && !S.map.revealed ? visibleRect(S.map, S.px, S.py) : null, sig = JSON.stringify([al, pn && pn.id, portalsHere().length, cs, near.map(n => n.name), S.squat, S.events.length, S.events.join(' ').length, !!S.lineOut, S.map && S.map.id, S.map && S.map.floor, !!nearSign(), !!trunkNear(), (S.found[foundKey()] || []).length, vr && [vr.x0, vr.y0], S.map && S.map.revealed, lifeSig()]);
    if (sig === S.menuSig) return; S.menuSig = sig;
    S.menu.textContent = '';
    if (S.me && S.deaths[S.me]) { const d = document.createElement('div'); d.style.cssText = 'margin:3px 0;color:#ffb4b4;'; d.textContent = 'Shown as dead (' + deathWord(S.deaths[S.me]) + '). '; d.appendChild(btn('Still alive', () => { delete S.deaths[S.me]; S.menuSig = ''; drawMenu(); }, false)); S.menu.appendChild(d); }
    if (S.events.length) {
      const e = document.createElement('div'); e.style.cssText = 'opacity:.85;margin-bottom:4px;';
      e.textContent = S.events.length + ' map event' + (S.events.length > 1 ? 's' : '') + ' waiting for your next action (' + S.events.join(' ').length + ' of ' + NOTE_MAX + ' characters). ';
      e.appendChild(btn('Clear', clearNotes, false)); S.menu.appendChild(e);
    }
    if (S.lineOut && S.lastLine) {   // sent, but no turn came of it yet
      const e = document.createElement('div'); e.style.cssText = 'opacity:.85;margin-bottom:4px;'; e.textContent = 'Message not going through? ';
      e.appendChild(btn('Put it back without map notes', () => { const t = S.lastLine; clearNotes(); fill(t); }, false)); S.menu.appendChild(e);
    }
    const sign = nearSign();
    const rift = portalNear();
    if (rift) {
      const row = document.createElement('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:3px 0;';
      const n = document.createElement('b'); n.style.cssText = 'margin-right:4px;color:' + (/device|vendor/.test(rift.kind) ? '#ff9a8f' : '#ff8fd6') + ';'; n.textContent = (rift.kind === 'return' ? 'The rift back:' : /device|vendor/.test(rift.kind) ? 'Kyrennei rift:' : 'Rift to the Micro Source World:'); row.appendChild(n);
      for (const a of portalActions(rift)) row.appendChild(btn(a[0], () => usePortal(rift, a[1], a[2]), false));
      S.menu.appendChild(row);
    }
    if (hasRiftDevice() && !portalsHere().some(p => p.kind !== 'return')) { const d = document.createElement('div'); d.style.cssText = 'margin:3px 0;'; d.appendChild(btn('Open a rift (Kyrennei device)', openDeviceRift, false)); S.menu.appendChild(d); }
    const city = cityNear();
    if (city) {
      const row = document.createElement('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:3px 0;';
      const n = document.createElement('b'); n.style.cssText = 'margin-right:4px;color:#f2d98a;'; n.textContent = city.name + ' (' + city.pop.toLocaleString() + ' ' + city.band + ', ' + Math.round(city.damage * 100) + '% ruined):'; row.appendChild(n);
      for (const a of cityActions(city)) row.appendChild(btn(a[0], () => doCityAction(city, a[0], a[1], a[2]), false));
      S.menu.appendChild(row);
    }
    lifeMenu(S.menu);
    { const l = localNear(); if (l) { const row = document.createElement('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:3px 0;'; const n = document.createElement('b'); n.style.cssText = 'margin-right:4px;color:#b9f0c4;'; n.textContent = localShort(l.p) + ' (' + l.p.band + '):'; row.appendChild(n); for (const a of localActions(l)) row.appendChild(btn(a[0], () => doLocal(l, a[1]), false)); S.menu.appendChild(row); } }
    if (S.atLink) { const d = document.createElement('div'); d.style.cssText = 'margin-bottom:4px;'; d.appendChild(btn('Go: ' + S.atLink.label + ' (X)', useLink, true)); S.menu.appendChild(d); }
    if (sign) { const d = document.createElement('div'); d.style.cssText = 'margin-bottom:4px;'; d.appendChild(btn('Read the map sign (R)', readSign, false)); S.menu.appendChild(d); }
    if (trunkNear()) { const d = document.createElement('div'); d.style.cssText = 'margin-bottom:4px;'; d.appendChild(btn('Climb this hair (R)', climbHair, false)); S.menu.appendChild(d); }
    if (S.map && S.map.big && (S.found[foundKey()] || []).length) { const L = S.found[foundKey()], sel = document.createElement('select'); sel.style.cssText = 'font:12px sans-serif;padding:3px 4px;border-radius:5px;border:1px solid #666;background:#2a2a2a;color:#eee;max-width:240px;margin-bottom:4px;';
      [{ name: 'Go to a place you found...' }].concat(L).forEach((o, i) => { const e = document.createElement('option'); e.value = String(i - 1); e.textContent = o.name; sel.appendChild(e); }); sel.addEventListener('change', () => { const o = L[+sel.value]; if (o) goLandmark(o); if (S.canvas) S.canvas.focus(); }); sel.addEventListener('keydown', e => e.stopPropagation()); S.menu.appendChild(sel); }
    if (S.map && S.map.links.length) {
      const m = S.map, ts = TSZ(m), fog = m.fog && !m.revealed, vis = fog ? visibleRect(m, S.px, S.py) : null;
      const inView = l => !fog || !vis || (l.x + l.w > vis.x0 && l.x < vis.x0 + vis.w && l.y + l.h > vis.y0 && l.y < vis.y0 + vis.h);
      const outs = m.links.filter(l => l.x >= 0 && (l.kind !== 'vent' || smallEnough(S.myBand)) && inView(l)).map(l => l.label);
      const d = document.createElement('div'); d.style.cssText = 'opacity:.75;margin-bottom:3px;';
      d.textContent = 'Ways out (stand on one, press X): ' + Array.from(new Set(outs)).slice(0, 8).join(', ') + (smallEnough(S.myBand) && !m.host ? '. Dark grates are vents.' : '.');
      if (outs.length) S.menu.appendChild(d);
    }
    const ride = S.cur && parseBody(S.cur.area);
    if (ride && S.cast[ride.host]) {
      const row = document.createElement('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:3px 0;';
      const n = document.createElement('b'); n.style.marginRight = '4px'; n.textContent = ride.host + ' (' + ride.region + '):'; row.appendChild(n);
      for (const a of rideActions(ride.host, ride.region)) row.appendChild(btn(a[0], () => doRide(ride.host, ride.region, a[0], a[1]), false));
      const ways = document.createElement('div'); ways.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:3px 0;';
      const wn = document.createElement('b'); wn.style.marginRight = '4px'; wn.textContent = 'From here:'; ways.appendChild(wn); const had = {};
      for (const l of S.map.links) { const to = l.kind === 'body' && parseBody(l.to.area); if (!to || had[to.region]) continue; had[to.region] = true; ways.appendChild(btn((BODY[to.region].inside ? 'Into ' : 'Go to ') + to.region, () => goPart(l), false)); }
      if (ride.region !== 'body' && !BODY[ride.region].inside && regionOpen(ride.host, 'body')) ways.appendChild(btn('Whole body (picture)', () => goPart({ to: { area: bodyId(ride.host, 'body'), floor: 1 }, label: 'To the whole body', kind: 'body' }), false));
      if (ways.childNodes.length > 1) S.menu.appendChild(ways);
      row.appendChild(btn('Get off', () => takeLink({ to: { area: '__return', floor: 1 }, kind: 'bodyout' }), false));
      S.menu.appendChild(row);
    }
    if (!near.length) { if (ride) return; const d = document.createElement('div'); d.style.opacity = '.7'; d.textContent = 'No one within a step.'; S.menu.appendChild(d); return; }
    for (const t of near) {
      const row = document.createElement('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:3px 0;';
      const n = document.createElement('b'); n.textContent = t.name + ' (' + S.cast[t.name].band + ', ' + ratioText(1 / t.ratio) + ')' + (S.squat === t.name ? ' - crouching over' : '') + ':';
      n.style.marginRight = '4px'; row.appendChild(n);
      for (const a of actionsFor(t)) row.appendChild(btn(a[0], () => doAction(t, a[0], a[1], a[2]), false));
      S.menu.appendChild(row);
    }
  }

  function onKeyUp(e) { const k = (e.key || '').toLowerCase(); if (S.keys[k]) { S.keys[k] = false; e.stopPropagation(); } }
  async function fill(text) {
    if (S.dev) { if (text) setHint('Test mode, not typed: "' + text + '"'); return; }
    try { const ok = await T.fillAction(text); setHint(ok === false ? 'The action box is closed right now.' : 'In the action box: "' + text + '". Send it when you are ready.'); }
    catch (e) { T.log('fillAction: ' + e.message); }
  }

  // ---------- the player's line: map events ride along ----------
  function withEvents(text) {   // your words first, then as many notes as fit; undefined when nothing changes
    const mine = stripNotes(text); if (S.lineOut) S.events = S.sentNotes.filter(e => S.events.indexOf(e) < 0).concat(S.events);   // the last message never became a turn: its notes still count
    let room = Math.min(NOTE_MAX, LINE_MAX - mine.length - 1); const keep = [], add = (tag, at) => { const q = tag && shortNote(tag, room); if (!q) return; keep.push([at, q]); room -= q.length + 1; };
    if (!S.muted) add(combatTag(), 1e6);
    const order = S.events.map((e, i) => [e, i]).reverse(), here = order.findIndex(q => /^\[Map: I am /.test(q[0])); if (here > 0) order.unshift(order.splice(here, 1)[0]);   // where you are, then the newest
    for (const [e, i] of order) add(e, i);
    const n = keep.filter(q => q[0] < 1e6).length; if (n < S.events.length) T.log('line: ' + (S.events.length - n) + ' map note(s) left out, no room');
    S.sentNotes = S.events; S.events = []; S.muted = false; S.lineOut = true; S.lastLine = mine; S.menuSig = ''; drawMenu();
    const out = [mine].concat(keep.sort((a, b) => a[0] - b[0]).map(q => q[1])).filter(Boolean).join(' ');
    return out && out !== text ? out : undefined;
  }

  // ---------- files ----------
  async function loadFiles() {
    try { const t = await T.files.read('sprites.json'); if (t) S.sprites = JSON.parse(t) || {}; } catch (e) { T.log('sprites.json: ' + e.message); }
    try { const t = await T.files.read('map5.json'); if (t) S.saved = JSON.parse(t); } catch (e) { T.log('map.json: ' + e.message); }
    try { const t = await T.files.read('cities.json'); if (t) S.cities = JSON.parse(t) || {}; } catch (e) { T.log('cities.json: ' + e.message); }
    try { const t = await T.files.read('boats.json'); if (t) { const o = JSON.parse(t) || {}; S.knownBoats = o.known || []; S.sunk = o.sunk || []; S.aboard = o.aboard || null; S.shipReturn = o.ret || null; } } catch (e) { T.log('boats.json: ' + e.message); }
    try { const t = await T.files.read('locals.json'); if (t) { const o = JSON.parse(t) || {}; S.met = o.met || {}; S.gone = o.gone || {}; S.pending = o.pending || []; S.guest = o.guest || {}; } } catch (e) { T.log('locals.json: ' + e.message); }
    try { const t = await T.files.read('acts.json'); if (t) S.act = JSON.parse(t) || {}; } catch (e) { T.log('acts.json: ' + e.message); }
    try { const t = await T.files.read('phone.json'); if (t) { const o = JSON.parse(t) || {}; S.phoneLog = o.log || {}; S.phoneBands = o.bands || {}; } } catch (e) { T.log('phone.json: ' + e.message); }
    try { const t = await T.files.read('deaths.json'); if (t) { const o = JSON.parse(t) || {}; for (const n in o) if (o[n] && o[n].cast && o[n].how) { if (o[n].how === 'stream') o[n].how = 'smear'; S.deaths[n] = o[n]; }; } } catch (e) { T.log('deaths.json: ' + e.message); }
    try { const t = await T.files.read('pictures.json'); if (t) { const o = JSON.parse(t) || {}; for (const n in o) if (o[n] && typeof o[n].data === 'string') S.pics[n] = o[n]; } } catch (e) { T.log('pictures.json: ' + e.message); }
    try { const t = await T.files.read('figures.json'); if (t) { const o = JSON.parse(t) || {}; for (const n in o) if (o[n] && typeof o[n] === 'object') S.figs[n] = o[n]; } } catch (e) { T.log('figures.json: ' + e.message); }
    try { const t = await T.files.read('combat_log.json'); if (t) S.combatLog = JSON.parse(t) || []; } catch (e) { T.log('combat_log.json: ' + e.message); }
    try { const t = await T.files.read('found.json'); if (t) S.found = JSON.parse(t) || {}; if (!S.found.v38) for (const k in S.found) if (parseBody(k)) delete S.found[k]; delete S.found.v38; } catch (e) { T.log('found.json: ' + e.message); }
    try { const t = await T.files.read('portals.json'); if (t) { const o = JSON.parse(t) || {}; S.portals = o.portals || []; S.riftFrom = o.from || null; } } catch (e) { T.log('portals.json: ' + e.message); }
  }
  async function saveFiles() {
    if (S.dev) return;   // test mode never reaches the files
    try { await T.files.write('sprites.json', JSON.stringify(S.sprites)); } catch (e) { T.log('save sprites: ' + e.message); }
    try { const keep = {}; for (const k in S.cities) { const c = S.cities[k]; if (!c.wild || c.known || c.damage > 0) keep[k] = c; } await T.files.write('cities.json', JSON.stringify(keep)); } catch (e) { T.log('save cities: ' + e.message); }
    try { await T.files.write('boats.json', JSON.stringify({ sunk: S.sunk, known: S.knownBoats, aboard: S.map && S.map.ship ? S.aboard : null, ret: S.map && S.map.ship ? S.shipReturn : null })); } catch (e) { T.log('save boats: ' + e.message); }
    try { await T.files.write('locals.json', JSON.stringify({ met: S.met, gone: S.gone, pending: S.pending, guest: S.guest })); } catch (e) { T.log('save locals: ' + e.message); }
    try { await T.files.write('acts.json', JSON.stringify(S.act)); } catch (e) { T.log('save acts: ' + e.message); }
    try { await T.files.write('phone.json', JSON.stringify({ log: S.phoneLog, bands: S.phoneBands })); } catch (e) { T.log('save phone: ' + e.message); }
    try { await T.files.write('deaths.json', JSON.stringify(S.deaths)); } catch (e) { T.log('save deaths: ' + e.message); }
    try { await T.files.write('combat_log.json', JSON.stringify(S.combatLog)); } catch (e) { T.log('save combat log: ' + e.message); }
    try { await T.files.write('found.json', JSON.stringify(Object.assign({}, S.found, { v38: [] }))); } catch (e) { T.log('save found: ' + e.message); }
    try { await T.files.write('portals.json', JSON.stringify({ portals: S.portals, from: S.riftFrom })); } catch (e) { T.log('save portals: ' + e.message); }
    if (S.map) try {
      const pos = {}; for (const n in S.npcPos) { const p = S.npcPos[n]; pos[n] = Object.assign({}, p, { t: 0, vx: 0, vy: 0, moved: false }); }
      await T.files.write('map5.json', JSON.stringify({ loc: S.mapLoc, area: S.cur && S.cur.area, floor: S.cur && S.cur.floor, px: S.px, py: S.py, saveArea: S.saveArea, plan: S.map.plan ? 1 : 0, v: 38, tile: TSZ(S.map), pose: S.pose, myPose: S.myPose, npcPos: pos, bodyReturn: S.bodyReturn, revealed: Object.keys(S.maps).filter(k => S.maps[k].revealed) }));
    } catch (e) { T.log('save map: ' + e.message); }
  }

  // ---------- card ----------
  function card() {
    const L = DATA.locations[S.loc]; const A = DATA.areas[S.area];
    const rows = [
      { label: 'Place', value: L ? L.name : (S.loaded ? String(S.loc || 'not matched yet') : 'open the view to load it') },
      { label: 'Area', value: (A ? A.name.replace(/_/g, ' ') : '-') + (S.map && (S.map.id !== S.area || S.map.floor > 1) ? ' (map: ' + S.map.name + (S.map.floors > 1 ? ', floor ' + S.map.floor : '') + ')' : '') },
      { label: 'Your size', value: S.myBand + ' (' + LAYERS[nativeLayer()].label + ' group)' },
      { label: 'Your Combat State', value: S.me ? combatHere() ? combatOf(S.me) : 'none in the Micro Source World' : '-' },
      { label: 'Story read from', value: String(S.storyFrom || 'nothing yet').slice(0, 190) },
      { label: 'Map events waiting', value: S.events.length },
      { label: 'Micro cities here', value: Object.values(S.cities).filter(c => c.loc === S.loc && (!c.wild || c.known)).map(c => c.name + ' ' + Math.round(c.damage * 100) + '%').join(', ').slice(0, 200) || 'none' },
    ];
    for (const n of Object.keys(S.cast).slice(0, 10)) { const c = S.cast[n]; rows.push({ label: n.slice(0, 60), value: c.species + ', ' + c.band + (c.isMe ? ' (you)' : '') + (S.bed[n] ? ', in bed' : S.pose[n] && /^(lie|sit)$/.test(S.pose[n].pose) ? ', ' + S.pose[n].pose.replace('lie', 'ly').replace('sit', 'sitt') + 'ing' : '') }); }
    return { title: 'RPG 3D', rows, buttons: [{ id: 'open', text: 'Open 3D view' }, { id: 'scene', text: 'Go to scene' }] };
  }
  const draw = () => T.show(card()).catch(e => T.log('card: ' + e.message));

  function readConfig(ctx) {
    const c = (ctx && ctx.config) || {};
    if (c.mode === undefined) S.mode = 'auto';
    else if (c.mode === 'auto' || c.mode === 'trigger') S.mode = c.mode;
    else { S.mode = 'auto'; T.log('world setting "mode" should be "auto" or "trigger"; using "auto"'); }
    S.crowdOff = c.backgroundPeople === false; S.lifeOff = c.hiddenLife === false;
    if (c.hiddenLife !== undefined && typeof c.hiddenLife !== 'boolean') T.log('world setting "hiddenLife" should be true or false; using true');
    S.climbRatio = typeof c.climbRatio === 'number' && c.climbRatio >= 20 ? c.climbRatio : 50000;
    if (c.stepRatio === undefined) S.stepRatio = 20;
    else if (typeof c.stepRatio === 'number' && c.stepRatio >= 1) S.stepRatio = c.stepRatio;
    else { S.stepRatio = 20; T.log('world setting "stepRatio" should be a number of 1 or more; using 20'); }
  }

  function resetGame() {
    S.dev = null; S.told = S.toldTurn = S.newProse = null; S.typed = ''; S.storyFrom = ''; S.fit = {}; S.bed = {}; S.filesRead = false; S.loading = null;
    Object.assign(S, { loaded: false, probed: false, castLog: {}, saveArea: null, loc: null, area: null, me: null, myBand: 'Medium', cast: {}, sprites: {},
      flagPath: null, map: null, maps: {}, mapLoc: null, cur: null, onLink: false, atLink: null, px: 0, py: 0, npcPos: {}, events: [], stepCool: {}, squat: null,
      saved: null, outer: null, bodyReturn: null, cityReturn: null, cities: {}, mark: null, found: {}, combat: {}, combatPend: {}, combatNotes: {}, combatLog: [], bases: {}, bigMul: 1, tz: 0, turnNo: 0, portals: [], riftFrom: null, myItems: [], revealed: {}, pose: {}, myPose: 'stand', fx: [], cam: null, phoneLog: {}, phoneBands: {}, photos: [], phoneTo: null, phoneNew: 0, clips: [], clipNew: 0, replay: null, pics: {}, figs: {}, figTry: {}, figBusy: null, figEdit: null, picWho: '', picView: null, deaths: {}, deadNow: {}, meDead: false, zoomOut: false, fromText: false, lp: null, credits: null, status: null, probedPhone: false, bridgeUntil: 0, dead: {}, probedStory: false, focus: null, aboard: null, shipReturn: null, riding: null, knownBoats: [], searched: false, sunk: [], bumpAt: 0, act: {}, met: {}, gone: {}, pending: [], guest: {}, humanWorld: false, muted: false, sentNotes: [], lineOut: false, lastLine: '' });
    for (const k in spriteCache) delete spriteCache[k];
    S.menuSig = ''; if (S.canvas) { drawBar(); drawMenu(); }
  }
  function drawBar() {
    if (!S.bar) return; S.bar.textContent = ''; const add = (t, f, on) => S.bar.appendChild(btn(t, f, on));
    if (V3.on) V3.bar(add); add('Go to scene (G)', goToScene, false); if (S.map && !S.map.host && S.me) add('Lie down (L)', () => setLie(S.me, S.myPose !== 'lie'), S.myPose === 'lie'); if (S.loaded) S.bar.appendChild(travelSelect());
    add(S.phoneOpen ? 'Phone: open (P)' : 'Phone (P)' + (S.phoneNew ? ' \u2022 ' + S.phoneNew : ''), togglePhone, !!S.phoneOpen);
    if (S.me && combatHere()) add('Combat State: ' + combatOf(S.me), toggleCombat, combatOf(S.me) === 'On');
    add('Stomping: ' + (stompOn() ? 'on' : 'off'), () => { S.stompOff = !S.stompOff; S.menuSig = ''; drawBar(); drawMenu(); saveSettings(); setHint(stompOn() ? 'Big feet count: walking onto someone tiny is a step on them.' : 'Nobody gets stepped on or sat on by walking or from the menu.'); }, stompOn());
    add(S.dev ? 'Test mode: ' + S.myBand : 'Test', () => { S.devOpen = !S.devOpen; drawDev(); drawBar(); }, !!S.dev || S.devOpen);
    if (WARP[S.myBand] || bigWarp() > 1) { const t = document.createElement('span'); t.style.cssText = 'opacity:.8;margin-left:10px;'; t.textContent = 'Shift time: x' + warpSetting().toLocaleString(); S.bar.appendChild(t); add('-', () => changeWarp(-1), false); add('+', () => changeWarp(1), false); }
  }
  async function openWindow() {
    V3.close();
    try {
      // after the player closed it, Voyage+ may still count it as open: close it ourselves, then open afresh
      if (S.winOpened) { try { await T.slots.close('window'); } catch (e) {} } const title = 'RPG 3D';
      let at = await T.slots.open('window', { title }), root = document.querySelector(at.selector);
      if (!root || !root.isConnected) { try { await T.slots.close('window'); } catch (e) {} at = await T.slots.open('window', { title }); root = document.querySelector(at.selector); }
      if (!root) { T.log('window: no element'); return; } S.winOpened = true; root.textContent = '';
      const wrap = el('div', 'display:flex;flex-direction:column;gap:6px;font:12px sans-serif;color:inherit;'), bar = el('div', 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;'), stage = el('div', 'position:relative;'), menu = el('div', 'min-height:28px;'), hint = el('div', 'opacity:0.85;', HINT3);
      const ph = el('div', 'position:absolute;top:8px;right:10px;width:236px;height:calc(100% - 16px);max-height:470px;min-height:300px;display:none;flex-direction:column;background:#0d0d12;border:3px solid #2b2b33;border-radius:26px;box-shadow:0 6px 24px rgba(0,0,0,0.6);overflow:hidden;');
      ph.addEventListener('keydown', e => e.stopPropagation()); ph.addEventListener('click', e => e.stopPropagation()); stage.appendChild(ph); S.phoneEl = ph;
      const dv = S.devEl = el('div', 'display:none;border:1px solid #2f7a4a;border-radius:6px;padding:5px 7px;background:rgba(20,50,30,0.5);'); for (const e of [bar, dv, stage, menu, hint]) wrap.appendChild(e); root.appendChild(wrap);
      try { V3.open(stage); } catch (e) { T.log('3D: ' + e.message); stage.textContent = ''; stage.appendChild(el('div', 'padding:20px;', '3D is not available here (' + e.message.slice(0, 160) + '). Check that graphics acceleration is on in the browser settings.')); S.canvas = null; return; }
      S.win = root; S.canvas = V3.canvas; S.hint = hint; S.bar = bar; S.menu = menu; S.menuSig = ''; S.keys = {};
      if (S.loaded) { ensureMap(); putToBed(false); } drawBar(); drawMenu(); drawPhone(); drawDev();
      if (S.raf) cancelAnimationFrame(S.raf); S.raf = requestAnimationFrame(frameLoop); V3.focus();
    } catch (e) { T.log('window: ' + e.message); }
  }
  function onKey(e) {
    const k = (e.key || '').toLowerCase(), own = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'shift') { S.keys.shift = true; return; }
    if (/^(?:[wasd]|arrow(?:up|down|left|right))$/.test(k)) { S.keys[k] = true; own(); return; }
    if (k === 'l') setLie(S.me, S.myPose !== 'lie'); else if (k === 'p') togglePhone(); else if (k === 'g') goToScene(); else if (k === 'x') useLink(); else if (k === '[' || k === ']') changeWarp(k === ']' ? 1 : -1); else if (k === 'enter') { if (S.map && S.map.id !== '__vents') fill('I head to ' + theName(S.map.name) + '.'); } else return; own();
  }
  const HINT3 = 'Click the view. WASD or arrows: walk. Drag or Q and E: turn. Wheel: zoom. Click a person, or T: what you can do with them. X: take the exit you stand on. Shift (micro and small): speed up time, [ and ]: how much. F: change camera. Tab: look at the next person. R: read a sign or climb a hair. G: back to the scene. L: lie down or get up.';
  function frameLoop() {
    S.raf = 0; if (!S.canvas || !S.canvas.isConnected) { V3.close(); return; }
    try { tick(); V3.frame(performance.now()); drawPicView(); } catch (e) { T.log('draw: ' + e.message + ' ' + String(e.stack || '').split('\n')[1]); setHint('The view stopped: ' + e.message); return; }
    S.raf = requestAnimationFrame(frameLoop);
  }

  // The window can open before any turn was played: read the save right then.
  async function firstLoad(ctx) {
    if (S.loaded) return true; if (S.loading) return S.loading;
    return S.loading = (async () => {
      for (let i = 0; i < 6; i++) { try { if (ctx) readConfig(ctx); await T.save.read(['parties']); if (!S.filesRead) { await loadFiles(); S.filesRead = true; } await readGame(true); S.loaded = true; break; } catch (e) { T.log('first load: ' + e.message); await new Promise(r => setTimeout(r, 700)); } }
      S.loading = null; if (!S.loaded) return false; try { ensureMap(); putToBed(false); } catch (e) { T.log('map: ' + e.message); } draw(); return true;
    })();
  }
  async function openView(ctx) { await openWindow(); if (!S.loaded) { setHint('Reading your game...'); const ok = await firstLoad(ctx); if (!S.canvas) return; setHint(ok ? HINT3 : 'The game is not ready yet. Close this window and open it again in a moment.'); S.menuSig = ''; drawBar(); drawMenu(); drawPhone(); drawDev(); } }

  // ---------- moments ----------
  VP.define({
    async gameStart(ctx) {
      resetGame();
      try { readConfig(ctx); await T.line.hold(true); } catch (e) { T.log('gameStart: ' + e.message); }
      try { const st = await T.settings.load(); if (st && st.warp && typeof st.warp === 'object') S.warpSet = st.warp; if (st && st.devSet && typeof st.devSet === 'object') S.devSet = st.devSet; if (st) { S.stompOff = !!st.stompOff; V3.load(st.cam3); } } catch (e) { T.log('settings: ' + e.message); }
      draw();
    },

    async line(ctx, h) {
      let out; try { devOff(); } catch (e) { T.log('test mode: ' + e.message); }   // a real line: be yourself again first
      try { if (h && h.typed !== false) { const typed = stripNotes(h.text); S.typed = String(typed || '').replace(/\[[^\]]*\]/g, ''); playerPoseFrom(typed); try { detectActs(String(typed || '').replace(/\[[^\]]*\]/g, ''), true); } catch (e) { T.log('activity: ' + e.message); } try { combatFromLine(typed); } catch (e) { T.log('combat: ' + e.message); } try { portalsFromLine(typed); } catch (e) { T.log('portal: ' + e.message); } try { localFromLine(typed); } catch (e) { T.log('locals: ' + e.message); } try { searchFromLine(typed); } catch (e) { T.log('search: ' + e.message); } out = withEvents(h.text); } } catch (e) { T.log('line: ' + e.message); }
      finally { await T.line.release(h.id, out).catch(() => {}); }
    },
    lineGone(ctx, h) { T.log('a line went out before the map could add to it: ' + (h && h.why)); },

    async turnEnd(ctx, body) {
      try {
        devOff(); S.lineOut = false; S.sentNotes = [];
        if (S.loading) await S.loading; if (!S.loaded && !S.filesRead) { readConfig(ctx); await loadFiles(); S.filesRead = true; }
        await readGame();
        let story = await storyNow(body, false); const typed = S.typed || ''; S.typed = '';
        posesFromChange(); readPoses(story || typed);
        try { detectActs(story, false); } catch (e) { T.log('activity: ' + e.message); }
        try { settleLocals(); } catch (e) { T.log('locals: ' + e.message); }
        if (!S.map) { try { ensureMap(); } catch (e) { T.log('map: ' + e.message); } }
        try { combatFromStory(story); await saveCombat(); } catch (e) { T.log('combat: ' + e.message); }
        detectCities(story);
        detectPortals(story);
        phoneFromStory(story);
        S.portals = S.portals.filter(p => !p.until || S.turnNo <= p.until);
        try { updateDeaths(story); } catch (e) { T.log('deaths: ' + e.message); }
        for (const n in S.npcPos) S.npcPos[n].gone = false;
        S.loaded = true;
        ensureMap(); putToBed(!!story); if (S.canvas) { drawBar(); S.menuSig = ''; drawMenu(); drawPhone(); }
        await saveFiles();
      } catch (e) { T.log('turnEnd: ' + e.message); }
      draw();
    },

    async panel(ctx, msg) {
      try {
        if (msg && msg.button === 'open') await openView(ctx);
        if (msg && msg.button === 'scene') { await firstLoad(ctx); goToScene(); putToBed(false); try { await saveFiles(); } catch (e) {} }
      } catch (e) { T.log('panel: ' + e.message); }
      return card();
    },

    onEvent(ev) { if (ev && ev.slot === 'window' && ev.closed) { V3.close(); S.canvas = null; S.win = null; S.menu = null; S.bar = null; S.keys = {}; } },

    stop() { V3.close(); if (S.raf) cancelAnimationFrame(S.raf); S.raf = 0; S.canvas = null; S.strip = null; S.win = null; S.menu = null; S.bar = null; S.keys = {}; resetGame(); },
  });
})();

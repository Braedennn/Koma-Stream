// Watch page: wires the custom player to the local streaming servers.
// Episode and audio changes swap the stream in place — the player element is
// never torn down between episodes, so fullscreen and playback carry over.
import { api, airingSchedule, episodeFlags, seasonChain, sourceEpisodes } from '../api.js';
import { nextPlayable, sleepStops, upNext } from '../autoplay.js';
import { addToList, readProgress, setWatched, watchedSet, writeProgress, journalEpisode, showInContinue } from '../store.js';
import { $, $$, big, card, episodeIndex, episodeTag, esc, icon, img, initRails, listBtn, name, plain, row, setTitle, toast, when, ytId } from '../ui.js';
import { Player, ccLangPref, ensureHls, getPref, setPref } from '../player.js';
import { streamWatch, getAudioPref, getDubLanguage, setAudioPref, setDubLanguage, initAudioBadges, audioCounts, dubLanguageName, normalizeDubLang } from '../streaming.js';
import { canCast, castFrom, openCast } from '../cast.js';
import { openDownloads, paintDownload } from '../download.js';
import { openReport, sendReport } from '../report.js';
import { openSubtitleSearch } from '../subtitles.js';
import { nextPart } from '../franchise.js';
import { clearEpisodeContext, setEpisodeContext, stopPreviews } from '../preview.js';
import { initRoom, openRoomDialog, publish, room, roomUrl, subscribe } from '../room.js';
import { presencePaused, presenceProgress, presenceResumed, presenceSeek, presenceStopped, presenceWatching } from '../presence.js';

export async function watch(root, { params: [id], query, alive }) {
  // Opening the show again is a decision to watch it, so it belongs in
  // Continue watching again — even if it was taken out of the rail before.
  showInContinue(Number(id));
  root.innerHTML = `<div class="watch"><div class="watch-grid">
    <div class="sk player-shell" style="border:0"></div>
    <div class="sk player-bar" style="height:38px;margin:0"></div>
    <div class="sk ep-panel" style="border:0"></div></div></div>`;

  // Start the slow parts now, while the title and episode list load: the
  // player library, and the stream for the episode we'll most likely open.
  ensureHls();
  const wantType = query.get('type') === 'dub' || query.get('type') === 'sub' ? query.get('type') : getAudioPref();
  const wantDubLang = query.get('type') === 'dub' ? normalizeDubLang(query.get('dubLang')) : getDubLanguage();
  const asked = Number(query.get('ep'));
  // Only the explicit Continue link supplies a position. Start its
  // lookup here so the player shares it while the episode list loads.
  let askedAt = Math.max(0, Number(query.get('t')) || 0);
  if (asked) streamWatch({
    anilistId: Number(id), ep: asked, type: wantType, dubLang: wantDubLang, source: 'anikoto',
    ms: askedAt > 20 ? 30000 : undefined,
  }).catch(() => {});

  // Leaving the page stops the player and drops any stream still resolving.
  let loadSeq = 0;
  let player = null;
  let stopRoom = null;
  addEventListener('koma:route', () => { loadSeq++; dropPlayer(); stopRoom?.(); stopRoom = null; presenceStopped(); clearEpisodeContext(); }, { once: true });

  const schedP = airingSchedule(Number(id)).catch(() => []); // doesn't need the title first
  let a = await api(`/anime/${id}`);
  const srcP = sourceEpisodes(a);
  let schedule = [];
  // Start playback from the catalogue's own episode list immediately. The
  // streaming server's episode names and thumbnails arrive in parallel and
  // are merged into the list afterwards, so naming a long show never delays
  // the first frame.
  let src = null;
  const provisional = episodeIndex(a, schedule);
  const list = provisional.length ? provisional
    : [{ n: asked > 0 ? asked : 1, title: '', thumb: '', later: false }];
  let aired = list.filter(e => !e.later);
  let yt = ytId(a);
  // Where an arrival starts: the episode asked for, the next one you have not
  // watched, and then the first one. A series you have been through starts
  // again from its beginning, not from its end.
  const slotEp = readProgress()[a.id]?.ep; // the one you are in, or the one waiting after skipped filler
  let ep = list.find(e => e.n === asked) || aired.find(e => e.n === slotEp && !watchedSet(a.id).has(e.n)) || aired.find(e => !watchedSet(a.id).has(e.n)) || aired[0] || list[0];
  let type = wantType;
  let dubLang = wantDubLang; // the language asked for
  let heardLang = wantDubLang; // the one that plays: English where an episode lacks it
  let toldNoDub = '';
  let mode = (query.get('mode') === 'trailer' || !ep) && yt ? 'trailer' : 'episode';
  let source = 'anikoto';
  let currentServer = '';
  let audio = null;
  let flags = null; // which episodes are filler or a recap, once known
  let sleepAt = 0;  // sleep timer: the last episode to play, 0 when off
  let recs = (a.recommendations?.nodes || []).map(n => n.mediaRecommendation).filter(Boolean);
  const playable = e => e && !e.later;
  // Hovering an episode in the list plays that episode. The preview needs to
  // know which show is on screen and which audio the viewer wants.
  setEpisodeContext({ anilistId: a.id, type: () => type, dubLang: () => dubLang, source: () => source });

  /** What shows on the Discord profile while this page is open. */
  function syncPresence() {
    if (mode !== 'episode' || !playable(ep)) { presenceStopped(); return; }
    presenceWatching({ title: name(a), episode: ep.n, episodeTitle: ep.title || '', type, cover: a.coverImage?.extraLarge || a.coverImage?.large || '' });
  }

  setTitle(ep ? `${name(a)} · Episode ${ep.n}` : name(a));

  root.innerHTML = `
    <div class="watch">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${icon('right')}<a href="/anime/${a.id}" data-title-link>${esc(name(a))}</a><span class="crumb-ep"></span></nav>
      <div class="seg" role="tablist" aria-label="Player" data-seg hidden>
        <button type="button" role="tab" data-mode="episode">${icon('tv')}<span class="seg-ep"></span></button>
        <button type="button" role="tab" data-mode="trailer">${icon('film')}Trailer</button>
      </div>
      <div class="watch-grid">
      <div class="player-shell"></div>
      <div class="player-bar">
        <div class="pb-left">
          <button class="btn btn-ghost btn-sm" type="button" data-nav="prev">${icon('prev')}Previous</button>
          <button class="btn btn-primary btn-sm" type="button" data-nav="next">Next episode${icon('next')}</button>
        </div>
        <div class="pb-right">
          <button class="btn btn-ghost btn-sm" type="button" data-room-open title="Watch together — share what you are watching">${icon('users')}<span class="lbl" data-room-label>Watch together</span></button>
          ${document.documentElement.classList.contains('tv') ? '' : `<button class="btn btn-ghost btn-sm" type="button" data-download title="Save episodes as video files">${icon('download')}<span class="lbl">Download</span></button>`}
          ${canCast() ? `<button class="btn btn-ghost btn-sm" type="button" data-cast title="Play on a TV with Google Cast">${icon('tv')}<span class="lbl">Cast to TV</span></button>` : ''}
          <button class="btn btn-ghost btn-sm btn-toggle" type="button" data-pref="autoNext" aria-label="Autoplay next episode" title="Play the next episode when this one ends">${icon('next')}<span class="lbl">Autoplay</span><span class="tg" aria-hidden="true"></span></button>
          <button class="btn btn-ghost btn-sm btn-toggle" type="button" data-pref="skipIntro" aria-label="Skip intro" title="Jump past openings automatically">${icon('skip')}<span class="lbl">Skip</span><span>Intro</span><span class="tg" aria-hidden="true"></span></button>
          <button class="btn btn-ghost btn-sm btn-toggle" type="button" data-pref="skipOutro" aria-label="Skip outro" title="Jump past endings automatically">${icon('skip')}<span class="lbl">Skip</span><span>Outro</span><span class="tg" aria-hidden="true"></span></button>
        </div>
      </div>
        <aside class="ep-panel" aria-label="Episodes">
          <header>
            <h2>Episodes</h2>
            <p class="sub"></p>
            <div class="prog"><i></i></div>
            <label class="field ep-find"${list.length > 12 ? '' : ' hidden'}>${icon('search')}<span class="sr">Find an episode</span><input type="search" placeholder="Find episode by number or title"></label>
          </header>
          <ol class="ep-list"></ol>
        </aside>
        <div class="watch-info">
          <div class="now">
            ${img(big(a), '', ' data-title-img')}
            <div>
              <h1><a href="/anime/${a.id}" data-title-link>${esc(name(a))}</a></h1>
              <p class="ep-line"></p>
              <p class="syn">${esc(plain(a.description) || 'No synopsis yet.')}</p>
              <div class="now-actions">
                <button class="btn btn-ghost btn-sm" type="button" data-seen-btn hidden></button>
                ${listBtn(a.id).replace('class="btn btn-ghost"', 'class="btn btn-ghost btn-sm"')}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="recs-slot"></div>`;

  initRails(root);
  initAudioBadges(root);

  /* A television is not a phone: the picture is the page, and the things
     that hang under it live in a band of their own. */
  const isTv = () => document.documentElement.classList.contains('tv');

  /* On a television the band under the picture takes the actions of the
     block below it: the picture is the page, and the page does not scroll. */
  if (isTv()) {
    const band = $('.pb-right', root);
    for (const b of $$('.now-actions > *', root)) band.append(b);
  }

  // Long synopses clamp to four lines; click to unfold (and back).
  const syn = $('.now .syn', root);
  syn.title = 'Click to expand';
  syn.addEventListener('click', () => {
    syn.classList.toggle('open');
    syn.title = syn.classList.contains('open') ? 'Click to collapse' : 'Click to expand';
  });

  const shell = $('.player-shell', root);
  const $seg = $('[data-seg]', root);
  let prefetched = '';
  const downloadedSubs = new Map(); // "anime:episode" -> explicitly fetched release

  /* The player is torn down when the trailer takes over or the page is left.
     On a television its audio switch sits in the band under the picture, so
     it has to go back with the player it belongs to. */
  function dropPlayer() {
    // Fullscreen belongs to this view, including a player already replaced by
    // an embed or an error. Never leak its root class into the next page.
    document.documentElement.classList.remove('fs-video');
    if (!player) { window.komaPlayer = null; return; }
    player.exitFullscreen();
    if (isTv()) player.el.audio.remove();
    player.destroy();
    player = null;
    window.komaPlayer = null;
  }

  // English has catalogue-wide availability counts. Other languages are
  // resolved per episode because those counts say nothing about their tracks.
  let epNoDub = false;
  const dubAllowed = () => !epNoDub && (dubLang !== 'en' || !audio || audio.dub > 0);
  // A failed episode retries the preferred dub on the next one. A catalogue
  // count of zero describes the whole title, so that English fallback stays.
  const typeForNextEpisode = () => epNoDub && (dubLang !== 'en' || audio?.dub !== 0) ? getAudioPref() : type;

  let audioRequest = 0;
  function loadAudioCounts() {
    const request = ++audioRequest;
    const id = a.id;
    audioCounts(id).then(c => {
      if (!alive() || request !== audioRequest || a.id !== id || !c) return;
      audio = c;
      // The preference says dub, but this title has no dub at all: play the
      // sub instead and leave the preference alone. The dub button greys out.
      if (type === 'dub' && dubLang === 'en' && c.dub === 0) {
        type = 'sub';
        epNoDub = true;
        syncUrl(); syncAudioUI(); syncPresence();
        loadStream();
        publish();
        return;
      }
      syncAudioUI();
    });
  }
  loadAudioCounts();

  const idx = () => list.indexOf(ep);
  const prevEp = () => list[idx() - 1] || null;
  const skipped = n => getPref('skipFiller') && flags?.filler.has(n);
  const nextEp = () => nextPlayable(list, ep, skipped);
  const oneOff = ['MOVIE', 'SPECIAL', 'OVA', 'ONA'].includes(a.format);
  const atSeasonEnd = () => !nextEp() && !a.nextAiringEpisode
    && (a.status === 'FINISHED' || Boolean(a.episodes && ep?.n >= a.episodes)
      || (oneOff && idx() === list.length - 1));
  let related = null;
  let relatedFor = 0;
  let relatedRequest = 0;
  function prepareRelated() {
    if (!atSeasonEnd() || relatedFor === a.id) return;
    const id = a.id;
    const request = ++relatedRequest;
    relatedFor = id;
    related = null;
    nextPart(a).then(part => {
      if (!alive() || request !== relatedRequest || a.id !== id) return;
      related = part;
      updateUI(); // a resolved sequel enables Next and the player's offer
      // The relation lookup can outlast a short final episode. Do not strand
      // a viewer on the ended frame merely because hasNext arrived late.
      if (part && player?.video?.ended && !player.state.nextCancelled) {
        player.state.nextShown = true;
        player.showNextCard();
      }
    }).catch(() => {
      // A temporary lookup failure must not disable the sequel offer for the
      // rest of the watch session.
      if (relatedRequest === request) relatedFor = 0;
    });
  }
  // Ordinary Next stays inside the part. Only its actual final episode may
  // continue into the immediate prequel/sequel relation, including a movie.
  const nextTarget = () => nextEp() || (atSeasonEnd() ? related : null);
  const prevTarget = () => prevEp();
  const goNext = () => {
    const target = nextTarget();
    if (target?.media) gotoPart(target);
    else if (target) gotoEpisode(target.n);
  };
  const sleepDue = () => sleepStops(sleepAt, nextTarget());
  const goPrev = () => { const t = prevTarget(); if (t) gotoEpisode(t.n); };

  const drawerHTML = () => `<div class="kp-ep-scroll">${list.map(e => `
    <button type="button" class="kp-ep-item${e === ep ? ' on' : ''}${e.later ? ' later' : ''}" data-ep="${e.n}">
      <b>${e.n}</b><span>${episodeTag(flags, e)}${esc(e.title || `Episode ${e.n}`)}</span>${watchedSet(a.id).has(e.n) ? icon('check') : ''}
    </button>`).join('')}</div>`;

  const hooks = {
    onPrev: goPrev,
    onNext: goNext,
    onEnded: (n, dur) => { mark(n, true, true); journalEpisode(a.id, n, { dur, type });
      // Skipped filler stays unwatched, so Continue watching is told where the story goes on.
      const next = nextEp();
      writeProgress(a.id, next && next.n > n + 1 ? { ep: next.n, t: 0, dur: 0, at: Date.now() } : null);
    },
    // For a television: it goes on while this page sleeps.
    onGoTo: n => gotoEpisode(n),
    upNext: () => ({ id: a.id, type: typeForNextEpisode(), dubLang, cc: getPref('cc'), ccLang: ccLangPref(),
      episodes: getPref('autoNext') ? upNext(list, ep, skipped, sleepAt).map(e => ({ ep: e.n, poster: e.thumb || a.bannerImage || big(a) })) : [] }),
    sleepTimer: () => ({ at: sleepAt, episodes: aired.filter(e => e === ep || (e.n > ep.n && !skipped(e.n))).map(e => e.n) }),
    onSleep: n => { sleepAt = n; },
    onAudio: t => switchAudio(t),
    onDubLang: code => { setAudioPref('dub'); setDubLanguage(code); dispatchEvent(new CustomEvent('koma:audio')); },
    onRestart: () => { if (mode === 'episode' && playable(ep)) writeProgress(a.id, null); }, // "start from the beginning" drops the saved point
    onRefresh: () => loadStream({ keepTime: true, fresh: true, avoidServer: currentServer }),
    onFindSubtitles: () => openSubtitleSearch(player, {
      title: name(a), language: ccLangPref() || 'en', year: a.seasonYear || a.startDate?.year || 0,
      season: 0, episode: ep?.n || 1, type: a.format === 'MOVIE' ? 'movie' : 'episode',
    }),
    onSubtitleDownload: track => { if (ep) downloadedSubs.set(`${a.id}:${ep.n}`, track); },
    onProgress: (t, dur) => {
      if (mode !== 'episode' || !playable(ep)) return;
      // The playhead belongs to the episode the player is actually showing.
      // While a new episode loads, the previous one is still on screen for a
      // moment, and its position must not be written under the new episode's
      // number — that is what made a fresh episode offer to "continue" from
      // wherever the last one had got to.
      if (player && player.state.ep !== ep.n) return;
      if (t > 10 && Number.isFinite(dur) && dur - t > 25) writeProgress(a.id, { ep: ep.n, t, dur, at: Date.now() });
      presenceProgress(t, dur); // the profile's progress bar
      // Resolve the next episode in the last couple of minutes so autoplay starts instantly.
      const nt = nextTarget();
      const targetId = nt?.media?.id || a.id;
      const targetEpisode = nt?.episode?.n || nt?.n;
      const nextType = typeForNextEpisode();
      const prefetchKey = `${targetId}:${targetEpisode}:${nextType}:${dubLang}`;
      if (nt && prefetched !== prefetchKey && Number.isFinite(dur) && dur - t < 150) {
        prefetched = prefetchKey;
        streamWatch({ anilistId: targetId, ep: targetEpisode, type: nextType, dubLang, source }).catch(() => {});
      }
    },
    onPause: () => { presencePaused(); publish(); },
    onPlay: () => { const p = player; if (p?.video) presenceResumed(p.video.currentTime, p.video.duration); publish(); },
    onSeek: (t, dur) => { if (mode === 'episode' && playable(ep)) presenceSeek(t, dur); publish(); },
    drawerHTML,
    nextLabel: () => {
      const target = nextTarget();
      if (!target) return '';
      if (target.media) {
        const f = target.media.format;
        const tag = f === 'MOVIE' ? 'Movie' : f === 'SPECIAL' ? 'Special' : f === 'OVA' ? 'OVA' : f === 'ONA' ? 'ONA' : `Episode ${target.episode.n}`;
        return `${name(target.media)} · ${tag}`;
      }
      return `E${target.n}${target.title ? ` · ${target.title}` : ''}`;
    },
    nextKicker: () => {
      const target = nextTarget();
      if (sleepDue()) return 'Sleep timer · Stops here';
      if (!target?.media) return 'Up next';
      const f = target.media.format;
      return `Next ${f === 'MOVIE' ? 'movie' : f === 'SPECIAL' ? 'special' : f === 'OVA' ? 'OVA' : f === 'ONA' ? 'ONA' : 'season'}`;
    },
    nextBehavior: () => {
      const target = nextTarget();
      const isRelated = Boolean(target?.media);
      return {
        related: isRelated,
        offer: Boolean(target) && (isRelated || getPref('autoNext')),
        automatic: Boolean(target) && !sleepDue() && getPref(isRelated ? 'autoSeason' : 'autoNext'),
      };
    },
  };

  /* ---------- watch together ---------- */
  // The host tells the room where its player is; a viewer follows along.
  // Each side keeps streaming through its own server, so only the playhead
  // travels between them.
  function followHost(s) {
    if (!s || !alive()) return;
    if (s.animeId && s.animeId !== a.id) { dispatchEvent(new CustomEvent('koma:room-goto', { detail: roomUrl(s) })); return; }
    const hostType = s.type === 'dub' || s.type === 'sub' ? s.type : type;
    const hostDubLang = hostType === 'dub' ? normalizeDubLang(s.dubLang) || 'en' : dubLang;
    let audioChanged = hostType !== type || (hostType === 'dub' && hostDubLang !== dubLang);
    // Remote state is applied atomically and never round-trips through the
    // guest's own stored preference. This also covers an episode+audio change
    // arriving in one paused-host update.
    if (audioChanged && !(type !== hostType && hostType === 'dub' && hostDubLang === 'en' && audio?.dub === 0)) {
      type = hostType;
      dubLang = hostDubLang;
      epNoDub = false;
      syncAudioUI();
    } else audioChanged = false;
    if (s.ep && s.ep !== ep.n) { gotoEpisode(s.ep); return; }
    if (audioChanged) {
      syncUrl(); syncPresence();
      loadStream({ keepTime: true });
      return;
    }
    const p = player;
    if (!p?.video) return;
    // The host's clock is the clock: their position plus the time that has
    // passed since they published it.
    const age = Math.max(0, (Date.now() - (s.at || Date.now())) / 1000);
    const want = Number(s.t) + (s.playing ? age : 0);
    if (Number.isFinite(want) && Math.abs(p.video.currentTime - want) > 2.5) p.seekTo(want);
    if (s.playing && p.video.paused) p.play();
    else if (!s.playing && !p.video.paused) p.video.pause();
  }

  stopRoom = initRoom({
    playhead: () => {
      if (mode !== 'episode' || !playable(ep) || !player?.video) return null;
      const v = player.video;
      return { animeId: a.id, ep: ep.n, type, ...(type === 'dub' ? { dubLang } : {}), t: Math.round((v.currentTime || 0) * 10) / 10, dur: v.duration || 0, playing: !v.paused && !v.ended };
    },
    remote: followHost,
  });

  const offRoom = subscribe(() => {
    const lbl = $('[data-room-label]', root);
    if (!lbl) return;
    lbl.textContent = room.mode === 'host' ? `Hosting ${room.code}`
      : room.mode === 'guest' ? `Following ${room.hostName || room.code}`
      : 'Watch together';
  });
  const stopRoomInit = stopRoom;
  stopRoom = () => { offRoom(); stopRoomInit(); };

  function ensurePlayer() {
    if (player) return player;
    player = new Player(shell, hooks);
    // The remote-control layer drives the player through this handle.
    window.komaPlayer = player;
    castFrom(player, () => a.id);
    // On a television the audio switch lives in the band under the picture,
    // not on the picture: the controls that belong to the video stay on it.
    if (isTv()) $('.pb-right', root)?.append(player.el.audio);
    // The television puts the focus on the player as soon as it is on the
    // screen - it is what the viewer came for.
    dispatchEvent(new CustomEvent('koma:player', { detail: { player } }));
    player.setAudio({ type, canDub: dubAllowed(), counts: audio, dubLang: heardLang });
    player.el.drawerBody.addEventListener('click', e => {
      const b = e.target.closest('[data-ep]');
      if (!b || b.classList.contains('later')) return;
      player.toggleDrawer(false);
      gotoEpisode(Number(b.dataset.ep));
    });
    return player;
  }

  function showNote(html) {
    loadSeq++; // any stream still resolving is no longer wanted
    dropPlayer();
    shell.innerHTML = `<div class="player-note">${html}</div>`;
  }

  function syncUrl() {
    const q = new URLSearchParams();
    if (ep) q.set('ep', String(ep.n));
    if (type === 'dub') { q.set('type', 'dub'); q.set('dubLang', dubLang); }
    if (mode === 'trailer') q.set('mode', 'trailer');
    if (isTv()) q.set('tv', '1'); // a browser reload must stay in TV mode
    history.replaceState(history.state, '', `/watch/${a.id}${String(q) ? `?${q}` : ''}`);
  }

  function renderPlayerArea() {
    // Trailer mode: plain YouTube embed, no custom player.
    if (mode === 'trailer') {
      showNote(`<div class="embed-wrap"><iframe src="https://www.youtube-nocookie.com/embed/${esc(yt)}?rel=0&autoplay=1" title="${esc(name(a))} trailer"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`);
      return;
    }
    if (!ep) {
      showNote(`<div class="note-center"><span class="note-icon">${icon('tv')}</span><h2>No episodes yet</h2><p>This title hasn’t started airing.</p></div>`);
      return;
    }
    if (ep.later) {
      showNote(`<div class="note-center"><span class="note-icon">${icon('clock')}</span><h2>Episode ${ep.n} hasn’t aired yet</h2>
        <p>${ep.at ? `It airs ${esc(when(ep.at))}, your time.` : 'No air date announced yet.'}</p>
        <a class="btn btn-ghost btn-sm" href="/schedule">${icon('calendar')}Open the schedule</a></div>`);
      return;
    }
    loadStream();
  }

  async function loadStream(opts = {}) {
    const seq = ++loadSeq;
    const p = ensurePlayer();
    const keepAt = opts.keepAt ?? (opts.keepTime && p.state.ep === ep.n
      ? p.video.currentTime || p._pending?.resumeAt || 0 : 0);
    if (p.state.ep !== ep.n) p._refreshTally = 0;
    p.releaseStream();
    // On a television the screen is taken before anything else: the watch
    // page arrives already full screen, so not one frame of the desktop
    // layout is painted while the stream resolves.
    if (isTv()) p.enterFullscreen();
    p.spinner(true);
    p.el.start.hidden = true;
    p.el.error.hidden = true;

    let r = null, lastErr = null;
    const waiting = setTimeout(() => {
      if (seq === loadSeq && alive()) p.busyNote('Still looking for a stream…');
    }, 20000);
    p.busyNote('');
    const resuming = ep.n === asked && askedAt > 20;
    try {
      r = await streamWatch({ anilistId: a.id, ep: ep.n, type, dubLang,
        source: 'anikoto', avoidServer: opts.avoidServer, fresh: opts.fresh,
        ms: resuming ? 30000 : undefined });
    } catch (err) { lastErr = err; }
    clearTimeout(waiting);
    if (seq !== loadSeq || !alive()) return;
    p.busyNote('');
    if (r?.hlsProxyUrl) await ensureHls();
    if (seq !== loadSeq || !alive()) return;
    source = 'anikoto';

    if (!r && resuming && !opts.fresh && (lastErr?.status === 502 || lastErr?.status === 504 || lastErr instanceof TypeError)) {
      return loadStream({ ...opts, keepAt, fresh: true });
    }

    // Every source said "not found" for the dub: this episode isn't dubbed
    // yet. Fall back to the sub for this episode only — the preference stays
    // as it is, and the dub button greys out.
    if (!r && type === 'dub' && lastErr?.status === 404) {
      toast(`No ${dubLanguageName(dubLang)} dub for this episode, back to sub`);
      type = 'sub'; epNoDub = true; syncUrl(); syncAudioUI(); syncPresence();
      publish();
      return loadStream();
    }

    // 503 = Koma can't reach the streaming server, usually because it's still starting up
    // (that takes up to a minute after a restart). Allow a few short retries.
    if (!r && lastErr?.status === 503 && (opts.wakeTries || 0) < 3) {
      p.showMessage('Streaming server is starting up…', 'This can take up to a minute after a restart. The episode will start on its own.');
      $('[data-retry]', p.el.error).hidden = true;
      p.spinner(true);
      setTimeout(() => { if (seq === loadSeq && alive()) loadStream({ ...opts, keepAt, wakeTries: (opts.wakeTries || 0) + 1 }); }, 5000);
      return;
    }

    // 429 is a rate limit, not a missing episode. It is temporary by
    // definition: wait as long as the server asks (within reason) and retry,
    // instead of making the viewer press Try again while the window runs out.
    if (!r && lastErr?.status === 429 && (opts.busyTries || 0) < 3) {
      const wait = Math.max(2, Math.min(20, lastErr.retryAfter || 10));
      p.showMessage('The streaming server is busy.', `It asked to wait ${wait} seconds. The episode will start on its own after that.`);
      $('[data-retry]', p.el.error).hidden = true;
      p.spinner(true);
      setTimeout(() => { if (seq === loadSeq && alive()) loadStream({ ...opts, keepAt, busyTries: (opts.busyTries || 0) + 1 }); }, wait * 1000);
      return;
    }

    if (!r) {
      // The episode did not load, so the player is no longer mid-transition:
      // Next and Previous must stay usable instead of being locked by the
      // transition that never arrived.
      p.state.advancing = false;
      // "Not found" from every source usually means the source sites could not
      // be reached from this network - so the diagnosis is named, rather than
      // leaving the viewer to guess.
      const hint = lastErr?.status === 404
        ? ' If this keeps happening, Settings → App → Check says whether the source sites can be reached from this network.'
        : lastErr?.status === 504
          ? ' The source sites did not answer in time. Settings → App → Check shows which one is slow or blocked.'
          : '';
      p.showMessage('Couldn’t get a stream', `${lastErr?.message || 'No playable source responded.'}${hint} You can still track this episode, or try the official services.`);
      return;
    }
    if (r.playbackMode === 'iframe' || !r.hlsProxyUrl && !r.mp4ProxyUrl && !r.streamUrl) {
      if (r.embedUrl) {
        showNote(`<div class="embed-wrap"><iframe src="${esc(r.embedUrl)}" title="${esc(name(a))} — external player" allow="autoplay; fullscreen; encrypted-media" referrerpolicy="no-referrer" allowfullscreen sandbox="allow-scripts allow-same-origin allow-presentation"></iframe></div>`);
        return;
      }
      p.state.advancing = false;
      p.showMessage('Couldn’t get a stream', 'The source site didn’t return a playable file.');
      return;
    }

    // Where an episode starts was decided on the title's own page, by the
    // button that said so. That position belongs to the arrival alone: the
    // episode the resume button pointed at. An episode that arrives by
    // itself - autoplay into the next one, the next button, a deep link -
    // starts from its beginning, and never inherits the last one's position.
    let resumeAt = 0;
    if (keepAt > 15) resumeAt = keepAt;
    else if (askedAt > 20 && ep.n === asked) resumeAt = askedAt; // the resume button on the title's page
    if (ep.n === asked) askedAt = 0; // one arrival, one resume; never reused on a later visit
    const downloaded = downloadedSubs.get(`${a.id}:${ep.n}`);
    currentServer = r.server || '';
    heardLang = r.dubLang || 'en';
    if (type === 'dub' && heardLang !== dubLang && toldNoDub !== dubLang) {
      toldNoDub = dubLang; // once per visit: the next episodes are usually the same
      toast(`No ${dubLanguageName(dubLang)} dub for this episode, playing ${dubLanguageName(heardLang)}`);
    }
    p.load({
      src: r.hlsProxyUrl || r.mp4ProxyUrl || r.streamUrl,
      mode: r.playbackMode === 'mp4' ? 'mp4' : 'hls',
      title: name(a),
      ep: ep.n, epTitle: ep.title || '',
      type, dubLang: heardLang, dubLangs: r.dubLangs,
      intro: r.intro, outro: r.outro,
      subtitles: [...(r.subtitles || []), ...(downloaded ? [downloaded] : [])],
      poster: ep.thumb || a.bannerImage || big(a),
      resumeAt,
      resumeAsk: false,
      hasNext: Boolean(nextTarget()),
      hasPrev: Boolean(prevTarget()),
    });
    p.setAudio({ type, canDub: dubAllowed(), counts: audio, dubLang: heardLang });
  }

  /** Update the surrounding page without replacing the fullscreen player. */
  function paintTitle() {
    for (const link of $$('[data-title-link]', root)) {
      link.href = `/anime/${a.id}`;
      link.textContent = name(a);
    }
    const poster = $('[data-title-img]', root);
    if (poster) { poster.src = big(a); poster.classList.toggle('loaded', poster.complete); }
    const synopsis = $('.now .syn', root);
    if (synopsis) { synopsis.textContent = plain(a.description) || 'No synopsis yet.'; synopsis.classList.remove('open'); }
    const oldList = $('.now-actions [data-list]', root) || $('.pb-right [data-list]', root);
    if (oldList) oldList.outerHTML = listBtn(a.id).replace('class="btn btn-ghost"', 'class="btn btn-ghost btn-sm"');
  }

  /** A season/movie handoff is an episode swap with a new title, not a route. */
  function gotoPart(part) {
    if (!part?.media || part.media.id === a.id) return;
    if (ep && playable(ep) && !watchedSet(a.id).has(ep.n)) mark(ep.n, true, true);
    const oldId = a.id;
    const slot = readProgress()[oldId];
    if (slot && slot.ep === ep?.n) writeProgress(oldId, null);

    loadSeq++; // a late answer for the old title must not replace the new one
    relatedRequest++;
    stopPreviews();
    player?.toggleDrawer(false);
    if (player) {
      player.state.advancing = true; // old time/ended events belong to the old title
      player.video.pause();
      clearTimeout(player.state.nextTimer); clearInterval(player.state.nextCountdown);
      player.state.nextShown = false; player.el.next.hidden = true;
      player.spinner(true);
    }

    a = part.media;
    list.splice(0, list.length, ...part.list);
    schedule = part.schedule;
    src = part.source;
    aired = list.filter(item => !item.later);
    ep = part.episode;
    yt = ytId(a);
    recs = (a.recommendations?.nodes || []).map(n => n.mediaRecommendation).filter(Boolean);
    mode = 'episode';
    source = 'anikoto';
    type = typeForNextEpisode();
    audio = null;
    epNoDub = false;
    askedAt = 0;
    prefetched = '';
    related = null;
    relatedFor = 0;
    sleepAt = 0;
    loadFlags();

    showInContinue(a.id);
    setEpisodeContext({ anilistId: a.id, type: () => type, dubLang: () => dubLang, source: () => source });
    setTitle(`${name(a)} · ${a.format === 'MOVIE' ? 'Movie' : a.format === 'SPECIAL' ? 'Special' : `Episode ${ep.n}`}`);
    paintTitle();
    syncUrl();
    updateUI();
    syncPresence();
    renderRelated();
    loadAudioCounts();
    prepareRelated();
    renderPlayerArea();
    publish();
    toast(`Continuing with ${name(a)}${a.format === 'MOVIE' ? ' · Movie' : a.format === 'SPECIAL' ? ' · Special' : ` · Episode ${ep.n}`}`);
  }

  function gotoEpisode(n) {
    const target = list.find(e => e.n === n);
    if (!target || target === ep) return;
    if (ep && n > ep.n && playable(ep) && !watchedSet(a.id).has(ep.n)) mark(ep.n, true, true);
    const slot = readProgress()[a.id];
    if (slot && slot.ep === ep?.n) writeProgress(a.id, null);
    stopPreviews();
    ep = target;
    if (ep.n > sleepAt) sleepAt = 0; // you went on past the stop yourself
    type = typeForNextEpisode();
    epNoDub = false; // a new episode may well be dubbed
    if (mode === 'trailer' && playable(ep)) mode = 'episode';
    setTitle(`${name(a)} · Episode ${ep.n}`);
    syncUrl();
    updateUI();
    syncPresence();
    prepareRelated();
    renderPlayerArea();
    publish(); // the viewers follow us to the new episode
  }

  function switchAudio(t) {
    if (t === type) return;
    if (t === 'dub' && !dubAllowed()) { toast(`No ${dubLanguageName(dubLang)} dub available for this anime`); return; }
    setAudioPref(t);
    // The shared listener applies the new type and language exactly once.
    dispatchEvent(new CustomEvent('koma:audio'));
  }

  // Follow the audio and dub language preferences. A dub language picked while
  // watching subtitles must not interrupt the Japanese stream.
  addEventListener('koma:audio', function onAudio() {
    if (!alive()) return removeEventListener('koma:audio', onAudio);
    const want = getAudioPref();
    const wantDubLang = getDubLanguage();
    if (want === type && (type !== 'dub' || wantDubLang === dubLang)) {
      dubLang = wantDubLang;
      syncAudioUI();
      return;
    }
    if (want === 'dub' && epNoDub && wantDubLang === dubLang) return;
    if (want === 'dub' && wantDubLang === 'en' && audio?.dub === 0) return;
    type = want;
    dubLang = wantDubLang;
    epNoDub = false;
    syncUrl();
    syncAudioUI();
    syncPresence();
    loadStream({ keepTime: true });
    publish();
  });

  function mark(n, on, quiet) {
    setWatched(a.id, n, on);
    if (!quiet) {
      if (on && addToList(a.id)) toast(`Episode ${n} watched · added to My list`);
      else toast(on ? `Episode ${n} marked as watched` : `Episode ${n} unmarked`);
    } else if (on) addToList(a.id);
    refreshEpList();
  }

  function syncAudioUI() {
    player?.setAudio({ type, canDub: dubAllowed(), counts: audio, dubLang: heardLang });
  }

  function syncPrefUI() {
    for (const b of $$('[data-pref]', root)) b.setAttribute('aria-pressed', Boolean(getPref(b.dataset.pref)));
  }
  addEventListener('koma:prefs', function onPrefs(e) { if (!alive()) return removeEventListener('koma:prefs', onPrefs); syncPrefUI(); if (e.detail.key === 'skipFiller') { updateUI(); prepareRelated(); } });

  function refreshEpList() {
    stopPreviews(); // the rows under the pointer are about to be replaced
    const seen = watchedSet(a.id);
    const pct = aired.length ? Math.min(100, seen.size / aired.length * 100) : 0;
    const ol = $('.ep-list', root);
    const current = list.map(e => `<li class="ep-item${e.later ? ' later' : ''}"${e === ep ? ' aria-current="true"' : ''} data-n="${e.n}" data-t="${esc((e.title || '').toLowerCase())}"${e.later ? '' : ` data-ep-preview="${e.n}" data-ep-thumb="${esc(e.thumb || '')}"`}>
      <a href="/watch/${a.id}?ep=${e.n}"><span class="no">${e.n}</span><span><b>${esc(e.title || `Episode ${e.n}`)}</b>${e.at || episodeTag(flags, e) ? `<small>${episodeTag(flags, e)}${e.at ? esc(when(e.at)) : ''}</small>` : ''}</span></a>
      <button class="check" type="button" data-seen="${e.n}" aria-pressed="${seen.has(e.n)}" aria-label="Episode ${e.n} watched"${e.later ? ' disabled' : ''}>${icon('check')}</button>
    </li>`).join('');
    ol.innerHTML = current;
    const cur = $('[aria-current="true"]', ol);
    if (cur) ol.scrollTop = cur.offsetTop - ol.offsetTop - 140;
    $('.ep-panel .sub', root).textContent = `${seen.size} of ${aired.length || list.length} watched${a.nextAiringEpisode ? ` · Ep ${a.nextAiringEpisode.episode} ${when(a.nextAiringEpisode.airingAt)}` : ''}`;
    $('.prog i', root).style.width = `${pct}%`;
    $('.ep-find', root).hidden = list.length <= 12; // the list can grow once the streaming server answers
    if (player) player.el.drawerBody.innerHTML = drawerHTML();
  }

  function updateUI() {
    const seen = watchedSet(a.id);
    $('.crumb-ep', root).innerHTML = ep ? `${icon('right')}<span>Episode ${ep.n}</span>` : '';
    $seg.hidden = !(yt && playable(ep));
    $$('[data-mode]', $seg).forEach(b => b.setAttribute('aria-selected', b.dataset.mode === mode));
    $('.seg-ep', root).textContent = ep ? `Episode ${ep.n}` : '';
    $('[data-nav="prev"]', root).disabled = !prevTarget();
    const next = nextTarget();
    const nextBtn = $('[data-nav="next"]', root);
    nextBtn.hidden = !next;
    const nextF = next?.media?.format;
    nextBtn.innerHTML = `${next?.media ? `Next ${nextF === 'MOVIE' ? 'movie' : nextF === 'SPECIAL' ? 'special' : nextF === 'OVA' ? 'OVA' : nextF === 'ONA' ? 'ONA' : 'season'}` : 'Next episode'}${icon('next')}`;
    if (player) {
      player.state.hasNext = Boolean(next);
      player.el.nextBtn.disabled = !next;
      player.el.nextBtn.setAttribute('aria-label', next?.media ? `Continue to ${name(next.media)}` : 'Next episode');
      player.state.hasPrev = Boolean(prevTarget()); player.el.prev.disabled = !player.state.hasPrev;
    }
    $('.player-bar', root).hidden = mode === 'trailer';
    const seenBtn = $('[data-seen-btn]', root);
    if (ep && playable(ep)) {
      const done = seen.has(ep.n);
      seenBtn.hidden = false;
      seenBtn.classList.toggle('done', done);
      seenBtn.setAttribute('aria-pressed', done);
      seenBtn.innerHTML = `${icon('check')}${done ? 'Watched' : 'Mark watched'}`;
      seenBtn.dataset.seen = ep.n;
    } else seenBtn.hidden = true;
    const epTitle = ep.title && ep.title !== `Episode ${ep.n}` ? ` · ${ep.title}` : ''; // default titles say it twice otherwise
    $('.now .ep-line', root).textContent = ep ? `Episode ${ep.n}${a.episodes ? ` of ${a.episodes}` : ''}${epTitle}` : '';
    paintDownload();
    syncAudioUI();
    refreshEpList();
  }

  /* ---------- events ---------- */
  root.addEventListener('click', e => {
    const roomBtn = e.target.closest('[data-room-open]');
    if (roomBtn) { openRoomDialog(); return; }

    if (e.target.closest('[data-report]')) {
      const box = e.target.closest('.kp-error');
      openReport({ title: name(a), id: a.id, episode: ep?.n, audio: type === 'dub' ? `Dub (${dubLang})` : 'Sub',
        error: `${$('h3', box).textContent}: ${$('p', box).textContent}` }, sendReport);
      return;
    }

    if (e.target.closest('[data-cast]')) { openCast(); return; }

    if (e.target.closest('[data-download]')) {
      if (playable(ep)) openDownloads({ anilistId: a.id, ep: ep.n, type, dubLang, episodes: aired.map(e => e.n) });
      return;
    }

    const modeBtn = e.target.closest('[data-mode]');
    if (modeBtn) { mode = modeBtn.dataset.mode; syncUrl(); updateUI(); syncPresence(); renderPlayerArea(); return; }

    const nav = e.target.closest('[data-nav]');
    if (nav && !nav.disabled) { nav.dataset.nav === 'prev' ? goPrev() : goNext(); return; }

    const pref = e.target.closest('[data-pref]');
    if (pref) {
      const on = pref.getAttribute('aria-pressed') !== 'true';
      setPref(pref.dataset.pref, on);
      toast(`${pref.getAttribute('aria-label')} ${on ? 'on' : 'off'}`);
      return;
    }

    const seenBtn = e.target.closest('[data-seen]');
    if (seenBtn) {
      const keep = $('.ep-list', root)?.scrollTop;
      mark(Number(seenBtn.dataset.seen), seenBtn.getAttribute('aria-pressed') !== 'true');
      updateUI();
      if (seenBtn.classList.contains('check')) $('.ep-list', root).scrollTop = keep;
      return;
    }

    const epLink = e.target.closest('.ep-item a[href]');
    if (epLink) {
      e.preventDefault();
      const n = Number(epLink.href.match(/ep=(\d+)/)?.[1]);
      if (epLink.closest('.later')) return;
      gotoEpisode(n);
      return;
    }

    if (e.target.closest('a[href$="mode=trailer"], [data-mode]')) return; // handled above
  });

  $('.ep-find input', root)?.addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    for (const li of $$('.ep-item', $('.ep-list', root))) li.hidden = Boolean(q) && !(li.dataset.n.startsWith(q) || li.dataset.t.includes(q));
  });

  /* The show's other seasons, in watch order, so the next one is one click away
   * instead of something you have to go and look up. */
  function renderRelated() {
    const slot = $('.recs-slot', root);
    slot.innerHTML = `<div class="rows"><div class="seasons-slot"></div>${
      recs.length ? row({ title: 'More like this', sub: 'Recommended by AniList users.', body: recs.map(r => card(r)).join('') }) : ''}</div>`;
    initRails(slot);
    const id = a.id;
    seasonChain(a).then(chain => {
      if (!alive() || a.id !== id || !slot.isConnected || chain.length < 2) return;
      const box = $('.seasons-slot', slot);
      const body = chain.map((s, i) => {
        const current = s.id === a.id;
        const note = current ? `Season ${i + 1} · you are here`
          : [`Season ${i + 1}`, s.status === 'RELEASING' ? 'airing' : '', s.seasonYear || ''].filter(Boolean).join(' · ');
        return `<div class="season-item${current ? ' here' : ''}">${card(s, { progress: true, note })}</div>`;
      }).join('');
      box.innerHTML = row({ title: 'The whole series', sub: chain.map((s, i) => `Season ${i + 1}`).join(' · '), body });
      initRails(box);
    }).catch(() => {});
  }
  function loadFlags() {
    const id = a.id;
    flags = null;
    episodeFlags(id).then(found => {
      if (!alive() || a.id !== id) return;
      flags = found;
      if (!flags.filler.size && !flags.recap.size) return;
      const keep = $('.ep-list', root).scrollTop;
      updateUI();
      $('.ep-list', root).scrollTop = keep;
      prepareRelated();
    });
  }

  loadFlags();
  syncPrefUI();
  updateUI();
  syncPresence();
  prepareRelated();
  renderPlayerArea();
  // Recommendations and the rest of the page are built after playback has
  // been asked for, so a large rail of posters never delays the player.
  requestAnimationFrame(() => { if (alive() && root.isConnected) renderRelated(); });

  const initialSourceId = a.id;
  if (!src) Promise.all([schedP, srcP]).then(([dates, part]) => {
    if (!alive() || a.id !== initialSourceId) return;
    schedule = dates;
    const was = ep?.n;
    list.splice(0, list.length, ...episodeIndex(a, schedule, part?.episodes || [], part?.offset || 0));
    ep = list.find(e => e.n === was) || list.find(e => e.n === asked) || ep;
    aired = list.filter(e => !e.later);
    updateUI();
    prepareRelated();
  });
}

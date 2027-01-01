const base = API_BASE;
const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const esc = value => { const node = document.createElement('span'); node.textContent = String(value); return node.innerHTML; };
const toast = text => dioxus.send({event:'notice',text});
let options = {}, prefs = {};
const profileKey = k => k;
const motionAllowed = () => !!options.previews;
const isLitePhone = () => false;
const account = () => ({name:options.name});
const normalizeDubLang = code => /^[a-z]{2}$/.test(code || '') ? code : 'en';
const fetch = (url, init) => window.fetch(new URL(url, base), init);
const ensureHls = () => window.komaRustMedia.ensureHls(base+'/js/lib/hls.min.js');
let serial = 0;
const requests = new Map();
const streamWatch = ({anilistId, ep, type}) => new Promise(resolve => {
  const key = ++serial;
  requests.set(key, resolve);
  dioxus.send({event:'preview',serial:key,id:anilistId,episode:ep,audio:type});
});
/* CAPTIONS */
/* DUBS */
/* ANNOUNCEMENT */
/* ICONS */
/* REPORT */
/* PREVIEWS */
const rooms = (() => {
  /* ROOM */
  document.body.insertAdjacentHTML('beforeend', ROOM_HTML);
  initRoomUI();
  const video = () => $('#koma-video');
  const root = () => $('#koma-player');
  const label = () => {
    const el = $('[data-room-label]');
    if (el) el.textContent = isHost()?`Hosting ${room.code}`:isGuest()?`Following ${room.hostName||room.code}`:'Watch together';
  };
  subscribe(label);
  let navigating = '';
  function follow(s) {
    if (!isGuest() || !s?.animeId || !s.ep) return;
    const player = root(), v = video();
    const key = `${s.animeId}:${s.ep}`;
    if (!player || Number(player.dataset.anime)!==s.animeId) {
      if (navigating!==key) dioxus.send({event:'watch',id:s.animeId,episode:s.ep});
      navigating=key;
      return;
    }
    navigating='';
    if (Number(player.dataset.episode)!==s.ep) {
      if (Number.isInteger(s.ep)) $(`.ep-item[data-n="${s.ep}"] a`)?.click();
      return;
    }
    if (!v || v.readyState<1) return;
    if (s.type==='dub'||s.type==='sub') {
      const audio=$(`[data-audio="${s.type}"]`,player);
      if (audio && !audio.disabled && audio.getAttribute('aria-pressed')!=='true') audio.click();
    }
    const t=Number(s.t)+(s.playing?Math.max(0,(Date.now()-s.at)/1000):0);
    if (Number.isFinite(t) && Math.abs(v.currentTime-t)>2.5) v.currentTime=t;
    if (s.playing && v.paused) v.play().catch(()=>{});
    if (!s.playing && !v.paused) v.pause();
  }
  initRoom({playhead(){
    const v=video(), p=root();
    return v && p && {animeId:Number(p.dataset.anime),ep:Number(p.dataset.episode),type:p.dataset.audioType,dubLang:p.dataset.dubLang||'en',
      t:v.currentTime,dur:v.duration||0,playing:!v.paused&&!v.ended};
  },remote:follow});
  for(const type of ['pause','play','seeked','loadedmetadata']) document.addEventListener(type,e=>{
    if(e.target!==video())return;
    if(type==='loadedmetadata'){label();follow(room.state);}
    publish();
  },true);
  return {open:openRoomDialog,label};
})();
document.addEventListener('click',e=>{
  if(!e.target.closest('.kp-preview'))return;
  const link=e.target.closest('a');
  const match=link?.getAttribute('href')?.match(/^\/(anime|watch)\/(\d+)/);
  if(match){e.preventDefault();dioxus.send({event:match[1],id:Number(match[2])});}
  const button=e.target.closest('button');
  if(button && live){const target=live.querySelector(button.matches('.kp-x')?'.card-x':'.quick');stopPreviews();target?.click();}
},true);
function tell(text,id,episode){
  if(window.Notification?.permission!=='granted'){toast(text);return;}
  const notification=new Notification('Koma',{body:text});
  notification.onclick=()=>{window.focus();dioxus.send({event:'watch',id,episode});};
}
window.komaFeatures={
  openRoom:rooms.open,
  preview(key,data){requests.get(key)?.(data);requests.delete(key);},
  look(style){
    const preview=document.querySelector('#downloads .cc-preview');
    if(!preview)return;
    preview.dataset.position=style.ccPosition;
    for(const [key,val] of Object.entries(captionStyle(style))) preview.style.setProperty(key,val);
  },
  configure(value){
    const previous=options;
    options=value;
    prefs=value.style;
    setPreviewsOn(value.previews);
    if(value.anime) setEpisodeContext({anilistId:value.anime,type:()=>options.audio,source:()=>'anikoto'});
    else clearEpisodeContext();
    for(const [key,val] of Object.entries(captionStyle())) document.documentElement.style.setProperty(key,val);
    document.documentElement.dataset.ccPosition=prefs.ccPosition||'bottom';
    if(previous.language!==undefined && previous.language!==value.language) window.komaRustMedia?.selectSubtitle(value.language||'en',true);
    rooms.label();
  },
  alert(id,title,episode,at){
    const now=Date.now()/1000, key='koma.alert.'+id;
    if(at>now || now-at>1500 || Number(localStorage.getItem(key))>=at)return;
    localStorage.setItem(key,String(at));
    tell(`${title} · Episode ${episode} just aired`,id,episode);
  },
  report(about){openReport(about,report=>new Promise((resolve,reject)=>{
    const key=++serial;
    requests.set(key,error=>error?reject(new Error(error)):resolve());
    dioxus.send({event:'report',serial:key,report});
  }));},
  dubs(ids){checkDubs(ids,'koma.dubs',({id,episode,title})=>tell(`${title} · Episode ${episode} is now dubbed`,id,episode)).catch(()=>{});}
};
initAnnouncements();
dioxus.send({event:'ready'});
await dioxus.recv();

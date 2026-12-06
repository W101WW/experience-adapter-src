import {PROFILE_LIMIT, profileCandidates, withProfile} from './profile.mjs';

// Only the same-origin server inserts this marker. A plain file or a Pages
// deployment never probes an API or implies that it can read a Zhihu login.
export function createReaderAccount(onChange) {
  const api=document.querySelector('meta[name="kanshan-profile-api"]')?.content;
  let state={status:api?'checking':'static'}, published=false, timer, revision=0;
  function publish(next, transform=records=>records) {
    state=next; published=true; onChange(transform);
  }
  function checkLater(until) {
    clearTimeout(timer);
    timer=setTimeout(()=>{publish({status:'signedOut'},()=>({}));},Math.max(0,until-Date.now()));
  }
  async function load() {
    if(!api) return;
    // 本机提供的资料（粘贴或示例）优先，后台检查不覆盖它。
    if(['pasted','sample'].includes(state.status)) return;
    const run=++revision;
    try {
      const response=await fetch(api+'/profile',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(12000)});
      const data=await response.json();
      if(!response.ok) throw new Error();
      if(run!==revision) return;
      clearTimeout(timer);
      if(data.authenticated===true && typeof data.session==='string' && data.expiresAt>Date.now()) {
        const same=state.status==='connected' && state.session===data.session;
        const candidates=profileCandidates(data.profile,'account');
        publish({status:'connected', name:data.profile.fullname,session:data.session,expiresAt:data.expiresAt}, records=>withProfile(same?records:{},candidates));
        checkLater(data.expiresAt);
      } else {
        const wasConnected=state.status==='connected';
        publish({status:data.configured?'signedOut':'static'},wasConnected?()=>({}):undefined);
      }
    } catch {
      if(run!==revision) return;
      clearTimeout(timer);
      publish({status:'offline'},state.status==='connected'?()=>({}):undefined);
    }
  }
  async function disconnect() {
    ++revision;clearTimeout(timer);
    if(state.status==='connected') {
      // Stop using profile information immediately, including on network failure.
      publish({status:'disconnecting'},()=>({}));
      try {
        const r=await fetch(api+'/logout',{method:'POST',credentials:'same-origin',signal:AbortSignal.timeout(12000)});
        if(!r.ok) throw new Error();
      } catch { publish({status:'logoutFailed'});return; }
      publish({status:'signedOut'});
    } else publish({status:api?'signedOut':'static'},records=>withProfile(records,[]));
  }
  // Restore the reader's edition and question, not an arbitrary return URL.
  function connect() {
    if(!['signedOut','pasted','sample'].includes(state.status)) return;
    const start=new URL(api+'/start',location.origin);
    start.searchParams.set('page',location.pathname);
    start.searchParams.set('edition',document.documentElement.dataset.edition==='phone'?'mobile':'desktop');
    start.searchParams.set('route',location.hash.slice(1));
    location.assign(start);
  }
  // 'pasted' 是本人粘贴，'sample' 是内置演示资料。两者都不是登录态，
  // 但都不应被后台的登录检查覆盖。
  function pasted(kind='pasted') { state={status:kind,previous:state.previous||(api?'signedOut':'static')}; }
  function forgetPaste() { if(['pasted','sample'].includes(state.status)) state={status:state.previous||(api?'signedOut':'static')}; }
  function wake() {
    if(!api || !published || document.visibilityState==='hidden' || ['pasted','sample','disconnecting','logoutFailed'].includes(state.status)) return;
    if(state.status==='connected' && state.expiresAt<=Date.now()) publish({status:'signedOut'},()=>({}));
    void load();
  }
  if(api){window.addEventListener('pageshow',e=>{if(e.persisted)wake();});document.addEventListener('visibilitychange',wake);}
  return {get:()=>state,load,connect,disconnect,pasted,forgetPaste,limit:PROFILE_LIMIT};
}

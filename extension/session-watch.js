// No credential is sent through page messages. The worker reads the official tab in isolation.
(() => {
  let signature, scheduled;
  function check() {
    scheduled = false;
    const next = ['tokens','userInfo','currTermId','curClass','subjectList'].map(k=>localStorage.getItem(k));
    if (signature && next.every((v,i)=>v===signature[i])) return;
    signature=next;
    chrome.runtime.sendMessage({action:'portalSessionChanged'}).catch(()=>{});
  }
  function queue() {
    if (!scheduled) {scheduled=true;setTimeout(check,120);}
  }
  window.addEventListener('storage',queue);
  window.addEventListener('pageshow',queue);
  window.addEventListener('pagehide',check);
  document.addEventListener('visibilitychange',check);
  new MutationObserver(queue).observe(document.documentElement,{childList:true,subtree:true});
  check();
})();

/* PetaLintas desktop website controls.
 * Mobile keeps its own sheet and bottom navigation behavior. */
(() => {
  "use strict";
  const toggle=document.getElementById("webSidebarToggle");
  const label=document.getElementById("webSidebarToggleText");
  const sheet=document.getElementById("sheet");
  const body=document.body;
  if(!toggle||!label||!sheet)return;

  function setSidebarHidden(hidden){
    body.classList.toggle("web-sidebar-collapsed",hidden);
    toggle.setAttribute("aria-expanded",String(!hidden));
    toggle.title=hidden?"Tampilkan panel jaringan":"Sembunyikan panel jaringan";
    label.textContent=hidden?"Tampilkan panel":"Sembunyikan panel";
  }
  toggle.addEventListener("click",()=>{
    setSidebarHidden(!body.classList.contains("web-sidebar-collapsed"));
  });

  // A stop chosen on the map must never leave its details hidden.
  const observer=new MutationObserver(()=>{
    if(!body.classList.contains("web-sidebar-collapsed"))return;
    if(!window.matchMedia("(min-width:1024px)").matches)return;
    if(window.__petalintasPilot?.getState?.().view==="stop"){
      setSidebarHidden(false);
    }
  });
  observer.observe(document.getElementById("sheetBody"),{childList:true,subtree:false});
})();

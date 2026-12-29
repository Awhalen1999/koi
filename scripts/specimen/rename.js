// The scene for renaming a tab, 0.8.1 (scripts/picture.sh): a named tab with
// its box open.
const tabs = ["serif", "grotesk", "light"].map(open);
for (const tab of tabs) {
  gBrowser.selectedTab = tab;
  await sleep(500);
}
gBrowser.selectedTab = tabs[1];
closeBlank();
window.focus();
const menu = window.document.getElementById("tabContextMenu");
const rename = async () => {
  const { left, top } = tabs[1].getBoundingClientRect();
  const at = { clientX: left + 20, clientY: top + 12 };
  tabs[1].dispatchEvent(
    new window.MouseEvent("contextmenu", {
      bubbles: true,
      button: 2,
      ...at,
      screenX: window.mozInnerScreenX + at.clientX,
      screenY: window.mozInnerScreenY + at.clientY,
    })
  );
  await sleep(800);
  [...menu.children].find(item => item.label == "Rename Tab…").doCommand();
  menu.hidePopup();
  await sleep(700);
};
await rename();
const panel = window.document.getElementById("koi-rename-panel");
panel.querySelector("input").value = "Cover ideas";
panel.hidePopup();
await sleep(500);
await rename();

// The scene for the board's redesign, 0.5.4 (scripts/picture.sh): four tabs, in
// a window just tall enough for both rows.
window.resizeTo(780, 604);
const tabs = ["serif", "grotesk", "light", "figures"].map(open);
for (const tab of tabs) {
  gBrowser.selectedTab = tab;
  await sleep(500);
}
gBrowser.selectedTab = tabs[0];
closeBlank();
window.document.getElementById("koi-board-button").doCommand();
await sleep(1000);

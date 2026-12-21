// The scene for the README's picture, .github/assets/screenshot.png
// (scripts/picture.sh): the window at a working size, with a folder and a
// split view. The desktop shows past the window's corners, so round the
// capture's by 36 of its pixels before it goes in.
window.moveTo(20, 34);
window.resizeTo(1400, 780);
const pair = [open("serif"), open("grotesk")];
const folder = [open("light"), open("text")];
open("figures");
gBrowser.selectedTab = pair[0];
closeBlank();
gBrowser.addTabSplitView(pair, { trigger: "tab_context_menu" });
gBrowser.addTabGroup(folder, { label: "Archive", color: "blue" });

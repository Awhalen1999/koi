// The scene for split view, 0.5.2 (scripts/picture.sh).
const pair = [open("serif"), open("grotesk")];
gBrowser.selectedTab = pair[0];
closeBlank();
gBrowser.addTabSplitView(pair, { trigger: "tab_context_menu" });

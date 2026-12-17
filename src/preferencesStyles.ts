export const preferencesStyles = `
.pl-root.pl-prefs {
  container: paperlens / inline-size; width:100%; max-width:880px;
  box-sizing:border-box; padding:0 16px 16px; margin-inline:auto;
  --pl-muted:var(--fill-secondary,color-mix(in srgb,currentColor 72%,transparent));
  --pl-risk:#915609; color-scheme:light dark;
}
@media(prefers-color-scheme:dark){.pl-root.pl-prefs {--pl-risk:#ffc97a}}
.pl-root.pl-prefs [hidden] {display:none!important}
.pl-root.pl-prefs .pl-panel {display:block; min-width:0; padding-top:16px}
.pl-root.pl-prefs .pl-panel > fieldset {border:none; padding:0; min-width:0; margin:0}
.pl-root.pl-prefs :is(button,input,select) {
  font:13px/1.4 system-ui,sans-serif; box-sizing:border-box; min-width:0;
  height:33px; min-height:32px; padding:5px 9px; margin:0; border-radius:6px;
  border:1px solid var(--pl-border); box-shadow:none;
}
.pl-root.pl-prefs :is(input:not([type=checkbox]),select) {width:100%; user-select:text}
.pl-root.pl-prefs button {
  appearance:none; display:inline-flex; flex:0 0 auto; align-items:center;
  justify-content:center; padding-inline:12px; background-image:none;
  text-transform:none; letter-spacing:normal; text-shadow:none;
}
.pl-root.pl-prefs button.pl-primary {background:#1263c7; color:white; border-color:transparent}
.pl-root.pl-prefs button.pl-primary:hover:enabled {background:#114e9e}
.pl-root.pl-prefs .pl-settings-nav {display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pl-root.pl-prefs .pl-settings-nav > button {background:var(--pl-subtle);border:0;color:var(--pl-accent)}
.pl-root.pl-prefs .pl-settings-nav .pl-tabs {flex:1 1 auto;flex-wrap:wrap;row-gap:4px}
.pl-root.pl-prefs .pl-search {padding:16px 0}
.pl-root.pl-prefs .pl-search fieldset {margin:12px 0;min-width:0;padding:0;border:0;display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr))}
.pl-root.pl-prefs .pl-provider {display:grid;gap:10px;border:1px solid var(--pl-border);border-radius:12px;padding:14px;min-width:0}
.pl-root.pl-prefs .pl-provider.pl-selected {border-color:var(--pl-accent);background:var(--pl-subtle)}
.pl-root.pl-prefs .pl-selected .pl-meta {color:var(--pl-accent)}
.pl-root.pl-prefs :is(button.pl-remove,button.pl-quiet) {
  color:var(--pl-muted); border-color:transparent; padding-inline:6px; background-color:transparent;
}
.pl-root.pl-prefs button.pl-remove:hover:enabled {color:var(--pl-danger)}
.pl-root.pl-prefs .pl-model-actions .pl-quiet {margin-inline-start:auto}
.pl-root.pl-prefs input[type=checkbox] {
  appearance:auto; flex:0 0 16px!important; width:16px; height:16px; min-height:0;
  accent-color:var(--pl-accent); padding:0; margin:0; cursor:pointer;
}
.pl-root.pl-prefs .pl-meta {font-size:12px; color:var(--pl-muted)}
.pl-root.pl-prefs .pl-translation {grid-column:1/-1;display:grid;grid-template-columns:subgrid;align-items:start;row-gap:12px;padding-block:5px 12px;border-bottom:1px solid var(--pl-border)}
.pl-root.pl-prefs .pl-translation>label {padding-block:7px}
.pl-root.pl-prefs .pl-translation>div {min-width:0;display:grid;gap:5px}
.pl-root.pl-prefs .pl-translation .pl-meta {line-height:1.5;overflow-wrap:anywhere}
.pl-root.pl-prefs .pl-error {color:var(--pl-danger)}
.pl-root.pl-prefs .pl-risk {color:var(--pl-risk)}
.pl-root.pl-prefs :is([role=status],.pl-risk):empty {display:none}
.pl-root.pl-prefs :is([role=status],.pl-risk):not(:empty),
.pl-root.pl-prefs .pl-test-hint {margin-top:8px}
.pl-root.pl-prefs .pl-row {
  display:flex; flex-flow:row wrap; align-items:center; gap:8px; margin:0;
}
.pl-root.pl-prefs .pl-row :is(select,input:not([type=checkbox])) {flex:1 1 100px; width:0}
.pl-root.pl-prefs .pl-row strong {flex:1; font-size:14px}
.pl-root.pl-prefs fieldset > .pl-row + .pl-meta:last-child {margin-top:6px}
.pl-root.pl-prefs .pl-panel > .pl-row {margin-top:8px}
.pl-root.pl-prefs .pl-section {border-top:1px solid var(--pl-border); margin-top:16px; padding-top:16px}
.pl-root.pl-prefs .pl-tabs {
  display:flex; align-items:center; gap:20px; max-width:100%; overflow-x:auto;
  border-bottom:1px solid var(--pl-border);
}
.pl-root.pl-prefs .pl-tabs button {
  color:var(--pl-muted); border:0; border-radius:0; background:none; height:34px;
  padding:0 2px; border-bottom:2px solid transparent;
}
.pl-root.pl-prefs .pl-tabs button[aria-selected=true] {
  color:inherit; font-weight:600; border-bottom-color:var(--pl-accent);
}
.pl-root.pl-prefs .pl-form {
  display:grid; grid-template-columns:72px minmax(0,1fr); gap:12px;
  align-items:start; margin-block:16px;
}
.pl-root.pl-prefs .pl-form > :is(label:not(.pl-toggle),.pl-label) {line-height:33px}
.pl-root.pl-prefs .pl-form > div {min-width:0}
.pl-root.pl-prefs .pl-switches {
  display:grid; grid-template-columns:repeat(auto-fit,minmax(80px,1fr)); gap:6px 16px; max-width:390px;
}
.pl-root.pl-prefs .pl-toggle {
  display:inline-flex; gap:8px; align-items:center; cursor:pointer; min-height:33px;
}
.pl-root.pl-prefs .pl-key-management {
  display:flex; align-items:center; flex-wrap:wrap; gap:4px 36px;
  padding-block:8px; border-top:1px solid var(--pl-border);
  color:var(--pl-muted); font-size:12px;
}
.pl-root.pl-prefs .pl-results {
  max-height:164px; overflow:auto; margin-top:6px; overscroll-behavior:contain;
  border:1px solid var(--pl-border); border-radius:6px;
}
.pl-root.pl-prefs .pl-results .pl-choice {
  display:flex; width:100%; height:auto; border:0; border-radius:0; gap:8px;
  justify-content:space-between; text-align:start; white-space:normal; padding:6px 9px;
}
.pl-root.pl-prefs .pl-choice .pl-meta {flex:none; max-width:48%}
.pl-root.pl-prefs .pl-choice[aria-selected=true] {background:var(--pl-subtle); color:var(--pl-accent)}
.pl-root.pl-prefs .pl-prices {
  display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin-block:12px;
}
.pl-root.pl-prefs .pl-prices input {display:block; margin-top:4px}
.pl-root.pl-prefs .pl-meta + .pl-row {margin-top:10px}
.pl-root.pl-prefs .pl-total {font-size:13px; color:inherit; margin-bottom:16px}
.pl-root.pl-prefs .pl-rounds {max-height:260px; overflow:auto; font-variant-numeric:tabular-nums}
.pl-root.pl-prefs .pl-rounds > div {border-bottom:1px solid var(--pl-border); padding-block:8px}
.pl-root.pl-prefs .pl-prefs-layout{display:grid;grid-template-columns:124px minmax(0,1fr);gap:20px;align-items:start}
.pl-prefs-layout>div{min-width:0}
.pl-root.pl-prefs .pl-settings-nav{padding:12px 0;position:sticky;top:0}
.pl-root.pl-prefs .pl-settings-nav .pl-tabs{display:grid;border:0;gap:3px}
.pl-root.pl-prefs .pl-tabs button[role=tab]{justify-content:start;border:0;padding:6px 12px;border-radius:6px}
.pl-root.pl-prefs .pl-tabs button[aria-selected=true]{background:var(--pl-subtle);color:var(--pl-accent)}
.pl-root.pl-prefs .pl-nav-picker{display:none}
.pl-root.pl-prefs .pl-command-items{margin:10px 0;max-height:320px;overflow:auto}
.pl-root.pl-prefs .pl-command-items .pl-row{gap:4px;padding-block:6px;border-bottom:1px solid var(--pl-border)}
.pl-root.pl-prefs .pl-command-items button{border:0;padding-inline:4px;font-size:12px;height:28px;min-height:28px}
.pl-root.pl-prefs #pl-panel-commands textarea{margin-top:10px;resize:vertical;max-height:240px}
.pl-root.pl-prefs :is(#pl-panel-commands,#pl-panel-reading) .pl-row{margin-block:8px}
.pl-root.pl-prefs h3{font-size:14px;margin:0 0 12px}
@container paperlens (max-width:620px){
 .pl-root.pl-prefs .pl-prefs-layout{display:block}
 .pl-root.pl-prefs .pl-settings-nav{position:static;padding:0}
 .pl-root.pl-prefs .pl-settings-nav .pl-tabs{display:none}
 .pl-root.pl-prefs .pl-nav-picker{display:block}
}
@container paperlens (max-width:440px) {
  .pl-root.pl-prefs .pl-tabs {gap:12px}
  .pl-root.pl-prefs .pl-tabs button {font-size:12px; padding-inline:0}
  .pl-root.pl-prefs .pl-form {grid-template-columns:minmax(0,1fr); gap:4px}
  .pl-root.pl-prefs .pl-form > :is(label:not(.pl-toggle),.pl-label) {line-height:1.5}
  .pl-root.pl-prefs .pl-form > div {margin-bottom:8px}
  .pl-root.pl-prefs .pl-model-actions button {padding-inline:8px}
  .pl-root.pl-prefs .pl-model-actions .pl-quiet {padding-inline:2px}
  .pl-root.pl-prefs .pl-dav {--dav-label:0px}
  .pl-root.pl-prefs .pl-dav :is(.pl-dav-field,.pl-dav-target) {grid-template-columns:minmax(0,1fr); gap:4px}
  .pl-root.pl-prefs .pl-prices {grid-template-columns:minmax(0,1fr)}
  .pl-root.pl-prefs .pl-switches {column-gap:10px}
}
`;

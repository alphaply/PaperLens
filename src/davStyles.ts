export const davStyles = `
.pl-root .pl-dav {
  --dav-label: 84px;
  min-width:0; max-width:680px; margin-inline:auto; padding-block:4px 10px;
  font:13px/1.55 system-ui,sans-serif;
}
.pl-root .pl-dav h3 {margin:0 0 3px; font:600 15px/1.5 system-ui,sans-serif}
.pl-root .pl-dav fieldset {min-width:0; padding:0; margin:14px 0 0; border:0}
.pl-root .pl-dav .pl-meta {font-size:12px}
.pl-root .pl-dav .pl-dav-field, .pl-root .pl-dav .pl-dav-target {
  display:grid; grid-template-columns:var(--dav-label) minmax(0,1fr);
  align-items:center; margin-block:9px;
}
.pl-root .pl-dav .pl-dav-field input {width:100%; min-height:32px; padding:5px 9px; font-size:13px}
.pl-root .pl-dav .pl-dav-check {
  display:flex; gap:7px; align-items:center; cursor:pointer; font-size:12px;
}
.pl-root .pl-dav input[type=checkbox] {
  flex:none; width:15px; height:15px; min-height:0; padding:0; accent-color:var(--pl-accent);
}
.pl-root .pl-dav .pl-row {gap:8px; margin-block:10px 0}
.pl-root .pl-dav .pl-dav-remember, .pl-root .pl-dav .pl-dav-connection {margin-inline-start:var(--dav-label)}
.pl-root .pl-dav button {font-size:13px; padding:5px 11px; min-height:31px; border-radius:6px}
.pl-root .pl-dav .pl-dav-target {border-top:1px solid var(--pl-border); margin-top:16px; padding-top:14px}
.pl-root .pl-dav [role=status]:not(:empty), .pl-root .pl-dav details .pl-meta {margin-block:8px}
.pl-root .pl-dav .pl-dav-review:not(:empty) {display:grid; gap:8px; margin-top:10px; min-width:0}
.pl-root .pl-dav .pl-dav-review .pl-row {margin:0}
.pl-root .pl-dav details {margin-top:16px; font-size:12px}
`;

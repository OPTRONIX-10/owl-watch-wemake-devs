/** The page's one stylesheet. No fonts, images or anything else from outside. */
export const STYLE = `
:root{--night:#1d2b5c;--yellow:#f4bc1c;--red:#b8281a;--cream:#fbf2dc;--ink:#161320}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--night);color:var(--ink);font:16px/1.4 'Comic Sans MS','Comic Neue','Trebuchet MS',sans-serif;padding:14px;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{max-width:1100px;margin:0 auto;display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:12px}
.panel{grid-column:span 12;background:var(--cream) radial-gradient(rgba(22,19,32,.13) 1.2px,transparent 1.6px) 0 0/8px 8px;border:4px solid var(--ink);box-shadow:5px 5px 0 var(--ink);padding:12px}
.w7{grid-column:span 7}.w5{grid-column:span 5}
h1,h2,.sfx{font-family:Impact,'Arial Black',sans-serif;font-weight:400;letter-spacing:1px;line-height:1.05}
h1{font-size:clamp(44px,9vw,104px);color:var(--yellow);-webkit-text-stroke:3px var(--ink);text-shadow:5px 5px 0 var(--ink)}
h2{font-size:25px;margin-bottom:6px}
.masthead{background:var(--night) radial-gradient(rgba(251,242,220,.35) 1px,transparent 1.5px) 0 0/22px 22px;color:var(--cream);display:flex;gap:14px;align-items:center}
.sky{width:320px;min-width:0;flex:0 1 auto}.masthead .grow{flex:1 0 min(410px,58%)}
.grow{flex:1;min-width:0}
.result{background:var(--cream);color:var(--ink);border:3px solid var(--ink);padding:8px 10px;font-size:19px;font-weight:700;margin-top:8px}
.when{font-weight:700}
.scene{display:flex;align-items:flex-end;justify-content:space-between;gap:8px;margin-bottom:8px}
.owl{width:92px;flex:none}.villain{width:230px;min-width:0;flex:0 1 auto}
.act{justify-content:center}.reacting{transform:rotate(-9deg)}
.masthead .bubble{color:var(--ink)}
.bubble{position:relative;background:#fff;border:3px solid var(--ink);border-radius:18px;padding:8px 12px;font-weight:700;margin:0 0 10px}
.bubble:after{content:'';position:absolute;left:26px;bottom:-11px;width:14px;height:14px;background:#fff;border:solid var(--ink);border-width:0 3px 3px 0;transform:rotate(45deg)}
.scene .bubble{flex:1;align-self:center;margin:0}.scene .bubble:after{display:none}
.panel p{margin-top:6px}
.stamp{display:inline-block;font-family:Impact,'Arial Black',sans-serif;font-size:21px;border:4px double currentColor;background:#fff;padding:2px 10px;transform:rotate(-4deg);color:var(--red)}
.passed{color:#14603a}
a{color:var(--night);font-weight:700}
.sfx{font-size:64px;color:var(--yellow);-webkit-text-stroke:3px var(--ink);transform:rotate(-5deg)}
.panel .boom{width:max-content;max-width:100%;margin:6px auto 12px;padding:0 8px;font-size:52px;text-shadow:4px 4px 0 var(--ink)}
.krak{background-color:var(--red);color:#fff}.krak .bubble{color:var(--ink)}
.wrong{border-color:var(--red)}
ul,ol{padding-left:22px}li{margin-top:5px}
.strip{width:100%;height:46px;display:block;margin:4px 0}
.small{grid-column:span 12;color:var(--cream);font-size:15px}
@media (max-width:700px){body{padding:8px}main{gap:10px}.w7,.w5{grid-column:span 12}.masthead{flex-direction:column;align-items:stretch}.masthead .grow{flex:none}.sky{width:100%;max-width:340px;align-self:center}.owl{width:72px}.villain{width:200px}.boom{font-size:44px}}
@page{size:A4;margin:6mm}
@media print{body{padding:0;zoom:.56;background:#fff}main{max-width:none;width:1200px;gap:8px}.small{color:var(--ink)}.panel{box-shadow:none;break-inside:avoid;padding:8px 12px}.w7{grid-column:span 7}.w5{grid-column:span 5}.w3{grid-column:span 6}.villain{width:136px}.owl{width:72px}.sky{width:260px}.panel .boom{font-size:34px;margin:0 auto 4px}}
`;

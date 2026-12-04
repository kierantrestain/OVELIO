// Classes the OVELIO 3.0 page sections add to the kit (`ovp-x-`). Kept apart from ./sections so the kit can append
// them without an import cycle.
import type { Theme } from './kit';

/** Extra kit classes the 3.0 sections use (`ovp-x-`); appended to every template's stylesheet. */
export function sectionCss(t: Theme): string {
  const r = t.radius;
  return `/* ovelio-sections-3 */
.ovp-btn{box-sizing:border-box;max-width:100%;}
.ovp-nav-links a.ovp-btn{color:${t.accentInk};opacity:1;}.ovp-nav-links a.ovp-btn-ghost{color:inherit;}
.ovp-dark .ovp-small{color:${t.bg};opacity:0.8;}
.ovp-x-rev>:first-child{order:2;}.ovp-x-rev>:last-child{order:1;}
.ovp-x-center{text-align:center;}.ovp-x-center .ovp-icon{margin-left:auto;margin-right:auto;}
.ovp-x-inline-center{display:inline-flex;margin-left:auto;margin-right:auto;text-align:left;}
.ovp-x-justify{display:flex;justify-content:center;margin-top:28px;}
.ovp-x-narrow{max-width:560px;margin-left:auto;margin-right:auto;}
.ovp-x-narrow-lg{max-width:760px;margin-left:auto;margin-right:auto;}
.ovp-x-wide-media{margin-top:48px;border-radius:${r + 6}px;overflow:hidden;}
.ovp-x-overlay{position:relative;overflow:hidden;}
.ovp-x-overlay-art{position:absolute;top:0;left:0;right:0;bottom:0;}
.ovp-x-overlay-art img{width:100%;height:100%;object-fit:cover;border-radius:0;}
.ovp-x-overlay-copy{position:relative;padding-top:64px;padding-bottom:24px;}
.ovp-x-panel{max-width:560px;background-color:${t.surface};color:${t.ink};border-radius:${r + 6}px;padding:36px;box-shadow:0 24px 60px rgba(15,23,42,0.16);}
.ovp-x-panel .ovp-lead{color:${t.muted};}
.ovp-x-banner{padding-top:48px;padding-bottom:72px;}
.ovp-x-hero-left{max-width:760px;padding-top:56px;}
.ovp-x-hero-cards{margin-top:48px;}
.ovp-x-minimal .ovp-wrap{padding-top:56px;}
.ovp-x-display{font-size:clamp(2.6rem, 6vw, 5rem);max-width:15ch;}
.ovp-x-cols-2{display:grid;grid-template-columns:1fr 1fr;gap:32px;align-items:start;}
.ovp-x-video-ph{display:flex;flex-direction:column;align-items:center;justify-content:center;padding-top:0;min-height:260px;background-color:${t.ink};color:${t.bg};}
.ovp-x-play{width:72px;height:72px;border-radius:999px;background-color:${t.accent};color:${t.accentInk};display:flex;align-items:center;justify-content:center;font-size:26px;}
.ovp-x-video-note{font-size:14px;opacity:0.8;margin:14px 16px 0 16px;text-align:center;}
.ovp-x-nav-center{display:flex;flex-direction:column;align-items:center;gap:12px;padding-top:24px;padding-bottom:16px;}
.ovp-x-nav-row{display:flex;flex-wrap:wrap;gap:24px;font-size:15px;}.ovp-x-nav-row a{color:inherit;text-decoration:none;}
.ovp-x-topbar{background-color:${t.ink};color:${t.bg};font-size:14px;}
.ovp-x-topbar-inner{display:flex;justify-content:flex-end;gap:24px;padding-top:8px;padding-bottom:8px;}
.ovp-x-bar{background-color:${t.accent};color:${t.accentInk};font-size:15px;text-align:center;padding:10px 0;}.ovp-x-bar a{color:inherit;font-weight:700;}
.ovp-x-head-left{margin-bottom:24px;}
.ovp-x-icon-list{list-style:none;margin:0;padding:0;display:grid;gap:20px;}.ovp-x-icon-list li{display:grid;grid-template-columns:56px 1fr;gap:12px;align-items:start;}.ovp-x-icon-list .ovp-icon{margin-bottom:0;}
.ovp-x-num{display:inline-block;font-family:${t.headingFont};font-size:28px;font-weight:800;color:${t.accent};margin-bottom:8px;}
.ovp-x-zig+.ovp-x-zig{margin-top:72px;}
.ovp-x-card-link{display:block;text-decoration:none;}.ovp-x-card-link .ovp-img{margin-bottom:16px;}
.ovp-x-more{font-weight:700;color:${t.accent};}
.ovp-x-card-lg .ovp-img{margin-bottom:18px;}
.ovp-x-bento{display:grid;grid-template-columns:2fr 1fr;grid-template-rows:auto auto;gap:24px;}.ovp-x-bento-main{grid-row:span 2;}.ovp-x-bento-main .ovp-img{margin-bottom:16px;}
.ovp-x-sidehead{display:grid;grid-template-columns:minmax(0, 1fr) minmax(0, 2fr);gap:48px;align-items:start;}
.ovp-x-package{display:flex;flex-direction:column;}.ovp-x-package .ovp-btn{margin-top:auto;}
.ovp-x-rule-list{list-style:none;margin:0;padding:0;}.ovp-x-rule-list li{display:grid;gap:4px;padding:16px 0;border-bottom:1px solid ${t.border};}.ovp-x-rule-list li span{color:${t.muted};}
.ovp-x-strip{padding-top:28px;padding-bottom:28px;}.ovp-x-strip-inner{display:flex;flex-wrap:wrap;justify-content:space-between;gap:16px;}.ovp-x-strip-item{display:flex;align-items:center;gap:10px;font-weight:700;}.ovp-x-strip-item .ovp-icon{margin-bottom:0;width:40px;height:40px;}
.ovp-x-media-wide .ovp-img{border-radius:0;}
.ovp-x-figure{margin:0;display:grid;gap:10px;}
.ovp-x-gallery{display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:16px;}
.ovp-x-bigquote{margin:0 auto;max-width:860px;text-align:center;}.ovp-x-bigquote blockquote{margin:0 0 20px 0;}
.ovp-x-quote-lg{font-size:22px;}
.ovp-x-scroll-row{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(280px, 1fr);gap:20px;overflow-x:auto;padding-bottom:8px;}
.ovp-x-single-plan{display:grid;grid-template-columns:2fr 1fr;gap:32px;align-items:center;max-width:920px;margin:0 auto;}
.ovp-x-table-wrap{overflow-x:auto;}
.ovp-x-table{width:100%;border-collapse:collapse;background-color:${t.surface};border:1px solid ${t.border};border-radius:${r}px;}
.ovp-x-table th,.ovp-x-table td{padding:14px 18px;border-bottom:1px solid ${t.border};text-align:left;}
.ovp-x-table thead th{background-color:${t.alt};font-size:15px;}
.ovp-x-menu{list-style:none;margin:0;padding:0;display:grid;gap:14px;}.ovp-x-menu li{display:flex;align-items:baseline;gap:12px;}
.ovp-x-dots{flex:1;border-bottom:1px dotted ${t.border};min-width:24px;}
.ovp-x-rule{border:0;border-top:1px solid ${t.border};margin:16px auto;width:60px;}
.ovp-x-cta-split{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:24px;}
.ovp-x-inline-cta{background-color:${t.accentSoft};padding-top:24px;padding-bottom:24px;}
.ovp-x-inline-inner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:20px;}
.ovp-x-compact-form{padding-top:48px;padding-bottom:48px;background-color:${t.alt};}
.ovp-x-form-wide{flex:1 1 360px;max-width:560px;}
.ovp-x-hours{border-collapse:collapse;width:100%;}.ovp-x-hours th,.ovp-x-hours td{padding:10px 0;border-bottom:1px solid ${t.border};text-align:left;}.ovp-x-hours td{text-align:right;}
.ovp-x-footer-cols{display:grid;grid-template-columns:repeat(4, minmax(0, 1fr));gap:24px;}.ovp-x-footer-cols>div{display:grid;gap:8px;align-content:start;}.ovp-x-footer-cols a{margin-left:0;}
.ovp-x-dark-box{background-color:${t.ink};color:${t.bg};border-radius:${r + 4}px;padding:24px 24px 0 24px;}
.ovp-x-timeline{list-style:none;margin:0;padding:0 0 0 24px;border-left:2px solid ${t.accentSoft};display:grid;gap:24px;}.ovp-x-timeline li{position:relative;}.ovp-x-timeline li::before{content:"";position:absolute;left:-31px;top:6px;width:12px;height:12px;border-radius:999px;background-color:${t.accent};}
.ovp-x-divided>div+div{border-left:1px solid ${t.border};}
.ovp-x-inside{display:grid;grid-template-columns:48px 1fr;gap:14px;align-items:start;}.ovp-x-inside .ovp-icon{margin-bottom:0;}
.ovp-x-magnet-banner{display:grid;grid-template-columns:1fr 2fr;gap:40px;align-items:center;background-color:${t.accentSoft};border-radius:${r + 8}px;padding:40px;}
.ovp-x-steps-line{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:24px;position:relative;}.ovp-x-steps-line li{position:relative;padding-top:28px;border-top:2px solid ${t.accentSoft};}
.ovp-x-dot{position:absolute;top:-8px;left:0;width:14px;height:14px;border-radius:999px;background-color:${t.accent};}
.ovp-x-logo-box{display:flex;align-items:center;justify-content:center;min-height:56px;min-width:120px;border:1px dashed ${t.border};border-radius:${r}px;font-size:14px;color:${t.muted};}
.ovp-x-badges{display:flex;flex-wrap:wrap;justify-content:center;gap:12px;}.ovp-x-badge{display:inline-block;padding:10px 18px;border:1px solid ${t.border};border-radius:999px;background-color:${t.surface};font-weight:600;}
.ovp-x-jobs{list-style:none;margin:0;padding:0;display:grid;gap:12px;}.ovp-x-jobs li{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:16px;padding:20px 24px;background-color:${t.surface};border:1px solid ${t.border};border-radius:${r}px;}
.ovp-x-listing{display:grid;grid-template-columns:120px 1fr;gap:16px;align-items:center;}
.ovp-x-callouts{display:grid;grid-template-columns:1fr 1.2fr 1fr;gap:32px;align-items:center;}
.ovp-x-syllabus{margin:0;padding-left:22px;display:grid;gap:14px;}.ovp-x-syllabus li{display:grid;gap:2px;}
.ovp-x-detail-rows details{border-bottom:1px solid ${t.border};padding:14px 0;}.ovp-x-detail-rows summary{display:flex;align-items:center;gap:14px;cursor:pointer;font-weight:700;list-style:none;}.ovp-x-detail-rows summary .ovp-icon{margin-bottom:0;width:40px;height:40px;}.ovp-x-detail-rows details p{margin:10px 0 0 54px;}
.ovp-x-masonry{column-count:2;column-gap:24px;}.ovp-x-masonry-item{break-inside:avoid;margin:0 0 24px 0;}
.ovp-x-cta-image{display:grid;grid-template-columns:1fr 1fr;align-items:center;background-color:${t.accentSoft};border-radius:${r + 8}px;overflow:hidden;}.ovp-x-cta-image-copy{padding:40px;}.ovp-x-cta-image .ovp-img{border-radius:0;height:100%;}
.ovp-x-hero-figure{font-family:${t.headingFont};font-size:clamp(3rem, 9vw, 6rem);font-weight:800;line-height:1;color:${t.accent};margin-bottom:16px;}
.ovp-x-mosaic{display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:16px;}.ovp-x-mosaic-0{grid-row:span 2;}.ovp-x-mosaic-0 .ovp-img{height:100%;}
.ovp-x-cross{list-style:none;margin:0;padding:0;display:grid;gap:10px;color:${t.muted};}.ovp-x-cross li::before{content:"✕";margin-right:10px;}
.ovp-x-card-accent{border-color:${t.accent};box-shadow:0 0 0 2px ${t.accentSoft};}
.ovp-x-map{display:flex;align-items:center;justify-content:center;min-height:260px;background-color:${t.alt};border:1px dashed ${t.border};border-radius:${r}px;color:${t.muted};padding:16px;text-align:center;}
.ovp-x-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}
@media (max-width: 992px){.ovp-x-sidehead{grid-template-columns:1fr;gap:24px;}.ovp-x-bento{grid-template-columns:1fr;}.ovp-x-bento-main{grid-row:auto;}.ovp-x-single-plan{grid-template-columns:1fr;}.ovp-x-footer-cols{grid-template-columns:1fr 1fr;}.ovp-x-callouts{grid-template-columns:1fr;}.ovp-x-magnet-banner{grid-template-columns:1fr;}.ovp-x-gallery{grid-template-columns:repeat(2, minmax(0, 1fr));}.ovp-x-rev>:first-child{order:0;}.ovp-x-rev>:last-child{order:0;}.ovp-x-cta-image{grid-template-columns:1fr;}.ovp-x-mosaic{grid-template-columns:repeat(2, minmax(0, 1fr));}}
@media (max-width: 480px){.ovp-x-cols-2{grid-template-columns:1fr;}.ovp-x-steps-line{grid-template-columns:1fr;}.ovp-x-footer-cols{grid-template-columns:1fr;}.ovp-x-divided>div+div{border-left:0;}.ovp-x-panel{padding:24px;}.ovp-x-magnet-banner{padding:24px;}.ovp-x-listing{grid-template-columns:1fr;}.ovp-x-topbar-inner{justify-content:center;flex-wrap:wrap;}.ovp-x-masonry{column-count:1;}.ovp-x-cta-image-copy{padding:24px;}.ovp-x-mosaic{grid-template-columns:1fr;}.ovp-x-mosaic-0{grid-row:auto;}.ovp-x-detail-rows details p{margin-left:0;}}
`;
}

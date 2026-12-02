import type { Artifact, Env, TikTokAccount } from '../types';
import type { Handler } from '../automations/registry';
import type { openSlideRenderer, closeSlideRenderer } from './slide-renderer';
import type { uploadMedia, publicMediaUrl } from './storage';
import type { reviewFinalCarousel, visualReviewVersion } from './creative-visual-review';
import type { completeJson } from './ai';
import { MANAGED_BRANDS, publicRelease } from './managed-brands';
export const BRAND_RENDERER='four-brand-relatable-story-v9';
type Brand='lifescore'|'reclaim';
const plans = {
 lifescore: [
  ['You did not ruin your week. Tuesday happened.','A messy day is still useful context.',['At 9pm, remembering every plan you missed can make you want to stop tracking altogether.','LifeScore keeps sleep, movement, focus, nutrition and check-ins in the same picture.','Tomorrow only needs one honest next step.']],
  ['The 11:48pm habit tracker problem','The day is almost over, so it feels pointless to open it.',['A missed log can feel like a failed day. It is neither.','Seeing the whole day makes it easier to choose one thing for tomorrow.','LifeScore turns the check-in into a picture, not a verdict.']],
  ['Your routine did not disappear. Your week got busy.','A record should make a busy week easier to read.',['The walk, water and early night are easy to forget when one plan slips.','A five-part daily view keeps the context together.','Use the picture to decide what is realistic next.']],
  ['A rest day is not an empty day','Recovery belongs in the picture too.',['Some days have less training and more sleep, food, focus or simply rest.','A useful score does not need a perfect streak to show a real day.','Log what happened; let tomorrow be tomorrow.']],
  ['When one bad day makes you question the whole routine','Look for the pattern before making a new plan.',['One day is noisy. A few honest check-ins show what is actually repeating.','LifeScore keeps the five areas together so one habit does not tell the whole story.','Choose one small change after you can see the week.']],
 ],
 reclaim: [
  ['You do not need a perfect reason to need a next step','Sometimes the moment is enough.',['It can be late, quiet and harder than you expected. You do not need to explain it perfectly first.','A small tool can give you something to do before you decide what comes next.','Reclaim keeps private options within reach.']],
  ['The urge does not wait for a better time','You deserve a plan that is easy to find in the moment.',['When it is 11:48pm, a big promise for tomorrow can feel very far away.','Start with one private tool: breathing, grounding, movement or a short reflection.','Choose the next few minutes on your terms.']],
  ['You do not have to solve everything tonight','A next step can be smaller than a full restart.',['Name the moment. Open a tool. Take a breath. Message someone you trust if that is right for you.','Reclaim is a private place to find an option, not a score to defend.','Keep one next step close.']],
  ['The thought that makes a difficult moment louder','I should have handled this better.',['That thought does not have to decide the next action.','A grounding or breathing tool can make room for a more deliberate choice.','Reclaim offers private tools, without promising a perfect outcome.']],
  ['When you want support but do not know what to say','Start with a tool while you find the words.',['You can take one quiet minute before deciding whether to reach out.','Use a breathing, grounding or ride-the-wave option at your own pace.','Keep the next step private, simple and yours.']],
  ['When the urge feels louder than the plan','A pause still counts as a next step.',['It could be scrolling, drinking, betting, or something you keep private. You do not need to label everything perfectly to pause.','Open one private tool: breathing, grounding, movement or a short reflection.','Choose what helps for the next few minutes.']],
 ],
} as const;
const truth={lifescore:'LifeScore tracks sleep, movement, focus, nutrition and check-ins. Gamified score is not a medical measure. Only the actual pictured example Today’s Picture card is evidence.',reclaim:'Reclaim contains a coping toolkit with guided breathing, grounding, movement reset and ride-the-wave tools. These are optional tools, not treatments or guarantees. No real recovery records are shown.'};
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function brandSlideHtml(slug:Brand,slide:number,hook:string,deck:string,steps:readonly string[],proof:string,logo:string,cover='') {
 const name=MANAGED_BRANDS[slug].name, accent=slug==='lifescore'?'#25e7a0':'#c6ff4b';
 const crop=slug==='lifescore'?{x:42,y:1540,w:1200,h:640}:{x:40,y:1365,w:700,h:465};
 const proofWidth=slug==='reclaim'?720:820;
 const scale=proofWidth/crop.w;
 const header=`<div class="brand" data-safe><img src="${escape(logo)}" alt=""><span>${name}</span><small>${slide+1} / 3</small></div>`;
 const openingDeck=slug==='reclaim'?'Not a promise. Just one small next step.':deck;
 const content=slide===0?`<div class="cover" aria-hidden="true"><img src="${escape(cover)}" alt=""></div><div class="cover-scrim" aria-hidden="true"></div><div class="signal" aria-hidden="true"><i></i><i></i><i></i></div><p class="kicker" data-safe>IF THIS SOUNDS FAMILIAR</p><h1 data-safe>${escape(hook)}</h1><div class="hook-rule" aria-hidden="true"></div><p class="deck opening-deck" data-safe>${escape(openingDeck)}</p><p class="foot opening-foot" data-safe>Swipe for the thought behind it <span>→</span></p><p class="art-label" data-safe>GENERATED ARTWORK</p>`:slide===1?`<div class="story-index" data-safe><b>01</b><span>ONE MOMENT AT A TIME</span></div><p class="kicker" data-safe>THE QUIET PART</p><h1 class="story-title" data-safe>${escape(steps[0]??'')}</h1><div class="story-card" data-safe><p>${escape(steps[1]??'')}</p></div><p class="foot" data-safe>${escape(steps[2]??'')} <span>→</span></p>`:
 `<h1 class="proof-title" data-safe>${slug==='lifescore'?'See the day.<br>Skip the judgement.':'A toolkit.<br>On your terms.'}</h1><p class="deck" data-safe>${slug==='lifescore'?'Five areas, in one daily check-in.':'Guided breathing, inside Reclaim.'}</p><div class="proof" data-safe style="width:${proofWidth}px;height:${crop.h*scale}px"><img src="${escape(proof)}" style="width:${1284*scale}px;left:${-crop.x*scale}px;top:${-crop.y*scale}px"></div><p class="label" data-safe>APP PREVIEW · EXAMPLE DATA</p><p class="context" data-safe>${slug==='lifescore'?'A picture of your day.<br>Not a measure of your worth.':'Private tools for a next step.<br>No perfect streak required.'}</p><p class="foot" data-safe>Follow @${MANAGED_BRANDS[slug].handle}</p>`;
 return `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;width:1080px;height:1920px;overflow:hidden}body{background:#080d0c;color:#f0f5f2;font-family:Arial,sans-serif;--accent:${accent}}body:before{content:'';position:absolute;inset:0;background:radial-gradient(ellipse at 86% 13%,${accent}24,transparent 32%),linear-gradient(123deg,transparent 0 72%,${accent}0 72.25%,transparent 0 100%);opacity:.82;pointer-events:none}.cover,.cover-scrim{position:absolute;inset:-254px -76px -420px;overflow:hidden;z-index:-2}.cover img{width:100%;height:100%;object-fit:cover}.cover-scrim{z-index:-1;background:linear-gradient(90deg,#080d0ce8 0%,#080d0cae 54%,#080d0c2e 100%),linear-gradient(0deg,#080d0cdd 0%,transparent 58%)}main{position:absolute;left:76px;top:360px;width:820px;min-height:1200px;border-top:2px solid color-mix(in srgb,var(--accent) 70%,transparent);padding-top:34px}.brand{display:flex;align-items:center;gap:18px;font-size:34px;font-weight:700;margin-bottom:68px}.brand img{width:54px;height:54px;object-fit:contain;border-radius:12px}.brand small{margin-left:auto;font-size:24px;color:#98a59e}.kicker{font-size:22px;letter-spacing:3px;color:var(--accent);margin:0 0 30px;font-weight:700}h1{font-size:96px;line-height:1;letter-spacing:-4.5px;margin:0 0 30px;font-weight:800;overflow-wrap:break-word}.deck{font-size:34px;line-height:1.3;color:#b8c7bf;margin:0 0 46px}.hook-rule{width:132px;height:10px;background:var(--accent);margin:32px 0 28px;box-shadow:24px 16px 0 color-mix(in srgb,var(--accent) 24%,transparent)}.opening-deck{font-size:28px;max-width:570px;color:#dce8e1;margin-bottom:26px}.opening-foot{font-size:21px;letter-spacing:.3px;margin-top:32px}.signal{position:absolute;right:0;top:126px;display:flex;gap:9px;align-items:end;height:46px}.signal i{display:block;width:9px;background:var(--accent);border-radius:10px}.signal i:nth-child(1){height:13px}.signal i:nth-child(2){height:28px}.signal i:nth-child(3){height:46px}.story-index{display:flex;align-items:center;gap:18px;margin:0 0 42px;color:var(--accent);font-size:18px;font-weight:800;letter-spacing:2.5px}.story-index b{display:grid;place-items:center;width:68px;height:48px;border:2px solid var(--accent);font-size:24px;letter-spacing:0}.story-title{font-size:76px;line-height:1.02;letter-spacing:-3px;max-width:760px}.story-card{border:1px solid color-mix(in srgb,var(--accent) 55%,transparent);border-left:8px solid var(--accent);padding:38px 38px 42px;margin-top:52px;background:linear-gradient(110deg,color-mix(in srgb,var(--accent) 13%,#080d0c),#080d0c 78%);box-shadow:20px 20px 0 color-mix(in srgb,var(--accent) 12%,transparent)}.story-card p{font-size:45px;line-height:1.16;margin:0;color:#d9e5de}.foot{font-size:27px;line-height:1.25;color:#a6b9ae;margin:60px 0 0}.art-label{position:absolute;bottom:12px;left:0;margin:0;font-size:14px;letter-spacing:1.8px;color:#a6b9ae}.foot span{float:right;color:var(--accent);font-size:40px;line-height:.6}.proof-title{font-size:78px}.proof{width:820px;position:relative;overflow:hidden;border-radius:24px;background:#0b100d}.proof img{position:absolute;max-width:none}.label{font-size:22px;letter-spacing:2px;color:#99b2a2;margin:22px 0}.context{font-size:33px;line-height:1.3;margin:30px 0 0}.proof~.foot{margin-top:30px}</style></head><body><main>${header}${content}</main></body></html>`;
}
export function safeNewBrandHook(hook:unknown):hook is string {
 return typeof hook==='string' && hook.length<=86 && hook.trim().split(/\s+/).length>=3 && hook.trim().split(/\s+/).length<=12
 && !/[<>\n]|\b(cure|guarantee|treat|therapy|quit|detox|withdrawal|diagnos|download|available|proven|percent|always|never|days? sober)\b|\d|%/i.test(hook);
}
type Dependencies={openSlideRenderer:typeof openSlideRenderer;closeSlideRenderer:typeof closeSlideRenderer;uploadMedia:typeof uploadMedia;publicMediaUrl:typeof publicMediaUrl;reviewFinalCarousel:typeof reviewFinalCarousel;visualReviewVersion:typeof visualReviewVersion;completeJson:typeof completeJson};
export function createBrandStudioHandler(d:Dependencies):Handler {return {
 key:'tiktok.brand-studio',name:'LifeScore / Reclaim cloud studio',description:'Creates original useful carousels with genuine product evidence, independent review and verified release gating.',
 async run(ctx){
  const slug=ctx.automation.config.app_slug;if(slug!=='lifescore'&&slug!=='reclaim')throw new Error('Unsupported brand studio');
  const release=await publicRelease(ctx.env,slug);
  const app=await ctx.db.selectOne<{id:string}>('apps',`slug=eq.${slug}&select=id`);
  if(!app)throw new Error('Missing app');
  const accounts=await ctx.db.select<TikTokAccount>('tiktok_accounts',`app_id=eq.${app.id}&status=eq.connected&select=*`);
  const account=accounts.find(a=>a.handle.replace(/^@/,'').toLowerCase()===MANAGED_BRANDS[slug].handle);
  if(!account)throw new Error('Exact connected account missing');
  const recent=await ctx.db.select<Artifact>('artifacts',`app_id=eq.${app.id}&select=*&order=created_at.desc&limit=90`);
  const retry=recent.find(a=>a.photo_urls.length===3 && (a.asset_manifest.production as {renderer?:string})?.renderer===BRAND_RENDERER
    && (a.asset_manifest.visual_review as {blockers?:string[];version?:string})?.blockers?.some(b=>b.startsWith('Visual review unavailable:'))
    && (a.asset_manifest.visual_review as {version?:string}).version!==d.visualReviewVersion(a));
  if(retry){
   const review=await d.reviewFinalCarousel(ctx.env,retry);
   await ctx.db.update('artifacts',`id=eq.${retry.id}&status=eq.draft`,{asset_manifest:{...retry.asset_manifest,visual_review:review},error:review.pass?null:review.blockers.join(' ').slice(0,1800),stage:'review'});
   return {artifact_id:retry.id,rendered:0,review_pass:review.pass,blockers:review.blockers,release};
  }
  // Build a reviewed preview reserve while Apple review is pending, without buying unbounded unused artwork.
  if(recent.filter(a=>a.status==='draft'&&(a.asset_manifest.production as {renderer?:string})?.renderer===BRAND_RENDERER&&(a.asset_manifest.visual_review as {pass?:boolean})?.pass).length>=6)return {held:true,reason:'Six reviewed current-format previews await release / booking',release};
  const sourceKey=slug==='reclaim'?'studio_proof_v2':'studio_proof_v1';
  const source=await ctx.db.selectOne<{id:string;storage_path:string}>('creative_assets',`app_slug=eq.${slug}&asset_key=eq.${sourceKey}&source_kind=eq.owner_upload&select=id,storage_path`);
  const logo=await ctx.db.selectOne<{storage_path:string}>('creative_assets',`app_slug=eq.${slug}&asset_key=eq.brand_logo&source_kind=eq.owner_upload&select=storage_path`);
  const cover=await ctx.db.selectOne<{id:string;storage_path:string;source_url:string|null;licence_note:string|null}>('creative_assets',`app_slug=eq.${slug}&asset_key=eq.calm_cover_evening_v1&source_kind=eq.owner_upload&select=id,storage_path,source_url,licence_note`);
  if(!source||!logo||!cover||!cover.source_url?.startsWith('generated://openai-image/'))throw new Error('First-party proof, official logo, or registered generated cover missing');
  let plan=plans[slug].find(p=>!recent.some(a=>a.hook===p[0]));
  let hook:string;
  if(plan)hook=plan[0];else{
   plan=plans[slug][recent.length%plans[slug].length]!;
   const ideas=await d.completeJson<{ideas:Array<{hook:string}>}>(ctx.env,{system:'Write ONE original useful editorial hook. No medical claims, outcomes, invented facts, app availability or promotional language. Output the required ideas JSON schema.',prompt:JSON.stringify({brand:slug,truth:truth[slug],idea:plan,avoid:recent.map(a=>a.hook),feedback:recent.slice(0,6).map(a=>a.error),requirements:'3–12 words, under 86 characters. Hook must match the specific supplied idea.'}),maxTokens:650});
   hook=ideas.ideas[0]?.hook??'';
   if(!safeNewBrandHook(hook)||recent.some(a=>a.hook?.toLowerCase()===hook.toLowerCase()))throw new Error('No safe, original hook returned; no render purchased');
  }
  const lessons=recent.filter(a=>a.error).slice(0,5).map(a=>({source:'previous_exact_visual_review',feedback:a.error}));
  let a=await ctx.db.insert<Artifact>('artifacts',{app_id:app.id,account_id:account.id,run_id:ctx.runId,status:'draft',stage:'edit',media_type:'photo',hook,caption:slug==='lifescore'?'A record for the day you actually had. LifeScore keeps the context in view.':'One private tool can be easier to find than a perfect answer. Reclaim offers options for the next moment.',hashtags:slug==='lifescore'?['#LifeScore','#RealisticRoutine','#HabitTok']:['#Reclaim','#RecoveryTok','#SelfReflection'],photo_urls:[],is_aigc:true,auto_add_music:true,brand_organic_toggle:true,asset_manifest:{app_slug:slug,format:'wellbeing_story_carousel',feature:sourceKey,requires_owner_review:true,product_truth:truth[slug],release_context:'preview; no availability claims',lessons_to_address:lessons,slides:[{role:'hook',overlay:hook,source_requirement:'generated_original_calm_lifestyle_cover',cover_asset_key:'calm_cover_evening_v1'},{role:'relatable_context',overlay:plan[2][0],source_requirement:'original typography'},{role:'feature_proof',overlay:plan[1],source_requirement:'first_party_ui',app_asset_key:sourceKey}],production:{renderer:BRAND_RENDERER,dimensions:{width:1080,height:1920},feature_asset:{id:source.id,source_kind:'owner_upload',composition:'app_screen'},cover_asset:{id:cover.id,key:'calm_cover_evening_v1',source_kind:'generated_original',source_url:cover.source_url,licence_note:cover.licence_note,composition:'calm_lifestyle_opener'},per_slide_sources:[{kind:'generated_original',source_url:cover.source_url,asset_id:cover.id},{kind:'original_typography'},{kind:'first_party_ui',asset_id:source.id,source_url:d.publicMediaUrl(ctx.env,source.storage_path)}],proof_crop:slug==='lifescore'?{x:42,y:1540,w:1200,h:640}:{x:40,y:1365,w:700,h:465}}}});
  const browser=await d.openSlideRenderer(ctx.env);
  try{
   const page=await browser.newPage();await page.setViewport({width:1080,height:1920,deviceScaleFactor:1});
   const urls:string[]=[];
   for(let i=0;i<3;i++){
    await page.setContent(brandSlideHtml(slug,i,hook,plan[1],plan[2],d.publicMediaUrl(ctx.env,source.storage_path),d.publicMediaUrl(ctx.env,logo.storage_path),d.publicMediaUrl(ctx.env,cover.storage_path)),{waitUntil:'networkidle0',timeout:30000});
    await page.waitForFunction('Array.from(document.images).every(i=>i.complete && i.naturalWidth>0)',{timeout:15000});
    const bad=await page.evaluate("Array.from(document.querySelectorAll('[data-safe]')).map(e=>{const r=e.getBoundingClientRect();return {tag:e.tagName,kind:e.className,x:r.left,y:r.top,right:r.right,bottom:r.bottom,overflow:!e.classList.contains('proof')&&(()=>{const range=document.createRange();range.selectNodeContents(e);const t=range.getBoundingClientRect();return t.left<64||t.right>904||t.top<240||t.bottom>1500;})()};}).filter(r=>r.x<64||r.right>904||r.y<240||r.bottom>1500||r.overflow)") as unknown[];
    if(bad.length)throw new Error('Slide '+(i+1)+' exceeds TikTok safe area: '+JSON.stringify(bad));
    const bytes=await page.screenshot({type:'jpeg',quality:94});const path=`outputs/${slug}/${a.id}/${crypto.randomUUID()}.jpg`;
    await d.uploadMedia(ctx.env,path,bytes,'image/jpeg');urls.push(d.publicMediaUrl(ctx.env,path));
   }
   const [updated]=await ctx.db.update<Artifact>('artifacts',`id=eq.${a.id}`,{photo_urls:urls,thumbnail_url:urls[0],stage:'review'});
   if(!updated)throw new Error('Artifact disappeared');a=updated;
  }catch(error){await ctx.db.update('artifacts',`id=eq.${a!.id}`,{error:error instanceof Error?error.message:'Render failed',stage:'edit'});throw error;}finally{await d.closeSlideRenderer(browser);}
  if(!a!)throw new Error('Rendered artifact disappeared');
  const review=await d.reviewFinalCarousel(ctx.env,a);
  await ctx.db.update('artifacts',`id=eq.${a.id}&status=eq.draft`,{asset_manifest:{...a.asset_manifest,visual_review:review},error:review.pass?null:review.blockers.join(' ').slice(0,1800),stage:'review'});
  return {artifact_id:a.id,rendered:1,review_pass:review.pass,blockers:review.blockers,release};
 }
};}

export const DEADSET_SAFE_AREA = { x: 162, y: 250, width: 756, height: 1180 } as const;
// Safe bounds apply to added copy, not to the photograph or product canvas.
export const DEADSET_PROOF_AREA = { x: 0, y: 0, width: 1080, height: 1920 } as const;

/** Reject landscape/card crops rather than enlarging them until UI disappears. */
export function deadsetSourceFits(width: number, height: number, finished = false): boolean {
  // First-party iPhone captures can be smaller than the final 1080×1920
  // canvas. Their dimensions are not evidence of a crop; aspect ratio is.
  // The renderer uses contain geometry, and final full-size/phone review
  // remains the release gate.
  // 393×852 is a valid first-party phone capture; genuinely low-resolution
  // inputs remain unusable at the final phone-review size.
  if (width < 360 || height < 780) return false;
  const ratio = width / height;
  return finished ? Math.abs(ratio - 9 / 16) < .005 : ratio >= .44 && ratio <= .58;
}

function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#039;');
}

/** Finished, owner-reviewed exports explicitly opt out of all overprinting. */
export function isFinishedSlidePath(path: string): boolean {
  return /^(?:features|outputs)\/finished\//.test(path);
}

export function deadsetSlideHtml(input: {
  imageUrl: string; overlay: string; role: 'hook' | 'feature' | 'editorial'; finished?: boolean; featureKey?: string; body?: string; longform?: boolean;
}): string {
  const { imageUrl, overlay, role, finished, featureKey = 'live_logger', body: editorialBody = '', longform = false } = input;
  if (!finished && (!overlay.trim() || overlay.length > 100)) {
    throw new Error('DEADSET slide copy must contain 1–100 characters; shorten it before rendering.');
  }
  const isHook = role === 'hook';
  const body = finished
    ? `<img class="finished" src="${escape(imageUrl)}" alt="Owner-reviewed finished slide">`
    : isHook
      ? `<img class="hook-photo" src="${escape(imageUrl)}" alt=""><div class="shade"></div><h1 class="hook-copy centered">${escape(overlay)}</h1>`
      : role === 'editorial'
        ? `<img class="hook-photo" src="${escape(imageUrl)}" alt=""><div class="shade editorial-shade"></div><h1 class="hook-copy editorial-copy centered">${escape(overlay)}</h1>${editorialBody ? `<p class="editorial-body centered">${escape(editorialBody)}</p>` : ''}`
        : `<div class="brand-field ${escape(featureKey)}" aria-hidden="true"></div><img class="brand-lockup centered ${escape(featureKey)}" src="https://automations.theojandhyala.workers.dev/brand/deadset-lockup.png" alt="DEADSET — Forge Your Body"><p class="brand-line centered ${escape(featureKey)}">${featureKey === 'workout_plan' ? 'PLAN. TRAIN. REPEAT.' : featureKey === 'progression_board' ? 'SEE THE WORK ADD UP.' : featureKey === 'muscle_diagram' ? 'KNOW WHAT YOU TRAIN.' : 'TRAIN. TRACK. PROVE IT.'}</p><h1 class="proof-reaction centered ${escape(featureKey)}">${escape(overlay)}</h1><div class="proof-screen ${escape(featureKey)}"><img src="${escape(imageUrl)}" alt="Actual DEADSET app, example screen"></div>${longform ? `<img class="app-store" src="https://developer.apple.com/assets/elements/badges/download-on-the-app-store.svg" alt="Download on the App Store">` : ''}`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:TikTokSans;src:url(https://automations.theojandhyala.workers.dev/media/features/fonts/TikTokSans.ttf) format("truetype");font-weight:400 800;font-display:block}@font-face{font-family:DeadsetDisplay;src:url(https://fonts.gstatic.com/s/oswald/v57/TK3_WkUHHAIjg75cFRf3bXL8LICs1xZogUE.ttf);font-weight:700;font-display:block}*{box-sizing:border-box}html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#08090b;color:#fff;font-family:TikTokSans,Arial,Helvetica,sans-serif}
.finished{display:block;width:1080px;height:1920px;object-fit:cover}
.hook-photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 43%;background:#08090b}
.shade{position:absolute;inset:0;background:linear-gradient(180deg,#0001,transparent 50%)}.editorial-shade{background:linear-gradient(180deg,#0007 0%,#0002 45%,#000b 100%)}
.editorial-copy{top:405px;font-size:56px}.editorial-body{position:absolute;left:162px;top:615px;width:756px;margin:0;color:#fff;font-size:32px;font-weight:600;line-height:1.25;text-align:center;text-shadow:0 2px 6px #000}.hook-copy{position:absolute;left:162px;top:350px;width:756px;max-height:500px;margin:0;font-size:60px;font-weight:600;line-height:1.14;text-align:center;text-shadow:0 3px 7px #000;-webkit-text-stroke:5px #000;paint-order:stroke fill;overflow-wrap:break-word}
.brand-field{position:absolute;inset:0;background:radial-gradient(ellipse 80% 18% at 50% 19%,#e6322238,transparent 70%),linear-gradient(180deg,#08090b 0%,#111012 28%,#08090b 54%)}
.brand-field::after{content:"";position:absolute;left:0;right:0;top:468px;height:2px;background:linear-gradient(90deg,transparent,#e63222 18%,#e63222 82%,transparent);opacity:.85}
.brand-lockup{position:absolute;left:345px;top:250px;width:390px;height:auto}
.brand-line{position:absolute;left:162px;top:430px;width:756px;margin:0;text-align:center;font-size:25px;font-weight:700;letter-spacing:4px;line-height:1.1;color:#f4f2ed}
.proof-reaction{position:absolute;left:162px;top:475px;width:756px;margin:0;text-align:center;font-size:44px;font-weight:650;line-height:1.1;color:#fff;text-shadow:0 3px 7px #000;-webkit-text-stroke:5px #000;paint-order:stroke fill;overflow-wrap:break-word}
.proof-screen{position:absolute;left:161px;top:560px;width:758px;height:1348px;overflow:hidden;background:#000;box-shadow:0 0 0 2px #e6322266,0 28px 58px #000a}
.proof-screen img{display:block;width:100%;height:100%;object-fit:contain;object-position:center;background:#000}.app-store{position:absolute;right:162px;top:1700px;width:292px;height:auto}
.brand-field.progression_board{background:radial-gradient(ellipse 68% 24% at 50% 17%,#e6322255,transparent 69%),linear-gradient(145deg,#161013 0%,#08090b 53%,#28100f 100%)}.brand-field.progression_board::after{top:510px;background:linear-gradient(90deg,transparent,#f05b4b 12%,#e63222 88%,transparent)}.brand-lockup.progression_board{top:235px;width:350px;left:365px}.brand-line.progression_board{top:420px}.proof-reaction.progression_board{top:480px}.proof-screen.progression_board{top:570px;height:1275px;border-radius:24px;box-shadow:0 0 0 2px #e63222aa,0 20px 50px #000d}
.brand-field.workout_plan{background:linear-gradient(180deg,#e63222 0 10px,#08090b 10px 100%)}.brand-field.workout_plan::after{top:450px;height:1px;background:#e63222}.brand-lockup.workout_plan{top:225px;left:390px;width:300px}.brand-line.workout_plan{top:405px;font-size:22px;letter-spacing:5px}.proof-reaction.workout_plan{top:480px}.proof-screen.workout_plan{top:570px;height:1215px;border-radius:0;box-shadow:0 0 0 2px #e6322299,0 30px 60px #000c}
.brand-field.muscle_diagram{background:radial-gradient(circle at 50% 18%,#e6322244 0,transparent 24%),linear-gradient(180deg,#050608,#171012 55%,#08090b)}.brand-field.muscle_diagram::after{top:500px;background:linear-gradient(90deg,transparent,#e6322299 25%,#f2f0ec 50%,#e6322299 75%,transparent)}.brand-lockup.muscle_diagram{top:245px;width:360px;left:360px}.brand-line.muscle_diagram{top:430px}.proof-reaction.muscle_diagram{top:520px;font-size:40px}.proof-screen.muscle_diagram{top:600px;height:1240px;border-radius:44px;box-shadow:0 0 0 2px #f3eee766,0 28px 65px #000c}
</style></head><body>${body}</body></html>`;
}

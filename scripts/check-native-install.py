import asyncio,json,tempfile,sys
from playwright.async_api import async_playwright,expect
async def main():
 async with async_playwright() as p:
  with tempfile.TemporaryDirectory(prefix='ober-native-') as profile:
   ctx=await p.chromium.launch_persistent_context(profile,headless=True,viewport={'width':1280,'height':1800})
   page=await ctx.new_page()
   try:
    await page.goto(sys.argv[1],wait_until='domcontentloaded')
    await expect(page.get_by_role('button',name='Descargar Ober',exact=True).first).to_be_visible()
    cdp=await ctx.new_cdp_session(page)
    manifest=await cdp.send('Page.getAppManifest');assert not manifest['errors'],manifest
    await page.wait_for_function('navigator.serviceWorker.controller !== null')
    # Wait only for browser-owned state: do not fabricate an install event.
    await page.wait_for_function('!!window.__oberInstall?.pending')
    diagnostics=await cdp.send('Page.getInstallabilityErrors');assert not diagnostics['installabilityErrors'],diagnostics
    print('browser-generated event captured')
    await page.evaluate('''() => {
     const event = window.__oberInstall.pending;
     window.__nativeEvidence = {trusted: event.isTrusted, calls:0};
     const nativePrompt = event.prompt.bind(event);
     event.prompt = function() {
      window.__nativeEvidence.calls++;
      window.__nativeEvidence.activation = navigator.userActivation.isActive;
      window.__nativeEvidence.url = location.href;
      return nativePrompt();
     };
    }''')
    card=page.get_by_role('region',name='Lleva Ober a tu pantalla de inicio',exact=True)
    await expect(card).to_be_visible()
    await card.get_by_role('button',name=sys.argv[2],exact=True).click()
    evidence=await page.evaluate('window.__nativeEvidence')
    assert evidence['trusted'] and evidence['activation'] and evidence['calls']==1,evidence
    assert page.url==evidence['url']
    print(json.dumps({'real_event_and_prompt':evidence,'installability':diagnostics}))
    print('Native method invoked; Android system dialog/installation cannot be verified on desktop headless Chromium.')
   except Exception:
    print(await page.locator('body').aria_snapshot());raise
   finally:await ctx.close()
asyncio.run(main())

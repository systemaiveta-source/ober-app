"""Run: python3 scripts/check-pwa.py https://oberr.app
Requires Python playwright and Chromium (CHROMIUM_PATH may override its path).
Uses a disposable regular profile; never signs in, submits data or installs.
"""
import asyncio
import json
import os
import struct
import sys
import tempfile
import zlib
from urllib.parse import urljoin
from playwright.async_api import async_playwright


def validate_png(data, size):
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    assert struct.unpack('>II', data[16:24]) == (size, size)
    offset, compressed, ended = 8, b'', False
    while offset < len(data):
        length = struct.unpack('>I', data[offset:offset + 4])[0]
        kind = data[offset + 4:offset + 8]
        chunk = data[offset + 8:offset + 8 + length]
        assert zlib.crc32(kind + chunk) == struct.unpack('>I', data[offset + 8 + length:offset + 12 + length])[0]
        if kind == b'IDAT':
            compressed += chunk
        if kind == b'IEND':
            ended = True
        offset += length + 12
    assert ended and len(zlib.decompress(compressed)) == size * (size * 4 + 1)


async def main():
    base = sys.argv[1] if len(sys.argv) > 1 else 'https://oberr.app'
    async with async_playwright() as playwright:
        with tempfile.TemporaryDirectory(prefix='ober-chrome-') as profile:
            context = await playwright.chromium.launch_persistent_context(
                profile, executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                headless=True, args=['--no-sandbox'], viewport={'width': 390, 'height': 844})
            page = await context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            await page.goto(base, wait_until='networkidle', timeout=60000)
            manifest_url = await page.locator('link[rel="manifest"]').evaluate('(e) => e.href')
            response = await context.request.get(manifest_url, max_redirects=0)
            assert response.status == 200
            assert 'application/manifest+json' in response.headers['content-type']
            manifest = await response.json()
            assert [manifest['id'], manifest['start_url'], manifest['scope']] == ['/', '/', '/']
            for size in [192, 512]:
                icon = next(i for i in manifest['icons'] if i['sizes'] == f'{size}x{size}')
                assert icon['src'] == '/favicon.svg' and icon['type'] == 'image/svg+xml'
                response = await context.request.get(urljoin(base, icon['src']), max_redirects=0)
                assert response.status == 200 and response.headers['content-type'].startswith('image/svg+xml')
                svg = (await response.text()).strip()
                assert svg.startswith('<svg ') and 'viewBox="0 0 512 512"' in svg
            sw = await context.request.get(urljoin(base, '/sw.js'), max_redirects=0)
            assert sw.status == 200 and 'javascript' in sw.headers['content-type']
            assert '"fetch"' in await sw.text()
            await page.wait_for_function('navigator.serviceWorker.controller !== null')
            assert await page.evaluate('isSecureContext')
            cdp = await context.new_cdp_session(page)
            diagnostics = await cdp.send('Page.getInstallabilityErrors')
            manifest_diagnostics = await cdp.send('Page.getAppManifest')
            assert not manifest_diagnostics['errors'], manifest_diagnostics
            assert not diagnostics['installabilityErrors'], diagnostics
            # Controlled lifecycle verification, not a real device installation.
            if await page.get_by_role('button', name='Ahora no', exact=True).count():
                await page.get_by_role('button', name='Ahora no', exact=True).click()
            await page.evaluate('window.__oberInstall.pending = null')
            await page.get_by_role('button', name='Descargar Ober', exact=True).first.click()
            await page.get_by_role('button', name='Instalar ober', exact=True).click()
            assert await page.get_by_role('status').filter(has_text='La instalación nativa aún no está disponible').count() == 1
            assert await page.locator('[aria-modal="true"].ober-install-backdrop').count() == 0
            await page.get_by_role('button', name='Ahora no', exact=True).click()
            await page.reload(wait_until='networkidle')
            assert await page.locator('.ober-install-card').count() == 0
            await page.get_by_role('button', name='Descargar Ober', exact=True).first.click()
            await page.evaluate('''() => {
              const event = new Event('beforeinstallprompt', {cancelable:true});
              event.prompt = () => { window.__testInstallActive = navigator.userActivation.isActive; window.__testInstallCalls = (window.__testInstallCalls || 0) + 1; return Promise.resolve(); };
              event.userChoice = Promise.resolve({outcome:'accepted'});
              window.dispatchEvent(event);
            }''')
            await page.get_by_role('button', name='Instalar ober', exact=True).click()
            assert await page.evaluate('window.__testInstallCalls === 1 && window.__testInstallActive === true')
            assert await page.evaluate('window.__oberInstall.installed === false')
            await page.evaluate("window.dispatchEvent(new Event('appinstalled'))")
            await page.get_by_role('button', name='Descargar Ober', exact=True).wait_for(state='hidden')
            assert not errors, errors
            print(json.dumps({'url': page.url, 'manifest': 'valid', 'original_svg_icon': 'valid',
                              'sw': 'controlling', 'chrome_installability_errors': diagnostics['installabilityErrors'],
                              'gesture_and_lifecycle': 'passed', 'page_errors': errors}, ensure_ascii=False))
            await context.close()


asyncio.run(main())
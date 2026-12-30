"""Browser checks for /docs using the built site and synthetic account data only.

Run with python tests/browser/docs.py. Set QRS_SCREENSHOTS for optional captures.
"""
from pathlib import Path
import mimetypes
import os
import shutil
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT/'cloudflare/public'
HOST = 'https://roadscanner.test'
API = 'endpoint-reference'
PLANNER = 'car-route-workflow'
SCORES = 'road-color-and-severity-interpretation'
CLIENTS = 'complete-route-integration-examples'


class Site:
    def __init__(self, browser, width, height, guest=True, scripts=True, notice=''):
        self.failures = []
        self.guest = guest
        self.notice = notice
        mobile = width <= 520
        self.page = browser.new_page(viewport={'width': width, 'height': height},
                                     java_script_enabled=scripts, is_mobile=mobile, has_touch=mobile,
                                     reduced_motion='reduce', accept_downloads=True)
        self.page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=HOST)
        self.page.set_default_timeout(8000)
        self.page.on('pageerror', lambda error: self.failures.append(str(error)))
        self.page.route('**/*', self.respond)

    def respond(self, route):
        request = route.request
        url = urlparse(request.url)
        path = url.path
        if request.method == 'GET' and url.hostname == 'roadscanner.test':
            if path == '/api/session':
                if self.guest:
                    return route.fulfill(status=401, json={'error': 'login_required'})
                return route.fulfill(json={'email': 'sample@example.test', 'is_admin': False})
            if path == '/api/site':
                return route.fulfill(json={'support_url': '/help', 'announcement': self.notice})
            file = PUBLIC / ('pages/docs.html' if path == '/docs' else path.lstrip('/'))
            if PUBLIC in file.resolve().parents and file.is_file():
                mime = 'text/javascript' if file.suffix == '.mjs' else mimetypes.guess_type(file)[0]
                return route.fulfill(body=file.read_bytes(), content_type=mime or 'application/octet-stream')
        self.failures.append(request.method+' '+request.url)
        return route.abort()

    def open(self, slug=''):
        self.page.goto(HOST+'/docs'+('#'+slug if slug else ''))
        expect(self.page.locator('html')).to_have_class('docs-ready')
        self.page.evaluate('document.fonts.ready')

    def active(self, slug):
        expect(self.page.locator('#docsContent article:not([hidden])')).to_have_id(slug)
        expect(self.page.locator('#docsTOC a[aria-current=page]')).to_have_attribute('href', '#'+slug)
        assert self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'), slug

    def capture(self, name):
        if os.environ.get('QRS_SCREENSHOTS'):
            p = self.page
            width, height = p.viewport_size.values()
            file = Path(os.environ['QRS_SCREENSHOTS']) / f'docs-{name}-{width}x{height}.png'
            p.mouse.move(1, 1)
            p.screenshot(path=file, animations='disabled')

    def close(self):
        self.page.context.close()
        assert not self.failures, self.failures


def find(p, query, slug):
    p.keyboard.press('Control+k')
    search = p.locator('#docsSearch')
    expect(search).to_be_focused()
    search.fill(query)
    expect(p.locator('#match-0')).to_have_attribute('data-slug', slug)
    search.press('Enter')
    expect(p.locator('#searchDialog')).not_to_be_visible()


def desktop(browser):
    site = Site(browser, 1440, 960)
    p = site.page
    site.open()
    site.active('overview')
    expect(p.locator('#docsNav a[href="/login"]')).to_be_visible()
    expect(p.locator('[data-support-link]')).to_have_text('Support')
    site.capture('01-overview')
    p.locator('#overview .primary').click()
    site.active('quick-start-in-the-app')
    expect(p.locator('#quick-start-in-the-app h1')).to_be_focused()
    p.locator('#quick-start-in-the-app .page-toc a').nth(2).click()
    expect(p.locator('#quick-start-in-the-app .page-toc [aria-current]')).to_have_attribute('href', '#choose-what-to-run')
    before = p.evaluate('scrollY')
    assert before > 0
    p.locator('#docsTOC a[href="#scene-scanner"]').click()
    site.active('scene-scanner')
    p.go_back()
    site.active('quick-start-in-the-app')
    assert abs(p.evaluate('scrollY') - before) < 3
    p.go_forward()
    site.active('scene-scanner')
    p.locator('#observationDemo button').first.focus()
    p.keyboard.press('Space')
    expect(p.locator('#observationDemo dd')).to_have_text(['Rain', 'Unknown', 'Unknown'])
    p.locator('#observationDemo button').last.click()
    expect(p.locator('#observationDemo dd')).to_have_text(['Rain', 'Unknown', 'Roadwork'])
    p.locator('#observationDemo').evaluate('el=>el.scrollIntoView()')
    site.capture('02-scene')
    find(p, 'plan a route', PLANNER)
    site.active(PLANNER)
    p.locator('#entranceDemo button').last.click()
    expect(p.locator('#entranceDemo .demo-notes p').last).to_be_visible()
    p.locator('#check-the-entrance').evaluate('el=>el.scrollIntoView()')
    site.capture('03-entrance')
    p.keyboard.press('/')
    p.locator('#docsSearch').fill('<script>alert(1)</script>')
    expect(p.locator('#docsSearchStatus')).to_have_text('No matches')
    expect(p.locator('#searchResults script')).to_have_count(0)
    p.locator('#docsSearch').fill('route')
    p.keyboard.press('ArrowDown')
    expect(p.locator('#docsSearch')).to_have_attribute('aria-activedescendant', 'match-1')
    p.keyboard.press('ArrowUp')
    expect(p.locator('#match-0')).to_have_attribute('aria-selected', 'true')
    site.capture('04-search')
    p.keyboard.press('Escape')
    expect(p.locator('#searchDialog')).not_to_be_visible()
    find(p, 'why is gps paused', 'gps-troubleshooting')
    site.active('transparent-map-markers-and-gps-position')
    expect(p.locator('#gps-troubleshooting')).to_be_in_viewport()
    find(p, 'risk score', SCORES)
    site.active(SCORES)
    p.locator('#scoreDemo button').last.click()
    expect(p.locator('.score-detail p:visible')).to_contain_text('Unknown')
    p.locator('#sample-route').evaluate('el=>el.scrollIntoView()')
    site.capture('05-scores')
    find(p, 'POST /api/v1/routes', 'post-routes')
    site.active(API)
    expect(p.locator('#post-routes')).to_have_attribute('open', '')
    expect(p.locator('#post-routes > summary')).to_be_in_viewport()
    p.locator('#post-routes .copy-url').click()
    expect(p.locator('#docsCopyStatus')).to_have_text('Endpoint URL copied')
    assert p.evaluate('navigator.clipboard.readText()') == 'https://ride.qroadscan.com/api/v1/routes'
    p.locator('#post-routes .permalink').click()
    expect(p.locator('#docsCopyStatus')).to_have_text('Link copied')
    assert p.evaluate('navigator.clipboard.readText()') == HOST+'/docs#post-routes'
    p.locator('#post-routes .request-example > summary').click()
    p.locator('#post-routes .copy-code').click()
    expect(p.locator('#docsCopyStatus')).to_have_text('Code copied')
    assert p.evaluate('navigator.clipboard.readText()') == p.locator('#post-routes pre').text_content()
    p.locator('#post-routes > .op-detail > .api-fields .nested').first.locator('summary').click()
    expect(p.locator('#post-routes .nested[open]')).to_contain_text('latitude')
    p.locator('#post-routes').evaluate('el=>el.scrollIntoView()')
    p.evaluate('document.getElementById("docsCopyStatus").replaceChildren()')
    site.capture('06-endpoint')
    p.locator('#endpointFilter').fill('routes:write')
    expect(p.locator('.operation:not([hidden])')).to_have_count(4)
    p.locator('.methods button[data-method=get]').click()
    expect(p.locator('#filterCount')).to_have_text('No matching endpoints')
    p.locator('#resetFilter').click()
    expect(p.locator('.operation:not([hidden])')).to_have_count(24)
    p.locator('.methods button[data-method=post]').click()
    p.locator('#endpointFilter').fill('garage')
    expect(p.locator('.operation:not([hidden])')).to_have_count(3)
    find(p, 'GET /api/v1/key', 'get-key')
    expect(p.locator('#get-key > summary')).to_be_in_viewport()
    expect(p.locator('#endpointFilter')).to_have_value('')
    p.locator('#docsTOC a[href="#endpoint-reference"]').click()
    site.capture('07-api')
    find(p, 'API quick start', 'api-quick-start')
    p.locator('#tab-route-code-curl').focus()
    p.keyboard.press('ArrowRight')
    expect(p.locator('#tab-route-code-httpx')).to_be_focused()
    expect(p.locator('#route-code-httpx')).to_be_visible()
    p.keyboard.press('End')
    expect(p.locator('#tab-route-code-php')).to_be_focused()
    p.keyboard.press('Home')
    expect(p.locator('#tab-route-code-curl')).to_be_focused()
    p.locator('#tab-route-code-javascript').click()
    p.locator('#complete-route-quick-start').evaluate('el=>el.scrollIntoView()')
    site.capture('08-code')
    p.locator('#route-code-javascript .copy-code').click()
    expect(p.locator('#docsCopyStatus')).to_have_text('Code copied')
    assert 'QRS_REQUEST_ID' in p.evaluate('navigator.clipboard.readText()')
    p.locator('#docsTOC details').filter(has_text='Code examples').locator('summary').click()
    p.locator(f'#docsTOC a[href="#{CLIENTS}"]').click()
    site.active(CLIENTS)
    button = p.locator(f'#{CLIENTS} .expand-code').first
    button.click()
    expect(button).to_have_text('Collapse')
    button.click()
    expect(button).to_have_text('Expand')
    downloads = p.locator(f'#{CLIENTS} .download-code')
    originals = ['curl.sh', 'httpx.py', 'requests.py', 'javascript.mjs', 'go.go', 'csharp.cs', 'php.php']
    expect(downloads).to_have_count(len(originals))
    for i, filename in enumerate(originals):
        with p.expect_download() as pending:
            downloads.nth(i).click()
        download = pending.value
        assert download.suggested_filename == ('Program.cs' if i == 5 else 'route.'+filename.split('.')[-1])
        assert download.path().read_bytes() == (ROOT/'cloudflare/frontend/quickstart'/filename).read_bytes(), filename
    p.locator('#themeToggle').click()
    p.reload()
    expect(p.locator('html')).to_have_attribute('data-theme', 'light')
    site.active(CLIENTS)
    p.locator('#docsTOC a[href="#overview"]').click()
    site.capture('09-light')
    site.close()


def mobile(browser, width, height):
    site = Site(browser, width, height, guest=False)
    p = site.page
    site.open()
    site.active('overview')
    site.capture('01-overview')
    p.locator('#menuToggle').tap()
    expect(p.locator('#navigationDrawer')).to_be_visible()
    expect(p.locator('#docsNav a[href="/login"]')).not_to_be_visible()
    expect(p.locator('#docsNav a[href="/dashboard"]')).to_be_visible()
    site.capture('10-drawer')
    p.locator('#docsTOC a[href="#scene-scanner"]').tap()
    site.active('scene-scanner')
    expect(p.locator('#navigationDrawer')).not_to_be_visible()
    expect(p.locator('#rail #docsNav')).to_have_count(1)
    p.locator('#scene-scanner .page-toc summary').tap()
    p.locator('#scene-scanner .page-toc a').nth(1).tap()
    expect(p.locator('#record-what-you-know')).to_be_in_viewport()
    p.locator('#observationDemo button').first.tap()
    expect(p.locator('#observationDemo dd')).to_have_text(['Rain', 'Unknown', 'Unknown'])
    p.locator('#record-what-you-know').evaluate('el=>el.scrollIntoView()')
    site.capture('02-scene')
    p.locator('#openSearch').tap()
    p.locator('#docsSearch').fill('GPS')
    site.capture('04-search')
    p.locator('#match-0').tap()
    site.active('transparent-map-markers-and-gps-position')
    site.capture('11-gps')
    p.locator('#menuToggle').tap()
    p.locator('#docsTOC a[href="#api-quick-start"]').tap()
    for language in ['php', 'csharp', 'javascript', 'httpx']:
        p.locator('#tab-route-code-'+language).tap()
        block = p.locator('#route-code-'+language)
        expect(block).to_be_visible()
        expect(block.locator('.wrap-code')).to_have_attribute('aria-pressed', 'true')
        assert block.locator('pre').evaluate('el=>el.clientWidth >= el.scrollWidth')
    p.locator('#route-code-httpx .wrap-code').tap()
    expect(p.locator('#route-code-httpx .wrap-code')).to_have_attribute('aria-pressed', 'false')
    p.locator('#route-code-httpx .wrap-code').tap()
    p.locator('#complete-route-quick-start').evaluate('el=>el.scrollIntoView()')
    site.capture('08-code')
    p.locator('#menuToggle').tap()
    p.locator('#docsTOC a[href="#endpoint-reference"]').tap()
    site.active(API)
    site.capture('07-api')
    p.locator('#endpointFilter').fill('route')
    p.locator('[data-method="post"]').first.tap()
    p.locator('#post-routes > summary').tap()
    p.locator('#post-routes .request-example summary').tap()
    p.locator('#post-routes').evaluate('el=>el.scrollIntoView()')
    site.capture('06-endpoint')
    p.locator('#menuToggle').tap()
    p.locator('#docsTOC details').filter(has_text='Vehicle garage').locator('summary').tap()
    p.locator('#docsTOC a[href="#motorcycle-guidance"]').tap()
    site.active('motorcycle-guidance')
    p.locator('#motorcycle-guidance [rel=next]').tap()
    site.active('trucks-18-wheelers-and-commercial-loads')
    site.close()


def articles(browser):
    site = Site(browser, 390, 844, notice='Example service announcement')
    p = site.page
    site.open('post-routes')
    site.active(API)
    expect(p.locator('#post-routes')).to_have_attribute('open', '')
    expect(p.locator('#post-routes > summary')).to_be_in_viewport()
    expect(p.locator('.site-announcement')).to_contain_text('Example service announcement')
    for width, height in [(320, 568), (390, 844), (768, 1024), (1024, 768), (1280, 800), (1440, 960)]:
        p.set_viewport_size({'width': width, 'height': height})
        issues = p.evaluate("""() => {
          const errors = [];
          const link = document.createElement('a');
          document.body.append(link);
          for (const article of document.querySelectorAll('#docsContent article')) {
            link.href = '#' + article.id;
            link.click();
            if (article.hidden || document.documentElement.scrollWidth > innerWidth) errors.push(article.id);
            if (article.id === 'endpoint-reference') {
              for (const details of article.querySelectorAll('details:not(.page-toc)')) details.open = true;
            }
            for (const el of article.querySelectorAll('h1,h2,p,img,summary,.code-tools,.scroll-table,.prose,.topic-grid a')) {
              const box = el.getBoundingClientRect();
              if (box.width && (box.left < -1 || box.right > innerWidth+1)) errors.push([article.id, el.tagName]);
            }
            if (innerWidth <= 520) {
              for (const el of article.querySelectorAll('pre,.scroll-table,[role=tablist]')) {
                if (el.scrollWidth > el.clientWidth+1) errors.push([article.id,el.tagName,el.scrollWidth,el.clientWidth]);
              }
            }
          }
          link.remove();
          return errors;
        }""")
        assert not issues, (width, issues[:6])
    site.close()


def static_content(browser):
    site = Site(browser, 390, 844, scripts=False)
    p = site.page
    p.goto(HOST+'/docs#complete-route-quick-start')
    expect(p.locator('#complete-route-quick-start')).to_be_visible()
    expect(p.locator('#route-code-curl pre')).to_be_visible()
    expect(p.locator('#route-code-php pre')).to_be_visible()
    expect(p.locator('#openSearch')).not_to_be_visible()
    expect(p.locator('#docsTOC')).to_be_visible()
    p.locator('#post-routes > summary').click()
    expect(p.locator('#post-routes .op-detail')).to_be_visible()
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    site.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=shutil.which('chromium'))
        desktop(chromium)
        print('Desktop navigation, search, keyboard, clipboard and downloads passed.', flush=True)
        for size in [(390, 844), (320, 568)]:
            mobile(chromium, *size)
        print('Touch navigation and examples passed.', flush=True)
        articles(chromium)
        static_content(chromium)
        print('All articles fit at six widths. Static guides work without JavaScript.')
        chromium.close()

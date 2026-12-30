"""Check the public UI and mobile onboarding with local assets and fixtures."""
import shutil
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright
from planner import App, HOST


class Pages(App):
    def __init__(self, browser, width):
        super().__init__(browser, width, 844)
        self.signed_in = False
        self.fail_preview = self.alternate_provider = False
        self.scene_calls = 0
        self.page.emulate_media(reduced_motion='reduce')
        self.page.add_init_script("""
          window.animationCount=0;
          const frame=window.requestAnimationFrame;
          window.requestAnimationFrame=callback=>{window.animationCount++;return frame(callback);};
        """)

    def respond(self, route):
        req = route.request
        path = urlparse(req.url).path
        if path == '/api/session' and not self.signed_in:
            return route.fulfill(status=401,json={'error':'login_required'})
        if path == '/dashboard' and not self.signed_in:
            return route.fulfill(status=302, headers={'Location':HOST+'/login?next=%2Fdashboard'})
        if path in ['/auth/register','/auth/login']:
            assert req.headers['x-csrf-token'] == 'test'
            if path == '/auth/register':
                assert req.post_data_json['accept_terms']
            else:
                self.signed_in = True
            return route.fulfill(json={'ok':True})
        if path == '/api/home/preview':
            self.scene_calls += 1
            assert req.post_data_json == {'mode':'simulation'}
            if self.fail_preview:
                return route.fulfill(status=503,json={'error':'home_model_unavailable'})
            if self.alternate_provider:
                return route.fulfill(json=dict(harm_ratio=.18,provider='openai',model_used='Fixture',
                                               label='Clear',summary='Clear in this simulation.',reasons=['Dry road.']))
            return route.fulfill(json=dict(harm_ratio=.42,provider='grok',color='#f9bc58',confidence=.67,
                                           model_used='Fixture',label='Caution',blurb='Wet streets at dusk',
                                           reasons=['Rain on the road surface can affect traction.',
                                                    'Reduced visibility at dusk.']))
        if path == '/api/onboarding' and req.method == 'GET':
            return route.fulfill(json={'show_automatically':True})
        if path == '/api/legal':
            return route.fulfill(json={'accepted':True,'accepted_at':1735740000,'version':'test'})
        return super().respond(route)

    def layout(self):
        assert self.page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not self.errors, self.errors


def homepage(app,width):
    p = app.page
    p.goto(HOST+'/home')
    expect(p.locator('.intro-copy > :first-child')).to_have_id('homeTitle')
    expect(p.locator('#hudNumber')).to_have_text('42%')
    expect(p.locator('.instrument-label')).to_have_text('Simulated scene')
    assert p.evaluate('window.fixes.length') == 0
    # At 42%, the ring should be colored at 35% and unfilled at 49%.
    alpha = p.locator('canvas').evaluate("""c=>{
      const w=c.width/2, r=w*.79;
      return [.35,.49].map(t=>{
        const a=(t-.25)*Math.PI*2;
        return c.getContext('2d').getImageData(w+Math.cos(a)*r,w+Math.sin(a)*r,1,1).data[3];
      });
    }""")
    assert alpha[0] > 120 and alpha[1] < 40, alpha
    assert p.evaluate('window.animationCount') == 0
    app.shot('home'+str(width))
    if width < 992:
        p.click('nav .navbar-toggler')
        expect(p.locator('nav [href="/login"]')).to_be_visible()
        p.keyboard.press('Escape')
        expect(p.locator('nav .navbar-toggler')).to_be_focused()
        expect(p.locator('nav [href="/login"]')).to_be_hidden()
    p.click('#btnAuto')
    expect(p.locator('#btnAuto')).to_have_attribute('aria-pressed','false')
    p.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    p.click('#btnDebug')
    expect(p.locator('#debugBox')).to_contain_text('Wet streets at dusk')
    app.fail_preview = True
    p.click('#btnRefresh')
    expect(p.locator('#hudLabel')).to_have_text('UNAVAILABLE')
    expect(p.locator('#hudNumber')).to_have_text('--%')
    expect(p.locator('#reasonsList')).to_be_empty()
    expect(p.locator('#debugBox')).to_have_text('No current reading.')
    assert app.scene_calls == 2
    app.fail_preview, app.alternate_provider = False, True
    p.click('#btnRefresh')
    expect(p.locator('#homeModel')).to_have_text('OpenAI · Fixture')
    expect(p.locator('#confidencePill')).to_be_hidden()
    expect(p.locator('#hudNumber')).to_have_text('18%')
    p.click('#btnAuto')
    expect(p.locator('#btnAuto')).to_have_attribute('aria-pressed','true')
    p.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    assert app.scene_calls == 3
    app.layout()


def first_visit(app):
    p = app.page
    p.click('a[href="/dashboard#scene"]')
    expect(p.locator('#authForm')).to_have_attribute('data-mode','login')
    assert p.url.endswith('#scene'), p.url
    p.get_by_text('Register here').click()
    expect(p.locator('#authForm')).to_have_attribute('data-mode','register')
    app.shot('join')
    p.fill('[name=email]','reader@example.test')
    p.fill('[name=password]','mock-form-input')
    p.click('#authForm [type=submit]')
    expect(p.locator('#authError')).to_contain_text('Terms')
    p.check('#acceptTerms')
    p.click('#authForm [type=submit]')
    expect(p.locator('#authForm')).to_have_attribute('data-mode','login')
    expect(p.locator('[name=email]')).to_have_value('reader@example.test')
    p.fill('[name=password]','mock-form-input')
    p.click('#authForm [type=submit]')
    expect(p.locator('#sceneTab')).to_have_attribute('aria-pressed','true')
    expect(p.locator('#quickStartDialog')).to_be_visible()
    app.shot('onboarding')
    for step in range(1,5):
        expect(p.locator('#quickStartProgress')).to_have_text('Step '+str(step)+' of 4')
        p.click('#quickStartNext')
    expect(p.locator('#quickStartDialog')).to_be_hidden()
    expect(p.locator('#sceneForm')).to_be_visible()
    assert app.onboard == [{'version':1,'action':'complete'}]
    p.click('#openQuickStart')
    p.keyboard.press('Escape')
    expect(p.locator('#openQuickStart')).to_be_focused()
    assert p.url == HOST+'/dashboard#scene'
    assert not app.posts
    app.layout()


def account(app,width):
    p = app.page
    app.signed_in = True
    p.goto(HOST+'/settings/user')
    expect(p.locator('#accountSummary')).to_have_text('fixture@example.test')
    expect(p.locator('#freeDetails')).to_contain_text('4/5 free scans')
    expect(p.locator('.section-tabs a[href="#billing"]')).to_be_hidden()
    if width < 991:
        p.click('.navbar-toggler')
        expect(p.locator('#accountLinks')).to_be_visible()
        p.keyboard.press('Escape')
        expect(p.locator('#accountLinks')).to_be_hidden()
    app.shot('settings'+str(width))
    p.click('#addVehicle')
    expect(p.locator('#vehicleDialog')).to_be_visible()
    assert p.locator('#vehicleDialog').evaluate('d=>d.scrollWidth<=d.clientWidth+1')
    p.keyboard.press('Escape')
    p.goto(HOST+'/aircraft')
    expect(p.locator('#aircraftMessage')).to_contain_text('Add an aircraft')
    app.shot('aircraft'+str(width))
    assert not app.posts


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        for width in [1360,390,320]:
            print('Public and account pages',width,flush=True)
            app = Pages(browser,width)
            homepage(app,width)
            if width == 390:
                first_visit(app)
            account(app,width)
            app.close()
        browser.close()
        print('Passed')

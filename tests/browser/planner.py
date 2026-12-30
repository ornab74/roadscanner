"""Run with python tests/browser/planner.py (Playwright and Chromium required).

Only local built assets and synthetic fixtures are used. No account, external
tiles, microphone, location permission or billable requests are needed.
"""
import json
import mimetypes
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[2] / 'cloudflare' / 'public'
HOST = 'https://roadscanner.test'
PAGES = {url: 'pages/'+name+'.html' for url, name in [
    ('/dashboard', 'dashboard'), ('/home', 'home'), ('/register', 'register'), ('/login', 'login'),
    ('/settings/user', 'settings'), ('/aircraft','aircraft'), ('/admin','admin')
]}
TILE = '''<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
<rect width="256" height="256" fill="#dee5e2"/>
<path d="M0 32H256M0 96H256M0 160H256M0 224H256M32 0V256M96 0V256M160 0V256M224 0V256" stroke="white" stroke-width="6"/>
<text x="112" y="130" fill="#80968e" font-size="10">TEST</text></svg>'''
GPS = """
window.fixes = [];
window.stopped = [];
Object.defineProperty(navigator,'geolocation',{configurable:true,value:{
  getCurrentPosition:(ok,error)=>{window.locate=ok;window.deny=error;},
  watchPosition:(ok,error)=>fixes.push({ok,error})-1,
  clearWatch:id=>stopped.push(id)
}});
let lastTime=0;
window.fix=(longitude,latitude,accuracy=6,age=0)=>fixes.at(-1).ok({
  timestamp:(lastTime=Math.max(lastTime+1,Date.now()))-age,coords:{longitude,latitude,accuracy,speed:7,heading:90}
});
"""


def proposal(data, report_id):
    a, b = data['start'], data['destination']
    p = [a['longitude'], a['latitude']]
    q = [b['longitude'], b['latitude']]
    corner = [q[0], p[1]]
    steps = []
    for i, (name, action, coords) in enumerate([
            ('First Street', 'Head east on First Street.', [p, corner]),
            ('Park Avenue', 'Turn left onto Park Avenue.', [corner, q])]):
        steps.append(dict(id=i, street=name, instruction=action, risk_score=[21, 78][i],
                          distance_m=500, risk_reason='Synthetic review for layout tests.',
                          geometry_provenance='IMPORTED', score_basis='map_context',
                          geometry={'type': 'LineString', 'coordinates': coords}))
    return dict(start=a, destination=b, report_id=report_id, model_used='Fixture',
                status='proposal', mode=data['mode'], objective=data.get('objective', 'balanced'),
                provenance={'source': 'llm_visual_proposal'}, geometry_alignment={'status': 'matched'},
                segments=steps, summary='Fixture only. Two test road sections.',
                route_metrics=dict(distance_m=1000, estimated_seconds=120, maneuvers=1, fuel_gallons=None,
                                   fuel_proxy=1, caution_coverage=1, modeled_caution=49))


class App:
    def __init__(self, browser, width=1360, height=860):
        self.page = browser.new_page(viewport={'width': width, 'height': height})
        self.page.set_default_timeout(8000)
        self.page.add_init_script(GPS)
        self.errors, self.posts, self.reports = [], [], {}
        self.offline = self.drop = self.context = self.different_routes = False
        self.invalid = self.interrupted = False
        self.onboard = []
        self.page.on('pageerror', lambda e: self.errors.append(str(e)))
        self.page.route('**/*', self.respond)

    def respond(self, route):
        req = route.request
        url = urlparse(req.url)
        path = url.path
        if url.hostname in ['tile.openstreetmap.org', 'server.arcgisonline.com', 'tilecache.rainviewer.com']:
            if self.offline:
                return route.abort()
            return route.fulfill(content_type='image/svg+xml', body=TILE, headers={'Access-Control-Allow-Origin': '*'})
        if url.hostname == 'api.rainviewer.com':
            now = int(time.time())
            frames = [{'time': now - 60 * i, 'path': '/v2/radar/' + str(i)} for i in [2, 1]]
            return route.fulfill(json={'radar': {'past': frames}}, headers={'Access-Control-Allow-Origin': '*'})
        assert url.hostname == 'roadscanner.test', req.url
        if not path.startswith('/api/'):
            name = PUBLIC / PAGES.get(path,path.lstrip('/'))
            assert PUBLIC in name.resolve().parents
            if not name.is_file():
                return route.fulfill(status=404)
            content_type = 'text/javascript' if name.suffix == '.mjs' else mimetypes.guess_type(name)[0]
            return route.fulfill(body=name.read_bytes(), content_type=content_type)
        if path == '/api/onboarding' and req.method == 'POST':
            self.onboard.append(req.post_data_json)
            return route.fulfill(json={'saved': True})
        if path == '/api/keys' or path.startswith('/api/security/'):
            return route.fulfill(json=[])
        if path.startswith('/api/reports/'):
            return route.fulfill(json=self.reports[int(path.split('/')[-1])])
        if path in ['/api/route/analyze', '/api/session/scans']:
            key = req.headers['idempotency-key']
            assert req.headers['x-csrf-token'] == 'test'
            data = req.post_data_json
            self.posts.append((path, key, data))
            if self.invalid:
                self.invalid = False
                return route.fulfill(status=200, body='{')
            if self.interrupted:
                self.interrupted = False
                return route.fulfill(status=429, json={'error': 'rate_limit_exceeded'})
            if self.drop:
                self.drop = False
                return route.abort()
            uid = len(self.reports) + 1
            if path.endswith('scans'):
                result = dict(observations=data, report_id=uid, harm_level='Medium',
                              model_used='Fixture', result='Fixture scene assessment.',
                              provider_assessment=dict(summary='Reduced visibility in fog.',
                                                       reasons=['Visibility may change quickly.']))
            else:
                assert data['map']['image'].startswith('data:image/jpeg;base64,')
                assert min(data['map']['width'], data['map']['height']) >= 200
                result = proposal(data, uid)
                if self.different_routes and data.get('objective') in ['caution','fuel']:
                    alt = result['segments']
                    alt[0]['geometry']['coordinates'][1][1] += .001
                    result['route_metrics'].update(estimated_seconds=180,modeled_caution=None,caution_coverage=0)
                    del result['route_metrics']['fuel_gallons']
                if self.context:
                    result.update(status='needs_context', report_id=None, segments=[], route_metrics=None,
                                  summary='Confirm access before trying again.')
                    return route.fulfill(json=result)
            self.reports[uid] = result
            return route.fulfill(json=result)
        rows = [dict(report_id=i, created_at=1746400000 + i, operation_kind='route' if 'segments' in r else 'scan')
                for i, r in reversed(list(self.reports.items()))]
        data = {
            '/api/home/csrf': dict(csrf_token='test'),
            '/api/session': dict(browser_scan_credits=12, paid_credits=8, plan='Demo', email='fixture@example.test',
                                 free_allowance=dict(enabled=True, browser_remaining=4, browser_daily_limit=5,
                                                     api_trial_remaining=1, api_trial_limit=3)),
            '/api/site': dict(routes_available=True, route_model='gpt-6-luna', support_url='/docs'),
            '/api/config': dict(registration_enabled=True, models=['llama_local'], model_names={'llama_local': 'Local Llama'}),
            '/api/reports': rows,
            '/api/garage/vehicles': dict(vehicles=[]),
            '/api/route/geocode': [dict(latitude=40.75, longitude=-73.99, label='First Street')],
            '/api/route/atlas': dict(imagery_manifest=[], imagery_warnings=['Test coverage only.']),
        }.get(path, {})
        return route.fulfill(json=data)

    def open(self, fragment=''):
        self.page.goto(HOST + '/dashboard' + fragment)
        expect(self.page.locator('#journeyInputs')).to_be_enabled()
        self.layout()

    def layout(self):
        assert self.page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert self.page.evaluate('new Set([...document.querySelectorAll("[id]")].map(n=>n.id)).size===document.querySelectorAll("[id]").length')
        assert self.page.evaluate('document.documentElement.scrollHeight <= innerHeight+1')
        if self.page.locator('#gpsGuide').is_visible():
            box = self.page.locator('#locationMap').bounding_box()
            for name in ['#gpsGuide', '#gpsJourney']:
                rect = self.page.locator(name).bounding_box()
                assert (rect['x'] + rect['width'] <= box['x'] + 1 or
                        rect['y'] + rect['height'] <= box['y'] + 1 or
                        rect['y'] >= box['y'] + box['height'] - 1), (name, rect, box)
            expect(self.page.locator('#gpsOverview')).to_be_in_viewport()
        assert not self.errors, self.errors

    def shot(self, name):
        self.layout()
        if os.getenv('QRS_SCREENSHOTS'):
            self.page.screenshot(path=Path(os.environ['QRS_SCREENSHOTS']) / (name + '.png'),animations='disabled')

    def places(self):
        self.page.fill('#startPlace', '40.75, -73.99')
        self.page.fill('#endPlace', '40.755, -73.984')

    def route(self):
        self.places()
        self.page.click('#analyzeRoute')
        expect(self.page.locator('#reviewHeading')).to_be_visible()
        expect(self.page.locator('#reviewHeading')).to_have_text('Route review')
        expect(self.page.locator('#showGuidance')).to_be_enabled()
        assert len(self.posts) == 1

    def close(self):
        self.layout()
        self.page.close()


def guidance(browser, width, height):
    app = App(browser, width, height)
    p = app.page
    if width == 320:
        p.add_init_script("Element.prototype.requestFullscreen=undefined;")
    app.open()
    if height >= 650:
        expect(p.locator('#analyzeRoute')).to_be_in_viewport(ratio=1)
    app.shot('planner'+str(width))
    if width <= 390:
        p.click('#toggleMap')
        expect(p.locator('#mapWorkspace')).to_be_hidden()
        expect(p.locator('#analyzeRoute')).to_be_in_viewport(ratio=1)
        p.click('#pickStart')
        expect(p.locator('#mapWorkspace')).to_be_visible()
        p.click('#cancelPick')
        p.click('#toggleMap')
    app.route()
    assert p.evaluate('''[...document.querySelectorAll(".point-marker")].every(el=>{
      const box=el.getBoundingClientRect();
      return document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===el;
    })''')
    app.shot('review'+str(width))
    if width <= 390:
        p.click('#toggleMap')
        expect(p.locator('#mapWorkspace')).to_be_hidden()
        p.locator('.section-step > button').first.click()
        expect(p.locator('#mapWorkspace')).to_be_visible()
    expect(p.locator('#sectionBreakdown')).to_contain_text('1 elevated')
    p.click('#openSections')
    expect(p.locator('#sectionList button')).to_have_count(2)
    p.select_option('#sectionFilter','elevated')
    expect(p.locator('#sectionList button')).to_have_count(1)
    p.fill('#sectionQuery','First')
    expect(p.locator('#sectionHint')).to_contain_text('No matching')
    p.fill('#sectionQuery','park left')
    p.click('#sectionList button')
    expect(p.locator('.section-step.selected')).to_contain_text('Park Avenue')
    expect(p.locator('.section-step.selected > button')).to_be_focused()
    p.click('#showGuidance')
    expect(p.locator('#gpsGuide')).to_be_visible()
    assert p.evaluate('!!document.fullscreenElement') == (width != 320)
    expect(p.locator('.nav-note')).to_be_in_viewport()
    expect(p.locator('#previewIndex')).to_have_text('Section 2 of 2')
    p.click('#previewIndex')
    expect(p.locator('#sectionList [aria-current]')).to_contain_text('Park Avenue')
    app.shot('sections'+str(width))
    p.keyboard.press('Escape')
    expect(p.locator('#sectionDialog')).to_be_hidden()
    expect(p.locator('#gpsGuide')).to_be_visible()
    p.click('#previewIndex')
    p.locator('#sectionList button').first.click()
    expect(p.locator('#previewIndex')).to_have_text('Section 1 of 2')
    p.click('#previewNext')
    expect(p.locator('#gpsInstruction')).to_contain_text('Turn left')
    p.click('#mapLayers')
    menu, tile_area = (p.locator(q).bounding_box() for q in ['#layerOptions','#locationMap'])
    for dim, start in [('width','x'),('height','y')]:
        assert menu[start] >= tile_area[start] - 1
        assert menu[start] + menu[dim] <= tile_area[start] + tile_area[dim] + 1
    p.click('#mapLayers')
    expect(p.locator('#layerOptions')).to_be_hidden()
    assert p.evaluate('fixes.length') == 0
    p.click('#openGuidanceSettings')
    expect(p.locator('#guidanceSettings')).to_be_visible()
    compact = p.locator('#gpsCompact')
    original = compact.get_attribute('aria-pressed')
    compact.click()
    expect(compact).not_to_have_attribute('aria-pressed',original)
    compact.click()
    expect(compact).to_have_attribute('aria-pressed',original)
    app.shot('guidance-settings'+str(width))
    p.check('#gpsVoice')
    p.keyboard.press('Escape')
    expect(p.locator('#guidanceSettings')).to_be_hidden()
    p.click('#muteGuide')
    expect(p.locator('#gpsVoice')).not_to_be_checked()
    expect(p.locator('#muteGuide')).to_be_hidden()
    assert p.evaluate('fixes.length') == 0
    app.shot('preview'+str(width))
    p.click('#gpsStart')
    p.evaluate('fix(-73.988,40.75)')
    expect(p.locator('#gpsSignal')).to_have_text('GPS tracking')
    expect(p.locator('#gpsInstruction')).to_contain_text('Turn left')
    assert p.locator('#locationMap').bounding_box()['height'] >= 125
    app.shot('tracking'+str(width))
    p.evaluate('fix(-73.988,40.75,100)')
    expect(p.locator('#gpsSignal')).to_have_text('Low GPS accuracy')
    expect(p.locator('#gpsRisk')).to_be_disabled()
    p.evaluate('fix(-73.988,40.75,6,2000)')
    expect(p.locator('#gpsSignal')).to_have_text('Low GPS accuracy')
    p.evaluate('fix(-73.988,40.75)')
    expect(p.locator('#gpsSignal')).to_have_text('GPS tracking')
    p.evaluate('fixes.at(-1).error({code:2})')
    expect(p.locator('#gpsRecenter')).to_be_disabled()
    expect(p.locator('#gpsRemaining')).to_have_text('—')
    p.evaluate('fix(-73.988,40.75)')
    expect(p.locator('#gpsSignal')).to_have_text('GPS tracking')
    p.evaluate('fix(-73.988,40.77)')
    expect(p.locator('#gpsSignal')).to_have_text('Off proposed route')
    # A detour can rejoin the path well beyond one sample's normal travel.
    # Only the last matched time should bound the next valid projection.
    p.evaluate('''()=>{
      const now=Date.now;
      const report=(latitude,seconds)=>{
        Date.now=()=>now()+seconds*1000;
        fixes.at(-1).ok({timestamp:Date.now(),coords:{longitude:-73.984,latitude,accuracy:6,speed:15}});
      };
      try {report(40.77,19);report(40.7506,20);}
      finally {Date.now=now;}
    }''')
    expect(p.locator('#gpsSignal')).to_have_text('GPS tracking')
    expect(p.locator('#gpsSection')).to_have_text('Section 2 / 2')
    p.click('#gpsStop')
    assert p.evaluate('stopped') == [0]
    p.evaluate('fix(-73.988,40.75)')
    expect(p.locator('#gpsSignal')).to_have_text('Route preview')
    p.click('#gpsStart')
    p.evaluate('fixes.at(-1).error({code:1})')
    expect(p.locator('#gpsInstruction')).to_contain_text('denied')
    p.click('#returnToPreview')
    expect(p.locator('#gpsSignal')).to_have_text('Route preview')
    expect(p.locator('#gpsStart')).to_be_focused()
    assert p.evaluate('fixes.length') == 2
    p.click('#gpsStart')
    p.evaluate('fix(-73.984,40.755)')
    expect(p.locator('#gpsSignal')).to_have_text('Near mapped endpoint')
    p.evaluate('window.dispatchEvent(new Event("pagehide"))')
    expect(p.locator('#gpsStart')).to_have_text('Resume GPS')
    expect(p.locator('#gpsRemaining')).to_have_text('—')
    p.evaluate('fix(-73.988,40.75)')
    expect(p.locator('#gpsSignal')).to_have_text('GPS paused')
    p.click('#gpsStart')
    p.evaluate('fix(-73.988,40.75)')
    expect(p.locator('#gpsSignal')).to_have_text('GPS tracking')
    p.click('#gpsExit')
    expect(p.locator('#gpsGuide')).to_be_hidden()
    assert p.evaluate('stopped') == [0, 1, 2, 3], p.evaluate('stopped')
    p.click('#closeAnalysis')
    p.fill('#startPlace', 'Edited start')
    expect(p.locator('.point-marker')).to_have_count(1)
    expect(p.locator('#reopenReview')).to_be_hidden()
    p.click('#fullscreen')
    expect(p.locator('#gpsGuide')).to_be_hidden()
    if width == 320:
        p.keyboard.press('Escape')
    else:
        p.click('#exitMap')
    expect(p.locator('.planner-panel')).to_be_visible()
    app.close()


def scene(browser):
    app = App(browser, 390, 844)
    p = app.page
    app.offline = True
    app.open()
    app.places()
    p.click('#analyzeRoute')
    expect(p.locator('#plannerStatus')).to_contain_text('incomplete')
    assert not app.posts
    p.click('#sceneTab')
    expect(p.locator('#analyzeRoute')).to_be_in_viewport(ratio=1)
    p.click('#toggleMap')
    app.shot('scene-form')
    p.click('#analyzeRoute')
    expect(p.locator('#plannerStatus')).to_contain_text('observation')
    p.fill('#weather', 'Fog near the west gate')
    p.click('[data-value="Fog"]')
    expect(p.locator('#weather')).to_have_value('Fog near the west gate, Fog')
    p.click('[data-value="Fog"]')
    expect(p.locator('#weather')).to_have_value('Fog near the west gate')
    p.fill('#traffic','Light')
    expect(p.locator('[data-value="Heavy"]')).to_be_disabled()
    p.fill('#traffic','')
    p.click('[data-value="Heavy"]')
    p.click('[data-value="Rain"]')
    p.click('[data-value="Roadwork"]')
    p.click('#resetObservations')
    expect(p.locator('#weather')).to_have_value('')
    expect(p.locator('#traffic')).to_have_value('')
    expect(p.locator('#resetObservations')).to_have_text('Undo clear')
    p.click('#resetObservations')
    expect(p.locator('#weather')).to_have_value('Fog near the west gate, Rain')
    expect(p.locator('#traffic')).to_have_value('Heavy')
    expect(p.locator('#obstacles')).to_have_value('Roadwork')
    p.evaluate('document.querySelector(".planner-panel").scrollTop=0')
    app.shot('quick-add')
    p.fill('#weather', 'Fog')
    p.fill('#endPlace','Hotel')
    app.drop = True
    p.click('#analyzeRoute')
    expect(p.locator('#actionLabel')).to_have_text('Check pending scan')
    app.interrupted = True
    p.click('#analyzeRoute')
    expect(p.locator('#analyzeRoute')).to_be_enabled()
    expect(p.locator('#actionLabel')).to_have_text('Check pending scan')
    p.click('#analyzeRoute')
    expect(p.locator('#reviewHeading')).to_be_visible()
    expect(p.locator('#reviewHeading')).to_have_text('Scene assessment')
    assert app.posts[0] == app.posts[1] == app.posts[2]
    assert app.posts[0][2]['weather'] == 'Fog'
    assert app.posts[0][2]['obstacles'] == 'Roadwork'
    expect(p.locator('#sceneReview')).to_contain_text('Visibility may change quickly.')
    expect(p.locator('.scene-risk')).to_contain_text('Medium')
    app.shot('scene')
    p.click('#reportsTab')
    p.select_option('#reportFilter','route')
    expect(p.locator('#savedReports')).to_have_text('No matching reports.')
    p.select_option('#reportFilter','scan')
    p.click('#savedReports button')
    expect(p.locator('#sceneReview')).to_contain_text('Hotel')
    p.click('#closeAnalysis')
    expect(p.locator('[data-value="Fog"]')).to_have_attribute('aria-pressed','true')
    expect(p.locator('[data-value="Roadwork"]')).to_have_attribute('aria-pressed','true')
    app.invalid = True
    p.click('#analyzeRoute')
    expect(p.locator('#actionLabel')).to_have_text('Check pending scan')
    p.click('#endPending')
    expect(p.locator('#reportsTab')).to_have_attribute('aria-pressed','true')
    expect(p.locator('#historyPanel')).to_be_visible()
    app.close()


def controls(browser):
    app = App(browser)
    p = app.page
    app.open()
    p.click('#useLocation')
    p.fill('#startPlace','First Street')
    p.press('#startPlace','Enter')
    p.click('#startResults button')
    p.evaluate('locate({coords:{latitude:1,longitude:1,accuracy:10}})')
    expect(p.locator('#startPlace')).to_have_value('First Street')
    p.click('#pickEnd')
    p.click('#locationMap',position={'x': 215, 'y': 210})
    p.click('#swapPoints')
    expect(p.locator('#endPlace')).to_have_value('First Street')
    p.click('#mapLayers')
    p.click('#nightLayer')
    p.check('#radarToggle')
    expect(p.locator('#radarPlay')).to_be_enabled()
    p.click('#radarPlay')
    p.click('#radarStop')
    p.click('#mapLayers')
    p.select_option('#travelMode','walking')
    expect(p.locator('#compareRoutes')).to_be_hidden()
    p.select_option('#travelMode','driving')
    app.places()
    p.click('#endpointVision summary')
    p.click('#captureEndpoint')
    expect(p.locator('#imageCount')).to_have_text('1 / 2')
    expect(p.locator('#imagePreviews img')).to_have_count(1)
    p.set_input_files('#contextImages',{'name':'file.jpg','mimeType':'image/jpeg','buffer':b'not an image'})
    expect(p.locator('#plannerStatus')).to_contain_text('could not be read')
    expect(p.locator('#imageCount')).to_have_text('1 / 2')
    p.click('#clearImages')
    expect(p.locator('#imageCount')).to_have_text('0 / 2')
    p.click('#prepareAtlas')
    expect(p.locator('#reviewHeading')).to_be_visible()
    expect(p.locator('#reviewHeading')).to_have_text('Map preview')
    p.click('#closeAnalysis')
    p.click('#compareRoutes')
    p.click('#compareDialog [value=cancel]')
    assert not app.posts
    p.click('#compareRoutes')
    p.click('#compareDialog [value=compare]')
    expect(p.locator('.comparison-heading p')).to_contain_text('Complete.')
    assert len(app.posts) == 4
    expect(p.locator('.comparison-card')).to_have_count(1)
    expect(p.locator('.comparison-selectors')).to_be_hidden()
    expect(p.locator('.comparison-card')).to_contain_text('Same path for 4 preferences')
    app.shot('compare')
    p.click('#reportsTab')
    expect(p.locator('#savedReports button')).to_have_count(4)
    p.locator('#savedReports button').first.click()
    expect(p.locator('#reviewHeading')).to_be_visible()
    expect(p.locator('#reviewHeading')).to_have_text('Route review')
    p.click('#closeAnalysis')
    app.different_routes = True
    p.click('#compareRoutes')
    p.click('#compareDialog [value=compare]')
    expect(p.locator('.comparison-heading p')).to_contain_text('Complete.')
    expect(p.locator('.comparison-card')).to_have_count(2)
    assert 'Lowest caution' not in p.locator('.comparison-grid').inner_text()
    p.locator('.comparison-card').filter(has_text='Caution unknown').click()
    expect(p.locator('#routeStats')).to_contain_text('Unknown')
    app.shot('compare-alternatives')
    p.click('#closeAnalysis')
    app.context = True
    p.click('#analyzeRoute')
    expect(p.locator('#reviewHeading')).to_be_visible()
    expect(p.locator('#reviewHeading')).to_have_text('More detail needed')
    expect(p.locator('#showGuidance')).to_be_hidden()
    expect(p.locator('#sectionSteps')).to_be_empty()
    app.close()


def vehicle_and_images(browser):
    app = App(browser, 390, 844)
    p = app.page
    vehicle = dict(id='00000000-0000-4000-8000-000000000001',name='Test truck',color='Blue',
                   kind='truck',specs={'height_m':3.2,'configuration':'rigid'})
    p.route(HOST+'/api/garage/vehicles',lambda r:r.fulfill(json=dict(vehicles=[vehicle],active_vehicle_id=vehicle['id'])))
    app.open()
    expect(p.locator('#routeVehicle')).to_have_value(vehicle['id'])
    p.click('#routePreferences summary')
    expect(p.locator('#routeVehiclePreviewGuidance')).to_contain_text('Truck')
    expect(p.locator('#routeVehiclePreview .qrs-vehicle-marker')).to_have_count(1)
    p.select_option('#travelMode','walking')
    expect(p.locator('#routeVehicle')).to_be_disabled()
    expect(p.locator('#routeVehiclePreviewGuidance')).to_be_hidden()
    p.select_option('#travelMode','driving')
    app.places()
    p.click('#fitRoute')
    expect(p.locator('#locationMap .qrs-vehicle-badge')).to_have_text('A')
    p.fill('#routeNotes','x'*1200)
    p.click('#endpointVision summary')
    png = p.locator('#locationMap').screenshot()
    p.set_input_files('#contextImages',{'name':'view.png','mimeType':'image/png','buffer':png})
    expect(p.locator('#imageCount')).to_have_text('1 / 2')
    p.click('#captureEndpoint')
    expect(p.locator('#imageCount')).to_have_text('2 / 2')
    expect(p.locator('#contextImages')).to_be_disabled()
    expect(p.locator('#notesBudget')).to_contain_text('Shorten notes')
    expect(p.locator('#optionsSummary')).to_have_text('Shorten notes')
    expect(p.locator('#imageWarning')).to_be_hidden()
    p.click('#swapPoints')
    expect(p.locator('#imageWarning')).to_be_visible()
    p.click('#endpointVision summary')
    expect(p.locator('#imageCount')).to_have_text('Check pins')
    p.click('#swapPoints')
    expect(p.locator('#imageCount')).to_have_text('2 / 2')
    p.click('#endpointVision summary')
    expect(p.locator('#imageWarning')).to_be_hidden()
    p.locator('#imagePreviews button').first.click()
    expect(p.locator('#imageHeading')).to_have_text('Upload · 1 of 2')
    expect(p.locator('#locateImage')).to_be_hidden()
    p.keyboard.press('ArrowRight')
    expect(p.locator('#imageHeading')).to_have_text('Map capture · 2 of 2')
    p.click('#zoomImage')
    expect(p.locator('#zoomImage')).to_have_attribute('aria-pressed','true')
    assert p.locator('#imageCanvas').evaluate('c=>c.scrollWidth > c.clientWidth || c.scrollHeight > c.clientHeight')
    p.click('#zoomImage')
    app.shot('image-viewer')
    p.click('#locateImage')
    expect(p.locator('#imageDialog')).to_be_hidden()
    p.locator('#imagePreviews button').first.click()
    p.click('#removeImage')
    expect(p.locator('#imagePreviews button')).to_have_count(1)
    expect(p.locator('#imagePreviews button')).to_contain_text('Map capture')
    expect(p.locator('#contextImages')).to_be_enabled()
    p.click('#undoRemove')
    expect(p.locator('#imageCount')).to_have_text('2 / 2')
    expect(p.locator('#contextImages')).to_be_disabled()
    p.click('#analyzeRoute')
    expect(p.locator('#plannerStatus')).to_contain_text('Shorten your notes')
    assert not app.posts
    p.fill('#routeNotes','Loading bay is on the west side.')
    p.click('#analyzeRoute')
    expect(p.locator('#reviewHeading')).to_be_visible()
    expect(p.locator('#reviewHeading')).to_have_text('Route review')
    request = app.posts[0][2]
    assert request['vehicle_id'] == vehicle['id']
    assert len(request['context_images']) == 2
    assert 'Loading bay' in request['notes']
    # Verify real browser-generated JPEG bytes and bounds with the Worker validator.
    subprocess.run(['node','--input-type=module','-e',
                    """import {readFileSync} from 'node:fs';
                    import {validateVisualRequest} from './visual-route.mjs';
                    validateVisualRequest(JSON.parse(readFileSync(0,'utf8')));"""],
                   cwd=PUBLIC.parent,input=json.dumps(request),text=True,check=True)
    p.click('#reportsTab')
    p.click('#savedReports button')
    expect(p.locator('#imageCount')).to_have_text('0 / 2')
    expect(p.locator('#routeNotes')).to_have_value('')
    assert len(app.posts) == 1
    app.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        for size in [(1360,860),(390,844),(320,568),(844,390)]:
            print('Guidance',size,flush=True)
            guidance(browser,*size)
        print('Offline and retry',flush=True)
        scene(browser)
        print('Controls, comparison and history',flush=True)
        controls(browser)
        print('Garage and image payloads',flush=True)
        vehicle_and_images(browser)
        browser.close()
        print('Passed')

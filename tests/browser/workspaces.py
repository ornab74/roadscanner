"""Check planner drafts and report browsing against isolated in-memory fixtures."""
import shutil
import time
from playwright.sync_api import expect, sync_playwright
from planner import App, HOST, proposal


def fixture_history(app):
    now = int(time.time())
    rows = []
    for i in range(26):
        number = 264 - i
        kind = 'route' if i % 2 == 0 else 'scan'
        rows.append(dict(report_id=number, created_at=now - i*37200, operation_kind=kind))
        if kind == 'route':
            app.reports[number] = proposal({
                'start': {'latitude': 40.7, 'longitude': -73.9},
                'destination': {'latitude': 40.71, 'longitude': -73.905},
                'mode': 'walking'
            }, number)
        else:
            app.reports[number] = dict(report_id=number, model_used='Fixture', harm_level='Low',
                result='Fixture review.', observations=dict(weather='Snow', traffic='Light', vehicle_type='Bus',
                destination='South gate', latitude=40.8, longitude=-73.9))
    app.page.route(HOST+'/api/reports',lambda r:r.fulfill(json=rows))


def drafts(browser,width,height):
    app = App(browser,width,height)
    p = app.page
    fixture_history(app)
    reads = []
    p.on('request',lambda req: reads.append(req.url) if '/api/reports/' in req.url else None)
    app.open()
    app.places()
    p.click('#fitRoute')
    p.select_option('#routeObjective','fastest')
    p.click('#routePreferences summary')
    p.fill('#routeNotes','Use the service entrance')
    p.click('#endpointVision summary')
    p.click('#captureEndpoint')
    expect(p.locator('#imageCount')).to_have_text('1 / 2')
    original = p.locator('#imagePreviews img').get_attribute('src')
    p.click('#sceneTab')
    expect(p.locator('#endPlace')).to_have_value('40.755000, -73.984000')
    expect(p.locator('#imageCount')).to_have_text('0 / 2')
    p.fill('#endPlace','West entrance')
    p.click('[data-value="Heavy"]')
    p.click('[data-value="Fog"]')
    p.click('#resetObservations')
    p.click('#routeTab')
    expect(p.locator('#routeNotes')).to_have_value('Use the service entrance')
    expect(p.locator('#endPlace')).to_have_value('40.755000, -73.984000')
    expect(p.locator('#routeObjective')).to_have_value('fastest')
    expect(p.locator('#routePreferences')).to_have_attribute('open','')
    expect(p.locator('#imagePreviews img')).to_have_attribute('src',original)
    p.click('#newDraft')
    expect(p.locator('#imageCount')).to_have_text('0 / 2')
    expect(p.locator('#startPlace')).to_have_value('')
    expect(p.locator('#locationMap .point-marker')).to_have_count(0)
    p.click('#restoreDraft')
    expect(p.locator('#imagePreviews img')).to_have_attribute('src',original)
    expect(p.locator('#locationMap .point-marker')).to_have_count(2)
    p.click('#reportsTab')
    expect(p.locator('#savedReports button')).to_have_count(20)
    if width <= 390:
        p.click('#toggleMap')
    app.shot('history'+str(width))
    p.click('#moreReports')
    expect(p.locator('#savedReports button')).to_have_count(26)
    expect(p.locator('#savedReports button').nth(20)).to_be_focused()
    p.fill('#reportSearch','#263')
    expect(p.locator('#savedReports button')).to_have_count(1)
    expect(p.locator('#savedReports button')).to_contain_text('Scene scan #263')
    p.select_option('#reportFilter','route')
    expect(p.locator('#savedReports')).to_have_text('No matching reports.')
    p.click('#resetReports')
    assert not reads
    p.click('#savedReports [data-report="263"]')
    expect(p.locator('#sceneReview')).to_contain_text('South gate')
    expect(p.locator('#routeNotes')).to_have_value('')
    expect(p.locator('#imageCount')).to_have_text('0 / 2')
    p.click('#backToReports')
    expect(p.locator('#savedReports [data-report="263"]')).to_be_focused()
    p.click('#savedReports [data-report="264"]')
    expect(p.locator('#travelMode')).to_have_value('walking')
    p.click('#backToReports')
    p.click('#resumeWorkspace')
    expect(p.locator('#routeNotes')).to_have_value('Use the service entrance')
    expect(p.locator('#imagePreviews img')).to_have_attribute('src',original)
    p.click('#sceneTab')
    expect(p.locator('#endPlace')).to_have_value('West entrance')
    expect(p.locator('#resetObservations')).to_have_text('Undo clear')
    p.click('#resetObservations')
    expect(p.locator('#traffic')).to_have_value('Heavy')
    p.click('#reportsTab')
    p.click('#savedReports [data-report="263"]')
    p.click('#closeAnalysis')
    expect(p.locator('#endPlace')).to_have_value('South gate')
    expect(p.locator('#weather')).to_have_value('Snow')
    expect(p.locator('#sceneVehicle')).to_have_value('Bus')
    p.fill('#endPlace','East gate')
    p.click('#restoreDraft')
    expect(p.locator('#endPlace')).to_have_value('West entrance')
    expect(p.locator('#weather')).to_have_value('Fog')
    expect(p.locator('#traffic')).to_have_value('Heavy')
    assert len(reads)==3 and not app.posts
    assert p.evaluate('localStorage.length===0 && sessionStorage.length===0')
    p.reload()
    expect(p.locator('#journeyInputs')).to_be_enabled()
    expect(p.locator('#endPlace')).to_have_value('')
    expect(p.locator('#weather')).to_have_value('')
    app.close()


def restore_comparison(browser):
    app = App(browser,390,844)
    app.different_routes = True
    p = app.page
    app.open()
    app.places()
    p.click('#compareRoutes')
    p.click('#compareDialog [value=compare]')
    expect(p.locator('.comparison-heading p')).to_contain_text('Complete.')
    p.locator('.comparison-card').filter(has_text='Caution unknown').click()
    p.locator('#sectionSteps article button').last.click()
    p.click('#sceneTab')
    p.fill('#endPlace','New observation')
    p.click('#routeTab')
    expect(p.locator('.comparison-card')).to_have_count(2)
    expect(p.locator('.comparison-card[aria-pressed=true]')).to_contain_text('Caution unknown')
    expect(p.locator('.section-step.selected')).to_contain_text('Park Avenue')
    p.click('#mapLayers')
    p.select_option('#mapUnits','metric')
    expect(p.locator('.comparison-card[aria-pressed=true]')).to_contain_text('1.0 km')
    expect(p.locator('.section-step.selected')).to_contain_text('500 m')
    p.keyboard.press('Escape')
    p.click('#reportsTab')
    p.locator('#savedReports button').first.click()
    expect(p.locator('#backToReports')).to_be_visible()
    p.click('#routeTab')
    expect(p.locator('.comparison-card[aria-pressed=true]')).to_contain_text('Caution unknown')
    p.click('#showGuidance')
    expect(p.locator('#previewIndex')).to_have_text('Section 2 of 2')
    assert p.evaluate('fixes.length') == 0 and len(app.posts)==4
    p.click('#gpsExit')
    app.close()


def pin_placement(browser, w, h):
    app = App(browser, w, h)
    p = app.page
    app.open()
    p.click('#pickStart')
    expect(p.locator('#locationMap')).to_be_focused()
    app.shot('aim'+str(w))
    p.keyboard.press('Enter')
    a,b=map(float,p.input_value('#startPlace').split(','))
    assert abs(a-40.758)<.00015 and abs(b+73.9855)<.00015
    marker=p.locator('#locationMap .point-marker').bounding_box()
    plot=p.locator('#locationMap').bounding_box()
    for d,extent in [('x','width'),('y','height')]:
        assert abs(marker[d]+marker[extent]/2-plot[d]-plot[extent]/2)<=1.1
    p.click('#pickEnd')
    p.keyboard.press('Escape')
    expect(p.locator('#pickHint')).to_be_hidden()
    expect(p.locator('#pickEnd')).to_be_focused()
    p.click('#pickEnd')
    before=p.locator('#mapCenter').text_content()
    p.keyboard.press('ArrowRight')
    expect(p.locator('#mapCenter')).not_to_have_text(before)
    p.click('#setCenter')
    assert p.locator('#endPlace').input_value()!=p.locator('#startPlace').input_value()
    assert not app.posts
    app.close()


def off_route(browser, w, h):
    app = App(browser, w, h)
    p = app.page
    if w == 320:
        p.add_init_script('Element.prototype.requestFullscreen=undefined')
    app.open()
    p.click('#routePreferences summary')
    p.fill('#routeNotes','Old entrance near the hill.')
    p.select_option('#routeObjective','caution')
    app.route()
    p.click('#showGuidance')
    p.click('#gpsStart')
    p.evaluate('fix(-73.988,40.75)')
    p.click('#gpsOverview')
    expect(p.locator('#gpsRecenter')).to_have_attribute('data-following','false')
    p.click('#gpsRecenter')
    expect(p.locator('#gpsRecenter')).to_have_attribute('data-following','true')
    p.evaluate('fix(-73.988,40.77)')
    expect(p.locator('#prepareReplan')).to_be_visible()
    expect(p.locator('#mapCenter')).to_contain_text('40.770')
    app.shot('replan'+str(w))
    p.evaluate('fix(-73.988,40.77,95)')
    expect(p.locator('#prepareReplan')).to_be_hidden()
    p.evaluate('fix(-73.988,40.77)')
    p.click('#prepareReplan')
    expect(p.locator('#editor')).to_be_visible()
    expect(p.locator('#startPlace')).to_have_value('40.770000, -73.988000')
    expect(p.locator('#endPlace')).to_have_value('40.755000, -73.984000')
    expect(p.locator('#routeNotes')).to_have_value('')
    expect(p.locator('#routeObjective')).to_have_value('caution')
    assert p.evaluate('stopped') == [0]
    assert len(app.posts)==1
    p.click('#restoreDraft')
    expect(p.locator('#reviewHeading')).to_have_text('Route review')
    expect(p.locator('#routeNotes')).to_have_value('Old entrance near the hill.')
    assert p.evaluate('fixes.length')==1
    app.close()


def change_units(browser, w, h):
    app = App(browser, w, h)
    p = app.page
    p.add_init_script("""window.utterances=[];
        Object.defineProperty(window,'speechSynthesis',{value:{
          cancel(){}, speak(value){utterances.push(value.text);}
        }});""")
    app.open()
    app.route()
    expect(p.locator('#routeStats')).to_contain_text('0.6 mi')
    p.click('#mapLayers')
    p.select_option('#mapUnits','metric')
    app.shot('units'+str(w))
    expect(p.locator('#guidanceUnits')).to_have_value('metric')
    expect(p.locator('#routeStats')).to_contain_text('1.0 km')
    expect(p.locator('#sectionSteps article').first).to_contain_text('500 m')
    p.keyboard.press('Escape')
    p.click('#openSections')
    expect(p.locator('#sectionList li').first).to_contain_text('500 m')
    p.keyboard.press('Escape')
    p.click('#showGuidance')
    expect(p.locator('#gpsManeuver svg')).to_have_attribute('data-kind','route')
    expect(p.locator('#gpsRemaining')).to_have_text('1.1 km')
    p.click('#openGuidanceSettings')
    p.check('#gpsVoice')
    p.keyboard.press('Escape')
    p.click('#gpsStart')
    p.evaluate('fix(-73.988,40.75)')
    expect(p.locator('#gpsManeuver svg')).to_have_attribute('data-kind','left')
    expect(p.locator('#gpsSpeed')).to_have_text('25 km/h')
    expect(p.locator('#gpsAccuracy')).to_have_text('6 m')
    expect(p.locator('#gpsTurnDistance')).to_contain_text(' m')
    app.shot('metric'+str(w))
    assert 'meters' in p.evaluate('utterances[0]')
    p.click('#openGuidanceSettings')
    p.select_option('#guidanceUnits','imperial')
    expect(p.locator('#gpsSpeed')).to_have_text('16 mph')
    expect(p.locator('#gpsAccuracy')).to_have_text('20 ft')
    expect(p.locator('#gpsTurnDistance')).to_contain_text(' mi')
    expect(p.locator('#mapUnits')).to_have_value('imperial')
    assert p.evaluate('utterances.length') == 1
    p.click('#gpsVoiceRepeat')
    assert 'miles' in p.evaluate('utterances[1]')
    p.select_option('#guidanceUnits','metric')
    p.keyboard.press('Escape')
    assert p.evaluate('fixes.length') == 1 and not p.evaluate('stopped')
    assert p.evaluate('utterances.length') == 2
    assert len(app.posts) == 1
    p.click('#gpsExit')
    expect(p.locator('#routeStats')).to_contain_text('1.0 km')
    assert p.evaluate('Object.entries(localStorage)') == [['qrs.routeUnits','metric']]
    p.reload()
    expect(p.locator('#journeyInputs')).to_be_enabled()
    expect(p.locator('#mapUnits')).to_have_value('metric')
    expect(p.locator('#startPlace')).to_have_value('')
    app.close()


def unavailable_services(browser):
    app = App(browser, 390, 844)
    p = app.page
    p.add_init_script("""Object.defineProperty(window, 'localStorage', {get(){
        throw new DOMException('Blocked by browser settings', 'SecurityError');
    }});""")
    fixture_history(app)
    p.route(HOST+'/api/reports/264',lambda r:r.fulfill(status=503,json={'error':'report_unavailable'}))
    app.open()
    p.click('#mapLayers')
    p.select_option('#mapUnits','metric')
    p.keyboard.press('Escape')
    p.click('#routePreferences summary')
    p.fill('#routeNotes','Use the ramp on the east side.')
    p.click('#reportsTab')
    p.fill('#reportSearch','#264')
    p.click('#savedReports button')
    expect(p.locator('#plannerStatus')).to_contain_text('saved report is unavailable')
    expect(p.locator('#historyPanel')).to_be_visible()
    expect(p.locator('#reportSearch')).to_have_value('#264')
    p.click('#resumeWorkspace')
    expect(p.locator('#routeNotes')).to_have_value('Use the ramp on the east side.')
    assert not app.posts
    app.route()
    expect(p.locator('#routeStats')).to_contain_text('1.0 km')
    p.evaluate("Object.defineProperty(navigator,'geolocation',{value:undefined})")
    p.click('#showGuidance')
    p.click('#gpsStart')
    expect(p.locator('#gpsSignal')).to_have_text('GPS unavailable')
    expect(p.locator('#gpsManeuver svg')).to_have_count(0)
    p.click('#returnToPreview')
    expect(p.locator('#gpsSignal')).to_have_text('Route preview')
    assert p.evaluate('fixes.length') == 0
    p.click('#gpsExit')
    app.close()


def keyboard_search(browser):
    app = App(browser, 320, 568)
    p = app.page
    places = [dict(latitude=40.75, longitude=-73.99, label=street)
              for street in ['East Street', 'East Avenue', 'East Boulevard']]
    p.route(HOST+'/api/route/geocode',lambda r:r.fulfill(json=places))
    app.open()
    p.fill('#startPlace','East')
    p.keyboard.press('Enter')
    results = p.locator('#startResults button')
    expect(results.first).to_be_focused()
    p.keyboard.press('ArrowDown')
    expect(results.nth(1)).to_be_focused()
    p.keyboard.press('ArrowUp')
    p.keyboard.press('ArrowUp')
    expect(p.locator('#startPlace')).to_be_focused()
    p.keyboard.press('ArrowDown')
    expect(results.first).to_be_focused()
    p.keyboard.press('Escape')
    expect(p.locator('#startPlace')).to_be_focused()
    expect(results).to_have_count(0)
    p.keyboard.press('Enter')
    expect(results.first).to_be_focused()
    p.keyboard.press('ArrowDown')
    p.keyboard.press('Enter')
    expect(p.locator('#startPlace')).to_have_value('East Avenue')
    expect(p.locator('#locationMap .point-marker')).to_have_count(1)
    assert not app.posts
    app.close()


def compact_guidance(browser, w, h):
    app = App(browser, w, h)
    p = app.page
    app.open()
    p.click('#pickStart')
    target = p.locator('#pickTarget').bounding_box()
    controls = p.locator('#pickHint').bounding_box()
    assert target['y'] + target['height'] <= controls['y']
    p.click('#cancelPick')
    app.route()
    p.click('#showGuidance')
    p.click('#gpsStart')
    p.evaluate('fix(-73.988,40.75)')
    expect(p.locator('#gpsSignal')).to_have_text('GPS tracking')
    expect(p.locator('#gpsInstruction')).to_be_in_viewport(ratio=1)
    p.click('#mapLayers')
    assert p.locator('#layerOptions').evaluate("""menu =>
        menu.clientWidth >= menu.scrollWidth - 1 &&
        [...menu.querySelectorAll('.button-row button')].every(b=>b.scrollWidth<=b.clientWidth+1)
    """)
    app.shot('shortMenu'+str(w))
    p.click('#mapLayers')
    app.shot('shortGPS'+str(w))
    p.evaluate('fix(-73.988,40.77)')
    expect(p.locator('#prepareReplan')).to_be_in_viewport(ratio=1)
    expect(p.locator('#routeRecovery p')).to_be_in_viewport(ratio=1)
    app.shot('shortRecovery'+str(w))
    p.click('#prepareReplan')
    expect(p.locator('#restoreDraft')).to_be_visible()
    assert len(app.posts) == 1
    app.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        for size in [(390,844),(1360,860),(320,568)]:
            print('Drafts and history',size,flush=True)
            drafts(browser,*size)
        print('Selected comparison and preview',flush=True)
        restore_comparison(browser)
        print('Unavailable services and keyboard navigation',flush=True)
        unavailable_services(browser)
        keyboard_search(browser)
        for size in [(390,844),(320,568),(1360,860),(844,390)]:
            print('Center pin, off-route recovery and units',size,flush=True)
            pin_placement(browser,*size)
            off_route(browser,*size)
            change_units(browser,*size)
        for size in [(320,480),(480,320),(568,320)]:
            print('Compact guidance',size,flush=True)
            compact_guidance(browser,*size)
        browser.close()
        print('Passed')

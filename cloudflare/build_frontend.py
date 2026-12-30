"""Render the repository's existing page designs for the Cloudflare adapter.

Read templates with AST instead of importing main.py or opening its database.
Generated HTML/CSS retains the original markup and styles; page modules connect
the supported controls to Worker APIs without inline script execution.
"""
from __future__ import annotations
import ast
import base64
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import runpy
import markdown

from bs4 import BeautifulSoup
from jinja2 import Environment, StrictUndefined
from markupsafe import Markup
from wtforms import Form, PasswordField, StringField, SubmitField

ROOT = Path(__file__).resolve().parents[1]
TERMS_DOCUMENT = runpy.run_path(str(ROOT/'scripts/build-legal.py'))['metadata']
PUBLIC = Path(__file__).resolve().parent / 'public'
PAGES = PUBLIC / 'pages'
PAGES.mkdir(exist_ok=True)
TREE = ast.parse((ROOT / 'main.py').read_text())
ENV = Environment(autoescape=True, undefined=StrictUndefined)
polish_node = next(n for n in TREE.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='APP_BUTTON_POLISH_CSS' for t in n.targets))
polish = BeautifulSoup(ast.literal_eval(polish_node.value),'html.parser').style.get_text()
(PAGES/'shared.css').write_text(polish+'\n.site-announcement{position:relative;z-index:3;background:#193744;color:#e1f6ff;border-bottom:1px solid #71d8f766;padding:12px 24px;font:14px/1.5 system-ui,sans-serif;text-align:center;overflow-wrap:anywhere}.site-announcement.account-notice{margin-left:232px}@media(max-width:768px){.site-announcement.account-notice{margin-left:70px}}\n')

def template(name: str) -> str:
    function = next(n for n in TREE.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name)
    for node in ast.walk(function):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'render_template_string':
            if node.args and isinstance(node.args[0], ast.Constant):
                return node.args[0].value
    raise ValueError('Missing template: ' + name)

def route(name: str, **kwargs: str) -> str:
    if name == 'static': return '/static/' + kwargs['filename']
    return {'home':'/home','login':'/login','register':'/register','dashboard':'/dashboard',
        'logout':'/auth/logout','user_settings':'/settings/user','radar_page':'/dashboard#locationMap',
        'blog_index':'/blog','favicon':'/favicon.svg'}.get(name, '/home')

home_node = next(n for n in TREE.body if isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name) and n.target.id == 'HOME_UI_TEXT')
HOME_TEXT = ast.literal_eval(home_node.value)['en'].copy()
BASE = dict(url_for=route,session={'is_admin':False},posts=[],csrf_token=lambda:'',current_language='en',
    language_html_lang=lambda _:'en',language_text_direction=lambda _:'ltr',
    language_label=lambda _:'English',language_locale=lambda _:'en-US',
    home_text=HOME_TEXT,seed_hex='#49c2ff',seed_code='B2',accent='#49c2ff',
    home_url='https://ride.qroadscan.com/home',blog_url='https://ride.qroadscan.com/blog',
    feed_url='/feed.xml',sitemap_url='/sitemap.xml',favicon_svg_url='/favicon.svg',manifest_url='/site.webmanifest',
    home_schema=Markup('{}'),home_blog_schema=Markup('{}'),blog_schema=Markup('{}'),
    og_image_url='https://ride.qroadscan.com/favicon.svg',og_image_alt='QRoadScan',og_locale='en_US',
    seo_description='Plan routes, compare proposed turns and assess road scenes from supplied observations. Includes weather radar, saved reports and GPS guidance.',
    seo_keywords='road scanner, road observations, weather radar',blog_description='QRoadScan traffic safety and product updates.',
    seo_iso_datetime=lambda value:value,
)

class AuthForm(Form):
    username = StringField('Email', render_kw={'type':'email','autocomplete':'username','required':True,'maxlength':254})
    password = PasswordField('Password', render_kw={'autocomplete':'current-password','required':True,'minlength':12,'maxlength':256})
    invite_code = StringField('Invite code')
    submit = SubmitField('Login')
    def hidden_tag(self): return Markup('')

def parse(name: str, **context) -> BeautifulSoup:
    values = {**BASE, **context}
    return BeautifulSoup(ENV.from_string(template(name)).render(**values), 'html.parser')

def fragment(html: str):
    return BeautifulSoup(html, 'html.parser')

def account_navigation(active: str):
    nav=fragment((ROOT/'cloudflare/frontend/account-navigation.html').read_text()).nav
    if active == 'dashboard':
        nav.select_one('button').insert_before(fragment('<a href="/settings/user" id="creditBalance">Loading account…</a>').a)
    if active == 'admin':
        link=fragment('<a href="/admin" data-nav="admin" data-admin-nav="">Admin console</a>').a
        nav.form.insert_before(link)
    nav.select_one('[data-nav="'+active+'"]').attrs.update({'class':'active','aria-current':'page'})
    return nav

def save(page: str, soup: BeautifulSoup, module: str | None = None, extra_css: str = ''):
    css = '\n'.join((str(style.string) if style.string is not None else style.get_text()) for style in soup.find_all('style'))
    for style in soup.find_all('style'): style.decompose()
    (PAGES / (page + '.css')).write_text('\n'.join(line.rstrip() for line in (css+'\n'+extra_css).splitlines()).rstrip()+'\n')
    soup.head.append(soup.new_tag('link', rel='stylesheet', href='/pages/' + page + '.css'))
    soup.head.append(soup.new_tag('link', rel='stylesheet', href='/pages/shared.css'))
    terms_link=soup.new_tag('a',href='/terms',attrs={'class':'qrs-terms-link'});terms_link.string='Terms of Service';soup.body.append(terms_link)
    if page=='dashboard':
        soup.select_one('.planner-panel').append(terms_link)
    if page in ('dashboard','settings','admin','aircraft'):
        soup.select_one('.sidebar').replace_with(account_navigation(page))
        soup.head.append(soup.new_tag('link', rel='stylesheet', href='/pages/account-navigation.css'))
    if page in ('dashboard','settings','aircraft'):
        soup.head.append(soup.new_tag('link',rel='stylesheet',href='/pages/vehicle-marker.css'))
    for nav in soup.select('nav .navbar-nav'):
        if not nav.select_one('a[href="/docs"]'):
            item=soup.new_tag('li',attrs={'class':'nav-item'})
            link=soup.new_tag('a',href='/docs',attrs={'class':'nav-link'});link.string='Docs';item.append(link);nav.insert(1,item)
    for script in soup.find_all('script'): script.decompose()
    for element in soup.select('[onclick]'):
        action = element.get('onclick','')
        if 'getCoordinates' in action: element['data-action']='geolocate'
        elif 'startScan' in action: element['data-action']='scan'
        elif 'showSection' in action:
            match=re.search(r"showSection\('([^']+)'\)",action)
            if match: element['data-action']=match[1]
        elif 'nextStep' in action:
            element['data-action']='step3' if 'nextStep(2)' in action else 'step2'
        del element['onclick']
    for form in soup.select('.qrs-logout-form'):
        form['data-action']='logout'
        for field in form.select('input[type=hidden]'): field.decompose()
    for link in soup.select('link[rel=stylesheet]'):
        href=link.get('href','')
        if href.startswith('/static/'):
            data=(ROOT / href.lstrip('/')).read_bytes()
            link['integrity']='sha256-'+base64.b64encode(hashlib.sha256(data).digest()).decode()
    toggles=soup.select('button.navbar-toggler[data-toggle="collapse"]')
    for button in toggles:
        target=button.get('data-target','')
        if not re.fullmatch(r'#[A-Za-z][A-Za-z0-9_-]*',target) or soup.find(id=target[1:]) is None:
            raise ValueError('Invalid navigation collapse target')
        button['aria-controls']=target[1:];button['aria-expanded']='false'
        button['aria-label']=button.get('aria-label','Toggle navigation')
        del button['data-toggle'];del button['data-target']
    if toggles or soup.select_one('#accountLinks'):
        soup.body.append(soup.new_tag('script',type='module',src='/pages/nav-collapse.mjs'))
    if page in ('dashboard','aircraft'):
        soup.body.append(soup.new_tag('script',src='/leaflet.js',defer=True))
    if module:
        soup.body.append(soup.new_tag('script',type='module',src='/pages/'+module))
    soup.html['data-page']=page
    for meta in soup.select('meta[property="og:image:type"]'): meta['content']='image/svg+xml'
    for meta in soup.select('meta[property="og:image:width"],meta[property="og:image:height"]'): meta['content']='64'
    (PAGES / (page + '.html')).write_text(str(soup))

shutil.copytree(ROOT/'static',PUBLIC/'static',dirs_exist_ok=True)
# The legacy tree contains an HTML download-error page with a .ttf suffix.
for font in (PUBLIC/'static/fonts').glob('*'):
    if font.suffix.lower() in ('.ttf','.otf','.woff','.woff2') and font.read_bytes().lstrip().lower().startswith((b'<!doctype',b'<html')):
        font.unlink()

# Keep the Flask metadata and wheel implementation shared with the Worker.
frontend = ROOT/'cloudflare/frontend'
public_nav_css = (frontend/'public-navigation.css').read_text()
def public_navigation(soup):
    for style in soup.select('style, link[href="/static/css/roboto.css"], link[href="/static/css/orbitron.css"]'):
        style.decompose()
    brand=soup.select_one('nav .navbar-brand')
    brand.string='QRoadScan'
    brand.insert(0,soup.new_tag('img',src='/images/roadmark.svg',alt='',width=32,height=32))
    for link in soup.select('nav .navbar-nav a[href="/home"]'):
        link.parent.decompose()
    soup.select_one('nav').attrs['aria-label']='Main navigation'
    soup.select_one('nav .navbar-toggler')['aria-label']='Toggle navigation'

home = parse('home')
public_navigation(home)
home.title.string='QRoadScan · Route planner and scene scanner'
for meta in home.select('meta[property="og:title"],meta[name="twitter:title"]'):
    meta['content']=home.title.string
home.select_one('meta[name="twitter:description"]')['content']=BASE['seo_description']
home.select_one('main').replace_with(fragment((frontend/'home.html').read_text()).main)
home.select_one('.nebula').decompose()
save('home',home,'home.mjs',extra_css=public_nav_css+(frontend/'home.css').read_text())
source = template('home')
script = next(node.get_text() for node in BeautifulSoup(source, "html.parser").find_all("script")
              if "const homeUi =" in node.get_text())
script = ENV.from_string(script).render(home_text=HOME_TEXT)
script = re.sub(r'\(async function themeSync\(\)\{[\s\S]*?\}\)\(\);','',script,count=1)
script = script[script.index('  const $ ='):script.index('  const wheel = new RiskWheel')]
(PAGES/'wheel-base.mjs').write_text('\n'.join(line.rstrip() for line in script.splitlines()).rstrip() + '\nexport {RiskWheel,breath,current};\n')

for page in ('login','register'):
    form=AuthForm();form.username.name='email'
    form.submit.label.text='Create account' if page=='register' else 'Login'
    if page=='register': form.password.render_kw['autocomplete']='new-password'
    soup=parse(page,form=form,error_message='',passkey_csrf='',registration_enabled=True)
    for element in soup.select('.auth-divider,#passkeyLoginButton,#passkeyStatus'):
        element.decompose()
    form_tag=soup.select_one('form');form_tag['id']='authForm';form_tag['data-mode']=page;form_tag['novalidate']=''
    form_tag.select_one('input[name=email]')['placeholder']='you@example.com'
    error=soup.new_tag('p',id='authError',attrs={'class':'error-message text-center','role':'alert','aria-live':'polite','hidden':True})
    form_tag.insert_before(error)
    if page=='register':
        form_tag.insert_before(fragment('<p class="trial-registration-note">Registration is open. Up to 5 free browser scan attempts per UTC day and 3 API trial attempts total. Shared limits apply; failed free attempts count. <a href="/docs#free-access-and-usage-limits">See limits</a>.</p>'))
        form_tag['data-terms-version']=TERMS_DOCUMENT['version'];form_tag['data-terms-sha256']=TERMS_DOCUMENT['sha256']
        consent=fragment('<label class="terms-consent"><input type="checkbox" id="acceptTerms" name="accept_terms" required><span>I have read and agree to the <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a>, including the simulation limitations and my responsibility for human oversight.</span></label>').label
        form_tag.select_one('[type=submit]').insert_before(consent)
        for element in soup.select('#rule-upper,#rule-lower,#rule-digit,#rule-special'):element.decompose()
        soup.select_one('#rule-len span:last-child').string='At least 12 characters'
    public_navigation(soup)
    soup.select_one('.brand').string='QRoadScan'
    heading=soup.select_one('h3')
    heading.name='h1'
    heading.string='Log in to your account' if page=='login' else 'Create your account'
    save(page,soup,'auth.mjs',extra_css=public_nav_css+(frontend/'auth.css').read_text())

# Single-page visual route workspace; account navigation remains shared.
planner=BeautifulSoup((ROOT/'cloudflare/frontend/planner.html').read_text(),'html.parser')
for placeholder in planner.find_all(attrs={'data-icon':True}):  # Include reusable <template> contents.
    name=placeholder['data-icon']
    placeholder.replace_with(fragment(f'<svg class="icon" aria-hidden="true"><use href="/images/tools.svg#{name}"></use></svg>').svg)
(PAGES/'quick-start.css').write_text((ROOT/'cloudflare/frontend/quick-start.css').read_text())
planner.head.append(planner.new_tag('link',rel='stylesheet',href='/pages/quick-start.css'))
save('dashboard',planner,'planner.mjs')
planner_page=PAGES/'dashboard.html'
planner_page.write_text(planner_page.read_text().replace('/pages/dashboard.css','/pages/planner.css'))

blog=parse('blog_index')
save('blog',blog,'navigation.mjs')
radar=BeautifulSoup(template('radar_page'),'html.parser')
save('radar',radar,'radar.mjs')
(PAGES/'radar.mjs').write_text("import './navigation.mjs';\n"+(ROOT/'static/js/radar.js').read_text())
example_files={'curl':'curl.sh','httpx':'httpx.py','requests':'requests.py','javascript':'javascript.mjs','go':'go.go','csharp':'csharp.cs','php':'php.php'}
route_examples=json.loads((ROOT/'cloudflare/frontend/quickstart/endpoint-examples.json').read_text())
(PAGES/'docs-examples.mjs').write_text('export const routeExamples='+json.dumps(route_examples)+';\n')
demo_root=ROOT/'examples/delivery-driver/public'
for name in ('delivery-demo.css','delivery-demo.mjs','delivery-demo-data.mjs'):
    (PAGES/name).write_text((demo_root/name).read_text())
demo_soup=BeautifulSoup((demo_root/'index.html').read_text(),'html.parser')
for element,attribute in [(demo_soup.select_one('link[rel=stylesheet]'),'href'),(demo_soup.select_one('script[type=module]'),'src')]:
    element[attribute]='/pages/'+element[attribute].removeprefix('./')
(PAGES/'delivery-demo.html').write_text(str(demo_soup))
(PAGES/'briefing-demo.css').write_text((ROOT/'examples/shared/public/briefing-demo.css').read_text())
for demo_name,prefix in [('truck-dispatch','fleet'),('aircraft-briefing','flight')]:
    demo_dir=ROOT/'examples'/demo_name/'public'
    (PAGES/(prefix+'-demo-data.mjs')).write_text((demo_dir/'briefing-demo-data.mjs').read_text())
    (PAGES/(prefix+'-demo.mjs')).write_text((ROOT/'examples/shared/public/briefing-demo.mjs').read_text().replace('./briefing-demo-data.mjs','./'+prefix+'-demo-data.mjs'))
    demo_page=BeautifulSoup((demo_dir/'index.html').read_text(),'html.parser')
    demo_page.select_one('link[rel=stylesheet]')['href']='/pages/briefing-demo.css'
    demo_page.select_one('script[type=module]')['src']='/pages/'+prefix+'-demo.mjs'
    (PAGES/(prefix+'-demo.html')).write_text(str(demo_page))
docs=BeautifulSoup((ROOT/'cloudflare/frontend/docs.html').read_text(),'html.parser')
manual=markdown.Markdown(extensions=['fenced_code','tables','toc'],extension_configs={'toc':{'toc_depth':'2-3'}})
reference=['| Method | Endpoint | Required scope | Purpose |','| --- | --- | --- | --- |']
api_spec=(PUBLIC/'openapi.yaml').read_text()
for path,block in re.findall(r'^  (/api/v1/[^:]+):\n(.*?)(?=^  /|^components:|\Z)',api_spec,re.M|re.S):
    for method,operation in re.findall(r'^    (get|post|put|delete|patch):\n(.*?)(?=^    (?:get|post|put|delete|patch):|\Z)',block,re.M|re.S):
        summary=re.search(r'^      summary: (.+)$',operation,re.M)
        scope=re.search(r'^      x-required-scope: (.+)$',operation,re.M)
        reference.append('| `'+method.upper()+'` | `'+path+'` | `'+(scope.group(1) if scope else 'Authenticated key')+'` | '+(summary.group(1) if summary else 'See OpenAPI')+' |')
manual_source=(ROOT/'cloudflare/frontend/docs-guide.md').read_text().replace('<!-- ENDPOINT_REFERENCE -->','\n'.join(reference))
full_examples='\n\n'.join('### '+key+' full route client\n\n```'+({'curl':'bash','httpx':'python','requests':'python','javascript':'javascript','go':'go','csharp':'csharp','php':'php'}[key])+'\n'+(ROOT/'cloudflare/frontend/quickstart'/name).read_text()+'\n```' for key,name in example_files.items())
manual_source=manual_source.replace('<!-- FULL_ROUTE_EXAMPLES -->',full_examples)
rendered=fragment(manual.convert(manual_source))
docs.select_one('#docsTOC').append(fragment(manual.toc))
container=docs.select_one('#docsContent');section=None
for child in list(rendered.contents):
    if getattr(child,'name',None)=='h2':
        section=docs.new_tag('section',attrs={'class':'doc-section','id':child.get('id')})
        child.attrs.pop('id',None);container.append(section)
    (section if section is not None else container).append(child)
save('docs',docs,'docs.mjs',(ROOT/'cloudflare/frontend/docs.css').read_text())

save('billing-return',BeautifulSoup((ROOT/'cloudflare/frontend/billing-return.html').read_text(),'html.parser'),'billing-return.mjs')

manifest={'name':'QRoadScan.com','short_name':'QRS','id':'/home','start_url':'/dashboard','scope':'/','display':'standalone','theme_color':'#0b0f17','background_color':'#0b0f17','icons':[{'src':f'/images/qrs-{size}.png','sizes':f'{size}x{size}','type':'image/png'} for size in (192,512)]}
(PUBLIC/'site.webmanifest').write_text(json.dumps(manifest))
print('Generated QRS pages and single-page visual route planner.')

# Account and operations consoles use one responsive design system.
verification_dialog = """<dialog id="verifyDialog"><form id="verifyForm"><span class="eyebrow">CONFIRM IT'S YOU</span><h2>Verify your identity</h2><p>Enter your current password and, if enrolled, verify your security key to unlock sensitive changes for five minutes.</p><label for="verifyPassword">Current password</label><input id="verifyPassword" type="password" autocomplete="current-password" maxlength="256" required><p id="verifyMessage" role="alert"></p><div class="button-row"><button type="submit" class="primary">Verify identity</button><button id="verifyCancel" type="button">Cancel</button></div></form></dialog>"""
for page,module in [('settings','settings.mjs'),('admin','admin.mjs'),('aircraft','aircraft.mjs')]:
    soup=BeautifulSoup((ROOT/'cloudflare/frontend'/f'{page}.html').read_text(),'html.parser')
    soup.body.append(fragment(verification_dialog))
    save(page,soup,module,(ROOT/'cloudflare/frontend/console.css').read_text()+((ROOT/'cloudflare/frontend/aircraft.css').read_text() if page=='aircraft' else ''))

login_path=PAGES/'login.html'
soup=BeautifulSoup(login_path.read_text(),'html.parser')
button=soup.new_tag('button',id='passkeySignIn',type='button',attrs={'class':'btn btn-outline-light btn-block mt-3','hidden':True})
button.string='Retry security-key verification'
soup.select_one('#authForm').insert_after(button)
cancel=soup.new_tag('button',id='cancelSecondFactor',type='button',attrs={'class':'btn btn-outline-light btn-block mt-3','hidden':True});cancel.string='Start sign-in again';button.insert_after(cancel)
login_path.write_text(str(soup))

(PAGES/'shared.css').write_text((PAGES/'shared.css').read_text()+'\n.qrs-terms-link{display:block;text-align:center;padding:16px;color:#91b6c9;font-size:12px}.terms-consent{display:flex!important;align-items:flex-start;gap:12px;margin:18px 0;color:#b6ccd9;font-size:13px;line-height:1.6}.terms-consent input{width:18px!important;min-height:18px!important;flex-shrink:0;margin-top:4px}.terms-consent span{display:block}.terms-consent a{color:#7bd9ef}\n')

# Bundle pinned WebAuthn browser code locally. No third-party script/CDN execution.
vendor=PUBLIC/'vendor';vendor.mkdir(exist_ok=True)
shutil.copyfile(ROOT/'cloudflare/node_modules/@simplewebauthn/browser/LICENSE.md',vendor/'webauthn.LICENSE.txt')
subprocess.run([str(ROOT/'cloudflare/node_modules/.bin/esbuild'),'@simplewebauthn/browser','--bundle','--format=esm','--minify','--legal-comments=inline','--outfile='+str(vendor/'webauthn.mjs')],cwd=ROOT/'cloudflare',check=True)

# Hash final bytes for every stylesheet/script and transitive module preload.
# SRI complements CSP; it does not protect against compromise of HTML and assets together.
def integrity(path):
    return 'sha384-'+base64.b64encode(hashlib.sha384(path.read_bytes()).digest()).decode()
def module_dependencies(path,seen):
    if path in seen:return
    seen.add(path)
    text=path.read_text()
    for spec in re.findall(r"(?:from\s*|import\s*\(?\s*)['\"]([^'\"]+)['\"]",text):
        target=PUBLIC/spec.lstrip('/') if spec.startswith('/') else path.parent/spec
        if spec.startswith(('/','.')) and target.is_file() and target.suffix in ('.js','.mjs'):
            module_dependencies(target.resolve(),seen)
for page_path in PAGES.glob('*.html'):
    soup=BeautifulSoup(page_path.read_text(),'html.parser')
    deps=set()
    for tag in soup.select('script[src],link[rel=stylesheet]'):
        src=tag.get('src') or tag.get('href')
        if not src.startswith('/'):raise ValueError('Non-local executable/style asset: '+src)
        asset=PUBLIC/src.lstrip('/')
        tag['integrity']=integrity(asset);tag['crossorigin']='anonymous'
        if tag.name=='script' and tag.get('type')=='module':module_dependencies(asset.resolve(),deps)
    for asset in sorted(deps):
        src='/'+str(asset.relative_to(PUBLIC.resolve()))
        tag=soup.new_tag('link',rel='modulepreload',href=src,integrity=integrity(asset),crossorigin='anonymous')
        soup.head.append(tag)
    page_path.write_text(str(soup))
(PUBLIC/'asset-integrity.json').write_text(json.dumps({'algorithm':'sha384','assets':{'/'+str(p.relative_to(PUBLIC)):integrity(p) for p in sorted(PUBLIC.rglob('*')) if p.suffix in ('.js','.mjs','.css')}},sort_keys=True))

# Server-rendered blog pages use these exact same pinned asset bytes.
(ROOT/'cloudflare/blog-assets.mjs').write_text('export const BLOG_ASSETS='+json.dumps({'css':integrity(PAGES/'blog-public.css'),'js':integrity(PAGES/'blog-public.mjs')})+';\n')

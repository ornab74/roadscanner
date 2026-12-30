"""Build the documentation from the handbook, runnable clients and public API contract."""
from collections import Counter
from html import escape
import json
import re

import markdown
import yaml
from bs4 import BeautifulSoup
from pygments import lex
from pygments.lexers import get_lexer_by_name
from pygments.token import Comment, Keyword, Literal, Name, String

from render_docs_api import reference_html

# Keep published fragments stable even when the titles or reading order change.
NAV = [
    ('Get started', [
        ('Overview', 'grid', 'overview'),
        ('App quick start', 'compass', 'quick-start-in-the-app'),
        ('API quick start', 'terminal', 'api-quick-start'),
        ('Interactive demos', 'screen', [
            ('Delivery driver', 'delivery-driver-demo'),
            ('Truck & aircraft', 'more-api-demo-apps'),
        ]),
    ]),
    ('Using QRoadScan', [
        ('Route planning', 'route', 'car-route-workflow'),
        ('Scene scanner', 'scan', 'scene-scanner'),
        ('GPS & voice', 'navigate', 'transparent-map-markers-and-gps-position'),
        ('Reading scores', 'meter', 'road-color-and-severity-interpretation'),
        ('Types of results', 'compare', 'what-the-different-outputs-mean'),
        ('Weather & maps', 'layers', 'rainviewer-controls-and-basemap-troubleshooting'),
        ('Vehicle garage', 'drive', [
            ('Profiles & vehicle types', 'garage-profiles-and-vehicle-types'),
            ('Images & map markers', 'vehicle-illustrations-phf-and-holiday-themes'),
            ('Motorcycles', 'motorcycle-guidance'),
            ('Trucks & trailers', 'trucks-18-wheelers-and-commercial-loads'),
            ('Rail advisory', 'train-and-rail-advisory'),
        ]),
        ('Aircraft', 'plane', [
            ('Briefing workflow', 'aircraft-briefing-workflow'),
            ('Aircraft profiles', 'helicopter-and-fixed-wing-profiles'),
            ('METAR & TAF', 'airport-weather-metar-and-taf'),
            ('Winds aloft', 'winds-aloft-jet-stream-context-and-units'),
            ('Fuel scenarios', 'fuel-and-wind-scenario-arithmetic'),
            ('Traffic coverage', 'opensky-traffic-coverage-and-failures'),
        ]),
    ]),
    ('Developers', [
        ('API reference', 'code', 'endpoint-reference'),
        ('Keys & permissions', 'key', 'authentication-permissions-and-key-lifecycle'),
        ('Integration guides', 'book', [
            ('Request lifecycle', 'authentication-and-request-lifecycle'),
            ('Response formats', 'endpoint-reference-and-response-shapes'),
            ('Route from two points', 'create-a-route-from-endpoints'),
            ('Visual route analysis', 'visual-road-route-api'),
            ('Compare routes', 'comparing-route-proposals'),
            ('Scene scans', 'submit-a-scene-scan'),
            ('Manage vehicles', 'create-and-update-vehicles-through-the-api'),
            ('Markers & advice', 'activate-a-vehicle-retrieve-a-marker-and-request-advice'),
            ('Private illustrations', 'generate-and-retrieve-a-private-vehicle-illustration'),
            ('Aircraft API', 'aircraft-api-end-to-end-example'),
            ('Reports & pagination', 'reports-and-signed-pagination'),
            ('Deployment checklist', 'integration-architecture-and-operational-checklist'),
        ]),
        ('Code examples', 'file', [
            ('Complete route clients', 'complete-route-integration-examples'),
            ('Python · httpx', 'python-with-httpx'),
            ('Python · async httpx', 'python-with-async-httpx'),
            ('Python · requests', 'python-with-requests'),
            ('Python · server', 'python-server-client-example'),
            ('JavaScript · fetch', 'javascript-server-client-example'),
            ('JavaScript · Axios', 'javascript-with-axios'),
            ('TypeScript · fetch', 'typescript-with-fetch'),
            ('Go', 'go-client-example'),
            ('C#', 'c-sharp-client-example'),
            ('PHP · cURL', 'php-curl-client-example'),
        ]),
        ('Operation recovery', 'history', 'operation-status-and-idempotent-recovery'),
        ('Errors & retries', 'alert', 'errors-request-ids-and-retries'),
        ('Rate limits', 'meter', 'rate-limits-quotas-and-cost-controls'),
    ]),
    ('Account & help', [
        ('Free usage & limits', 'wallet', 'free-access-and-usage-limits'),
        ('Account & privacy', 'shield', 'account-credits-and-privacy-basics'),
        ('Security keys', 'key', 'browser-sessions-csrf-and-security-keys'),
        ('Billing', 'file', 'stripe-sandbox-billing'),
        ('Troubleshooting', 'help', 'troubleshooting-and-frequently-asked-questions'),
        ('Data sources & limits', 'layers', 'provider-attribution-and-implementation-limits'),
        ('Administration', 'settings', [
            ('Console & support', 'administrator-console-and-support-operations'),
            ('Blog publishing', 'admin-blog-publishing'),
            ('Runtime settings', 'administrator-runtime-settings'),
        ]),
    ]),
]

CLIENTS = {
    'curl': ('cURL', 'bash', 'curl.sh'),
    'httpx': ('Python · httpx', 'python', 'httpx.py'),
    'requests': ('Python · requests', 'python', 'requests.py'),
    'javascript': ('JavaScript', 'javascript', 'javascript.mjs'),
    'go': ('Go', 'go', 'go.go'),
    'csharp': ('C#', 'csharp', 'csharp.cs'),
    'php': ('PHP', 'php', 'php.php'),
}
LANGUAGES = {'bash': 'Shell', 'json': 'JSON', 'csharp': 'C#', 'php': 'PHP', 'javascript': 'JavaScript',
             'typescript': 'TypeScript', 'text': 'Text'}
KEY_EXAMPLES = {
    'curl': ('cURL', 'bash', r'''curl --fail-with-body --silent --show-error \
  https://ride.qroadscan.com/api/v1/key \
  -H "Authorization: Bearer $QRS_API_KEY"'''),
    'python': ('Python', 'python', '''import json, os
from urllib.request import Request, urlopen

request = Request("https://ride.qroadscan.com/api/v1/key",
    headers={"Authorization": "Bearer " + os.environ["QRS_API_KEY"]})
with urlopen(request, timeout=15) as response:
    print(json.load(response)["scopes"])'''),
    'javascript': ('Node.js', 'javascript', '''const response = await fetch("https://ride.qroadscan.com/api/v1/key", {
  headers: { Authorization: "Bearer " + process.env.QRS_API_KEY },
  redirect: "error",
  signal: AbortSignal.timeout(15000)
});
if (!response.ok) throw new Error("HTTP " + response.status);
console.log((await response.json()).scopes);'''),
}


def fragment(source):
    return BeautifulSoup(source, 'html.parser')


def icon(name):
    return f'<i data-icon="{name}"></i>'


def navigation(count):
    pages = {}
    parts = []

    def link(label, slug, group, picture=''):
        if slug in pages:
            raise ValueError('Duplicate documentation entry: ' + slug)
        pages[slug] = (label, group)
        badge = f'<span class="nav-count">{count}</span>' if slug == 'endpoint-reference' else ''
        return f'<a href="#{slug}">{picture}{escape(label)}{badge}</a>'

    for group, entries in NAV:
        parts.append(f'<section class="rail-section"><h2>{escape(group)}</h2>')
        for label, picture, item in entries:
            if isinstance(item, list):
                parts.append(f'<details><summary>{icon(picture)}{escape(label)}{icon("chevron")}</summary><div>')
                parts.extend(link(title, slug, label) for title, slug in item)
                parts.append('</div></details>')
            else:
                parts.append(link(label, item, group, icon(picture)))
        parts.append('</section>')
    return pages, ''.join(parts)


def highlight(source, language):
    # Preserve the original source as textContent for selecting and copying.
    lexer = get_lexer_by_name(language, stripnl=False, ensurenl=False)
    tokens = []
    for token, value in lex(source, lexer):
        style = ''
        if token in Comment:
            style = 'cm'
        elif token in String:
            style = 'str'
        elif token in Keyword or token in Name.Builtin:
            style = 'kw'
        elif token in Literal or token in Name.Variable:
            style = 'var'
        elif token in Name.Function or token in Name.Tag or token in Name.Class:
            style = 'fn'
        if tokens and tokens[-1][0] == style:
            tokens[-1][1] += value
        else:
            tokens.append([style, value])
    if ''.join(value for _, value in tokens) != source:
        raise ValueError(f'{language} lexer altered the source')
    output = []
    for style, value in tokens:
        safe = escape(value, quote=False)
        output.append(f'<span class="{style}">{safe}</span>' if style else safe)
    return ''.join(output)


def code_block(source, language):
    label = LANGUAGES.get(language, language.capitalize())
    expand = ''
    if len(source.splitlines()) > 18:
        expand = '<button type="button" class="expand-code" aria-expanded="false">Expand</button>'
    return (f'<div class="code-block"><div class="code-tools"><span>{label}</span>{expand}'
            '<button type="button" class="wrap-code" aria-pressed="false">Wrap</button>'
            f'<button type="button" class="copy-code">{icon("copy")}Copy</button></div>'
            f'<pre tabindex="0" aria-label="{label} code"><code class="language-{language}">'
            f'{highlight(source, language)}</code></pre></div>')


def examples(slug, clients):
    tabs, panels = [], []
    for index, (key, (title, language, source)) in enumerate(clients.items()):
        name = slug+'-'+key
        selected = 'true' if not index else 'false'
        tabs.append(f'<button type="button" role="tab" id="tab-{name}" aria-controls="{name}" '
                    f'aria-selected="{selected}">{escape(title)}</button>')
        panels.append(f'<div id="{name}" role="tabpanel" aria-labelledby="tab-{name}">'
                      f'{code_block(source, language)}</div>')
    return ('<div class="examples"><div role="tablist" aria-label="Example language">' +
            ''.join(tabs) + '</div>' + ''.join(panels) + '</div>')


def permalink(slug, title, full=False):
    return (f'<button type="button" class="permalink" data-anchor="{slug}" '
            f'aria-label="Copy link to {escape(title)}" title="Copy link">{icon("link")}'
            + ('Copy link' if full else '') + '</button>')


def article(slug, content, pages):
    label, group = pages[slug]
    header = content.find('h2')
    header.name = 'h1'
    del header['id']
    header['id'] = 'title-'+slug
    if slug == 'complete-route-integration-examples':
        for key, (_, _, file) in CLIENTS.items():
            filename = 'Program.cs' if key == 'csharp' else 'route.' + file.split('.')[-1]
            controls = content.find(id=key+'-full-route-client').find_next(class_='code-tools')
            controls.select_one('.copy-code').insert_before(fragment(
                f'<button type="button" class="download-code" data-filename="{filename}" '
                f'aria-label="Download {filename}" title="Download {filename}">'
                f'{icon("download")}<span>Download</span></button>'))
    crumbs = (f'<div class="crumbs"><a href="#overview">Docs</a>{icon("chevron")}'
              f'<span>{escape(group)}</span>{permalink(slug, label, True)}</div>')
    outline = []
    for heading in content.find_all('h3', id=True):
        title = heading.get_text()
        outline.append(f'<a href="#{heading["id"]}">{escape(title)}</a>')
        heading.name = 'h2'
        heading.append(fragment(permalink(heading['id'], title)))
    toc = ''
    if outline:
        toc = ('<details class="page-toc" open><summary>On this page'+icon('chevron')+
               '</summary><nav aria-label="On this page">'+''.join(outline)+'</nav></details>')
    order = list(pages)
    number = order.index(slug)
    pager = []
    for direction, delta in [('Previous', -1), ('Next', 1)]:
        if number + delta >= len(order):
            continue
        target = order[number+delta]
        pager.append(f'<a href="#{target}" rel="{"prev" if delta < 0 else "next"}">'
                     f'<small>{direction}</small><span>{escape(pages[target][0])}</span>'
                     + icon('back' if delta < 0 else 'arrow') + '</a>')
    page = fragment(f'<article class="doc-section" id="{slug}" data-group="{escape(group)}" '
                    f'data-label="{escape(label)}" aria-labelledby="title-{slug}">'
                    f'<div class="article-head">{crumbs}</div>{toc}<div class="prose"></div>'
                    f'<nav class="pager" aria-label="More guides">{"".join(pager)}</nav></article>')
    page.select_one('.article-head').append(header)
    page.select_one('.prose').append(content)
    return page


def render_docs(frontend, public):
    docs = fragment((frontend/'docs.html').read_text())
    spec = yaml.safe_load((public/'openapi.yaml').read_text())
    api = fragment(reference_html(spec))
    pages, rail = navigation(len(api.select('details.operation')))
    docs.select_one('#docsTOC').append(fragment(rail))
    docs.select_one('#firstExample').replace_with(fragment(examples('check-key', KEY_EXAMPLES)))
    handbook = (frontend/'docs-guide.md').read_text()
    samples = frontend/'quickstart'
    full_examples = '\n\n'.join(
        f'### {title.replace("#", "&#35;")} {{#{key}-full-route-client}}\n\n```{language}\n{(samples/file).read_text().rstrip()}\n```'
        for key, (title, language, file) in CLIENTS.items()
    )
    handbook = handbook.replace('<!-- FULL_ROUTE_EXAMPLES -->', full_examples)
    for slot in ('ENDPOINT_REFERENCE', 'ROUTE_EXAMPLES', 'CHECK_KEY'):
        handbook = handbook.replace('<!-- '+slot+' -->', f'<div id="{slot}"></div>')
    rendered = fragment(markdown.markdown(handbook, extensions=['fenced_code', 'tables', 'toc', 'attr_list']))
    rendered.select_one('#ENDPOINT_REFERENCE').replace_with(api)
    for pre in rendered.select('pre'):
        language = pre.code.get('class', ['language-text'])[0].removeprefix('language-')
        pre.replace_with(fragment(code_block(pre.code.get_text().rstrip('\n'), language)))
    for table in rendered.select('table'):
        title = table.find_previous(['h2', 'h3']).get_text()
        table.wrap(docs.new_tag('div', attrs={'class': 'scroll-table', 'tabindex': '0',
                                               'role': 'region', 'aria-label': title+' table'}))
        headers = table.find_all('th')
        for th in headers:
            th['scope'] = 'col'
        if len(headers) >= 3:
            table['class'] = 'stacked'
            for row in table.tbody.find_all('tr'):
                for header, cell in zip(headers, row.find_all('td'), strict=True):
                    label = docs.new_tag('span', attrs={'class': 'cell-label', 'aria-hidden': 'true'})
                    label.string = header.get_text()
                    cell.insert(0, label)
    for image in rendered.select('img'):
        image['loading'] = 'lazy'
    snippets = json.loads((samples/'endpoint-examples.json').read_text())
    for key in CLIENTS:
        if key not in snippets:
            raise ValueError('Missing quick start client for '+key)
    clients = {key: (title, lang, snippets[key].rstrip('\n')) for key, (title, lang, _) in CLIENTS.items()}
    rendered.select_one('#ROUTE_EXAMPLES').replace_with(fragment(examples('route-code', clients)))
    rendered.select_one('#CHECK_KEY').replace_with(fragment(examples('key-code', KEY_EXAMPLES)))
    sections = {}
    section = None
    for child in list(rendered.contents):
        if child.name == 'h2':
            section = sections[child['id']] = fragment('')
        if section is None:
            raise ValueError('The handbook must begin with a level-two heading')
        section.append(child)
    unmatched = sections.keys() ^ (pages.keys() - {'overview'})
    if unmatched:
        raise ValueError('Documentation navigation and chapters disagree: ' + str(sorted(unmatched)))
    container = docs.select_one('#chapters')
    for slug in pages:
        if slug != 'overview':
            container.append(article(slug, sections[slug], pages))
    sprites = {
        name: sprite for sprite in ['tools', 'docs-icons']
        for name in re.findall(r'<symbol id="([^"]+)"', (public/'images'/(sprite+'.svg')).read_text())
    }
    for placeholder in docs.find_all(attrs={'data-icon': True}):
        name = placeholder['data-icon']
        placeholder.replace_with(fragment(f'<svg class="icon icon-{name}" aria-hidden="true">'
                                          f'<use href="/images/{sprites[name]}.svg#{name}"></use></svg>').svg)
    ids = Counter(tag['id'] for tag in docs.find_all(id=True))
    duplicates = [key for key, count in ids.items() if count != 1]
    missing = {a['href'][1:] for a in docs.select('a[href^="#"]')} - ids.keys()
    if duplicates or missing:
        raise ValueError(f'Duplicate ids {duplicates}, missing targets {sorted(missing)}')
    return docs

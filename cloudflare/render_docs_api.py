"""Generate the public reference from the same OpenAPI file readers download."""
from collections import defaultdict
from html import escape
import json
import re
import shlex

GROUPS = {
    'Account and keys': ('key', 'account', 'capabilities'),
    'Routes': ('routes', 'route/geocode', 'route/atlas', 'route/analyze'),
    'Scene scans': ('scans',),
    'Reports and operations': ('reports', 'operations'),
    'Vehicles and images': ('garage',),
    'Aircraft': ('aviation',),
}


def guide_for(path):
    if path.startswith('garage/'):
        if path.endswith('/image'):
            return 'generate-and-retrieve-a-private-vehicle-illustration'
        if path.endswith(('/guidance', '/marker', '/active')):
            return 'activate-a-vehicle-retrieve-a-marker-and-request-advice'
        return 'create-and-update-vehicles-through-the-api'
    return {
        'key': 'authentication-permissions-and-key-lifecycle',
        'capabilities': 'api-quick-start',
        'account': 'free-access-and-usage-limits',
        'scans': 'submit-a-scene-scan',
        'routes': 'create-a-route-from-endpoints',
        'route': 'visual-road-route-api',
        'reports': 'reports-and-signed-pagination',
        'operations': 'operation-status-and-idempotent-recovery',
        'aviation': 'aircraft-api-end-to-end-example'
    }[path.split('/')[0]]


def schema_object(spec, obj):
    """Resolve local references and compose the fields of allOf request bodies."""
    if '$ref' in obj:
        node = spec
        if not obj['$ref'].startswith('#/'):
            raise ValueError('Only local OpenAPI references are supported')
        for key in obj['$ref'][2:].split('/'):
            node = node[key]
        return schema_object(spec, node)
    if 'allOf' not in obj:
        return obj
    merged = {'properties': {}, 'required': [], 'type': 'object'}
    for part in obj['allOf']:
        resolved = schema_object(spec, part)
        merged['properties'].update(resolved.get('properties', {}))
        merged['required'].extend(resolved.get('required', []))
    return merged


def constraint_text(obj):
    details = []
    def printable(value):
        return value if isinstance(value, str) else json.dumps(value)
    if 'const' in obj:
        details.append('Always ' + printable(obj['const']))
    if 'enum' in obj:
        details.append(' · '.join(map(printable, obj['enum'])))
    if 'default' in obj:
        details.append('Default ' + (printable(obj['default']) or 'empty string'))
    if 'pattern' in obj:
        details.append('Pattern ' + obj['pattern'])
    if 'minimum' in obj and 'maximum' in obj:
        details.append(f"{obj['minimum']} to {obj['maximum']}")
    elif 'minimum' in obj:
        details.append('Minimum ' + str(obj['minimum']))
    elif 'maximum' in obj:
        details.append('Maximum ' + str(obj['maximum']))
    for label, suffix in [('Length', 'characters'), ('Items', 'items')]:
        low, high = obj.get('min'+label), obj.get('max'+label)
        if low is not None and high is not None:
            details.append(f'{low}–{high} {suffix}')
        elif high is not None:
            details.append(f'Up to {high} {suffix}')
        elif low is not None:
            details.append(f'At least {low} {suffix}')
    if obj.get('description'):
        details.append(obj['description'])
    return ' · '.join(details)


def field(spec, name, schema, required, location='', depth=0):
    obj = schema_object(spec, schema)
    kind = obj.get('type', 'object' if 'properties' in obj else '')
    if isinstance(kind, list):
        kind = ' or '.join(kind)
    if not kind and 'const' in obj:
        kind = 'boolean' if isinstance(obj['const'], bool) else 'string'
    if obj.get('format'):
        kind = (kind+' · '+obj['format']).strip(' ·')
    if 'oneOf' in obj:
        kind = ' or '.join(s.get('type', 'object') for s in obj['oneOf'])
    item = schema_object(spec, obj['items']) if 'items' in obj else {}
    if item and isinstance(item.get('type'), str):
        kind += ' of ' + item['type'] + 's'
    info = escape(' · '.join(filter(None, [location, kind])))
    detail = constraint_text(obj)
    label = '<b>Required</b>' if required else '<span>Optional</span>'
    nested_info = ''
    child = item if item else obj
    if child.get('properties') and depth < 5:
        summary = 'Item fields' if item else 'Object fields'
        nested_info = f'<details class="nested"><summary>{summary}</summary>' + fields(spec, child, depth+1) + '</details>'
    return (f'<div class="api-field"><dt><code>{escape(name)}</code>{label}</dt>'
            f'<dd><small>{info}</small>' + (f'<p>{escape(detail)}</p>' if detail else '') + nested_info + '</dd></div>')


def fields(spec, obj, depth=0):
    props = obj.get('properties', {})
    return '<dl class="api-fields">' + ''.join(
        field(spec, key, val, key in obj.get('required', []), depth=depth)
        for key, val in props.items()
    ) + '</dl>'


def curl_request(spec, method, path, op, params):
    """Use public examples where possible. Private data and captures stay in local files."""
    suffix = path.removeprefix('/api/v1/')
    files = {
        'garage/vehicles/{vehicle_id}': ('vehicle-update.json', 'the full profile and its current version'),
        'route/analyze': ('route-with-real-capture.json', 'your georeferenced map capture and its bounds'),
        'aviation/snapshot': ('briefing.json', 'an owned aircraft ID and your briefing inputs'),
        'aviation/briefing': ('briefing.json', 'an owned aircraft ID and your briefing inputs'),
    }
    intro = []
    if method == 'delete':
        intro.append('This permanently removes the selected profile from your garage. Verify the vehicle ID first.')
    if method == 'put':
        intro.append('Running this command changes your saved garage.')
    if method == 'post' and suffix == 'garage/vehicles':
        intro.append('Running this example creates a new vehicle.')
    if any(p['name'] == 'Idempotency-Key' for p in params):
        notice = 'Uses one paid credit once generation starts.' if suffix.endswith('/image') else 'Uses one scan attempt.'
        intro.append(notice+' Set <code>QRS_REQUEST_ID</code> to a fresh UUID once per new operation.')
    required_vars = [p['name'].upper() for p in params if p['in'] == 'path']
    if suffix == 'garage/active':
        required_vars.append('VEHICLE_ID')
    if required_vars:
        intro.append('Set '+', '.join(f'<code>{key}</code>' for key in required_vars)+' to your own resource ID.')
    target = spec['servers'][0]['url'] + re.sub(r'\{(\w+)\}', lambda m: '$'+m[1].upper(), path)
    binary = method == 'get' and suffix.endswith(('/image', '/marker'))
    fail = '--fail' if binary else '--fail-with-body'
    args = [f'curl {fail} --silent --show-error --max-time 240',
            f'-X {method.upper()} "{target}"', '-H "Authorization: Bearer $QRS_API_KEY"']
    ready = ['QRS_API_KEY', *required_vars]
    if any(p['name'] == 'Idempotency-Key' for p in params):
        args.append('-H "Idempotency-Key: $QRS_REQUEST_ID"')
        ready.append('QRS_REQUEST_ID')
    if 'requestBody' in op:
        args.append("-H 'Content-Type: application/json'")
        media = op['requestBody']['content']['application/json']
        if 'example' in media:
            args.append('--data-raw ' + shlex.quote(json.dumps(media['example'], indent=2)))
        elif suffix == 'garage/active':
            args.append(r'''--data-raw "{\"vehicle_id\":\"$VEHICLE_ID\"}"''')
        else:
            filename, contents = files[suffix]
            intro.append(f'Prepare <code>{filename}</code> with {contents} using the <a href="#{guide_for(suffix)}">guide</a>.')
            args.append('--data-binary @'+filename)
    if binary:
        args.append('--output ' + ('vehicle.png' if suffix.endswith('/image') else 'marker.svg'))
    guard = ': ' + ' '.join('"$'+'{'+key+':?Set '+key+'}"' for key in ready)
    command = guard + ' &&\n' + ' \\\n  '.join(args)
    note = f'<p>{" ".join(intro)}</p>' if intro else ''
    return ('<details class="request-example"><summary>cURL example<i data-icon="chevron"></i></summary>' +
            note + '<pre><code class="language-bash">' + escape(command) + '</code></pre></details>')


def operation_html(spec, method, path, op, params):
    suffix = path.removeprefix('/api/v1/')
    slug = method+'-'+re.sub('[^a-z0-9]+', '-', suffix).strip('-')
    scope = op.get('x-required-scope')
    permission = f'<code>{escape(scope)}</code>' if scope else 'Any valid key'
    heading = escape(op['summary'])
    route = escape(path)
    parts = [
        f'<details class="operation" data-method="{method}" id="{slug}">',
        f'<summary><span class="http {method}">{method.upper()}</span><code>{route}</code>'
        f'<span class="op-summary">{heading}</span><i data-icon="chevron"></i></summary>',
        '<div class="op-detail">',
        f'<div class="op-tools"><button type="button" class="copy-url" data-copy="{route}"><i data-icon="copy"></i>Copy URL</button>'
        f'<button type="button" class="permalink" data-anchor="{slug}"><i data-icon="link"></i>Copy link</button></div>',
        f'<p>Bearer key · {permission}</p>'
    ]
    if op.get('description'):
        parts.append('<p>'+escape(op['description'])+'</p>')
    parts.append(curl_request(spec, method, path, op, params))
    if params:
        parts.append('<h3>Parameters</h3><dl class="api-fields">')
        for p in params:
            parts.append(field(spec, p['name'], p['schema'], p.get('required'), p['in']))
        parts.append('</dl>')
    body = op.get('requestBody')
    if body:
        request = schema_object(spec, body['content']['application/json']['schema'])
        parts.append('<h3>JSON body'+('' if body.get('required') else ' · optional')+'</h3>')
        if request.get('properties'):
            parts.append(fields(spec, request))
        elif request.get('maxProperties') == 0:
            parts.append('<p>Send an empty JSON object <code>{}</code>.</p>')
        else:
            raise ValueError(f'Missing body schema for {method} {path}')
    parts.append('<h3>Responses</h3><dl class="responses">')
    response_body = None
    for code, response in sorted(op['responses'].items()):
        parts.append(f'<div><dt>{code}</dt><dd>{escape(response["description"])}</dd></div>')
        if code.startswith('2'):
            raw = response.get('content', {}).get('application/json', {}).get('schema', {})
            schema = schema_object(spec, raw)
            if schema.get('properties'):
                response_body = schema
    parts.append('</dl>')
    if response_body:
        parts.append('<details class="nested"><summary>Documented response fields</summary>' +
                     fields(spec, response_body) + '</details>')
    parts.append(f'<a class="op-guide" href="#{guide_for(suffix)}">Read the guide <i data-icon="arrow"></i></a>'
                 '</div></details>')
    return ''.join(parts)


def reference_html(spec):
    groups = defaultdict(list)
    methods = set()
    for path, item in spec['paths'].items():
        suffix = path.removeprefix('/api/v1/')
        group = next(name for name, prefixes in GROUPS.items()
                     if any(suffix == value or suffix.startswith(value+'/') for value in prefixes))
        for method, op in item.items():
            if method == 'parameters':
                continue
            methods.add(method)
            params = item.get('parameters', []) + op.get('parameters', [])
            groups[group].append(operation_html(spec, method, path, op, params))
    total = sum(map(len, groups.values()))
    content = [
        f'<div id="apiExplorer" data-total="{total}">',
        '<div class="api-filter"><label><i data-icon="search"></i>'
        '<input id="endpointFilter" type="search" aria-label="Filter endpoints" placeholder="Filter by endpoint or scope" autocomplete="off"></label>',
        '<div class="methods" role="group" aria-label="HTTP method">',
        '<button type="button" data-method="all" aria-pressed="true">All</button>',
        *(f'<button type="button" data-method="{m}" aria-pressed="false">{m.upper()}</button>'
          for m in ('get', 'post', 'put', 'patch', 'delete') if m in methods),
        '</div><div class="filter-state"><span role="status" id="filterCount"></span>'
        '<button type="button" id="resetFilter" hidden>Clear filters</button></div></div>',
    ]
    for name in GROUPS:
        slug = 'api-'+name.lower().replace(' ', '-')
        content.append(f'<section class="api-group"><h3 id="{slug}">{name}</h3>')
        content.extend(groups[name])
        content.append('</section>')
    content.append('</div>')
    return ''.join(content)

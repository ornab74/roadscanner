"""Check the public handbook after building it, using the frontend requirements and Bash.

A shell function captures only the generated cURL arguments. No request is sent.
Run from the repository root with python tests/check_docs.py.
"""
from pathlib import Path
import json
import re
import shutil
import subprocess
import tempfile

from bs4 import BeautifulSoup
import yaml

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT/'cloudflare/public'
QUICKSTART = ROOT/'cloudflare/frontend/quickstart'
SPEC = yaml.safe_load((PUBLIC/'openapi.yaml').read_text())
DOCS = BeautifulSoup((PUBLIC/'pages/docs.html').read_text(), 'html.parser')
ENV = {
    'PATH': '',
    'QRS_API_KEY': 'docs-test-only',
    'QRS_REQUEST_ID': '3e4c0cce-d8d5-49fd-b7dd-2446e158e25c',
    'VEHICLE_ID': '8395c132-6e34-49a2-8eef-1032cfe99c27',
    'REPORT_ID': '42',
    'OPERATION_ID': '2aa68e20-160f-4b88-a70c-f2025dbd441d',
}


def check_navigation():
    ids = [node['id'] for node in DOCS.select('[id]')]
    assert len(ids) == len(set(ids))
    assert not DOCS.select('script:not([src]),[onclick],[onerror]')
    for tag in DOCS.select('[aria-controls],[aria-labelledby],[aria-describedby],[for]'):
        for attr in ('aria-controls', 'aria-labelledby', 'aria-describedby', 'for'):
            assert set(tag.get(attr, '').split()) <= set(ids), (tag.name, attr)
    for link in DOCS.select('a[href^="#"]'):
        assert link['href'][1:] in ids, link
    for file in (PUBLIC/'pages').glob('*.html'):
        for href in re.findall('href="/docs#([^"]+)"', file.read_text()):
            assert href in ids, (file, href)
    for image in DOCS.select('img'):
        assert (PUBLIC/image['src'].lstrip('/')).is_file() and image.has_attr('alt'), image
    for element in DOCS.select('use'):
        file, symbol = element['href'].split('#')
        assert f'id="{symbol}"' in (PUBLIC/file.lstrip('/')).read_text()
    articles = [node['id'] for node in DOCS.select('#docsContent article')]
    assert articles == [node['href'][1:] for node in DOCS.select('#docsTOC a')]
    for i, entry in enumerate(articles[1:], start=1):
        page = DOCS.find(id=entry)
        assert page.select_one('.pager [rel=prev]')['href'] == '#'+articles[i-1]
        assert len(page.select('h1')) == 1
        if i+1 < len(articles):
            assert page.select_one('.pager [rel=next]')['href'] == '#'+articles[i+1]
        assert [heading['id'] for heading in page.select('.prose h2')] == [
            link['href'][1:] for link in page.select('.page-toc a')]
    print(f'Checked navigation, outlines, incoming links, images and identifiers across {len(articles)} pages.')


def args_for(code, env=ENV):
    with tempfile.TemporaryDirectory() as tmp:
        result = subprocess.run(
            [shutil.which('bash'), '--noprofile', '--norc', '-c', r'''function curl() { printf '%s\0' "$@"; }
''' + code],
            capture_output=True, text=True, check=True, cwd=tmp, env=env, timeout=4)
    return result.stdout.rstrip('\0').split('\0')


def check_operations():
    expected = {(method, path): op for path, item in SPEC['paths'].items()
                for method, op in item.items() if method != 'parameters'}
    for node in DOCS.select('details.operation'):
        path = node.select_one('summary code').get_text()
        method = node['data-method']
        op = expected.pop((method, path))
        scope = op.get('x-required-scope', 'Any valid key')
        assert scope in node.select_one('.op-detail > p').get_text()
        assert {dt.get_text() for dt in node.select('.responses dt')} == set(op['responses'])
        for response in op['responses'].values():
            assert set(response) <= {'description', 'headers', 'content', 'links'}, (method, path)
        code = node.select_one('.request-example pre code').get_text()
        args = args_for(code)
        assert args[args.index('-X')+1] == method.upper()
        assert args[args.index('-X')+2] == SPEC['servers'][0]['url'] + re.sub(
            r'\{(\w+)\}', lambda match: ENV[match[1].upper()], path)
        assert 'Authorization: Bearer ' + ENV['QRS_API_KEY'] in args
        if any(p['name'] == 'Idempotency-Key' for p in op.get('parameters', [])):
            assert 'Idempotency-Key: ' + ENV['QRS_REQUEST_ID'] in args
        if 'requestBody' in op:
            assert 'Content-Type: application/json' in args
            media = op['requestBody']['content']['application/json']
            if '--data-raw' in args:
                data = json.loads(args[args.index('--data-raw')+1])
                assert data == media.get('example', {'vehicle_id': ENV['VEHICLE_ID']}), (path, data)
            else:
                assert '--data-binary' in args
                assert args[args.index('--data-binary')+1] in {
                    '@vehicle-update.json', '@route-with-real-capture.json', '@briefing.json'}
        for parameter in SPEC['paths'][path].get('parameters', []) + op.get('parameters', []):
            assert parameter['name'] in [tag.get_text() for tag in node.select('.api-field dt code')]
        assert node.select_one('.op-guide')['href'].startswith('#')
    assert not expected, expected
    print(f'Checked all {len(DOCS.select(".operation"))} cURL commands, scopes, parameters and responses.')


def check_examples():
    snippets = json.loads((QUICKSTART/'endpoint-examples.json').read_text())
    for key, snippet in snippets.items():
        actual = DOCS.select_one(f'#route-code-{key} pre code').get_text()
        assert actual == snippet.rstrip('\n'), key
        heading = DOCS.find(id=key+'-full-route-client')
        filename = next(QUICKSTART.glob(key+'.*'))
        assert heading.find_next('pre').get_text() == filename.read_text().rstrip(), key
    for block in DOCS.select('code.language-json'):
        json.loads(block.get_text())
    for block in DOCS.select('code.language-python'):
        compile(block.get_text(), '<docs>', 'exec')
    for block in DOCS.select('code.language-bash'):
        subprocess.run([shutil.which('bash'), '-n'], input=block.get_text(), text=True, check=True)
    for block in DOCS.select('#overview code.language-bash, #key-code-curl code.language-bash'):
        args = args_for(block.get_text())
        assert 'https://ride.qroadscan.com/api/v1/key' in args
        assert 'Authorization: Bearer ' + ENV['QRS_API_KEY'] in args
    print('Verified the seven focused and full clients, key checks and JSON, Python and shell syntax.')


if __name__ == '__main__':
    check_navigation()
    check_operations()
    check_examples()

"""Bounded, offline regression runner. Keep the Paper kit and private cases outside Git."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import time


APP = Path(__file__).resolve().parents[1]
HOST = platform.node().split('.')[0].upper()
if HOST != 'KAUFWAGON' or HOST != os.getenv('VESTA_QA_LAPTOP'):
    sys.exit(2)
LAB = Path.home() / 'Vesta-lab'
os.chdir(APP)
os.environ.update(TEMP=str(LAB), TMP=str(LAB), PYTHONPATH=str(APP.parent/'python-qa'),
                  PLAYWRIGHT_BROWSERS_PATH=str(APP.parent/'engines'), B='http://127.0.0.1:8898',
                  VESTA_PEOPLE_SHOTS=str(LAB), NO_PROXY='127.0.0.1,localhost')
for k in ('IPHONE','HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','DEBUG','PWDEBUG','NODE_DEBUG','NODE_OPTIONS'):
    os.environ.pop(k, None)
os.environ.update(HTTP_PROXY='http://127.0.0.1:1', HTTPS_PROXY='http://127.0.0.1:1')

def revision():
    head = subprocess.check_output(['git','rev-parse','HEAD'], text=True).strip()
    digest = hashlib.sha256()
    for folder in ('client','shared','worker','scripts','test','dist'):
        for file in sorted(Path(folder).rglob('*')):
            if file.suffix in ('.ts','.tsx','.js','.mjs','.py','.html','.css','.wasm','.task','.json'):
                digest.update(str(file).encode())
                digest.update(file.read_bytes())
    return head, digest.hexdigest()

def record(**data):
    row = dict(version=1, time=dt.datetime.now(dt.timezone.utc).isoformat(), **data)
    with (LAB/'ledger.jsonl').open('a',encoding='utf8') as out:
        print(json.dumps(row),file=out)
    print(json.dumps(row),flush=True)

def run(name, args, limit=300, **env):
    start = time.time()
    log = LAB / f'{time.time_ns()}-{name}.log'
    code = 1
    with log.open('wb') as output:
        proc = subprocess.Popen(args, env={**os.environ, **env}, stdout=output,
                                stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            code = proc.wait(timeout=min(limit,max(1,deadline-start)))
        except subprocess.TimeoutExpired:
            subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],capture_output=True)
            proc.wait(timeout=10)
            code = 124
    if name.startswith('clumsy') and not log.read_bytes().strip().endswith(b'FAILED: nothing'):
        code = 1
    if name in ('server', *filters) and b' passed' not in log.read_bytes():
        code = code or 2
    record(suite=name, exit=code, seconds=round(time.time()-start,2), log=log.name, **stamp)
    return code

def phone(name, *args, **env):
    return run(name, [sys.executable, '-u', 'test/phone/'+name.split('-')[0]+'.py', *args], 600, **env)

def recovery(quick=False):
    # Use the repository's mock API, bound only to this computer.
    src = Path('test/phone/fake.mjs').read_text().replace('../../dist',Path('dist').resolve().as_uri())
    listener = '.listen(8898,()=>console.log("up"));'
    if src.count(listener) != 1:
        return 2
    fixture = LAB/f'loopback-{os.getpid()}.mjs'
    src = src.replace(listener, '.listen(0,"127.0.0.1",function(){ console.log(this.address().port) });')
    fixture.write_text(src,encoding='utf8')
    ready = LAB/f'mock-{time.time_ns()}.log'
    with ready.open('wb') as out:
        app = subprocess.Popen(['node',str(fixture)],stdout=out,stderr=subprocess.STDOUT,
                               creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for _ in range(50):
                if app.poll() is not None:
                    return 2
                if ready.read_bytes().endswith(b'\n'):
                    break
                time.sleep(.1)
            port = ready.read_bytes().strip()
            if app.poll() is not None or not port.isdigit() or not 1 <= int(port) <= 65535:
                return 2
            base = 'http://127.0.0.1:' + port.decode('ascii')
            results = [] if quick else [phone('saved_looks',B=base)]
            for engine, iphone in [('chromium',''),('webkit','1')]:
                if time.time() >= deadline:
                    return 2
                scenarios=['shopper_stress','double','triple','nothing','files'] if quick else []
                results.append(phone('clumsy-'+engine, *scenarios, IPHONE=iphone, B=base))
            return 1 if 1 in results else max(results)
        finally:
            app.terminate()
            app.wait(timeout=5)

def kit(command,*args):
    return run(command,['node',str(LAB/'vesta-qa.cjs'),command,*args],600)

def suite(name):
    if name == 'budget':
        # The original visitor fixture must keep its own missing-evidence result.
        missing = kit(name)
        current = suite('cost')
        return current or missing
    if name in ('selftest','controls'):
        return kit(name)
    if name in ('photos','plan'):
        return kit(name,str(LAB/'Camera Uploads'))
    if name in ('selected','extra'):
        return run(name,['node',str(LAB/'private-test.cjs'),'photos',str(LAB/('Camera Uploads' if name=='selected' else 'extra'))],900)
    if name == 'markers':
        return run(name,['node',str(LAB/'markers.cjs'),'photos',str(LAB/'extra')],900)
    if name == 'stress':
        return recovery(True)
    if name == 'recovery':
        return recovery()
    if name in ('check','build'):
        return run(name,['npm.cmd','run',name])
    if name == 'server':
        return run(name,['npm.cmd','test','--','--reporter=verbose'],600)
    if name in filters:
        return run(name,['node','node_modules/vitest/vitest.mjs','run','-t',filters[name],'--reporter=verbose','--passWithNoTests=false'])
    return phone(name)

filters = {
    'search':'search|catalog|shop|query', 'links':'link|variant|url|seller|redirect',
    'analysis':'image|photo|vision|eyes|pose|mask', 'tryon':'try.on|tryon|adult|minor|garment',
    'prices':'price|outfit|cents|under \\$|total budget', 'privacy':'private|privacy|delete|visitor|cookie|isolation',
    'cost':'budget guard|refund|reserve|usage|cost|timeout|charged|spend|midnight',
    'failure':'failure|retry|unavailable|offline|recovery|timeout|abort'
}
core = ['check','server','controls','shop_navigation','people','storage_failure','shop_to_saved','storefront','recovery']
choices = core + list(filters) + ['build','selftest','plan','photos','budget','selected','extra','markers','stress']
parser = argparse.ArgumentParser()
parser.add_argument('commands',nargs='+',choices=choices+['all','round'])
args = parser.parse_args()
deadline = float(os.getenv('VESTA_STOP_AT',time.time()+3600))
if time.time() >= deadline:
    sys.exit(2)
head,source = revision()
stamp = dict(revision=head,source=source)
commands = args.commands
if commands == ['all']:
    commands = ['build',*core]
if commands and commands[0]=='round':
    commands = ['build','server','controls','people','shop_navigation','storage_failure','stress',*commands[1:]]
results = []
for name in commands:
    if name not in choices or time.time() >= deadline:
        results.append(2)
        break
    try:
        result = suite(name)
    except Exception as error:
        record(suite=name,exit=2,exception=type(error).__name__,**stamp)
        result = 2
    if name in ('stress','recovery'):
        record(suite=name,exit=result,**stamp)
    results.append(result)
    if name in ('build','controls') and result:
        break
    if name == 'build':
        head,source = revision()
        stamp = dict(revision=head,source=source)
if (head,source) != revision():
    record(status='source changed during run',**stamp)
    results.append(2)
outcome = 1 if 1 in results else max(results)
record(commands=commands, result=outcome, **stamp)
sys.exit(outcome)
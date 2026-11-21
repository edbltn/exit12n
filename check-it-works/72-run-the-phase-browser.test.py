"""Final browser rehearsal: frozen source, disposable Postgres, real local admin, one lock.

Run only after the last API round. --worktree PATH --commit SHA --output DIR
The entry point deliberately refuses gaming mode rather than opening a browser.
"""
import argparse
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import time
import urllib.request
import uuid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--worktree', type=Path, required=True)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--word', default='Turn')
    parser.add_argument('--port', type=int, default=5350, help='API port; the frozen page uses the next port')
    args = parser.parse_args()
    if not (5270 <= args.port <= 5278 or 5350 <= args.port <= 5358):
        parser.error('use assigned API/page ports within 5270–5279 or 5350–5359')
    web_port = args.port + 1
    gaming = Path.home() / '.local/bin/gaming-now'
    if subprocess.run([str(gaming)]).returncode != 1:
        print('Gaming mode: browser rehearsal deferred', flush=True)
        return 75
    own = Path(__file__).resolve().parents[1]
    helper = runpy.run_path(str(own / 'check-it-works/67-check-the-phase-rules.test.py'))
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    token = uuid.uuid4().hex
    with helper['stack'](args.worktree, args.port, with_source=True, commit=args.commit, admin_token=token) as (api, source):
        assert (source / 'package-lock.json').read_bytes() == (own / 'package-lock.json').read_bytes()
        (source / 'node_modules').symlink_to((own / 'node_modules').resolve())
        for i in range(3):
            row = dict(id=f'phase-ui-seed-{i}', kind='point', typeId='add-bench', shape='square', widthM=2.4,
                       color='#777777', coords=[[-313+i*4,-471,0]], createdAt=int(time.time()*1000))
            req = urllib.request.Request(api+'/submissions', data=json.dumps(row).encode(),
                headers={'X-Voter-Id':'phase-ui-seeder','Content-Type':'application/json'})
            with urllib.request.urlopen(req, timeout=10) as response:
                assert response.status == 201
        script = source / 'check-it-works/71-check-the-phase-controls.test.mjs'
        shutil.copyfile(own / 'check-it-works' / script.name, script)
        config = source / 'phase-frozen.config.ts'
        config.write_text("import base from './vite.config'; import {defineConfig,mergeConfig} from 'vite'; export default defineConfig(e=>mergeConfig(typeof base==='function'?base(e):base,{server:{port:5351,strictPort:true,hmr:false,watch:{ignored:['**/*']}}}));".replace("port:5351", f"port:{web_port}"))
        with (output / 'vite.log').open('w') as log:
            vite = subprocess.Popen([str(source/'node_modules/.bin/vite'),'--host','127.0.0.1','--config',str(config)],
                cwd=source, env={**os.environ,'EXIT12N_API_PORT':str(args.port)}, stdout=log, stderr=log)
            try:
                for _ in range(100):
                    if vite.poll() is not None:
                        raise RuntimeError('frozen Vite failed; see vite.log')
                    try:
                        with urllib.request.urlopen(f'http://127.0.0.1:{web_port}/',timeout=1):
                            break
                    except OSError:
                        time.sleep(.1)
                else:
                    raise RuntimeError('frozen Vite did not start')
                if subprocess.run([str(gaming)]).returncode != 1:
                    return 75
                with (output/'browser.log').open('w') as browser_log:
                    result = subprocess.run(['lockf','-k','-t','1200','/tmp/exit12n-headless.lock','node',str(script)],
                        cwd=source, env={**os.environ,'PHASE_UI_URL':f'http://127.0.0.1:{web_port}/',
                        'PHASE_ADMIN_TOKEN':token,'PHASE_UI_WORD':args.word,'PHASE_UI_SHOTS':str(output)},
                        stdout=browser_log,stderr=browser_log)
                return result.returncode
            finally:
                vite.terminate()
                try:
                    vite.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    vite.kill(); vite.wait()


if __name__ == '__main__':
    raise SystemExit(main())

"""Eric's 2026-11-21 phase oracle, exercised over real loopback HTTP and Postgres.

Standalone: python this-file --worktree PATH --output PATH [--visitors 40 --seeds 20]
Never accepts a remote mutation URL. Archives the selected git commit before starting.
The public feed is transport, not proof of rendered visibility; client checks live beside this.
"""
from __future__ import annotations
import argparse
import concurrent.futures as futures
import contextlib
import importlib.util
import json
import os
from pathlib import Path
import random
import shutil
import subprocess
import sys
import tempfile
import uuid
import time
import urllib.request
import urllib.error


def expected_backfill(rows):
    """Public GET exposes vote phases but not cast times: preserve that limitation explicitly."""
    removals = {'remove-tree', 'remove-court', 'remove-playground', 'remove-plaza', 'remove-path', 'remove-road', 'remove-building'}
    groups, phases = {}, {}
    for index, row in enumerate(rows):
        if row.get('typeId') not in removals:
            groups.setdefault(row['authorId'], []).append((index, row))
    for group in groups.values():
        if all(row.get('createdAt', 0) > 0 for _, row in group):
            group.sort(key=lambda pair: (pair[1]['createdAt'], pair[0]))
        for phase, (_, row) in enumerate(group):
            phases[row['id']] = phase
    for index, row in enumerate(rows):
        if row['id'] not in phases:
            group = groups.get(row['authorId'], [])
            phases[row['id']] = sum(other.get('createdAt', 0) < row['createdAt'] for _, other in group) if row.get('createdAt') else sum(i < index for i, _ in group)
    return phases


def test_backfill_orders_each_author_and_uses_input_order_for_equal_or_missing_times():
    assert expected_backfill([
        {'id': 'b', 'authorId': 'a', 'createdAt': 20},
        {'id': 'c', 'authorId': 'b', 'createdAt': 1},
        {'id': 'a', 'authorId': 'a', 'createdAt': 10},
        {'id': 'd', 'authorId': 'a', 'createdAt': 20},
    ]) == {'c': 0, 'a': 0, 'b': 1, 'd': 2}


class Oracle:
    def __init__(self, api, seed, visitors, simulator):
        if not api.startswith('http://127.0.0.1:'):
            raise ValueError('only a disposable loopback API is allowed')
        self.api, self.seed, self.simulator = api, seed, simulator
        self.people = [f'phase-test-{seed:04d}-{i:04d}' for i in range(visitors)]
        self.phase = dict.fromkeys(self.people, 0)
        self.author, self.rows, self.failures, self.trace, self.snapshots = {}, {}, [], [], []
        self.rng = random.Random(seed)
        self.serial = 0
        self.previous_me = {}
        self.last_vote = {}

    def request(self, method, path, who, body=None):
        req = urllib.request.Request(self.api + path, method=method,
            headers={'X-Voter-Id': who, 'Content-Type': 'application/json'},
            data=None if body is None else json.dumps(body).encode())
        try:
            with urllib.request.urlopen(req, timeout=30) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else None
        except urllib.error.HTTPError as error:
            return error.code, error.read().decode()

    def check(self, rule, condition, step, actual, expected):
        if not condition:
            self.failures.append(dict(rule=rule, seed=self.seed, step=step, actual=actual, expected=expected))

    def observe(self, step):
        def one(who):
            status, me = self.request('GET', '/me', who)
            assert status == 200, (status, me)
            status, feed = self.request('GET', '/submissions', who)
            assert status == 200, (status, feed)
            return who, me, feed
        with futures.ThreadPoolExecutor(max_workers=len(self.people)) as pool:
            answers = list(pool.map(one, self.people))
        # Snapshots retain complete served rows for replay through the real client selector.
        for who, me, feed in answers:
            self.author[who] = me['authorId']
            if who in self.previous_me:
                old_me, old_expected = self.previous_me[who]
                delta = self.phase[who] - old_expected
                self.check('R6' if delta >= 0 else 'R7', me['phase'] - old_me['phase'] == delta,
                           step, {'visitor': who, 'phaseDelta': me['phase'] - old_me['phase']}, delta)
            self.previous_me[who] = (me, self.phase[who])
            self.check('R1', me['phase'] == self.phase[who], step,
                       {'visitor': who, 'phase': me['phase'], 'placements': me['placements']}, self.phase[who])
        feeds, indices = [], {}
        people = []
        for who, me, feed in answers:
            key = json.dumps(feed, sort_keys=True)
            if key not in indices:
                indices[key] = len(feeds)
                feeds.append(feed)
            people.append({'voter': who, 'me': me, 'expectedPhase': self.phase[who], 'feedIndex': indices[key]})
        status, joints = self.request('GET', '/joints', self.people[0])
        assert status == 200, (status, joints)
        self.snapshots.append({'step': step, 'people': people, 'feeds': feeds, 'feed': answers[0][2], 'joints': joints})

    def place_batch(self, people, step, path=False):
        bodies = []
        before = dict(self.phase)
        for who in people:
            self.serial += 1
            agent = self.simulator.AGENTS[5 if path else 1]
            body = self.simulator.submission(agent, -313 + self.serial % 10, -471, 0, 0)
            body['id'] = f'p-{self.seed}-{self.serial:05d}'
            body['createdAt'] = 1800000000000 + self.serial
            bodies.append((who, body))
        with futures.ThreadPoolExecutor(max_workers=len(bodies)) as pool:
            responses = list(pool.map(lambda wb: self.request('POST', '/submissions', *wb), bodies))
        phases = {}
        for (who, body), (status, row) in zip(bodies, responses):
            assert status == 201, (step, status, row)
            phases.setdefault(who, []).append(row.get('phase'))
            self.rows[body['id']] = (who, body)
            self.phase[who] += 1
            self.trace.append({'step': step, 'visitor': who, 'method': 'POST', 'path': '/submissions', 'body': body, 'response': row})
        for who, got in phases.items():
            want = list(range(before[who], self.phase[who]))
            self.check('R2', sorted(got) == want, step, got, want)
            if len(got) > 1:
                self.check('R11', sorted(got) == want, step, got, want)
        self.observe(step)

    def votes(self, direction, step):
        jobs = [(who, self.last_vote.get(who) if direction == 0 and who in self.last_vote else self.rng.choice(list(self.rows))) for who in self.people]
        with futures.ThreadPoolExecutor(max_workers=len(jobs)) as pool:
            answers = list(pool.map(lambda x: self.request('POST', '/submissions/' + x[1] + '/vote', x[0], {'dir': direction}), jobs))
        for (who, sid), (status, row) in zip(jobs, answers):
            assert status == 200, (status, row)
            self.trace.append({'step': step, 'visitor': who, 'method': 'POST', 'path': '/submissions/' + sid + '/vote', 'body': {'dir': direction}, 'response': row})
            if direction:
                self.last_vote[who] = sid
                vote = next(v for v in row['votes'] if v['voterId'] == self.author[who])
                self.check('R4', vote.get('phase') == self.phase[who], step, vote, self.phase[who])
            else:
                self.check('R7', all(v['voterId'] != self.author[who] for v in row['votes']), step, row['votes'], 'removed this voter’s vote without changing phase')
                self.last_vote.pop(who, None)
        self.observe(step)

    def joint_votes(self):
        members = list(self.rows)[:2]
        status, joint = self.request('POST', '/joints', self.people[0], {'members': members})
        assert status == 200, (status, joint)
        for direction in (1, 0):
            with futures.ThreadPoolExecutor(max_workers=len(self.people)) as pool:
                replies = list(pool.map(lambda who: self.request('PUT', '/joints/' + joint['id'] + '/votes', who,
                    {'submissionIds': members, 'dir': direction}), self.people))
            for who, (status, row) in zip(self.people, replies):
                assert status == 200, (status, row)
                own = [v for v in row['votes'] if v['voterId'] == self.author[who]]
                self.check('R4', len(own) == (2 if direction else 0) and all(v['phase'] == self.phase[who] for v in own),
                    'linked vote' if direction else 'linked unvote', own, self.phase[who])
            self.observe('concurrent linked votes' if direction else 'concurrent linked unvotes')

    def turn_sequences(self):
        """Eric, 2026-11-21: place, delete, place; place, take the + back, place; place, undo, redo. Each placement advances
        the placer once; a delete or a taken-back + never lowers the turn; only the placement's undo does, and its redo raises it."""
        people = self.people[:3]
        for step, remove in (('place, delete, place', 'delete'), ('place, take the + back, place', 'unvote')):
            self.place_batch(people, step + ': first')
            firsts = list(self.rows)[-len(people):]
            for who, sid in zip(people, firsts):
                if remove == 'delete':
                    status, _ = self.request('DELETE', '/submissions/' + sid, who)
                    assert status == 204, (step, status)
                    del self.rows[sid]
                else:
                    status, row = self.request('POST', '/submissions/' + sid + '/vote', who, {'dir': 0})
                    assert status == 200, (step, status, row)
            self.observe(step + ': removed (turn unchanged)')
            self.place_batch(people, step + ': second')
        self.place_batch(people, 'place, undo, redo: place')
        mine = list(self.rows)[-len(people):]
        for active, word in ((False, 'undo'), (True, 'redo')):
            with futures.ThreadPoolExecutor(max_workers=len(people)) as pool:
                replies = list(pool.map(lambda ws: self.request('PUT', '/submissions/' + ws[1] + '/placement', ws[0], {'active': active}), zip(people, mine)))
            assert all(status == 200 for status, _ in replies), (word, replies)
            for who in people:
                self.phase[who] += 1 if active else -1
            self.observe('place, undo, redo: ' + word)

    def run(self):
        self.observe('newcomers')
        self.place_batch(self.people, 'simultaneous first objects')
        self.place_batch(self.people, 'simultaneous paths', path=True)
        self.votes(1, 'seeded votes')
        self.votes(0, 'seeded unvotes')
        self.joint_votes()
        self.turn_sequences()
        self.place_batch([self.people[0], self.people[0]], 'two tabs of one visitor')
        who = self.people[0]
        sid = next(sid for sid, (owner, _) in self.rows.items() if owner == who)
        body = self.rows[sid][1]
        status, response = self.request('PUT', '/submissions/' + sid + '/placement', who, {'active': False})
        assert status == 200, (status, response)
        self.phase[who] -= 1
        self.observe('explicit placement undo')
        _, me = self.request('GET', '/me', who)
        self.check('R7', me['phase'] == self.phase[who], 'explicit placement undo', me, self.phase[who])
        status, row = self.request('PUT', '/submissions/' + sid + '/placement', who, {'active': True})
        assert status == 200, (status, row)
        self.phase[who] += 1
        self.observe('redo placement')
        # Duplicate simultaneous undo/redo deliveries change the active count once.
        for active in (False, True):
            with futures.ThreadPoolExecutor(max_workers=4) as pool:
                replies = list(pool.map(lambda _: self.request('PUT', '/submissions/' + sid + '/placement', who, {'active': active}), range(4)))
            assert all(status == 200 for status, _ in replies), replies
            self.phase[who] += 1 if active else -1
            self.observe('four duplicate ' + ('redos' if active else 'undos'))
        # Lost-response retries from two tabs must not allocate a second placement.
        with futures.ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(lambda _: self.request('POST', '/submissions', who, body), range(2)))
        assert all(status == 201 for status, _ in replies), replies
        self.observe('two tabs replay same placement id')
        # A fresh pair avoids the rule forbidding replacement after someone else votes.
        self.place_batch(self.people[:2], 'fresh instead candidates')
        ids = list(self.rows)[-2:]
        status, pair = self.request('POST', '/submissions/' + ids[0] + '/instead', who, {'target': ids[1]})
        assert status == 200, (status, pair)
        self.observe('vote for this instead replaces existing placement')
        status, pair = self.request('DELETE', '/submissions/' + ids[0] + '/instead?target=' + ids[1], who)
        assert status == 200, (status, pair)
        self.observe('undo instead restores original placement')
        for i in range(3):
            selected = self.rng.sample(self.people, max(2, len(self.people)//3))
            self.place_batch(selected, f'random placements {i}', path=bool(i % 2))
            self.votes(self.rng.choice([-1, 0, 1]), f'random votes {i}')
        return {'seed': self.seed, 'visitors': len(self.people), 'failures': self.failures, 'trace': self.trace, 'snapshots': self.snapshots}


@contextlib.contextmanager
def stack(worktree, port, with_source=False, commit="HEAD", admin_token=None):
    import pgserver
    with tempfile.TemporaryDirectory(prefix='phase-') as folder:
        root = Path(folder) / 'source'
        root.mkdir()
        archive = subprocess.check_output(['git', '-C', str(worktree), 'archive', commit])
        subprocess.run(['tar', '-xf', '-', '-C', str(root)], input=archive, check=True)
        pg = pgserver.get_server(Path(folder) / 'pg', cleanup_mode='stop')
        process = None
        try:
            env = os.environ.copy()
            marker = 'phase-test-' + uuid.uuid4().hex
            env.update(EXIT12N_BUILD=marker)
            if admin_token:
                env['EXIT12N_ADMIN_EMAILS'] = 'phase-admin@example.test'
            env.update(EXIT12N_DATABASE_URL=pg.get_uri(), EXIT12N_RATE_LIMITS='off', VOTE_COUNT_IDENTITY='device', VOTE_IDENTITY_SALT='isolated-phase-test-only')
            paths = [str(root / p) for p in ('10-fetch-the-ground', '15-scan-the-structures', '40-vote-on-proposals')]
            launch = 'import sys,runpy;sys.path[:0]=' + repr(paths) + ';runpy.run_path(' + repr(str(root/'00-set-up/05-find-numbered-modules.py')) + ');import uvicorn;uvicorn.run("serve_the_votes:app",host="127.0.0.1",port=' + str(port) + ',log_level="warning")'
            with open(Path(folder)/'api.log', 'w+') as log:
                process = subprocess.Popen([sys.executable, '-c', launch], cwd=root, env=env, stdout=log, stderr=log)
                for _ in range(200):
                    try:
                        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/health', timeout=1) as response:
                            health = json.load(response)
                            assert health['store'] == 'postgres' and health['build'] == marker, 'port is occupied by another API; refusing to mutate it'
                        break
                    except (OSError, ValueError):
                        if process.poll() is not None:
                            log.seek(0)
                            raise RuntimeError(log.read())
                        time.sleep(.1)
                else:
                    raise RuntimeError('API did not start')
                if admin_token:
                    import hashlib
                    import psycopg
                    now = int(time.time() * 1000)
                    with psycopg.connect(pg.get_uri()) as con:
                        con.execute("INSERT INTO users(id,kind,placements,created_at,email) VALUES (%s,'account',0,%s,%s)",
                                    ('phase-test-admin', now, 'phase-admin@example.test'))
                        con.execute('INSERT INTO sessions(token_hash,user_id,created_at,last_seen) VALUES (%s,%s,%s,%s)',
                                    (hashlib.sha256(admin_token.encode()).hexdigest(), 'phase-test-admin', now, now))
                api = f'http://127.0.0.1:{port}/api'
                yield (api, root) if with_source else api
        finally:
            if process is not None:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill(); process.wait()
            pg.cleanup()


def test_real_api_phase_rules_on_disposable_postgres():
    import pytest
    if not os.environ.get('EXIT12N_PHASE_HTTP_TEST'):
        pytest.skip('set EXIT12N_PHASE_HTTP_TEST=1 to run the real 12-visitor PostgreSQL API oracle')
    pytest.importorskip('pgserver')
    root = Path(__file__).resolve().parents[1]
    spec = importlib.util.spec_from_file_location('phase_simulator_pytest', Path(__file__).with_name('60-simulate-the-neighbours.py'))
    simulator = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = simulator
    spec.loader.exec_module(simulator)
    with stack(root, int(os.environ.get('EXIT12N_PHASE_PORT', '5350'))) as api:
        result = Oracle(api, 0, 12, simulator).run()
    assert not result['failures'], result['failures'][:12]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--worktree', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--commit', default='HEAD', help='immutable fix commit named in the handoff')
    parser.add_argument('--visitors', type=int, default=12)
    parser.add_argument('--seeds', type=int, default=1)
    parser.add_argument('--port', type=int, default=5350)
    parser.add_argument('--client-tests', action='store_true', help='run production selectors and UI undo against the archived target on seed zero')
    args = parser.parse_args()
    if not (5270 <= args.port <= 5279 or 5350 <= args.port <= 5359 or 5560 <= args.port <= 5564):
        parser.error('use an assigned isolated port 5270–5279, 5350–5359 or 5560–5564')
    spec = importlib.util.spec_from_file_location('phase_simulator', Path(__file__).with_name('60-simulate-the-neighbours.py'))
    simulator = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = simulator
    spec.loader.exec_module(simulator)
    commit = subprocess.check_output(['git', '-C', str(args.worktree), 'rev-parse', args.commit], text=True).strip()
    results = []
    for seed in range(args.seeds):
        with stack(args.worktree, args.port, with_source=True, commit=commit) as (api, source):
            results.append(Oracle(api, seed, args.visitors, simulator).run())
            args.output.write_text(json.dumps({'commit': commit, 'runs': results}, indent=2))
            if args.client_tests and seed == 0:
                own_root = Path(__file__).resolve().parents[1]
                assert (source / 'package-lock.json').read_bytes() == (own_root / 'package-lock.json').read_bytes(), 'dependency lock differs'
                (source / 'node_modules').symlink_to((own_root / 'node_modules').resolve())
                names = ['68-check-the-phase-view.test.ts', '70-check-the-phase-undo.test.ts']
                for name in names:
                    shutil.copyfile(own_root / 'check-it-works' / name, source / 'check-it-works' / name)
                with args.output.with_suffix('.client.log').open('w') as log:
                    checked = subprocess.run([str(source / 'node_modules/.bin/vitest'), 'run',
                        *['check-it-works/' + name for name in names], '--exclude', '00-set-up/00-start-everything.test.ts'],
                        cwd=source, env={**os.environ, 'PHASE_SNAPSHOTS':str(args.output.resolve()), 'EXIT12N_PHASE_API':api}, stdout=log, stderr=log)
                results[-1]['clientExit'] = checked.returncode
                args.output.write_text(json.dumps({'commit': commit, 'runs': results}, indent=2))
        print(f'seed={seed} visitors={args.visitors} failures={len(results[-1]["failures"])}', flush=True)
    return bool(any(r['failures'] or r.get('clientExit', 0) for r in results))


if __name__ == '__main__':
    raise SystemExit(main())

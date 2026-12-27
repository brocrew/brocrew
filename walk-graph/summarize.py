import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median

root = Path(sys.argv[1])


def stats(values):
    values = sorted(values)
    if not values:
        return {'n': 0}
    return {'n': len(values), 'median': round(median(values), 2),
            'p95': round(values[math.ceil(len(values) * .95) - 1], 2), 'max': round(values[-1], 2)}


def read_trace(file):
    records = defaultdict(dict)
    counts = []
    with file.open() as lines:
        for line in lines:
            tagged = re.search(r'BENCH-(WORKER|ASK|RETRY|INVALIDATION) (\{.*\})', line)
            if not tagged:
                continue
            tag, body = tagged.groups()
            message = json.loads(body)
            if tag == 'WORKER' and 'id' in message:
                records[message['workerId'], message['id']][message['phase']] = message
            elif tag != 'WORKER':
                counts.append((tag, message))
    return list(records.values()), counts


def summarize(run):
    receipt = json.loads((run / 'samples.json').read_text())
    records, counts = read_trace(run / 'app.log')
    report = {}
    for span in receipt['phases']:
        name, start, end = (span[key] for key in ('name', 'started', 'ended'))
        actions = defaultdict(list)
        for one in receipt['samples']:
            if one.get('phase') == name and one['error'] is None:
                actions[one['action']].append(one['ms'])
        worker = defaultdict(list)
        forest_edges = set()
        asks = Counter()
        invalidated = Counter()
        for item in records:
            mark = item.get('enqueue')
            if not mark or not start <= mark['atMs'] < end:
                continue
            kind = mark['kind']
            if kind == 'forest':
                forest_edges.add(mark['askId'])
            worker[kind].append(item)
        for tag, mark in counts:
            if start <= mark['atMs'] < end:
                if tag == 'INVALIDATION':
                    invalidated[mark['cause']] += 1
                else:
                    asks[mark['kind'], mark['asker'], mark.get('answered', tag.lower())] += 1

        def worker_summary(items):
            waits = [(i['start']['atUs'] - i['enqueue']['atUs']) / 1000 for i in items if 'start' in i]
            insides = [(i['end']['atUs'] - i['start']['atUs']) / 1000 for i in items if 'start' in i and 'end' in i]
            return {'dispatched': len(items), 'waitMs': stats(waits),
                    'insideMs': stats(insides), 'workerSeconds': round(sum(insides) / 1000, 2),
                    'workerSecondsPerMinute': round(60 * sum(insides) / (end - start), 2)}
        report[name] = {
            'elapsedSeconds': (end - start) / 1000,
            'interactiveIpcMs': {label: stats(values) for label, values in actions.items()},
            'waitingInvalidations': dict(invalidated),
            'firstPageCommands': len(forest_edges - {None}),
            'workerByKind': {kind: worker_summary(items) for kind, items in sorted(worker.items())},
            'queueAskers': {' / '.join(key): count for key, count in sorted(asks.items())
                            if key[0] in ('incidents', 'routes', 'listing', 'forest')},
        }
    return {
        'phases': report,
        'checksAfterStop': [one for one in receipt['samples'] if one.get('phase') is None],
        'errors': [one for one in receipt['samples'] if one.get('error')],
    }

print(json.dumps({
    run.name: summarize(run) for run in sorted(root.iterdir())
    if (run / 'app.log').is_file() and (run / 'samples.json').is_file()
}, indent=2))

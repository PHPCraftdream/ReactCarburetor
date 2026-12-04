/* oxlint-disable react/globals, carburetor/max-line-length, carburetor/require-tsdoc */
import assert from 'node:assert/strict';
import {emit, load, median} from '../../harness/lib.mjs';

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('History eviction timing runs only on GitHub');

const {Carburetor, CarburetorHistory} = await load();
const writes = 4096;
const runs = 5;
const limits = [50, 32768];

class MeasuredHistory extends CarburetorHistory {
    get retained() { return this.past.length; }
}

function sample(prefill, limit) {
    const store = new Carburetor({value: 0});
    const history = new MeasuredHistory(store, {limit});
    const write = value => store.update(draft => { draft.value = value; });
    try {
        for (let value = 1; value <= prefill; value++) write(value);
        assert.equal(history.retained, prefill);
        const version = store.getVersion();
        const last = prefill + writes;
        const start = performance.now();
        for (let value = prefill + 1; value <= last; value++) write(value);
        const ms = performance.now() - start;

        assert.equal(store.getVersion() - version, writes);
        assert.equal(history.retained, limit);
        assert.equal(store.getData().value, last);
        assert.equal(history.undo(), true);
        assert.equal(store.getData().value, last - 1);
        assert.equal(history.redo(), true);
        assert.equal(store.getData().value, last);
        return ms;
    } finally { history.disconnect(); }
}

const results = limits.map(prefill => {
    const cases = {evicting: prefill, growing: prefill + writes};
    const raw = {evicting: [], growing: []};
    for (let run = 0; run <= runs; run++) {
        const order = run % 2 === 0 ? ['evicting', 'growing'] : ['growing', 'evicting'];
        for (const name of order) {
            const ms = sample(prefill, cases[name]);
            if (run > 0) raw[name].push(ms);
        }
    }
    return {prefill, limits: cases, raw, evictingMs: median(raw.evicting), growingMs: median(raw.growing)};
});
emit({writes, runs, node: process.version, results});

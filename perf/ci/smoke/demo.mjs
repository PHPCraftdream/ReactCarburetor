// Clicks through the demo app in headless Chrome over the DevTools protocol, and fails on any
// console error, console warning or uncaught exception. The argument is a build directory, or the
// address of a running dev server.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {extname, resolve, sep} from 'node:path';

const chrome = process.env.CHROME_BIN;
if (!chrome || !existsSync(chrome)) throw new Error('CHROME_BIN must identify the installed Chrome');
const target = process.argv[2] ?? 'lib/build';
const remote = target.startsWith('http') ? target : undefined;
const bundle = resolve(remote ? 'lib/build' : target);
const output = resolve('worktrees/ci-results/demo');
mkdirSync(output, {recursive: true});

const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css'};

/** Serves the build; the favicon the page does not have is answered with nothing. */
const serve = (request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    const file = resolve(bundle, '.' + (pathname === '/' ? '/index.html' : pathname));

    if (pathname === '/favicon.ico') {
        response.writeHead(204);
        response.end();
        return;
    }
    if (!file.startsWith(bundle + sep) || !existsSync(file) || !statSync(file).isFile()) {
        response.writeHead(404);
        response.end();
        return;
    }
    response.writeHead(200, {'content-type': types[extname(file)] ?? 'application/octet-stream'});
    response.end(readFileSync(file));
};

/** Runs inside the page: the clicks a person would make, each awaited by what it should show. */
async function scenario() {
    const all = (id) => Array.from(document.querySelectorAll('[data-testid="' + id + '"]'));
    const text = (id) => all(id)[0]?.textContent ?? '';
    const until = async (what, check) => {
        const deadline = Date.now() + 10000;

        while (!check()) {
            if (Date.now() > deadline) throw new Error('timed out: ' + what);
            await new Promise((done) => setTimeout(done, 50));
        }
    };
    const click = async (id, index = 0) => {
        await until(id, () => all(id)[index] && !all(id)[index].disabled);
        all(id)[index].click();
    };
    const type = async (id, value) => {
        await until(id, () => all(id)[0]);
        const element = all(id)[0];
        const prototype = Object.getPrototypeOf(element);

        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
        element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', {bubbles: true}));
    };
    const rows = (count) => until(count + ' rows', () => all('todo-item').length === count);

    await rows(4);
    await click('add-todo');
    await rows(5);
    await until('a toast', () => all('toast').length > 0);
    await click('todo-duplicate', 1);
    await rows(6);
    await click('todo-delete', 0);
    await rows(5);
    await click('filter-done');
    await rows(0);
    await click('filter-all');
    await rows(5);

    await click('todo-details-toggle');
    await until('details', () => text('todo-details-body').includes('min'));
    const before = text('todo-details-body');
    await click('todo-details-add');
    await until('a longer estimate', () => text('todo-details-body') !== before);
    await click('todo-notes-toggle');
    await until('notes', () => all('todo-notes').length === 1);

    await type('search-input', 'do');
    await until('matches', () => text('search-matches').includes('do'));
    await type('settings-theme', 'dark');
    await until('dark theme', () => document.documentElement.dataset.theme === 'dark');
    await click('trace-enabled');
    await type('todo-title', 'traced');
    await until('a trace entry', () => text('trace-entries').includes('items.'));

    await click('server-fail-next');
    await click('list-reload');
    await until('a failed load', () => text('list-status').includes('Load failed'));
    await click('list-reload');
    await until('a synced list', () => text('list-status').includes('Synced'));

    await click('dialog-open');
    await type('draft-title', 'from the smoke');
    await click('draft-save');
    await until('the new todo', () => all('todo-title')[0]?.value === 'from the smoke');
    await until('its estimate in the hooks widget', () => text('hooks-estimate').includes('min'));

    await click('complete-all');
    await until('everything done', () => text('hooks-progress') === '100% done');
    await click('undo');
    await until('the undo', () => text('hooks-progress') !== '100% done');

    return 'passed';
}

/** Runs inside the reloaded page: the theme chosen before the reload is applied again. */
async function persisted() {
    const deadline = Date.now() + 10000;

    while (document.documentElement.dataset.theme !== 'dark') {
        if (Date.now() > deadline) throw new Error('the theme did not survive a reload');
        await new Promise((done) => setTimeout(done, 50));
    }

    return 'passed';
}

/** Starts Chrome and answers the DevTools address of its first page. */
const launch = async () => {
    const child = spawn(chrome, [
        '--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--window-size=1000,2000',
        '--remote-debugging-port=0', '--user-data-dir=' + resolve(output, 'profile'), 'about:blank',
    ], {stdio: ['ignore', 'ignore', 'pipe']});
    const port = await new Promise((done, fail) => {
        let stderr = '';
        const timer = setTimeout(() => fail(new Error('Chrome did not start: ' + stderr)), 60000);

        child.stderr.on('data', (data) => {
            stderr += data;
            const found = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);

            if (found) {
                clearTimeout(timer);
                done(found[1]);
            }
        });
    });
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();

    return {child, address: targets.find((target) => target.type === 'page').webSocketDebuggerUrl};
};

/** A DevTools session: `send` calls a method, `problems` collects what the page complained about. */
const connect = async (address) => {
    const socket = new WebSocket(address);
    const pending = new Map();
    const problems = [];
    let lastId = 0;

    socket.addEventListener('message', ({data}) => {
        const message = JSON.parse(data);

        if (message.id !== undefined) {
            pending.get(message.id)?.(message);
            pending.delete(message.id);
            return;
        }

        const {method, params} = message;

        if (method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(params.type)) {
            problems.push(params.args.map((arg) => arg.value ?? arg.description).join(' '));
        } else if (method === 'Runtime.exceptionThrown') {
            problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
        } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
            problems.push(params.entry.text + ' ' + (params.entry.url ?? ''));
        }
    });
    await new Promise((done, fail) => {
        socket.addEventListener('open', done);
        socket.addEventListener('error', fail);
    });

    const send = (method, params = {}) => new Promise((done, fail) => {
        const id = ++lastId;

        pending.set(id, (message) => message.error ? fail(new Error(method + ': ' + message.error.message))
            : done(message.result));
        socket.send(JSON.stringify({id, method, params}));
    });

    return {send, problems, close: () => socket.close()};
};

const server = createServer(serve);
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const {child, address} = await launch();

try {
    const page = await connect(address);
    const run = async (body) => {
        const {result, exceptionDetails} = await page.send('Runtime.evaluate', {
            expression: '(' + body.toString() + ')()', awaitPromise: true, returnByValue: true,
        });

        if (exceptionDetails) {
            // What the page showed, and what it complained about, at the moment a step gave up.
            const shown = await page.send('Runtime.evaluate', {
                expression: 'location.href + "\\n" + document.body?.innerText', returnByValue: true,
            });

            assert.fail([exceptionDetails.exception?.description, ...page.problems, shown.result.value].join('\n'));
        }
        assert.equal(result.value, 'passed');
    };

    await page.send('Runtime.enable');
    await page.send('Log.enable');
    await page.send('Page.enable');
    await page.send('Page.navigate', {url: remote ?? 'http://127.0.0.1:' + server.address().port + '/'});
    // The document has to exist before a script can be evaluated in it.
    await new Promise((done) => setTimeout(done, 1000));
    await run(scenario);

    const {data} = await page.send('Page.captureScreenshot', {captureBeyondViewport: true});
    writeFileSync(resolve(output, 'demo.png'), Buffer.from(data, 'base64'));

    await page.send('Page.reload');
    await new Promise((done) => setTimeout(done, 1000));
    await run(persisted);

    assert.deepEqual(page.problems, []);
    console.log('Demo smoke passed: ' + resolve(output, 'demo.png'));
    page.close();
} finally {
    child.kill();
    server.close();
}

import { Linter } from 'eslint'
import { expect, it } from 'vitest'

// The browser's own boxes say "fifa-iq.vercel.app says" and look like nothing else here. Ask with useConfirm(), and say things with useToast().
const BOXES = ['alert', 'confirm', 'prompt']
const OWNERS = ['window', 'globalThis', 'self', 'top', 'parent', 'document.defaultView']
const linter = new Linter()

/** Where the code uses one of them, called or not. A variable or a prop that happens to have the same name doesn't count. */
const uses = (code) =>
    linter
        .verify(
            code,
            {
                files: ['**/*.jsx'],
                languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
                linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
                rules: {
                    'no-restricted-globals': ['error', ...BOXES],
                    'no-restricted-properties': ['error', ...OWNERS.flatMap((object) => BOXES.map((property) => ({ object, property })))],
                },
            },
            'x.jsx',
        )
        .filter((m) => m.severity === 2) // an "eslint-disable" comment only gives a warning here, and hides nothing
        .map((m) => `${m.line}: ${m.message}`)

const files = import.meta.glob(['./**/*.{js,jsx}', '!./**/*.test.{js,jsx}'], { query: '?raw', import: 'default', eager: true })

it('nothing on the site opens a box of the browser itself', () => {
    expect(Object.keys(files).length).toBeGreaterThan(200)
    expect(Object.entries(files).flatMap(([file, code]) => uses(code).map((use) => `${file}:${use}`))).toEqual([])
})

it.each([
    'window.confirm("Sure?")',
    'if (!confirm("Sure?")) go()',
    'const f = () => <button onClick={() => alert(1)} />',
    'globalThis.prompt("Name?")',
    'const ask = window.confirm',
    'const { confirm } = window',
    'window["alert"](1)',
    '// eslint-disable-next-line\nalert(1)',
])('finds %j', (code) => {
    expect(uses(code)).toEqual([expect.stringMatching(/is restricted from being used|Unexpected use of/)])
})

it.each(['const { alert } = useNotifications(); alert({ title: "Goal" })', 'event.prompt()', 'const [confirm, setConfirm] = useState(""); save(confirm)'])('not %j', (code) => {
    expect(uses(code)).toEqual([])
})

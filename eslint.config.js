// Correctness rules only (eslint:recommended); no style rules, so linting
// doesn't churn code that extensions.gnome.org has already reviewed.
import js from '@eslint/js';

// GJS and GNOME Shell globals
const gjsGlobals = {
    global: 'readonly',
    console: 'readonly',
    log: 'readonly',
    logError: 'readonly',
    print: 'readonly',
    printerr: 'readonly',
    imports: 'readonly',
    TextDecoder: 'readonly',
    TextEncoder: 'readonly',
    ARGV: 'readonly',
};

const nodeGlobals = {
    console: 'readonly',
    process: 'readonly',
    URL: 'readonly',
    setTimeout: 'readonly',
    clearTimeout: 'readonly',
};

const rules = {
    'no-unused-vars': ['error', {argsIgnorePattern: '^_'}],
};

export default [
    js.configs.recommended,
    {
        // The extension, and the helper extensions and scripts the e2e and
        // screenshot containers run inside GNOME Shell or gjs.
        files: ['src/**/*.js', 'test/e2e/**/*.js', 'test/screenshots/**/*.js'],
        languageOptions: {ecmaVersion: 'latest', sourceType: 'module', globals: gjsGlobals},
        rules,
    },
    {
        // Unit tests and mocks, run by Node.
        files: ['test/**/*.mjs'],
        languageOptions: {ecmaVersion: 'latest', sourceType: 'module', globals: nodeGlobals},
        rules,
    },
];
